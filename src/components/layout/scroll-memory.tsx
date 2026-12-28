"use client";

import { objectIdOf, objectSelector } from "@/components/ui/spectra-targets";
import { useEffect } from "react";

/*
 * Where the reader was, kept for every place in the app (a page, a Library
 * folder, a School tab): how far each of its scrolling panes was scrolled and
 * what had focus. Coming back to the place by Back or Forward (or a reload)
 * puts both back once its content has drawn, so the reader is where they left
 * off. Going there again by a link or the rail opens it at its top. A pane that keeps its own position (a thread following its answer, the
 * calendar's week) opts out with data-scroll-memory="off".
 *
 * The row the reader opened from a place (a folder, an artifact, a task) is
 * kept too, and lights up briefly when they come back (01-map.md, "Moving
 * around without getting lost").
 */

/** `marks` says which row was at the top, so a page that comes back wider or narrower shows the same rows. */
type Place = { panes: Record<string, number>; marks?: Record<string, { row: string; offset: number }>; focus?: string; opened?: string; at: number };

const STORE = "spectra:scroll-memory:v1";
const MAX_PLACES = 80;
/** How long a returning place may take to draw before its scroll is put back as far as it goes. */
const RESTORE_FOR_MS = 2_500;
/** A scroll has come to rest after this long without another. */
const REST_MS = 140;
const LOCATION_EVENT = "spectra:location";
type LocationDetail = { pushed: boolean };
const SHOWN_EVENT = "spectra:page-shown";
/** How long the opened row stays lit on the way back. */
const RETURNED_MS = 1_600;

/** Lights the row a reader opened, now that they are back at its place. */
export function lightReturnedRow(row: HTMLElement) {
  row.dataset.returned = "";
  window.setTimeout(() => {
    delete row.dataset.returned;
  }, RETURNED_MS);
}

/** A page drawn again at the same address (a tab over it closed) goes back to where it was. */
export function pageShownAgain() {
  window.dispatchEvent(new Event(SHOWN_EVENT));
}

let places: Map<string, Place> | null = null;

function memory() {
  if (places) return places;
  places = new Map();
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(STORE) ?? "[]") as [string, Place][];
    for (const [key, place] of saved) places.set(key, place);
  } catch {
    // Nothing kept: places start at their top.
  }
  return places;
}

let saveTimer: number | undefined;
function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      const entries = [...memory()].sort((a, b) => b[1].at - a[1].at).slice(0, MAX_PLACES);
      window.sessionStorage.setItem(STORE, JSON.stringify(entries));
    } catch {
      // Storage full or blocked: memory lasts for this page load.
    }
  }, 400);
}

/** The place as the address names it. */
function placeKey() {
  return `${window.location.pathname}${window.location.search}`;
}

/** The same place without the work open over or beside it: the Library keeps one scroll whatever is open. */
function pageKey(key: string) {
  const [pathname = "", search = ""] = key.split("?");
  const query = new URLSearchParams(search);
  query.delete("artifactId");
  const rest = query.toString();
  return `${pathname.startsWith("/library/") ? "/library" : pathname}${rest ? `?${rest}` : ""}`;
}

/** Which of the two a pane belongs to: the open work's, or the page's. */
function keyFor(element: Element, place: string) {
  return element.closest(".spectra-artifact-studio") ? place : pageKey(place);
}

function surface() {
  return document.querySelector<HTMLElement>("[data-spectra-app-surface]");
}

function optedOut(element: Element) {
  return Boolean(element.closest("[data-scroll-memory='off']"));
}

/**
 * A name for an element that stays the same when its page draws again: its
 * own key or id where it has one, else its path of class names and positions
 * from the app's surface.
 */
function describe(element: Element, root: Element): string | null {
  const own =
    element.getAttribute("data-scroll-key") ??
    (element.id ? `#${element.id}` : null) ??
    (objectIdOf(element) ? `row:${objectIdOf(element)}` : null);
  if (own) return own;
  const steps: string[] = [];
  let node: Element | null = element;
  while (node && node !== root) {
    const parent: Element | null = node.parentElement;
    if (!parent) return null;
    const index = Array.prototype.indexOf.call(parent.children, node);
    const name = node.getAttribute("aria-label") ?? String(node.className || node.tagName).split(" ")[0];
    steps.unshift(`${name}@${index}`);
    node = parent;
  }
  return node === root ? steps.join(">") : null;
}

function find(description: string, root: Element): HTMLElement | null {
  if (description.startsWith("#")) return document.getElementById(description.slice(1));
  if (description.startsWith("row:"))
    return root.querySelector<HTMLElement>(objectSelector(description.slice(4)));
  if (!description.includes("@"))
    return root.querySelector<HTMLElement>(`[data-scroll-key="${CSS.escape(description)}"]`);
  let node: Element | null = root;
  for (const step of description.split(">")) {
    const index = Number(step.slice(step.lastIndexOf("@") + 1));
    node = node?.children[index] ?? null;
    if (!node) return null;
  }
  return node as HTMLElement | null;
}

/** The row at the top of a pane, and how far below its edge it starts. */
function markIn(pane: HTMLElement) {
  const box = pane.getBoundingClientRect();
  for (const down of [24, 90, 160, 240]) {
    if (down > box.height) return null;
    const row = document.elementFromPoint(box.left + box.width / 3, box.top + down)?.closest<HTMLElement>("[data-spectra-object]");
    if (row && pane.contains(row)) return { row: objectIdOf(row) ?? "", offset: Math.round(row.getBoundingClientRect().top - box.top) };
  }
  return null;
}

/** Tells this memory when the address changes, however it was changed. */
function watchHistory() {
  const marked = window.history as History & { __spectraScrollMemory?: boolean };
  if (marked.__spectraScrollMemory) return;
  marked.__spectraScrollMemory = true;
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    window.history[method] = (...args: Parameters<History["pushState"]>) => {
      original(...args);
      window.dispatchEvent(new CustomEvent<LocationDetail>(LOCATION_EVENT, { detail: { pushed: method === "pushState" } }));
    };
  }
}

export function ScrollMemory() {
  useEffect(() => {
    watchHistory();
    let current = placeKey();
    let restoring: { stop: () => void } | null = null;

    /* The row at a pane's top is looked for once the scroll rests: asking the browser what is under a point on every
       frame held a long page still. Leaving before that asks at once, while the page is still there. */
    const unmarked = new Map<HTMLElement, { key: string; description: string }>();
    let rest = 0;
    const markRested = () => {
      window.clearTimeout(rest);
      for (const [pane, { key, description }] of unmarked) {
        const place = memory().get(key);
        const mark = place && pane.isConnected && pane.scrollTop ? markIn(pane) : null;
        if (mark) place!.marks = { ...place!.marks, [description]: mark };
      }
      if (unmarked.size) persist();
      unmarked.clear();
    };

    const remember = (event: Event) => {
      const root = surface();
      const target = event.target;
      if (!root || !(target instanceof HTMLElement) || !root.contains(target) || optedOut(target)) return;
      if (restoring) return;
      const description = describe(target, root);
      if (!description) return;
      const key = keyFor(target, current);
      const place = memory().get(key) ?? { panes: {}, at: Date.now() };
      place.panes[description] = target.scrollTop;
      if (place.marks?.[description]) {
        place.marks = { ...place.marks };
        delete place.marks[description];
      }
      // An open work has no rows of the Library in it.
      if (!target.closest(".spectra-artifact-studio")) {
        unmarked.set(target, { key, description });
        window.clearTimeout(rest);
        rest = window.setTimeout(markRested, REST_MS);
      }
      place.at = Date.now();
      memory().set(key, place);
      persist();
    };

    const rememberFocus = (event: FocusEvent) => {
      const root = surface();
      const target = event.target;
      if (!root || !(target instanceof HTMLElement) || !root.contains(target) || optedOut(target)) return;
      const key = keyFor(target, current);
      const place = memory().get(key) ?? { panes: {}, at: Date.now() };
      // Only focus reached by keyboard comes back; a click's focus would return as a stray ring.
      const keyed = (() => {
        try {
          return target.matches(":focus-visible") || target.matches("input, textarea, [contenteditable='true']");
        } catch {
          return true;
        }
      })();
      const description = keyed ? describe(target, root) : undefined;
      if (!description) {
        if (place.focus) {
          delete place.focus;
          memory().set(key, place);
          persist();
        }
        return;
      }
      place.focus = description;
      place.at = Date.now();
      memory().set(key, place);
      persist();
    };

    const rememberOpened = (event: MouseEvent) => {
      const root = surface();
      const target = event.target;
      if (!root || !(target instanceof Element) || !root.contains(target)) return;
      const row = target.closest<HTMLElement>("[data-spectra-object]");
      const id = row && objectIdOf(row);
      if (!id || optedOut(row)) return;
      const key = keyFor(row, current);
      const place = memory().get(key) ?? { panes: {}, at: Date.now() };
      place.opened = id;
      place.at = Date.now();
      memory().set(key, place);
      persist();
    };

    const restore = (key: string, returning = true) => {
      restoring?.stop();
      restoring = null;
      const page = memory().get(pageKey(key));
      const work = pageKey(key) === key ? undefined : memory().get(key);
      if (!page && !work) return;
      const place: Place = { panes: { ...page?.panes, ...work?.panes }, marks: { ...page?.marks, ...work?.marks }, focus: (work ?? page)?.focus, opened: (work ?? page)?.opened, at: 0 };
      let openedPending = returning ? place.opened : undefined;
      const started = performance.now();
      const pending = new Map(Object.entries(place.panes).filter(([, top]) => top > 0));
      let focusPending = place.focus;
      let frame = 0;
      const stop = () => {
        window.cancelAnimationFrame(frame);
        window.removeEventListener("wheel", stop, true);
        window.removeEventListener("touchstart", stop, true);
        window.removeEventListener("keydown", stop, true);
        window.removeEventListener("pointerdown", stop, true);
        if (restoring?.stop === stop) restoring = null;
      };
      // The reader moving on their own ends the putting back.
      window.addEventListener("wheel", stop, true);
      window.addEventListener("touchstart", stop, true);
      window.addEventListener("keydown", stop, true);
      window.addEventListener("pointerdown", stop, true);
      const step = () => {
        const root = surface();
        const late = performance.now() - started > RESTORE_FOR_MS;
        if (root) {
          for (const [description, top] of pending) {
            const pane = find(description, root);
            if (!pane || optedOut(pane)) continue;
            const reach = pane.scrollHeight - pane.clientHeight;
            // Wait for the content to draw far enough, unless it never will.
            if (reach + 1 < top && !late) continue;
            pane.scrollTop = Math.min(top, reach);
            const mark = place.marks?.[description];
            const row = mark && pane.querySelector<HTMLElement>(objectSelector(mark.row));
            if (row) pane.scrollTop += row.getBoundingClientRect().top - pane.getBoundingClientRect().top - mark.offset;
            pending.delete(description);
          }
          if (focusPending && !pending.size) {
            const active = document.activeElement;
            const free = !active || active === document.body || !root.contains(active);
            const element = find(focusPending, root);
            if (element && free && !optedOut(element)) {
              element.focus({ preventScroll: true });
              focusPending = undefined;
            } else if (late || !free) focusPending = undefined;
          }
        }
        if (root && openedPending && !pending.size) {
          const row = root.querySelector<HTMLElement>(objectSelector(openedPending));
          if (row) {
            lightReturnedRow(row);
            openedPending = undefined;
          } else if (late) openedPending = undefined;
        }
        if ((pending.size || focusPending || openedPending) && !late) frame = window.requestAnimationFrame(step);
        else stop();
      };
      restoring = { stop };
      frame = window.requestAnimationFrame(step);
    };

    /* A link or the rail opens a place fresh; only history traversal puts a place back. */
    const moved = (event: Event) => {
      const next = placeKey();
      if (next === current) return;
      markRested();
      current = next;
      restoring?.stop();
      if ((event as CustomEvent<LocationDetail>).detail?.pushed) {
        const old = memory().get(pageKey(next));
        if (old) {
          old.panes = {};
          old.marks = {};
          delete old.focus;
        }
      }
    };
    const traversed = () => {
      markRested();
      current = placeKey();
      restore(current);
    };

    const shown = () => restore(current);
    window.addEventListener(SHOWN_EVENT, shown);
    window.addEventListener("pagehide", markRested);
    document.addEventListener("click", rememberOpened, true);
    window.addEventListener("scroll", remember, { capture: true, passive: true });
    document.addEventListener("focusin", rememberFocus);
    window.addEventListener("popstate", traversed);
    window.addEventListener(LOCATION_EVENT, moved);
    // A reload lands back where it was too, without lighting anything.
    restore(current, false);
    return () => {
      restoring?.stop();
      window.clearTimeout(rest);
      window.removeEventListener("pagehide", markRested);
      window.removeEventListener("scroll", remember, true);
      document.removeEventListener("focusin", rememberFocus);
      document.removeEventListener("click", rememberOpened, true);
      window.removeEventListener(SHOWN_EVENT, shown);
      window.removeEventListener("popstate", traversed);
      window.removeEventListener(LOCATION_EVENT, moved);
    };
  }, []);
  return null;
}
