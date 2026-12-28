"use client";

import { requestSpectra } from "../data/request";
import type { LookFrom, LookReason } from "../../../../shared/context-look";

/*
 * Tells Spectra that something new came in (docs/product/PROPOSALS.md). News
 * comes in bursts (a folder is many files, a sync many tasks), so it waits
 * for the burst to end and asks once; told it is too soon, it asks once more
 * when it isn't. The account keeps the count (convex/contextLooks.ts).
 */

const SETTLE_MS = 20_000;
let timer: number | null = null;
let again: number | null = null;

export async function lookNow(body: { reason: LookReason; told?: string; make?: LookFrom[] }) {
  const response = await requestSpectra("/api/spectra/look", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });
  if (!response.ok) throw new Error("The look didn't finish.");
  return (await response.json()) as { looked: boolean; made: number; offered: number; waitMs?: number };
}

export function somethingNew(reason: Exclude<LookReason, "setup">) {
  // Setup looks through all of it itself, once, at its end.
  if (typeof window === "undefined" || document.documentElement.dataset.spectraSetup) return;
  if (timer) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = null;
    void lookNow({ reason })
      .then(({ waitMs }) => {
        if (!waitMs || again) return;
        again = window.setTimeout(() => {
          again = null;
          void lookNow({ reason }).catch(() => undefined);
        }, waitMs + 1_000);
      })
      .catch(() => undefined);
  }, SETTLE_MS);
}
