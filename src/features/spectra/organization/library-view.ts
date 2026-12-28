"use client";

import { useCallback, useState } from "react";
import type { ListOrder, SortDirection } from "./tree-model";

/*
 * How the reader likes to look at the Library, remembered on this device
 * (LIBRARY.md, "Views"): cards or a list, and how large the cards are. Every place keeps the same view, so stepping into a
 * folder or a workspace never changes it, and a new tab opens in it too.
 */

export type LibraryView = "shelf" | "list";

const VIEW_KEY = "spectra.library.view";

function read(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // A preference is a convenience; without storage it lasts this visit.
  }
}

/** A choice kept on this device: read once, written on every change. */
function useRemembered<T extends string>(key: string, fallback: T, valid: readonly T[]) {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return fallback;
    const stored = read(key);
    return valid.includes(stored as T) ? (stored as T) : fallback;
  });
  const remember = useCallback(
    (next: T) => {
      setValue(next);
      write(key, next);
    },
    [key],
  );
  return [value, remember] as const;
}

export function useLibraryView() {
  return useRemembered<LibraryView>(VIEW_KEY, "shelf", ["shelf", "list"]);
}

/** What the Library is ordered by, everywhere: when each thing was last edited, until they pick another. */
export const useLibraryOrder = () => useRemembered<ListOrder>("spectra.library.order", "sections", ["sections", "manual", "name", "size", "updated", "type"]);
export const useLibraryDirection = () => useRemembered<SortDirection>("spectra.library.direction", "asc", ["asc", "desc"]);
/** Names read from A, dates from the newest and sizes from the largest. */
export const naturalDirection = (key: ListOrder): SortDirection => (key === "updated" || key === "size" ? "desc" : "asc");

export type CardSize = "small" | "medium" | "large";

/** How large folders, works and artifacts are drawn on Cards. */
export const useCardSize = () => useRemembered<CardSize>("spectra.library.card-size", "medium", ["small", "medium", "large"]);
