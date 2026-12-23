"use client";

import { useSyncExternalStore } from "react";
import type { Ability, CloudProvider } from "../connectors/cloud-links";

/*
 * The Connect sheet is one sheet for the whole app (03, "The Connect sheet"):
 * any page opens it here, pre-ticking what it came for (Calendar ticks
 * Calendar, the Library ticks Files). The shell mounts it once.
 */

export const ABILITY_ORDER: readonly Ability[] = ["files", "calendar", "mail", "tasks"];

export type ConnectStep =
  | { step: "providers" }
  | { step: "abilities"; provider: CloudProvider }
  /** Back from the provider: the line draws itself, then nickname, colour and next steps. */
  | { step: "connected"; provider: CloudProvider; connectionId: string };

export type ConnectSheetState = (ConnectStep & { ticked?: readonly Ability[]; returnTo?: string }) | null;

let state: ConnectSheetState = null;
const listeners = new Set<() => void>();

function set(next: ConnectSheetState) {
  state = next;
  for (const listener of listeners) listener();
}

/** Opens the sheet: at the providers, or straight at one provider's switches. */
export function openConnectSheet(input: { provider?: CloudProvider; ticked?: readonly Ability[]; returnTo?: string }) {
  set(input.provider ? { step: "abilities", provider: input.provider, ticked: input.ticked, returnTo: input.returnTo } : { step: "providers", ticked: input.ticked, returnTo: input.returnTo });
}

export function showConnected(provider: CloudProvider, connectionId: string) {
  set({ step: "connected", provider, connectionId });
}

/**
 * The Add sheet on a page without its own (Connections): on one computer or
 * account (`sourceKey`, a row's Add), or anywhere (the page's own Add).
 */
export type Bringing = { sourceKey?: string };
let bringing: Bringing | null = null;
const bringListeners = new Set<() => void>();
export function bringFrom(request: Bringing | null) {
  bringing = request;
  for (const listener of bringListeners) listener();
}
export function useBringing() {
  return useSyncExternalStore(
    (listener) => {
      bringListeners.add(listener);
      return () => bringListeners.delete(listener);
    },
    () => bringing,
    () => null,
  );
}

export function closeConnectSheet() {
  set(null);
}

export function useConnectSheet() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => null,
  );
}
