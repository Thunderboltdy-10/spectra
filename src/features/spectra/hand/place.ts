import { HAND_OPENED } from "@/components/ui/hand-open";
import { coveredAt } from "../collaboration/visible-page";
import type { Point, Rect } from "./motion";

/*
 * Where Spectra's cursor may be seen. Its place is read from the page itself on
 * every frame: the control's box, cut by everything that scrolls or clips it,
 * and nothing when something is on top. A cursor whose place is scrolled away,
 * under a header or behind something the person opened is not drawn at all.
 */

/** Where the cursor points now; null when its place is not on this page any more. */
export type Spot = {
  point: Point;
  /** The part of the window its place can show in. */
  clip: Rect;
  /** The caret's height, when the place is in text. */
  height?: number;
  /** The target's size, for how long the reach takes. */
  size?: number;
  /** A pointer someone moves about: it is followed smoothly instead of set down on each place. */
  glides?: boolean;
  /** What it is on, when it scrolls with something of its own inside a larger place. */
  on?: Element;
};
export type Place = {
  read: () => Spot | null;
  /** Something is on top of this point: a menu, a dialog, a pinned header, the island. */
  covered: (point: Point) => boolean;
  /** The control itself, when there is one: it answers the press. */
  element?: HTMLElement;
  /** What scrolls it into view for someone watching. */
  scroller?: () => HTMLElement | null;
  /** What it is on now. */
  on?: () => Element | undefined;
};

const scrolls = (element: HTMLElement) => {
  const { overflowY } = getComputedStyle(element);
  return (overflowY === "auto" || overflowY === "scroll") && element.scrollHeight > element.clientHeight + 1;
};

export function scrollerOf(element: Element | null): HTMLElement | null {
  for (let at = element?.parentElement ?? null; at; at = at.parentElement) if (scrolls(at)) return at;
  return null;
}

/** The part of the window an element can show in: every ancestor that clips cuts it. Null once it is not drawn. */
export function clipOf(element: Element): Rect | null {
  const clip: Rect = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  for (let at = element.parentElement; at && at !== document.body; at = at.parentElement) {
    const style = getComputedStyle(at);
    if (style.visibility === "hidden" || style.opacity === "0") return null;
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      const box = at.getBoundingClientRect();
      clip.left = Math.max(clip.left, box.left);
      clip.top = Math.max(clip.top, box.top);
      clip.right = Math.min(clip.right, box.right);
      clip.bottom = Math.min(clip.bottom, box.bottom);
    }
    if (style.position === "fixed") break;
  }
  return clip.right - clip.left > 1 && clip.bottom - clip.top > 1 ? clip : null;
}

/** Whether the element is drawn at all, wherever it is scrolled to. */
export function drawn(element: Element): boolean {
  if (!element.isConnected) return false;
  const box = element.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return false;
  const style = getComputedStyle(element);
  return style.visibility !== "hidden" && style.opacity !== "0" && (!element.closest("[inert]") || Boolean(element.closest(HAND_OPENED)));
}

/** The whole of the control's middle is in view and nothing is over it. */
export function inSight(element: HTMLElement): boolean {
  const place = placeOf(element);
  const spot = place.read();
  if (!spot) return false;
  const { point, clip } = spot;
  return point.x >= clip.left && point.x <= clip.right && point.y >= clip.top && point.y <= clip.bottom && !place.covered(point);
}

/** How far up a floating surface is stacked. */
function layerOf(element: Element) {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const z = Number.parseInt(getComputedStyle(at).zIndex, 10);
    if (Number.isFinite(z)) return z;
  }
  return 0;
}

/** A place on a control: its middle, a little low, the way a pointer rests. */
export function placeOf(element: HTMLElement, at: { x?: number; y?: number } = {}): Place {
  return {
    element,
    read: () => {
      if (!drawn(element)) return null;
      const clip = clipOf(element);
      if (!clip) return null;
      const box = element.getBoundingClientRect();
      // A wide row is pointed at near its words, not in the empty middle of it.
      const x = at.x ?? (box.width > 260 ? Math.min(0.5, 96 / box.width) : 0.5);
      return {
        point: { x: box.left + box.width * x, y: box.top + box.height * (at.y ?? 0.55) },
        clip,
        size: Math.min(box.width, box.height),
      };
    },
    covered: (point) => {
      if (typeof document.elementFromPoint !== "function") return false;
      const hit = document.elementFromPoint(point.x, point.y);
      // What the cursor itself opened lets every press through, so the page can't say it is on top there; only the island is over it.
      const own = element.closest(HAND_OPENED);
      if (own) {
        const island = hit?.closest("[data-island]");
        return Boolean(island) && layerOf(island!) > layerOf(own);
      }
      if (!hit || hit === element || element.contains(hit)) return false;
      // Decoration over a control (a thumb, a label) is part of it; anything else is on top.
      if (hit.contains(element)) return false;
      const label = hit.closest("label");
      return !(label && label.contains(element));
    },
    scroller: () => scrollerOf(element),
  };
}

/** A place in an artifact, whose geometry the presence layer already works out. */
export function placeIn(surface: HTMLElement, read: () => Omit<Spot, "clip"> | null): Place {
  let on: Element | undefined;
  return {
    read: () => {
      const spot = read();
      if (!spot || !surface.isConnected) return null;
      on = spot.on;
      const outer = clipOf(on ?? surface);
      const box = surface.getBoundingClientRect();
      if (!outer || box.width < 1 || box.height < 1) return null;
      return {
        ...spot,
        clip: {
          left: Math.max(outer.left, box.left),
          top: Math.max(outer.top, box.top),
          right: Math.min(outer.right, box.right),
          bottom: Math.min(outer.bottom, box.bottom),
        },
      };
    },
    covered: (point) => coveredAt(surface, point.x, point.y),
    on: () => on,
    // A document scrolls its own desk, under bars that stay.
    scroller: () => (on && surface.contains(on) ? scrollerOf(on) : scrolls(surface) ? surface : scrollerOf(surface)),
  };
}
