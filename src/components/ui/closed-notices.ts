"use client";

import { useCallback, useSyncExternalStore } from "react";

/*
 * Notices the reader closed. "device" stays closed on this device, "visit"
 * until the tab is closed. Nothing is written to the account: closing one only
 * hides words, never what they were about.
 */

export type NoticeKeep = "visit" | "device";

const KEY = "spectra:closed-notices:v1";
const LIMIT = 300;
const listeners = new Set<() => void>();
const memory: Partial<Record<NoticeKeep, { raw: string | null; ids: ReadonlySet<string> }>> = {};

function storage(keep: NoticeKeep): Storage | null {
  try {
    return keep === "device" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function closedIds(keep: NoticeKeep): ReadonlySet<string> {
  let raw: string | null = null;
  try {
    raw = storage(keep)?.getItem(KEY) ?? null;
  } catch {
    raw = null;
  }
  const known = memory[keep];
  if (known && known.raw === raw) return known.ids;
  let ids: ReadonlySet<string> = new Set();
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) ids = new Set(parsed.filter((id): id is string => typeof id === "string"));
  } catch {
    /* Unreadable: nothing counts as closed. */
  }
  memory[keep] = { raw, ids };
  return ids;
}

function write(keep: NoticeKeep, ids: readonly string[]) {
  const raw = JSON.stringify(ids);
  try {
    storage(keep)?.setItem(KEY, raw);
    memory[keep] = { raw, ids: new Set(ids) };
  } catch {
    /* Full or blocked storage: it holds for this page only. */
    memory[keep] = { raw: memory[keep]?.raw ?? null, ids: new Set(ids) };
  }
  for (const listener of listeners) listener();
}

export function closeNotice(id: string, keep: NoticeKeep) {
  write(keep, [...[...closedIds(keep)].filter((entry) => entry !== id), id].slice(-LIMIT));
}

/** What it was about has ended: the next time it happens is news again. */
export function reopenNotice(id: string, keep: NoticeKeep) {
  const ids = closedIds(keep);
  if (ids.has(id)) write(keep, [...ids].filter((entry) => entry !== id));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useClosedNotice(id: string, keep: NoticeKeep = "visit") {
  const closed = useSyncExternalStore(
    subscribe,
    () => closedIds(keep).has(id),
    () => false,
  );
  const close = useCallback(() => closeNotice(id, keep), [id, keep]);
  return { closed, close };
}
