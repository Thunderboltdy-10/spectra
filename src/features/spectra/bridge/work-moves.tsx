"use client";

import { useEffect, useState } from "react";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { moveEveryWork, type MoveTally } from "./move-works";

const OPEN_RETRY_MS = 2 * 60_000;
const OPEN_RETRY_MAX_MS = 30 * 60_000;
/** Tries after the first before the page leaves the rest to the next visit or the Bridge. */
const OPEN_RETRIES = 6;

/** When to look again at works that were open: later each time, and not at all after a few. */
export function openRetryDelay(attempt: number) {
  if (attempt >= OPEN_RETRIES) return null;
  return Math.min(OPEN_RETRY_MAX_MS, OPEN_RETRY_MS * 2 ** attempt);
}
/** Moves whose oversized works this page has already tried. */
const tried = new Set<string>();
/** How often this page has looked again at each move's open works. */
const attempts = new Map<string, number>();

/** One page at a time, whichever tab asks first. */
async function alone(work: () => Promise<void>) {
  if (!navigator.locks) return work();
  await navigator.locks.request("spectra.work-moves", { ifAvailable: true }, async (lock) => {
    if (lock) await work();
  });
}

/*
 * A choice of where work lives is followed by the Bridge, with every page
 * closed. This is for what it can't do: all of it on an older Bridge, and on a
 * newer one only the works too large for it to carry.
 */
export function WorkMoves({ storeId, bridgeMoves }: { storeId: string; bridgeMoves: boolean }) {
  const convex = useConvex();
  const report = useMutation(api.deviceMoves.report);
  const row = useQuery(api.deviceMoves.current, {});
  const [again, setAgain] = useState(0);
  const mine = row && (row.to === "cloud" || !row.storeId || row.storeId === storeId) ? row : null;
  const key = mine?.key ?? null;
  const toCloud = mine?.to === "cloud";
  const startsAt = mine?.startsAt ?? 0;
  const ours = Boolean(mine && (bridgeMoves ? mine.state === "done" && mine.left > 0 : mine.state !== "done"));
  const moved = mine?.moved ?? 0;
  useEffect(() => {
    if (!ours || !key) return;
    let retry = 0;
    const later = () => {
      // Counted per move, so a new choice starts with a short wait again.
      const attempt = attempts.get(key) ?? 0;
      attempts.set(key, attempt + 1);
      const wait = openRetryDelay(attempt);
      if (wait !== null) retry = window.setTimeout(() => setAgain((count) => count + 1), wait);
    };
    // Each report says whether this is still the choice, so a run stops itself.
    const run = async () => {
      if (bridgeMoves) tried.add(key);
      const before = bridgeMoves ? moved : 0;
      const tell = (tally: MoveTally, done: boolean) =>
        report({ key, moved: before + tally.moved, stayed: tally.failed, ...(done ? { done: true } : {}) });
      if (!bridgeMoves) {
        const counts = await convex.query(api.deviceWorks.counts, { storeId });
        if (!(await report({ key, total: toCloud ? counts.here : counts.cloud, moved: 0, stayed: 0 }))) return;
      }
      const tally = await moveEveryWork(convex, storeId, toCloud, (so) => tell(so, bridgeMoves));
      if (!tally) return;
      await tell(tally, bridgeMoves || tally.open === 0);
      if (!bridgeMoves && tally.open) later();
    };
    const timer = window.setTimeout(() => {
      if (bridgeMoves && tried.has(key)) return;
      void alone(run).catch(later);
    }, Math.max(0, startsAt - Date.now()) + 500);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the count moves on with each work; only a new choice starts again.
  }, [again, bridgeMoves, key, ours, startsAt, storeId, toCloud]);
  return null;
}
