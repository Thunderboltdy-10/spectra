"use client";

import { useLayoutEffect, useSyncExternalStore, type RefObject } from "react";

/*
 * What asks the island to step back: a dialog over the page hides it, a layer
 * that only borrows the screen takes its clicks, a strip along a work's foot
 * raises it. Each says so here and the island wears it (`data-marks`).
 *
 * Never a `body:has(…)` rule: one of those makes the browser restyle the whole
 * app each time anything anywhere is added to the page, which is what a thread
 * being written does several times a second.
 */
export type IslandMarkKind = "hidden" | "inert" | "raised";

const counts = new Map<IslandMarkKind, number>();
const listeners = new Set<() => void>();
let marks = "";

function change(kind: IslandMarkKind, by: number) {
  counts.set(kind, (counts.get(kind) ?? 0) + by);
  const next = [...counts].filter(([, count]) => count > 0).map(([name]) => name).sort().join(" ");
  if (next === marks) return;
  marks = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The island's own reading of what stands over it. */
export function useIslandMarks() {
  return useSyncExternalStore(subscribe, () => marks, () => "");
}

export function useIslandMark(kind: IslandMarkKind, active = true) {
  useLayoutEffect(() => {
    if (!active) return;
    change(kind, 1);
    return () => change(kind, -1);
  }, [active, kind]);
}

/** For what is mounted only while it is open: renders nothing. */
export function IslandMark({ kind }: { kind: IslandMarkKind }) {
  useIslandMark(kind);
  return null;
}

/** A panel beside the page marks the row they share, so the page keeps its own layers to itself. */
export function useStudioPanelHost(panel: RefObject<HTMLElement | null>, active = true) {
  useLayoutEffect(() => {
    const own = panel.current;
    const host = own?.parentElement;
    if (!host || !active) return;
    host.dataset.studioPanelHost = "";
    return () => {
      const other = [...host.children].some((child) => child !== own && child.hasAttribute("data-studio-panel"));
      if (!other) delete host.dataset.studioPanelHost;
    };
  }, [active, panel]);
}
