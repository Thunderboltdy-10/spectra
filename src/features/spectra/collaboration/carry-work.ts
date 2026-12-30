import { handOf, type HandLook } from "../hand/hand";
import type { Place } from "../hand/place";
import { life } from "../life/life";
import { prismPoint } from "../life/use-life";

/*
 * Spectra setting a work into a page, as a person would: its cursor comes to
 * the work's card where this viewer can see it (the shelf, the list, a
 * thread), presses, picks it up by the corner and carries it across the
 * screen to its place between two blocks, where the card gives way to the
 * embed. It is the one cursor it has everywhere (hand/hand.ts), so the eye follows the work from where it was to where it goes. This is
 * only the motion each viewer draws for itself; the reference is written by
 * the operation, and the page never waits for this.
 *
 * When the card is nowhere on screen the work comes out of Spectra's light
 * instead: a spark leaves the prism and the embed settles where it lands.
 */

const SOURCE_ATTRIBUTE = "data-work-source";
/** Where the hand holds a card: by its corner, so the card never jumps into it. */
const HOLD = { x: 24, y: 18 };
/** The most nodes a carried copy restyles; past it the copy keeps its own classes. */
const LIKENESS_NODES = 400;

export type CarryBox = { left: number; top: number; width: number; height: number };
type Box = CarryBox;
type Point = { x: number; y: number };

export function boxOf(element: Element): Box | null {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function onScreen(box: Box) {
  return box.left < window.innerWidth && box.left + box.width > 0 && box.top < window.innerHeight && box.top + box.height > 0;
}

/** The work's own card where the viewer can see it, if anywhere. */
export function visibleWorkCard(workId: string, exclude?: Element | null): HTMLElement | null {
  const cards = document.querySelectorAll<HTMLElement>(`[${SOURCE_ATTRIBUTE}="${CSS.escape(workId)}"]`);
  for (const card of cards) {
    if (exclude?.contains(card)) continue;
    const box = boxOf(card);
    if (box && onScreen(box)) return card;
  }
  return null;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/**
 * A copy that looks like the card wherever it is put: a card's look often
 * comes from the page it sits in, so every node keeps its computed style.
 */
function likeness(source: HTMLElement) {
  const copy = source.cloneNode(true) as HTMLElement;
  const from = [source, ...source.querySelectorAll<HTMLElement>("*")];
  const to = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
  if (from.length <= LIKENESS_NODES)
    from.forEach((node, index) => {
      const target = to[index];
      if (!target?.style) return;
      const style = getComputedStyle(node);
      for (let i = 0; i < style.length; i += 1) {
        const name = style[i]!;
        target.style.setProperty(name, style.getPropertyValue(name));
      }
      target.style.setProperty("animation", "none");
      target.style.setProperty("transition", "none");
    });
  copy.removeAttribute("id");
  copy.removeAttribute(SOURCE_ATTRIBUTE);
  copy.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
  copy.setAttribute("aria-hidden", "true");
  copy.classList.add("spectra-carry-ghost");
  return copy;
}

export type CarryInput = {
  workId: string;
  /** Where the work goes, read every frame, since the page can move while the card travels. */
  target: () => CarryBox | null;
  /** From the lift to the moment the embed is set down. */
  flightMs: number;
  /** The page the work is going into, so its own embeds are never the source. */
  page?: Element | null;
  /** Whose cursor carries it. */
  hand?: { actorId: string; look?: HandLook };
  reduced?: boolean;
};

/** Carry a work into the page. Returns a function that lets go of it early. */
export function carryWork({ workId, target, flightMs, page, hand: who, reduced = false }: CarryInput): () => void {
  if (typeof window === "undefined" || reduced || flightMs < 120) return () => undefined;
  const source = visibleWorkCard(workId, page);
  const from = source ? boxOf(source) : null;
  if (!source || !from) {
    // Nothing to pick up: the work comes out of Spectra's light.
    const box = target();
    if (box && life.on) void life.send(prismPoint(), { x: box.left, y: box.top, width: box.width, height: Math.min(box.height, 160) }, { colour: "spectrum", strength: 0.8, absorb: true });
    return () => undefined;
  }

  const ghost = likeness(source);
  Object.assign(ghost.style, {
    position: "fixed",
    left: "0px",
    top: "0px",
    width: `${from.width}px`,
    height: `${from.height}px`,
    margin: "0",
    opacity: "0",
    transformOrigin: "0 0",
  });
  document.body.append(ghost);

  // The journey, as fractions of the flight: the hand comes to the card and
  // presses it, picks it up, carries it, then sets it down into its place.
  const reach = Math.min(0.3, 420 / flightMs);
  const press = reach + Math.min(0.08, 110 / flightMs);
  const arrive = 0.8;
  const hold: Point = { x: from.left + HOLD.x, y: from.top + HOLD.y };
  const hand = who ? handOf(who.actorId, who.look) : null;
  const key = `carry:${workId}`;
  let held: Point = hold;
  const place: Place = { read: () => ({ point: held, clip: { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }, size: 24 }), covered: () => false };
  void hand?.aim(key, place);
  const started = performance.now();
  let frame = 0;
  let done = false;
  let pressed = false;
  let lifted = false;
  let end: Point = hold;
  let last: Box = from;

  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    ghost.remove();
    source.removeAttribute("data-carry-source");
    // It lets go, and stays where it set it down until the next thing it does.
    void hand?.aim(key, place);
    hand?.rest();
    if (life.on) life.pulse(last.left + last.width / 2, last.top + Math.min(last.height, 120) / 2, 0.6, "spectrum");
  };

  const tick = (now: number) => {
    const t = Math.min(1, (now - started) / flightMs);
    if (t >= reach && !pressed) {
      pressed = true;
      void hand?.press();
    }
    if (t >= press) {
      if (!lifted) {
        lifted = true;
        void hand?.aim(key, place, "drag");
        ghost.style.opacity = "1";
        source.setAttribute("data-carry-source", "lifted");
        if (life.on) life.pulse(from.left + from.width / 2, from.top + from.height / 2, 0.45, "spectrum");
      }
      const goal = target() ?? last;
      end = { x: goal.left + HOLD.x, y: goal.top + HOLD.y };
      const travel = easeInOut(clamp01((t - press) / (arrive - press)));
      // A wrist bends the path to one side.
      const dx = end.x - hold.x;
      const dy = end.y - hold.y;
      const distance = Math.hypot(dx, dy) || 1;
      const bend = Math.min(90, distance * 0.22) * (dx > 0 ? -1 : 1);
      const control = { x: hold.x + dx * 0.5 - (dy / distance) * bend, y: hold.y + dy * 0.5 + (dx / distance) * bend };
      const at = {
        x: (1 - travel) ** 2 * hold.x + 2 * (1 - travel) * travel * control.x + travel ** 2 * end.x,
        y: (1 - travel) ** 2 * hold.y + 2 * (1 - travel) * travel * control.y + travel ** 2 * end.y,
      };
      const tilt = Math.max(-8, Math.min(8, dx * 0.02)) * Math.sin(Math.PI * travel);
      held = at;
      if (t < arrive) {
        // Carried at its own size, a little lifted, hanging from the hand.
        ghost.style.transform = `translate3d(${at.x - HOLD.x}px, ${at.y - HOLD.y}px, 0) rotate(${-2 + tilt * 0.4}deg) scale(1.02)`;
        last = { left: at.x - HOLD.x, top: at.y - HOLD.y, width: from.width, height: from.height };
      } else {
        // Set down: the card becomes the place it was carried to.
        const k = easeInOut((t - arrive) / (1 - arrive));
        const sx = 1.02 + (goal.width / from.width - 1.02) * k;
        const sy = 1.02 + (Math.min(goal.height, from.height * 3) / from.height - 1.02) * k;
        const left = at.x - HOLD.x + (goal.left - (at.x - HOLD.x)) * k;
        const top = at.y - HOLD.y + (goal.top - (at.y - HOLD.y)) * k;
        ghost.style.transform = `translate3d(${left}px, ${top}px, 0) rotate(${-2 * (1 - k)}deg) scale(${sx}, ${sy})`;
        ghost.style.opacity = String(1 - k);
        ghost.style.filter = `blur(${k * 5}px)`;
        last = { left, top, width: from.width * sx, height: from.height * sy };
      }
    }
    if (t >= 1) return finish();
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return finish;
}
