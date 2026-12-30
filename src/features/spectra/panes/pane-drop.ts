"use client";

import type { DragEvent } from "react";
import { spectraBus } from "../events";
import { threadHref } from "../chat/home-routes";
import { frontBeside, nextBeside, seedForAddress as seedForMain, tabsBeside, type PaneName, type PaneTab, type TabSeed } from "./pane-model";
import { requestFullView } from "../components/full-view-origin";
import { carryWorkBeside } from "../components/page-sides";
import { fullInWork } from "../work-units/open-work";
import { usePanes, type DropSpot, type PaneDrag } from "./pane-store";

/*
 * Where a dragged tab, thread card or artifact lands (01, "Drag anything
 * anywhere"). Main goes to its address; Side asks whoever holds the Side on
 * this page to open it, and if no page answers, Main shows it instead.
 */

export const TAB_MIME = "application/x-spectra-tab";

/** Makes something drawn outside the two rows (the Library's own tabs) draggable as a tab. */
export const tabDrag = (seed: TabSeed) => ({
  draggable: true,
  onDragStart: (event: DragEvent) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(TAB_MIME, JSON.stringify({ id: seed.ref }));
    usePanes.getState().setDrag({ seed });
  },
  onDragEnd: () => usePanes.getState().setDrag(null),
});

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
    // Whoever draws the Side gives it its tab, on the page it is open on.
    return Boolean(spectraBus.command("work.open", { workId: seed.ref, surface: "panel" }));
  }
  // A page that sits beside (an account, a computer) is drawn by the Side itself.
  if (seed.ref.startsWith("side:") && sideHostReady) {
    usePanes.getState().open("side", seed, index);
    return true;
  }
  return false;
}

/** Opens a seed as a Main tab and shows it. */
export function openInMain({ page: _beside, ...seed }: TabSeed, index?: number) {
  // A page that sat beside becomes its own page in Main.
  const main = seed.ref.startsWith("side:") ? seedForMain(seed.href) : seed;
  usePanes.getState().open("main", main, index);
  navigate(main.href);
}

/** Brings a tab beside the page forward. */
export function showBeside(tab: PaneTab) {
  const panes = usePanes.getState();
  panes.tuckSide(false);
  panes.activate("side", tab.id);
  if (tab.kind === "artifact") void spectraBus.command("work.open", { workId: tab.ref, surface: "panel" });
}

/** The tab an artifact has beside this page, whether it is in front or not. */
export function tabBesideOf(workId: string): PaneTab | undefined {
  const { side, page } = usePanes.getState();
  return tabsBeside(side, page).find((entry) => entry.kind === "artifact" && entry.ref === workId);
}

/** An artifact already beside the page, behind another tab, comes back to the front. */
export function bringForward(workId: string) {
  const tab = tabBesideOf(workId);
  if (!tab) return;
  const panes = usePanes.getState();
  panes.tuckSide(false);
  panes.activate("side", tab.id);
}

/** Takes a tab out of the Side and shows the one next to it, which it returns. */
export function leaveSide(id: string): PaneTab | null {
  const panes = usePanes.getState();
  const here = tabsBeside(panes.side, panes.page);
  const wasFront = panes.sideActive === id;
  const next = wasFront ? nextBeside(here, id) : null;
  panes.close("side", id);
  if (!wasFront) return null;
  if (next) showBeside(next);
  else usePanes.getState().restSide();
  return next;
}

/** The same for an artifact, by its id. */
export function leaveBeside(workId: string): PaneTab | null {
  const tab = tabBesideOf(workId);
  return tab ? leaveSide(tab.id) : null;
}

/** It has the main row's place now, so its tab beside goes. */
export function forgetBeside(workId: string) {
  const { side, page, close } = usePanes.getState();
  const tab = side.find((entry) => entry.kind === "artifact" && entry.ref === workId && (entry.page ?? "") === (page ?? ""));
  if (tab) close("side", tab.id);
}

/** Opens what a tab beside holds on its own, in the main row. */
export function expandBeside(tab: PaneTab) {
  if (tab.kind === "artifact") {
    // One that came from a work goes into that work.
    if (!fullInWork(tab.ref)) void spectraBus.command("work.open", { workId: tab.ref, surface: "full" });
    usePanes.getState().close("side", tab.id);
    return;
  }
  if (tab.kind === "thread") {
    carryWorkBeside();
    leaveSide(tab.id);
    navigate(threadHref(tab.ref));
    return;
  }
  land({ seed: tab, from: { pane: "side", id: tab.id } }, { pane: "main", index: usePanes.getState().main.length });
}

/** Closes a tab, bringing its neighbour forward (Main shows the neighbour's address). */
export function closePaneTab(pane: PaneName, id: string) {
  const state = usePanes.getState();
  if (pane === "side") {
    const front = frontBeside(state, state.page);
    // The artifact on screen saves itself first; its page takes the tab out after.
    const onScreen = front?.id === id && front.kind === "artifact" && document.querySelector(`[data-pane="side"] .spectra-artifact-studio[data-artifact-id="${CSS.escape(front.ref)}"]`);
    if (onScreen) return void spectraBus.command("work.requestClose", { workId: front.ref });
    leaveSide(id);
    return;
  }
  const wasActive = state.mainActive === id;
  if (state.main.length <= 1) {
    // Main always has a tab: the last one closing leaves Home.
    state.close("main", id);
    navigate("/home");
    return;
  }
  const front = state.close("main", id);
  if (wasActive && front) navigate(front.href);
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
  } else {
    // The page in front may hold the main tabs itself (the Library); otherwise it opens there.
    const taken = seed.kind === "artifact" && from && (fullInWork(seed.ref) || spectraBus.command("work.open", { workId: seed.ref, surface: "full" }));
    if (!taken) {
      if (seed.kind === "artifact") requestFullView(seed.ref);
      openInMain(seed, spot.index);
    }
  }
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
