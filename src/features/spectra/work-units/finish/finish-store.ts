"use client";

import { create } from "zustand";
import { presentNode } from "../../artifacts/presentation";
import { spectraBus } from "../../events";
import type { WorkUnitRead } from "../work-unit-model";
import type { Flight } from "./ceremony";

/*
 * Works that were finished and whose finish has not been seen yet. The person
 * may have finished one just now, or Spectra did while they were elsewhere:
 * either way it is played once, when its card is in front of them.
 */

type State = {
  /** Finished, and not seen yet. Its card stands open until it is. */
  pending: Readonly<Record<string, true>>;
  /** Seen on this visit: it keeps its place in the list until the next one. */
  kept: Readonly<Record<string, true>>;
  /** What left the work's page for its card. */
  flights: Readonly<Record<string, readonly Flight[]>>;
  /** The Library's first page is asked for, to see one there; the work's tab is not needed any more. */
  home: string | null;
};
export const useFinishes = create<State>()(() => ({ pending: {}, kept: {}, flights: {}, home: null }));

const without = <T,>(all: Readonly<Record<string, T>>, id: string) => {
  const { [id]: _gone, ...rest } = all;
  return rest;
};

export const finishWaits = (id: string, flights?: readonly Flight[]) =>
  useFinishes.setState((state) => ({ pending: { ...state.pending, [id]: true }, ...(flights?.length ? { flights: { ...state.flights, [id]: flights } } : {}) }));
/** It was not finished after all, or not any more. */
export function finishOff(id: string) {
  forget(id);
  useFinishes.setState((state) => ({ pending: without(state.pending, id), kept: without(state.kept, id), flights: without(state.flights, id), home: state.home === id ? null : state.home }));
}
export function finishSeen(id: string) {
  // Taken back while it closed.
  if (!useFinishes.getState().pending[id]) return;
  remember([id]);
  useFinishes.setState((state) => ({ pending: without(state.pending, id), kept: { ...state.kept, [id]: true }, flights: without(state.flights, id) }));
}
export const seeAtHome = (id: string) => useFinishes.setState({ home: id });
export const homeShown = () => useFinishes.setState({ home: null });

/* ---- Which ones have been seen ------------------------------------------- */

const SEEN = "spectra:finished-seen";
const MOST = 400;
function seenBefore(): string[] | null {
  try {
    const kept = JSON.parse(localStorage.getItem(SEEN) ?? "null") as unknown;
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : null;
  } catch {
    return null;
  }
}
function keepSeen(ids: readonly string[]) {
  try {
    localStorage.setItem(SEEN, JSON.stringify(ids.slice(-MOST)));
  } catch {
    // Nothing to keep it in: it may play once more.
  }
}
const remember = (ids: readonly string[]) => keepSeen([...new Set([...(seenBefore() ?? []), ...ids])]);
function forget(id: string) {
  const seen = seenBefore();
  if (seen?.includes(id)) keepSeen(seen.filter((each) => each !== id));
}

/** Notices what was finished since the last look, by anyone. The first look on a computer only takes note. */
export function noticeFinished(units: readonly Pick<WorkUnitRead, "workUnitId" | "status">[]) {
  const done = units.filter((unit) => unit.status === "completed").map((unit) => String(unit.workUnitId));
  const seen = seenBefore();
  if (!seen) return keepSeen(done);
  const { pending } = useFinishes.getState();
  const fresh = done.filter((id) => !seen.includes(id) && !pending[id]);
  if (fresh.length) useFinishes.setState({ pending: { ...pending, ...Object.fromEntries(fresh.map((id) => [id, true as const])) } });
  // Started again, it can be finished again.
  for (const unit of units) if (unit.status === "active" && seen.includes(String(unit.workUnitId))) forget(String(unit.workUnitId));
}

/* ---- What leaves the work's page ----------------------------------------- */

const MOST_PAPERS = 9;
/** Past this an open editor is too much to copy, so a slip with its name goes instead. */
const MOST_PARTS = 5000;

const onScreen = (box: DOMRect) => box.width > 40 && box.height > 30 && box.bottom > 0 && box.right > 0 && box.top < window.innerHeight && box.left < window.innerWidth;

function copyOf(element: HTMLElement): HTMLElement | null {
  const from = element.querySelectorAll<HTMLElement>("*");
  if (from.length > MOST_PARTS) return null;
  const node = element.cloneNode(true) as HTMLElement;
  const to = node.querySelectorAll<HTMLElement>("*");
  const moves: (() => void)[] = [];
  from.forEach((part, index) => {
    const copy = to[index];
    if (!copy) return;
    if (part instanceof HTMLCanvasElement && part.width) (copy as HTMLCanvasElement).getContext("2d")?.drawImage(part, 0, 0);
    if (part.scrollTop) moves.push(() => (copy.scrollTop = part.scrollTop));
    copy.removeAttribute("id");
    copy.removeAttribute("contenteditable");
  });
  for (const part of node.querySelectorAll("iframe, video, audio, script")) part.remove();
  for (const name of ["id", "data-tile-id", "data-work-source"]) node.removeAttribute(name);
  node.inert = true;
  // Where each part was scrolled to holds only once it is on the page.
  requestAnimationFrame(() => moves.forEach((move) => move()));
  return node;
}

function slipOf(link: WorkUnitRead["links"][number]) {
  const node = document.createElement("div");
  node.className = "work-flight-slip";
  node.style.setProperty("--work-hue", presentNode(link.type, link.title, link.nativeFormat).color);
  node.textContent = link.title;
  return node;
}

/**
 * Copies of what is open of a work, or laid out on its page, and a slip for
 * each other thing in it when the page is the work's own. What was open beside
 * the page closes: it has gone into the sleeve.
 */
export function papersOnPage(unit: Pick<WorkUnitRead, "links">, ownPage: boolean): Flight[] {
  const shown = new Map<string, HTMLElement>();
  for (const { artifactId } of unit.links) {
    const studio = document.querySelector<HTMLElement>(`[data-artifact-id="${CSS.escape(String(artifactId))}"]`);
    if (studio && !studio.closest(".work-frame") && onScreen(studio.getBoundingClientRect())) shown.set(String(artifactId), studio);
  }
  const beside = [...shown.keys()];
  const frame = ownPage ? document.querySelector<HTMLElement>(".work-frame[data-bar]") : null;
  if (!frame) return fly(unit, shown, [], null, beside);
  for (const tile of frame.querySelectorAll<HTMLElement>(".work-frame-tiles:not([data-under]) [data-tile-id]")) shown.set(tile.dataset.tileId!, tile);
  for (const card of frame.querySelectorAll<HTMLElement>(".work-frame-page [data-work-source]")) shown.set(card.dataset.workSource!, card);
  return fly(unit, shown, [...frame.querySelectorAll<HTMLElement>(".work-tab-slot")], frame, beside);
}

function fly(unit: Pick<WorkUnitRead, "links">, shown: ReadonlyMap<string, HTMLElement>, tabs: readonly HTMLElement[], frame: HTMLElement | null, beside: readonly string[]) {
  const flights: Flight[] = [];
  unit.links.forEach((link, index) => {
    if (flights.length >= MOST_PAPERS) return;
    const element = shown.get(String(link.artifactId));
    const box = element?.getBoundingClientRect();
    const node = element && box && onScreen(box) ? copyOf(element) : null;
    if (node && box) return void flights.push({ node, left: box.left, top: box.top, width: box.width, height: box.height });
    if (!frame) return;
    const tab = tabs[index]?.getBoundingClientRect() ?? frame.getBoundingClientRect();
    flights.push({ node: slipOf(link), left: tab.left, top: tab.bottom - 24, width: 168, height: 210 });
  });
  for (const workId of beside) spectraBus.command("work.requestClose", { workId });
  return flights;
}
