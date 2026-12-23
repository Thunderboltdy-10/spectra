import type { PickedThing } from "../../../../shared/questions";
import { resolvePresenceAnchorFromPoint } from "../collaboration/presence-anchor";

/*
 * Pointing at a part of what is open: a passage, a slide, a cell. Until
 * something is pressed or Esc ends it, the part under the pointer is framed
 * and a press picks it instead of doing what it usually does.
 */

const STUDIO = ".spectra-artifact-studio[data-artifact-id]";

export const canPoint = () => Boolean(document.querySelector(STUDIO));

/** The part of an open artifact under a point, with the element that shows it. */
export function partAt(x: number, y: number): { part: PickedThing; element: Element } | null {
  const under = document.elementFromPoint(x, y);
  const studio = under?.closest<HTMLElement>(STUDIO);
  const id = studio?.dataset.artifactId;
  if (!under || !studio || !id) return null;
  const anchor = resolvePresenceAnchorFromPoint(studio, x, y);
  const region = anchor?.id;
  const quoted = region ? CSS.escape(region) : "";
  const element = (region && under.closest(`[data-block-id="${quoted}"],[data-address="${quoted}"],[data-region-id="${quoted}"],[data-spectra-region="${quoted}"]`)) || under.closest("p,li,h1,h2,h3,h4,td,th,figure,img,pre,blockquote,svg,button");
  if (!element || !studio.contains(element)) return null;
  const words = (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 600);
  if (!region && !words) return null;
  return {
    element,
    part: { type: studio.dataset.artifactType || "artifact", id, title: studio.dataset.artifactTitle || "Untitled", ...(region ? { region } : {}), ...(words ? { words } : {}) },
  };
}

/** Starts pointing. `onDone` gets the part, or nothing when it was given up. Returns how to stop. */
export function startPointing(onDone: (part: PickedThing | null) => void) {
  const frame = document.createElement("div");
  frame.className = "spectra-pointing-frame";
  frame.hidden = true;
  const note = document.createElement("div");
  note.className = "spectra-pointing-note";
  note.setAttribute("role", "status");
  note.textContent = "Press the part you mean. Esc to stop.";
  document.body.append(frame, note);
  document.documentElement.dataset.pointing = "";
  let over = true;

  const move = (event: PointerEvent) => {
    const box = partAt(event.clientX, event.clientY)?.element.getBoundingClientRect();
    frame.hidden = !box;
    if (box) Object.assign(frame.style, { left: `${box.left - 4}px`, top: `${box.top - 4}px`, width: `${box.width + 8}px`, height: `${box.height + 8}px` });
  };
  const hold = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const press = (event: MouseEvent) => {
    hold(event);
    const found = partAt(event.clientX, event.clientY);
    if (found) stop(found.part);
  };
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    hold(event);
    stop(null);
  };
  const scrolled = () => {
    frame.hidden = true;
  };
  function stop(part: PickedThing | null) {
    if (!over) return;
    over = false;
    frame.remove();
    note.remove();
    delete document.documentElement.dataset.pointing;
    window.removeEventListener("pointermove", move, true);
    window.removeEventListener("pointerdown", hold, true);
    window.removeEventListener("mousedown", hold, true);
    window.removeEventListener("click", press, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("scroll", scrolled, true);
    onDone(part);
  }
  window.addEventListener("pointermove", move, true);
  window.addEventListener("pointerdown", hold, true);
  window.addEventListener("mousedown", hold, true);
  window.addEventListener("click", press, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("scroll", scrolled, true);
  return () => stop(null);
}
