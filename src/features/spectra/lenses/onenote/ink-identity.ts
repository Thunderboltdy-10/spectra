/**
 * Which stroke is which when the two sides name it differently.
 *
 * A stroke drawn in Spectra has no OneNote name until the page it was written
 * to is read back, and OneNote can give ink a new name when it is moved, cut
 * or regrouped. Where a stroke is cannot say which one it is, since either
 * side may have moved it meanwhile: its shape does. No two strokes drawn by
 * hand have the same one. Dots and straight lines do repeat, so those also
 * have to be the same size, and near where they were.
 */
import { boundsOf, type InkPoints } from "../../whiteboard/ink";

export type InkShape = {
  pageId: string;
  tool: string;
  color: string;
  points: InkPoints;
};

type Fingerprint = { x: number; y: number; width: number; height: number; plain: boolean; at: Float64Array };

const SAMPLES = 24;
/** Near enough to be the very same place, in px. */
const SAME_PLACE = 2;
/** A dot or a line this far from where it was may be another one. */
const PLAIN_REACH = 64;

const cache = new WeakMap<InkPoints, Fingerprint>();

/** A stroke as evenly spaced points from its own corner, with its size. */
function fingerprint(points: InkPoints): Fingerprint {
  const known = cache.get(points);
  if (known) return known;
  const box = boundsOf(points);
  const count = points.x.length;
  const run = new Float64Array(count);
  for (let index = 1; index < count; index += 1)
    run[index] = run[index - 1]! + Math.hypot(points.x[index]! - points.x[index - 1]!, points.y[index]! - points.y[index - 1]!);
  const length = count ? run[count - 1]! : 0;
  const at = new Float64Array(SAMPLES * 2);
  let segment = 0;
  for (let sample = 0; sample < SAMPLES && count; sample += 1) {
    const goal = (length * sample) / (SAMPLES - 1);
    while (segment < count - 2 && run[segment + 1]! < goal) segment += 1;
    const next = Math.min(segment + 1, count - 1);
    const span = run[next]! - run[segment]!;
    const part = span > 0 ? Math.min(1, Math.max(0, (goal - run[segment]!) / span)) : 0;
    at[sample * 2] = points.x[segment]! + (points.x[next]! - points.x[segment]!) * part - box.x;
    at[sample * 2 + 1] = points.y[segment]! + (points.y[next]! - points.y[segment]!) * part - box.y;
  }
  const reach = count ? Math.hypot(points.x[count - 1]! - points.x[0]!, points.y[count - 1]! - points.y[0]!) : 0;
  const result = { x: box.x, y: box.y, width: box.width, height: box.height, at, plain: count < 5 || length < 10 || length < reach * 1.03 };
  cache.set(points, result);
  return result;
}

/** How far apart two strokes of the same shape are, or undefined when they are different strokes. */
export function inkDistance(a: InkShape, b: InkShape): number | undefined {
  if (a.pageId !== b.pageId || a.tool !== b.tool || a.color !== b.color) return undefined;
  const fa = fingerprint(a.points), fb = fingerprint(b.points);
  const distance = Math.hypot(fa.x - fb.x, fa.y - fb.y);
  const sameSize = Math.abs(fa.width - fb.width) < 2 && Math.abs(fa.height - fb.height) < 2;
  if (distance < SAME_PLACE && sameSize) return distance;
  const plain = fa.plain || fb.plain;
  if (!sameSize) {
    // Resized on one side: the same shape at another size, never a line.
    if (plain || Math.min(fa.width, fa.height, fb.width, fb.height) < 4) return undefined;
    const sx = fa.width / fb.width, sy = fa.height / fb.height;
    if (sx / sy > 4 || sy / sx > 4 || Math.max(sx, sy) > 10 || Math.min(sx, sy) < 0.1) return undefined;
    const tolerance = Math.max(1, 0.03 * Math.max(fa.width, fa.height));
    for (let index = 0; index < SAMPLES; index += 1)
      if (Math.abs(fa.at[index * 2]! - fb.at[index * 2]! * sx) > tolerance ||
          Math.abs(fa.at[index * 2 + 1]! - fb.at[index * 2 + 1]! * sy) > tolerance) return undefined;
    return 1e6 + distance;
  }
  if (plain && distance > PLAIN_REACH) return undefined;
  const tolerance = Math.max(0.75, 0.015 * Math.max(fa.width, fa.height));
  for (let index = 0; index < SAMPLES * 2; index += 1)
    if (Math.abs(fa.at[index]! - fb.at[index]!) > tolerance) return undefined;
  return distance;
}

/** Whether a stroke could be one of several like it. */
export const isPlainInk = (points: InkPoints) => fingerprint(points).plain;

/** Each stroke of `mine` with the one of `theirs` it is, closest first; each is used once. */
export function matchInk<A extends InkShape, B extends InkShape>(mine: readonly A[], theirs: readonly B[], allowed: (a: A, distance: number) => boolean = () => true): Map<A, B> {
  const out = new Map<A, B>();
  if (!mine.length || !theirs.length) return out;
  // Only strokes of one look, on one page, are compared.
  const look = (stroke: InkShape) => `${stroke.pageId}|${stroke.tool}|${stroke.color}`;
  const byLook = new Map<string, B[]>();
  for (const stroke of theirs) {
    const list = byLook.get(look(stroke));
    if (list) list.push(stroke);
    else byLook.set(look(stroke), [stroke]);
  }
  const pairs: Array<{ a: A; b: B; distance: number }> = [];
  for (const a of mine)
    for (const b of byLook.get(look(a)) ?? []) {
      const distance = inkDistance(a, b);
      if (distance !== undefined && allowed(a, distance)) pairs.push({ a, b, distance });
    }
  pairs.sort((one, two) => one.distance - two.distance);
  const used = new Set<B>();
  for (const { a, b } of pairs) {
    if (out.has(a) || used.has(b)) continue;
    out.set(a, b);
    used.add(b);
  }
  return out;
}
