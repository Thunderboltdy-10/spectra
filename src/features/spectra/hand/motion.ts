/*
 * How Spectra's cursor moves (docs/design/LIFE.md, "Spectra's cursor"). Pure
 * numbers, so the feel is tested without a page. Everything is timed at one
 * pace: quick, but every move still starts and lands softly.
 */

/** The one pace: 1 is a calm hand, this is the pace Spectra works at. */
export const HAND_PACE = 2.3;

export type Point = { x: number; y: number };
export type Rect = { left: number; top: number; right: number; bottom: number };

/** How long a reach takes: longer for a far or a small target (Fitts), never by the clock alone. */
export function reachMs(distance: number, targetSize: number, quick = 1): number {
  const size = Math.max(14, targetSize);
  return ((130 + 105 * Math.log2(Math.max(0, distance) / size + 1)) * quick) / HAND_PACE;
}

/** Minimum-jerk progress: how a hand's reach starts and lands without a jolt. */
export function reachProgress(t: number): number {
  const at = Math.max(0, Math.min(1, t));
  return at * at * at * (10 - 15 * at + 6 * at * at);
}

/**
 * Where a reach is at `t`, on a slight arc. `to` is read again on every frame,
 * so it lands on a target that moves (a page scrolling, a list settling).
 */
export function reachPoint(from: Point, to: Point, t: number): Point {
  const progress = reachProgress(t);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const bow = Math.sin(Math.PI * progress) * Math.min(38, length * 0.11) * (dx < 0 ? 1 : -1);
  return { x: from.x + dx * progress - (dy / length) * bow * 0.6, y: from.y + dy * progress + (dx / length) * bow };
}

export type Spring = { at: number; velocity: number };

/** One frame of a critically damped spring: it follows `want` and never overshoots. */
export function springStep(spring: Spring, want: number, dt: number, stiffness = 70 * HAND_PACE): Spring {
  const step = Math.min(0.032, Math.max(0, dt));
  const velocity = spring.velocity + (stiffness * (want - spring.at) - 2 * Math.sqrt(stiffness) * spring.velocity) * step;
  return { at: spring.at + velocity * step, velocity };
}

/** The calm band of a scroller the work is kept in while someone watches. */
export const BAND = { top: 0.14, bottom: 0.64, rest: 0.3 } as const;

/**
 * Where a watched scroller should be so that `focus` (in its content) sits in
 * the band. Work already in the band moves nothing.
 */
export function bandScroll(scrollTop: number, focus: number, height: number, max: number): number {
  const relative = focus - scrollTop;
  let want = scrollTop;
  if (relative > height * BAND.bottom) want = focus - height * BAND.bottom;
  else if (relative < height * BAND.top) want = focus - height * BAND.rest;
  return Math.max(0, Math.min(max, want));
}

export const inRect = (point: Point, rect: Rect, slack = 1) =>
  point.x >= rect.left - slack && point.x <= rect.right + slack && point.y >= rect.top - slack && point.y <= rect.bottom + slack;
