"use client";

import { layerRoot } from "@/components/ui/layer-root";
import { life } from "../life/life";
import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { setSetupScene, setupScene } from "./setup-scene";

/*
 * The island's first entrance (ISLAND.md, "The first time"). Spectra's prism
 * leaves the middle of the screen for its foot; where it lands, light runs
 * out both ways and draws the island's edge until the two meet; the island's
 * paper opens inside the line while the prism rolls to its own place on it;
 * its light comes up and goes once round. Then it folds into the icon.
 * Reduced motion: the icon is simply there.
 */

const FLIGHT_MS = 860;
const DRAW_MS = 980;
const FILL_MS = 620;
const LIT_MS = 2_500;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const phase = (name: "wait" | "fill" | "lit" | null) => {
  if (name) document.documentElement.dataset.islandEntrance = name;
  else delete document.documentElement.dataset.islandEntrance;
};

/** The island's own bar, once it stands at its full size. */
async function barStands(signal: AbortSignal) {
  const until = Date.now() + 8_000;
  while (!signal.aborted && Date.now() < until) {
    const bar = document.querySelector<HTMLElement>("[data-island-composer]");
    const box = bar?.getBoundingClientRect();
    if (bar && box && box.width > 200 && box.bottom <= window.innerHeight && !bar.closest("[inert]")) return { bar, box };
    await wait(60);
  }
  return null;
}

/** Half the edge, from the middle of the foot to the middle of the top. */
function halfEdge({ x, y, width, height }: DOMRect, r: number, side: 1 | -1) {
  const cx = x + width / 2;
  const edge = side === 1 ? x + width : x;
  const sweep = side === 1 ? 0 : 1;
  const inner = edge - side * r;
  return `M ${cx} ${y + height} H ${inner} A ${r} ${r} 0 0 ${sweep} ${edge} ${y + height - r} V ${y + r} A ${r} ${r} 0 0 ${sweep} ${inner} ${y} H ${cx}`;
}

const SVG = "http://www.w3.org/2000/svg";
function make<T extends keyof SVGElementTagNameMap>(name: T, attributes: Record<string, string | number>) {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

/** The two lines of light that draw the island, each with its head. */
async function drawEdge(box: DOMRect, radius: number, signal: AbortSignal) {
  const svg = make("svg", { width: window.innerWidth, height: window.innerHeight, "aria-hidden": "true" });
  svg.setAttribute("class", "island-drawing");
  const ink = make("linearGradient", { id: "island-drawing-ink", gradientUnits: "userSpaceOnUse", x1: box.x, x2: box.x + box.width, y1: 0, y2: 0 });
  ([[0, "--hue-violet"], [0.32, "--hue-blue"], [0.5, "--brand-primary"], [0.68, "--hue-blue"], [1, "--hue-violet"]] as const).forEach(([offset, hue]) => {
    const stop = make("stop", { offset });
    stop.style.stopColor = `var(${hue})`;
    ink.append(stop);
  });
  const defs = make("defs", {});
  defs.append(ink);
  svg.append(defs);
  const halves = ([1, -1] as const).map((side) => {
    const d = halfEdge(box, radius, side);
    const glow = make("path", { d, class: "island-drawing-glow" });
    const line = make("path", { d, class: "island-drawing-line" });
    const head = make("circle", { r: 5, class: "island-drawing-head" });
    svg.append(glow, line, head);
    return { glow, line, head };
  });
  layerRoot().append(svg);
  const length = halves[0]!.line.getTotalLength();
  for (const { glow, line } of halves) for (const path of [glow, line]) path.style.strokeDasharray = `${length}`;
  const from = performance.now();
  let rippled = 0;
  await new Promise<void>((resolve) => {
    const step = (now: number) => {
      const t = signal.aborted ? 1 : Math.min(1, (now - from) / DRAW_MS);
      const along = ease(t) * length;
      for (const { glow, line, head } of halves) {
        for (const path of [glow, line]) path.style.strokeDashoffset = `${length - along}`;
        const at = line.getPointAtLength(along);
        head.setAttribute("cx", String(at.x));
        head.setAttribute("cy", String(at.y));
        // The background answers the light as it passes over it.
        if (life.on && now - rippled > 70 && t < 0.96) life.pulse(at.x, at.y, 0.22, "spectrum");
      }
      if (now - rippled > 70) rippled = now;
      if (t < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
  svg.dataset.met = "";
  window.setTimeout(() => svg.remove(), 1_400);
  return () => svg.remove();
}

/** Where a round thing goes, along a shallow curve, turning as it goes. */
function carry(prism: HTMLElement, from: DOMRect, to: { x: number; y: number; size: number }, was: { x: number; y: number; size: number }, { ms, bend, turn, easing }: { ms: number; bend: number; turn: number; easing: string }) {
  const home = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const frames = Array.from({ length: 13 }, (_, index) => {
    const t = index / 12;
    const x = was.x + (to.x - was.x) * t + Math.sin(t * Math.PI) * bend;
    const y = was.y + (to.y - was.y) * (bend ? t * t * (1.35 - 0.35 * t) : t);
    const size = was.size + (to.size - was.size) * t;
    return { transform: `translate(${x - home.x}px, ${y - home.y}px) scale(${size / from.width}) rotate(${turn * t}turn)` };
  });
  return prism.animate(frames, { duration: ms, easing, fill: "forwards" }).finished.catch(() => undefined);
}

/**
 * Brings the island out and leaves it folded into its icon. `prism` is the one
 * on the screen: it is what travels, and it is hidden once it is in its place.
 */
export async function islandEnters(prism: HTMLElement | null, signal: AbortSignal) {
  const motion = getSpectraMotionSnapshot();
  const still = motion.reduced || motion.disabled || typeof prism?.animate !== "function";
  if (still || !prism) {
    setSetupScene({ island: true, wake: "icon", held: false });
    return;
  }
  phase("wait");
  setSetupScene({ island: true, wake: "prism", held: true });
  let rubOut = () => {};
  try {
    const stands = await barStands(signal);
    if (!stands || signal.aborted) return;
    const { bar, box } = stands;
    const foot = { x: box.x + box.width / 2, y: box.bottom, size: 74 };
    const start = prism.getBoundingClientRect();
    const middle = { x: start.x + start.width / 2, y: start.y + start.height / 2, size: start.width };
    if (life.on) void life.send([middle.x, middle.y], [foot.x, foot.y], { colour: "spectrum", strength: 1.1 });
    await carry(prism, start, foot, middle, { ms: FLIGHT_MS, bend: Math.min(90, window.innerWidth * 0.06), turn: 1, easing: "cubic-bezier(0.5, 0.02, 0.72, 0.55)" });
    if (signal.aborted) return;
    if (life.on) life.pulse(foot.x, foot.y, 1.5, "spectrum");
    const radius = Math.min(Number.parseFloat(getComputedStyle(bar).borderTopLeftRadius) || 24, box.height / 2);
    rubOut = await drawEdge(box, radius, signal);
    if (signal.aborted) return;
    if (life.on) life.pulse(foot.x, box.top, 0.9, "spectrum");
    phase("fill");
    const seat = bar.querySelector("[data-agent-switch]")?.getBoundingClientRect();
    const seated = seat ? { x: seat.x + seat.width / 2, y: seat.y + seat.height / 2, size: seat.width * 1.15 } : { ...foot, size: 34 };
    await carry(prism, start, seated, foot, { ms: FILL_MS, bend: 0, turn: -2, easing: "cubic-bezier(0.3, 0.7, 0.2, 1)" });
    if (signal.aborted) return;
    phase("lit");
    prism.style.opacity = "0";
    setSetupScene({ lap: setupScene().lap + 1 });
    await wait(LIT_MS);
  } finally {
    phase(null);
    prism.style.opacity = "0";
    if (signal.aborted) rubOut();
    else setSetupScene({ wake: "icon" });
  }
  await wait(620);
  if (!signal.aborted) setSetupScene({ held: false });
}
