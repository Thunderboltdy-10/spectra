"use client";

import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { autocorrectChoices, ignoreWord } from "../writing/autocorrect-state";
import { checkGrammar, type ProofIssue, type ProofKind } from "../writing/proofing/grammar";
import { CHECKED_LANGUAGES, detectLanguage, LANGUAGE_NAME, wordLooksForeign, type ProofLanguage } from "../writing/proofing/language";
import { dictionaryReady, knowsWord, onDictionaryLoaded, suggestWords } from "../writing/proofing/dictionaries";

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

const WORD = /[\p{L}][\p{L}\p{M}'’-]*[\p{L}\p{M}]|[\p{L}]/gu;
const SKIP = /https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+|[#@]\w+/g;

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

type Paragraph = { text: string; language: ProofLanguage | null; findings: ProofIssue[] };
/** The same paragraph checks the same: typing in one paragraph re-reads only that one. */
const checked = new Map<string, Paragraph>();

function checkParagraph(text: string, fallback: ProofLanguage, excluded: Array<[number, number]>): Paragraph | null {
  const cacheKey = `${fallback}:${excluded.join(";")}:${text}`;
  const known = checked.get(cacheKey);
  if (known) return known;
  const language = detectLanguage(text, fallback) ?? (text.trim().split(/\s+/).length < 3 ? fallback : null);
  const spelling = language && CHECKED_LANGUAGES.includes(language);
  if (spelling && !dictionaryReady(language)) return null;
  const outside = (from: number, to: number) => !excluded.some(([start, end]) => from < end && to > start);
  const skip: Array<[number, number]> = [];
  for (const match of text.matchAll(SKIP)) skip.push([match.index, match.index + match[0].length]);
  const findings: ProofIssue[] = [];
  if (spelling) {
    for (const match of text.matchAll(WORD)) {
      const word = match[0];
      const from = match.index;
      const to = from + word.length;
      if (!outside(from, to) || skip.some(([start, end]) => from < end && to > start)) continue;
      // Parts of codes, numbers or names: "x2", "COVID", "iPhone", "McDonald".
      if (/[\d_]/.test(text[from - 1] ?? "") || /[\d_]/.test(text[to] ?? "")) continue;
      if (word.length < 2 || (word === word.toUpperCase() && word.length <= 6) || /\p{Ll}\p{Lu}/u.test(word.slice(1))) continue;
      if (wordLooksForeign(word, language)) continue;
      if (autocorrectChoices().ignored.has(word.toLowerCase())) continue;
      if (knowsWord(language, word)) continue;
      // A capitalised word inside a sentence is most likely a name: Word asks, Spectra leaves names alone.
      const sentenceStart = /(^|[.!?…:]\s+["“'‘(«¿¡]*)$/.test(text.slice(0, from));
      if (word[0] !== word[0]!.toLowerCase() && !sentenceStart) continue;
      findings.push({ from, to, kind: "spelling", rule: "spelling", message: `"${word}" isn't in the ${LANGUAGE_NAME[language]} dictionary.`, replacements: [] });
    }
  }
  for (const issue of checkGrammar(text, language)) {
    if (!outside(issue.from, Math.max(issue.to, issue.from + 1))) continue;
    const overlapping = findings.filter((known) => known.from < issue.to && issue.from < known.to);
    // "alot", "dont": a rule that knows the fix says more than "not in the dictionary".
    if (overlapping.length && !(issue.replacements.length && overlapping.every((known) => known.kind === "spelling" && known.from >= issue.from && known.to <= issue.to))) continue;
    for (const known of overlapping) findings.splice(findings.indexOf(known), 1);
    findings.push(issue);
  }
  findings.sort((a, b) => a.from - b.from);
  const paragraph = { text, language, findings };
  if (checked.size > 3_000) checked.clear();
  checked.set(cacheKey, paragraph);
  return paragraph;
}

/* ---- The plugin ---- */

export type ProofingOptions = {
  /** Whether marks are drawn (the toolbar's Spelling and grammar switch). */
  enabled: () => boolean;
  /** The document, for what was ignored in it. */
  documentId: () => string | undefined;
  /** The language a paragraph goes by when it is too short to tell. */
  language: () => ProofLanguage;
};

function findAll(doc: ProseMirrorNode, options: ProofingOptions): { findings: ProofFinding[]; waiting: boolean } {
  const findings: ProofFinding[] = [];
  let waiting = false;
  if (!options.enabled()) return { findings, waiting };
  const documentId = options.documentId() ?? "unsaved";
  const ignored = ignoredIn(documentId);
  const fallback = options.language();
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
      return false;
    }
    const blockKey = typeof node.attrs.id === "string" && node.attrs.id ? node.attrs.id : hash(text);
    for (const issue of paragraph.findings) {
      const found = text.slice(issue.from, issue.to);
      const word = issue.kind === "spelling" ? found : undefined;
      if (word && (ignored.has(`word:${word.toLowerCase()}`) || autocorrectChoices().ignored.has(word.toLowerCase()))) continue;
      const key = `${issue.rule}:${found}:${blockKey}:${issue.from}`;
      if (ignored.has(key) || ignored.has(`${issue.rule}:${found}`)) continue;
      findings.push({ ...issue, from: pos + 1 + issue.from, to: pos + 1 + issue.to, language: paragraph.language, key, ...(word ? { word } : {}) });
    }
    return false;
  });
  return { findings, waiting };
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
    const run = () => {
      timer = undefined;
      const view = viewRef;
      if (!view || view.isDestroyed) return;
      const { findings } = findAll(view.state.doc, options);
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
        },
        view: (view) => {
          viewRef = view;
          later(60);
          const stop = onDictionaryLoaded(() => later(0));
          const refresh = () => later(0);
          window.addEventListener(PROOFING_REFRESH, refresh);
          return {
            update: (current, previous) => {
              if (!current.state.doc.eq(previous.doc)) later();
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
