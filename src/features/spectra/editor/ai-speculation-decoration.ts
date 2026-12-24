import { Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { textHunks } from "../collaboration/hand/text";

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

function decorationsFor(doc: ProseMirrorNode, targets: readonly SpeculativeBlockText[]) {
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
    if (held === target.text || (target.over && !target.over.includes(held))) continue;
    // Written so far, word by word to its end: everything after that point is still to come.
    const reaching = held.startsWith(target.text);
    const hunks = reaching ? [{ start: target.text.length, removed: held.slice(target.text.length), inserted: "" }] : hunksByLine(held, target.text);
    // A table gaining or losing cells is shown as the room has it: words drawn in would land in the wrong cell.
    if (!hunks && block.node.type.name === "table") continue;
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

type SpeculationState = { targets: readonly SpeculativeBlockText[]; decorations: DecorationSet };

export const AiSpeculationDecoration = Extension.create({
  name: "spectraAiSpeculation",
  addProseMirrorPlugins() {
    const key = new PluginKey<SpeculationState>("spectraAiSpeculationState");
    return [
      new Plugin<SpeculationState>({
        key,
        state: {
          init: () => ({ targets: [], decorations: DecorationSet.empty }),
          apply(transaction, previous) {
            const meta = transaction.getMeta(aiSpeculationKey) as readonly SpeculativeBlockText[] | undefined;
            if (meta === undefined && !transaction.docChanged) return previous;
            const targets = meta ?? previous.targets;
            if (!targets.length) return { targets, decorations: DecorationSet.empty };
            return { targets, decorations: decorationsFor(transaction.doc, targets) };
          },
        },
        props: {
          decorations: (state) => key.getState(state)?.decorations,
        },
      }),
    ];
  },
});
