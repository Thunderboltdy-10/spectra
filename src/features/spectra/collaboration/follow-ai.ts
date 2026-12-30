/**
 * Watching Spectra work.
 *
 * Spectra never touches the person's view on its own. When they press Watch,
 * for one task, the page goes where it goes: this store takes them to the page
 * or artifact it works on, and its cursor (hand/) scrolls and opens the rest.
 * Anything they do themselves hands the page back at once, and Back to Spectra
 * picks the same task up again while it runs.
 *
 * Publishers are the surfaces that know where the AI is: the open artifact
 * reports the exact place, the run feed reports the artifact or page when the
 * work is somewhere closed. Consumers are the shells, which open things.
 * Opens made here are marked, so a shell can tell them from the person's own.
 */

import { useSyncExternalStore } from "react";
import { spectraBus } from "../events";
import type { FollowRoute } from "./follow-navigation";
import { expectLanding, setQuietLandings } from "../anchors/open-anchor";
import type { WorkRegion } from "../anchors/locate";
import { isRunPerforming } from "./performance-stage";
import { committedPerformancesFor, setWatchedRun } from "./committed-performances";
import { isWriting } from "../hand/drafts";
import { __resetLines, clearLine, isInLine, isShowing, pageNow, takeTurn, type TurnContext } from "../hand/line";

export type AiLocation = {
  actorId?: string;
  artifactId: string;
  /** Canonical semantic path of the control being worked, when known. */
  path?: string;
  /** Activity copy, e.g. "Rewriting question 3". */
  note?: string;
  updatedAt: number;
};

export type AiSurfaceLocation = {
  actorId?: string;
  route: FollowRoute;
  target?: string;
  /** What it works on there, by the words on it: a setting's row. */
  highlight?: string;
  /** The day it is on, for the calendar. */
  at?: number;
  note?: string;
  updatedAt: number;
};

const PROGRAMMATIC_OPEN_MS = 1200;

let following = false;
let followedActorId: string | null = null;
/** Whom they were watching until they did something themselves; Back to Spectra picks it up. */
let leftActorId: string | null = null;
let location: AiLocation | null = null;
let surfaceLocation: AiSurfaceLocation | null = null;
const locationsByActor = new Map<string, AiLocation>();
const surfacesByActor = new Map<string, AiSurfaceLocation>();
let lastDispatchedArtifactId: string | null = null;
let lastDispatchedSurfaceKey: string | null = null;
let programmaticOpenAt = 0;
const listeners = new Set<() => void>();

type FollowSnapshot = {
  following: boolean;
  followedActorId: string | null;
  leftActorId: string | null;
  location: AiLocation | null;
  surfaceLocation: AiSurfaceLocation | null;
};
let snapshot: FollowSnapshot = {
  following: false,
  followedActorId: null,
  leftActorId: null,
  location: null,
  surfaceLocation: null,
};

/** Presses an artifact's card before it opens. Set by the app shell; without it, the work just opens. */
let walkToWork: ((actorId: string, artifactId: string) => Promise<void>) | null = null;
export function setWalkToWork(walk: typeof walkToWork): void {
  walkToWork = walk;
}

function emit(): void {
  emitVisible();
}

setQuietLandings((workId) => isFollowingAi() && location?.artifactId === workId);

function dispatchOpen(artifactId: string, region?: WorkRegion, direct = false): void {
  if (
    lastDispatchedArtifactId === artifactId &&
    Date.now() - programmaticOpenAt < PROGRAMMATIC_OPEN_MS
  ) {
    expectLanding(artifactId, region);
    return;
  }
  lastDispatchedArtifactId = artifactId;
  lastDispatchedSurfaceKey = null;
  programmaticOpenAt = Date.now();
  const open = () => {
    programmaticOpenAt = Date.now();
    void spectraBus.command("work.open", { workId: artifactId, surface: "panel", ...(region ? { region } : {}) });
  };
  const actor = followedActorId;
  if (!walkToWork || !actor || direct) return open();
  void walkToWork(actor, artifactId).then(() => {
    if (following && followedActorId === actor && lastDispatchedArtifactId === artifactId) open();
  });
}

function dispatchSurface(location: AiSurfaceLocation): void {
  const key = `${location.route}|${location.target ?? ""}|${location.highlight ?? ""}|${location.at ?? ""}`;
  if (lastDispatchedSurfaceKey === key) return;
  lastDispatchedSurfaceKey = key;
  lastDispatchedArtifactId = null;
  void spectraBus.command("navigation.show", location);
}

/** Where the AI is now: the last place it was, never one it passed on the way. */
function dispatchLatest(work: AiLocation | null | undefined, surface: AiSurfaceLocation | null | undefined): void {
  if (surface && (!work || surface.updatedAt > work.updatedAt)) dispatchSurface(surface);
  else if (work?.artifactId) inTurn(followedActorId ?? undefined, `artifact:${work.artifactId}`, () => dispatchOpen(work.artifactId));
}

function visibleLocation(): AiLocation | null {
  if (followedActorId) return locationsByActor.get(followedActorId) ?? null;
  return location;
}

function visibleSurface(): AiSurfaceLocation | null {
  if (followedActorId) return surfacesByActor.get(followedActorId) ?? null;
  return surfaceLocation;
}

function emitVisible(): void {
  setWatchedRun(following ? followedActorId : null);
  snapshot = {
    following,
    followedActorId,
    leftActorId,
    location: visibleLocation(),
    surfaceLocation: visibleSurface(),
  };
  for (const listener of listeners) listener();
}

/** Tasks that are over. Watching, asked for before a new task has a name, is never about one of these. */
const ended = new Set<string>();
const ENDED_KEPT = 60;
export const hasEnded = (actorId: string | null | undefined): boolean => Boolean(actorId && ended.has(actorId));

/** The most recently published attributed actor that is still at work, if any. */
export function pickFollowAiActorId(): string | null {
  if (followedActorId) return followedActorId;
  let best: { id: string; at: number } | null = null;
  for (const [id, loc] of locationsByActor) {
    if (ended.has(id)) continue;
    if (!best || loc.updatedAt >= best.at) best = { id, at: loc.updatedAt };
  }
  for (const [id, loc] of surfacesByActor) {
    if (ended.has(id)) continue;
    if (!best || loc.updatedAt >= best.at) best = { id, at: loc.updatedAt };
  }
  return best?.id ?? [location?.actorId, surfaceLocation?.actorId].find((id) => id && !ended.has(id)) ?? null;
}

/*
 * Someone watching sees the work in the order it was done, one thing at a
 * time (hand/line.ts). The server is usually ahead: the edit is saved while it
 * is still being written on screen. So going to an artifact is a turn that
 * lasts until what Spectra did there has been seen.
 */
const LOOK_MS = 80;
/** Nothing more happens there for this long before the view goes on. */
const QUIET_MS = 480;
/** Something it opened may take this long to be on screen. */
const OPENING_MS = 10_000;
/** The longest one artifact holds the view. */
const WORK_MS = 120_000;

const isOpen = (artifactId: string) => typeof document !== "undefined" && Boolean(document.querySelector(`.spectra-artifact-studio[data-artifact-id="${artifactId.replace(/["\\]/g, "\\$&")}"]`));

/** Until all that Spectra wrote in an artifact has been shown there. */
export async function untilWritten(actorId: string, artifactId: string, turn: TurnContext): Promise<void> {
  const from = Date.now();
  let quiet = 0;
  while (following && followedActorId === actorId && !turn.over()) {
    const now = Date.now();
    const waiting = committedPerformancesFor(artifactId).length > 0 || isWriting(artifactId);
    const busy = isRunPerforming(actorId) || (waiting && (now - from < OPENING_MS || isOpen(artifactId)));
    if (busy) quiet = 0;
    else quiet ||= now;
    if (quiet && now - quiet >= QUIET_MS) return;
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
}

/** Goes to a place now, or once what comes before it has been shown. */
function inTurn(actorId: string | undefined, page: string, go: () => void): void {
  if (!actorId || !shouldAnnounce(actorId) || pageNow(actorId) === page) return go();
  const artifactId = page.startsWith("artifact:") ? page.slice("artifact:".length) : null;
  // It is on its way there already, and will show all there is.
  if (artifactId && isInLine(actorId, page)) return;
  takeTurn(actorId, {
    page,
    ...(artifactId ? { limitMs: WORK_MS } : {}),
    run: async (turn) => {
      go();
      if (artifactId) await untilWritten(actorId, artifactId, turn);
    },
    dropped: go,
  });
}

function shouldAnnounce(actorId?: string): boolean {
  if (!following) return false;
  if (followedActorId) return Boolean(actorId) && actorId === followedActorId;
  return true;
}

function lockActorIfNeeded(actorId?: string): void {
  if (!following || followedActorId || !actorId) return;
  followedActorId = actorId;
}

export function isFollowingAi(): boolean {
  return following;
}

export function setFollowingAi(next: boolean): void {
  if (following === next) {
    if (!next && leftActorId) {
      leftActorId = null;
      emit();
    }
    return;
  }
  following = next;
  leftActorId = null;
  if (!next) {
    if (followedActorId) clearLine(followedActorId);
    followedActorId = null;
    lastDispatchedArtifactId = null;
    lastDispatchedSurfaceKey = null;
  } else {
    followedActorId = pickFollowAiActorId();
    lastDispatchedArtifactId = null;
    lastDispatchedSurfaceKey = null;
    const actorLocation = followedActorId
      ? (locationsByActor.get(followedActorId) ?? null)
      : hasEnded(location?.actorId) ? null : location;
    const actorSurface = followedActorId
      ? (surfacesByActor.get(followedActorId) ?? null)
      : hasEnded(surfaceLocation?.actorId) ? null : surfaceLocation;
    dispatchLatest(actorLocation, actorSurface);
  }
  emit();
}

/** Watch exactly one AI actor. Passing null disengages. */
export function followAiActor(actorId: string | null): void {
  const normalized = actorId?.trim() || null;
  if (!normalized) {
    setFollowingAi(false);
    return;
  }
  followedActorId = normalized;
  leftActorId = null;
  following = true;
  lastDispatchedArtifactId = null;
  lastDispatchedSurfaceKey = null;
  const actorLocation = locationsByActor.get(normalized);
  const actorSurface = surfacesByActor.get(normalized);
  dispatchLatest(actorLocation, actorSurface);
  emit();
  // Pressed as it ended: what is left of it is seen, and then the page is theirs.
  if (ended.has(normalized)) endFollowedRun(normalized);
}

/** How long the work stays watched after the followed run ends, so its last change is seen landing. */
const SETTLE_MS = 1600;

/** A followed run that ended hands the view back; the user stays where it brought them. */
export function endFollowedRun(runId: string): void {
  ended.add(runId);
  if (ended.size > ENDED_KEPT) ended.delete(ended.values().next().value!);
  if (leftActorId === runId) {
    leftActorId = null;
    emit();
  }
  // Watched from before it had a name, and it did nothing that would have given it one.
  const nameless = followedActorId === null;
  const isIt = () => following && (followedActorId === runId || (nameless && followedActorId === null));
  if (!isIt()) return;
  let quietFrom = Date.now();
  const finish = () => {
    if (!isIt()) return;
    // What it made last may still have to be opened, and then written on screen. Once it is, there is a moment to see all of it.
    if (isRunPerforming(runId) || isShowing(runId)) quietFrom = Date.now();
    if (Date.now() - quietFrom >= SETTLE_MS) setFollowingAi(false);
    else window.setTimeout(finish, 250);
  };

  window.setTimeout(finish, SETTLE_MS);
}

export const getFollowAi = (): Readonly<FollowSnapshot> => snapshot;

export function getFollowedAiActorId(): string | null {
  return followedActorId;
}

/** Where an AI works among the app's pages. Only a watched one takes the page there. */
export function noteAiSurface(update: Omit<AiSurfaceLocation, "updatedAt">, byHand = false): void {
  const next = { ...update, updatedAt: Date.now() };
  const unchanged = surfaceLocation?.route === next.route && surfaceLocation?.target === next.target && surfaceLocation?.highlight === next.highlight && surfaceLocation?.at === next.at && surfaceLocation?.note === next.note && surfaceLocation?.actorId === next.actorId;
  if (unchanged) return;
  lockActorIfNeeded(next.actorId);
  const apply = () => {
    // A move shown later is news then: what it names is happening on screen.
    const shown = { ...next, updatedAt: Math.max(next.updatedAt, Date.now()) };
    surfaceLocation = shown;
    if (shown.actorId) surfacesByActor.set(shown.actorId, shown);
    if (shouldAnnounce(shown.actorId)) dispatchSurface(shown);
    emit();
  };
  if (byHand) apply();
  else inTurn(next.actorId, next.route, apply);
}

export function getAiSurfaceLocation(): AiSurfaceLocation | null {
  return surfaceLocation;
}

/** The person did something themselves: the page is theirs again, and what they did goes through. */
export function disengageFollowAi(): void {
  if (!following) return;
  following = false;
  leftActorId = followedActorId;
  if (followedActorId) clearLine(followedActorId);
  followedActorId = null;
  emit();
}

/** True while an open dispatched by follow mode is still being applied. */
export function isProgrammaticOpen(): boolean {
  return Date.now() - programmaticOpenAt < PROGRAMMATIC_OPEN_MS;
}

/**
 * Publish where the AI is currently operating. When following, a change of
 * artifact opens it; a change of path is left to the open studio, which
 * reveals the exact target itself.
 */
export function noteAiLocation(update: {
  actorId?: string;
  artifactId: string;
  path?: string;
  note?: string;
  /** A place inside the work Spectra asked to show (open_in_spectra): a followed view lands there. */
  region?: WorkRegion;
  /** A mounted studio may refine its target, but cannot pull a run back after
   * the run feed has moved to another work while the next studio loads. */
  refineOnly?: boolean;
  /** Spectra's cursor asks for it, to press something there. */
  byHand?: boolean;
  /** Just made in front of them: it opens by itself. */
  direct?: boolean;
}): void {
  if (!update.artifactId) return;
  if (update.refineOnly && location && location.actorId === update.actorId && location.artifactId !== update.artifactId) return;
  // The studio on screen refines where the hand is in it; that never waits.
  if (update.refineOnly || update.byHand) {
    applyAiLocation(update);
    return;
  }
  lockActorIfNeeded(update.actorId);
  inTurn(update.actorId, `artifact:${update.artifactId}`, () => applyAiLocation(update));
}

function applyAiLocation(update: Parameters<typeof noteAiLocation>[0]): void {
  // Several tasks may be going: what one did last is not where another is.
  const before = update.actorId ? (locationsByActor.get(update.actorId) ?? null) : location;
  const sameArtifact = before?.artifactId === update.artifactId;
  // A coarse publisher (the run feed) names only the artifact; never let it
  // overwrite a precise path and note reported by the open studio.
  const nextLocation: AiLocation = {
    ...(update.actorId ? { actorId: update.actorId } : {}),
    artifactId: update.artifactId,
    ...(update.path !== undefined || !sameArtifact
      ? { path: update.path }
      : before?.path !== undefined
        ? { path: before.path }
        : {}),
    // A bare act from the open editor ("Focused", "Done") says less than the step it is part of.
    ...((update.note !== undefined && !(sameArtifact && before?.note && !update.note.includes(" "))) || !sameArtifact
      ? { note: update.note }
      : before?.note !== undefined
        ? { note: before.note }
        : {}),
    updatedAt: Date.now(),
  };
  // The same work as last time, but a page came in between or the person has only now begun to watch: the view goes to it.
  const cameBack = sameArtifact && !update.refineOnly && lastDispatchedArtifactId !== update.artifactId && shouldAnnounce(update.actorId);
  const samePath = before?.path === nextLocation.path;
  const sameNote = before?.note === nextLocation.note;
  // A live interaction frame is often reconstructed from awareness on every
  // beat. Publishing the same semantic location must be a no-op; otherwise the
  // store re-renders ArtifactStudioEditor, which republishes the location, and
  // React correctly stops the resulting external-store feedback loop.
  if (sameArtifact && !cameBack && samePath && sameNote && before?.actorId === nextLocation.actorId) {
    // Already there: a followed view still moves to the place asked for.
    if (update.region && shouldAnnounce(update.actorId)) expectLanding(update.artifactId, update.region);
    return;
  }
  location = nextLocation;
  if (update.actorId) locationsByActor.set(update.actorId, nextLocation);
  lockActorIfNeeded(update.actorId);
  if (shouldAnnounce(update.actorId)) {
    if (!sameArtifact || cameBack) dispatchOpen(update.artifactId, update.region, update.direct);
    else expectLanding(update.artifactId, update.region);
  }
  emit();
}

export function clearAiLocation(artifactId?: string): void {
  for (const [actorId, actorLocation] of locationsByActor) {
    if (!artifactId || actorLocation.artifactId === artifactId) locationsByActor.delete(actorId);
  }
  if (!artifactId) surfacesByActor.clear();
  if (location && (!artifactId || location.artifactId === artifactId)) location = null;
  if (!artifactId || !location || location.artifactId === artifactId) surfaceLocation = null;
  if (!location && !surfaceLocation) {
    lastDispatchedArtifactId = null;
    lastDispatchedSurfaceKey = null;
  }
  emit();
}

export function getAiLocation(): AiLocation | null {
  return location;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Module-scope subscription for sibling stores (the generalized follow store)
 * that must react when watching starts or stops outside their own API.
 */
export function subscribeFollowAi(listener: () => void): () => void {
  return subscribe(listener);
}

const SERVER_SNAPSHOT: FollowSnapshot = {
  following: false,
  followedActorId: null,
  leftActorId: null,
  location: null,
  surfaceLocation: null,
};

export function useFollowAi(): {
  following: boolean;
  followedActorId: string | null;
  leftActorId: string | null;
  location: AiLocation | null;
  surfaceLocation: AiSurfaceLocation | null;
  setFollowing: (next: boolean) => void;
} {
  const state = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => SERVER_SNAPSHOT,
  );
  return { ...state, setFollowing: setFollowingAi };
}

/** Test-only reset. */
export function __resetFollowAi(): void {
  following = false;
  leftActorId = null;
  walkToWork = null;
  followedActorId = null;
  location = null;
  surfaceLocation = null;
  lastDispatchedArtifactId = null;
  lastDispatchedSurfaceKey = null;
  programmaticOpenAt = 0;
  ended.clear();
  __resetLines();
  locationsByActor.clear();
  surfacesByActor.clear();
  listeners.clear();
  snapshot = { following: false, followedActorId: null, leftActorId: null, location: null, surfaceLocation: null };
}
