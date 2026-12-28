"use client";

import { create } from "zustand";
import { IconButton } from "@/components/ui/icon-button";
import type { OrganizerLocation, RailHandlers } from "./organizer-rail";
import type { TreeNode } from "./tree-client";

/** What the side shows beside what is on screen now: where the person is, and what they hold. */
export type SideDrive = {
  location: OrganizerLocation;
  /** The way down to that place, top first. A place folded away is marked on the folder that holds it. */
  trail: readonly string[];
  /** The branch a drag is over, or "root". */
  dropNodeId?: string | null;
  picked?: ReadonlySet<string>;
  openArtifactId?: string | null;
};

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
  /** Only what the person unfolded; opening a place unfolds nothing. Kept on this device. */
  expanded: ReadonlySet<string>;
  /** The page's say in the side. The last one stands until the next page has its own, so the side never empties between two. */
  drive: SideDrive | null;
};

/** What a press in the side does now. Apart from the state, since a new function draws nothing new. */
export const sideActs: { current: RailHandlers | null } = { current: null };
/** Every place the side has listed, for a page that comes in after it did. */
export const sideNodes = new Map<string, TreeNode>();

const EXPANDED_KEY = "spectra.library.side-open";
const EXPANDED_KEPT = 200;
function keptExpanded(): ReadonlySet<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(EXPANDED_KEY) ?? "[]");
    return new Set(Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export const useLibrarySide = create<LibrarySideState>()(() => ({ open: true, over: false, narrow: false, slot: null, held: false, expanded: keptExpanded(), drive: null }));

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
  try {
    window.localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next].slice(-EXPANDED_KEPT)));
  } catch {
    // Without storage it lasts this visit.
  }
}

const sameSet = (a?: ReadonlySet<string>, b?: ReadonlySet<string>) => a === b || (a?.size === b?.size && [...(a ?? [])].every((id) => b!.has(id)));
const samePlace = (a: OrganizerLocation, b: OrganizerLocation) => JSON.stringify(a) === JSON.stringify(b);

/** The page tells the side where it is. Nothing is drawn again when nothing changed. */
export function driveSide(next: SideDrive) {
  const now = getState().drive;
  if (
    now &&
    samePlace(now.location, next.location) &&
    now.trail.join() === next.trail.join() &&
    now.dropNodeId === next.dropNodeId &&
    now.openArtifactId === next.openArtifactId &&
    sameSet(now.picked, next.picked)
  )
    return;
  setState({ drive: next });
}

/**
 * The row that stands for where the person is: the place itself, or the
 * closest folder above it that is in sight when the way down is folded.
 */
export function shownPlace(trail: readonly string[], expanded: ReadonlySet<string>): string | null {
  for (const id of trail) if (!expanded.has(id)) return id;
  return trail.at(-1) ?? null;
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

