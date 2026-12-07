"use client";

import { useSyncExternalStore } from "react";
import { spectraDesktop } from "../desktop/desktop";
import { connectHref, type Ability, type CloudProvider } from "./cloud-links";

/*
 * Leaving for a provider's sign-in. In a browser the page goes there and comes
 * back with `?connector=…`. In the desktop app the provider opens in the
 * person's own browser and this window stays: it watches the sign-in's
 * outcome (connectorSignIns:outcome) under a random word, for as long as a
 * sign-in lasts, and answers the same way when it ends.
 */

const SIGN_IN_MS = 10 * 60_000;

export type PendingSignIn = { provider: CloudProvider; watch: string; again: boolean; startedAt: number };

let pending: PendingSignIn | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: PendingSignIn | null) {
  pending = next;
  if (expiry) clearTimeout(expiry);
  expiry = next ? setTimeout(() => set(null), SIGN_IN_MS) : undefined;
  for (const listener of listeners) listener();
}

export function clearPendingSignIn() {
  set(null);
}

export function usePendingSignIn() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
    () => null,
  );
}

function newWatch() {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Goes to the provider's sign-in for `provider`, coming back to `returnTo`. */
export function startConnect(
  provider: CloudProvider,
  returnTo: string,
  options: { abilities?: readonly Ability[]; connectionId?: string; browse?: boolean } = {},
) {
  // In the desktop app the sign-in finishes in the system browser: the app watches for it to land.
  const watch = spectraDesktop() ? newWatch() : null;
  if (watch) set({ provider, watch, again: Boolean(options.connectionId), startedAt: Date.now() });
  window.location.assign(connectHref(provider, returnTo, options) + (watch ? `&watch=${watch}` : ""));
}
