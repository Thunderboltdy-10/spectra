"use client";

import { SKIP_QUESTION } from "../../../../shared/questions";
import { noteHomeThread } from "../components/page-sides";
import { ArtifactStudio, readStudioAhead } from "../components/artifact-studio-part";
import { leaveBeside } from "../panes/pane-drop";
import { usePanes } from "../panes/pane-store";
import { sideWidthNow, useSideWidth } from "../panes/side-width";
import { useSetupScene } from "../onboarding/setup-scene";
import { rememberFullViewOrigin, requestFullView } from "../components/full-view-origin";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMutation } from "convex/react";
import { describeFailure } from "@/components/ui/truthful-state";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { ModelChip } from "../ai/model-chip";
import type { Id } from "../../../../convex/_generated/dataModel";
import { useAuthedArgs } from "../data/use-authed-args";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { toast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { BarCommand, CollapseStep } from "@/components/ui/adaptive-bar";
import { PageHeader } from "@/components/ui/page-header";
import { useSpectraContextStore } from "@/stores/spectra-context-store";
import { carriedSplitWorkId } from "../components/carried-work";
import { BesideRail } from "../panes/beside-rail";
import { SideToggle, SideTabRow } from "../panes/side-tab-row";
import { useWorkBeside } from "../panes/use-work-beside";
import { useSpectraRun } from "../ai/use-spectra-run";
import { useSpectraContext } from "../hooks/use-spectra-context";
import { spectraBus } from "../events";
import type { SpectraCommandOutcome } from "../events/contracts";
import { createApplicationCommandDispatcher } from "../commands/application-dispatcher";
import { ConversationSurface } from "../components/conversation-surface";
import { ProductErrorState } from "../components/product-state";
import { useProvideIslandEngine } from "../island/engine";
import { CrossfadeText } from "../motion";
import { GlobalSearch } from "../components/context-controls";
import {
  useArtifactStudioState,
} from "../components/artifact-studio-shell";
import {
  disengageFollow,
  isProgrammaticFollowOpen,
} from "../collaboration/follow";
import {
  disengageFollowAi,
  isProgrammaticOpen,
} from "../collaboration/follow-ai";
import {
  getSpectraArtifact,
  getSpectraOverview,
  getSpectraRunDetail,
  getSpectraThread,
  postSpectra,
  type SpectraArtifact,
  type SpectraThreadDetail,
  type SpectraWorkspace,
} from "../data/api";
import { cachedThread, readThread } from "../data/thread-cache";
import { useSpectraPreferences } from "../settings/preference-store";
import { expectLanding } from "../anchors/open-anchor";
import {
  acknowledgeViewportReady,
  requestViewportAction,
} from "../viewport-readiness";
import type { ThreadsBrowserHandle } from "../threads/threads-view";
import { threadName } from "../threads/threads-model";
import { ChatRunsPanel } from "../chat/chat-runs-panel";
import { PhonePanelTab } from "@/components/ui/side-panel";
import { useNarrowerThan } from "@/components/ui/use-narrower-than";
import { ChatThreadColumn } from "../chat/chat-thread-column";
import { HomeLead } from "../chat/home-lead";
import { HomeDay } from "../today/home-day";
import { HomeEditButton } from "../today/home-edit";
import { ThreadRenameField } from "../chat/thread-rename-field";
import { useThreadActions } from "../chat/use-thread-actions";
import { takeAskedThreads, THREAD_COLUMN_ROOM, useThreadColumn } from "../chat/use-thread-column";
import { HOME_PATH, threadHref } from "../chat/home-routes";
import { workspaceHref } from "./shell-location";
import { goBack, isPhone, usePhone, usePhoneScene } from "../shell/phone";
import { whenSettled } from "../shell/ready-part";
import { settingsHref } from "../app-map";

const CHAT_BAR_PLAN: readonly CollapseStep[] = [{ hideLabel: "runs" }, { toMenu: "delete" }, { toMenu: "rename" }, { toMenu: "pin" }, { toMenu: "runs" }];

/**
 * How long until the thread is asked for again while a run is open: 0.75 s for
 * a run followed only by asking (5 s when this page streams it), doubling with
 * each ask that found nothing new up to 10 s; 15 s up to 60 s while the run
 * only waits on the person.
 */
/** The tabs of what is open beside, on top of its panel. */
const SECOND_ROW = { row: <SideTabRow /> };

export function chatPollDelay({ working, streamedHere, quiet }: { working: boolean; streamedHere: boolean; quiet: number }) {
  const [base, max] = !working ? [15_000, 60_000] : streamedHere ? [5_000, 10_000] : [750, 10_000];
  return Math.min(max, base * 2 ** Math.min(quiet, 8));
}

function chatLoadErrorMessage(threadId: string | null) {
  return threadId
    ? "This thread could not load. Try again."
    : "Threads could not load. Try again.";
}

/*
 * The chat page (SHELL.md, "The chat page"): every thread in a column on the
 * left, the open one filling the sheet, and works opening beside it. The
 * island is this page's composer. The column, the welcome, the runs panel
 * and the thread's own actions live in features/spectra/chat.
 */

/**
 * Home's address follows the thread on screen without asking the server for
 * the page again: Home renders in the browser, and a server round trip made
 * every thread switch wait on it. useSearchParams still sees the change.
 */
function replaceHomeAddress(href: string) {
  const here = `${window.location.pathname}${window.location.search}`;
  if (here === href) return;
  // On a phone a thread fills the screen, so opening one from Home is a step that Back takes back.
  const steps = isPhone() && here === HOME_PATH;
  window.history[steps ? "pushState" : "replaceState"](null, "", href);
}

export function ChatShell() {
  useEffect(() => whenSettled(() => void readStudioAhead()), []);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { preferences, replace: replacePreferences } = useSpectraPreferences();
  const requestedThreadId = searchParams.get("threadId");
  const requestedPrompt = searchParams.get("prompt");
  const [threadId, setThreadId] = useState<string | null>(requestedThreadId);
  const [detail, setDetail] = useState<SpectraThreadDetail | null>(null);
  const [workspaces, setWorkspaces] = useState<SpectraWorkspace[]>([]);
  const [artifacts, setArtifacts] = useState<SpectraArtifact[]>([]);
  const [runsOpen, setRunsOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [contextLoadError, setContextLoadError] = useState(false);
  const [loading, setLoading] = useState(Boolean(requestedThreadId));
  const [renaming, setRenaming] = useState(false);
  const [chatWorkspaceId, setChatWorkspaceId] = useState<string | null>(null);
  const studioPanelWidth = useSideWidth(sideWidthNow);
  const setStudioPanelWidth = useCallback((width: number, fitted?: boolean) => (fitted ? useSideWidth.getState().fit(width) : useSideWidth.getState().pull(width)), []);
  const threadsRef = useRef<ThreadsBrowserHandle>(null);
  const activeThreadRef = useRef<string | null>(requestedThreadId);
  const loadGenerationRef = useRef(0);
  // The run this page is streaming itself, if any (kept in step below).
  const streamedRunRef = useRef<string | null>(null);
  const quietPollsRef = useRef(0);
  const runsOpenerRef = useRef<HTMLElement | null>(null);
  const syncedRequestedThreadRef = useRef<string | null | undefined>(undefined);
  const consumedPromptRef = useRef<string | null>(null);
  const closePresentation = useSpectraContextStore(
    (state) => state.closePresentation,
  );
  const {
    composerThread,
    setComposerThread,
    open: openPointers,
    setVisibleArtifactIds,
    setActiveWorkspaceContext,
  } = useSpectraContext(artifacts, workspaces);

  const refresh = useCallback(
    async (nextThreadId?: string | null, generation = loadGenerationRef.current) => {
      const isCurrentLoad = () =>
        generation === loadGenerationRef.current &&
        (nextThreadId ?? null) === activeThreadRef.current;
      // The overview hydrates independently; a selected thread must not wait
      // for the work and workspace catalog. The thread column reads its own list.
      const catalogs = getSpectraOverview(undefined, false, false).then((overview) => {
        if (!isCurrentLoad()) return;
        setWorkspaces(overview.workspaces);
        setArtifacts((current) => {
          const next = new Map(
            overview.artifacts.map((artifact) => [artifact._id, artifact] as const),
          );
          const currentlyOpenIds = new Set(
            useSpectraContextStore
              .getState()
              .openObjects.filter((object) => object.type === "artifact")
              .map((object) => object.id),
          );
          // The overview is deliberately bounded. An Inbox artifact opened from
          // a result card can be absent from a later refresh while it remains a
          // real, canonical object. Preserve only actively mounted artifacts so
          // a run completion cannot make the editor look like a temporary tab.
          for (const artifact of current)
            if (currentlyOpenIds.has(artifact._id) && !next.has(artifact._id))
              next.set(artifact._id, artifact);
          return [...next.values()];
        });
        setContextLoadError(false);
      });
      if (nextThreadId) {
        // Keep supplementary failures recoverable beside authoritative messages.
        // Handle this promise immediately so a faster rejection cannot escape.
        void catalogs.catch(() => {
          if (isCurrentLoad()) setContextLoadError(true);
        });
      } else {
        // A new-chat route has no primary detail read; catalogs own its load.
        await catalogs;
      }
      // Read through the thread cache, so the next open of this thread shows at once.
      const selected = nextThreadId ? await readThread(nextThreadId) : null;
      if (!isCurrentLoad()) return { threadFound: true, stale: true };
      setDetail(selected);
      return { threadFound: !nextThreadId || Boolean(selected), stale: false };
    },
    [],
  );

  const startRouteLoad = useCallback(
    (nextThreadId: string | null, clearDetail: boolean) => {
      const generation = loadGenerationRef.current + 1;
      loadGenerationRef.current = generation;
      activeThreadRef.current = nextThreadId;
      // A thread read before shows at once while its fresh copy loads behind it.
      const kept = nextThreadId ? cachedThread(nextThreadId) : null;
      if (clearDetail) setDetail(kept);
      setLoading(Boolean(nextThreadId) && !kept);
      setLoadError(null);
      setContextLoadError(false);
      void refresh(nextThreadId, generation)
        .then(({ threadFound, stale }) => {
          if (
            stale ||
            generation !== loadGenerationRef.current ||
            activeThreadRef.current !== nextThreadId
          )
            return;
          if (threadFound || !nextThreadId) return;
          activeThreadRef.current = null;
          setThreadId(null);
          setDetail(null);
          setComposerThread(null);
          replaceHomeAddress(HOME_PATH);
          toast.message(
            "That thread is no longer available. Opened a new thread instead.",
          );
        })
        .catch(() => {
          if (
            generation !== loadGenerationRef.current ||
            activeThreadRef.current !== nextThreadId
          )
            return;
          setLoadError(chatLoadErrorMessage(nextThreadId));
        })
        .finally(() => {
          if (
            generation === loadGenerationRef.current &&
            activeThreadRef.current === nextThreadId
          )
            setLoading(false);
        });
    },
    [refresh, setComposerThread],
  );

  const refreshActiveThread = useCallback(async () => {
    const currentThreadId = activeThreadRef.current;
    const currentGeneration = loadGenerationRef.current;
    try {
      const result = await refresh(currentThreadId, currentGeneration);
      if (
        !result.stale &&
        loadGenerationRef.current === currentGeneration &&
        activeThreadRef.current === currentThreadId
      )
        setLoadError(null);
      spectraBus.emit("threads.changed", {});
    } catch {
      // Background updates must leave the last known thread rendered;
      // surface the failure beside those messages instead of replacing them
      // with the new-thread welcome.
      if (
        loadGenerationRef.current === currentGeneration &&
        activeThreadRef.current === currentThreadId
      )
        setLoadError(chatLoadErrorMessage(currentThreadId));
    }
  }, [refresh]);

  useEffect(() => {
    if (syncedRequestedThreadRef.current === requestedThreadId) return;
    syncedRequestedThreadRef.current = requestedThreadId;
    setThreadId(requestedThreadId);
    // URL changes own navigation state. Do not subscribe this effect to the
    // composer thread: a new run publishes its thread before router.replace()
    // completes, and feeding that update back here repeatedly cleared the new
    // thread and caused a request storm.
    setComposerThread(
      requestedThreadId
        ? { id: requestedThreadId, title: "Thread" }
        : null,
    );
    startRouteLoad(requestedThreadId, true);
  }, [requestedThreadId, setComposerThread, startRouteLoad]);

  // A run this page didn't start (another tab, a reopened thread) is followed
  // by asking for the thread again. Each ask downloads the whole thread, so it
  // asks only while the page is looked at, less often while nothing changes,
  // and rarely while the run waits on the person.
  useEffect(() => {
    const statuses = detail?.traces.map((trace) => trace.run.status) ?? [];
    const working = statuses.some((status) => status === "queued" || status === "running");
    const waiting = statuses.some((status) => status === "awaiting_confirmation" || status === "awaiting_resolution");
    if (!threadId || (!working && !waiting)) return;
    const pollingThreadId = threadId;
    const pollingGeneration = loadGenerationRef.current;
    // Kept across asks: a new detail restarts this effect, an unchanged one doesn't.
    const last = JSON.stringify(detail);
    let timer = 0;
    let cancelled = false;
    const schedule = () => {
      timer = window.setTimeout(poll, chatPollDelay({ working, streamedHere: Boolean(streamedRunRef.current), quiet: quietPollsRef.current }));
    };
    const poll = () => {
      if (document.visibilityState !== "visible") return schedule();
      void getSpectraThread(pollingThreadId)
        .then((nextDetail) => {
          if (
            cancelled ||
            activeThreadRef.current !== pollingThreadId ||
            loadGenerationRef.current !== pollingGeneration
          )
            return;
          const seen = JSON.stringify(nextDetail);
          if (seen === last) {
            quietPollsRef.current += 1;
            return schedule();
          }
          quietPollsRef.current = 0;
          setDetail(nextDetail);
        })
        .catch(() => {
          if (!cancelled) {
            quietPollsRef.current += 1;
            schedule();
          }
        });
    };
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- detail is read once per change of its traces
  }, [detail?.traces, threadId]);

  const retryRouteLoad = useCallback(() => {
    startRouteLoad(requestedThreadId, false);
  }, [requestedThreadId, startRouteLoad]);

  const closeRuns = useCallback(() => {
    setRunsOpen(false);
    window.requestAnimationFrame(() => runsOpenerRef.current?.focus());
  }, []);

  const selectThread = useCallback(
    (id: string | null, knownTitle?: string) => {
      // Reselecting the active thread does not change the URL or reload it.
      // Preserve its loaded messages rather than clearing them indefinitely.
      if (id && id === activeThreadRef.current) return;
      setThreadId(id);
      activeThreadRef.current = id;
      setDetail(id ? cachedThread(id) : null);
      setChatWorkspaceId(null);
      setComposerThread(id ? { id, title: knownTitle ?? "Thread" } : null);
      closePresentation("thread-panel");
      replaceHomeAddress(id ? threadHref(id) : HOME_PATH);
    },
    [closePresentation, setComposerThread],
  );

  const threadActions = useThreadActions({
    threadId,
    pinned: Boolean(detail?.thread.pinned),
    onChanged: () => refresh(threadId).finally(() => spectraBus.emit("threads.changed", {})),
    onRenamed: (title) => {
      setRenaming(false);
      if (threadId && composerThread?.id === threadId) setComposerThread({ id: threadId, title });
    },
    onSelect: selectThread,
  });

  const selectWorkspaceContext = useCallback((workspaceId: string | null) => {
    setChatWorkspaceId(workspaceId);
  }, []);

  const studio = useArtifactStudioState(
    "spectra.shared.artifactStudio",
    artifacts,
  );
  // What was open beside this thread opens beside it again.
  const carriedWorkRef = useRef<string | null>(null);
  useEffect(() => {
    // Beside a thread there is nothing on a phone, so nothing is brought along.
    carriedWorkRef.current = isPhone() ? null : carriedSplitWorkId();
  }, []);
  useEffect(() => noteHomeThread(threadId ?? undefined), [threadId]);
  const openArtifact = useCallback(
    (artifactId: string) => {
      // A user-chosen open ends spectating; a follow-dispatched open does not.
      if (!isProgrammaticOpen() && !isProgrammaticFollowOpen()) {
        disengageFollowAi();
        disengageFollow("user_input");
      }
      const artifact = artifacts.find((item) => item._id === artifactId);
      if (isPhone() && artifact?.blueprintKey !== "thread_reference") {
        rememberFullViewOrigin(artifactId, `${window.location.pathname}${window.location.search}`);
        requestFullView(artifactId);
        router.push(`/library/${encodeURIComponent(artifactId)}`);
        return;
      }
      if (!artifact || artifact.content === undefined) {
        // Result cards can arrive before the broad overview projection includes a
        // newly created Inbox artifact, and the overview carries no content, so
        // an editor seeded from it would open blank. Resolve the canonical
        // object directly so the primary action always opens the real work.
        void getSpectraArtifact(artifactId)
          .then(({ artifact: resolved }) => {
            setArtifacts((current) => [
              ...current.filter((item) => item._id !== resolved._id),
              resolved,
            ]);
            setRunsOpen(false);
            studio.openSplit(resolved);
          })
          .catch(() => toast.error("That artifact is no longer available."));
        return;
      }
      setRunsOpen(false);
      if (artifact.blueprintKey === "thread_reference") {
        const content =
          artifact.content && typeof artifact.content === "object"
            ? (artifact.content as Record<string, unknown>)
            : {};
        const targetThreadId =
          typeof content.threadId === "string" ? content.threadId : "";
        if (
          targetThreadId === threadId ||
          targetThreadId === composerThread?.id
        )
          return;
        if (targetThreadId) {
          selectThread(targetThreadId);
          return;
        }
      }
      studio.openSplit(artifact);
    },
    [artifacts, composerThread?.id, router, selectThread, studio, threadId],
  );
  useEffect(() => {
    const carried = carriedWorkRef.current;
    if (!carried) return;
    carriedWorkRef.current = null;
    openArtifact(carried);
  }, [openArtifact]);

  const applicationCommandDispatcher = useMemo(
    () =>
      createApplicationCommandDispatcher({
        openArtifact: (artifactId, surface) => {
          return requestViewportAction({
            targetId: artifactId,
            view: "artifact",
            navigate: () => {
              if (surface === "full") {
                requestFullView(artifactId);
                router.push(`/library/${encodeURIComponent(artifactId)}`);
              }
              else openArtifact(artifactId);
            },
          });
        },
        addComment: ({ artifactId, body, regionId }) => postSpectra({
          action: "createArtifactComment",
          artifactId,
          commentBody: body,
          regionId: regionId ?? "artifact:structure",
          fallbackExcerpt: regionId ?? "artifact structure",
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
        preferences,
        replacePreferences,
      }),
    [openArtifact, preferences, replacePreferences, router],
  );

  /** The tab next to it comes forward; with none, the panel closes. */
  const closeBeside = () => {
    const work = studio.activeArtifact;
    if (work && leaveBeside(work._id)?.kind === "artifact") return;
    studio.closeStudio();
  };
  const besideWork = studio.mode === "split" ? studio.activeArtifact : null;
  useWorkBeside("home", besideWork, studio.closeStudio);
  const phone = usePhone();
  // Setup stands beside the page itself: what was open beside it waits.
  const { on: settingUp } = useSetupScene();
  const sideTucked = usePanes((state) => state.sideTucked) || phone || settingUp;
  usePhoneScene("thread", phone && Boolean(threadId));


  const focusedArtifact = studio.activeArtifact;
  useEffect(() => {
    setVisibleArtifactIds(focusedArtifact ? [focusedArtifact._id] : []);
  }, [focusedArtifact, setVisibleArtifactIds]);
  const scopedWorkspaceId = chatWorkspaceId ?? detail?.thread.workspaceId;

  const rewindThread = useMutation(api.spectraThreads.rewindThread);
  const runEngine = useSpectraRun({
    surface: "chat",
    workspaceId: scopedWorkspaceId,
    artifactId: focusedArtifact?._id,
    threadId: composerThread?.id,
    open: openPointers,
    currentView: "conversation",
    initialCards: [],
    onThreadReady: async (id) => {
      // Sent from Home, the thread takes the page and stays there: Home is the
      // big view of the conversation it starts. ("Open the thread when I send"
      // decides what happens on every other page.)
      setComposerThread({
        id,
        title:
          id === threadId
            ? (detail?.thread.title ?? "Thread")
            : "New thread",
      });
      if (id !== threadId) {
        setThreadId(id);
        activeThreadRef.current = id;
        replaceHomeAddress(threadHref(id));
      }
      await refreshActiveThread();
    },
    onContinuationConflict: () => selectThread(null),
    onDataChanged: refreshActiveThread,
    onOpenArtifact: openArtifact,
  });

  useEffect(() => {
    const removeWork = spectraBus.handle("work.open", ({ workId, region, surface }) => {
      expectLanding(workId, region);
      if (surface === "full") {
        requestFullView(workId);
        router.push(`/library/${encodeURIComponent(workId)}`);
        return;
      }
      return openArtifact(workId);
    });
    const removeConversation = spectraBus.handle(
      "run.openConversation",
      async ({ runId, threadId }) => {
        const resolvedThreadId =
          threadId?.trim() || (await getSpectraRunDetail(runId)).run.threadId;
        if (!resolvedThreadId) throw new Error("RUN_THREAD_NOT_FOUND");
        const readiness = await requestViewportAction({
          targetId: resolvedThreadId,
          view: "conversation",
          navigate: () => selectThread(resolvedThreadId),
        });
        return {
          status: readiness.status === "ready" ? "completed" : "failed",
          message: readiness.status === "ready" ? "Thread opened." : readiness.reason ?? "Thread could not be opened.",
          readiness,
        } satisfies SpectraCommandOutcome;
      },
    );
    const removeStop = spectraBus.handle("run.stopRequested", async ({ runId }) => {
      if (runId && runEngine.activeRunId && runEngine.activeRunId !== runId) return;
      await runEngine.stop(runId);
      return {
        status: "completed",
        message: "Stop requested. Committed work remains available.",
      } satisfies SpectraCommandOutcome;
    });
    return () => {
      removeWork();
      removeConversation();
      removeStop();
    };
  }, [openArtifact, router, runEngine, selectThread]);

  useEffect(() => {
    if (requestedThreadId && !detail) return;
    const frame = requestAnimationFrame(() => acknowledgeViewportReady({
      targetId: requestedThreadId ?? "chat",
      view: "conversation",
    }));
    return () => cancelAnimationFrame(frame);
  }, [detail, requestedThreadId]);

  useEffect(() => {
    const prompt = requestedPrompt?.trim();
    if (!prompt || consumedPromptRef.current === prompt) return;
    // A prompt opened from another surface must wait until the URL-owned
    // continuation has been reconciled. Otherwise the first render can
    // accidentally append it to whichever thread was previously selected.
    if ((composerThread?.id ?? null) !== requestedThreadId) return;
    consumedPromptRef.current = prompt;
    void runEngine.run(prompt);
    replaceHomeAddress(threadId ? threadHref(threadId) : HOME_PATH);
  }, [
    composerThread?.id,
    requestedPrompt,
    requestedThreadId,
    router,
    runEngine,
    threadId,
  ]);

  // The name Spectra gives a thread arrives live, as fast as the sidebar shows it.
  const liveName = useQuery(
    api.spectraThreads.liveName,
    useAuthedArgs(threadId ? { threadId: threadId as Id<"spectraThreads"> } : "skip", "account"),
  );
  const liveThread = liveName?._id === threadId ? liveName : undefined;
  const visibleTitle =
    (liveThread ? threadName(liveThread) : undefined) ??
    (detail ? threadName(detail.thread) : undefined) ??
    (threadId ? (loading ? "Opening thread…" : "Thread") : "New thread");
  // The thread on screen is named the way its row and header name it.
  const title =
    liveThread && composerThread?.id === liveThread._id
      ? threadName(liveThread)
      : detail && composerThread?.id === detail.thread._id
        ? threadName(detail.thread)
        : (composerThread?.title ?? visibleTitle);
  const activeWorkspace = workspaces.find(
    (workspace) =>
      workspace._id === (chatWorkspaceId ?? detail?.thread.workspaceId),
  );
  useEffect(
    () =>
      setActiveWorkspaceContext(
        activeWorkspace
          ? { id: activeWorkspace._id, title: activeWorkspace.title }
          : null,
      ),
    [activeWorkspace, setActiveWorkspaceContext],
  );
  useEffect(() => {
    streamedRunRef.current = runEngine.activeRunId ?? null;
  }, [runEngine.activeRunId]);
  const activeCards = useMemo(() => runEngine.cards, [runEngine.cards]);
  // The island is this page's composer: it rests as the reply bar for the open thread.
  useProvideIslandEngine(
    useMemo(
      () => ({
        engine: runEngine,
        focus: composerThread ? { threadId: composerThread.id, title } : null,
        bindsThread: true,
        startNewThread: () => selectThread(null),
        openThread: (_runId: string, id: string, threadTitle: string) => selectThread(id, threadTitle),
      }),
      [composerThread, runEngine, selectThread, title],
    ),
  );

  const studioBeside = Boolean(besideWork) && !sideTucked;
  useEffect(() => {
    if (!studioBeside) return;
    const root = document.documentElement;
    root.style.setProperty("--spectra-side-width", `${Math.round(studioPanelWidth)}px`);
    return () => void root.style.removeProperty("--spectra-side-width");
  }, [studioBeside, studioPanelWidth]);
  const pageRef = useRef<HTMLDivElement>(null);
  const threadsOver = useNarrowerThan(pageRef, THREAD_COLUMN_ROOM) && !phone;
  const column = useThreadColumn(studioBeside, threadsOver);
  // Home is this page before a thread: the day lifts away once one is sent or opened, and comes back with a new one.
  const started = Boolean(threadId || detail || runEngine.liveExchange || loading);
  const [leadState, setLeadState] = useState<"shown" | "leaving" | "gone">(requestedThreadId ? "gone" : "shown");
  useEffect(() => {
    if (started && leadState === "shown") setLeadState("leaving");
    if (!started && leadState === "gone") setLeadState("shown");
  }, [leadState, started]);
  const atHome = leadState === "shown";
  const showColumn = column.setOpen;
  // "Search threads" from anywhere lands in this page's own column.
  useEffect(() => {
    const show = ({ query }: { query?: string }) => {
      showColumn(true);
      window.requestAnimationFrame(() => threadsRef.current?.focusSearch(query));
    };
    const asked = takeAskedThreads();
    if (asked) show(asked);
    return spectraBus.on("threads.open", show);
  }, [showColumn]);

  function toggleRuns() {
    if (studio.activeArtifact && studio.dirtyIds.has(studio.activeArtifact._id)) {
      toast.message("Save or discard your open artifact before opening Runs.");
      return;
    }
    studio.closeStudio();
    if (!runsOpen)
      runsOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setRunsOpen((value) => !value);
  }
  const chatCommands: BarCommand[] = [
    // Who answers this chat, switchable between turns.
    ...(threadId
      ? ([{ id: "runtime", icon: null, label: "Model", pinned: true, render: () => <ModelChip threadId={threadId} /> }] satisfies BarCommand[])
      : []),
    {
      id: "search",
      command: "conversation.find_thread",
      icon: "search",
      label: "Search",
      pinned: true,
      render: () => (
        <GlobalSearch
          trigger="icon"
          onOpenArtifact={(artifactId) => openArtifact(artifactId)}
          onOpenWorkspace={(workspace) => selectWorkspaceContext(workspace._id)}
        />
      ),
    },
    { id: "runs", icon: "activity", label: "Runs", active: runsOpen, onSelect: toggleRuns },
    // A work's chat goes by the work's name and stays as long as it does.
    ...(threadId && detail?.thread.workRole !== "main"
      ? ([
          {
            id: "rename",
            icon: "edit",
            label: "Rename thread",
            labelPolicy: "never",
            onSelect: () => setRenaming(true),
          },
          {
            id: "pin",
            icon: "pin",
            label: detail?.thread.pinned ? "Unpin thread" : "Pin thread",
            labelPolicy: "never",
            active: Boolean(detail?.thread.pinned),
            disabled: threadActions.busy === "pin",
            onSelect: () => void threadActions.togglePinned(),
          },
          {
            id: "delete",
            icon: "trash",
            label: "Delete thread",
            labelPolicy: "never",
            disabled: !threadActions.canTrash || threadActions.busy === "trash",
            onSelect: () => void threadActions.trash(),
          },
        ] satisfies BarCommand[])
      : []),
  ];
  return (
    <div ref={pageRef} className="relative isolate flex h-full min-h-0">
      {(column.open || phone) && studio.mode !== "tab" ? (
        <ChatThreadColumn
          open={column.open}
          over={threadsOver}
          ref={threadsRef}
          selectedId={threadId}
          onChoose={(thread) => selectThread(thread._id, threadName(thread))}
          onNewThread={() => spectraBus.emit("island.compose", { fresh: true })}
          onHide={() => column.setOpen(false)}
        />
      ) : null}
      <section
        aria-label="Thread"
        data-spectra-section="conversation"
        className={
          studio.mode === "tab" ? "hidden" : "chat-conversation relative flex min-w-0 flex-1 flex-col"
        }
      >
        {/* Home has no header, but its threads stay one press away. */}
        {atHome && phone ? (
          <PhonePanelTab id="threads" icon="conversations" title="Threads" open={column.open} onOpen={() => column.setOpen(true)} />
        ) : atHome && !column.open ? (
          <div className="absolute left-6 top-3 z-chrome">
            <IconButton icon="sidebar" label="Show threads" onClick={() => column.setOpen(true)} />
          </div>
        ) : null}
        {/* Home arranged by its owner: sections, their order, shortcuts (today/home-edit). */}
        {atHome ? (
          <div className="home-edit-corner absolute right-6 top-3 z-chrome phone:static phone:flex phone:h-12 phone:shrink-0 phone:items-center phone:justify-end phone:px-2">
            <HomeEditButton />
          </div>
        ) : null}
        <div className={atHome ? "hidden" : "chat-head shrink-0 px-6 pt-2.5 phone:px-1.5 phone:pt-1"}>
          <PageHeader
            level="nested"
            lead={
              phone ? (
                <IconButton icon="arrowLeft" label="Back" onClick={() => goBack(() => selectThread(null))} />
              ) : column.open ? null : (
                <IconButton icon="sidebar" label="Show threads" onClick={() => column.setOpen(true)} />
              )
            }
            title={<CrossfadeText value={visibleTitle} primitive="reveal" className="chat-thread-title block truncate" />}
            commands={phone ? chatCommands.filter((command) => command.id !== "search") : chatCommands}
            plan={CHAT_BAR_PLAN}
            barLabel="Thread commands"
          />
        </div>
        {renaming && threadId ? (
          <ThreadRenameField
            initial={visibleTitle}
            saving={threadActions.busy === "title"}
            onSave={(next) => void threadActions.rename(next)}
            onCancel={() => setRenaming(false)}
          />
        ) : null}
        <ConversationSurface
          detail={detail}
          artifacts={artifacts}
          threadId={threadId ?? undefined}
          loading={loading}
          lead={
            leadState === "gone" ? undefined : (
              <HomeLead leaving={leadState === "leaving"} onGone={() => setLeadState("gone")}>
                <HomeDay />
              </HomeLead>
            )
          }
          loadError={
            detail && (loadError || contextLoadError) ? (
              <ProductErrorState
                title={
                  loadError
                    ? requestedThreadId
                      ? "This thread could not refresh"
                      : "Threads could not refresh"
                    : "Your artifact could not load"
                }
                detail={
                  loadError
                    ? "The messages shown below are the last loaded copy. Try again to refresh this thread."
                    : "Your messages are here. Artifacts and spaces could not load beside them. Try again."
                }
                className="mb-5 min-h-0 items-start rounded-card border border-[color-mix(in_oklab,var(--danger)_22%,var(--border-default))] bg-[color-mix(in_oklab,var(--danger)_4%,var(--bg-primary))] px-4 py-3 text-left"
                action={
                  <Button variant="primary" size="sm" onClick={retryRouteLoad}>
                    Try again
                  </Button>
                }
              />
            ) : undefined
          }
          liveExchange={runEngine.liveExchange}
          workspaces={workspaces}
          onOpenArtifact={openArtifact}
          onOpenWorkspace={(workspaceId) =>
            router.push(
              `/workspace?workspaceId=${encodeURIComponent(workspaceId)}&threadId=${encodeURIComponent(threadId ?? "")}`,
            )
          }
          onChoice={(choice) =>
            {
              if (!threadId?.trim()) {
                toast.error(
                  "This clarification is no longer linked to a conversation. Reload it before answering.",
                );
                return;
              }
              void runEngine.run(
                choice.title === "Skipped"
                  ? SKIP_QUESTION
                  : choice.description
                    ? `${choice.title}: ${choice.description}`
                    : choice.title,
                [],
                {
                  threadId,
                  clarificationId: choice.clarificationId,
                  choiceKey: choice.key,
                  choiceMessageId: choice.choiceMessageId,
                  executionId: choice.executionId,
                  batchSelections: choice.batchSelections,
                },
              );
            }
          }
          activeCards={activeCards}
          onCardAction={(card, action, target) =>
            void runEngine.onCardAction(card, action, target)
          }
          onCardRevise={(card, revision) => runEngine.revise(card, revision)}
          onRetryRun={runEngine.retry}
          onAnswer={runEngine.answer}
          onEditMessage={threadId ? async (messageId, text) => {
            try {
              await rewindThread({ threadId: threadId as Id<"spectraThreads">, messageId: messageId as Id<"spectraMessages"> });
            } catch (error) {
              toast.error(describeFailure(error, { fallback: "That message could not be edited. Try again." }).message);
              return false;
            }
            void runEngine.run(text, [], { threadId });
            return true;
          } : undefined}
          empty={
            loadError ? (
              <ProductErrorState
                title={
                  requestedThreadId
                    ? "This thread could not load"
                    : "Threads could not load"
                }
                detail={loadError}
                className="mx-auto min-h-[clamp(420px,50vh,620px)] w-full max-w-[820px]"
                action={
                  <Button variant="primary" size="sm" onClick={retryRouteLoad}>
                    Try again
                  </Button>
                }
              />
            ) : null
          }
        />
      </section>

      <SideToggle />
      {studio.isOpen && studio.activeArtifact && !sideTucked ? (
        <BesideRail value={SECOND_ROW}>
        <ArtifactStudio
          mode={studio.mode === "tab" ? "tab" : "split"}
          artifact={studio.activeArtifact}
          artifacts={artifacts}
          tabs={studio.tabs}
          dirtyIds={studio.dirtyIds}
          panelWidth={studioPanelWidth}
          sourceLabel="Chat"
          onPanelWidthChange={setStudioPanelWidth}
          onClose={closeBeside}
          onExpand={(artifact) => void spectraBus.command("work.open", { workId: artifact._id, surface: "full" })}
          onActivateTab={studio.activateTab}
          onCloseTab={studio.closeTab}
          onDirtyChange={studio.setDirty}
          executeApplicationCommand={applicationCommandDispatcher}
        />
        </BesideRail>
      ) : null}
      {runsOpen ? <ChatRunsPanel onClose={closeRuns} /> : null}
    </div>
  );
}
