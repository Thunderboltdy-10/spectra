"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useConvex, useConvexAuth } from "convex/react";
import { usePathname } from "next/navigation";
import { create } from "zustand";
import { api } from "../../../../convex/_generated/api";
import { spectraBus } from "../events";
import { editedWorks, subscribeEditedWorks } from "../today/recent-edits";

/*
 * The works by name, for the lists beside every page (the sidebar, the
 * threads). Read once and again when something says it moved, not subscribed
 * to: every checkpoint of everything in every work would otherwise run it
 * again. An edit on this device lifts its work straight away, before the
 * server has heard of it.
 */

export type ListedWork = { id: string; title: string; done: boolean; workedAt: number; threadId?: string; artifactIds: readonly string[] };

/** Moving between pages reads again when the last read is older than this. */
const REFRESH_MS = 20_000;
/** Coming back to the window reads again unless it just did: another tab may have changed a work. */
const RETURN_MS = 2_000;
/** Without an answer by then (offline, or a network that blocks the connection) the threads stand without them. */
const WAIT_MS = 3_000;
/** Several changes at once are one read. */
const SETTLES_MS = 400;

const useStore = create<{ works: ListedWork[] | null }>()(() => ({ works: null }));
let lastRead = 0;
let settling: ReturnType<typeof setTimeout> | null = null;

/** The account changed: nothing of the last one stays. */
export function forgetListedWorks() {
  lastRead = 0;
  useStore.setState({ works: null });
}

/** Every work, last worked on first; null until they are known, or have taken too long. */
export function useListedWorks(): ListedWork[] | null {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const pathname = usePathname();
  const works = useStore((state) => state.works);
  const edited = useSyncExternalStore(subscribeEditedWorks, editedWorks, editedWorks);
  const read = useCallback(
    (floor: number) => {
      if (!isAuthenticated || Date.now() - lastRead < floor) return;
      lastRead = Date.now();
      void convex
        .query(api.workUnits.names, {})
        .then((rows) =>
          useStore.setState({
            works: rows.map((row) => ({ id: String(row.workUnitId), title: row.title, done: row.status === "completed", workedAt: row.workedAt, threadId: row.mainThreadId ? String(row.mainThreadId) : undefined, artifactIds: row.artifactIds.map(String) })),
          }),
        )
        .catch(() => useStore.setState((state) => ({ works: state.works ?? [] })));
    },
    [convex, isAuthenticated],
  );
  useEffect(() => read(REFRESH_MS), [pathname, read]);
  const unknown = works === null;
  useEffect(() => {
    if (!unknown) return;
    const late = setTimeout(() => useStore.setState((state) => ({ works: state.works ?? [] })), WAIT_MS);
    return () => clearTimeout(late);
  }, [unknown]);
  useEffect(() => {
    const again = () => {
      if (settling) return;
      settling = setTimeout(() => {
        settling = null;
        read(0);
      }, SETTLES_MS);
    };
    const back = () => {
      if (document.visibilityState === "visible") read(RETURN_MS);
    };
    const offs = [spectraBus.on("works.changed", again), spectraBus.on("threads.changed", again)];
    window.addEventListener("focus", back);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener("focus", back);
    };
  }, [read]);
  return useMemo(
    () => works?.map((work) => ({ ...work, workedAt: Math.max(work.workedAt, ...work.artifactIds.map((id) => edited[id] ?? 0)) })).sort((a, b) => b.workedAt - a.workedAt) ?? null,
    [edited, works],
  );
}

/* ------------------------------------------------------------ the order */

export type ThreadOrder = "work" | "date";
const ORDER_KEY = "spectra.threads.order";

const useOrder = create<{ order: ThreadOrder | null }>()(() => ({ order: null }));

/** Threads by work, or all of them by date: one choice for every list of them, kept on this device. */
export function useThreadOrder(): [ThreadOrder, (order: ThreadOrder) => void] {
  const order = useOrder((state) => state.order);
  useEffect(() => {
    if (useOrder.getState().order) return;
    let kept: string | null = null;
    try {
      kept = window.localStorage.getItem(ORDER_KEY);
    } catch {
      // Storage can be off; the choice holds for this visit.
    }
    useOrder.setState({ order: kept === "date" ? "date" : "work" });
  }, []);
  const choose = useCallback((next: ThreadOrder) => {
    useOrder.setState({ order: next });
    try {
      window.localStorage.setItem(ORDER_KEY, next);
    } catch {
      // As above.
    }
  }, []);
  return [order ?? "work", choose];
}
