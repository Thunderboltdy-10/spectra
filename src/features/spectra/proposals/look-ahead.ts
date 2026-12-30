"use client";

import { requestSpectra } from "../data/request";
import type { LookFrom, LookReason } from "../../../../shared/context-look";

/*
 * Asks for a look through what came in (docs/product/PROPOSALS.md). Setup's
 * own look answers here. Anything else is only told to the queue, which waits
 * for a burst to end and looks with this page open or not
 * (convex/backgroundWork.ts).
 */

export async function lookNow(body: { reason: LookReason; told?: string; make?: LookFrom[] }) {
  const response = await requestSpectra("/api/spectra/look", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
  });
  if (!response.ok) throw new Error("The look didn't finish.");
  return (await response.json()) as { looked: boolean; made: number; offered: number; /** Another look is under way; worth asking again after this long. */ waitMs?: number };
}

/** Something came in that only this page knows of. */
export function somethingNew(reason: Exclude<LookReason, "setup" | "news">) {
  // Setup looks through all of it itself, once, at its end.
  if (typeof window === "undefined" || document.documentElement.dataset.spectraSetup) return;
  void lookNow({ reason }).catch(() => undefined);
}
