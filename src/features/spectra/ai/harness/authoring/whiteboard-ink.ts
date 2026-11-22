import type { WhiteboardContent, WhiteboardNode } from "../../../whiteboard/model";
import { addInkStroke } from "../../../whiteboard/ink-edit";
import type { InkPoints, InkTool, Rect } from "../../../whiteboard/ink";
import { AuthoringError } from "./shared";

/*
 * Ink the assistant writes: marks on what is already there (a circle, an
 * underline, a highlight, a tick) and free drawings given as SVG paths. Both
 * land through the same `addInkStroke` the pen uses, so the assistant's ink is
 * a drawing like any other: it moves, erases and syncs to OneNote the same way.
 */

export const INK_MARKS = ["circle", "underline", "highlight", "strike", "tick", "cross", "arrow"] as const;
export type InkMark = (typeof INK_MARKS)[number];
export const INK_COLORS = ["black", "blue", "red", "green", "purple", "yellow", "pink"] as const;
export type InkColor = (typeof INK_COLORS)[number];

const PEN_HEX: Record<InkColor, string> = {
  black: "#1f1f1f", blue: "#2f5fb3", red: "#c23b3b", green: "#2e7d4f", purple: "#7a4fb5", yellow: "#e0b400", pink: "#d0458e",
};
const HIGHLIGHTER_HEX: Partial<Record<InkColor, string>> = {
  yellow: "#ffe066", green: "#8be08b", blue: "#7fd3f7", pink: "#ffa3d1",
};

export function inkColor(color: unknown, tool: InkTool, label: string, fallback: InkColor) {
  const name = (color ?? fallback) as InkColor;
  if (!(INK_COLORS as readonly string[]).includes(name))
    throw new AuthoringError(`${label}: color must be one of ${INK_COLORS.join(", ")}.`);
  if (tool === "highlighter") {
    const hex = HIGHLIGHTER_HEX[name];
    if (!hex) throw new AuthoringError(`${label}: a highlighter comes in yellow, green, blue or pink.`);
    return hex;
  }
  return PEN_HEX[name];
}

type Polyline = Array<[number, number]>;

/** A gentle, repeatable wobble, so a mark reads as drawn by hand. */
function wobble(seed: number) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return (amount: number) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (((state >>> 0) / 4294967295) * 2 - 1) * amount;
  };
}

function seedOf(value: string) {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  return hash;
}

function line(x1: number, y1: number, x2: number, y2: number, steps: number, jitter: (amount: number) => number, amount: number): Polyline {
  return Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const edge = index === 0 || index === steps ? 0.3 : 1;
    return [x1 + (x2 - x1) * t + jitter(amount * 0.3 * edge), y1 + (y2 - y1) * t + jitter(amount * edge)] as [number, number];
  });
}

/** The strokes of one mark around a node, in board px. */
export function markStrokes(mark: InkMark, node: Rect & { id: string }, target?: Rect): { tool: InkTool; lines: Polyline[] } {
  const jitter = wobble(seedOf(`${node.id}:${mark}`));
  const { x, y, width, height } = node;
  switch (mark) {
    case "circle": {
      const cx = x + width / 2, cy = y + height / 2;
      const rx = width / 2 + 14, ry = height / 2 + 12;
      const points: Polyline = [];
      // A little past a full turn: a circle drawn by hand overlaps where it began.
      for (let index = 0; index <= 44; index += 1) {
        const angle = -Math.PI * 0.6 + (index / 40) * Math.PI * 2;
        const grow = 1 + index / 400;
        points.push([cx + Math.cos(angle) * rx * grow + jitter(1.2), cy + Math.sin(angle) * ry * grow + jitter(1.2)]);
      }
      return { tool: "pen", lines: [points] };
    }
    case "underline":
      return { tool: "pen", lines: [line(x + 2, y + height + 4, x + width - 2, y + height + 5, 10, jitter, 1.2)] };
    case "strike":
      return { tool: "pen", lines: [line(x, y + height / 2, x + width, y + height / 2 - 1, 10, jitter, 0.8)] };
    case "highlight": {
      const band = 22;
      const rows = Math.max(1, Math.min(14, Math.round((height - 8) / band)));
      const top = y + (height - rows * band) / 2 + band / 2;
      return {
        tool: "highlighter",
        lines: Array.from({ length: rows }, (_, row) => line(x + 6, top + row * band, x + width - 6, top + row * band, 6, jitter, 0.6)),
      };
    }
    case "tick": {
      const left = x + width + 14, mid = y + height / 2;
      return { tool: "pen", lines: [[[left, mid], [left + 9 + jitter(1), mid + 11], [left + 30, mid - 16 + jitter(1)]]] };
    }
    case "cross": {
      const left = x + width + 14, mid = y + height / 2;
      return {
        tool: "pen",
        lines: [line(left, mid - 11, left + 22, mid + 11, 4, jitter, 0.6), line(left + 22, mid - 11, left, mid + 11, 4, jitter, 0.6)],
      };
    }
    case "arrow": {
      if (!target) throw new AuthoringError("an arrow needs `to`: the node it points at.");
      const from = { x: x + width / 2, y: y + height / 2 };
      const to = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
      const exit = edgePoint({ x, y, width, height }, to, 10);
      const enter = edgePoint(target, from, 12);
      const angle = Math.atan2(enter.y - exit.y, enter.x - exit.x);
      // A slight bow, the way an arrow is drawn across a page.
      const bend = Math.min(40, Math.hypot(enter.x - exit.x, enter.y - exit.y) * 0.12);
      const shaft: Polyline = Array.from({ length: 17 }, (_, index) => {
        const t = index / 16;
        const lift = Math.sin(Math.PI * t) * bend;
        return [exit.x + (enter.x - exit.x) * t - Math.sin(angle) * lift, exit.y + (enter.y - exit.y) * t + Math.cos(angle) * lift];
      });
      const wing = (side: number): [number, number] => [
        enter.x + Math.cos(angle + Math.PI - side * 0.45) * 16,
        enter.y + Math.sin(angle + Math.PI - side * 0.45) * 16,
      ];
      return { tool: "pen", lines: [shaft, [wing(1), [enter.x, enter.y], wing(-1)]] };
    }
  }
}

function edgePoint(box: Rect, toward: { x: number; y: number }, margin: number) {
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const scale = Math.min(
    dx ? (box.width / 2 + margin) / Math.abs(dx) : Infinity,
    dy ? (box.height / 2 + margin) / Math.abs(dy) : Infinity,
  );
  return { x: cx + dx * scale, y: cy + dy * scale };
}

const MAX_PATH_POINTS = 6_000;

/**
 * SVG path data to polylines: M L H V C S Q T Z, absolute and relative. Arcs
 * are refused by name rather than drawn wrong. Each subpath is a stroke.
 */
export function pathPolylines(paths: string[], label: string): Polyline[] {
  const lines: Polyline[] = [];
  let total = 0;
  for (const [pathIndex, d] of paths.entries()) {
    if (typeof d !== "string" || !d.trim()) throw new AuthoringError(`${label}: paths[${pathIndex}] is empty.`);
    if (/[Aa]/.test(d)) throw new AuthoringError(`${label}: paths[${pathIndex}] uses an arc (A); draw curves with C or Q.`);
    const tokens = d.match(/[MmLlHhVvCcSsQqTtZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
    if (tokens[0] !== "M" && tokens[0] !== "m") throw new AuthoringError(`${label}: paths[${pathIndex}] must start with M.`);
    let index = 0, command = "", x = 0, y = 0, startX = 0, startY = 0;
    let control: [number, number] | undefined;
    let current: Polyline = [];
    const number = () => {
      const value = Number(tokens[index++]);
      if (!Number.isFinite(value)) throw new AuthoringError(`${label}: paths[${pathIndex}] has a command without its numbers.`);
      return value;
    };
    const push = (px: number, py: number) => {
      current.push([px, py]);
      total += 1;
      if (total > MAX_PATH_POINTS) throw new AuthoringError(`${label}: the drawing is too detailed; use fewer, simpler paths.`);
    };
    const flush = () => {
      if (current.length > 1) lines.push(current);
      current = [];
    };
    const curve = (points: Array<[number, number]>) => {
      const [p0, ...rest] = [[x, y] as [number, number], ...points];
      const steps = 14;
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        if (rest.length === 2) {
          const [c, e] = rest as [[number, number], [number, number]];
          push((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * c[0] + t * t * e[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * c[1] + t * t * e[1]);
        } else {
          const [c1, c2, e] = rest as [[number, number], [number, number], [number, number]];
          const a = (1 - t) ** 3, b = 3 * (1 - t) ** 2 * t, c = 3 * (1 - t) * t * t, f = t ** 3;
          push(a * p0[0] + b * c1[0] + c * c2[0] + f * e[0], a * p0[1] + b * c1[1] + c * c2[1] + f * e[1]);
        }
      }
    };
    while (index < tokens.length) {
      if (/^[A-Za-z]$/.test(tokens[index]!)) command = tokens[index++]!;
      else if (!command) throw new AuthoringError(`${label}: paths[${pathIndex}] must start with M.`);
      const relative = command === command.toLowerCase();
      const ox = relative ? x : 0, oy = relative ? y : 0;
      switch (command.toUpperCase()) {
        case "M":
          flush();
          x = ox + number();
          y = oy + number();
          startX = x;
          startY = y;
          push(x, y);
          command = relative ? "l" : "L";
          control = undefined;
          break;
        case "L":
          x = ox + number();
          y = oy + number();
          push(x, y);
          control = undefined;
          break;
        case "H":
          x = ox + number();
          push(x, y);
          control = undefined;
          break;
        case "V":
          y = oy + number();
          push(x, y);
          control = undefined;
          break;
        case "C": {
          const c1: [number, number] = [ox + number(), oy + number()];
          const c2: [number, number] = [ox + number(), oy + number()];
          const end: [number, number] = [ox + number(), oy + number()];
          curve([c1, c2, end]);
          [x, y] = end;
          control = c2;
          break;
        }
        case "S": {
          const c1: [number, number] = control ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
          const c2: [number, number] = [ox + number(), oy + number()];
          const end: [number, number] = [ox + number(), oy + number()];
          curve([c1, c2, end]);
          [x, y] = end;
          control = c2;
          break;
        }
        case "Q": {
          const c: [number, number] = [ox + number(), oy + number()];
          const end: [number, number] = [ox + number(), oy + number()];
          curve([c, end]);
          [x, y] = end;
          control = c;
          break;
        }
        case "T": {
          const c: [number, number] = control ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
          const end: [number, number] = [ox + number(), oy + number()];
          curve([c, end]);
          [x, y] = end;
          control = c;
          break;
        }
        case "Z":
          push(startX, startY);
          x = startX;
          y = startY;
          control = undefined;
          break;
        default:
          throw new AuthoringError(`${label}: paths[${pathIndex}] uses an unknown command "${command}".`);
      }
    }
    flush();
  }
  if (!lines.length) throw new AuthoringError(`${label}: the paths draw nothing.`);
  return lines;
}

/** Fit polylines into a box (board px), keeping their proportions. */
export function fitPolylines(lines: Polyline[], box: Rect): Polyline[] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const points of lines)
    for (const [px, py] of points) {
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }
  const width = Math.max(1e-6, maxX - minX), height = Math.max(1e-6, maxY - minY);
  const scale = Math.min(box.width / width, box.height / height);
  const offsetX = box.x + (box.width - width * scale) / 2, offsetY = box.y + (box.height - height * scale) / 2;
  return lines.map((points) => points.map(([px, py]) => [offsetX + (px - minX) * scale, offsetY + (py - minY) * scale] as [number, number]));
}

/** Give sharp turns nearby samples so the ink's midpoint smoothing cannot cut across a corner. */
export function sampleInkCorners(lines: Polyline[]): Polyline[] {
  let remaining = MAX_PATH_POINTS - lines.reduce((sum, points) => sum + points.length, 0);
  return lines.map((points) => points.flatMap((point, index): Polyline => {
    const previous = points[index - 1], next = points[index + 1];
    if (!previous || !next || remaining < 2) return [point];
    const inX = point[0] - previous[0], inY = point[1] - previous[1];
    const outX = next[0] - point[0], outY = next[1] - point[1];
    const incoming = Math.hypot(inX, inY), outgoing = Math.hypot(outX, outY);
    if (Math.min(incoming, outgoing) < 1 || inX * outX + inY * outY > 0.65 * incoming * outgoing) return [point];
    const before = Math.min(0.5, incoming / 4) / incoming;
    const after = Math.min(0.5, outgoing / 4) / outgoing;
    remaining -= 2;
    return [[point[0] - inX * before, point[1] - inY * before], point, [point[0] + outX * after, point[1] + outY * after]];
  }));
}

export function toInkPoints(points: Polyline): InkPoints {
  return { x: Float64Array.from(points, (point) => point[0]), y: Float64Array.from(points, (point) => point[1]) };
}

/** Put strokes on the board as one drawing of their own. Returns its id. */
export function addDrawing(
  board: WhiteboardContent,
  input: { pageId: string; layerId: string; lines: Polyline[]; tool: InkTool; color: string; width: number },
) {
  let nodeId: string | undefined;
  for (const points of input.lines) {
    nodeId = addInkStroke(board, {
      pageId: input.pageId,
      layerId: input.layerId,
      points: toInkPoints(points),
      tool: input.tool,
      color: input.color,
      width: input.width,
      ...(nodeId ? { nodeId } : { alone: true }),
    });
  }
  return nodeId!;
}

export function drawingSummary(node: WhiteboardNode) {
  const content = node.content && typeof node.content === "object" ? (node.content as { strokes?: Array<{ tool?: string }> }) : {};
  const strokes = Array.isArray(content.strokes) ? content.strokes : [];
  const highlights = strokes.filter((stroke) => stroke.tool === "highlighter").length;
  const pens = strokes.length - highlights;
  return [pens ? `${pens} pen stroke${pens === 1 ? "" : "s"}` : "", highlights ? `${highlights} highlighter stroke${highlights === 1 ? "" : "s"}` : ""]
    .filter(Boolean)
    .join(", ") || "empty";
}
