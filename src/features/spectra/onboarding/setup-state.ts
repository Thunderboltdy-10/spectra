"use client";

import { useSyncExternalStore } from "react";
import { useUser } from "@clerk/nextjs";

// Accounts already present when Setup was disabled must not be forced back
// through it, including accounts with a saved, unfinished Setup step.
export const SETUP_NEW_ACCOUNTS_FROM = Date.parse("2026-11-16T08:23:14Z");

type SetupPreferences = { setupStatus: "pending" | "done" };

export function setupDue(integrations: SetupPreferences, accountCreatedAt?: number) {
  return accountCreatedAt !== undefined && accountCreatedAt >= SETUP_NEW_ACCOUNTS_FROM &&
    integrations.setupStatus === "pending";
}

/** Development only: `localStorage["spectra.dev.setup"] = "1"` shows Setup to any account, to try it. */
export const SETUP_PREVIEW_KEY = "spectra.dev.setup";
const noSubscription = () => () => {};
function previewing() {
  return process.env.NODE_ENV === "development" && window.localStorage.getItem(SETUP_PREVIEW_KEY) === "1";
}

export function useSetupDue(integrations: SetupPreferences) {
  const { user } = useUser();
  const preview = useSyncExternalStore(noSubscription, previewing, () => false);
  return preview || setupDue(integrations, user?.createdAt?.getTime());
}

/** Finished in this tab: an older answer echoing back never brings Setup back. */
let finishedHere = false;
export const setupFinishedHere = () => finishedHere;

/** Setup finished: a preview ends with it. */
export function finishSetupHere() {
  finishedHere = true;
  if (process.env.NODE_ENV === "development") window.localStorage.removeItem(SETUP_PREVIEW_KEY);
}
