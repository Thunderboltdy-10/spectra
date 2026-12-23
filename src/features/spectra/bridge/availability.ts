"use client";

import { useSyncExternalStore } from "react";
import { sealedBrowser } from "../devices/this-mac";

/** Safari on a Mac never reaches the app, however it runs: what to use instead. */
export const SAFARI_BRIDGE_REASON =
  "Safari can't reach Spectra for desktop on a Mac. Open Spectra from Applications and use its own window, or use Chrome.";

/*
 * Whether things that live on this computer can be used right now, for every
 * surface that greys them out. BridgeConnection, mounted once with the app,
 * keeps it current so a long list of rows doesn't each poll Bridge.
 */

export type BridgeAvailability =
  /** Not known yet; nothing greys out on a guess. */
  | "checking"
  | "ready"
  /** It's on this computer, and this browser hasn't joined it yet. */
  | "not-connected"
  /** This account has used Bridge, and it isn't answering. */
  | "not-running"
  /** This account has never connected a computer. */
  | "not-installed"
  /** A page inside an assistant can't knock on this computer. Work kept on one still opens, through the hub. */
  | "out-of-reach";

let current: BridgeAvailability = "checking";
const listeners = new Set<() => void>();

export function publishBridgeAvailability(next: BridgeAvailability) {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function useBridgeAvailability() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => current,
    () => "checking" as const,
  );
}

export function bridgeAvailability() {
  return current;
}

/** For code outside React that would otherwise knock on a Bridge that isn't there. */
export function bridgeIsAway() {
  return current === "not-connected" || current === "not-running" || current === "not-installed" || current === "out-of-reach";
}

/** The same sentence for the Devices page itself, where "go to Devices" means nothing. */
export function bridgeUnavailableHere(availability: BridgeAvailability) {
  if (availability !== "ready" && availability !== "checking" && sealedBrowser()) return SAFARI_BRIDGE_REASON;
  if (availability === "not-connected") return "Spectra for desktop isn't connected to this browser yet. Connect it on this page first.";
  if (availability === "not-running") return "Spectra for desktop isn't running on this computer. Open it and this page picks it up.";
  if (availability === "not-installed") return "This needs Spectra for desktop. Get it on this page first.";
  if (availability === "out-of-reach") return "Open Spectra on this computer to do this.";
  return null;
}

/** The sentence on anything greyed out, with where to go next. */
export function bridgeUnavailableReason(availability: BridgeAvailability) {
  if (availability !== "ready" && availability !== "checking" && sealedBrowser()) return SAFARI_BRIDGE_REASON;
  if (availability === "not-connected") return "Spectra for desktop isn't connected to this browser. Go to Computers to connect it.";
  if (availability === "not-running") return "Spectra for desktop isn't running on this computer. Go to Computers to start it.";
  if (availability === "not-installed") return "This needs Spectra for desktop, which isn't installed yet. Go to Computers to get it.";
  if (availability === "out-of-reach") return "Open Spectra on this computer to do this.";
  return null;
}
