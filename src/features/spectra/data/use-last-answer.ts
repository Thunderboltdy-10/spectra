"use client";

import { useEffect, useSyncExternalStore } from "react";

/*
 * What a page's upper sections said last, kept on this device: a page drawn
 * again has them in place from its first frame, and the live answer replaces
 * them where they stand. Without it they came in after the list under them,
 * and pushed it down while it was being read.
 */

/** Cleared with the account's other kept things (account-storage.ts). */
export const LAST_ANSWER_PREFIX = "spectra.last.";
/** One long answer isn't worth the time it takes to read back before the first frame. */
const LONGEST = 200_000;

const read = new Map<string, { text: string | null; value: unknown }>();

function stored(key: string): unknown {
  let text: string | null = null;
  try {
    text = window.localStorage.getItem(LAST_ANSWER_PREFIX + key);
  } catch {
    return undefined;
  }
  const before = read.get(key);
  if (before && before.text === text) return before.value;
  let value: unknown;
  try {
    value = text === null ? undefined : JSON.parse(text);
  } catch {
    value = undefined;
  }
  read.set(key, { text, value });
  return value;
}

function keep(key: string, value: unknown) {
  try {
    const text = JSON.stringify(value);
    if (text === undefined || text.length > LONGEST) window.localStorage.removeItem(LAST_ANSWER_PREFIX + key);
    else if (text !== read.get(key)?.text) {
      window.localStorage.setItem(LAST_ANSWER_PREFIX + key, text);
      read.set(key, { text, value });
    }
  } catch {
    // A full or blocked store only means nothing is kept.
  }
}

const never = () => () => undefined;

/** `live` once it is here, and until then what it was last time. A null key keeps and gives nothing. */
export function useLastAnswer<T>(key: string | null, live: T | undefined): T | undefined {
  // The server's page and the first frame match; the kept answer is in before anything is painted.
  const last = useSyncExternalStore(never, () => (key === null ? undefined : stored(key)), () => undefined);
  useEffect(() => {
    if (key !== null && live !== undefined) keep(key, live);
  }, [key, live]);
  // Null is an answer too ("there is none"); only a missing one is stood in for.
  return live === undefined ? (last as T | undefined) : live;
}
