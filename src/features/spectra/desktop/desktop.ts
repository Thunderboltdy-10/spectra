"use client";

import { useSyncExternalStore } from "react";

/**
 * What Spectra for desktop tells its own pages. The app sets it, read-only,
 * before any Spectra page runs; a browser tab never has it.
 */
export type SpectraDesktop = {
  version: string;
  protocol: string;
  platform: string;
  origin: string;
  capabilities: readonly string[];
};

export type DesktopCapability = "window" | "silent-pair" | "sign-in-handoff" | "restart-update" | "overlay";

declare global {
  interface Window {
    spectraDesktop?: SpectraDesktop;
    /** Tauri's own bridge to the app, in the app's windows only. */
    __TAURI_INTERNALS__?: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
    /** This page takes the app's "open this" without reloading (overlay.rs, `open_script`). */
    __spectraDesktopOpens?: boolean;
  }
}

/** Asks the app around this page; refused in a browser, or where the app lacks the command. */
export function desktopInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const tauri = typeof window === "undefined" ? undefined : window.__TAURI_INTERNALS__;
  if (!tauri) return Promise.reject(new Error("Spectra for desktop isn't around this page."));
  return tauri.invoke(command, args) as Promise<T>;
}

function read(): SpectraDesktop | null {
  if (typeof window === "undefined") return null;
  const marker = window.spectraDesktop;
  if (!marker || typeof marker !== "object" || typeof marker.version !== "string") return null;
  return marker;
}

/** The app around this page, or null in an ordinary browser. */
export function spectraDesktop(): SpectraDesktop | null {
  return read();
}

export function desktopCan(capability: DesktopCapability, marker = read()) {
  return Boolean(marker?.capabilities?.includes(capability));
}

const never = () => () => undefined;

/** The app around this page; null on the server and in a browser. */
export function useDesktop(): SpectraDesktop | null {
  return useSyncExternalStore(never, read, () => null);
}
