"use client";

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { create } from "zustand";
import { workTypeFilters } from "./node-identity";

/*
 * The kinds of work a reader has put out of sight in the Library, such as
 * tasks, kept on this device (LIBRARY.md, "Views"). Everything that reads the
 * tree inside the Library leaves them out; places always stay. Outside the
 * Library nothing is hidden.
 */

const KEY = "spectra.library.hidden-types";
export const TASK_TYPE = "planner_task";

type Choice = readonly [hidden: readonly string[], change: (next: readonly string[]) => void];

const HiddenTypesContext = createContext<Choice>([[], () => undefined]);
export const HiddenTypesProvider = HiddenTypesContext.Provider;

/** The choice itself, for the surface that offers it. */
export const useHiddenTypesSetting = () => useContext(HiddenTypesContext);

/** The hidden types, as a query argument: left out when nothing is. */
export function useHiddenTypes(): string[] | undefined {
  const [hidden] = useContext(HiddenTypesContext);
  return useMemo(() => (hidden.length ? [...hidden] : undefined), [hidden]);
}

export function useTypeHidden(type: string) {
  return useContext(HiddenTypesContext)[0].includes(type);
}

const KNOWN = new Set<string>(workTypeFilters.map((type) => type.key));

/** Tasks start out of sight: they live in Calendar › Tasks, and the Library is for work. */
const DEFAULT_HIDDEN: readonly string[] = [TASK_TYPE];

/** Only what starts out of sight is: nothing the reader narrowed themselves. */
export function hiddenAsDefault(hidden: readonly string[]) {
  return hidden.length === DEFAULT_HIDDEN.length && DEFAULT_HIDDEN.every((type) => hidden.includes(type));
}

/** With what the reader put out of sight back in it. What starts out of sight stays as it was. */
export const withoutFilter = (hidden: readonly string[]) => hidden.filter((type) => DEFAULT_HIDDEN.includes(type));

function read(): readonly string[] {
  if (typeof window === "undefined") return DEFAULT_HIDDEN;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) return DEFAULT_HIDDEN;
    const stored: unknown = JSON.parse(raw);
    return Array.isArray(stored) ? stored.filter((type): type is string => KNOWN.has(type as string)) : [];
  } catch {
    return [];
  }
}

/** One choice for the list and the side beside it, read from the device the first time it is asked for. */
const useKept = create<{ hidden: readonly string[] | null }>()(() => ({ hidden: null }));

export function useHiddenTypesChoice(): Choice {
  const kept = useKept((state) => state.hidden);
  const hidden = useMemo(() => kept ?? read(), [kept]);
  const change = useCallback((next: readonly string[]) => {
    // Everything hidden would be an empty Library with no way to see why.
    const kept = next.length >= KNOWN.size ? [] : [...next].sort();
    useKept.setState({ hidden: kept });
    try {
      window.localStorage.setItem(KEY, JSON.stringify(kept));
    } catch {
      // A preference is a convenience; without storage it lasts this visit.
    }
  }, []);
  return useMemo(() => [hidden, change] as const, [hidden, change]);
}

/** The one type left in sight, when only one is. */
export function onlyType(hidden: readonly string[]): string | null {
  if (hidden.length !== KNOWN.size - 1) return null;
  return workTypeFilters.find((type) => !hidden.includes(type.key))?.key ?? null;
}

/** What is out of sight, in a few words. */
export function hiddenTypesLabel(hidden: readonly string[]): string {
  if (!hidden.length) return "Everything";
  const label = (key: string) => workTypeFilters.find((type) => type.key === key)?.label ?? key;
  const plural = (name: string) => (name.endsWith("s") ? name : name === "Quiz" ? "Quizzes" : `${name}s`);
  const only = onlyType(hidden);
  if (only) return `${plural(label(only))} only`;
  const shown = workTypeFilters.filter((type) => !hidden.includes(type.key));
  // What starts out of sight is only worth naming when nothing else is.
  const chosen = hidden.filter((type) => !DEFAULT_HIDDEN.includes(type));
  const named = chosen.length ? chosen : hidden;
  if (named.length === 1) return `${plural(label(named[0]!))} hidden`;
  if (shown.length <= 2) return `${shown.map((type) => plural(type.label)).join(" and ")} only`;
  if (named.length === 2) return `${named.map((key) => plural(label(key))).join(" and ")} hidden`;
  return `${named.length} types hidden`;
}

const THREADS_KEY = "spectra.library.show-threads";

/** Whether the Library lists threads among the work: off until the reader asks (LIBRARY.md, "Views"). */
export function useShowThreadsChoice(): readonly [boolean, (next: boolean) => void] {
  const [shown, setShown] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(THREADS_KEY) === "true";
    } catch {
      return false;
    }
  });
  const change = useCallback((next: boolean) => {
    setShown(next);
    try {
      window.localStorage.setItem(THREADS_KEY, String(next));
    } catch {
      // Lasts this visit without storage.
    }
  }, []);
  return useMemo(() => [shown, change] as const, [shown, change]);
}
