"use client";

import { create } from "zustand";

/*
 * "Review" on a clash opens the artifact where the person already is, with the
 * two versions side by side in it (Needs you, the bell). The artifact may take
 * a moment to load, so the wish waits here until its editor has the clash.
 */

/** An editor that hasn't the clash by then opens as it always does. */
const WAITS_MS = 60_000;

export const useSettleAsk = create<{ workId: string | null; at: number }>()(() => ({ workId: null, at: 0 }));

export const askToSettle = (workId: string) => useSettleAsk.setState({ workId, at: Date.now() });

/** True once, for the artifact that was asked about. */
export function takeSettleAsk(workId: string, now = Date.now()) {
  const ask = useSettleAsk.getState();
  if (ask.workId !== workId) return false;
  useSettleAsk.setState({ workId: null, at: 0 });
  return now - ask.at < WAITS_MS;
}
