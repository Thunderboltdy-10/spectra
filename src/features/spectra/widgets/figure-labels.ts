/*
 * A figure written by the assistant is drawn blind, so a label can land on an
 * outline, an arrow or another label, or past the edge. Each such label moves
 * to the nearest clear place, staying in or out of the shape it was in, and
 * the frame opens to hold what runs over it. Everything else is as written.
 */

type Point = readonly [number, number];
type Box = { left: number; top: number; right: number; bottom: number };
/** a c e / b d f, as SVG writes a matrix. */
type Matrix = readonly [number, number, number, number, number, number];
type Shape = { order: number; outline: Point[][]; stroked: boolean; opaque: boolean };
type Label = { order: number; at: number; box: Box; upright: boolean; linear: Matrix };
type Style = { size: number; anchor: string; bold: boolean; fill: string; stroke: string; hidden: boolean };

const SAME: Matrix = [1, 0, 0, 1, 0, 0];
const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const place = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const numbers = (text: string | undefined) => (text?.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

/** Things a reading of the plain marks can't follow: such a figure stays as it was written. */
const BEYOND = /<(?:script|foreignObject|use|symbol|clipPath|mask|textPath|image|animate\w*|set)\b|<svg[^>]*>[^]*<svg\b|@media|\stextLength\s*=/i;
/** The clear strip kept round a label, and how far one may go, in the figure's own units. */
const CLEAR = 3;
const FARTHEST = 96;
const EDGE = 8;

function matrixOf(text: string | undefined): Matrix {
  let result = SAME;
  for (const [, name, inside] of (text ?? "").matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const [a = 0, b, c] = numbers(inside);
    const turn = (degrees: number): Matrix => { const r = degrees * Math.PI / 180; return [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]; };
    if (name === "translate") result = times(result, [1, 0, 0, 1, a, b ?? 0]);
    else if (name === "scale") result = times(result, [a, 0, 0, b ?? a, 0, 0]);
    else if (name === "rotate") result = times(times(times(result, [1, 0, 0, 1, b ?? 0, c ?? 0]), turn(a)), [1, 0, 0, 1, -(b ?? 0), -(c ?? 0)]);
    else if (name === "matrix") result = times(result, numbers(inside) as unknown as Matrix);
  }
  return result;
}

const STEPS = 12;
const along = (count: number, at: (t: number) => Point) => Array.from({ length: count }, (_, index) => at((index + 1) / count));

/** An SVG arc as points, from its end-point form (SVG 1.1, F.6.5). */
function arc(from: Point, [rxGiven = 0, ryGiven = 0, tilt = 0, large = 0, sweep = 0]: number[], to: Point): Point[] {
  let [rx, ry] = [Math.abs(rxGiven), Math.abs(ryGiven)];
  if (!rx || !ry) return [to];
  const [cos, sin] = [Math.cos(tilt * Math.PI / 180), Math.sin(tilt * Math.PI / 180)];
  const [hx, hy] = [(from[0] - to[0]) / 2, (from[1] - to[1]) / 2];
  const [x, y] = [cos * hx + sin * hy, -sin * hx + cos * hy];
  const grow = Math.sqrt(Math.max(1, (x / rx) ** 2 + (y / ry) ** 2));
  rx *= grow; ry *= grow;
  const share = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * ry) ** 2 - (rx * y) ** 2 - (ry * x) ** 2) / ((rx * y) ** 2 + (ry * x) ** 2 || 1));
  const [cx, cy] = [share * rx * y / ry, -share * ry * x / rx];
  const start = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let span = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start;
  if (sweep && span < 0) span += 2 * Math.PI;
  if (!sweep && span > 0) span -= 2 * Math.PI;
  return along(STEPS * 2, (t) => {
    const [px, py] = [cx + rx * Math.cos(start + span * t), cy + ry * Math.sin(start + span * t)];
    return [cos * px - sin * py + (from[0] + to[0]) / 2, sin * px + cos * py + (from[1] + to[1]) / 2];
  });
}

function pathPoints(d: string): { lines: Point[][]; closed: boolean } {
  const lines: Point[][] = [];
  let [now, start, handle]: Point[] = [[0, 0], [0, 0], [0, 0]];
  let line: Point[] = [], closed = false, before = "";
  const need: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  for (const [, letter, rest] of d.matchAll(/([a-z])([^a-z]*(?:e[-+]?\d[^a-z]*)*)/gi)) {
    const kind = letter!.toUpperCase();
    const own = letter !== kind;
    // An arc's two flags may be written with nothing between them.
    const values = numbers(kind === "A" ? rest!.replace(/((?:[-+]?[\d.]+[\s,]+){3})([01])[\s,]*([01])[\s,]*/g, "$1$2 $3 ") : rest);
    const each = need[kind];
    if (each === undefined) break;
    for (let at = 0; at === 0 || at < values.length; at += Math.max(1, each)) {
      const v = values.slice(at, at + each);
      if (v.length < each) break;
      const point = (index: number): Point => [v[index]! + (own ? now![0] : 0), v[index + 1]! + (own ? now![1] : 0)];
      const from = now!;
      const mirrored = (of: string): Point => (of.includes(before) ? [2 * from[0] - handle![0], 2 * from[1] - handle![1]] : from);
      const cubic = (p: Point, q: Point, to: Point) => line.push(...along(STEPS, (t) => [0, 1].map((i) => (1 - t) ** 3 * from[i]! + 3 * (1 - t) ** 2 * t * p[i]! + 3 * (1 - t) * t * t * q[i]! + t ** 3 * to[i]!) as unknown as Point));
      const quad = (p: Point, to: Point) => line.push(...along(STEPS, (t) => [0, 1].map((i) => (1 - t) ** 2 * from[i]! + 2 * (1 - t) * t * p[i]! + t * t * to[i]!) as unknown as Point));
      if (kind === "Z") { line.push(start!); now = start; closed = true; }
      else if (kind === "M" && at === 0) { now = start = point(0); lines.push(line = [now]); }
      else if (kind === "M" || kind === "L") line.push(now = point(0));
      else if (kind === "H") line.push(now = [v[0]! + (own ? from[0] : 0), from[1]]);
      else if (kind === "V") line.push(now = [from[0], v[0]! + (own ? from[1] : 0)]);
      else if (kind === "C") { handle = point(2); cubic(point(0), handle, now = point(4)); }
      else if (kind === "S") { const first = mirrored("CS"); handle = point(0); cubic(first, handle, now = point(2)); }
      else if (kind === "Q") { handle = point(0); quad(handle, now = point(2)); }
      else if (kind === "T") { handle = mirrored("QT"); quad(handle, now = point(0)); }
      else if (kind === "A") { const to = point(5); line.push(...arc(from, v, to)); now = to; }
      before = kind;
      if (kind === "Z") { line = [now!]; lines.push(line); break; }
    }
  }
  return { lines: lines.filter((points) => points.length > 1), closed };
}

/** The outline of one mark, in its own units. */
function outlineOf(name: string, read: (attribute: string) => string | undefined): { lines: Point[][]; closed: boolean } | null {
  const n = (key: string) => numbers(read(key))[0] ?? 0;
  if (name === "line") return { lines: [[[n("x1"), n("y1")], [n("x2"), n("y2")]]], closed: false };
  if (name === "rect") {
    const [x, y, w, h] = [n("x"), n("y"), n("width"), n("height")];
    return w && h ? { lines: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]], closed: true } : null;
  }
  if (name === "circle" || name === "ellipse") {
    const [cx, cy, rx, ry] = [n("cx"), n("cy"), n(name === "circle" ? "r" : "rx"), n(name === "circle" ? "r" : "ry")];
    return { lines: [Array.from({ length: 33 }, (_, i) => [cx + rx * Math.cos(i * Math.PI / 16), cy + ry * Math.sin(i * Math.PI / 16)] as Point)], closed: true };
  }
  if (name === "polyline" || name === "polygon") {
    const values = numbers(read("points"));
    const points = Array.from({ length: Math.floor(values.length / 2) }, (_, i) => [values[2 * i]!, values[2 * i + 1]!] as Point);
    return points.length > 1 ? { lines: [name === "polygon" ? [...points, points[0]!] : points], closed: name === "polygon" } : null;
  }
  return name === "path" ? pathPoints(read("d") ?? "") : null;
}

/** About how wide the words are, in letters of an ordinary sans serif. */
const wordsWidth = (words: string, { size, bold }: Style) => [...words].reduce((sum, letter) => sum + (/[iljtfrI.,:;|!'’()[\] ·]/.test(letter) ? 0.3 : /[mwMW—]/.test(letter) ? 0.86 : /[A-ZΔΩ&%+=−→]/.test(letter) ? 0.68 : /[₀-₉⁰-⁹⁺⁻]/.test(letter) ? 0.36 : 0.54), 0) * size * (bold ? 1.07 : 1);
const plainWords = (text: string) => text.replace(/<[^>]*>/g, "").replace(/&#?\w+;/g, "x").replace(/\s+/g, " ").trim();
const around = (points: readonly Point[]): Box => ({ left: Math.min(...points.map((p) => p[0])), right: Math.max(...points.map((p) => p[0])), top: Math.min(...points.map((p) => p[1])), bottom: Math.max(...points.map((p) => p[1])) });
const joined = (one: Box, two: Box): Box => ({ left: Math.min(one.left, two.left), top: Math.min(one.top, two.top), right: Math.max(one.right, two.right), bottom: Math.max(one.bottom, two.bottom) });
const shifted = (box: Box, [x, y]: Point): Box => ({ left: box.left + x, right: box.right + x, top: box.top + y, bottom: box.bottom + y });
const wider = (box: Box, by: number): Box => ({ left: box.left - by, right: box.right + by, top: box.top - by, bottom: box.bottom + by });
const meet = (one: Box, two: Box) => one.left < two.right && two.left < one.right && one.top < two.bottom && two.top < one.bottom;

/** Whether the stretch from a to b passes through the box (Liang–Barsky). */
function crosses(a: Point, b: Point, box: Box) {
  let [enter, leave] = [0, 1];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  for (const [step, room] of [[-dx, a[0] - box.left], [dx, box.right - a[0]], [-dy, a[1] - box.top], [dy, box.bottom - a[1]]] as const) {
    if (step === 0) { if (room < 0) return false; continue; }
    if (step < 0) enter = Math.max(enter, room / step); else leave = Math.min(leave, room / step);
  }
  return enter < leave;
}
const passes = (shape: Shape, box: Box) => shape.outline.some((line) => line.some((point, index) => index > 0 && crosses(line[index - 1]!, point, box)));
/** Whether the point is in the shape's filled part. A path left open is filled as if closed; a bare line has no inside. */
function holds(shape: Shape, [x, y]: Point) {
  let inside = false;
  for (const line of shape.outline) for (let i = 0; i < line.length; i += 1) {
    const [a, b] = [line.at(i - 1)!, line[i]!];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
const middle = (box: Box): Point => [(box.left + box.right) / 2, (box.top + box.bottom) / 2];

function read(svg: string) {
  const shapes: Shape[] = [], labels: Label[] = [];
  const rules = new Map([...(/<style[^>]*>([^]*?)<\/style>/i.exec(svg)?.[1] ?? "").matchAll(/([^{}]+)\{([^}]*)\}/g)].flatMap(([, names, body]) => names!.split(",").map((name) => [name.trim(), body!] as const)));
  const stack: Array<{ name: string; matrix: Matrix; style: Style }> = [];
  let order = 0;
  for (const tag of svg.matchAll(/<!--[^]*?-->|<(\/?)([a-zA-Z]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g)) {
    const [whole, end, rawName, attributes = "", alone] = tag;
    if (!rawName) continue;
    const name = rawName.toLowerCase();
    if (end) { while (stack.length && stack.pop()!.name !== name); continue; }
    const own = (key: string) => new RegExp(`(?:^|\\s)${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes)?.slice(1).find((value) => value !== undefined);
    const css = [rules.get(name), ...(own("class") ?? "").split(/\s+/).map((one) => rules.get(`.${one}`)), own("style")].filter(Boolean).join(";");
    const said = (key: string) => [...css.matchAll(new RegExp(`(?:^|[;\\s])${key}\\s*:\\s*([^;]+)`, "g"))].at(-1)?.[1]?.trim() ?? own(key);
    const parent = stack.at(-1) ?? { matrix: SAME, style: { size: 16, anchor: "start", bold: false, fill: "black", stroke: "none", hidden: false } };
    const weight = said("font-weight");
    const style: Style = {
      size: numbers(said("font-size"))[0] ?? parent.style.size,
      anchor: said("text-anchor") ?? parent.style.anchor,
      bold: weight ? /bold|[6-9]00/.test(weight) : parent.style.bold,
      fill: said("fill") ?? parent.style.fill,
      stroke: said("stroke") ?? parent.style.stroke,
      hidden: parent.style.hidden || ["defs", "marker", "pattern", "title", "desc", "style"].includes(name) || said("display") === "none",
    };
    const matrix = times(parent.matrix, matrixOf(own("transform")));
    if (!alone) stack.push({ name, matrix, style });
    if (style.hidden) continue;
    order += 1;
    if (name === "text") {
      const body = svg.slice(tag.index + whole.length, svg.indexOf("</text", tag.index + whole.length));
      const [x, y] = [numbers(own("x"))[0] ?? 0, (numbers(own("y"))[0] ?? 0) + (numbers(own("dy"))[0] ?? 0) * (/em/.test(own("dy") ?? "") ? style.size : 1)];
      // A tspan with a place of its own begins a line; any other carries on where the words are.
      const lines: Array<{ words: string; x: number; y: number }> = [{ words: "", x, y }];
      for (const [, span, words] of body.matchAll(/(?:<tspan([^>]*)>)?([^<]*)(?:<\/tspan>)?/g)) {
        const at = (key: string) => new RegExp(`\\s${key}\\s*=\\s*["']([^"']*)`).exec(span ?? "")?.[1];
        const last = lines.at(-1)!;
        if (at("x") !== undefined || at("y") !== undefined) lines.push({ words: "", x: numbers(at("x"))[0] ?? last.x, y: numbers(at("y"))[0] ?? last.y + (numbers(at("dy"))[0] ?? 0) * (/em/.test(at("dy") ?? "") ? style.size : 1) });
        lines.at(-1)!.words += words ?? "";
      }
      const lift = /middle|central/.test(said("dominant-baseline") ?? "") ? style.size * 0.35 : 0;
      const corners = lines.filter((line) => plainWords(line.words)).flatMap((line) => {
        const width = wordsWidth(plainWords(line.words), style);
        const left = line.x - (style.anchor === "middle" ? width / 2 : style.anchor === "end" ? width : 0);
        return ([[left, line.y - style.size * 0.74], [left + width, line.y - style.size * 0.74], [left, line.y + style.size * 0.2], [left + width, line.y + style.size * 0.2]] as Point[]).map((point) => place(matrix, [point[0], point[1] + lift]));
      });
      if (corners.length) labels.push({ order, at: tag.index, box: around(corners), upright: Math.abs(matrix[1]) < 0.02 && Math.abs(matrix[2]) < 0.02, linear: parent.matrix });
      continue;
    }
    const drawn = outlineOf(name, own);
    if (!drawn?.lines.length) continue;
    const filled = style.fill !== "none" && style.fill !== "transparent" && (drawn.closed || name === "path");
    const solid = ["opacity", "fill-opacity"].every((key) => (numbers(said(key))[0] ?? 1) > 0.9);
    shapes.push({ order, outline: drawn.lines.map((line) => line.map((point) => place(matrix, point))), stroked: style.stroke !== "none" && style.stroke !== "transparent", opaque: filled && solid });
  }
  return { shapes, labels };
}

/** The offsets to try, the nearest first: a step sideways or up reads better than one on the slant. */
const AWAY: Point[] = (() => {
  const all: Point[] = [];
  for (let x = -FARTHEST; x <= FARTHEST; x += 4) for (let y = -FARTHEST; y <= FARTHEST; y += 4) if ((x || y) && Math.hypot(x, y) <= FARTHEST) all.push([x, y]);
  const cost = ([x, y]: Point) => Math.hypot(x, y) + (x && y ? Math.min(Math.abs(x), Math.abs(y)) * 0.35 : 0);
  return all.sort((one, two) => cost(one) - cost(two));
})();

/** Maths marks a drawing can't set: $mg$ in a label is mg in italics. */
const plainSymbols = (html: string) => html.replace(/(<text\b[^>]*>)([^]*?)(<\/text>)/gi, (_whole, open: string, words: string, close: string) => `${open}${words.replace(/\$(\p{L}[\p{L}\d=+/]*)\$/gu, '<tspan font-style="italic">$1</tspan>')}${close}`);

export function settleLabels(source: string): string {
  const html = plainSymbols(source);
  const open = /<svg\b[^>]*>/i.exec(html);
  const view = numbers(/\sviewBox\s*=\s*["']([^"']*)/i.exec(open?.[0] ?? "")?.[1]);
  if (!open || view.length !== 4 || BEYOND.test(html)) return html;
  const { shapes, labels } = read(html);
  if (!labels.length || labels.length > 80 || shapes.length > 400) return html;

  // A name and the smaller line under it are one label.
  const groups: Label[][] = [];
  for (const label of labels) {
    const near = label.upright && groups.find((group) => group.some(({ box, upright }) => upright && label.box.top >= box.bottom - 1 && label.box.top - box.bottom < 9 && label.box.left < box.right && box.left < label.box.right));
    if (near) near.push(label); else groups.push([label]);
  }
  const boxes = groups.map((group) => group.map((label) => label.box).reduce(joined));
  const frame: Box = { left: view[0]!, top: view[1]!, right: view[0]! + view[2]!, bottom: view[1]! + view[3]! };

  /** What a label here would lie over or behind: the lines still to be seen there, once a solid shape under it has hidden the older ones, and a solid shape drawn after it. */
  const spoiled = (group: Label[], box: Box, clear: number) => {
    const plate = shapes.filter((shape) => shape.opaque && shape.order < group[0]!.order && !passes(shape, box) && holds(shape, middle(box))).at(-1)?.order ?? 0;
    return shapes.some((shape) => (shape.order >= plate && (shape.stroked || shape.opaque) && passes(shape, wider(box, clear)))
      || (shape.opaque && shape.order > group[0]!.order && holds(shape, middle(box))));
  };
  const within = (box: Box) => new Set(shapes.filter((shape) => shape.opaque && holds(shape, middle(box))));
  const moves = new Map<Label, Point>();
  const order = groups.map((_, index) => index).sort((one, two) => (boxes[one]!.right - boxes[one]!.left) - (boxes[two]!.right - boxes[two]!.left));
  for (const index of order) {
    const group = groups[index]!, box = boxes[index]!;
    if (!group.every((label) => label.upright)) continue;
    const others = boxes.filter((_, other) => other !== index);
    // Letters are measured a little wide, so a mark that only brushes the box is no fault.
    if (!spoiled(group, box, -1.5) && !others.some((other) => meet(wider(box, -1.5), other))) continue;
    const home = within(box);
    const free = (step: Point, stay: boolean) => {
      const there = shifted(box, step);
      if (there.left < frame.left + 2 || there.right > frame.right - 2 || there.top < frame.top + 2 || there.bottom > frame.bottom - 2) return false;
      return !others.some((other) => meet(wider(there, 2 * CLEAR), other)) && !spoiled(group, there, CLEAR) && [...within(there)].every((shape) => home.has(shape))
        && (!stay || within(there).size === home.size);
    };
    const nearest = AWAY.find((step) => free(step, false));
    if (!nearest) continue;
    // In the shape it was in, if that isn't much farther.
    const inside = home.size ? AWAY.find((step) => Math.hypot(...step) <= 2 * Math.hypot(...nearest) && free(step, true)) : undefined;
    const clear = inside ?? nearest;
    boxes[index] = shifted(box, clear);
    for (const label of group) moves.set(label, clear);
  }

  let settled = html;
  for (const label of [...moves.keys()].sort((one, two) => two.at - one.at)) {
    const [x, y] = moves.get(label)!;
    const [a, b, c, d] = label.linear;
    const area = a * d - b * c || 1;
    const by = `translate(${Math.round(10 * (d * x - c * y) / area) / 10} ${Math.round(10 * (a * y - b * x) / area) / 10})`;
    const end = settled.indexOf(">", label.at);
    const tag = settled.slice(label.at, end);
    settled = settled.slice(0, label.at) + (/\stransform\s*=\s*["']/.test(tag) ? tag.replace(/(\stransform\s*=\s*["'])/, `$1${by} `) : tag.replace(/^<text/i, `$& transform="${by}"`)) + settled.slice(end);
  }

  const drawn = [...boxes, ...shapes.filter((shape) => shape.stroked || shape.opaque).map((shape) => around(shape.outline.flat()))].reduce(joined);
  const out = drawn.left < frame.left - 1 || drawn.top < frame.top - 1 || drawn.right > frame.right + 1 || drawn.bottom > frame.bottom + 1;
  if (!out) return settled;
  const sides: Box = {
    left: drawn.left < frame.left - 1 ? drawn.left - EDGE : frame.left, top: drawn.top < frame.top - 1 ? drawn.top - EDGE : frame.top,
    right: drawn.right > frame.right + 1 ? drawn.right + EDGE : frame.right, bottom: drawn.bottom > frame.bottom + 1 ? drawn.bottom + EDGE : frame.bottom,
  };
  // Something far outside was put there to be out of sight.
  if (sides.right - sides.left > view[2]! * 1.5 || sides.bottom - sides.top > view[3]! * 1.8) return settled;
  const whole = [sides.left, sides.top, sides.right - sides.left, sides.bottom - sides.top].map((value) => Math.round(value)).join(" ");
  return settled.replace(open[0], open[0].replace(/(\sviewBox\s*=\s*["'])[^"']*/i, `$1${whole}`));
}
