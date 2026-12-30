import { useSyncExternalStore } from "react";

/*
 * How far the edits of the draft are for the moment its scene is at. The score
 * sets it; the editor follows it.
 */

export type Now = {
  /** The student finishing their sentence, 0 to 1. */
  typed: number;
  /** Spectra writing in what it found, and the student going on below it. */
  found: number;
  /** What was written in Word is in the draft too. */
  word: boolean;
  /** The window is open and still: the people in it can be seen. */
  live: boolean;
  /** The agent's scene: the comments are open and the diagram has a place in the text. */
  review: boolean;
  /** How many comments the agent has left, and which words it is at. */
  remarks: number;
  reading: number;
};

const START: Now = { typed: 0, found: 0, word: false, live: false, review: false, remarks: 0, reading: 0 };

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
export function useNow<T extends number | boolean>(head: Playhead, read: (now: Now) => T): T {
  return useSyncExternalStore(head.subscribe, () => read(head.get()), () => read(START));
}
