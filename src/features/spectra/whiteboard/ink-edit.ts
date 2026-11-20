/**
 * Ink edits on a board, shared by the pen in the studio and the assistant's
 * board tools, so a stroke one draws and a stroke the other draws land the
 * same way: in a drawing node near it, or in a new one.
 *
 * Pure: edits the board it is given (a draft).
 */
import type { WhiteboardContent, WhiteboardNode } from "./model";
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

type Placed = Omit<InkStroke, "p" | "q"> & { points: InkPoints };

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
  Object.assign(node, { x: frame.x, y: frame.y, width: frame.width, height: frame.height, content: packInto(frame, strokes) });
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
        !node.locked && !node.hidden && !lockedLayers.has(node.layerId) && near(node, bounds, JOIN_PX) &&
        inkContent(node.content).strokes.length < MAX_DRAWING_STROKES)
      .sort((a, b) => b.zIndex - a.zIndex)[0];
  if (target) {
    repackDrawing(target, [...placedStrokes(target), stroke]);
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

/**
 * Rub out whole strokes under a point (board coordinates). A drawing left
 * empty goes. Returns how many strokes went.
 */
export function eraseInkAt(board: WhiteboardContent, pageId: string, x: number, y: number, radius: number) {
  const lockedLayers = new Set(board.layers.filter((layer) => layer.locked || !layer.visible).map((layer) => layer.id));
  let removed = 0;
  const point = { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 };
  board.nodes = board.nodes.filter((node) => {
    if (node.type !== "drawing" || node.pageId !== pageId || node.locked || node.hidden || lockedLayers.has(node.layerId) || !near(node, point, 0)) return true;
    const strokes = placedStrokes(node);
    const kept = strokes.filter((stroke) => !strokeHit(stroke.points, x, y, radius + stroke.width / 2));
    if (kept.length === strokes.length) return true;
    removed += strokes.length - kept.length;
    if (!kept.length) return false;
    repackDrawing(node, kept);
    return true;
  });
  return removed;
}
