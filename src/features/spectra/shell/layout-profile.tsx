"use client";

import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";

/*
 * Spectra is one app, arranged for the place it is in, as a phone arranges a
 * page for standing up or lying down. A profile says how things are laid out,
 * how close they sit and what is shown, never what they do. A component asks
 * the profile and never which host it is in.
 */

export type LayoutProfile = {
  place: "page" | "side" | "host-panel" | "host-inline";
  /** Whether the destinations are beside the page. */
  rail: "side" | "none";
  density: "regular" | "compact";
  /** Whether Spectra answers here itself, from the island. */
  island: boolean;
  /** Whether the window is Spectra's: its desk, sounds, banners, setup and the computer's Bridge belong to it. */
  ownWindow: boolean;
};

export const LAYOUT_PROFILES = {
  page: { place: "page", rail: "side", density: "regular", island: true, ownWindow: true },
  side: { place: "side", rail: "none", density: "compact", island: true, ownWindow: true },
  "host-panel": { place: "host-panel", rail: "side", density: "regular", island: false, ownWindow: false },
  "host-inline": { place: "host-inline", rail: "none", density: "compact", island: false, ownWindow: false },
} as const satisfies Record<LayoutProfile["place"], LayoutProfile>;

const Profile = createContext<LayoutProfile>(LAYOUT_PROFILES.page);

export const useLayoutProfile = () => useContext(Profile);

/** Arranges what is inside for a place. The place that fills the window also tells the page's styles. */
export function LayoutPlace({ place, window: whole = false, children }: { place: LayoutProfile["place"]; window?: boolean; children: ReactNode }) {
  const { rail, density } = LAYOUT_PROFILES[place];
  useLayoutEffect(() => {
    if (!whole) return;
    const root = document.documentElement.dataset;
    root.spectraPlace = place;
    root.spectraRail = rail;
    root.spectraDensity = density;
    return () => {
      delete root.spectraPlace;
      delete root.spectraRail;
      delete root.spectraDensity;
    };
  }, [density, place, rail, whole]);
  return <Profile.Provider value={LAYOUT_PROFILES[place]}>{children}</Profile.Provider>;
}
