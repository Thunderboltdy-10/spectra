"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { toast } from "@/components/ui/toast";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { spectraBus } from "../events";
import { bridgeIsAway } from "./availability";
import { moveWorkToCloud } from "./device-works";

/*
 * What is in a shared place goes online, so the others can open it
 * (convex/placeOnlineShared.ts). The Bridge sends it, with every page closed.
 * This is for what it can't do: one that is open on this page, one too large
 * for it to carry, and all of them on an older Bridge.
 */

/** The Bridge has this long; it usually takes a second. */
const BRIDGE_FIRST_MS = 20_000;
/** One open here goes once nobody has touched it for this long. */
const QUIET_MS = 15_000;
/** Tries in one visit. The next visit, or the Bridge, takes it from there. */
const TRIES = 4;
const AGAIN_MS = 60_000;

const tries = new Map<string, { count: number; at: number }>();

const studioOf = (artifactId: string) => document.querySelector<HTMLElement>(`.spectra-artifact-studio[data-artifact-id="${CSS.escape(artifactId)}"]`);

/** When one may be tried, or never again in this visit. */
export function dueAt(row: { at: number }, tried: { count: number; at: number } | undefined, open: boolean, touchedAt: number) {
  if (tried && tried.count >= TRIES) return Infinity;
  const first = open ? Math.max(row.at, touchedAt) + QUIET_MS : row.at + BRIDGE_FIRST_MS;
  return tried ? Math.max(first, tried.at + AGAIN_MS * 2 ** (tried.count - 1)) : first;
}

/** One page at a time, whichever tab asks first. */
async function alone(work: () => Promise<void>) {
  if (!navigator.locks) return work();
  await navigator.locks.request("spectra.shared-online", { ifAvailable: true }, async (lock) => {
    if (lock) await work();
  });
}

export function SharedOnline({ storeId }: { storeId: string }) {
  const rows = useQuery(api.deviceWorks.sharedHere, { storeId });
  const mayGo = useMutation(api.deviceWorks.mayGoOnline);
  const [turn, setTurn] = useState(0);
  const touchedAt = useRef(0);
  const some = Boolean(rows?.length);
  useEffect(() => {
    if (!some) return;
    touchedAt.current = Date.now();
    const touched = (event: Event) => {
      if ((event.target as Element | null)?.closest?.(".spectra-artifact-studio")) touchedAt.current = Date.now();
    };
    const kinds = ["keydown", "input", "pointerdown"] as const;
    for (const kind of kinds) document.addEventListener(kind, touched, { capture: true, passive: true });
    return () => kinds.forEach((kind) => document.removeEventListener(kind, touched, { capture: true }));
  }, [some]);
  useEffect(() => {
    if (!rows?.length) return;
    const due = (row: { artifactId: string; at: number }) => dueAt(row, tries.get(row.artifactId), Boolean(studioOf(row.artifactId)), touchedAt.current);
    const send = async (artifactId: string) => {
      const before = tries.get(artifactId);
      tries.set(artifactId, { count: (before?.count ?? 0) + 1, at: Date.now() });
      const studio = studioOf(artifactId);
      const answer = await mayGo({ artifactId: artifactId as Id<"spectraArtifacts">, open: Boolean(studio) });
      // Being written in elsewhere isn't a failed try: the wait is all it needs.
      if (answer === "later") tries.set(artifactId, { count: Math.max(1, before?.count ?? 0), at: Date.now() });
      if (answer !== "yes") return;
      // For the moment it takes nothing can be typed in it, so nothing is left behind.
      if (studio) studio.inert = true;
      try {
        await moveWorkToCloud(artifactId);
        tries.delete(artifactId);
        spectraBus.emit("workspace.refreshRequested", {});
        if (studio) toast.info("Moved online, so the people you share it with can open it.");
      } finally {
        if (studio) studio.inert = false;
      }
    };
    const run = async () => {
      for (const row of rows) {
        if (bridgeIsAway()) return;
        // One that can't go doesn't hold up the rest; it is tried again later.
        if (due(row) <= Date.now()) await send(row.artifactId).catch(() => undefined);
      }
    };
    const soonest = Math.min(...rows.map(due));
    if (soonest === Infinity) return;
    let live = true;
    const timer = window.setTimeout(() => void alone(run).catch(() => undefined).finally(() => live && setTurn((now) => now + 1)), Math.max(1_000, soonest - Date.now()));
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [mayGo, rows, turn]);
  return null;
}
