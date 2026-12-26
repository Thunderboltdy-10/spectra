/*
 * The page is one shot, and the scroll plays it. Everything on the stage is a
 * plain function of a single playhead `t` (in beats), so it runs backwards as
 * well as forwards, never falls out of step and looks the same at any speed.
 * This module is the arithmetic: easing, tracks of keys, and the playhead.
 */

export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
export const mix = (from: number, to: number, k: number) => from + (to - from) * k;

export type Ease = (k: number) => number;
export const linear: Ease = (k) => k;
/** Starts and lands at rest: how anything with weight travels. */
export const glide: Ease = (k) => k * k * k * (k * (k * 6 - 15) + 10);
export const arrive: Ease = (k) => 1 - Math.pow(1 - k, 3);
export const leave: Ease = (k) => k * k * k;
/** Lands a touch past its place and settles back. */
export const settle: Ease = (k) => {
  const c = 1.35;
  return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2);
};

/** How far `t` is through a stretch, 0 to 1. */
export const seg = (t: number, from: number, to: number, ease: Ease = glide) => ease(clamp((t - from) / (to - from)));

export type Key<P> = [at: number, pose: Partial<P>, ease?: Ease];
type Filled<P> = { at: number; pose: P; ease: Ease };

/**
 * A track of poses. A key names only what changes; the rest is carried from
 * the key before it. Between two keys the later one's ease is used.
 */
export function track<P extends Record<string, number>>(start: P, keys: Key<P>[]) {
  const filled: Filled<P>[] = [];
  let last = start;
  for (const [at, pose, ease] of keys) {
    last = { ...last, ...pose };
    filled.push({ at, pose: last, ease: ease ?? glide });
  }
  const names = Object.keys(start) as (keyof P)[];
  const out = { ...start };
  return (t: number): P => {
    const first = filled[0];
    if (!first || t <= first.at) return Object.assign(out, first?.pose ?? start);
    for (let index = 1; index < filled.length; index += 1) {
      const next = filled[index]!;
      if (t > next.at) continue;
      const from = filled[index - 1]!;
      const k = next.at === from.at ? 1 : next.ease((t - from.at) / (next.at - from.at));
      for (const name of names) (out as Record<keyof P, number>)[name] = mix(from.pose[name], next.pose[name], k);
      return out;
    }
    return Object.assign(out, filled[filled.length - 1]!.pose);
  };
}

/** A track of one number. */
export function level(keys: [at: number, value: number, ease?: Ease][]) {
  const run = track<{ v: number }>({ v: keys[0]?.[1] ?? 0 }, keys.map(([at, v, ease]) => [at, { v }, ease]));
  return (t: number) => run(t).v;
}

/** Writes a style only when it changed: most of the stage is still most of the time. */
export function writer() {
  const kept = new WeakMap<Element, Record<string, string>>();
  return (node: HTMLElement | SVGElement | null | undefined, name: string, value: string) => {
    if (!node) return;
    let was = kept.get(node);
    if (!was) kept.set(node, (was = {}));
    if (was[name] === value) return;
    was[name] = value;
    if (name === "text") node.textContent = value;
    else if (name.startsWith("data-")) {
      if (value) node.setAttribute(name, value);
      else node.removeAttribute(name);
    } else node.style.setProperty(name, value);
  };
}
export type Write = ReturnType<typeof writer>;

const px = (value: number) => Math.round(value * 100) / 100;

/** A body on the stage: placed from the stage's middle, turned in depth, scaled. */
export function pose(x: number, y: number, scale: number, turn = 0, leanX = 0, leanY = 0) {
  const depth = leanX || leanY ? ` perspective(1800px) rotateX(${px(leanX)}deg) rotateY(${px(leanY)}deg)` : "";
  return `translate3d(${px(x)}px, ${px(y)}px, 0)${depth} rotate(${px(turn)}deg) scale(${Math.round(scale * 10000) / 10000})`;
}

export const stillness = () =>
  typeof window !== "undefined" &&
  (window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.spectraMotion === "none");

/**
 * Follows the scroll with a little weight, so a wheel's steps become one
 * movement. A jump (the End key, a link) is not replayed at speed: the
 * playhead is set down close to where it is going.
 */
export function follow(section: HTMLElement, beats: number, rests: readonly number[], draw: (t: number, now: number) => void) {
  let at = -1;
  let raf = 0;
  let last = 0;
  const still = stillness();
  const target = () => {
    const box = section.getBoundingClientRect();
    const t = clamp(-box.top / Math.max(1, box.height - window.innerHeight)) * beats;
    return still ? rests.reduce((best, rest) => (Math.abs(rest - t) < Math.abs(best - t) ? rest : best)) : t;
  };
  const step = (now: number) => {
    raf = 0;
    const to = target();
    const dt = Math.min(64, last ? now - last : 16);
    last = now;
    if (at < 0 || still) at = to;
    if (Math.abs(to - at) > 2.6) at = to - Math.sign(to - at) * 0.7;
    at += (to - at) * (1 - Math.exp(-dt / 95));
    if (Math.abs(to - at) < 0.0006) at = to;
    draw(at, now);
    if (at !== to) wake();
    else last = 0;
  };
  const wake = () => {
    if (!raf) raf = requestAnimationFrame(step);
  };
  window.addEventListener("scroll", wake, { passive: true });
  wake();
  return {
    /** The same instant again: something other than the scroll changed. */
    redraw() {
      if (at < 0) at = target();
      draw(at, performance.now());
    },
    stop() {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", wake);
    },
  };
}
