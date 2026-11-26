"use client";

import { createContext, useContext } from "react";
import type { BridgePlatform } from "../bridge/client";
import type { useBridgeHealth } from "../bridge/use-bridge";
import type { LocalDeviceRequest } from "./actions";
import type { DeviceView, DevicesModel } from "./devices-model";
import type { HubCloud, HubPlace, HubQueue, HubSummary, QueueRun } from "./hub-model";
import type { SyncBacklog } from "./sync-backlog";
import type { PairingState } from "./pairing";

export const HUB_TABS = ["overview", "activity", "files", "office", "settings"] as const;
export type HubTab = (typeof HUB_TABS)[number];
export const isHubTab = (value: string | null | undefined): value is HubTab => HUB_TABS.includes(value as HubTab);

/** Where a tab opens: a folder in Files, a filter in Activity. */
export type HubFocus = { folder?: string; filter?: "needs" | "next" | "now" | "done"; computer?: string; group?: "workspace" };

/*
 * What every section of the Devices hub reads and does, from the page that
 * owns the state, the confirmations and the status line.
 */
export type Hub = {
  local: ReturnType<typeof useBridgeHealth>;
  model: DevicesModel;
  here: DeviceView | null;
  now: number;
  busy: string | null;
  queue: HubQueue;
  summary: HubSummary;
  cloud: HubCloud | null | undefined;
  backlog: SyncBacklog;
  inks: Map<string, string>;
  places: Map<string, HubPlace>;
  /** This browser has internet. */
  online: boolean;
  isAuthenticated: boolean;
  platform: BridgePlatform;
  downloadUrl: string | null;
  desktop: boolean;
  pairing: PairingState;
  connecting: boolean;
  justPaired: boolean;
  latestVersion: string | null;
  updateMessage?: string;
  closeUpdateMessage: () => void;
  focus: HubFocus;
  /** Runs it and says how it went in the status line; false when it failed. */
  act: (request: LocalDeviceRequest) => Promise<boolean>;
  run: (action: QueueRun) => Promise<boolean>;
  go: (tab: HubTab, focus?: HubFocus) => void;
  connect: () => void;
  cancelPairing: () => void;
  reconnect: () => void;
  /** Safari on a Mac: this browser can't reach Spectra's app, whatever the person does. */
  sealed: boolean;
  /** Says which of the computers this Mac is, or that none is. */
  chooseThisMac?: (id: string | null) => void;
  notify: (message: string | undefined) => void;
  removeDevice: (device: DeviceView) => void;
  /** The OneNote picker: which notebooks sync, and which of their sections and pages. Named, it opens on that one. */
  openNotebooks: (name?: string) => void;
};

export const HubContext = createContext<Hub | null>(null);

export function useHub(): Hub {
  const hub = useContext(HubContext);
  if (!hub) throw new Error("useHub outside the Devices hub");
  return hub;
}
