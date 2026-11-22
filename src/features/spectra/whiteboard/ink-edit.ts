/**
 * Ink edits on a board, shared by the pen in the studio and the assistant's
 * board tools, so a stroke one draws and a stroke the other draws land the
 * same way: in a drawing node near it, or in a new one.
 *
 * Pure: edits the board it is given (a draft).
 */
import type { WhiteboardContent, WhiteboardNode } from "./model";
import { rotatedBounds } from "./resize";
import {
  inkContent,
  inkNodeFrame,
  inkScale,
  packInto,
  strokeHit,
  strokeToBoard,
  type InkPoints,
  type InkStroke,
  type InkTool,
  type Rect,
} from "./ink";

/** How near, in board px, a new stroke has to be to join a drawing. */
export const JOIN_PX = 32;
/** A drawing holds at most this many strokes; the next starts another. */
export const MAX_DRAWING_STROKES = 400;

export const PEN_COLORS = ["#1f1f1f", "#2f5fb3", "#c23b3b", "#2e7d4f", "#7a4fb5"] as const;
export const HIGHLIGHTER_COLORS = ["#ffe066", "#8be08b", "#7fd3f7", "#ffa3d1"] as const;
export const PEN_WIDTHS = { pen: [1.5, 2.5, 4.5], highlighter: [10, 16, 24] } as const satisfies Record<InkTool, readonly number[]>;

export type Placed = Omit<InkStroke, "p" | "q"> & { points: InkPoints };

let counter = 0;
function token() {
  counter = (counter + 1) % 1_000_000;
  return `${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** A drawing's strokes in board coordinates, widths included. */
export function placedStrokes(node: WhiteboardNode): Placed[] {
  const content = inkContent(node.content);
  const scale = inkScale(node, content.box);
  return content.strokes.map(({ p: _p, q: _q, ...stroke }) => ({
    ...stroke,
    width: stroke.width * scale,
    points: strokeToBoard(node, content.box, { ...stroke, p: _p, ...(_q ? { q: _q } : {}) }),
  }));
}

/** Put strokes (board coordinates) into a node, refitting its frame around them. */
export function repackDrawing(node: WhiteboardNode, strokes: Placed[]) {
  const frame = inkNodeFrame(strokes);
  Object.assign(node, { ...frame, rotation: 0, content: packInto(frame, strokes) });
}

function near(a: Rect, b: Rect, margin: number) {
  return a.x - margin <= b.x + b.width && b.x - margin <= a.x + a.width &&
    a.y - margin <= b.y + b.height && b.y - margin <= a.y + a.height;
}

export type NewStroke = {
  pageId: string;
  layerId: string;
  points: InkPoints;
  tool: InkTool;
  color: string;
  /** Board px. */
  width: number;
  /** A drawing to add to, when the caller already knows it. */
  nodeId?: string;
  /** Start a drawing of its own instead of joining one nearby. */
  alone?: boolean;
};

/** Add one stroke. Returns the drawing node it went into. */
export function addInkStroke(board: WhiteboardContent, input: NewStroke): string {
  const stroke: Placed = { id: `k-${token()}`, tool: input.tool, color: input.color.toLowerCase(), width: input.width, points: input.points };
  const lockedLayers = new Set(board.layers.filter((layer) => layer.locked).map((layer) => layer.id));
  const bounds = inkNodeFrame([stroke]);
  const target = input.nodeId
    ? board.nodes.find((node) => node.id === input.nodeId && node.type === "drawing")
    : input.alone ? undefined : board.nodes
      .filter((node) => node.type === "drawing" && node.pageId === input.pageId && node.layerId === input.layerId &&
        !node.locked && !node.hidden && !lockedLayers.has(node.layerId) && near(rotatedBounds(node, node.rotation), bounds, JOIN_PX) &&
        inkContent(node.content).strokes.length < MAX_DRAWING_STROKES)
      .sort((a, b) => b.zIndex - a.zIndex)[0];
  if (target) {
    const next = { ...target };
    repackDrawing(next, [...placedStrokes(target), stroke]);
    board.nodes[board.nodes.indexOf(target)] = next;
    return target.id;
  }
  const id = `ink-${token()}`;
  const node: WhiteboardNode = {
    id, type: "drawing", pageId: input.pageId, layerId: input.layerId,
    x: 0, y: 0, width: 20, height: 20, rotation: 0,
    zIndex: board.nodes.reduce((top, candidate) => Math.max(top, candidate.zIndex), 0) + 1,
    content: {}, semanticLabel: "Ink",
  };
  repackDrawing(node, [stroke]);
  board.nodes.push(node);
  return id;
}

/** How the eraser rubs: whole strokes it touches, or only the ink under it. */
export type EraserMode = "stroke" | "area";
/** Eraser radii offered, in screen px at the board's zoom. */
export const ERASER_SIZES = [4, 8, 16, 32] as const;

/**
 * Rub out ink under a point (board coordinates). `stroke` takes each stroke
 * it touches whole; `area` cuts away only what lies under the eraser, leaving
 * the pieces either side as strokes of their own. A drawing left empty goes.
 * Returns how many strokes were removed or cut.
 */
export function eraseInkAt(board: WhiteboardContent, pageId: string, x: number, y: number, radius: number, mode: EraserMode = "stroke") {
  const lockedLayers = new Set(board.layers.filter((layer) => layer.locked || !layer.visible).map((layer) => layer.id));
  let changed = 0;
  const point = { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 };
  const nodes = board.nodes.flatMap((node) => {
    if (node.type !== "drawing" || node.pageId !== pageId || node.locked || node.hidden || lockedLayers.has(node.layerId) || !near(rotatedBounds(node, node.rotation), point, 0)) return [node];
    const strokes = placedStrokes(node);
    const kept: Placed[] = [];
    let touched = 0;
    for (const stroke of strokes) {
      const reach = radius + stroke.width / 2;
      if (!strokeHit(stroke.points, x, y, reach)) {
        kept.push(stroke);
        continue;
      }
      touched += 1;
      if (mode === "area") kept.push(...cutStroke(stroke, x, y, reach));
    }
    if (!touched) return [node];
    changed += touched;
    if (!kept.length) return [];
    const next = { ...node };
    repackDrawing(next, kept);
    return [next];
  });
  if (changed) board.nodes = nodes;
  return changed;
}

/**
 * The pieces of a stroke left after a circle is cut out of it. Long segments
 * are walked in short steps first, so the cut lands at the eraser's edge
 * rather than at the nearest recorded point.
 */
export function cutStroke(stroke: Placed, cx: number, cy: number, radius: number): Placed[] {
  const { x, y, pressure } = stroke.points;
  const step = Math.max(0.5, radius / 3);
  const xs: number[] = [], ys: number[] = [], ps: number[] = [];
  for (let index = 0; index < x.length; index += 1) {
    const ax = x[index]!, ay = y[index]!, ap = pressure?.[index] ?? 0.5;
    xs.push(ax); ys.push(ay); ps.push(ap);
    if (index === x.length - 1) break;
    const bx = x[index + 1]!, by = y[index + 1]!, bp = pressure?.[index + 1] ?? 0.5;
    const pieces = Math.floor(Math.hypot(bx - ax, by - ay) / step);
    for (let part = 1; part < pieces; part += 1) {
      const t = part / pieces;
      xs.push(ax + (bx - ax) * t); ys.push(ay + (by - ay) * t); ps.push(ap + (bp - ap) * t);
    }
  }
  const r2 = radius * radius;
  const runs: number[][] = [];
  let run: number[] = [];
  for (let index = 0; index < xs.length; index += 1) {
    if ((xs[index]! - cx) ** 2 + (ys[index]! - cy) ** 2 <= r2) {
      if (run.length) runs.push(run);
      run = [];
    } else run.push(index);
  }
  if (run.length) runs.push(run);
  // A piece shorter than the pen is wide reads as a speck, not a stroke.
  const long = (indices: number[]) => {
    let length = 0;
    for (let index = 1; index < indices.length; index += 1)
      length += Math.hypot(xs[indices[index]!]! - xs[indices[index - 1]!]!, ys[indices[index]!]! - ys[indices[index - 1]!]!);
    return indices.length >= 2 && length >= Math.max(1, stroke.width / 2);
  };
  return runs.filter(long).map((indices) => ({
    id: `k-${token()}`,
    tool: stroke.tool,
    color: stroke.color,
    width: stroke.width,
    points: {
      x: Float64Array.from(indices, (index) => xs[index]!),
      y: Float64Array.from(indices, (index) => ys[index]!),
      ...(pressure ? { pressure: Float32Array.from(indices, (index) => ps[index]!) } : {}),
    },
  }));
}
