"use client";

import { useSyncExternalStore } from "react";
import { useUser } from "@clerk/nextjs";
import { useConvexAuth } from "convex/react";
import { accountStorageScope } from "@/lib/account-storage-scope";
import { useSpectraPreferences } from "../settings/preference-store";
import type { SetupAnswers, SetupFlow } from "./setup-script";

// Accounts already present when Setup was disabled must not be forced back
// through it, including accounts with a saved, unfinished Setup step.
export const SETUP_NEW_ACCOUNTS_FROM = Date.parse("2026-11-16T08:23:14Z");

type SetupPreferences = { setupStatus: "pending" | "done" };

export function setupDue(integrations: SetupPreferences, accountCreatedAt?: number) {
  return accountCreatedAt !== undefined && accountCreatedAt >= SETUP_NEW_ACCOUNTS_FROM &&
    integrations.setupStatus === "pending";
}

/** Development only: `localStorage["spectra.dev.setup"] = "1"` shows Setup to any account, and "desktop" the desktop app's part, to try them. */
export const SETUP_PREVIEW_KEY = "spectra.dev.setup";
const noSubscription = () => () => {};
const previewed = (value: string) => process.env.NODE_ENV === "development" && window.localStorage.getItem(SETUP_PREVIEW_KEY) === value;
const previewing = () => previewed("1");

export function useSetupDue(integrations: SetupPreferences) {
  const { user } = useUser();
  const preview = useSyncExternalStore(noSubscription, previewing, () => false);
  return preview || setupDue(integrations, user?.createdAt?.getTime());
}

/*
 * Finished here: an older answer echoing back never brings Setup back, and one
 * finished without a connection stays finished on this computer until the
 * account hears of it (setup-mount.tsx).
 */
const FINISHED_KEY = "spectra.setup.finished.v1";
const PROGRESS_KEY = "spectra.setup.progress.v1";
let finishedHere = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const scope = () => accountStorageScope() ?? "";

export function setupFinishedHere() {
  return finishedHere || (!previewing() && window.localStorage.getItem(FINISHED_KEY) === scope());
}

/** Setup ended since this Spectra was opened: what it has just asked about isn't asked again. */
export const setupJustEnded = () => finishedHere;

/** Setup finished: a preview ends with it. */
export function finishSetupHere() {
  finishedHere = true;
  window.localStorage.setItem(FINISHED_KEY, scope());
  window.localStorage.removeItem(PROGRESS_KEY);
  if (process.env.NODE_ENV === "development") window.localStorage.removeItem(SETUP_PREVIEW_KEY);
  for (const listener of listeners) listener();
}

/*
 * Spectra for desktop, seen here for the first time by someone who is set up
 * already: its own part of Setup (08). Bridge's connection says when
 * (bridge-discovery-mount.tsx); once it has begun it stays until it is done.
 */
let desktopPart: "no" | "on" | "done" = "no";
export function offerDesktopSetup() {
  if (desktopPart !== "no") return;
  desktopPart = "on";
  for (const listener of listeners) listener();
}
/** Begun on this computer and not finished: a folder picked or a place chosen on the way doesn't end it. */
export const desktopSetupBegun = () => readSetupProgress("desktop") !== null;
export function finishDesktopSetup() {
  desktopPart = "done";
  window.localStorage.removeItem(PROGRESS_KEY);
  if (process.env.NODE_ENV === "development") window.localStorage.removeItem(SETUP_PREVIEW_KEY);
  for (const listener of listeners) listener();
}
const desktopOn = () => desktopPart === "on" || (desktopPart === "no" && previewed("desktop"));

/** Which Setup has the app now. */
export function useSetupFlow(): SetupFlow | null {
  const { isAuthenticated } = useConvexAuth();
  const { preferences, accountReady } = useSpectraPreferences();
  const due = useSetupDue(preferences.integrations);
  const finished = useSyncExternalStore(subscribe, setupFinishedHere, () => false);
  const desktop = useSyncExternalStore(subscribe, desktopOn, () => false);
  if (!isAuthenticated || !accountReady) return null;
  return due && !finished ? "account" : desktop ? "desktop" : null;
}

/** Setup has the app to itself: the shell leaves out the island, Ctrl K and what else would lead away. */
export const useSetupOnScreen = () => useSetupFlow() !== null;

/**
 * Setup is about to have the app, as far as this page can tell before the
 * account's settings are in: nothing of the app is drawn for a moment first.
 */
export function useSetupAhead() {
  const { user } = useUser();
  const { accountReady } = useSpectraPreferences();
  const preview = useSyncExternalStore(noSubscription, previewing, () => false);
  const finished = useSyncExternalStore(subscribe, setupFinishedHere, () => false);
  if (accountReady || finished) return false;
  const born = user?.createdAt?.getTime();
  const young = born !== undefined && born >= SETUP_NEW_ACCOUNTS_FROM && Date.now() - born < YOUNG_MS;
  return preview || young || readSetupProgress("account") !== null;
}
const YOUNG_MS = 60 * 60_000;

export type SetupProgress = { step: string; answers: SetupAnswers; flow?: SetupFlow };

/** Where this computer got to and what was answered, so a reload carries on with the thread as it was. */
export function readSetupProgress(flow: SetupFlow): SetupProgress | null {
  try {
    const kept = JSON.parse(window.localStorage.getItem(PROGRESS_KEY) ?? "null") as (SetupProgress & { scope?: string }) | null;
    return kept && kept.scope === scope() && (kept.flow ?? "account") === flow && typeof kept.step === "string" && kept.answers && typeof kept.answers === "object" ? { step: kept.step, answers: kept.answers } : null;
  } catch {
    return null;
  }
}

export function keepSetupProgress(progress: SetupProgress) {
  try {
    window.localStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...progress, scope: scope() }));
  } catch {
    // Nowhere to keep it: the account still has the step.
  }
}
