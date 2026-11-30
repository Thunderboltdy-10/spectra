"use client";

import { spectraBus } from "../events";
import { threadHref } from "../chat/home-routes";
import { seedForAddress as seedForMain, type PaneName, type PaneTab, type TabSeed } from "./pane-model";
import { usePanes, type DropSpot, type PaneDrag } from "./pane-store";

/*
 * Where a dragged tab, thread card or artifact lands (01, "Drag anything
 * anywhere"). Main goes to its address; Side asks whoever holds the Side on
 * this page to open it, and if no page answers, Main shows it instead.
 */

export const TAB_MIME = "application/x-spectra-tab";

type Navigate = (href: string) => void;
let navigate: Navigate = (href) => window.location.assign(href);
/** The Main row lends its router, so landing in Main never reloads the app. */
export function setPaneNavigator(next: Navigate) {
  navigate = next;
}
export function goTo(href: string) {
  navigate(href);
}

/** The gap under `x` in a row: how many of its tabs sit left of the pointer's middle. */
export function dropIndexAt(row: Element, x: number) {
  let index = 0;
  for (const tab of row.querySelectorAll<HTMLElement>("[data-pane-tab]:not([data-dragging])")) {
    const r = tab.getBoundingClientRect();
    if (r.width && x > r.left + r.width / 2) index += 1;
  }
  return index;
}

/** The pane and gap under a point, for drags that don't use the browser's own (the island's cards). */
export function spotAt(x: number, y: number): DropSpot | null {
  const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-pane-drop]");
  if (!zone) return null;
  const pane = zone.dataset.paneDrop as PaneName;
  const row = zone.querySelector("[data-pane-row]") ?? (zone.hasAttribute("data-pane-row") ? zone : null);
  return { pane, index: row ? dropIndexAt(row, x) : usePanes.getState()[pane].length };
}

export const threadSeed = (threadId: string, title: string): TabSeed => ({
  kind: "thread",
  ref: threadId,
  href: threadHref(threadId),
  title: title || "Thread",
  glyph: "conversations",
});

export const artifactSeed = (workId: string, title: string, glyph: PaneTab["glyph"] = "document"): TabSeed => ({
  kind: "artifact",
  ref: workId,
  href: `/library/${encodeURIComponent(workId)}`,
  title: title || "Artifact",
  glyph,
});

/** Opens a seed in Side through the page's own Side. False when this page has none to take it. */
export function openBeside(seed: TabSeed, index?: number): boolean {
  if (seed.kind === "thread") {
    const taken = spectraBus.command("run.openConversation", { runId: seed.ref, threadId: seed.ref });
    if (taken) usePanes.getState().open("side", seed, index);
    return Boolean(taken);
  }
  if (seed.kind === "artifact") {
    const taken = spectraBus.command("work.open", { workId: seed.ref, surface: "panel" });
    if (taken) usePanes.getState().open("side", seed, index);
    return Boolean(taken);
  }
  // A page that sits beside (an account, a computer) is drawn by the Side itself.
  if (seed.ref.startsWith("side:") && sideHostReady) {
    usePanes.getState().open("side", seed, index);
    return true;
  }
  return false;
}

/** Opens a seed as a Main tab and shows it. */
export function openInMain(seed: TabSeed, index?: number) {
  // A page that sat beside becomes its own page in Main.
  const main = seed.ref.startsWith("side:") ? seedForMain(seed.href) : seed;
  usePanes.getState().open("main", main, index);
  navigate(main.href);
}

/** Closes a tab, bringing its neighbour forward (Main shows the neighbour's address). */
export function closePaneTab(pane: PaneName, id: string) {
  const state = usePanes.getState();
  const wasActive = (pane === "main" ? state.mainActive : state.sideActive) === id;
  if (pane === "main" && state.main.length <= 1) {
    // Main always has a tab: the last one closing leaves Home.
    state.close("main", id);
    navigate("/home");
    return;
  }
  const front = state.close(pane, id);
  if (pane === "main" && wasActive && front) navigate(front.href);
}

/** Lands a drag on a spot. A tab that moved panes leaves the one it came from. */
export function land(drag: PaneDrag, spot: DropSpot) {
  const { seed, from } = drag;
  const state = usePanes.getState();
  if (from && from.pane === spot.pane) {
    state.move(from.id, spot.pane, spot.index);
    if (spot.pane === "main") {
      state.activate("main", from.id);
      navigate(seed.href);
    } else state.activate("side", from.id);
    return;
  }
  if (spot.pane === "side") {
    if (!openBeside(seed, spot.index)) {
      openInMain(seed);
      return;
    }
  } else openInMain(seed, spot.index);
  if (from) {
    if (from.pane === "main") {
      // Moving the tab in front to Side: Main shows its neighbour.
      const wasActive = state.mainActive === from.id;
      const front = usePanes.getState().close("main", from.id);
      if (wasActive) navigate(front?.href ?? "/home");
    } else usePanes.getState().close("side", from.id);
  }
}

/** Whether this page's Side can draw pages (set by the Side host while mounted). */
let sideHostReady = false;
export function setSideHostReady(ready: boolean) {
  sideHostReady = ready;
}
