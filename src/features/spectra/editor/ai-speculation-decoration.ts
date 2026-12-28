import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { textHunks } from "../collaboration/hand/text";
import { isLocalCollaborativeDocumentChange } from "./collaboration-change";

/*
 * Someone else's words while they are still writing them.
 *
 * A shared document is bound to the room, so a collaborator's in-flight value
 * cannot replace what the editor shows. Instead each block they are writing is
 * drawn as they have it right now, over whatever the room holds: words they
 * have not typed yet are hidden, and words still on their screen (old text not
 * yet deleted, new text the room has not received) are drawn in place with the
 * marks around them. The document itself is never touched.
 */

export type SpeculativeBlockText = {
  /** The block's stable id, when known. */
  blockId?: string;
  /** The block's position among the top-level blocks, when there is no id. */
  index?: number;
  /** The block's whole text as the writer has it now (lines joined by \n). */
  text: string;
  /**
   * A block the writer is adding, by how far they have got: not reached yet
   * (`pending`, not on screen), a work being carried to this place
   * (`arriving`, its place held open), or just set down (`placed`, it settles).
   */
  arrival?: "pending" | "arriving" | "placed";
  /** Already comes at the pace it is to be read at: drawn exactly as it is. */
  paced?: boolean;
  /**
   * What the room's block reads before and after the edit. Anything else means
   * someone is writing in it: their words are shown, never covered.
   */
  over?: readonly string[];
};

export const aiSpeculationKey = new PluginKey<DecorationSet>("spectraAiSpeculation");

/** Hidden text the presence layer must not count when it finds a caret. */
export const UNWRITTEN_ATTRIBUTE = "data-spectra-unwritten";

/** Classes for a block the writer is adding (see `SpeculativeBlockText.arrival`). */
const ARRIVAL_CLASS = {
  pending: "spectra-ai-pending",
  arriving: "spectra-ai-arriving",
  placed: "spectra-ai-placed",
} as const;

/** Above this many places differing, the block is mid-rewrite; show the room's text. */
const MAX_HUNKS = 12;

/** `next`: at a break between two lines, where the line after it starts. */
type Glyph = { char: string; pos: number | null; next?: number };

/** Where a block's first word goes. */
function firstWordPos(node: ProseMirrorNode, pos: number): number {
  let [current, at] = [node, pos + 1];
  while (!current.isTextblock && current.firstChild) {
    current = current.firstChild;
    at += 1;
  }
  return at;
}

/** The block's text as its semantic block reads it, with where each character is. */
function glyphsOf(node: ProseMirrorNode, start: number): Glyph[] {
  const glyphs: Glyph[] = [];
  const walk = (current: ProseMirrorNode, pos: number) => {
    if (current.isText) {
      const text = current.text ?? "";
      for (let index = 0; index < text.length; index += 1) glyphs.push({ char: text[index]!, pos: pos + index });
      return;
    }
    if (current.type.name === "hardBreak") {
      glyphs.push({ char: "\n", pos });
      return;
    }
    // Runs inside a paragraph read on as one line; anything holding blocks
    // stacks them on lines (documentNodeText reads them the same way).
    const inline =
      current.type.name === "listItem" ||
      current.type.name === "taskItem" ||
      current.isTextblock;
    let childPos = pos + 1;
    current.forEach((child, _offset, index) => {
      if (index > 0 && !inline) glyphs.push({ char: "\n", pos: null, next: firstWordPos(child, childPos) });
      walk(child, childPos);
      childPos += child.nodeSize;
    });
  };
  walk(node, start);
  return glyphs;
}

function findBlock(doc: ProseMirrorNode, target: SpeculativeBlockText) {
  let byId: { node: ProseMirrorNode; pos: number } | null = null;
  let byIndex: { node: ProseMirrorNode; pos: number } | null = null;
  doc.forEach((node, offset, index) => {
    if (target.blockId && node.attrs.blockId === target.blockId) byId ??= { node, pos: offset };
    if (index === target.index) byIndex = { node, pos: offset };
  });
  return byId ?? (byIndex as { node: ProseMirrorNode; pos: number } | null);
}

function writtenWidget(text: string) {
  return () => {
    const span = document.createElement("span");
    span.className = "spectra-ai-written";
    span.textContent = text;
    return span;
  };
}

function hideAll(decorations: Decoration[], glyphs: readonly Glyph[]) {
  let from: number | null = null;
  let to = 0;
  for (const glyph of glyphs) {
    if (glyph.pos === null) continue;
    if (from !== null && glyph.pos === to) {
      to = glyph.pos + 1;
      continue;
    }
    if (from !== null) decorations.push(Decoration.inline(from, to, { class: "spectra-ai-unwritten", [UNWRITTEN_ATTRIBUTE]: "true" }));
    from = glyph.pos;
    to = glyph.pos + 1;
  }
  if (from !== null) decorations.push(Decoration.inline(from, to, { class: "spectra-ai-unwritten", [UNWRITTEN_ATTRIBUTE]: "true" }));
}

/**
 * What differs, each line (a list item, a cell) against its own, so words never
 * run from one into another. A line rewritten through and through is one change.
 * Null when the lines themselves changed too much to say where.
 */
function hunksByLine(held: string, text: string) {
  const [lines, wanted] = [held.split("\n"), text.split("\n")];
  if (lines.length !== wanted.length) {
    const hunks = textHunks(held, text);
    return hunks.length > MAX_HUNKS ? null : hunks;
  }
  let start = 0;
  return lines.flatMap((line, index) => {
    const from = start;
    start += line.length + 1;
    const hunks = textHunks(line, wanted[index]!);
    return hunks.length > MAX_HUNKS
      ? [{ start: from, removed: line, inserted: wanted[index]! }]
      : hunks.map((hunk) => ({ ...hunk, start: from + hunk.start }));
  });
}

/** A word that has just been written: where it is in its block, and when it is dry. */
type Ink = { block: string; from: number; word: string; delay: number; until: number };
/** One word follows another by this long, however many arrive at once. */
const INK_STEP_MS = 16;
/** As long as the ink takes to dry (spectra-hand.css). */
const INK_MS = 440;

const blockKey = (target: SpeculativeBlockText) => target.blockId ?? `at:${target.index ?? -1}`;

/** The words each block has now and had not before, added to those still wet. */
function inkOf(targets: readonly SpeculativeBlockText[], written: ReadonlyMap<string, string>, wet: readonly Ink[], now: number): Ink[] {
  const ink = wet.filter((entry) => entry.until > now);
  for (const target of targets) {
    if (target.arrival) continue;
    const block = blockKey(target);
    const before = written.get(block) ?? target.over?.[0] ?? "";
    const { text } = target;
    if (text.length <= before.length) continue;
    let from = 0;
    while (from < before.length && before[from] === text[from]) from += 1;
    let tail = 0;
    while (tail < before.length - from && before[before.length - 1 - tail] === text[text.length - 1 - tail]) tail += 1;
    // Words of a moment ago that are still to appear come first, so a sentence never fills in from its end.
    const waits = Math.max(0, ...ink.filter((entry) => entry.block === block && entry.from < from).map((entry) => entry.until - INK_MS + INK_STEP_MS - now));
    let nth = 0;
    for (const match of text.slice(from, text.length - tail).matchAll(/\S+/g)) {
      const delay = Math.round(waits) + nth * INK_STEP_MS;
      ink.push({ block, from: from + match.index, word: match[0], delay, until: now + delay + INK_MS });
      nth += 1;
    }
  }
  return ink;
}

function decorationsFor(doc: ProseMirrorNode, targets: readonly SpeculativeBlockText[], wet: readonly Ink[] = []) {
  const decorations: Decoration[] = [];
  for (const target of targets) {
    const block = findBlock(doc, target);
    if (!block) continue;
    if (target.arrival) {
      decorations.push(
        Decoration.node(block.pos, block.pos + block.node.nodeSize, {
          class: ARRIVAL_CLASS[target.arrival],
          ...(target.arrival === "placed" ? {} : { [UNWRITTEN_ATTRIBUTE]: "true", "aria-hidden": "true" }),
        }),
      );
      continue;
    }
    const glyphs = glyphsOf(block.node, block.pos);
    const held = glyphs.map((glyph) => glyph.char).join("");
    // Reworded in the room already, the words are drawn in instead: ink on some of them only would look torn.
    for (const ink of (target.over?.length ?? 0) > 2 ? [] : wet) {
      // Only where the page has the same words at the same place: anything else is someone's own.
      if (ink.block !== blockKey(target) || held.slice(ink.from, ink.from + ink.word.length) !== ink.word || !target.text.startsWith(held.slice(0, ink.from + ink.word.length))) continue;
      const [first, last] = [glyphs[ink.from]?.pos, glyphs[ink.from + ink.word.length - 1]?.pos];
      if (first !== null && first !== undefined && last !== null && last !== undefined && last - first === ink.word.length - 1)
        decorations.push(Decoration.inline(first, last + 1, { class: "spectra-ink", ...(ink.delay ? { style: `animation-delay:${ink.delay}ms` } : {}) }));
    }
    if (held === target.text || (target.over && !target.over.includes(held))) continue;
    // Written so far, word by word to its end: everything after that point is still to come.
    const reaching = held.startsWith(target.text);
    // A table gaining or losing cells is shown as the room has it: words drawn in would land in the wrong cell.
    if (!reaching && block.node.type.name === "table" && held.split("\n").length !== target.text.split("\n").length) continue;
    const hunks = reaching ? [{ start: target.text.length, removed: held.slice(target.text.length), inserted: "" }] : hunksByLine(held, target.text);
    const end = block.pos + block.node.nodeSize - 1;
    if (!hunks) {
      // Rewritten through and through (a paragraph turned into a list, say):
      // the room's words are hidden and the writer's are drawn in whole.
      hideAll(decorations, glyphs);
      if (target.text) decorations.push(Decoration.widget(Math.min(end, block.pos + 1), writtenWidget(target.text), { side: -1, key: `spectra-ai-written:${block.pos}:whole:${target.text.length}` }));
      continue;
    }
    const positionAt = (offset: number) => {
      const [here, before] = [glyphs[offset], glyphs[offset - 1]];
      if (here && here.pos !== null) return here.pos;
      // The end of a line (a list item, a cell) is its own: never the start of the next one.
      if (before && before.pos !== null) return before.pos + 1;
      if (before?.next !== undefined) return before.next;
      if (!before) return firstWordPos(block.node, block.pos);
      for (let index = offset; index < glyphs.length; index += 1)
        if (glyphs[index]!.pos !== null) return glyphs[index]!.pos!;
      for (let index = Math.min(offset, glyphs.length) - 1; index >= 0; index -= 1)
        if (glyphs[index]!.pos !== null) return glyphs[index]!.pos! + 1;
      return Math.min(end, block.pos + 1);
    };
    // What is drawn further on (an equation, a caption's number) is not there yet either.
    if (reaching) {
      const reached = positionAt(target.text.length);
      block.node.descendants((node, offset) => {
        const pos = block.pos + 1 + offset;
        if (node.isInline && node.isLeaf && !node.isText && pos >= reached)
          decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: "spectra-ai-unwritten", [UNWRITTEN_ATTRIBUTE]: "true" }));
      });
    }
    for (const hunk of hunks) {
      // Not yet written here: hidden, run by run.
      let runFrom: number | null = null;
      let runTo = 0;
      const closeRun = () => {
        if (runFrom !== null)
          decorations.push(Decoration.inline(runFrom, runTo, { class: "spectra-ai-unwritten", [UNWRITTEN_ATTRIBUTE]: "true" }));
        runFrom = null;
      };
      for (let index = hunk.start; index < hunk.start + hunk.removed.length; index += 1) {
        const pos = glyphs[index]?.pos;
        if (pos === null || pos === undefined) {
          closeRun();
          continue;
        }
        if (runFrom !== null && pos === runTo) runTo = pos + 1;
        else {
          closeRun();
          runFrom = pos;
          runTo = pos + 1;
        }
      }
      closeRun();
      // Still on the writer's screen: drawn in, in the marks around it.
      if (hunk.inserted) {
        const pos = positionAt(hunk.start);
        const marks = doc.resolve(Math.min(pos, doc.content.size)).marks();
        decorations.push(
          Decoration.widget(pos, writtenWidget(hunk.inserted), {
            side: -1,
            marks,
            key: `spectra-ai-written:${pos}:${hunk.inserted}`,
          }),
        );
      }
    }
  }
  return decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/** A block the person here typed in is theirs for this long: nothing is drawn over their words or under their caret. */
const OWN_MS = 10_000;
/** The block the person is writing in on this screen, and until when it is theirs. */
type Own = { block: string; until: number };
type SpeculationState = { targets: readonly SpeculativeBlockText[]; decorations: DecorationSet; written: ReadonlyMap<string, string>; wet: readonly Ink[]; own: Own | null };

/** Who is writing where, after a change: only the person's own typing makes a block theirs. */
function ownAfter(transaction: Transaction, own: Own | null, now: number): Own | null {
  if (!isLocalCollaborativeDocumentChange(transaction)) return own && own.until > now ? own : null;
  const { $head } = transaction.selection;
  const block = $head.depth ? $head.node(1).attrs.blockId : undefined;
  return typeof block === "string" && block ? { block, until: now + OWN_MS } : own;
}

const besides = (targets: readonly SpeculativeBlockText[], own: Own | null) =>
  own ? targets.filter((target) => target.arrival || target.blockId !== own.block) : targets;
const writtenIn = (targets: readonly SpeculativeBlockText[]) => new Map(targets.filter((target) => !target.arrival).map((target) => [blockKey(target), target.text]));
const NOTHING_WRITTEN: Pick<SpeculationState, "written" | "wet"> = { written: new Map(), wet: [] };

export type AiSpeculationOptions = {
  /** What is being written as the editor opens: its first frame must not show the finished words. */
  initial: () => readonly SpeculativeBlockText[];
};

export const AiSpeculationDecoration = Extension.create<AiSpeculationOptions>({
  name: "spectraAiSpeculation",
  addOptions() {
    return { initial: () => [] };
  },
  addProseMirrorPlugins() {
    const { initial } = this.options;
    const key = new PluginKey<SpeculationState>("spectraAiSpeculationState");
    return [
      new Plugin<SpeculationState>({
        key,
        state: {
          init: (_config, state) => {
            const targets = initial();
            return { targets, decorations: decorationsFor(state.doc, targets), written: writtenIn(targets), wet: [], own: null };
          },
          apply(transaction, previous) {
            const meta = transaction.getMeta(aiSpeculationKey) as readonly SpeculativeBlockText[] | undefined;
            if (meta === undefined && !transaction.docChanged) return previous;
            const targets = meta ?? previous.targets;
            const now = Date.now();
            const own = ownAfter(transaction, previous.own, now);
            if (!targets.length) return { targets, decorations: DecorationSet.empty, ...NOTHING_WRITTEN, own };
            const wet = meta ? inkOf(targets, previous.written, previous.wet, now) : previous.wet;
            const written = meta ? writtenIn(targets) : previous.written;
            return { targets, decorations: decorationsFor(transaction.doc, besides(targets, own), wet), written, wet, own };
          },
        },
        props: {
          decorations: (state) => key.getState(state)?.decorations,
        },
      }),
    ];
  },
});
