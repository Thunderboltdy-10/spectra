"use client";

import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { autocorrectChoices, ignoreWord } from "../writing/autocorrect-state";
import type { ProofIssue, ProofKind } from "../writing/proofing/grammar";
import { detectLanguage, type ProofLanguage } from "../writing/proofing/language";
import { onDictionaryLoaded, suggestWords } from "../writing/proofing/dictionaries";
import { checkParagraph } from "../writing/proofing/check";

/*
 * Proofing, as Word does it: Spectra draws its own marks instead of the
 * browser's, so they know each paragraph's language (a Spanish paragraph is
 * checked in Spanish, a German one is left alone), "Ignore" really takes a mark
 * away, and each mark comes with its corrections. Red is spelling, blue is
 * grammar and punctuation, a dotted line is clarity. All of it runs on the
 * device.
 */

const LEAF = "￼";
const leaf = (node: ProseMirrorNode) => (node.type.name === "hardBreak" ? "\n" : LEAF);
const WAIT_MS = 350;
/** Past this many paragraphs a pass is split, so typing in a long document stays smooth. */
const PARAGRAPHS_PER_PASS = 400;

export type ProofFinding = ProofIssue & { language: ProofLanguage | null; word?: string; key: string };

type ProofState = { decorations: DecorationSet; findings: ProofFinding[]; version: number };

export const proofingKey = new PluginKey<ProofState>("spectra-proofing");

/* ---- What has been ignored ---- */

/** Ignored in one document ("Ignore all" on a word, "Ignore" on a finding): kept on this device. */
const ignoredHere = new Map<string, Set<string>>();
const ignoreStore = (documentId: string) => `spectra.proofing.ignored.${documentId}`;

function ignoredIn(documentId: string): Set<string> {
  let set = ignoredHere.get(documentId);
  if (!set) {
    set = new Set<string>();
    try {
      const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(ignoreStore(documentId));
      for (const entry of raw ? (JSON.parse(raw) as unknown[]) : []) if (typeof entry === "string") set.add(entry);
    } catch {
      // Unreadable: nothing ignored yet.
    }
    ignoredHere.set(documentId, set);
  }
  return set;
}

function rememberIgnored(documentId: string, key: string) {
  const set = ignoredIn(documentId);
  set.add(key);
  try {
    localStorage.setItem(ignoreStore(documentId), JSON.stringify([...set].slice(-2_000)));
  } catch {
    // Storage full or blocked: it is ignored for this visit.
  }
}

/* ---- Reading a paragraph ---- */

function excludedRanges(node: ProseMirrorNode): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  node.forEach((child, offset) => {
    if (child.isText && child.marks.some((mark) => mark.type.spec.code || mark.type.name === "link" || mark.type.name === "code"))
      ranges.push([offset, offset + child.nodeSize]);
  });
  return ranges;
}

function hash(text: string) {
  let value = 0;
  for (let at = 0; at < text.length; at += 1) value = (value * 31 + text.charCodeAt(at)) | 0;
  return (value >>> 0).toString(36);
}

/* ---- The plugin ---- */

export type ProofingOptions = {
  /** Whether marks are drawn (the toolbar's Spelling and grammar switch). */
  enabled: () => boolean;
  /** The document, for what was ignored in it. */
  documentId: () => string | undefined;
  /** The language a paragraph goes by when it is too short to tell. */
  language: () => ProofLanguage;
  /** A click on a marked word: the card with what to put instead, at the word's foot. */
  onOpen?: (finding: ProofFinding & { offers: string[] }, at: { x: number; y: number }) => void;
};

/** How much of the writing is read to tell the document's own language. */
const LANGUAGE_SAMPLE = 6_000;

/** The language most of the document is in: what a line too short or too mixed to tell goes by. */
function documentLanguage(doc: ProseMirrorNode, writers: ProofLanguage): ProofLanguage {
  const sample = doc.textBetween(0, Math.min(doc.content.size, LANGUAGE_SAMPLE), "\n", " ");
  return detectLanguage(sample, writers) ?? writers;
}

/**
 * `drawn` is what is marked now. A paragraph whose word list is still arriving
 * keeps its marks, and a word the caret is still in is left until it is
 * finished, so nothing blinks while someone writes.
 */
export function findAll(
  doc: ProseMirrorNode,
  options: ProofingOptions,
  drawn: readonly ProofFinding[] = [],
  caret: number | null = null,
): { findings: ProofFinding[]; waiting: boolean; held: boolean } {
  const findings: ProofFinding[] = [];
  let waiting = false;
  let held = false;
  if (!options.enabled()) return { findings, waiting, held };
  const documentId = options.documentId() ?? "unsaved";
  const ignored = ignoredIn(documentId);
  const fallback = documentLanguage(doc, options.language());
  let paragraphs = 0;
  doc.descendants((node, pos) => {
    if (paragraphs > PARAGRAPHS_PER_PASS * 10) return false;
    if (node.type.spec.code || node.type.name === "equation" || node.type.name === "codeBlock") return false;
    if (!node.isTextblock) return true;
    paragraphs += 1;
    const text = node.textBetween(0, node.content.size, undefined, leaf);
    if (text.length !== node.content.size || !text.trim()) return false;
    const paragraph = checkParagraph(text, fallback, excludedRanges(node));
    if (!paragraph) {
      waiting = true;
      const end = pos + node.nodeSize;
      findings.push(...drawn.filter((finding) => finding.from > pos && finding.to < end));
      return false;
    }
    const blockKey = typeof node.attrs.id === "string" && node.attrs.id ? node.attrs.id : hash(text);
    for (const issue of paragraph.findings) {
      const found = text.slice(issue.from, issue.to);
      const word = issue.kind === "spelling" ? found : undefined;
      if (word && (ignored.has(`word:${word.toLowerCase()}`) || autocorrectChoices().ignored.has(word.toLowerCase()))) continue;
      const key = `${issue.rule}:${found}:${blockKey}:${issue.from}`;
      if (ignored.has(key) || ignored.has(`${issue.rule}:${found}`)) continue;
      const from = pos + 1 + issue.from;
      const to = pos + 1 + issue.to;
      if (word && caret !== null && caret >= from && caret <= to && !drawn.some((mark) => mark.from === from && mark.to === to && mark.word === word)) {
        held = true;
        continue;
      }
      findings.push({ ...issue, from: pos + 1 + issue.from, to: pos + 1 + issue.to, language: paragraph.language, key, ...(word ? { word } : {}) });
    }
    return false;
  });
  return { findings, waiting, held };
}

/** Whether a pass found just what is marked. One with no length is always drawn again: its mark sits on a letter that may be gone. */
export function sameFindings(found: readonly ProofFinding[], drawn: readonly ProofFinding[]) {
  return (
    found.length === drawn.length &&
    found.every((finding, at) => {
      const mark = drawn[at]!;
      return (
        finding.to > finding.from &&
        finding.key === mark.key &&
        finding.from === mark.from &&
        finding.to === mark.to &&
        finding.message === mark.message &&
        finding.language === mark.language &&
        finding.replacements.join("\n") === mark.replacements.join("\n")
      );
    })
  );
}

function decorate(doc: ProseMirrorNode, findings: readonly ProofFinding[]) {
  return DecorationSet.create(
    doc,
    findings.map((finding) => {
      // A finding with no length (a missing "¿") marks the letter after it.
      const to = finding.to > finding.from ? finding.to : Math.min(finding.from + 1, doc.content.size);
      return Decoration.inline(finding.from, to, { class: `proof-mark proof-mark--${finding.kind}`, "data-proof-kind": finding.kind, nodeName: "span" }, { key: finding.key });
    }),
  );
}

export const Proofing = Extension.create<ProofingOptions>({
  name: "proofing",

  addOptions() {
    return { enabled: () => true, documentId: () => undefined, language: () => "en" };
  },

  addProseMirrorPlugins() {
    const options = this.options;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let viewRef: EditorView | null = null;
    /** Whether a word was left because the caret is in it. */
    let held = false;
    const run = () => {
      timer = undefined;
      const view = viewRef;
      if (!view || view.isDestroyed) return;
      const { selection } = view.state;
      const caret = view.hasFocus() && selection.empty ? selection.from : null;
      const drawn = proofingKey.getState(view.state)?.findings ?? [];
      const found = findAll(view.state.doc, options, drawn, caret);
      const { findings } = found;
      held = found.held;
      // Marks already in place are left alone: drawing them again walks the whole document.
      if (sameFindings(findings, drawn)) return;
      view.dispatch(view.state.tr.setMeta(proofingKey, { findings }).setMeta("addToHistory", false));
    };
    const later = (wait = WAIT_MS) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, wait);
    };
    return [
      new Plugin<ProofState>({
        key: proofingKey,
        state: {
          init: () => ({ decorations: DecorationSet.empty, findings: [], version: 0 }),
          apply(transaction: Transaction, value: ProofState, _old: EditorState, next: EditorState): ProofState {
            const fresh = transaction.getMeta(proofingKey) as { findings: ProofFinding[] } | undefined;
            if (fresh) return { decorations: decorate(next.doc, fresh.findings), findings: fresh.findings, version: value.version + 1 };
            if (!transaction.docChanged) return value;
            const decorations = value.decorations.map(transaction.mapping, transaction.doc);
            // A mark the person is typing over goes at once; the rest move with the text until the next pass.
            const findings = value.findings
              .map((finding) => ({ ...finding, from: transaction.mapping.map(finding.from), to: transaction.mapping.map(finding.to, -1) }))
              .filter((finding) => finding.to >= finding.from);
            return { decorations, findings, version: value.version };
          },
        },
        props: {
          decorations: (state) => proofingKey.getState(state)?.decorations,
          handleClick: (view, pos, event) => {
            if (!options.onOpen || event.button !== 0 || event.detail > 1 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
            if (!(event.target instanceof Element) || !event.target.closest(".proof-mark")) return false;
            const finding = proofFindingAt(view, pos);
            if (!finding) return false;
            const start = view.coordsAtPos(finding.from);
            // After the click has put the caret down, which it still does.
            setTimeout(() => {
              if (view.isDestroyed || !view.state.selection.empty) return;
              options.onOpen?.(finding, { x: start.left, y: start.bottom });
            }, 0);
            return false;
          },
        },
        view: (view) => {
          viewRef = view;
          later(60);
          const stop = onDictionaryLoaded(() => later(0));
          const refresh = () => later(0);
          window.addEventListener(PROOFING_REFRESH, refresh);
          return {
            update: (current, previous) => {
              if (current.state.doc !== previous.doc || (held && !current.state.selection.eq(previous.selection))) later();
            },
            destroy: () => {
              stop();
              window.removeEventListener(PROOFING_REFRESH, refresh);
              if (timer) clearTimeout(timer);
              viewRef = null;
            },
          };
        },
      }),
    ];
  },
});

/** Tells every editor to check again (a switch turned, a word ignored, a language read). */
export const PROOFING_REFRESH = "spectra-proofing-refresh";
export const refreshProofing = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROOFING_REFRESH));
};

/* ---- What the menu and the review panel use ---- */

export function proofFindings(state: EditorState): ProofFinding[] {
  return proofingKey.getState(state)?.findings ?? [];
}

/** The finding under a place in the text, with what could replace it. */
export function proofFindingAt(view: EditorView, pos: number): (ProofFinding & { offers: string[] }) | null {
  const finding = proofFindings(view.state).find((candidate) => candidate.from <= pos && pos <= Math.max(candidate.to, candidate.from + 1));
  if (!finding) return null;
  const offers = finding.kind === "spelling" && finding.word && finding.language ? suggestWords(finding.language, finding.word) : finding.replacements;
  return { ...finding, offers };
}

/** Puts a correction in, if the text is still what was found. */
export function applyProofFix(view: EditorView, finding: ProofFinding, replacement: string): boolean {
  const current = view.state.doc.textBetween(finding.from, finding.to, undefined, LEAF);
  const expected = finding.word ?? current;
  if (finding.kind === "spelling" && current !== expected) return false;
  view.dispatch(replacement ? view.state.tr.insertText(replacement, finding.from, finding.to) : view.state.tr.delete(finding.from, finding.to));
  return true;
}

export type IgnoreScope = "once" | "all" | "dictionary";

/** "Ignore" leaves this one; "Ignore all" every one like it in the document; "Add to dictionary" the word everywhere. */
export function ignoreProofFinding(view: EditorView, finding: ProofFinding, scope: IgnoreScope, documentId: string | undefined) {
  const id = documentId ?? "unsaved";
  if (scope === "dictionary" && finding.word) ignoreWord(finding.word.toLowerCase());
  else if (scope === "all") rememberIgnored(id, finding.word ? `word:${finding.word.toLowerCase()}` : `${finding.rule}:${view.state.doc.textBetween(finding.from, finding.to, undefined, LEAF)}`);
  else rememberIgnored(id, finding.key);
  // The mark goes now, not at the next pass.
  const remaining = proofFindings(view.state).filter((candidate) =>
    scope === "once" ? candidate.key !== finding.key : finding.word ? candidate.word?.toLowerCase() !== finding.word.toLowerCase() : candidate.key !== finding.key && !(candidate.rule === finding.rule && view.state.doc.textBetween(candidate.from, candidate.to) === view.state.doc.textBetween(finding.from, finding.to)),
  );
  view.dispatch(view.state.tr.setMeta(proofingKey, { findings: remaining }).setMeta("addToHistory", false));
  if (scope === "dictionary") refreshProofing();
}

export const PROOF_KIND_LABEL: Record<ProofKind, string> = { spelling: "Spelling", grammar: "Grammar", punctuation: "Punctuation", clarity: "Clarity" };
