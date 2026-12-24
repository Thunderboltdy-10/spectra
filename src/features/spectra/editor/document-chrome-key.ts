import type { Editor } from "@tiptap/core";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { heldFormat } from "./format-painter";
import { proofFindings } from "./proofing";

/*
 * What the bars around a document show about the caret, as one comparable
 * string. The studio draws again when this changes, so a letter typed into a
 * paragraph costs the page and nothing around it. Anything counted over the
 * whole text (words, headings, citations) waits for the typing to settle.
 */

const SEEN = new WeakMap<object, number>();
let next = 0;

/** A node keeps its attributes object while its words change, so its identity says whether its look did. */
function identity(value: object): number {
  let id = SEEN.get(value);
  if (id === undefined) SEEN.set(value, (id = next += 1));
  return id;
}

/** Things beside the caret that open a tab of their own. */
const OBJECTS = new Set(["image", "nativeDocxImage", "equation", "inlineEquation"]);

export function documentChromeKey(editor: Editor): string {
  const { state } = editor;
  const { selection, storedMarks } = state;
  const { $from, from, to } = selection;
  // A selection's look is read over its whole range, so any change to it counts.
  if (!selection.empty) return `range ${from} ${to} ${identity(state.doc)}`;
  const parts: Array<string | number> = [];
  for (const mark of storedMarks ?? $from.marks()) parts.push(mark.type.name, identity(mark.attrs));
  parts.push("|");
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    parts.push(node.type.name, identity(node.attrs));
  }
  const after = $from.nodeAfter;
  if (after && OBJECTS.has(after.type.name)) parts.push("|", after.type.name, from, identity(after.attrs));
  const shared = yUndoPluginKey.getState(state)?.undoManager;
  parts.push("|", ...(shared ? [Number(shared.canUndo()), Number(shared.canRedo())] : [Number(editor.can().undo?.() ?? false), Number(editor.can().redo?.() ?? false)]));
  const brush = heldFormat(state);
  parts.push("|", brush ? identity(brush) : 0, proofFindings(state).length);
  return parts.join(" ");
}
