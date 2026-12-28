"use client";

import { create } from "zustand";
import {
  EMPTY_PANES,
  closeTab,
  follow,
  frontKept,
  moveTab,
  openTab,
  readPanes,
  rememberFront,
  retitle,
  seedForAddress,
  type PaneName,
  type PaneTab,
  type Panes,
  type TabKind,
  type TabSeed,
} from "./pane-model";
import type { IconName } from "@/components/icons";

/*
 * The two rows' tabs, kept on this device (account-scoped storage, cleared on
 * sign-out with the rest of `spectra.panes.`). One place for both rows, the
 * Side host and every drag, so a tab moved anywhere is moved everywhere.
 */

const KEY = "spectra.panes.v1";
/** The Side put away (its tabs kept): one flag of its own, beside the tabs. */
const TUCKED_KEY = "spectra.panes.tucked";

/** Where a drag would land: a pane and the gap in its row. */
export type DropSpot = { pane: PaneName; index: number };
/** What is being dragged, and the tab it is if it is one already. */
export type PaneDrag = { seed: TabSeed; from?: { pane: PaneName; id: string } };

type PaneStore = Panes & {
  hydrated: boolean;
  /** The Side is put away: its tabs stay, the panel does not show until it is brought back. */
  sideTucked: boolean;
  /** Whose tabs the Side shows, on a page that keeps its own (`tabsBeside`). */
  page: string | undefined;
  /** The pane the person last worked in: where Ctrl+W and Ctrl+Tab act. */
  focus: PaneName;
  drag: PaneDrag | null;
  over: DropSpot | null;
  hydrate: () => void;
  follow: (href: string) => void;
  open: (pane: PaneName, seed: TabSeed, index?: number) => PaneTab;
  close: (pane: PaneName, id: string) => PaneTab | null;
  move: (id: string, to: PaneName, index?: number) => void;
  activate: (pane: PaneName, id: string) => void;
  /** Nothing beside is in front; the tabs stay. */
  restSide: () => void;
  setPage: (page: string | undefined) => void;
  retitle: (kind: TabKind, ref: string, title: string, glyph?: IconName) => void;
  setFocus: (pane: PaneName) => void;
  tuckSide: (tucked: boolean) => void;
  setDrag: (drag: PaneDrag | null) => void;
  setOver: (over: DropSpot | null) => void;
};

const panesOf = (state: Panes): Panes => ({ main: state.main, mainActive: state.mainActive, side: state.side, sideActive: state.sideActive, fronts: state.fronts });

let writeTimer: number | undefined;
function keep(panes: Panes) {
  if (typeof window === "undefined") return;
  window.clearTimeout(writeTimer);
  writeTimer = window.setTimeout(() => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(panes));
    } catch {
      // A full or blocked store only means the tabs aren't kept.
    }
  }, 120);
}

/** The first address after a reload adds a tab rather than replacing the one that was in front. */
let firstFollow = true;

export const usePanes = create<PaneStore>()((set, get) => {
  const apply = (next: Panes) => {
    set(next);
    if (get().hydrated) keep(next);
  };
  /** The same, where what is in front beside the page changed: that page keeps it. */
  const applyFront = (next: Panes) => apply(next.sideActive === get().sideActive && next.side === get().side ? next : rememberFront(next, get().page));
  return {
    ...EMPTY_PANES,
    hydrated: false,
    sideTucked: false,
    page: undefined,
    focus: "main",
    drag: null,
    over: null,
    hydrate: () => {
      if (get().hydrated) return;
      let kept: Panes = EMPTY_PANES;
      try {
        kept = readPanes(JSON.parse(window.localStorage.getItem(KEY) ?? "null"));
      } catch {
        kept = EMPTY_PANES;
      }
      firstFollow = true;
      let sideTucked = false;
      try {
        sideTucked = window.localStorage.getItem(TUCKED_KEY) === "1";
      } catch {
        sideTucked = false;
      }
      set({ ...kept, sideActive: kept.fronts ? frontKept(kept, get().page) : kept.sideActive, sideTucked, hydrated: true });
    },
    follow: (href) => {
      const state = panesOf(get());
      const seed = seedForAddress(href);
      if (firstFollow) {
        firstFollow = false;
        if (!state.main.some((tab) => tab.kind === seed.kind && tab.ref === seed.ref)) {
          apply(openTab(state, "main", seed).panes);
          return;
        }
      }
      apply(follow(state, href, seed));
    },
    open: (pane, seed, index) => {
      const result = openTab(panesOf(get()), pane, seed, index);
      if (pane === "side") applyFront(result.panes);
      else apply(result.panes);
      // Opening something beside brings the Side back.
      if (pane === "side" && get().sideTucked) get().tuckSide(false);
      return result.tab;
    },
    close: (pane, id) => {
      const result = closeTab(panesOf(get()), pane, id);
      if (pane === "side") applyFront(result.panes);
      else apply(result.panes);
      return result.front;
    },
    move: (id, to, index) => applyFront(moveTab(panesOf(get()), id, to, index)),
    activate: (pane, id) => {
      const state = panesOf(get());
      if (!state[pane].some((tab) => tab.id === id)) return;
      if (pane === "main") apply({ ...state, mainActive: id });
      else applyFront({ ...state, sideActive: id });
    },
    restSide: () => {
      if (get().sideActive) applyFront({ ...panesOf(get()), sideActive: null });
    },
    setPage: (page) => {
      const state = get();
      if (state.page === page) return;
      // Going to another page shows what that one had in front, and changes nothing about it.
      set({ page, ...(state.hydrated && state.fronts ? { sideActive: frontKept(state, page) } : {}) });
    },
    retitle: (kind, ref, title, glyph) => {
      const state = panesOf(get());
      const next = retitle(state, kind, ref, title, glyph);
      if (next !== state) apply(next);
    },
    setFocus: (focus) => {
      if (get().focus !== focus) set({ focus });
    },
    tuckSide: (sideTucked) => {
      if (get().sideTucked === sideTucked) return;
      set({ sideTucked });
      try {
        if (sideTucked) window.localStorage.setItem(TUCKED_KEY, "1");
        else window.localStorage.removeItem(TUCKED_KEY);
      } catch {
        // Not kept: the Side only comes back open after a reload.
      }
    },
    setDrag: (drag) => {
      set(drag ? { drag } : { drag: null, over: null });
      if (!drag || typeof window === "undefined") return;
      // What was picked up can leave the page mid-drag, and then no end is ever
      // heard: the first move with nothing held down says it is over.
      const settle = (event: PointerEvent) => {
        if (event.buttons) return;
        window.removeEventListener("pointermove", settle, true);
        if (get().drag) set({ drag: null, over: null });
      };
      window.addEventListener("pointermove", settle, true);
    },
    setOver: (over) => {
      const current = get().over;
      if (current?.pane !== over?.pane || current?.index !== over?.index) set({ over });
    },
  };
});

/** Forgets the kept tabs (sign-out clears `spectra.panes.` with the account's other storage). */
export function resetPanes() {
  firstFollow = true;
  usePanes.setState({ ...EMPTY_PANES, fronts: undefined, hydrated: false, sideTucked: false, drag: null, over: null, focus: "main" });
}
