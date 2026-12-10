"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { spectraBus, type SpectraCommands, type SpectraCommandOutcome } from "../events";
import { requestViewportAction } from "../viewport-readiness";
import { useSpectraPreferences } from "../settings/preference-store";
import {
  readSharedWorkbenchSession,
  transferSideSessionToLibrary,
  writeSharedWorkbenchSession,
} from "../workbench";
import { usePanes } from "../panes/pane-store";
import { artifactSeed, setSideHostReady, threadSeed } from "../panes/pane-drop";
import { SideTabRow, SidePagePanel } from "../panes/side-tab-row";
import { IconButton } from "@/components/ui/icon-button";
import { presentArtifact } from "../artifacts/presentation";
import { launchFrom, useLifeLanding } from "../life/use-life";
import { threadName } from "../threads/threads-model";
import { LiveThreadPanel } from "./live-thread-panel";
import { useIslandEngine } from "../island/engine";
import { rememberFullViewOrigin, requestFullView } from "./full-view-origin";
import { createLatestStudioLoad } from "./latest-studio-load";
import { expectLanding } from "../anchors/open-anchor";
import {
  StudioSplitPlaceholder,
  useArtifactStudioState,
} from "./artifact-studio-shell";
import { workspaceHref } from "../pages/shell-location";
import { carriedSplitWorkId } from "./carried-work";
import { pageOf } from "./page-sides";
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

const ArtifactStudio = dynamic(
  () => import("./artifact-studio").then((module) => module.ArtifactStudio),
  { loading: () => <StudioSplitPlaceholder /> },
);

type ConversationTarget = string | SpectraCommands["run.openConversation"];

export function RouteSidePanelHost() {
  const pathname = usePathname();
  // Going about inside one page (its tabs, its sections) leaves its Side alone.
  const page = pageOf(pathname);
  const router = useRouter();
  const { preferences, replace: replacePreferences } = useSpectraPreferences();
  const eligible = ROUTE_SIDE_PANEL_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  const threadsOnly = !eligible && THREAD_SIDE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  const tucked = usePanes((state) => state.sideTucked);
  // What Spectra is writing now, so a thread beside streams as the island's own card does.
  const liveExchange = useIslandEngine()?.engine.liveExchange ?? null;
  const [work, setWork] = useState<SpectraArtifact | null>(null);
  /* Side's tabs (01, "Panes and tabs") are kept with Main's, per device: the
     one in front shows, the others stay mounted so a thread keeps its scroll
     and its draft. One artifact at a time sits beside; the next replaces it. */
  const sideTabs = usePanes((state) => state.side);
  const sideActive = usePanes((state) => state.sideActive);
  const activeTab = sideTabs.find((tab) => tab.id === sideActive) ?? null;
  const threadTabs = useMemo(() => sideTabs.filter((tab) => tab.kind === "thread"), [sideTabs]);
  const pageTabs = useMemo(() => sideTabs.filter((tab) => tab.kind === "page"), [sideTabs]);
  const thread = activeTab?.kind === "thread" ? activeTab : (threadTabs.at(-1) ?? null);
  /** Works under the one open, each opened from inside the one before it. */
  const covered = useRef<string[]>([]);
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

  const openWork = useCallback(
    async (workId: string, restoring = false) => {
      const result = await workLoad.load(workId);
      if (!result) return;
      // An agent has a page of its own (who it is beside Try it), so it opens
      // there from anywhere rather than as a studio beside this page.
      if (result.artifact.blueprintKey === "agent") {
        if (!restoring) router.push(`/agents/${encodeURIComponent(result.artifact._id)}`);
        return;
      }
      setWork(result.artifact);
      const panes = usePanes.getState();
      for (const tab of panes.side) if (tab.kind === "artifact" && tab.ref !== result.artifact._id) panes.close("side", tab.id);
      usePanes.getState().open("side", artifactSeed(result.artifact._id, result.artifact.title, presentArtifact(result.artifact).glyph));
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
    usePanes.getState().open("side", threadSeed(result.thread._id, threadName(result.thread)));
    return true;
  }, [threadLoad]);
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
    if (!eligible || !hydrated) return;
    setSideHostReady(true);
    const carried = carriedSplitWorkId();
    const kept = usePanes.getState().side.find((tab) => tab.kind === "artifact")?.ref;
    const next = carried ?? kept;
    if (next) void loadWork(next, undefined, true);
    return () => {
      setSideHostReady(false);
      workLoad.cancel();
      threadLoad.cancel();
    };
  }, [eligible, hydrated, loadWork, page, threadLoad, workLoad]);

  // Its tab closed from the row (or moved to Main): the artifact leaves the Side.
  const workTabOpen = sideTabs.some((tab) => tab.kind === "artifact" && tab.ref === work?._id);
  useEffect(() => {
    if (!work || workTabOpen) return;
    workLoad.cancel();
    covered.current = [];
    closeStudio();
    setWork(null);
  }, [closeStudio, work, workLoad, workTabOpen]);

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
              surface === "full" ? fullscreen(artifactId) : loadWork(artifactId),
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
      if (command.surface === "full") {
        fullscreen(command.workId);
        return;
      }
      const shown = studio.activeArtifactId;
      covered.current = command.from && shown && shown !== command.workId ? [...covered.current, shown] : [];
      void loadWork(command.workId);
    });
    const removeThread = spectraBus.handle(
      "run.openConversation",
      (command) => loadThread(command),
    );
    return () => {
      removeWork();
      removeThread();
    };
  }, [eligible, fullscreen, loadThread, loadWork, studio.activeArtifactId]);

  // The island rests as the reply bar of the thread open here.
  const showsWork = Boolean(work) && (activeTab?.kind === "artifact" || !activeTab);
  const showsThread = threadsOnly ? Boolean(thread) : activeTab?.kind === "thread";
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
    const back = covered.current.pop();
    if (back) {
      void loadWork(back);
      return;
    }
    closeStudio();
    setWork(null);
    const panes = usePanes.getState();
    const tab = panes.side.find((entry) => entry.kind === "artifact");
    if (tab) panes.close("side", tab.id);
  }

  function closeThread(id: string) {
    threadLoad.cancel();
    usePanes.getState().close("side", id);
  }

  // A thread opened here grows out of the card or row it was opened from (a work's studio lands itself).
  const workSlot = useRef<HTMLDivElement>(null);
  const threadSlot = useRef<HTMLDivElement>(null);
  useLifeLanding(threadSlot, thread?.ref);

  if (threadsOnly ? !threadTabs.length : !eligible || (!work && !threadTabs.length && !pageTabs.length)) return null;
  return (
    <>
    {tucked && threadTabs.length ? (
      /* Put away, the Side waits in the page's top corner, where its own button stood. */
      <IconButton
        icon="sidePanel"
        label="Show the threads beside"
        size="compact"
        tooltipSide="bottom"
        className="pane-side-reopen"
        onClick={() => {
          const panes = usePanes.getState();
          panes.tuckSide(false);
          const front = thread ?? threadTabs.at(-1);
          if (!front) return;
          panes.activate("side", front.id);
          // The island comes up to reply to it, without changing how it rests.
          spectraBus.emit("island.compose", { thread: { threadId: front.ref, title: front.title } });
        }}
      />
    ) : null}
    <div
      ref={tucked ? undefined : measureSide}
      data-pane="side"
      data-pane-drop="side"
      hidden={tucked}
      className="pane-side spectra-wave-y relative z-chrome flex h-full max-w-[calc(100vw-76px)] shrink-0 flex-col [&[hidden]]:hidden"
    >
      <SideTabRow showing={threadsOnly ? true : undefined} />
      <div className="flex min-h-0 flex-1">
      {!threadsOnly && studio.mode === "split" && studio.activeArtifact ? (
        <div ref={workSlot} data-side-slot="work" hidden={!showsWork} className="flex h-full min-w-0 max-w-full shrink-0 [&[hidden]]:hidden">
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
            fullscreen(studio.activeArtifact!._id);
          }}
          onActivateTab={activateTab}
          onCloseTab={() => closeWork()}
          onDirtyChange={setDirty}
          onOpenThread={(next) => void loadThread(next.id)}
          executeApplicationCommand={applicationCommandDispatcher}
        />
        </div>
      ) : null}
      {threadTabs.map((tab) => {
        const shown = showsThread && tab.id === activeTab?.id;
        return (
          <div key={tab.ref} ref={shown ? threadSlot : undefined} data-side-slot="thread" hidden={!shown} className="flex h-full min-w-0 max-w-full shrink-0 [&[hidden]]:hidden">
            <LiveThreadPanel
              tabbed
              threadId={tab.ref}
              title={tab.title}
              liveExchange={liveExchange?.threadId === tab.ref ? liveExchange : null}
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
