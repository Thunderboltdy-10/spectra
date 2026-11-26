/**
 * Ink on a board: a `drawing` node holds strokes drawn in its own box.
 *
 *   content = { box: [w, h], strokes: [{ id, n?, tool, color, width, p, q? }] }
 *
 * `p` packs a stroke's points relative to the node's top-left corner, in
 * box units of 1/16 px: zigzag deltas as varints, base64url. `q` packs
 * pressure as one byte a point. A node resized on the board scales its ink by
 * width / box[0] and height / box[1], so moving or resizing never rewrites
 * strokes. `n` is the stroke's native key when it came from OneNote.
 *
 * Pure: shared by the studio, the AI tools and the OneNote lens.
 */

export type InkTool = "pen" | "highlighter";
export type InkStroke = {
  id: string;
  /** Native key (OneNote). Absent on strokes made in Spectra until read back. */
  n?: string;
  tool: InkTool;
  color: string;
  /** px, in box units. */
  width: number;
  p: string;
  q?: string;
};
export type InkContent = { box: [number, number]; strokes: InkStroke[] };
export type InkPoints = { x: Float64Array; y: Float64Array; pressure?: Float32Array };

const SCALE = 16;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const LOOKUP = new Map([...ALPHABET].map((character, index) => [character, index]));

function toBase64Url(bytes: ArrayLike<number>) {
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!, b = bytes[index + 1] ?? 0, c = bytes[index + 2] ?? 0;
    const triple = (a << 16) | (b << 8) | c;
    out += ALPHABET[(triple >> 18) & 63]! + ALPHABET[(triple >> 12) & 63]!;
    if (index + 1 < bytes.length) out += ALPHABET[(triple >> 6) & 63]!;
    if (index + 2 < bytes.length) out += ALPHABET[triple & 63]!;
  }
  return out;
}

function fromBase64Url(value: string) {
  const out: number[] = [];
  let buffer = 0, bits = 0;
  for (const character of value) {
    const index = LOOKUP.get(character);
    if (index === undefined) throw new Error("INK_POINTS_INVALID");
    buffer = (buffer << 6) | index;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
    }
  }
  return out;
}

function pushVarint(out: number[], value: number) {
  let zig = value < 0 ? -value * 2 - 1 : value * 2;
  while (zig >= 128) {
    out.push((zig % 128) | 128);
    zig = Math.floor(zig / 128);
  }
  out.push(zig);
}

export function packPoints(x: ArrayLike<number>, y: ArrayLike<number>) {
  const out: number[] = [];
  let lastX = 0, lastY = 0;
  for (let index = 0; index < x.length; index += 1) {
    const qx = Math.round(x[index]! * SCALE), qy = Math.round(y[index]! * SCALE);
    pushVarint(out, qx - lastX);
    pushVarint(out, qy - lastY);
    lastX = qx;
    lastY = qy;
  }
  return toBase64Url(out);
}

export function unpackPoints(packed: string): { x: Float64Array; y: Float64Array } {
  const bytes = fromBase64Url(packed);
  const values: number[] = [];
  let at = 0;
  while (at < bytes.length) {
    let value = 0, factor = 1, byte = 0;
    do {
      byte = bytes[at++]!;
      value += (byte & 127) * factor;
      factor *= 128;
    } while (byte & 128 && at < bytes.length);
    values.push(value % 2 ? -(value + 1) / 2 : value / 2);
  }
  const count = Math.floor(values.length / 2);
  const x = new Float64Array(count), y = new Float64Array(count);
  let lastX = 0, lastY = 0;
  for (let index = 0; index < count; index += 1) {
    lastX += values[index * 2]!;
    lastY += values[index * 2 + 1]!;
    x[index] = lastX / SCALE;
    y[index] = lastY / SCALE;
  }
  return { x, y };
}

export function packPressure(values: ArrayLike<number>) {
  return toBase64Url(Array.from(values, (value) => Math.round(Math.max(0, Math.min(1, value)) * 255)));
}

export function unpackPressure(packed: string) {
  return Float32Array.from(fromBase64Url(packed), (value) => value / 255);
}

export function strokePoints(stroke: InkStroke): InkPoints {
  const points = unpackPoints(stroke.p);
  if (!stroke.q) return points;
  const pressure = unpackPressure(stroke.q);
  return pressure.length === points.x.length ? { ...points, pressure } : points;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

const COLOR = /^#[0-9a-f]{6}$/i;

/** Any drawing content, read leniently: older boards held `{}`. */
export function inkContent(value: unknown): InkContent {
  const source = record(value);
  // Two edits at once could leave several sizes in the list: the last is one that was written whole.
  const size = Array.isArray(source.box) && source.box.length >= 2 ? source.box.slice(-2) : [1, 1];
  const box = [Math.max(1, Number(size[0]) || 1), Math.max(1, Number(size[1]) || 1)] as [number, number];
  const strokes = (Array.isArray(source.strokes) ? source.strokes : []).flatMap((raw, index): InkStroke[] => {
    const stroke = record(raw);
    if (typeof stroke.p !== "string" || !stroke.p) return [];
    return [{
      id: typeof stroke.id === "string" && stroke.id ? stroke.id.slice(0, 80) : `k${index}`,
      ...(typeof stroke.n === "string" && /^[a-f0-9]{16}$/.test(stroke.n) ? { n: stroke.n } : {}),
      tool: stroke.tool === "highlighter" ? "highlighter" : "pen",
      color: typeof stroke.color === "string" && COLOR.test(stroke.color) ? stroke.color.toLowerCase() : "#1f1f1f",
      width: Math.max(0.25, Math.min(200, Number(stroke.width) || 2)),
      p: stroke.p,
      ...(typeof stroke.q === "string" && stroke.q ? { q: stroke.q } : {}),
    }];
  });
  return { box, strokes };
}

export type Rect = { x: number; y: number; width: number; height: number };

/** A node's ink in board coordinates. */
export function strokeToBoard(node: Rect & { rotation?: number }, box: [number, number], stroke: InkStroke): InkPoints {
  const points = strokePoints(stroke);
  const sx = node.width / box[0], sy = node.height / box[1];
  const x = points.x.map((value) => node.x + value * sx);
  const y = points.y.map((value) => node.y + value * sy);
  if (node.rotation) {
    const angle = node.rotation * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const cx = node.x + node.width / 2, cy = node.y + node.height / 2;
    for (let index = 0; index < x.length; index += 1) {
      const dx = x[index]! - cx, dy = y[index]! - cy;
      x[index] = cx + dx * cos - dy * sin;
      y[index] = cy + dx * sin + dy * cos;
    }
  }
  return { x, y, ...(points.pressure ? { pressure: points.pressure } : {}) };
}

export function boundsOf(points: { x: ArrayLike<number>; y: ArrayLike<number> }): Rect {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let index = 0; index < points.x.length; index += 1) {
    const x = points.x[index]!, y = points.y[index]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** The scale a node's ink is drawn at: strokes keep their weight on resize. */
export function inkScale(node: Pick<Rect, "width" | "height">, box: [number, number]) {
  return Math.sqrt(Math.max(1e-6, (node.width / box[0]) * (node.height / box[1])));
}

/**
 * A drawing node around strokes given in board coordinates. The box is the
 * node itself, padded so a stroke's weight is never clipped.
 */
export function inkNodeFrame(strokes: Array<{ points: InkPoints; width: number }>) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { points, width } of strokes) {
    const bounds = boundsOf(points);
    const pad = width / 2 + 2;
    minX = Math.min(minX, bounds.x - pad);
    minY = Math.min(minY, bounds.y - pad);
    maxX = Math.max(maxX, bounds.x + bounds.width + pad);
    maxY = Math.max(maxY, bounds.y + bounds.height + pad);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 20, height: 20 };
  // A node is at least 20 px a side: grow around the ink's centre.
  const width = Math.max(20, maxX - minX), height = Math.max(20, maxY - minY);
  return {
    x: (minX + maxX) / 2 - width / 2,
    y: (minY + maxY) / 2 - height / 2,
    width,
    height,
  };
}

/** Strokes in board coordinates, packed into a node at `frame`. */
export function packInto(frame: Rect, strokes: Array<Omit<InkStroke, "p" | "q"> & { points: InkPoints }>): InkContent {
  return {
    box: [frame.width, frame.height],
    strokes: strokes.map(({ points, ...stroke }) => ({
      ...stroke,
      p: packPoints(points.x.map((value) => value - frame.x), points.y.map((value) => value - frame.y)),
      ...(points.pressure ? { q: packPressure(points.pressure) } : {}),
    })),
  };
}

/**
 * A smooth SVG path through points (quadratic midpoints), in the given
 * coordinate space. A single point draws a dot.
 */
export function strokePath(x: ArrayLike<number>, y: ArrayLike<number>) {
  const count = x.length;
  if (!count) return "";
  const f = (value: number) => Math.round(value * 100) / 100;
  if (count === 1) return `M${f(x[0]!)} ${f(y[0]!)}h0.01`;
  if (count === 2) return `M${f(x[0]!)} ${f(y[0]!)}L${f(x[1]!)} ${f(y[1]!)}`;
  let path = `M${f(x[0]!)} ${f(y[0]!)}`;
  for (let index = 1; index < count - 1; index += 1) {
    const mx = (x[index]! + x[index + 1]!) / 2, my = (y[index]! + y[index + 1]!) / 2;
    path += `Q${f(x[index]!)} ${f(y[index]!)} ${f(mx)} ${f(my)}`;
  }
  return `${path}L${f(x[count - 1]!)} ${f(y[count - 1]!)}`;
}

/**
 * A pen stroke whose width follows the pressure it was written with, as a
 * filled outline: thin where the pen touched lightly, full where it pressed,
 * as ink looks on paper and in OneNote. Pressure 0.5 is the stroke's own
 * width. Undefined when there is too little to outline; draw it as a line.
 */
export function pressureOutline(x: ArrayLike<number>, y: ArrayLike<number>, pressure: ArrayLike<number>, width: number) {
  const count = x.length;
  if (count < 3 || pressure.length !== count) return undefined;
  // Pressure jitters sample to sample; a short average keeps the edge calm.
  const half = new Float64Array(count);
  for (let index = 0; index < count; index += 1) {
    let sum = 0, n = 0;
    for (let k = Math.max(0, index - 2); k <= Math.min(count - 1, index + 2); k += 1) {
      sum += pressure[k]!;
      n += 1;
    }
    half[index] = Math.max(0.3, (width / 2) * (0.4 + 1.2 * (sum / n)));
  }
  const left: number[] = [], right: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const a = Math.max(0, index - 1), b = Math.min(count - 1, index + 1);
    let tx = x[b]! - x[a]!, ty = y[b]! - y[a]!;
    const length = Math.hypot(tx, ty);
    if (length < 1e-6) {
      tx = 1;
      ty = 0;
    } else {
      tx /= length;
      ty /= length;
    }
    left.push(x[index]! - ty * half[index]!, y[index]! + tx * half[index]!);
    right.push(x[index]! + ty * half[index]!, y[index]! - tx * half[index]!);
  }
  const f = (value: number) => Math.round(value * 100) / 100;
  const side = (points: number[], reverse: boolean) => {
    const order = Array.from({ length: points.length / 2 }, (_, index) => (reverse ? points.length / 2 - 1 - index : index));
    let path = "";
    for (let index = 1; index < order.length - 1; index += 1) {
      const at = order[index]!, next = order[index + 1]!;
      const mx = (points[at * 2]! + points[next * 2]!) / 2, my = (points[at * 2 + 1]! + points[next * 2 + 1]!) / 2;
      path += `Q${f(points[at * 2]!)} ${f(points[at * 2 + 1]!)} ${f(mx)} ${f(my)}`;
    }
    const last = order[order.length - 1]!;
    return `${path}L${f(points[last * 2]!)} ${f(points[last * 2 + 1]!)}`;
  };
  const end = count - 1;
  return `M${f(left[0]!)} ${f(left[1]!)}${side(left, false)}` +
    `A${f(half[end]!)} ${f(half[end]!)} 0 0 0 ${f(right[end * 2]!)} ${f(right[end * 2 + 1]!)}` +
    `${side(right, true)}A${f(half[0]!)} ${f(half[0]!)} 0 0 0 ${f(left[0]!)} ${f(left[1]!)}Z`;
}

/** Fewer points along nearly straight runs (Ramer–Douglas–Peucker). */
export function simplifyPoints(points: InkPoints, tolerance = 0.35): InkPoints {
  const count = points.x.length;
  if (count < 3) return points;
  const keep = new Uint8Array(count);
  keep[0] = keep[count - 1] = 1;
  const stack: Array<[number, number]> = [[0, count - 1]];
  while (stack.length) {
    const [start, end] = stack.pop()!;
    const ax = points.x[start]!, ay = points.y[start]!, bx = points.x[end]!, by = points.y[end]!;
    const dx = bx - ax, dy = by - ay, lengthSquared = dx * dx + dy * dy;
    let worst = -1, at = -1;
    for (let index = start + 1; index < end; index += 1) {
      const px = points.x[index]! - ax, py = points.y[index]! - ay;
      const along = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
      const spatialError = Math.hypot(px - along * dx, py - along * dy);
      const pressureError = points.pressure
        ? Math.abs(points.pressure[index]! - (points.pressure[start]! * (1 - along) + points.pressure[end]! * along))
        : 0;
      const distance = Math.max(spatialError, pressureError * tolerance / 0.07);
      if (distance > worst) {
        worst = distance;
        at = index;
      }
    }
    if (worst > tolerance && at > 0) {
      keep[at] = 1;
      stack.push([start, at], [at, end]);
    }
  }
  const indexes = [...keep.keys()].filter((index) => keep[index]);
  return {
    x: Float64Array.from(indexes, (index) => points.x[index]!),
    y: Float64Array.from(indexes, (index) => points.y[index]!),
    ...(points.pressure ? { pressure: Float32Array.from(indexes, (index) => points.pressure![index]!) } : {}),
  };
}

/** Whether a point (board coordinates) lies within `radius` of a stroke. */
export function strokeHit(points: InkPoints, px: number, py: number, radius: number) {
  const r2 = radius * radius;
  for (let index = 0; index < points.x.length; index += 1) {
    const ax = points.x[index]!, ay = points.y[index]!;
    if (index === points.x.length - 1) return (ax - px) ** 2 + (ay - py) ** 2 <= r2;
    const bx = points.x[index + 1]!, by = points.y[index + 1]!;
    const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
    const t = length2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length2)) : 0;
    if ((ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2 <= r2) return true;
  }
  return false;
}
