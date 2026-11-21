/**
 * Lasso selection, as in OneNote: what a freehand loop encloses is picked.
 * Ink is picked stroke by stroke, so a few words of handwriting can be taken
 * out of a drawing that also holds the rest of the page. Those strokes become
 * a drawing of their own (OneNote keeps every stroke separately, so nothing
 * changes there until they are moved).
 *
 * Pure: edits the board it is given (a draft).
 */
import type { WhiteboardContent, WhiteboardNode } from "./model";
import { placedStrokes, repackDrawing, type Placed } from "./ink-edit";

export type LassoPoint = { x: number; y: number };

/** Even-odd test of a point against a closed loop. */
export function insideLoop(loop: readonly LassoPoint[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i, i += 1) {
    const a = loop[i]!, b = loop[j]!;
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Most of a stroke inside the loop: a loop drawn quickly clips the ends of words. */
function strokeInside(loop: readonly LassoPoint[], stroke: Placed) {
  const { x, y } = stroke.points;
  const step = Math.max(1, Math.floor(x.length / 24));
  let inside = 0, total = 0;
  for (let index = 0; index < x.length; index += step) {
    total += 1;
    if (insideLoop(loop, x[index]!, y[index]!)) inside += 1;
  }
  return total > 0 && inside / total >= 0.75;
}

/** Seven of nine points across the object inside the loop. */
function boxInside(loop: readonly LassoPoint[], node: Pick<WhiteboardNode, "x" | "y" | "width" | "height">) {
  let inside = 0;
  for (const fx of [0.05, 0.5, 0.95]) for (const fy of [0.05, 0.5, 0.95])
    if (insideLoop(loop, node.x + node.width * fx, node.y + node.height * fy)) inside += 1;
  return inside >= 7;
}

let counter = 0;
const token = () => `${Date.now().toString(36)}${(counter = (counter + 1) % 1_000_000).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Pick what the loop encloses among `candidates` (the objects one could click
 * on this page). Drawings only partly enclosed are split, and the enclosed
 * strokes are picked. Returns the picked ids and whether the board changed.
 */
export function lassoPick(board: WhiteboardContent, loop: readonly LassoPoint[], candidates: ReadonlySet<string>, splitInk = true) {
  const ids: string[] = [];
  let split = false;
  if (loop.length < 3) return { ids, split };
  const xs = loop.map((point) => point.x), ys = loop.map((point) => point.y);
  const bounds = { x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  const added: WhiteboardNode[] = [];
  for (const node of board.nodes) {
    if (!candidates.has(node.id)) continue;
    if (node.x > bounds.right || node.y > bounds.bottom || node.x + node.width < bounds.x || node.y + node.height < bounds.y) continue;
    if (node.type !== "drawing") {
      if (boxInside(loop, node)) ids.push(node.id);
      continue;
    }
    const strokes = placedStrokes(node);
    const picked = strokes.filter((stroke) => strokeInside(loop, stroke));
    if (!picked.length) continue;
    // A board that cannot be edited picks whole drawings, by majority.
    if (picked.length === strokes.length || (!splitInk && picked.length * 2 >= strokes.length)) {
      ids.push(node.id);
      continue;
    }
    if (!splitInk) continue;
    const pickedIds = new Set(picked.map((stroke) => stroke.id));
    const rest = strokes.filter((stroke) => !pickedIds.has(stroke.id));
    const { provenance, ...base } = node;
    const part: WhiteboardNode = { ...base, id: `ink-${token()}`, content: {} };
    if (provenance) {
      const { sourceId: _sourceId, ...kept } = provenance;
      part.provenance = kept as WhiteboardNode["provenance"];
    }
    repackDrawing(part, picked);
    repackDrawing(node, rest);
    added.push(part);
    ids.push(part.id);
    split = true;
  }
  board.nodes.push(...added);
  return { ids, split };
}
