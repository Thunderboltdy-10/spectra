import { Extension } from "@tiptap/core";
import { DOMSerializer, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { fingerprint, type SuggestedChange } from "../../../../shared/suggested-edits";
import { changedRanges, wordDiff } from "../collaboration/word-diff";
import { equationHtml } from "../components/conflict-runs";

/*
 * Spectra's suggested edits, drawn where they would go (docs/ai/HARNESS.md,
 * "Suggested edits"). A few words changed read in the paragraph itself: what
 * would go is struck through and what would come is tinted beside it. Anything
 * larger is drawn whole under its block, in the page's own type. Each has its
 * reason and Accept or Decline on a line of its own.
 *
 * The document is never changed by drawing. Accepting is the person's own
 * edit: one transaction, saved, shared and undone like typing.
 */

export type InPlaceSuggestion = SuggestedChange & { id: string; why?: string };
export type SuggestionAnswer = "accepted" | "declined";

type Shown = { changes: readonly InPlaceSuggestion[]; current: string | null };
export const suggestedEditKey = new PluginKey<{ shown: Shown; set: DecorationSet; fits: ReadonlySet<string> }>("spectraSuggestedEdit");

type Block = { node: ProseMirrorNode; pos: number };

/** Every block an edit can be about: the document's own, never one inside another. */
function blocksOf(doc: ProseMirrorNode) {
  const blocks = new Map<string, Block>();
  doc.forEach((node, pos) => {
    if (typeof node.attrs.blockId === "string") blocks.set(node.attrs.blockId, { node, pos });
  });
  return blocks;
}

function nodeOf(schema: Schema, value: string | undefined) {
  try {
    const node = schema.nodeFromJSON(JSON.parse(value ?? "null"));
    node.check();
    return node;
  } catch {
    return null;
  }
}

const endOf = (block: Block) => block.pos + block.node.nodeSize;

/** Where an addition goes: after its neighbour, or last when that has gone. */
function placeFor(doc: ProseMirrorNode, blocks: ReadonlyMap<string, Block>, change: SuggestedChange) {
  if (change.after === null) return 0;
  const after = blocks.get(change.after ?? "");
  return after ? endOf(after) : doc.content.size;
}

function fitsIn(blocks: ReadonlyMap<string, Block>, change: SuggestedChange) {
  const block = blocks.get(change.regionId);
  if (change.kind === "add") return !block;
  if (!block) return false;
  return change.kind === "note" || fingerprint(block.node.toJSON()) === change.base;
}

/** Makes the changes that still fit, as one edit, and says which those were. */
export function acceptSuggestions(state: EditorState, changes: readonly InPlaceSuggestion[]): { tr: Transaction; ids: string[] } {
  const tr = state.tr;
  const ids: string[] = [];
  for (const change of changes) {
    // Found again each time: the one before has moved what follows.
    const blocks = blocksOf(tr.doc);
    if (!fitsIn(blocks, change)) continue;
    const block = blocks.get(change.regionId);
    if (change.kind !== "note") {
      const node = change.kind === "remove" ? null : nodeOf(state.schema, change.value);
      if (change.kind === "add" && node) tr.insert(placeFor(tr.doc, blocks, change), node);
      else if (change.kind === "change" && node && block) tr.replaceWith(block.pos, endOf(block), node);
      else if (change.kind === "remove" && block) tr.delete(block.pos, endOf(block));
      else continue;
    }
    ids.push(change.id);
  }
  return { tr: tr.scrollIntoView(), ids };
}

/** Everything in a block that isn't words, and how each run is styled: a change there can't be told by words alone. */
function beyondWords(node: ProseMirrorNode) {
  const parts: string[] = [node.type.name];
  node.descendants((child) => {
    if (child.isText) for (const mark of child.marks) parts.push(`${mark.type.name}:${child.text}`);
    else parts.push(`${child.type.name}:${String(child.attrs.latex ?? "")}`);
    return true;
  });
  return parts.join("|");
}

/** How much of the smaller text the two share, before a rewrite reads better whole than word by word. */
const WORD_BY_WORD = 0.45;

function element(tag: string, className: string, text?: string) {
  const made = document.createElement(tag);
  made.className = className;
  if (text !== undefined) made.textContent = text;
  return made;
}

/** A block as the page would draw it. */
function drawn(schema: Schema, node: ProseMirrorNode) {
  const root = element("div", "spectra-suggested-block");
  const made = DOMSerializer.fromSchema(schema).serializeNode(node);
  if (made instanceof HTMLElement) {
    // It isn't in the document yet: nothing should find it by the block's id.
    for (const each of [made, ...made.querySelectorAll("[data-block-id]")]) each.removeAttribute("data-block-id");
    const equations: ProseMirrorNode[] = [];
    if (node.isAtom && node.attrs.latex) equations.push(node);
    node.descendants((child) => {
      if (child.attrs.latex) equations.push(child);
      return true;
    });
    const places = made.matches("[data-latex]") ? [made] : [...made.querySelectorAll<HTMLElement>("[data-latex]")];
    places.forEach((place, at) => {
      if (equations[at]) place.innerHTML = equationHtml(String(equations[at].attrs.latex), equations[at].isBlock);
    });
  }
  root.append(made);
  return root;
}

type Answer = (id: string, answer: SuggestionAnswer) => void;

function choices(change: InPlaceSuggestion, answer: Answer) {
  const row = element("div", "spectra-suggested-row");
  if (change.why) row.append(element("span", "spectra-suggested-why", change.why));
  const button = (label: string, said: SuggestionAnswer, main: boolean) => {
    const made = element("button", "spectra-suggested-button", label) as HTMLButtonElement;
    made.type = "button";
    made.dataset.answer = said;
    if (main) made.dataset.main = "";
    made.addEventListener("mousedown", (event) => event.preventDefault());
    made.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      answer(change.id, said);
    });
    return made;
  };
  const buttons = element("span", "spectra-suggested-buttons");
  if (change.kind === "note") buttons.append(button("Got it", "accepted", false));
  else buttons.append(button(change.kind === "remove" ? "Take out" : "Accept", "accepted", true), button("Decline", "declined", false));
  row.append(buttons);
  return row;
}

const SAYS: Record<SuggestedChange["kind"], string> = { change: "Suggested change", add: "Suggested addition", remove: "Suggested removal", note: "Note from Spectra" };

function slip(change: InPlaceSuggestion, answer: Answer, current: boolean, body: () => Node | null) {
  return () => {
    const root = element("div", "spectra-suggested");
    root.contentEditable = "false";
    root.dataset.kind = change.kind;
    root.dataset.suggestion = change.id;
    if (current) root.dataset.current = "";
    root.setAttribute("role", "group");
    root.setAttribute("aria-label", SAYS[change.kind]);
    const made = body();
    if (made) root.append(made);
    root.append(choices(change, answer));
    return root;
  };
}

/** The small differences drawn in the paragraph, or null when it should be drawn whole. */
function inWords(block: Block, next: ProseMirrorNode, id: string): Decoration[] | null {
  if (!block.node.isTextblock || beyondWords(block.node) !== beyondWords(next)) return null;
  const before = block.node.textContent;
  const segments = wordDiff(before, next.textContent);
  const same = segments.reduce((total, segment) => total + (segment.kind === "same" ? segment.text.length : 0), 0);
  if (same < Math.min(before.length, next.textContent.length) * WORD_BY_WORD) return null;
  // Text positions, past the equations and pictures between the words.
  const runs: Array<{ from: number; at: number; length: number }> = [];
  let seen = 0;
  block.node.forEach((child, offset) => {
    if (!child.isText) return;
    runs.push({ from: seen, at: block.pos + 1 + offset, length: child.text!.length });
    seen += child.text!.length;
  });
  const position = (offset: number) => {
    const run = runs.find((each) => offset <= each.from + each.length);
    return run ? run.at + (offset - run.from) : block.pos + 1 + block.node.content.size;
  };
  const made = changedRanges(segments).before.map((span) => Decoration.inline(position(span.start), position(span.end), { class: "spectra-suggested-out" }));
  let at = 0;
  segments.forEach((segment, index) => {
    if (segment.kind !== "added") at += segment.text.length;
    else
      made.push(
        Decoration.widget(position(at), () => {
          const mark = element("ins", "spectra-suggested-in", segment.text);
          mark.contentEditable = "false";
          return mark;
        }, { side: 1, key: `in:${id}:${index}:${segment.text}`, ignoreSelection: true, stopEvent: () => true }),
      );
  });
  return made;
}

function draw(state: EditorState, shown: Shown, answer: Answer) {
  const { doc, schema } = state;
  if (!shown.changes.length) return { set: DecorationSet.empty, fits: new Set<string>() };
  const blocks = blocksOf(doc);
  const fits = new Set<string>();
  const made: Decoration[] = [];
  shown.changes.forEach((change, order) => {
    if (!fitsIn(blocks, change)) return;
    const block = blocks.get(change.regionId);
    const next = change.kind === "change" || change.kind === "add" ? nodeOf(schema, change.value) : null;
    if ((change.kind === "change" || change.kind === "add") && !next) return;
    fits.add(change.id);
    const current = shown.current === change.id;
    const words = change.kind === "change" ? inWords(block!, next!, change.id) : null;
    if (words) made.push(...words);
    if (block) made.push(Decoration.node(block.pos, endOf(block), { class: `spectra-suggested-target${change.kind === "remove" || (change.kind === "change" && !words) ? " spectra-suggested-going" : ""}`, ...(current ? { "data-suggested-current": "" } : {}) }));
    made.push(
      Decoration.widget(block ? endOf(block) : placeFor(doc, blocks, change), slip(change, answer, current, () => (next && !words ? drawn(schema, next) : null)), {
        side: -1 + order / 1_000,
        key: `suggested:${change.id}:${current}:${words ? "words" : "whole"}`,
        ignoreSelection: true,
        stopEvent: () => true,
      }),
    );
  });
  return { set: DecorationSet.create(doc, made), fits };
}

const NONE: Shown = { changes: [], current: null };

/** Draws these; the same ones again cost nothing. */
export function showSuggestions(view: EditorView, shown: Shown) {
  if (!shown.changes.length && !suggestedEditKey.getState(view.state)?.shown.changes.length) return;
  view.dispatch(view.state.tr.setMeta(suggestedEditKey, shown).setMeta("addToHistory", false));
}

export const SuggestedEditDecoration = Extension.create<{ answer: Answer; fits: (ids: ReadonlySet<string>) => void }>({
  name: "spectraSuggestedEdit",

  addOptions() {
    return { answer: () => undefined, fits: () => undefined };
  },

  addProseMirrorPlugins() {
    const { answer, fits } = this.options;
    return [
      new Plugin({
        key: suggestedEditKey,
        state: {
          init: () => ({ shown: NONE, set: DecorationSet.empty, fits: new Set<string>() as ReadonlySet<string> }),
          apply: (tr, previous, _old, next) => {
            const incoming = tr.getMeta(suggestedEditKey) as Shown | undefined;
            if (incoming) return { shown: incoming, ...draw(next, incoming, answer) };
            if (!tr.docChanged || !previous.shown.changes.length) return previous;
            return { shown: previous.shown, ...draw(next, previous.shown, answer) };
          },
        },
        props: { decorations: (state) => suggestedEditKey.getState(state)?.set },
        view: () => ({
          update: (view, before) => {
            const now = suggestedEditKey.getState(view.state);
            const then = suggestedEditKey.getState(before);
            if (now && now.fits !== then?.fits && (now.shown !== then?.shown || now.fits.size !== then?.fits.size)) fits(now.fits);
          },
        }),
      }),
    ];
  },
});
