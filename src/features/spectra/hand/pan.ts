import type { Rect, Spring } from "./motion";
import { springStep } from "./motion";

/*
 * A surface that is moved about under the page rather than scrolled: a board.
 * It says here how to read and set its view, so a watched cursor can bring it
 * along the way it scrolls a page. Nobody watching, nothing here moves it.
 */

export type PanView = { x: number; y: number; zoom: number };
export type Panned = {
  view: () => PanView;
  paint: (view: PanView) => void;
  /** The view that shows all of it, as the board opens. */
  whole: () => PanView;
};

type Camera = { x: Spring; y: Spring; zoom: Spring; want: PanView; at: PanView };

const surfaces = new WeakMap<Element, Panned>();
const cameras = new WeakMap<Element, Camera>();
/** Boards that are finished: all of it is shown, whatever the cursor is on. */
const shownWhole = new WeakSet<Element>();

export function registerPanned(element: Element, panned: Panned): () => void {
  surfaces.set(element, panned);
  return () => {
    if (surfaces.get(element) === panned) surfaces.delete(element);
    cameras.delete(element);
  };
}

export function pannedOf(element: Element | null | undefined): Element | null {
  for (let at = element ?? null; at; at = at.parentElement) if (surfaces.has(at)) return at;
  return null;
}

const EDGE = 28;
/** The island stands over the foot of a board. */
const CLEAR = 0.74;
const READS_AT = 0.6;

/** Where the board should be for `box` (on the board) to be seen and read. It stays as it is while it is. */
export function viewFor(want: PanView, box: Rect, size: { width: number; height: number }): PanView {
  const clear = size.height * CLEAR;
  const seen =
    box.left >= want.x + EDGE / want.zoom && box.top >= want.y + EDGE / want.zoom &&
    box.right <= want.x + (size.width - EDGE) / want.zoom && box.bottom <= want.y + clear / want.zoom;
  if (seen && want.zoom >= READS_AT) return want;
  const [width, height] = [Math.max(1, box.right - box.left), Math.max(1, box.bottom - box.top)];
  const fits = Math.min((size.width - EDGE * 2) / width, (clear - EDGE) / height);
  const zoom = Math.max(0.1, Math.min(fits, want.zoom < READS_AT ? 0.85 : want.zoom));
  return { zoom, x: (box.left + box.right) / 2 - size.width / zoom / 2, y: (box.top + box.bottom) / 2 - clear / zoom / 2 };
}

/** One frame of bringing the board to what is worked on. */
export function panTo(surface: Element, on: Element, dt: number, still: boolean, whole = false) {
  const panned = surfaces.get(surface);
  if (!panned) return;
  const frame = surface.getBoundingClientRect();
  if (frame.width < 1 || frame.height < 1) return;
  const view = panned.view();
  let camera = cameras.get(surface);
  // Something else moved it: go on from there.
  if (!camera || Math.abs(camera.at.x - view.x) * view.zoom > 2 || Math.abs(camera.at.y - view.y) * view.zoom > 2 || Math.abs(camera.at.zoom / view.zoom - 1) > 0.01) {
    camera = { x: { at: view.x + frame.width / view.zoom / 2, velocity: 0 }, y: { at: view.y + frame.height / view.zoom / 2, velocity: 0 }, zoom: { at: Math.log(view.zoom), velocity: 0 }, want: view, at: view };
    cameras.set(surface, camera);
  }
  // Arrows run between things all over the board: they are drawn with all of it in view.
  if (whole || shownWhole.has(surface) || on instanceof SVGElement) camera.want = panned.whole();
  else {
    const box = on.getBoundingClientRect();
    const [left, top] = [view.x + (box.left - frame.left) / view.zoom, view.y + (box.top - frame.top) / view.zoom];
    camera.want = viewFor(camera.want, { left, top, right: left + box.width / view.zoom, bottom: top + box.height / view.zoom }, frame);
  }
  const { want } = camera;
  // Its middle and its size move together, so it comes closer without swinging.
  const [x, y, zoom] = [want.x + frame.width / want.zoom / 2, want.y + frame.height / want.zoom / 2, Math.log(want.zoom)];
  camera.x = still ? { at: x, velocity: 0 } : springStep(camera.x, x, dt, 42);
  camera.y = still ? { at: y, velocity: 0 } : springStep(camera.y, y, dt, 42);
  camera.zoom = still ? { at: zoom, velocity: 0 } : springStep(camera.zoom, zoom, dt, 42);
  const now = Math.exp(camera.zoom.at);
  const next = { zoom: now, x: camera.x.at - frame.width / now / 2, y: camera.y.at - frame.height / now / 2 };
  if (Math.abs(next.x - view.x) * now < 0.15 && Math.abs(next.y - view.y) * now < 0.15 && Math.abs(next.zoom - view.zoom) < 0.0005) return;
  camera.at = next;
  panned.paint(next);
}

/** Whether the board is still being brought to where it should be. */
export function panning(surface: Element | null): boolean {
  const camera = surface ? cameras.get(surface) : undefined;
  if (!surface || !camera) return false;
  const { width, height } = surface.getBoundingClientRect();
  const { at, want } = camera;
  return Math.abs(at.zoom / want.zoom - 1) > 0.02 ||
    Math.abs(at.x + width / at.zoom / 2 - want.x - width / want.zoom / 2) * at.zoom > 8 ||
    Math.abs(at.y + height / at.zoom / 2 - want.y - height / want.zoom / 2) * at.zoom > 8;
}

/** It is finished: someone watching sees all of it. */
export function showWhole(root: ParentNode) {
  const surface = boardIn(root);
  if (surface) shownWhole.add(surface);
  return surface;
}

const boardIn = (root: ParentNode) => [...root.querySelectorAll(".whiteboard-canvas")].find((element) => surfaces.has(element)) ?? null;

/** Opens one board where the other is. */
export function sameView(from: ParentNode, to: ParentNode) {
  const [top, beneath] = [boardIn(from), boardIn(to)];
  if (!top || !beneath) return;
  const [want, has] = [surfaces.get(top)!.view(), surfaces.get(beneath)!];
  const now = has.view();
  if (Math.abs(now.x - want.x) > 0.5 || Math.abs(now.y - want.y) > 0.5 || Math.abs(now.zoom - want.zoom) > 0.001) has.paint({ x: want.x, y: want.y, zoom: want.zoom });
}
