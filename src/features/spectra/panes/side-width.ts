"use client";

import { create } from "zustand";

/*
 * How wide the side stands. One width for whatever is in it, a thread, an
 * artifact or a page, on every page: going from one of its tabs to another
 * never moves the page beside it. Only the person's own pull changes it.
 */

const KEY = "spectra.side.width";
const FIRST = 600;

type SideWidth = {
  /** What the person pulled it to, or the first width. */
  kept: number;
  /** What a panel had to come down to in the room there is. Not remembered. */
  fitted: number | null;
  /** The most the page beside it can spare, where a page deals that out itself (the Library). */
  limit: number | null;
  pull: (width: number) => void;
  fit: (width: number) => void;
  setLimit: (limit: number | null) => void;
};

const usable = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** The width kept on this computer. It used to be one for artifacts and one for threads: the artifact's goes on. */
export function readSideWidth(): number {
  try {
    const kept = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as { all?: unknown; work?: unknown } | null;
    return [kept?.all, kept?.work].find(usable) ?? FIRST;
  } catch {
    return FIRST;
  }
}

export const useSideWidth = create<SideWidth>((set) => ({
  kept: typeof window === "undefined" ? FIRST : readSideWidth(),
  fitted: null,
  limit: null,
  pull: (width) => {
    set({ kept: width, fitted: null });
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ all: Math.round(width) }));
    } catch {
      // A full or blocked store only means the width isn't remembered.
    }
  },
  fit: (width) => set({ fitted: width }),
  setLimit: (limit) => set((state) => (state.limit === limit ? state : { limit, fitted: null })),
}));

/** The width a panel standing in the side draws at. */
export const sideWidthNow = ({ kept, fitted, limit }: Pick<SideWidth, "kept" | "fitted" | "limit">) => Math.min(fitted ?? kept, limit ?? Infinity);

/** Whether something stands beside the page now: what takes its place is already in place. */
export function sideStands() {
  if (typeof document === "undefined") return false;
  return [...document.querySelectorAll<HTMLElement>("[data-studio-panel]:not([data-split-overlay])")].some((panel) => panel.offsetWidth > 0);
}
