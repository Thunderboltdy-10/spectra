type Box = { x: number; y: number; width: number; height: number };

const GAP = 24;
/** How many columns and rows away from the middle it looks before settling. */
const REACH = 6;

/**
 * Where a new box of this size goes when nobody pointed at a place: the middle
 * of what is on screen, or the nearest spot from there that covers nothing.
 */
export function freePlace(taken: readonly Box[], size: { width: number; height: number }, middle: { x: number; y: number }): { x: number; y: number } {
  const start = { x: middle.x - size.width / 2, y: middle.y - size.height / 2 };
  const covers = (at: { x: number; y: number }) =>
    taken.some((box) => at.x < box.x + box.width + GAP && at.x + size.width + GAP > box.x && at.y < box.y + box.height + GAP && at.y + size.height + GAP > box.y);
  if (!covers(start)) return start;
  // Beside or under something already there, or in line with where it would have gone.
  const xs = [start.x, ...taken.flatMap((box) => [box.x + box.width + GAP, box.x - size.width - GAP, box.x])];
  const ys = [start.y, ...taken.flatMap((box) => [box.y + box.height + GAP, box.y - size.height - GAP, box.y])];
  const within = (value: number, from: number, step: number) => Math.abs(value - from) <= step * REACH;
  let best: { x: number; y: number } | null = null;
  let nearest = Infinity;
  for (const x of new Set(xs)) {
    if (!within(x, start.x, size.width)) continue;
    for (const y of new Set(ys)) {
      if (!within(y, start.y, size.height)) continue;
      const far = Math.hypot(x - start.x, y - start.y);
      if (far < nearest && !covers({ x, y })) { best = { x, y }; nearest = far; }
    }
  }
  return best ?? start;
}
