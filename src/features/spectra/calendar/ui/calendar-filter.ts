"use client";

import { useSyncExternalStore } from "react";

/*
 * One filter for the Calendar and its Tasks: what is picked in either side
 * column is picked in both. Pressing a row filters to it, pressing more adds
 * them (and pressing one again takes it away), and "All" brings everything
 * back. None picked is everything.
 *
 * The ids are shared so a pick means the same on both pages:
 *   events, spectra (Spectra's tasks), work (planned work),
 *   school (all of it), lessons, deadlines (school tasks), class:<name>,
 *   account:<connection id>, layer:<calendar or task list id>.
 * Tasks shows only the picks that are about tasks; with none of those
 * picked it shows every task.
 */

export type CalendarPicks = ReadonlySet<string>;

const KEY = "spectra:calendar-picked:v1";
const NONE: CalendarPicks = new Set();
let picks: CalendarPicks | null = null;
const listeners = new Set<() => void>();

function read(): CalendarPicks {
  if (picks) return picks;
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as unknown;
    picks = new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
  } catch {
    picks = new Set();
  }
  return picks;
}

function write(next: CalendarPicks) {
  picks = next;
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // Blocked storage: the filter lasts this visit.
  }
  for (const listener of listeners) listener();
}

/** Task-side ids: the ones the Tasks page filters by. */
export function aboutTasks(id: string, taskLists: ReadonlySet<string>) {
  return id === "spectra" || id === "school" || id === "deadlines" || id.startsWith("class:") || id.startsWith("account:") || (id.startsWith("layer:") && taskLists.has(id.slice(6)));
}

export function useCalendarPicks() {
  const picked = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => NONE,
  );
  return {
    picked,
    /** Adds the row to what shows, or takes it away; "all" shows everything again. */
    pick(id: string) {
      if (id === "all") return write(new Set());
      const next = new Set(read());
      if (next.has(id)) next.delete(id);
      else next.add(id);
      write(next);
    },
    clear: () => write(new Set()),
    /** Drops picks, such as a list that is gone, without touching the rest. */
    drop(ids: readonly string[]) {
      const current = read();
      if (!ids.some((id) => current.has(id))) return;
      write(new Set([...current].filter((id) => !ids.includes(id))));
    },
  };
}
