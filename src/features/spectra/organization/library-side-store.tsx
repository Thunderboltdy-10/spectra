"use client";

import { create } from "zustand";
import { IconButton } from "@/components/ui/icon-button";
import type { OrganizerLocation } from "./organizer-rail";
import { expandedAncestorsForPath } from "./tree-model";

/*
 * What the Library's side keeps wherever it is drawn (library-side.tsx), and
 * the button that shows or hides it. Apart from the panel, so the row of tabs
 * over every page doesn't load the Library.
 */

export const OPEN_KEY = "spectra.library.quick-pane";
type LibrarySideState = {
  /** Whether it stands beside the page; kept on this device. */
  open: boolean;
  /** Drawn over a page too narrow to hold both. */
  over: boolean;
  narrow: boolean;
  /** Where it is drawn, while a page of the Library is on screen. */
  slot: HTMLElement | null;
  /** The Library's own list draws the panel itself, with its picking and dragging. */
  held: boolean;
  expanded: ReadonlySet<string>;
};

export const useLibrarySide = create<LibrarySideState>()(() => ({ open: true, over: false, narrow: false, slot: null, held: false, expanded: new Set() }));

const { getState, setState } = useLibrarySide;

export function toggleLibrarySide() {
  const { narrow, open, over } = getState();
  if (narrow) return setState({ over: !over });
  setState({ open: !open });
  try {
    window.localStorage.setItem(OPEN_KEY, open ? "closed" : "open");
  } catch {
    // Without storage it lasts this visit.
  }
}

export function toggleSideFolder(nodeId: string) {
  const next = new Set(getState().expanded);
  if (!next.delete(nodeId)) next.add(nodeId);
  setState({ expanded: next });
}

let shownPlace: string | null = null;
/** Unfolds the way to a place as it is opened. Folded again afterwards, it stays folded. */
export function unfoldTo(place: string, ancestors: readonly { nodeId: string }[]) {
  if (place === shownPlace) return;
  shownPlace = place;
  const ids = expandedAncestorsForPath({ ancestors });
  const { expanded } = getState();
  if (ids.some((id) => !expanded.has(id))) setState({ expanded: new Set([...expanded, ...ids]) });
}

/** A view of the Library pressed while something else filled the page: its list opens on it. */
let askedView: OrganizerLocation | null = null;
export const askLibraryView = (view: OrganizerLocation) => void (askedView = view);
export function takeLibraryView() {
  const view = askedView;
  askedView = null;
  return view;
}

/** Shows or hides the side: at the start of the row over the page, whatever is under it. */
export function LibrarySideToggle({ className }: { className?: string }) {
  const { slot, narrow, over, open } = useLibrarySide();
  if (!slot) return null;
  const shown = narrow ? over : open;
  return <IconButton icon="sidebar" size="compact" tooltipSide="bottom" label={shown ? "Hide the sidebar" : "Show the sidebar"} aria-expanded={shown} data-library-side-toggle="" className={className} onClick={toggleLibrarySide} />;
}

