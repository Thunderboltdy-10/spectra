import { useSyncExternalStore } from "react";

/*
 * What is on in Spectra's window for the scroll the page is at. The score sets
 * it; each part of the window follows only what it needs of it.
 */

export type Page = "work" | "calendar" | "agents";
export type Tab = "overview" | "draft" | "board" | "sheet";
export type Now = {
  page: Page;
  tab: Tab;
  /** How far through its edits each work is, 0 to 1. */
  draft: number;
  board: number;
  sheet: number;
  /** Letters of the question in the island. */
  asked: number;
  /** What was written in Word is in the draft too. */
  word: number;
  /** Plans on the calendar. */
  planned: number;
  /** Remarks the agent has made on the draft. */
  remarks: number;
  agents: "shelf" | "make" | "made";
  told: number;
  files: number;
};

const START: Now = { page: "work", tab: "overview", draft: 0, board: 0, sheet: 0, asked: 0, word: 0, planned: 0, remarks: 0, agents: "shelf", told: 0, files: 0 };

export type Playhead = ReturnType<typeof playhead>;

export function playhead() {
  let now = START;
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set(next: Now) {
      if ((Object.keys(next) as (keyof Now)[]).every((key) => next[key] === now[key])) return;
      now = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Follows one value of it; the component draws again only when that value changes. */
export function useNow<T extends string | number | boolean>(head: Playhead, read: (now: Now) => T): T {
  return useSyncExternalStore(head.subscribe, () => read(head.get()), () => read(START));
}
