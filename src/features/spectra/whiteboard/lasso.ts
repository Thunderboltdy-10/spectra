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
import { rotatedBounds } from "./resize";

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
  if (!x.length) return false;
  let length = 0;
  for (let index = 1; index < x.length; index += 1) {
    length += Math.hypot(x[index]! - x[index - 1]!, y[index]! - y[index - 1]!);
  }
  if (!length) return insideLoop(loop, x[0]!, y[0]!);
  // Sample by distance so a long segment with few points counts the same
  // whether it was recorded slowly or simplified after the pen lifted.
  const samples = 32;
  const step = length / samples;
  let inside = 0, walked = 0, next = step / 2;
  for (let index = 1; index < x.length; index += 1) {
    const startX = x[index - 1]!, startY = y[index - 1]!;
    const dx = x[index]! - startX, dy = y[index]! - startY;
    const segment = Math.hypot(dx, dy);
    while (segment && next <= walked + segment) {
      const fraction = (next - walked) / segment;
      if (insideLoop(loop, startX + dx * fraction, startY + dy * fraction)) inside += 1;
      next += step;
    }
    walked += segment;
  }
  return inside >= samples * 0.75;
}

/** Seven of nine points across the object inside the loop. */
function boxInside(loop: readonly LassoPoint[], node: WhiteboardNode) {
  let inside = 0;
  const angle = node.rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const cx = node.x + node.width / 2, cy = node.y + node.height / 2;
  for (const fx of [-0.45, 0, 0.45]) for (const fy of [-0.45, 0, 0.45]) {
    const dx = node.width * fx, dy = node.height * fy;
    if (insideLoop(loop, cx + dx * cos - dy * sin, cy + dx * sin + dy * cos)) inside += 1;
  }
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
  const bounds = { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity };
  for (const point of loop) {
    bounds.x = Math.min(bounds.x, point.x);
    bounds.y = Math.min(bounds.y, point.y);
    bounds.right = Math.max(bounds.right, point.x);
    bounds.bottom = Math.max(bounds.bottom, point.y);
  }
  const added: WhiteboardNode[] = [];
  const lockedLayers = new Set(board.layers.filter((layer) => layer.locked).map((layer) => layer.id));
  for (const [index, node] of board.nodes.entries()) {
    if (!candidates.has(node.id)) continue;
    const box = rotatedBounds(node, node.rotation);
    if (box.x > bounds.right || box.y > bounds.bottom || box.x + box.width < bounds.x || box.y + box.height < bounds.y) continue;
    if (node.type !== "drawing") {
      if (boxInside(loop, node)) ids.push(node.id);
      continue;
    }
    const strokes = placedStrokes(node);
    const picked = strokes.filter((stroke) => strokeInside(loop, stroke));
    if (!picked.length) continue;
    const canSplit = splitInk && !node.locked && !lockedLayers.has(node.layerId);
    if (picked.length === strokes.length || (!canSplit && picked.length * 2 >= strokes.length)) {
      ids.push(node.id);
      continue;
    }
    if (!canSplit) continue;
    const pickedIds = new Set(picked.map((stroke) => stroke.id));
    const rest = strokes.filter((stroke) => !pickedIds.has(stroke.id));
    const { provenance, ...base } = node;
    const part: WhiteboardNode = { ...base, id: `ink-${token()}`, content: {} };
    if (provenance) {
      const { sourceId: _sourceId, ...kept } = provenance;
      part.provenance = kept as WhiteboardNode["provenance"];
    }
    repackDrawing(part, picked);
    const trimmed = { ...node };
    repackDrawing(trimmed, rest);
    board.nodes[index] = trimmed;
    added.push(part);
    ids.push(part.id);
    split = true;
  }
  board.nodes.push(...added);
  return { ids, split };
}
