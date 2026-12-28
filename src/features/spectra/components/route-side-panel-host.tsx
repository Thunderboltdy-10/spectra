"use client";

import { ArtifactStudio } from "./artifact-studio-part";
import { usePathname } from "next/navigation";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { type ComponentProps, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/toast";
import { showRetryToast } from "@/components/ui/retry-toast";
import { describeFailure } from "@/components/ui/truthful-state";
import {
  getSpectraArtifact,
  getSpectraRunDetail,
  getSpectraThread,
  postSpectra,
  type SpectraArtifact,
} from "../data/api";
import { createApplicationCommandDispatcher } from "../commands/application-dispatcher";
import { fullInWork } from "../work-units/open-work";
import { spectraBus, type SpectraCommands, type SpectraCommandOutcome } from "../events";
import { requestViewportAction } from "../viewport-readiness";
import { useSpectraPreferences } from "../settings/preference-store";
import {
  readSharedWorkbenchSession,
  transferSideSessionToLibrary,
  writeSharedWorkbenchSession,
} from "../workbench";
import { usePanes } from "../panes/pane-store";
import { useSetupScene } from "../onboarding/setup-scene";
import { artifactSeed, closePaneTab, leaveBeside, setSideHostReady, threadSeed } from "../panes/pane-drop";
import { frontBeside, tabsBeside } from "../panes/pane-model";
import { BesideRail } from "../panes/beside-rail";
import { SidePagePanel, SideToggle, SideTabRow } from "../panes/side-tab-row";
import { presentArtifact } from "../artifacts/presentation";
import { launchFrom, useLifeLanding } from "../life/use-life";
import { threadName } from "../threads/threads-model";
import { LiveThreadPanel } from "./live-thread-panel";
import { useIslandExchange } from "../island/engine";
import { rememberFullViewOrigin, requestFullView } from "./full-view-origin";
import { createLatestStudioLoad } from "./latest-studio-load";
import { expectLanding } from "../anchors/open-anchor";
import {
  useArtifactStudioState,
} from "./artifact-studio-shell";
import { workspaceHref } from "../pages/shell-location";
import { carriedSplitWorkId } from "./carried-work";
import { pageOf } from "./page-sides";
import { isPhone, usePhone } from "../shell/phone";
import { threadHref } from "../chat/home-routes";
import { settingsHref } from "../app-map";

/**
 * Routes that already own `useArtifactStudioState` + `ArtifactStudio` (Home,
 * the Library shell, Agents) must not mount a second studio here. Two studios
 * on one page load two Yjs copies and stall the first paint.
 */
const ROUTE_SIDE_PANEL_PREFIXES = [
  "/agents",
  "/school",
  "/calendar",
  "/connections",
  "/devices",
  "/analytics",
  "/profile",
  "/settings",
  "/managebac",
  "/admin",
  "/superadmin",
];

/**
 * Pages whose own studio holds the artifacts (the Library, a workspace): the
 * Side there carries only the threads, the same row of tabs as everywhere else.
 */
const THREAD_SIDE_PREFIXES = ["/library", "/workspace"];

type ConversationTarget = string | SpectraCommands["run.openConversation"];

/** A thread beside the page streams as the island's own card does; only its panel is redrawn for each word. */
function StreamingThreadPanel(props: Omit<ComponentProps<typeof LiveThreadPanel>, "liveExchange">) {
  const liveExchange = useIslandExchange((exchange) => exchange.threadId === props.threadId);
  return <LiveThreadPanel {...props} liveExchange={liveExchange} />;
}

/** Runs once the page is drawn and the browser has a moment, soon in any case; returns how to call it off. */
function whenPageIsUp(run: () => void) {
  if (typeof window.requestIdleCallback !== "function") {
    const timer = window.setTimeout(run, 200);
    return () => window.clearTimeout(timer);
  }
  const handle = window.requestIdleCallback(run, { timeout: 300 });
  return () => window.cancelIdleCallback(handle);
}

export function RouteSidePanelHost() {
  const pathname = usePathname();
  // Going about inside one page (its tabs, its sections) leaves its Side alone.
  const page = pageOf(pathname);
  const router = useRouter();
  const { preferences, replace: replacePreferences } = useSpectraPreferences();
  const eligible = ROUTE_SIDE_PANEL_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  const threadsOnly = !eligible && THREAD_SIDE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  // A phone shows one thing at a time: what would open beside opens as its own page.
  const phone = usePhone();
  // Setup stands beside the page itself: what was open beside it waits.
  const { on: settingUp } = useSetupScene();
  const tucked = usePanes((state) => state.sideTucked) || phone || settingUp;
  const [work, setWork] = useState<SpectraArtifact | null>(null);
  /* Side's tabs (01, "Panes and tabs") are kept with Main's, per device: the
     one in front shows, and threads stay mounted so each keeps its scroll and its
     draft. An artifact is loaded as its tab comes forward. */
  const allTabs = usePanes((state) => state.side);
  const sideActive = usePanes((state) => state.sideActive);
  const ownPage = usePanes((state) => state.page);
  const sideTabs = useMemo(() => tabsBeside(allTabs, ownPage), [allTabs, ownPage]);
  const activeTab = frontBeside({ side: allTabs, sideActive }, ownPage);
  const threadTabs = useMemo(() => sideTabs.filter((tab) => tab.kind === "thread"), [sideTabs]);
  const pageTabs = useMemo(() => sideTabs.filter((tab) => tab.kind === "page"), [sideTabs]);
  const thread = activeTab?.kind === "thread" ? activeTab : null;
  // How wide the work and the thread sit beside the page is kept across pages and reloads.
  const [workWidth, setWorkWidth] = useKeptWidth("work", 620);
  const [threadWidth, setThreadWidth] = useKeptWidth("thread", 480);
  const [workLoad] = useState(() => createLatestStudioLoad(
    (workId, signal) => getSpectraArtifact(workId, { signal }),
  ));
  const [threadLoad] = useState(() => createLatestStudioLoad(
    async (target: ConversationTarget, signal) => {
      const threadId = typeof target === "string"
        ? target.trim()
        : target.threadId?.trim() || (await getSpectraRunDetail(target.runId)).run.threadId;
      signal.throwIfAborted();
      if (!threadId) throw new Error("This run no longer has an available conversation.");
      return getSpectraThread(threadId);
    },
    (target) => typeof target === "string" ? target.trim() : target.threadId?.trim() || target.runId,
  ));
  const artifacts = useMemo(() => (work ? [work] : []), [work]);
  const studio = useArtifactStudioState("spectra.route.studio", artifacts);
  const { openSplit, closeStudio, activateTab, setDirty } = studio;

  const stopRestore = useRef<(() => void) | null>(null);
  const openWork = useCallback(
    async (workId: string, restoring = false) => {
      // Something chosen now goes before the one that was waiting to open again.
      stopRestore.current?.();
      const result = await workLoad.load(workId);
      if (!result) return;
      // An agent has a page of its own (who it is beside Try it), so it opens
      // there from anywhere rather than as a studio beside this page.
      if (result.artifact.blueprintKey === "agent") {
        if (!restoring) router.push(`/agents/${encodeURIComponent(result.artifact._id)}`);
        return;
      }
      setWork(result.artifact);
      const { sideTucked, tuckSide } = usePanes.getState();
      usePanes.getState().open("side", artifactSeed(result.artifact._id, result.artifact.title, presentArtifact(result.artifact).glyph));
      if (restoring && sideTucked) tuckSide(true);
      openSplit(result.artifact);
    },
    [openSplit, router, workLoad],
  );
  const loadWork = useCallback(
    async (workId: string, failureToastId?: string | number, restoring = false) => {
      try {
        await openWork(workId, restoring);
        if (failureToastId !== undefined) toast.dismiss(failureToastId);
      } catch (error) {
        const failure = describeFailure(error, {
          fallback: "This artifact could not be opened. Check your connection, then try again.",
        });
        showRetryToast(failure.message, (id) => loadWork(workId, id), {
          id: failureToastId,
          description: `Reference ${failure.reference}`,
          label: "Try again",
        });
      }
    },
    [openWork],
  );
  const openThread = useCallback(async (target: ConversationTarget) => {
    const result = await threadLoad.load(target);
    if (!result) return false;
    if (isPhone()) {
      router.push(threadHref(result.thread._id));
      return true;
    }
    usePanes.getState().open("side", threadSeed(result.thread._id, threadName(result.thread)));
    return true;
  }, [router, threadLoad]);
  const loadThread = useCallback(
    async (
      target: ConversationTarget,
      failureToastId?: string | number,
    ): Promise<SpectraCommandOutcome> => {
      try {
        const opened = await openThread(target);
        if (failureToastId !== undefined) toast.dismiss(failureToastId);
        return opened
          ? { status: "completed", message: "Conversation opened." }
          : { status: "failed", message: "This conversation open was cancelled." };
      } catch (error) {
        const failure = describeFailure(error, {
          fallback: "This conversation could not be opened. Check your connection, then try again.",
        });
        showRetryToast(failure.message, async (id) => { await loadThread(target, id); }, {
          id: failureToastId,
          description: `Reference ${failure.reference}`,
          label: "Try again",
        });
        return { status: "failed", message: failure.message };
      }
    },
    [openThread],
  );

  // Arriving on a page with a Side: the artifact kept in Side's tabs (or one carried back from its full view) opens again.
  const hydrated = usePanes((state) => state.hydrated);
  // The Side reads the kept tabs itself, so it never waits on Main's row to mount.
  useLayoutEffect(() => usePanes.getState().hydrate(), []);
  useEffect(() => {
    if (!eligible || !hydrated || phone) return;
    setSideHostReady(true);
    const carried = carriedSplitWorkId();
    const panes = usePanes.getState();
    // Only what was in front here as it was left: something closed stays closed.
    const kept = frontBeside(panes);
    if (carried) void loadWork(carried, undefined, true);
    // One kept from before waits for the page itself: opening a long artifact first would hold up the whole app.
    else if (kept?.kind === "artifact")
      stopRestore.current = whenPageIsUp(() => {
        const now = usePanes.getState();
        if (frontBeside(now)?.id === kept.id) void loadWork(kept.ref, undefined, true);
      });
    return () => {
      stopRestore.current?.();
      setSideHostReady(false);
      workLoad.cancel();
      threadLoad.cancel();
    };
  }, [eligible, hydrated, loadWork, page, phone, threadLoad, workLoad]);

  // Its tab closed from the row (or moved to Main): the artifact leaves the Side.
  const workTabOpen = sideTabs.some((tab) => tab.kind === "artifact" && tab.ref === work?._id);
  useEffect(() => {
    if (!work || workTabOpen || activeTab?.kind === "artifact") return;
    workLoad.cancel();
    closeStudio();
    setWork(null);
  }, [activeTab?.kind, closeStudio, work, workLoad, workTabOpen]);

  const sideSession = useMemo(
    () => ({
      version: 1 as const,
      routeKey: pathname,
      workId: work?._id,
      threadId: thread?.ref,
      updatedAt: Date.now(),
    }),
    [pathname, thread?.ref, work?._id],
  );

  const fullscreen = useCallback(
    (workId: string) => {
      workLoad.cancel();
      const shared = readSharedWorkbenchSession(window.localStorage);
      writeSharedWorkbenchSession(
        window.localStorage,
        transferSideSessionToLibrary(shared, { ...sideSession, workId }),
      );
      rememberFullViewOrigin(workId, `${window.location.pathname}${window.location.search}`);
      requestFullView(workId);
      router.push(`/library/${encodeURIComponent(workId)}`);
    },
    [router, sideSession, workLoad],
  );

  const applicationCommandDispatcher = useMemo(
    () =>
      createApplicationCommandDispatcher({
        openArtifact: (artifactId, surface) =>
          requestViewportAction({
            targetId: artifactId,
            view: "artifact",
            navigate: () =>
              surface === "full" || isPhone() ? fullscreen(artifactId) : loadWork(artifactId),
          }),
        navigate: (destination, targetId) => {
          if (destination === "library") {
            router.push(
              targetId
                ? `/library/${encodeURIComponent(targetId)}`
                : "/library",
            );
          } else if (destination === "calendar") {
            router.push("/calendar");
          } else if (destination === "settings") {
            router.push(settingsHref(targetId));
          } else {
            router.push(workspaceHref(targetId));
          }
        },
        openThread: (threadId) =>
          requestViewportAction({
            targetId: threadId,
            view: "conversation",
            navigate: async () => {
              const outcome = await loadThread(threadId);
              if (outcome.status === "failed") throw new Error(outcome.message);
            },
          }),
        addComment: ({ artifactId, body, regionId }) => postSpectra({
          action: "createArtifactComment",
          artifactId,
          commentBody: body,
          regionId: regionId ?? "artifact:structure",
          fallbackExcerpt: regionId ?? "artifact structure",
        }),
        preferences,
        replacePreferences,
      }),
    [fullscreen, loadThread, loadWork, preferences, replacePreferences, router],
  );

  useEffect(() => {
    if (!eligible) return;
    const removeWork = spectraBus.handle("work.open", (command) => {
      expectLanding(command.workId, command.region);
      // Already open full here: it stays full, and only lands on the place asked for.
      const fullHere = window.location.pathname === `/library/${encodeURIComponent(command.workId)}`;
      if (fullHere) return;
      if (command.surface === "full" || isPhone()) {
        fullscreen(command.workId);
        return;
      }
      void loadWork(command.workId);
    });
    const removeThread = spectraBus.handle("run.openConversation", loadThread);
    return () => {
      removeWork();
      removeThread();
    };
  }, [eligible, fullscreen, loadThread, loadWork]);

  // The island rests as the reply bar of the thread open here.
  const showsWork = Boolean(work) && activeTab?.kind === "artifact";
  const showsThread = Boolean(thread);
  const showsPage = activeTab?.kind === "page" ? activeTab : null;
  const sideThreadId = (eligible || threadsOnly) && !tucked && showsThread ? thread?.ref ?? null : null;
  const sideThreadTitle = thread?.title ?? "";
  useEffect(() => {
    spectraBus.setQuery("side.thread", sideThreadId ? { threadId: sideThreadId, title: sideThreadTitle } : null);
    return () => spectraBus.setQuery("side.thread", null);
  }, [sideThreadId, sideThreadTitle]);

  // A page's collapsible panel tucks away while this holds the Side.
  const sideKind = tucked || !(eligible || threadsOnly) ? null : showsThread ? "thread" : !threadsOnly && (showsWork || showsPage) ? "work" : null;
  useEffect(() => {
    spectraBus.setQuery("side.open", sideKind ? { kind: sideKind } : null);
    return () => spectraBus.setQuery("side.open", null);
  }, [sideKind]);

  // The island centres on what is left of the stage (ISLAND.md, "Placement").
  const measureSide = useCallback((node: HTMLDivElement | null) => {
    const root = document.documentElement;
    if (!node || typeof ResizeObserver === "undefined") {
      root.style.removeProperty("--spectra-side-width");
      return;
    }
    const observer = new ResizeObserver(() => root.style.setProperty("--spectra-side-width", `${Math.round(node.getBoundingClientRect().width)}px`));
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--spectra-side-width");
    };
  }, []);

  function closeWork() {
    workLoad.cancel();
    if (work && leaveBeside(work._id)?.kind === "artifact") return;
    closeStudio();
    setWork(null);
  }

  function closeThread(id: string) {
    threadLoad.cancel();
    closePaneTab("side", id);
  }

  // A thread opened here grows out of the card or row it was opened from (a work's studio lands itself).
  const workSlot = useRef<HTMLDivElement>(null);
  const threadSlot = useRef<HTMLDivElement>(null);
  useLifeLanding(threadSlot, thread?.ref);

  if (!(eligible || threadsOnly) || !sideTabs.length) return null;
  /** In the Library the artifact beside is the Library's own to draw; this draws the thread. */
  const away = tucked || !(showsThread || showsPage || showsWork);
  return (
    <>
    <SideToggle />
    <div
      ref={away ? undefined : measureSide}
      data-pane={away ? undefined : "side"}
      data-pane-drop={away ? undefined : "side"}
      hidden={away}
      className="pane-side spectra-wave-y relative z-chrome flex h-full max-w-[calc(100vw-76px)] shrink-0 flex-col [&[hidden]]:hidden"
    >
      {away ? null : <SideTabRow />}
      <div className="flex min-h-0 flex-1">
      {!threadsOnly && studio.mode === "split" && studio.activeArtifact ? (
        <div ref={workSlot} data-side-slot="work" hidden={!showsWork} className="flex h-full min-w-0 max-w-full shrink-0 [&[hidden]]:hidden">
        <BesideRail value={BARE_RAIL}>
        <ArtifactStudio
          mode="split"
          artifact={studio.activeArtifact}
          artifacts={artifacts}
          tabs={studio.tabs}
          dirtyIds={studio.dirtyIds}
          panelWidth={workWidth}
          sourceLabel="Route preview"
          onPanelWidthChange={setWorkWidth}
          onClose={closeWork}
          onExpand={() => {
            // The Side panel grows into the full view.
            launchFrom(workSlot.current);
            if (fullInWork(studio.activeArtifact!._id)) return;
            fullscreen(studio.activeArtifact!._id);
          }}
          onActivateTab={activateTab}
          onCloseTab={() => closeWork()}
          onDirtyChange={setDirty}
          onOpenThread={(next) => void loadThread(next.id)}
          executeApplicationCommand={applicationCommandDispatcher}
        />
        </BesideRail>
        </div>
      ) : null}
      {threadTabs.map((tab) => {
        const shown = showsThread && tab.id === activeTab?.id;
        return (
          <div key={tab.ref} ref={shown ? threadSlot : undefined} data-side-slot="thread" hidden={!shown} className="flex h-full min-w-0 max-w-full shrink-0 [&[hidden]]:hidden">
            <StreamingThreadPanel
              tabbed
              threadId={tab.ref}
              title={tab.title}
              width={threadWidth}
              onWidthChange={setThreadWidth}
              onClose={() => closeThread(tab.id)}
              onOpenArtifact={(workId) => threadsOnly
                ? void spectraBus.command("work.open", { workId, surface: "panel" })
                : void loadWork(workId)}
              onOpenWorkspace={(workspaceId) =>
                router.push(workspaceHref(workspaceId))
              }
            />
          </div>
        );
      })}
      {threadsOnly ? null : pageTabs.map((tab) => (
        <div key={tab.ref} data-side-slot="page" hidden={showsPage?.id !== tab.id} className="flex h-full min-w-0 max-w-full shrink-0 [&[hidden]]:hidden">
          <SidePagePanel tab={tab} width={threadWidth} onWidthChange={setThreadWidth} />
        </div>
      ))}
      </div>
    </div>
    </>
  );
}

/** The row is drawn over the whole Side here, not by the panel. */
const BARE_RAIL = { row: null };

const SIDE_WIDTH_KEY = "spectra.side.width";

function readKeptWidth(slot: "work" | "thread", fallback: number) {
  try {
    const value = JSON.parse(window.localStorage.getItem(SIDE_WIDTH_KEY) ?? "null")?.[slot];
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

function useKeptWidth(slot: "work" | "thread", fallback: number) {
  const [width, setWidth] = useState(fallback);
  useEffect(() => setWidth(readKeptWidth(slot, fallback)), [fallback, slot]);
  const keep = useCallback(
    (next: number) => {
      setWidth(next);
      try {
        const kept = JSON.parse(window.localStorage.getItem(SIDE_WIDTH_KEY) ?? "null") ?? {};
        window.localStorage.setItem(SIDE_WIDTH_KEY, JSON.stringify({ ...kept, [slot]: Math.round(next) }));
      } catch {
        // A full or blocked store only means the width isn't remembered.
      }
    },
    [slot],
  );
  return [width, keep] as const;
}
