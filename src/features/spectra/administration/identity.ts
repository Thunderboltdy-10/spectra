import { accountStorageScope } from "@/lib/account-storage";
import { getAdministration, type AdministrationIdentity } from "./api";

const KEPT_MS = 10 * 60_000;
let kept: { at: number; scope: string | null; reading: Promise<AdministrationIdentity | null> } | null = null;

/** Who is signed in, shared by everything on the page that asks, and never across accounts. */
export function readIdentity() {
  const scope = accountStorageScope();
  if (kept && kept.scope === scope && Date.now() - kept.at < KEPT_MS) return kept.reading;
  const reading = getAdministration<AdministrationIdentity>("identity");
  const entry = { at: Date.now(), scope, reading };
  kept = entry;
  void reading.catch(() => {
    if (kept === entry) kept = null;
  });
  return reading;
}


/**
 * Forgets who was signed in. The landing page runs the app's own parts in a
 * made-up world, and what they read there must never be what the app shows.
 */
export function forgetIdentity() {
  kept = null;
}
