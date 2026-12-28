"use client";

import { SPECTRA_TARGET_ATTRIBUTES, spectraTargetSelector } from "@/components/ui/spectra-targets";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  AppChoreographyCoordinator,
  appSurfaceFromPathname,
  arbitrateAppSurface,
  type AppChoreographyRequest,
  type AppChoreographyEntry,
  type AppChoreographyDecision,
  type AppSurface,
  type AppViewportSnapshot,
} from "./app-choreography";
import {
  disengageFollowAi,
  getFollowedAiActorId,
  isFollowingAi,
  setFollowingAi,
  setHandIsBusy,
  setWalkToWork,
  subscribeFollowAi,
} from "./follow-ai";
import { disengageFollow, isFollowing, isProgrammaticFollowOpen } from "./follow";
import { toast } from "@/components/ui/toast";
import { spectraBus } from "../events";
import type { SpectraCommandOutcome } from "../events/contracts";
import { announceManualViewportInteraction } from "../viewport-readiness";
import { getRunLedger } from "./run-ledger";
import { handOf, handOut, setWatchedHand } from "../hand/hand";
import { endHand, handIsActing, handIsBusy, walkToCard } from "../hand/play";
import { placeOf } from "../hand/place";
import { startSettingsObservationClient } from "./settings-observation-client";
import { startFollowNavigation } from "./follow-navigation";

let coordinator = new AppChoreographyCoordinator();
let claimTicker: number | null = null;

/**
 * Spectra's cursor goes to a control and presses it, and lets go when the
 * returned release is called. It only shows the press: it cannot navigate,
 * focus, change the control or acknowledge a save.
 */
export function presentAppControl(actorId: string, operationId: string, element: HTMLElement): () => void {
  const hand = handOf(actorId);
  void hand.aim(operationId, placeOf(element)).then((reached) => {
    if (reached === "there") void hand.press();
  });
  return () => handOut(actorId)?.rest();
}

export type AppPerformanceContext = {
  signal: AbortSignal;
  /** Read at every control boundary; never cache visibility for a whole edit. */
  decision: () => AppChoreographyDecision;
  /** Acknowledge actual progress and renew the local claim before the next step. */
  checkpoint: () => boolean;
  /** Bound a pending server acknowledgement without pretending it is progress. */
  holdUntil: (deadline: number) => boolean;
};

type PendingPerformance = {
  entry: AppChoreographyEntry;
  execute: (context: AppPerformanceContext) => void | Promise<void>;
  abort: AbortController;
  started: boolean;
  targets?: ReturnType<typeof observeAppTargets>;
};
const pendingPerformances = new Map<string, PendingPerformance>();
let stopObservingCoordinator = coordinator.subscribe(reconcilePerformances);

function performanceKey(request: Pick<AppChoreographyRequest, "actorId" | "operationId">): string {
  return JSON.stringify([request.actorId, request.operationId]);
}

function reconcilePerformances(): void {
  for (const [key, pending] of pendingPerformances) {
    const { entry, abort } = pending;
    if (entry.status === "cancelled" || entry.status === "failed" || entry.status === "completed") {
      pendingPerformances.delete(key);
      pending.targets?.dispose();
      abort.abort();
      continue;
    }
    if (pending.started || entry.status !== "performing") continue;
    pending.started = true;
    pending.targets = observeAppTargets(entry.targetKey);
    // Defer until enqueue has returned; synchronous callbacks cannot reorder the queue.
    void Promise.resolve().then(async () => {
      if (abort.signal.aborted) return;
      try {
        await pending.execute({
          signal: abort.signal,
          decision: () => arbitrateAppSurface(entry.target, currentViewportSnapshot(entry.actorId, entry, pending.targets?.read())),
          checkpoint: () => !abort.signal.aborted && coordinator.renewClaim(entry.actorId, entry.operationId),
          holdUntil: (deadline) => !abort.signal.aborted && coordinator.holdClaimUntil(entry.actorId, entry.operationId, deadline),
        });
        if (!abort.signal.aborted && pendingPerformances.get(key) === pending)
          coordinator.complete(entry.actorId, entry.operationId);
      } catch (error) {
        if (!abort.signal.aborted && pendingPerformances.get(key) === pending)
          coordinator.fail(entry.actorId, entry.operationId, error instanceof Error ? error.message : "The local performer failed.");
      }
    });
  }
}

export function getAppChoreographyCoordinator(): AppChoreographyCoordinator {
  return coordinator;
}

export function currentViewportSnapshot(
  actorId?: string,
  target?: Pick<AppChoreographyRequest, "target" | "targetKey">,
  candidates?: readonly HTMLElement[],
): AppViewportSnapshot {
  const pathname =
    typeof window === "undefined" ? "/workspace" : window.location.pathname;
  const surface = appSurfaceFromPathname(pathname);
  const visible: AppSurface[] = [surface];
  if ((!target || target.target === "artifact") && typeof document !== "undefined") {
    const studioSelector = "[data-spectra-artifact-studio], [data-spectra-studio]";
    const studioOpen = candidates
      ? candidates.some((candidate) => candidate.closest(studioSelector))
      : document.querySelector(studioSelector);
    if (studioOpen && !visible.includes("artifact")) visible.push("artifact");
  }
  return {
    visibleSurfaces: visible,
    focusedSurface: surface,
    followingActor: isFollowingAi(),
    followedActorId: getFollowedAiActorId(),
    ...(actorId ? { actorId } : {}),
    ...(target ? { targetVisible: visible.includes(target.target) && isAppTargetVisible(target.targetKey, candidates) } : {}),
  };
}

/** The kit's attributes (07, "Targets come from the kit"): commands and fields, sections, objects. */
const APP_TARGET_ATTRIBUTES = SPECTRA_TARGET_ATTRIBUTES;
const appTargetSelector = spectraTargetSelector;

function findAppTargets(targetKey?: string): HTMLElement[] {
  if (!targetKey || typeof document === "undefined") return [];
  return Array.from(document.querySelectorAll<HTMLElement>(appTargetSelector(targetKey)));
}

/** Cache target identity for one active performance, not its visibility. Text,
 * scroll and style changes need fresh geometry but not another document scan. */
function observeAppTargets(targetKey?: string) {
  let candidates: HTMLElement[] = [];
  let dirty = true;
  let disposed = false;
  const selector = targetKey ? appTargetSelector(targetKey) : null;
  const invalidate = (records: MutationRecord[]) => {
    if (dirty) return;
    if (candidates.some((candidate) => !candidate.isConnected)) { dirty = true; return; }
    for (const record of records) {
      if (record.type === "attributes" && record.target instanceof HTMLElement &&
        (candidates.includes(record.target) || (selector && record.target.matches(selector)))) {
        dirty = true;
        return;
      }
      for (const node of record.addedNodes) {
        if (selector && node instanceof Element && (node.matches(selector) || node.querySelector(selector))) {
          dirty = true;
          return;
        }
      }
    }
  };
  const observer = selector && typeof MutationObserver !== "undefined" && typeof document !== "undefined"
    ? new MutationObserver(invalidate) : null;
  observer?.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: APP_TARGET_ATTRIBUTES });
  return {
    read(): readonly HTMLElement[] {
      if (disposed) return [];
      if (observer) invalidate(observer.takeRecords());
      if (dirty) { candidates = findAppTargets(targetKey); dirty = false; }
      return candidates;
    },
    dispose() {
      disposed = true;
      observer?.disconnect();
      candidates = [];
    },
  };
}

function isAppTargetVisible(targetKey?: string, resolved?: readonly HTMLElement[]): boolean {
  if (!targetKey || typeof document === "undefined") return false;
  if (document.visibilityState === "hidden") return false;
  const candidates = resolved ?? findAppTargets(targetKey);
  for (const element of candidates) {
    if (!element.isConnected) continue;
    const rect = element.getBoundingClientRect();
    let left = Math.max(0, rect.left), top = Math.max(0, rect.top);
    let right = Math.min(window.innerWidth, rect.right), bottom = Math.min(window.innerHeight, rect.bottom);
    let hidden = false;
    for (let parent: HTMLElement | null = element; parent; parent = parent.parentElement) {
      const style = window.getComputedStyle(parent);
      if (parent.hidden || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        hidden = true;
        break;
      }
      if (parent === element) continue;
      const clipsX = /(hidden|clip|auto|scroll)/.test(style.overflowX || style.overflow);
      const clipsY = /(hidden|clip|auto|scroll)/.test(style.overflowY || style.overflow);
      if (!clipsX && !clipsY) continue;
      const clip = parent.getBoundingClientRect();
      if (clipsX) {
        left = Math.max(left, clip.left); right = Math.min(right, clip.right);
      }
      if (clipsY) {
        top = Math.max(top, clip.top); bottom = Math.min(bottom, clip.bottom);
      }
    }
    if (!hidden && right > left && bottom > top) return true;
  }
  return false;
}

/** Execute a prepared local performance. Completion acknowledges this callback,
 * not a canonical write. The callback must honor cancellation at control
 * boundaries; server authority and durable receipts remain independent. */
export function performAppChoreography(
  request: AppChoreographyRequest,
  execute: PendingPerformance["execute"],
): ReturnType<AppChoreographyCoordinator["enqueue"]> {
  const entry = coordinator.enqueue(request);
  const key = performanceKey(request);
  if (!pendingPerformances.has(key)) {
    pendingPerformances.set(key, { entry, execute, abort: new AbortController(), started: false });
    reconcilePerformances();
  }
  return entry;
}

export function isFollowControlEvent(event: Event): boolean {
  const target = event.target;
  return (
    target instanceof Element &&
    Boolean(target.closest("[data-spectra-follow-control]"))
  );
}

export function startAppChoreographyMaintenance(): () => void {
  if (typeof window === "undefined") return () => undefined;
  let stopped = false;
  if (claimTicker !== null) window.clearInterval(claimTicker);
  claimTicker = window.setInterval(() => {
    coordinator.expireClaims();
  }, 1_000);
  const onInput = (event: Event) => {
    if (handIsActing() || isFollowControlEvent(event)) return;
    if (isFollowingAi()) {
      // Watching is Spectra's turn with the page. The first thing they do themselves ends it, and does what it does.
      if (event instanceof KeyboardEvent && ["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      if (event.type !== "keydown" && event.target instanceof Element && event.target.closest("[data-island]")) return;
      disengageFollowAi();
    }
    if (isProgrammaticFollowOpen()) return;
    // Following a person is not handing the page back: pressing, scrolling, selecting and reading all go on.
    // Only what would take the page away from them (leaving it, editing under their hands) is held.
    if (isFollowing()) return;
    const interaction = event.type === "pointerdown"
      ? "pointer"
      : event.type === "wheel"
        ? "wheel"
        : "keyboard";
    const target = event.target instanceof Element
      ? event.target.closest<HTMLElement>("[data-spectra-studio], [data-spectra-artifact-studio]")
      : null;
    announceManualViewportInteraction({
      surface: appSurfaceFromPathname(window.location.pathname),
      interaction,
      ...(target?.dataset.spectraStudio || target?.dataset.spectraArtifactStudio
        ? { targetId: target.dataset.spectraStudio ?? target.dataset.spectraArtifactStudio }
        : {}),
    });
    disengageFollow("user_input");
  };
  const stopWatchingHand = subscribeFollowAi(() => setWatchedHand(isFollowingAi() ? getFollowedAiActorId() : null));
  setWalkToWork(walkToCard);
  setHandIsBusy(handIsBusy);
  const removeStopFollowing = spectraBus.handle("follow.stopRequested", () => {
    setFollowingAi(false);
    disengageFollow("explicit");
    return {
      status: "completed",
      message: "Stopped watching. The work goes on.",
    } satisfies SpectraCommandOutcome;
  });
  const removeRunChanged = spectraBus.on("run.changed", ({ runId }) => {
    const phase = getRunLedger(runId)?.phase;
    if (phase === "completed" || phase === "partial" || phase === "failed" || phase === "cancelled")
      releaseChoreographyActor(runId);
  });
  const following = () => isFollowing() && !isFollowingAi();
  const holdNotice = () =>
    toast.info("You're following someone", {
      id: "follow:held",
      description: "Stop following to move around or edit.",
      action: { label: "Stop following", onClick: () => disengageFollow("explicit") },
    });
  // Leaving the page while following: the link is held, with the way out offered.
  const onClick = (event: MouseEvent) => {
    if (!following() || isFollowControlEvent(event) || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest("[data-island], [data-side-panel], [role='dialog'], [role='menu']")) return;
    const link = target.closest<HTMLElement>("a[href], [data-rail-destination], [data-nav-link]");
    if (!link) return;
    if (link instanceof HTMLAnchorElement && (link.target === "_blank" || link.getAttribute("href")?.startsWith("#"))) return;
    event.preventDefault();
    event.stopPropagation();
    holdNotice();
  };
  // Editing under the hands of whoever is followed: typing, pasting and dropping into the work wait.
  const onBeforeInput = (event: Event) => {
    if (!following()) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest("[data-spectra-studio], [data-spectra-artifact-studio]")) return;
    event.preventDefault();
    holdNotice();
  };
  window.addEventListener("click", onClick, true);
  window.addEventListener("beforeinput", onBeforeInput, true);
  window.addEventListener("pointerdown", onInput, true);
  window.addEventListener("keydown", onInput, true);
  window.addEventListener("wheel", onInput, {
    capture: true,
    passive: true,
  });
  return () => {
    if (stopped) return;
    stopped = true;
    if (claimTicker !== null) {
      window.clearInterval(claimTicker);
      claimTicker = null;
    }
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("beforeinput", onBeforeInput, true);
    window.removeEventListener("pointerdown", onInput, true);
    window.removeEventListener("keydown", onInput, true);
    window.removeEventListener("wheel", onInput, true);
    removeStopFollowing();
    stopWatchingHand();
    setWatchedHand(null);
    setWalkToWork(null);
    setHandIsBusy(null);
    removeRunChanged();
    cancelLocalPerformances();
  };
}

/** Test-only reset. */
export function __resetAppChoreographyHost(): void {
  cancelLocalPerformances();
  stopObservingCoordinator();
  coordinator = new AppChoreographyCoordinator();
  stopObservingCoordinator = coordinator.subscribe(reconcilePerformances);
}

function cancelLocalPerformances(): void {
  // Abort all callbacks first, so cancelling one actor cannot start another
  // queued callback during teardown. This never stops durable server work.
  for (const pending of pendingPerformances.values()) {
    pending.abort.abort();
    pending.targets?.dispose();
  }
  pendingPerformances.clear();
  for (const actorId of new Set(coordinator.snapshot().map((entry) => entry.actorId))) coordinator.cancel(actorId);
}

/** Release one terminal run without cancelling another actor or durable work. */
export function releaseChoreographyActor(actorId: string): void {
  for (const [key, pending] of pendingPerformances) {
    if (pending.entry.actorId !== actorId) continue;
    pending.abort.abort();
    pending.targets?.dispose();
    pendingPerformances.delete(key);
  }
  coordinator.cancel(actorId);
  endHand(actorId);
}

/** The app shell's one mount: whose turn it is with the page, and going where Spectra works for someone watching. */
export function AppChoreographyMount() {
  const router = useRouter();
  useEffect(() => startAppChoreographyMaintenance(), []);
  useEffect(() => startSettingsObservationClient(), []);
  // Spectra shows a destination on every page through the client router.
  useEffect(() => startFollowNavigation((href) => router.push(href)), [router]);
  return null;
}
