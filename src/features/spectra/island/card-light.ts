import { useEffect, useRef, type RefObject } from "react";
import { layerRoot } from "@/components/ui/layer-root";
import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { receive, type Home } from "./card-life";

/*
 * How a card the island brings up by itself comes and goes (ISLAND.md, "How a
 * card comes and goes"): a question, an OK, "Finished". Two lights run in along
 * the island's top border, one from each end, meet under the card, go up into
 * its foot and round it anticlockwise, and that draws its border. Then the
 * light is gone. Going is plain: the card sinks a little and fades, and the tab
 * it waits on lights once.
 *
 * One small drawing, there only while it plays. With reduced motion a card is
 * simply there, and simply gone.
 */

export const DRAW_MS = 780;
/** The border keeps a little of the light, and loses it after the drawing is done. */
const COOL_MS = 260;
const GO_MS = 170;
/** The share of the time the lights take to meet. */
const MEET = 0.3;
/** How tightly the light turns up, and into the card's foot. */
const TURN = 8;

type Box = { left: number; right: number; top: number; bottom: number; radius: number };
type Path = { d: string; length: number };

const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const quarter = (radius: number) => (Math.PI / 2) * radius;

/** The lines the light follows from the island (`from`) round the card. */
export function wayOf(from: Box, card: Box): { left: Path; right: Path; ring: Path; climb: Path } {
  const box = { left: card.left + 0.5, right: card.right - 0.5, top: card.top + 0.5, bottom: card.bottom - 0.5 };
  const r = clamp(card.radius - 0.5, 0, Math.min(box.right - box.left, box.bottom - box.top) / 2);
  const edge = clamp(from.radius, 0, (from.right - from.left) / 2);
  // Under the card's middle, as far as the island reaches there.
  const x = clamp((card.left + card.right) / 2, from.left + edge, Math.max(from.left + edge, from.right - edge));
  const y = from.top + 0.5;
  const gap = Math.max(0, y - box.bottom);
  const up = Math.min(TURN, gap / 2);
  const side = (end: number, inward: 1 | -1): Path => {
    const straight = Math.abs(x - end) - edge;
    const turn = clamp(up, 0, Math.max(0, straight));
    const sweep = inward > 0 ? 1 : 0;
    return {
      d: `M${end} ${y + edge}A${edge} ${edge} 0 0 ${sweep} ${end + inward * edge} ${y}H${x - inward * turn}A${turn} ${turn} 0 0 ${1 - sweep} ${x} ${y - turn}V${y - up}`,
      length: quarter(edge) + Math.max(0, straight - turn) + quarter(turn) + up - turn,
    };
  };
  const start = clamp(x + up, box.left + r, Math.max(box.left + r, box.right - r));
  const round = `H${box.right - r}A${r} ${r} 0 0 0 ${box.right} ${box.bottom - r}V${box.top + r}A${r} ${r} 0 0 0 ${box.right - r} ${box.top}H${box.left + r}A${r} ${r} 0 0 0 ${box.left} ${box.top + r}V${box.bottom - r}A${r} ${r} 0 0 0 ${box.left + r} ${box.bottom}H${start}`;
  const length = 2 * (box.right - box.left - 2 * r) + 2 * (box.bottom - box.top - 2 * r) + 4 * quarter(r);
  return {
    left: side(from.left, 1),
    right: side(from.right, -1),
    ring: { d: `M${start} ${box.bottom}${round}`, length },
    climb: { d: `M${x} ${y - up}V${box.bottom + up}A${up} ${up} 0 0 1 ${x + up} ${box.bottom}H${start}${round}`, length: gap - 2 * up + quarter(up) + Math.abs(start - x - up) + length },
  };
}

/** How far the light is at `t` of the drawing: along the island's border, then up and round the card. */
export function lightAt(t: number) {
  const met = clamp(t / MEET);
  const on = clamp((t - MEET) / (1 - MEET));
  return { met: met ** 1.6, round: 1 - (1 - on) ** 1.9 };
}

const SVG = "http://www.w3.org/2000/svg";
/** The light itself, from its long faint tail to its bright head. */
const LIGHT = [
  { tail: 150, width: 1.5, alpha: 0.28 },
  { tail: 70, width: 1.5, alpha: 0.5 },
  { tail: 26, width: 6, alpha: 0.16 },
  { tail: 22, width: 2, alpha: 0.95 },
] as const;

const boxOf = (element: Element): Box => {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return { left, right, top, bottom, radius: Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0 };
};

/** The border the light sets off from: the icon's, the bar's, or the screen's foot while the island is under it. */
function islandEdge(dock: Element | null): Box | null {
  const seal = dock?.querySelector(".island-seal:not([data-open])");
  if (seal?.getBoundingClientRect().width) {
    const box = boxOf(seal);
    return { ...box, radius: (box.right - box.left) / 2 };
  }
  const bar = dock?.querySelector("[data-island-bar]");
  if (!dock || !bar) return null;
  if (dock.querySelector(".island-band[data-lowered]")) {
    const { x, width } = dock.getBoundingClientRect();
    const middle = x + width / 2;
    return { left: middle - 120, right: middle + 120, top: window.innerHeight - 1, bottom: window.innerHeight, radius: 0 };
  }
  return bar.getBoundingClientRect().width ? boxOf(bar) : null;
}

/** A card on its way out has the place to itself: one that comes meanwhile waits for it. */
let clearAt = 0;

const still = (card: HTMLElement) => {
  const { reduced, disabled } = getSpectraMotionSnapshot();
  return { reduced, none: disabled || document.visibilityState === "hidden" || !card.getBoundingClientRect().width };
};

/** Draws `card` once. The returned function ends it where it is, and says whether it was still playing. */
function drawCard(card: HTMLElement) {
  const dock = card.closest("[data-island-dock]");
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "island-card-light");
  const line = (width: number, alpha: number, colour?: string) => {
    const path = document.createElementNS(SVG, "path");
    path.style.strokeWidth = `${width}`;
    path.style.opacity = `${alpha}`;
    if (colour) path.style.stroke = colour;
    svg.append(path);
    return path;
  };
  const border = line(1, 1, getComputedStyle(card).borderTopColor);
  const warm = line(1.25, 0.7);
  const lights = LIGHT.map((light) => ({ ...light, left: line(light.width, light.alpha), right: line(light.width, light.alpha), climb: line(light.width, light.alpha) }));
  const begins = Math.max(performance.now(), clearAt);
  let playing = true;
  let frame = 0;
  let drawn = "";
  let way: ReturnType<typeof wayOf> | null = null;
  card.style.opacity = "0";
  card.style.borderColor = "transparent";
  layerRoot().append(svg);

  const end = () => {
    if (!playing) return false;
    playing = false;
    cancelAnimationFrame(frame);
    window.clearTimeout(last);
    svg.remove();
    card.style.opacity = "";
    card.style.borderColor = "";
    return true;
  };
  /** Shows the part of a line between two lengths along it. */
  const part = (path: SVGPathElement, whole: number, from: number, to: number) => {
    const start = clamp(from, 0, whole);
    const shown = clamp(to, 0, whole) - start;
    path.style.visibility = shown > 0.2 ? "" : "hidden";
    path.style.strokeDasharray = `${shown} ${whole * 2 + 1}`;
    path.style.strokeDashoffset = `${-start}`;
  };
  const show = (now: number) => {
    const t = clamp((now - begins) / DRAW_MS);
    const from = islandEdge(dock);
    if (now - begins >= DRAW_MS + COOL_MS || !card.isConnected || !from) return void end();
    const at = boxOf(card);
    // The island and the card may still be moving into place.
    const where = [from, at].flatMap((box) => [box.left, box.right, box.top, box.bottom].map(Math.round)).join();
    if (where !== drawn || !way) {
      drawn = where;
      way = wayOf(from, at);
      border.setAttribute("d", way.ring.d);
      warm.setAttribute("d", way.ring.d);
      for (const light of lights) for (const name of ["left", "right", "climb"] as const) light[name].setAttribute("d", way[name].d);
    }
    const { met, round } = lightAt(t);
    const head = way.climb.length * round;
    // The card's paper is there as soon as the light reaches it.
    if (head > way.climb.length - way.ring.length) card.style.opacity = "";
    const ring = Math.max(0, head - (way.climb.length - way.ring.length));
    part(border, way.ring.length, 0, ring);
    part(warm, way.ring.length, 0, ring);
    // It runs out at the end, where the border closes.
    const fades = 1 - clamp((now - begins - DRAW_MS) / COOL_MS);
    warm.style.opacity = `${0.7 * fades}`;
    for (const light of lights) {
      for (const name of ["left", "right"] as const) part(light[name], way[name].length, way[name].length * met + head - light.tail, way[name].length * met);
      part(light.climb, way.climb.length, head - light.tail, head);
      light.climb.style.opacity = `${light.alpha * fades * clamp((1 - round) * 12)}`;
    }
    frame = requestAnimationFrame(show);
  };
  // A window that is hidden draws no frames: the card is never left half drawn.
  const last = window.setTimeout(end, begins - performance.now() + DRAW_MS + COOL_MS + 300);
  show(performance.now());
  return end;
}

/** Draws a card the first time it is up. One that only stood aside for something else is simply back. */
export function useDrawnIn(card: RefObject<HTMLElement | null>, up: boolean) {
  const drawn = useRef(false);
  useEffect(() => {
    const element = card.current;
    if (!up || !element || drawn.current) return;
    drawn.current = true;
    const { reduced, none } = still(element);
    if (reduced || none) return;
    const end = drawCard(element);
    return () => {
      if (end()) drawn.current = false;
    };
  }, [card, up]);
}

/** The card sinks a little and is gone; `home`, where what it said waits, lights once. The card itself is already gone. */
export function cardGoes(card: HTMLElement | null, home: Home | null = null) {
  if (!card) return;
  const { reduced, none } = still(card);
  if (none) return;
  if (reduced) return void (home && receive(home, 0));
  const from = card.getBoundingClientRect();
  const likeness = card.cloneNode(true) as HTMLElement;
  for (const name of ["role", "aria-label", "data-island-question", "data-island-question-answered", "data-island-peek"]) likeness.removeAttribute(name);
  likeness.setAttribute("aria-hidden", "true");
  likeness.inert = true;
  for (const each of likeness.querySelectorAll<HTMLElement>("[id]")) each.removeAttribute("id");
  // What was written or picked in it goes with it.
  const fields = card.querySelectorAll<HTMLTextAreaElement>("textarea");
  likeness.querySelectorAll<HTMLTextAreaElement>("textarea").forEach((field, index) => (field.value = fields[index]?.value ?? ""));
  Object.assign(likeness.style, { position: "fixed", left: `${from.x}px`, top: `${from.y}px`, width: `${from.width}px`, height: `${from.height}px`, margin: "0", opacity: "1", borderColor: "", overflow: "hidden", pointerEvents: "none", transition: "none", transformOrigin: "50% 100%", zIndex: "var(--z-composer-dock)" });
  layerRoot().append(likeness);
  likeness.animate?.([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(10px) scale(0.985)" }], { duration: GO_MS, easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" });
  window.setTimeout(() => likeness.remove(), GO_MS);
  clearAt = performance.now() + GO_MS;
  if (home) receive(home, GO_MS - 60);
}

/** An answered question folds down to its answer, from as tall as it was. */
export function foldsFrom(card: HTMLElement | null, height: number) {
  if (!card?.animate || !height) return;
  const { reduced, none } = still(card);
  const own = card.getBoundingClientRect().height;
  if (reduced || none || height <= own) return;
  card.animate([{ height: `${height}px` }, { height: `${own}px` }], { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}
