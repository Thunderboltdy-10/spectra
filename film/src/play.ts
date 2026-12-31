import { orientation, drawPrism, PRISM_PALETTES, REST_POSE } from "@/features/spectra/life/prism";
import { arrive, clamp, glide, leave, level, linear, mix, pose, seg, settle, track, writer } from "@/app/landing/work/film/engine";
import { PLACES, WORK as SUBJECT } from "./places";
import type { Glow, Moment } from "./field";
import { arrives, BEAT, FPS, GATHER, LIT, PER_PLACE, PULL_BACK, PUSH, RING, WEEK_IN, WORK } from "./time";

/*
 * Where everything is at a moment of the film, `t` in beats. It is a plain
 * function of `t`, so any frame can be drawn on its own. The rule all the way
 * through: one thing moves at a time, and what isn't being looked at is still,
 * darker or further away.
 */

type Pose = { x: number; y: number; s: number; r: number; rx: number; ry: number };
const REST: Pose = { x: 0, y: 0, s: 1, r: 0, rx: 0, ry: 0 };
const bump = (k: number) => Math.sin(clamp(k) * Math.PI);

/** The five of them in a row, with the same room between. */
const SMALL = 0.282;
const ROW = (() => {
  const wide = PLACES.map(({ w }) => w * SMALL);
  const gap = 42;
  let x = -(wide.reduce((a, b) => a + b, 0) + gap * (wide.length - 1)) / 2;
  return wide.map((w) => { const mid = x + w / 2; x += w + gap; return { x: mid, y: 24 }; });
})();

const PRISM = { x: 0, y: 292 };
/** The camera goes along the five programs and stops at each. */
const cam = level([[0, -1.15], ...PLACES.flatMap((_, index): [number, number, typeof glide][] => [[arrives(index) - 0.75, index - 1, glide], [arrives(index) + 0.35, index, glide]])]);
const pulled = level([[PULL_BACK - 0.7, 0], [PULL_BACK + 1, 1]]);
const ring = level([[RING, 0], [RING + 2.1, 1560, (k) => 1 - Math.pow(1 - k, 2.1)]]);

/** The sleeve. */
const HOME: Pose = { ...REST, x: 0, y: 236, s: 1.06, rx: 3 };
const CORNER: Pose = { ...REST, x: -670, y: 302, s: 0.6 };
const sleeve = track<Pose>(REST, [
  [RING + 1.5, { ...HOME, y: 940, rx: 14 }],
  [RING + 2.75, HOME, settle],
  [WEEK_IN + 0.35, HOME],
  [WEEK_IN + 1.75, CORNER],
]);
/** Standing out of it like a hand of cards, and down inside it; in the sleeve's own size. */
const FAN = [0, 1, 2, 3, 4].map((index) => {
  const off = index - 2;
  return { x: off * 142, y: -318 + Math.abs(off) ** 1.6 * 17, s: index === 2 ? 0.43 : index === 3 ? 0.335 : 0.425, r: off * 6 };
});
const SLOT = [{ x: -178, y: -112, s: 0.28, r: -2.6 }, { x: -92, y: -134, s: 0.28, r: -1.2 }, { x: 2, y: -160, s: 0.268, r: 0.7 }, { x: 100, y: -158, s: 0.2, r: -1 }, { x: 180, y: -118, s: 0.28, r: 2.2 }];
const tucked = level([[WEEK_IN - 0.1, 0], [WEEK_IN + 0.85, 1]]);

const WEEK: Pose = { ...REST, x: 262, y: 34, s: 1.27 };
const week = track<Pose>(REST, [[WEEK_IN + 0.85, { ...WEEK, x: 1560, ry: -38 }], [WEEK_IN + 2.5, WEEK, (k) => 1 - Math.pow(1 - k, 4)]]);

/** The last of Word's sentence, a letter at a time. */
const TYPED = SUBJECT.draft.typed;

const middle = (node: HTMLElement, body: HTMLElement) => {
  let x = node.offsetWidth / 2;
  let y = node.offsetHeight / 2;
  for (let step: HTMLElement | null = node; step && step !== body; step = step.offsetParent as HTMLElement | null) {
    x += step.offsetLeft;
    y += step.offsetTop;
  }
  return { x: x - body.offsetWidth / 2, y: y - body.offsetHeight / 2 };
};

export function compose(stage: HTMLElement) {
  const write = writer();
  const all = (selector: string, from: ParentNode = stage) => [...from.querySelectorAll<HTMLElement>(selector)];
  const one = (selector: string, from: ParentNode = stage) => from.querySelector<HTMLElement>(selector)!;
  const windows = all("[data-window]");
  const spots = all("[data-spot]");
  const gloss = all("[data-gloss]");
  const names = all("[data-name]");
  const world = one(".fl-world");
  const front = one("[data-body=front]", world);
  const back = one("[data-body=back]", world);
  const flap = one("[data-body=flap]", world);
  const sheets = [0, 1, 2, 3, 4].map((index) => one(`[data-sheet="${index}"]`, world));
  const says = one("[data-says=start]", front);
  const due = one("[data-k=due]", front);
  const glow = one("[data-k=glow]", world);
  const prism = one("[data-k=prism]", world) as unknown as HTMLCanvasElement;
  const calendar = one("[data-k=week]", world);
  const days = all("[data-week-row]", calendar);
  const busy = all("[data-week-busy]", calendar);
  const work = all("[data-week-work]", calendar);
  const spotsIn = work.map((block) => middle(block, calendar));
  const row = one("[data-k=mb-row]", windows[0]);
  const typed = one("[data-k=typed]", windows[2]);
  const caret = one("[data-k=caret-a]", windows[2]);
  const key = one("[data-k=key]", windows[1]);
  const ink = [...windows[4]!.querySelectorAll<SVGPathElement>(".wk-notes-ink path")];
  const photo = one("[data-k=photo]", windows[3]);
  const dots = one("[data-k=dots]", windows[3]);
  one("[data-k=typed]", sheets[2]).textContent = TYPED;
  for (const path of stage.querySelectorAll(".wk-notes-ink path")) path.setAttribute("pathLength", "1");
  for (const node of all("[data-says]", front)) node.style.opacity = node === says ? "1" : "0";

  return function play(t: number): Moment {
    const seconds = (t * BEAT) / FPS;
    const at = cam(t);
    const p = pulled(t);
    const reach = ring(t);
    const glows: Glow[] = [];

    // ---- The five programs
    windows.forEach((node, index) => {
      const place = PLACES[index]!;
      const d = index - at;
      const local = t - arrives(index);
      const near = clamp(1 - Math.abs(d));
      // While it is looked at the camera goes slowly nearer, toward the one thing in it.
      const closer = seg(t, arrives(index), arrives(index) + PER_PLACE, linear) * (1 - p);
      const s0 = 0.98 + closer * 0.07;
      const spread = { x: d * 1750, y: 132 - place.at[1] * closer * 0.09, s: s0 * (1 - Math.min(0.3, Math.abs(d) * 0.22)), ry: clamp(d, -1, 1) * 34 };
      const lit = seg(t, LIT(index), LIT(index) + 0.4);
      const lift = bump((t - LIT(index)) / 1.1) * 12;
      const small = { x: ROW[index]!.x, y: ROW[index]!.y - lift, s: SMALL, ry: 0 };
      // The ring reaches it, and only its paper is left.
      const hit = clamp((reach - Math.hypot(small.x - PRISM.x, small.y - PRISM.y) + 40) / 150);
      const shown = Math.max(clamp(1 - (Math.abs(d) - 0.04) * 1.35), p * seg(t, PULL_BACK - 0.55 + (4 - index) * 0.12, PULL_BACK + 0.5 + (4 - index) * 0.12)) * (1 - hit);
      const x = mix(spread.x, small.x, p);
      const y = mix(spread.y, small.y, p);
      const visible = shown > 0.004;
      write(node, "visibility", visible ? "visible" : "hidden");
      if (visible) {
        write(node, "transform", pose(x, y, mix(spread.s, small.s, p) * (1 - hit * 0.05), 0, 0, mix(spread.ry, small.ry, p)));
        write(node, "opacity", shown.toFixed(3));
        const soft = Math.abs(d) * 14 * (1 - p);
        // In the row they wait in half light until each is named.
        const light = mix(1, mix(0.42, 1, lit), p);
        write(node, "filter", soft > 0.25 || light < 0.995 ? `${soft > 0.25 ? `blur(${soft.toFixed(2)}px) ` : ""}brightness(${light.toFixed(3)})` : "none");
      }
      const shine = seg(local, -0.45, 0.75, linear);
      write(gloss[index], "opacity", (bump(shine) * (1 - p)).toFixed(3));
      write(gloss[index], "transform", `translateX(${(-60 + shine * 330).toFixed(1)}%) skewX(-16deg)`);
      write(spots[index], "opacity", (seg(local, 0.35, 1) * (1 - p)).toFixed(3));
      write(names[index], "opacity", (lit * (1 - seg(t, RING - 0.05, RING + 0.4))).toFixed(3));
      write(names[index], "transform", pose(small.x, small.y + 134 + (1 - lit) * 14, 1));
      glows.push({ x: 960 + x, y: 540 + y, r: mix(900, 330, p), hue: place.hue, a: mix(near * near * 0.34, lit * 0.3, p) * (1 - hit) });
    });

    // The one thing to look at in each.
    const inside = (index: number) => t - arrives(index);
    const up = seg(inside(0), 0.55, 1.05, settle) * (1 - seg(t, arrives(1) - 0.7, arrives(1)));
    write(row, "transform", `translateY(${(-5 * up).toFixed(2)}px) scale(${(1 + 0.022 * up).toFixed(4)})`);
    write(row, "box-shadow", `0 0 0 ${(2.5 * up).toFixed(2)}px rgb(220 70 90 / ${(0.75 * up).toFixed(3)}), 0 ${(26 * up).toFixed(1)}px 34px -14px rgb(30 20 40 / ${(0.45 * up).toFixed(3)})`);
    write(row, "background", "#fff");
    write(row, "border-radius", "8px");
    write(row, "position", "relative");
    const letters = Math.floor(seg(inside(2), 0.45, 2.25, linear) * TYPED.length);
    write(typed, "text", TYPED.slice(0, letters));
    write(caret, "opacity", letters < TYPED.length || seconds % 1 < 0.55 ? "1" : "0");
    write(key, "--on", seg(inside(1), 0.6, 1.75, glide).toFixed(4));
    ink.forEach((path, index) => {
      const k = seg(inside(4), 0.4 + index * 0.45, 0.8 + index * 0.45, glide);
      write(path, "--left", (1 - k).toFixed(4));
      write(path, "opacity", clamp((k - 0.004) * 30).toFixed(3));
    });
    const sent = seg(inside(3), 1.0, 1.5, settle);
    const typing = seg(inside(3), 0.2, 0.42, arrive) * (1 - seg(inside(3), 0.92, 1.02, linear));
    write(photo, "transform", `scale(${mix(0.6, 1, sent).toFixed(4)})`);
    write(photo, "opacity", seg(inside(3), 1.0, 1.15, linear).toFixed(3));
    write(dots, "opacity", typing.toFixed(3));
    [...dots.children].forEach((dot, index) => write(dot as HTMLElement, "translate", `0 ${(-5 * Math.max(0, Math.sin(seconds * 9 - index * 0.8))).toFixed(2)}px`));

    // ---- The prism, and the light that leaves it
    const born = seg(t, RING - 1.05, RING - 0.35, settle);
    const spin = seg(t, RING - 1.05, RING + 2.2, (k) => 1 - Math.pow(1 - k, 2.4));
    const pressed = bump((t - RING + 0.22) / 0.4);
    const fades = seg(t, RING + 1.5, RING + 2.4);
    write(prism, "opacity", (clamp(born) * (1 - fades)).toFixed(3));
    write(prism, "visibility", born > 0 && fades < 1 ? "visible" : "hidden");
    if (born > 0 && fades < 1) {
      write(prism, "transform", pose(PRISM.x, PRISM.y + fades * 70, 0.7 * born * (1 - pressed * 0.14) * (1 - fades * 0.3)));
      const ctx = prism.getContext("2d")!;
      ctx.clearRect(0, 0, 640, 640);
      drawPrism(ctx, { ...REST_POSE, orientation: orientation(-0.46 + (1 - spin) * -Math.PI * 4, 0.2), hue: 0.08 + seconds * 0.12, spectrum: 1, glint: bump((t - RING + 0.3) / 1.2) }, { x: 320, y: 320, size: 380, palette: PRISM_PALETTES[reach > 90 ? "light" : "dark"], pixelRatio: 2, detail: "hero" });
    }
    // The day it is due, as it is said.
    glows.push({ x: 1500, y: 560, r: 760, hue: "#ffab4a", a: 0.24 * seg(t, 1.0, 1.7, arrive) * (1 - seg(t, 3.1, 3.7)) });
    glows.push({ x: 960, y: 540 + PRISM.y, r: 420, hue: "#a48cff", a: 0.42 * clamp(born) * (1 - seg(t, RING, RING + 0.5)) });

    // ---- The sleeve, and the papers that go into it
    const S = sleeve(t);
    const breathe = seg(t, GATHER + 1.4, GATHER + 2.6) * (1 - tucked(t));
    const held: Pose = { ...S, ry: S.ry + Math.sin((t - GATHER) * 0.62) * 5 * breathe, rx: S.rx + Math.cos((t - GATHER) * 0.5) * 1.6 * breathe, y: S.y + Math.sin((t - GATHER) * 0.8) * 5 * breathe };
    const here = t > RING + 1.5;
    // It gives a little as each piece of work leaves it.
    const kick = [0, 1, 2].reduce((sum, index) => sum + bump((t - WORK(index) + 0.12) / 0.5), 0);
    const body = pose(held.x, held.y + kick * 5, held.s * (1 + kick * 0.018), held.r, held.rx, held.ry);
    for (const node of [back, front, flap]) {
      write(node, "visibility", here ? "visible" : "hidden");
      write(node, "transform", body);
    }
    const told = seg(t, GATHER + 2.5, GATHER + 3.1);
    write(says, "opacity", (told * 1).toFixed(3));
    write(due, "opacity", seg(t, GATHER + 2.1, GATHER + 2.6).toFixed(3));
    write(one(".wk-sleeve-title", front), "opacity", "1");
    write(front, "--shine", seg(t, GATHER + 2.7, GATHER + 4.1).toFixed(4));
    write(glow, "opacity", (0.85 * seg(t, GATHER + 0.4, GATHER + 2) * (1 - tucked(t))).toFixed(3));
    write(glow, "transform", pose(held.x, held.y - 40, held.s * 1.1));

    sheets.forEach((node, index) => {
      const off = index - 2;
      const small = ROW[index]!;
      const hit = clamp((reach - Math.hypot(small.x - PRISM.x, small.y - PRISM.y) + 40) / 150);
      write(node, "visibility", hit > 0 ? "visible" : "hidden");
      if (!hit) return;
      // Left where its program was, a little higher as the ring goes through.
      const hop = bump((reach - Math.hypot(small.x, small.y - PRISM.y)) / 760);
      const free: Pose = { ...REST, x: small.x, y: small.y - hop * 26 + 4, s: (index === 3 ? 0.24 : index === 2 ? 0.315 : 0.31) * mix(0.86, 1, arrive(hit)), r: off * 0.8 * hit };
      const k = seg(t, GATHER + index * 0.25, GATHER + 1.05 + index * 0.25);
      const inn = tucked(t);
      const fan = FAN[index]!;
      const slot = SLOT[index]!;
      const swell = breathe * Math.sin((t - GATHER) * 0.9 + index * 0.7) * 3;
      const mine = { x: mix(fan.x, slot.x, inn), y: mix(fan.y + swell, slot.y, inn), s: mix(fan.s, slot.s, inn), r: mix(fan.r, slot.r, inn) };
      const turn = (held.ry * Math.PI) / 180;
      const into: Pose = { x: held.x + mine.x * held.s * Math.cos(turn), y: held.y + kick * 5 + mine.y * held.s, s: mine.s * held.s, r: mine.r, rx: held.rx, ry: held.ry };
      const now: Pose = { x: mix(free.x, into.x, k), y: mix(free.y, into.y, k) - bump(k) * 74, s: mix(free.s, into.s, k), r: mix(free.r, into.r, k) + bump(k) * off * -2, rx: into.rx * k, ry: into.ry * k };
      write(node, "transform", pose(now.x, now.y, now.s, now.r, now.rx, now.ry));
      write(node, "opacity", hit.toFixed(3));
      const flash = bump((reach - Math.hypot(small.x, small.y - PRISM.y) + 40) / 420);
      write(node, "filter", flash > 0.01 ? `brightness(${(1 + flash * 0.25).toFixed(3)})` : "none");
      write(node, "--lift", (bump(k) * 0.8 + 0.2).toFixed(3));
    });

    // ---- The week
    const W = week(t);
    const push = seg(t, PUSH, PUSH + 1.7);
    const first = spotsIn[0]!;
    const zoom = mix(1, 1.72, push);
    const weekHere = t > WEEK_IN + 0.85;
    write(calendar, "visibility", weekHere ? "visible" : "hidden");
    // The camera goes to Tuesday: the first thing to do.
    const target = { x: -first.x * W.s * zoom, y: -first.y * W.s * zoom + 10 };
    write(calendar, "transform", pose(mix(W.x, target.x, push), mix(W.y, target.y, push), W.s * zoom, 0, 0, W.ry));
    const quiet = 1 - 0.72 * push;
    days.forEach((day, index) => write(day.firstElementChild as HTMLElement, "opacity", (seg(t, WEEK_IN + 1.6 + index * 0.12, WEEK_IN + 2.1 + index * 0.12) * (index === 1 ? 1 : quiet)).toFixed(3)));
    busy.forEach((block, index) => {
      const k = seg(t, WEEK_IN + 2.0 + index * 0.13, WEEK_IN + 2.55 + index * 0.13, arrive);
      write(block, "scale", `1 ${k.toFixed(3)}`);
      write(block, "opacity", (clamp(k * 3) * quiet * mix(1, 0.72, seg(t, WORK(0) - 0.4, WORK(0)))).toFixed(3));
    });
    work.forEach((block, index) => {
      const k = seg(t, WORK(index), WORK(index) + 0.8);
      const land = t - WORK(index) - 0.74;
      const spot = spotsIn[index]!;
      const fromX = (held.x - W.x) / W.s - spot.x;
      const fromY = (held.y - 70 - W.y) / W.s - spot.y;
      const drop = land > 0 ? Math.exp(-land * 5) * Math.sin(land * 13) * 0.045 : 0;
      const raise = index === 0 ? push : 0;
      write(block, "transform", `translate3d(${(fromX * (1 - k)).toFixed(2)}px, ${(fromY * (1 - k) - bump(k) * 120).toFixed(2)}px, 0) rotate(${(bump(k) * -8).toFixed(2)}deg) scale(${(mix(0.35, 1, k) + bump(k) * 0.12 + drop + raise * 0.05).toFixed(4)})`);
      write(block, "opacity", (clamp((t - WORK(index)) * 7) * (index ? quiet : 1)).toFixed(3));
      const ringOut = clamp(land / 0.9);
      write(block, "box-shadow", `0 0 0 ${(ringOut > 0 ? ringOut * 20 : 0).toFixed(1)}px rgb(79 159 230 / ${(land > 0 ? 0.34 * (1 - ringOut) : 0).toFixed(3)}), 0 ${(20 + bump(k) * 40 + raise * 22).toFixed(1)}px ${(26 + bump(k) * 26).toFixed(1)}px -18px rgb(52 40 28 / 0.6)`);
    });
    // While it flies out of the sleeve it is over the edge of the week.
    write(calendar, "overflow", t > WORK(0) - 0.05 && t < PUSH ? "visible" : "hidden");
    write(calendar, "z-index", t > WORK(0) - 0.05 ? "30" : "5");
    const away = seg(t, PUSH, PUSH + 1.1, leave);
    if (away > 0) for (const node of [back, front, flap, ...sheets]) write(node, "opacity", (1 - away).toFixed(3));

    // The dots answer where something has just come to rest.
    const pulses: Moment["pulses"] = [];
    const pulse = (from: number, x: number, y: number, reachTo: number, a: number, long = 1.5) => {
      const age = (t - from) / long;
      if (age > 0 && age < 1) pulses.push({ x: 960 + x, y: 540 + y, age, reach: reachTo, a });
    };
    pulse(1.05, 640, 10, 560, 0.75, 2.1);
    PLACES.forEach((_, index) => {
      pulse(arrives(index) + 0.1, 0, 132, 1050, 0.55, 1.7);
      pulse(LIT(index), ROW[index]!.x, ROW[index]!.y, 260, 0.8, 1.2);
      pulse(GATHER + 1.0 + index * 0.25, FAN[index]!.x * HOME.s, 100, 420, 0.42, 1.3);
    });
    pulse(WEEK_IN + 1.65, CORNER.x, CORNER.y, 380, 0.4, 1.4);

    return {
      pulses,
      ring: reach, bright: (1 - seg(t, RING + 1.2, RING + 2.05, linear)) * clamp((t - RING) * 8), cx: 960 + PRISM.x, cy: 540 + PRISM.y,
      glows: glows.filter(() => reach < 1500), dots: (reach >= 1550 ? 0 : 1), pan: at * 260 * (1 - p) + p * 1040, seconds,
    };
  };
}
