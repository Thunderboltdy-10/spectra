"use client";

import { layerRoot } from "@/components/ui/layer-root";
import { sectionSelector, spectraTargetSelector } from "@/components/ui/spectra-targets";
import { APP_PAGES } from "../app-map";
import { visibleBox } from "../collaboration/ai-touch";
import { getSpectraMotionSnapshot } from "../motion/motion-level";

/*
 * A light around the part of the screen that matters right now, which then
 * fades away (docs/design/MOTION.md, "The highlight"). One way to point at
 * something, for everyone who points: Spectra AI opening a page to show it
 * (`open_in_spectra`'s highlight), Setup's thread, and a setting opened by
 * name. A place is named the way the App Map and the page name it: a command
 * or section id, an item's id, or the words on it ("Theme").
 *
 * It is laid over the page and follows what it points at while it shows, so
 * nothing on the page moves, and it is gone by itself.
 */

/** How long the light stays, fade included (spectra-highlight.css). */
export const HIGHLIGHT_MS = 3_000;
/** How long a place may take to appear: a page still opening, a list still loading. */
const WAIT_MS = 6_000;
const LOOK_EVERY_MS = 120;
/** Room between the thing and the light round it. */
const ROOM = 6;

const said = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** Drawn at all: folded away or hidden things have no box. */
function drawn(element: HTMLElement) {
  const box = element.getBoundingClientRect();
  return box.width > 1 && box.height > 1 && getComputedStyle(element).visibility !== "hidden";
}

/** The first that can be seen now, or the first drawn that can be scrolled to. */
function best(elements: Iterable<HTMLElement>): HTMLElement | null {
  let further: HTMLElement | null = null;
  for (const element of elements) {
    if (element.closest(".spectra-highlight, [data-highlight-never]") || !drawn(element)) continue;
    if (visibleBox(element)) return element;
    further ??= element;
  }
  return further;
}

/** The element a place names on the page now: an id first, then the words on it. */
export function highlightPlace(place: string): HTMLElement | null {
  const key = place.trim();
  if (!key || typeof document === "undefined") return null;
  const byId = best(document.querySelectorAll<HTMLElement>(spectraTargetSelector(key)));
  if (byId) return byId;

  const words = said(key);
  const rows = [...document.querySelectorAll<HTMLElement>("[data-setting-row]")];
  const row = best(rows.filter((entry) => said(entry.querySelector(".text-ui")?.textContent) === words));
  if (row) return row;

  const section = APP_PAGES.flatMap((page) => page.sections ?? []).find((entry) => said(entry.title) === words);
  const named = section ? best(document.querySelectorAll<HTMLElement>(sectionSelector(section.id))) : null;
  if (named) return named;

  const page = document.getElementById("main-content") ?? document.body;
  const labelled = [...page.querySelectorAll<HTMLElement>("button, a[href], [role='tab'], input, h1, h2, h3, h4")].filter(
    (entry) => said(entry.getAttribute("aria-label")) === words || said(entry.textContent) === words,
  );
  const match = best(labelled);
  // A heading stands for what it is over.
  return match && /^H[1-4]$/.test(match.tagName) ? match.closest<HTMLElement>("section, article, [data-setting-group]") ?? match : match;
}

/** On the page itself, not in a panel or a dialog over it: what covers the page covers its light too. */
function underPanels(element: HTMLElement) {
  if (!element.closest("[data-shell-sheet]")) return false;
  const panel = Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue("--z-panel"), 10) || 80;
  for (let at: HTMLElement | null = element; at; at = at.parentElement) if (Number.parseInt(getComputedStyle(at).zIndex, 10) >= panel) return false;
  return true;
}

let showing: (() => void) | null = null;

/** Draws the light round an element that is on the page. Returns how to put it out early. */
function light(element: HTMLElement): () => void {
  showing?.();
  const mark = document.createElement("div");
  mark.className = "spectra-highlight";
  mark.setAttribute("aria-hidden", "true");
  if (underPanels(element)) mark.dataset.under = "";
  const radius = Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 8;
  mark.style.borderRadius = `${Math.min(radius + ROOM, 28)}px`;
  let frame = 0;
  // It keeps to its element while the page scrolls or settles under it.
  const follow = () => {
    const box = element.isConnected ? visibleBox(element) : null;
    mark.style.visibility = box ? "visible" : "hidden";
    if (box) {
      const left = Math.max(2, box.left - ROOM);
      const top = Math.max(2, box.top - ROOM);
      mark.style.transform = `translate(${left}px, ${top}px)`;
      mark.style.width = `${Math.min(window.innerWidth - 2, box.right + ROOM) - left}px`;
      mark.style.height = `${Math.min(window.innerHeight - 2, box.bottom + ROOM) - top}px`;
    }
    frame = window.requestAnimationFrame(follow);
  };
  mark.append(document.createElement("i"));
  layerRoot().append(mark);
  follow();
  const gone = () => {
    window.cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    mark.remove();
    if (showing === gone) showing = null;
  };
  const timer = window.setTimeout(gone, HIGHLIGHT_MS);
  showing = gone;
  return gone;
}

let asked = 0;

/**
 * Points at a place on this page: waits for it if the page is still opening,
 * brings it into view, then lights it. The newest request wins. Resolves to
 * whether it was found.
 */
export async function highlight(place: string, { waitMs = WAIT_MS }: { waitMs?: number } = {}): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const mine = ++asked;
  const until = Date.now() + waitMs;
  let element = highlightPlace(place);
  while (!element && Date.now() < until) {
    await new Promise((resolve) => window.setTimeout(resolve, LOOK_EVERY_MS));
    if (mine !== asked) return false;
    element = highlightPlace(place);
  }
  if (!element) return false;
  const box = visibleBox(element);
  const whole = element.getBoundingClientRect();
  const seen = box && box.bottom - box.top >= Math.min(whole.height, window.innerHeight * 0.5) - 1;
  if (!seen) {
    const motion = getSpectraMotionSnapshot();
    element.scrollIntoView({ block: "center", inline: "nearest", behavior: motion.reduced || motion.disabled ? "auto" : "smooth" });
  }
  light(element);
  return true;
}

/** Puts out the light, and forgets a place still being waited for. */
export function clearHighlight() {
  asked += 1;
  showing?.();
}
