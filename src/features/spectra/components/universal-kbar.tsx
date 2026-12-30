"use client";

import { profileShown, readPermissions } from "../../../../shared/permissions";
import { requestFullView } from "./full-view-origin";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useConvex, useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/select";
import { usePathname, useSearchParams } from "next/navigation";
import { useSpectraRouter as useRouter } from "@/features/spectra/hooks/use-spectra-router";
import { Icon } from "@/components/icons";
import { SpectraMark } from "@/components/spectra-mark";
import { toast } from "@/components/ui/toast";
import { useFollowAi } from "../collaboration/follow-ai";
import { appSurfaceFromPathname } from "../collaboration/app-choreography";
import { spectraBus } from "../events";
import { useSpectraPreferences } from "../settings/preference-store";
import type { SpectraPreferences } from "../settings/schema/preferences";
import { createApplicationCommandDispatcher } from "../commands/application-dispatcher";
import {
  APP_COMMANDS,
  buildKBarEntries,
  commandContextForKBar,
  KBAR_SEMANTIC_KINDS,
  semanticKBarResults,
  type KBarContext,
  type KBarEntry,
} from "../commands";
import { postSpectra } from "../data/api";
import { useSemanticSearch } from "../semantic/use-semantic";
import { requestViewportAction, type ViewportView } from "../viewport-readiness";
import { isHomePath, threadHref } from "../chat/home-routes";
import { workspaceHref } from "../pages/shell-location";
import { settingsHref } from "../app-map";
import { readIdentity } from "../administration/identity";
import { libraryIndex, useIndexAnswer } from "../library-index/library-index";
import type { IndexRequest } from "../library-index/index-query";
import { understand } from "../library-index/understand";
import { useSearchNames } from "../library-index/use-search-box";
import { continueWork } from "../work-units/open-work";
import type { TreeNode } from "../organization/tree-client";
import { useTreeActions } from "../organization/tree-client";
import { blueprintChoices } from "./blueprint-choices";
import { useSpectraMotion } from "../motion/motion-level";
import { presentNode } from "../artifacts/presentation";
import { FIND_PLACES, matchedRange, placesFor, type FindPlace } from "../find/find-places";
import {
  destinationRows,
  findGroups,
  whollyUnderstood,
  flatRows,
  scopedGroups,
  type FindAction,
  type FindGroup,
  type FindRow,
  type Glyph,
} from "../find/find-rows";
import { useOutsideFinds } from "../find/use-outside-finds";
import { looksLikePrompt } from "../find/prompt-like";
import { OverlayIsland } from "../find/overlay-island";
import { desktopInvoke } from "../desktop/desktop";
import { COMMAND_HANDOFF_EVENT, commandHandoffPath, readCommandHandoff, withoutCommandHandoff, type CommandHandoff } from "../desktop/command-handoff";
import { useRunTabs } from "../island/run-tabs";
import { threadName } from "../threads/threads-model";
import { syncNowFailure } from "../sync/manual-sync";

/*
 * Ctrl+K (docs/workspace/01-map.md, "Ctrl+K: find, open and do"). One box,
 * anywhere: places, things in the Library, things to do, what a connected
 * account has that the Library doesn't yet, and when nothing matches, asking
 * Spectra. Arrows move, Enter opens or runs, Tab fills in.
 */

function routeTarget(href: string): { view: ViewportView; targetId: string } {
  const url = new URL(href, "http://spectra.local");
  if (isHomePath(url.pathname)) {
    return { view: "conversation", targetId: url.searchParams.get("threadId") ?? "chat" };
  }
  if (url.pathname.startsWith("/settings")) {
    return { view: "settings", targetId: url.searchParams.get("section") ?? "settings" };
  }
  if (url.pathname.startsWith("/calendar")) return { view: "calendar", targetId: "calendar" };
  if (url.pathname.startsWith("/workspace")) {
    return { view: "workspace", targetId: url.pathname.split("/")[2] ?? "workspace" };
  }
  const workspaceId = url.searchParams.get("workspaceId");
  if (url.pathname === "/library" && workspaceId) return { view: "workspace", targetId: workspaceId };
  if (url.pathname.startsWith("/library")) {
    const artifactId = url.pathname.split("/")[2];
    return artifactId
      ? { view: "artifact", targetId: decodeURIComponent(artifactId) }
      : { view: "library", targetId: "library" };
  }
  return { view: appSurfaceFromPathname(url.pathname) as ViewportView, targetId: url.pathname };
}

function commandFailureMessage(error: unknown, label: string) {
  const raw = error instanceof Error ? error.message : "";
  if (raw.startsWith("APPLICATION_COMMAND_INVALID_PARAMS"))
    return `${label} needs one more detail.`;
  if (raw.startsWith("APPLICATION_COMMAND_HANDLER_UNAVAILABLE"))
    return `${label} isn't available on this page.`;
  if (raw.includes("TARGET_NOT_FOUND") || raw === "RUN_THREAD_NOT_FOUND")
    return "That's no longer there.";
  if (raw.includes("could not") || raw.includes("Could not")) return raw;
  return `${label} didn't work. Try again.`;
}

function initialContext(pathname: string, searchParams: URLSearchParams, activeRunIds: readonly string[], followingAi: boolean, ai: SpectraPreferences["ai"], mountedArtifactId?: string, mountedArtifactType?: string): KBarContext {
  const segments = pathname.split("/").filter(Boolean);
  const idAfter = (prefix: string) => pathname.startsWith(`/${prefix}/`) ? decodeURIComponent(segments[1] ?? "") : undefined;
  const activeArtifactId = searchParams.get("artifactId") ?? idAfter("library") ?? idAfter("artifacts") ?? mountedArtifactId;
  return {
    pathname,
    activeArtifactId,
    ...(activeArtifactId && activeArtifactId === mountedArtifactId && mountedArtifactType
      ? { activeArtifactType: mountedArtifactType as KBarContext["activeArtifactType"] }
      : {}),
    activeWorkspaceId: searchParams.get("workspaceId") ?? idAfter("workspace"),
    activeThreadId: searchParams.get("threadId") ?? undefined,
    activeRunIds,
    followingAi,
    continueCurrentConversation: ai.continueCurrentConversation,
    permissionProfile: profileShown(readPermissions(ai)),
  };
}

/** Commands Ctrl+K lists as places instead: opening a page is going to it. */
const OPENS_A_PLACE = new Set(["app.devices.open", "app.calendar.open", "app.navigate", "app.work.open", "app.thread.open"]);
const opensAPlace = (entry: KBarEntry) => entry.command.id.startsWith("app.page.") || OPENS_A_PLACE.has(entry.command.id);

const NEW_LABELS: Record<string, string> = { sheets: "spreadsheet", flashcard_deck: "flashcard deck", planner_task: "task" };

/**
 * What the box can make: one "New …" per kind of artifact, and a folder.
 * Built on first use, not at import: the type presentations load in a cycle
 * with the shell, and calling into them while it loads finds them undefined.
 */
let newActions: readonly FindAction[] | null = null;
const NEW_ACTIONS = () => (newActions ??= [
  ...blueprintChoices.map((choice): FindAction => ({
    id: `new:${choice.key}`,
    label: `New ${NEW_LABELS[choice.key] ?? choice.label.toLowerCase()}`,
    glyph: presentNode(choice.key).glyph,
    tint: presentNode(choice.key).color,
    words: ["create", "make", `new ${choice.label.toLowerCase()}`, choice.label],
    within: "Library",
  })),
  { id: "new:folder", label: "New folder", glyph: "folder", words: ["create folder", "make a folder"], within: "Library" },
]);

/** Where the box has been narrowed to, by Tab. */
type Scope =
  | { kind: "inside"; nodeId: string; name: string }
  | { kind: "move"; nodeIds: string[]; name: string }
  /** Only artifacts: what Recent's search in the sidebar opens. */
  | { kind: "works"; name: string };

const WORKS_ONLY: readonly TreeNode["kind"][] = ["work"];

const THINGS: readonly TreeNode["kind"][] = ["folder", "workspace", "work", "thread"];
const PLACES_ONLY: readonly TreeNode["kind"][] = ["folder", "workspace"];
const ARTIFACTS_ONLY: Scope = { kind: "works", name: "Artifacts" };

/** Where Spectra's window stands, from the overlay's corner (overlay.rs, `Place`). */
type WindowPlace = { x: number; y: number; width: number; height: number };

/**
 * Find. As a dialog over the page (Ctrl+K), or as the Ctrl+Space overlay of
 * Spectra for desktop (`variant="overlay"`, the /overlay page): there it is the
 * island at the top of the screen, its threads as tabs over it and Find's rows
 * under it, and whatever it opens opens in Spectra's window while the island
 * glides down to that window's own.
 */
export type KBarRequest = { only?: "works"; handoff?: CommandHandoff };

export function UniversalKBar({ variant = "dialog", asked }: { variant?: "dialog" | "overlay"; /** What was asked of it before its code was here. */ asked?: KBarRequest } = {}) {
  const overlay = variant === "overlay";
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const appRouter = useRouter();
  /** The overlay's way out: Spectra's window opens `path` (set below, once `launch` exists). */
  const launchRef = useRef<(path: string) => void>(() => undefined);
  const router = useMemo(
    () => (overlay ? { ...appRouter, push: (href: string) => launchRef.current(href) } : appRouter),
    [appRouter, overlay],
  );
  const convex = useConvex();
  const { following } = useFollowAi();
  const { preferences, replace: replacePreferences } = useSpectraPreferences();
  const motionLevel = useSpectraMotion();
  const [open, setOpen] = useState(overlay || Boolean(asked && !asked.handoff));
  const [leaving, setLeaving] = useState(false);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope | null>(asked?.only === "works" ? ARTIFACTS_ONLY : null);
  const [selected, setSelected] = useState(0);
  const [parametersFor, setParametersFor] = useState<KBarEntry | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [confirming, setConfirming] = useState<KBarEntry | null>(null);
  const [running, setRunning] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [person, setPerson] = useState({ schoolAdmin: false, operator: false });
  const [activeRunIds, setActiveRunIds] = useState<readonly string[]>(
    () => spectraBus.getQuery("run.active")?.runIds ?? [],
  );
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const treeActions = useTreeActions();
  const syncNow = useMutation(api.bridge.syncNow);
  useEffect(() => spectraBus.subscribe("run.active", ({ runIds }) => {
    setActiveRunIds(runIds);
  }), []);

  const mountedStudio = open && typeof document !== "undefined"
    ? document.querySelector<HTMLElement>("[data-spectra-studio]")
    : null;
  const mountedArtifactId = mountedStudio?.dataset.spectraStudio;
  const mountedArtifactType = mountedStudio?.dataset.spectraType;
  const context = useMemo(
    () => initialContext(
      pathname,
      new URLSearchParams(searchParams.toString()),
      activeRunIds,
      following,
      preferences.ai,
      mountedArtifactId,
      mountedArtifactType,
    ),
    [activeRunIds, following, mountedArtifactId, mountedArtifactType, pathname, preferences.ai, searchParams],
  );
  const readCurrentContext = useCallback(() => {
    const currentStudio = document.querySelector<HTMLElement>("[data-spectra-studio]");
    return initialContext(
      window.location.pathname,
      new URLSearchParams(window.location.search),
      spectraBus.getQuery("run.active")?.runIds ?? activeRunIds,
      following,
      preferences.ai,
      currentStudio?.dataset.spectraStudio,
      currentStudio?.dataset.spectraType,
    );
  }, [activeRunIds, following, preferences.ai]);

  const openKBar = useCallback((request?: { only?: "works" }) => {
    setOpen(true);
    setParametersFor(null);
    setConfirming(null);
    setResultMessage(null);
    setQuery("");
    setScope(request?.only === "works" ? ARTIFACTS_ONLY : null);
    setSelected(0);
  }, []);

  /** `leaving`: the box is opening another page, so it goes at once instead of fading over it. */
  const launchingRef = useRef(false);
  const closeKBar = useCallback((leaving = false) => {
    if (overlay) {
      // What it does next may open Spectra (a launch); otherwise the overlay steps away.
      window.setTimeout(() => {
        if (!launchingRef.current) void desktopInvoke("overlay_hide").catch(() => undefined);
      }, 120);
      return;
    }
    setLeaving(leaving);
    setOpen(false);
    setParametersFor(null);
    setConfirming(null);
    setRunning(false);
  }, [overlay]);

  useEffect(
    () => spectraBus.on("shell.openCommandBar", openKBar),
    [openKBar],
  );

  useEffect(() => {
    if (overlay) return;
    const onShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey) return;
      event.preventDefault();
      if (!open) openKBar();
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [open, openKBar, overlay]);

  // Opening reads the device's index and asks once what changed; who is
  // signed in decides which admin pages are places.
  useEffect(() => {
    if (!open) return;
    void libraryIndex.open().then(() => libraryIndex.catchUp(convex)).catch(() => undefined);
    let live = true;
    void readIdentity()
      .then((identity) => {
        if (!live) return;
        const next = { schoolAdmin: identity?.membership?.role === "school_admin", operator: identity?.account.platformOperator === true };
        setPerson((current) => (current.schoolAdmin === next.schoolAdmin && current.operator === next.operator ? current : next));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [convex, open]);

  // The search box takes focus for the list only. A parameter step focuses its
  // own first field (autoFocus); refocusing the read-only search box here took
  // the cursor away from the value the command had just asked for.
  useEffect(() => {
    if (!open || parametersFor) return;
    inputRef.current?.focus();
  }, [open, parametersFor, confirming]);

  const term = query.trim();
  /* Longer typing is a request: the list steps aside and Enter sends it, no
     "Ask Spectra" row to pick first. Inside a scope it stays a search. */
  const names = useSearchNames(open);
  // Kinds, days, spaces and works said in the search, read the way the Library's own box reads them. Move to… only looks for names.
  const said = useMemo(() => (term && open && scope?.kind !== "move" ? understand(term, { now: Date.now(), names }) : undefined), [names, open, scope?.kind, term]);
  const prompting = open && !parametersFor && !confirming && !scope && looksLikePrompt(query) && !whollyUnderstood(said);
  const listing = open && !parametersFor && !confirming && !prompting;

  // Things, from the Library index on this device (a worker once it is large).
  const lookFor = { term: said?.narrow ? said.words : term, narrow: said?.narrow };
  const indexRequest: IndexRequest | null = !listing
    ? null
    : scope?.kind === "move"
      ? term ? { kind: "search", term, kinds: PLACES_ONLY } : { kind: "quick", view: "recent", kinds: PLACES_ONLY }
      : scope?.kind === "works"
        ? term ? { kind: "search", ...lookFor, kinds: WORKS_ONLY } : { kind: "quick", view: "recent", kinds: WORKS_ONLY }
      : term
        ? { kind: "search", ...lookFor, kinds: THINGS, ...(scope ? { scopeNodeId: scope.nodeId } : {}) }
        : scope
          ? { kind: "children", parentId: scope.nodeId, withoutThreads: true }
          : { kind: "quick", view: "recent", kinds: ["folder", "workspace", "work"] };
  const indexAnswer = useIndexAnswer(indexRequest, 40);
  const indexRows = useMemo(() => indexAnswer ?? [], [indexAnswer]);

  // Artifacts by their words and chats by meaning, from the semantic layer.
  const semantic = useSemanticSearch(query, {
    kinds: [...KBAR_SEMANTIC_KINDS],
    limit: 12,
    enabled: listing && (!scope || scope.kind === "works") && term.length > 1,
    openItemIds: [context.activeArtifactId, context.activeThreadId].filter((id): id is string => Boolean(id)),
  });
  const outside = useOutsideFinds(scope ? "" : query, listing);

  const places = useMemo<FindPlace[]>(() => placesFor(person), [person]);
  const commands = useMemo(
    () => buildKBarEntries(APP_COMMANDS, context, query, []).filter((entry) => !opensAPlace(entry)),
    [context, query],
  );
  const openWork = context.activeArtifactId ? libraryIndex.workNode(context.activeArtifactId) : undefined;
  const actions = useMemo<FindAction[]>(() => {
    const list: FindAction[] = [...NEW_ACTIONS()];
    if (outside.hasComputer) list.push({ id: "sync-now", label: "Sync now", glyph: "syncing", words: ["refresh", "sync computers", "update files"], within: "Your computers" });
    if (openWork) list.push({ id: "move", label: "Move to…", glyph: "folderTree", words: ["move", "file in", "put in"], within: openWork.name, asksWhere: true });
    return list;
  }, [openWork, outside.hasComputer]);

  const groups = useMemo<FindGroup[]>(() => {
    if (scope?.kind === "move") {
      const rows = destinationRows(indexRows, term, new Set(scope.nodeIds));
      return rows.length ? [{ key: "places", title: "Move to", rows }] : [];
    }
    // Artifacts alone: by name and by what is in them, nothing else the box can do.
    if (scope?.kind === "works") {
      if (!term) return scopedGroups(indexRows, term).map((group) => ({ ...group, title: "Recent" }));
      return findGroups({
        query,
        asked: said,
        places: [],
        commands: [],
        actions: [],
        indexRows,
        semantic: semanticKBarResults(semantic.results).filter((result) => result.kind === "artifact"),
        recent: [],
        outside: [],
        looks: [],
        whereIs: (workId) => libraryIndex.workNode(workId),
      }).filter((group) => group.key !== "ask");
    }
    if (scope) return scopedGroups(indexRows, term, said);
    return findGroups({
      query,
      asked: said,
      // A work opens in this window, which the overlay's isn't.
      works: overlay ? [] : names.works,
      places,
      commands,
      actions,
      indexRows: term ? indexRows : [],
      semantic: semanticKBarResults(semantic.results),
      recent: term ? [] : indexRows,
      outside: outside.finds,
      looks: outside.looks,
      whereIs: (workId) => libraryIndex.workNode(workId),
    });
  }, [actions, commands, indexRows, names.works, overlay, outside.finds, outside.looks, places, query, said, scope, semantic.results, term]);
  const rows = useMemo(() => flatRows(groups), [groups]);
  const searching = listing && term.length > 1 && (outside.searching || (semantic.status === "loading" && !semantic.results.length));

  // Emptied (opened again, or cleared), the field is one line again.
  useEffect(() => {
    if (!query && inputRef.current) inputRef.current.style.height = "";
  }, [query]);

  // A new answer puts the cursor back on the best match.
  useEffect(() => setSelected(0), [query, scope]);
  const current = rows[Math.min(selected, rows.length - 1)];
  const currentId = current?.id;
  useEffect(() => {
    if (!currentId) return;
    document.getElementById(`find-${currentId}`)?.scrollIntoView?.({ block: "nearest" });
  }, [currentId]);

  const openRoute = useCallback((href: string) => {
    const target = routeTarget(href);
    return requestViewportAction({
      ...target,
      navigate: () => { router.push(href); },
    });
  }, [router]);

  const openArtifact = useCallback((artifactId: string, surface?: "full" | "panel" | "tile") => {
    return requestViewportAction({
      targetId: artifactId,
      view: "artifact",
      navigate: async () => {
        const listeners = await spectraBus.commandAsync("work.open", {
          workId: artifactId,
          surface: surface ?? "panel",
        });
        if (listeners === 0) {
          // Agent Library and other full-page surfaces own their studio
          // locally; use the canonical Library route when no panel host is
          // mounted rather than inventing a second preview surface.
          if (surface === "full") requestFullView(artifactId);
          router.push(`/library/${encodeURIComponent(artifactId)}`);
        }
      },
    });
  }, [router]);

  const navigate = useCallback((destination: "library" | "calendar" | "settings" | "workspace", targetId?: string) => {
    const href = destination === "library"
      ? targetId ? `/library/${encodeURIComponent(targetId)}` : "/library"
      : destination === "workspace"
        ? workspaceHref(targetId)
        : destination === "settings"
          ? settingsHref(targetId)
          : "/calendar";
    return openRoute(href);
  }, [openRoute]);

  const dispatch = useMemo(() => createApplicationCommandDispatcher({
    openArtifact,
    navigate,
    openRoute,
    openThread: (threadId) => openRoute(threadHref(threadId)),
    addComment: ({ artifactId, body, regionId }) => postSpectra({
      action: "createArtifactComment",
      artifactId,
      commentBody: body,
      regionId: regionId ?? "artifact:structure",
      fallbackExcerpt: regionId ?? "artifact structure",
    }),
    preferences,
    replacePreferences,
  }), [navigate, openArtifact, openRoute, preferences, replacePreferences]);
  const commandContext = useMemo(() => commandContextForKBar(context, dispatch), [context, dispatch]);

  const executeEntry = useCallback(async (entry: KBarEntry, params: Record<string, unknown>) => {
    setRunning(true);
    setResultMessage(null);
    try {
      const currentContext = readCurrentContext();
      let currentTarget: string | undefined;
      let targetField: "artifactId" | "threadId" | "runId" | undefined;
      if (entry.command.id === "app.comments.open" || entry.command.id === "app.comments.add") {
        targetField = "artifactId";
        currentTarget = currentContext.activeArtifactId;
      } else if (entry.command.id === "app.chat.continue") {
        targetField = "threadId";
        currentTarget = currentContext.activeThreadId;
      } else if (entry.command.id === "app.run.stop") {
        targetField = "runId";
        currentTarget = currentContext.activeRunIds[0];
      }
      if (targetField) {
        const rankedTarget = params[targetField];
        if (!currentTarget || rankedTarget !== currentTarget) {
          setResultMessage("What's open changed. Close this and try again.");
          return;
        }
        params = { ...params, [targetField]: currentTarget };
      }
      const currentCommandContext = commandContextForKBar(currentContext, dispatch);
      const value = await entry.command.execute(currentCommandContext, params);
      if (value === false) {
        setResultMessage("Nothing changed.");
        return;
      }
      if (value && typeof value === "object" && value.status !== "completed") {
        setResultMessage(value.message);
        return;
      }
      const message = value && typeof value === "object"
        ? value.message
        : `${entry.label} done.`;
      const effect = value && typeof value === "object"
        ? value.effect
        : entry.command.effect?.kind;
      setResultMessage(message);
      setParametersFor(null);
      setConfirming(null);
      closeKBar(effect !== "toggle" && effect !== "mutate");
      // The bar closes on success, so its status line is never read. A
      // change with nothing new on screen (a setting, a saved edit) says what
      // happened in a toast; navigation and opening show their own result.
      if (effect === "toggle" || effect === "mutate") toast.success(message);
    } catch (error) {
      // The overlay has no page or panel to tell: Spectra's window runs it (command-handoff.ts).
      const handoff = overlay && error instanceof Error && error.message.startsWith("APPLICATION_COMMAND_HANDLER_UNAVAILABLE")
        ? commandHandoffPath(entry.command.id, params)
        : null;
      if (handoff) {
        launchRef.current(handoff);
        return;
      }
      setResultMessage(commandFailureMessage(error, entry.label));
    } finally {
      setRunning(false);
    }
  }, [closeKBar, dispatch, overlay, readCurrentContext]);

  // Spectra's window: a command the overlay handed over, from the open page or on arrival.
  const runHandoff = useCallback((handoff: CommandHandoff) => {
    const command = APP_COMMANDS.find((candidate) => candidate.id === handoff.commandId);
    if (!command || command.visibility === "internal") return;
    const entry: KBarEntry = { id: `command:${command.id}`, command, label: command.title, description: command.description, score: 0 };
    void executeEntry(entry, handoff.params);
  }, [executeEntry]);
  useEffect(() => {
    if (overlay) return;
    const onHandoff = (event: Event) => {
      const detail = (event as CustomEvent<CommandHandoff | undefined>).detail;
      if (detail && typeof detail.commandId === "string") runHandoff(detail);
    };
    window.addEventListener(COMMAND_HANDOFF_EVENT, onHandoff);
    return () => window.removeEventListener(COMMAND_HANDOFF_EVENT, onHandoff);
  }, [overlay, runHandoff]);
  useEffect(() => {
    if (asked?.handoff) runHandoff(asked.handoff);
    // Once: what was asked while the bar was being read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const arrivedHandoff = overlay ? null : readCommandHandoff(new URLSearchParams(searchParams.toString()));
  const arrivedKey = arrivedHandoff ? searchParams.toString() : null;
  useEffect(() => {
    if (!arrivedKey) return;
    const handoff = readCommandHandoff(new URLSearchParams(arrivedKey));
    appRouter.replace(withoutCommandHandoff(pathname, new URLSearchParams(arrivedKey)));
    if (handoff) runHandoff(handoff);
    // Once per address that carries one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivedKey]);

  const startEntry = useCallback((entry: KBarEntry) => {
    const availability = entry.command.availability(commandContext);
    if (availability.state !== "enabled") {
      setResultMessage(availability.state === "disabled" ? availability.reason : "This isn't available here.");
      return;
    }
    const seeded = { ...(entry.params ?? {}) };
    const missing = (entry.command.parameters ?? []).find((parameter) =>
      parameter.required && (seeded[parameter.name] === undefined || seeded[parameter.name] === ""),
    );
    if (missing) {
      setDraft(seeded);
      setParametersFor(entry);
      setResultMessage(null);
      return;
    }
    if (entry.command.effect?.confirmation && entry.command.effect.confirmation !== "none") {
      setConfirming(entry);
      setDraft(seeded);
      setResultMessage(null);
      return;
    }
    void executeEntry(entry, seeded);
  }, [commandContext, executeEntry]);

  const submitParameters = useCallback((event: FormEvent) => {
    event.preventDefault();
    if (!parametersFor) return;
    const missing = (parametersFor.command.parameters ?? []).find((parameter) =>
      parameter.required && (draft[parameter.name] === undefined || draft[parameter.name] === ""),
    );
    if (missing) {
      setResultMessage(`${missing.label} is needed.`);
      return;
    }
    if (parametersFor.command.effect?.confirmation && parametersFor.command.effect.confirmation !== "none") {
      setConfirming(parametersFor);
      return;
    }
    void executeEntry(parametersFor, draft);
  }, [draft, executeEntry, parametersFor]);

  /** Tab: narrow to a folder or a destination, or put the row's name in the box. */
  const fillIn = useCallback((row: FindRow) => {
    if (row.kind === "action" && row.action.asksWhere && openWork) {
      setScope({ kind: "move", nodeIds: [openWork.nodeId], name: openWork.name });
      setQuery("");
      return true;
    }
    if (row.kind === "thing" && row.container && (row.thing.type === "folder" || row.thing.type === "workspace")) {
      const nodeId = row.thing.type === "folder" ? row.thing.nodeId : row.thing.nodeId;
      if (nodeId) {
        setScope({ kind: "inside", nodeId, name: row.label });
        setQuery("");
        return true;
      }
    }
    if (row.kind === "ask" || row.label === query) return false;
    setQuery(row.label);
    return true;
  }, [openWork, query]);

  const addOutside = useCallback(async (row: Extract<FindRow, { kind: "outside" }>) => {
    if (row.outside.state === "added") {
      if (row.outside.workId) {
        closeKBar();
        void openArtifact(row.outside.workId);
      }
      return;
    }
    if (row.outside.state === "adding") return;
    try {
      const workId = await outside.add(row.outside);
      toast.success(`${row.label} is in your Library.`, { action: { label: "Open", onClick: () => void openArtifact(workId) } });
    } catch (error) {
      setResultMessage(error instanceof Error ? error.message : "That couldn't be added. Try again.");
    }
  }, [closeKBar, openArtifact, outside]);

  const ask = useCallback((text: string) => {
    if (!text.trim()) return;
    if (overlay) {
      // Home sends it as a new thread the moment it arrives (chat-shell.tsx, `prompt`).
      launchRef.current(`/home?prompt=${encodeURIComponent(text.trim())}`);
      return;
    }
    closeKBar();
    // The island sends it from the page in view, so Spectra knows where the question was asked.
    spectraBus.emit("island.compose", { text: text.trim(), send: true });
  }, [closeKBar, overlay]);

  const runRow = useCallback((row: FindRow) => {
    switch (row.kind) {
      case "command":
        startEntry(row.entry);
        return;
      case "outside":
        void addOutside(row);
        return;
      case "action":
        if (row.action.asksWhere) {
          fillIn(row);
          return;
        }
        closeKBar(row.action.id.startsWith("new:"));
        if (row.action.id.startsWith("new:")) {
          router.push(`/library?new=${encodeURIComponent(row.action.id.slice(4))}`);
        } else if (row.action.id === "sync-now") {
          void syncNow({})
            .then((answer) => toast.success((answer as { throttled?: boolean }).throttled ? "Already syncing. It'll be done in a moment." : "Syncing your computers now."))
            .catch((error) => toast.error(syncNowFailure(error, "Syncing didn't start. Try again.")));
        }
        return;
      case "destination": {
        if (scope?.kind !== "move") return;
        const name = row.label;
        closeKBar();
        void treeActions
          .move(scope.nodeIds, row.nodeId)
          .then(() => toast.success(`Moved to ${name}.`))
          .catch(() => toast.error(`${scope.name} couldn't be moved there.`));
        return;
      }
      case "ask":
        ask(row.text);
        return;
      default:
        break;
    }
    // A work opens beside the page; everything else opens a page.
    closeKBar(!(row.kind === "thing" && (row.thing.type === "work" || row.thing.type === "unit")));
    if (row.kind === "place") void openRoute(row.href);
    else if (row.kind === "look") void openRoute(`/library?add=${encodeURIComponent(row.sourceKey)}`);
    else if (row.kind === "thing") {
      const thing = row.thing;
      if (thing.type === "unit") continueWork(thing.workUnitId, "overview");
      else if (thing.type === "work")
        void Promise.resolve(dispatch("app.work.open", { workId: thing.workId, surface: "panel", ...(thing.region ? { region: thing.region } : {}) })).catch(() => openArtifact(thing.workId));
      else if (thing.type === "folder") void openRoute(`/library?nodeId=${encodeURIComponent(thing.nodeId)}`);
      else if (thing.type === "workspace") void openRoute(workspaceHref(thing.workspaceId));
      else void openRoute(threadHref(thing.threadId));
    }
  }, [addOutside, ask, closeKBar, dispatch, fillIn, openArtifact, openRoute, router, scope, startEntry, syncNow, treeActions]);

  /* The overlay: the island's glide down to Spectra's own, and its threads as tabs. */
  const headRef = useRef<HTMLDivElement>(null);
  const [landing, setLanding] = useState<{ x: number; y: number } | null>(null);
  const runTabs = useRunTabs({ enabled: overlay });
  const islandTabs = useMemo(
    () =>
      overlay
        ? runTabs
            .filter((tab) => !tab.hiddenAt)
            .slice()
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, 5)
            .map((tab) => ({ threadId: tab.threadId, title: threadName(tab.thread), working: tab.run.status === "running" || tab.run.status === "queued" }))
        : [],
    [overlay, runTabs],
  );
  useEffect(() => {
    if (!overlay) return;
    launchRef.current = (path: string) => {
      if (launchingRef.current) return;
      launchingRef.current = true;
      const head = headRef.current?.getBoundingClientRect();
      const glide = (place: WindowPlace | null) => {
        // Spectra's island sits at the bottom middle of its window.
        const target = place
          ? { x: place.x + place.width / 2, y: place.y + place.height - 64 }
          : { x: window.innerWidth / 2, y: window.innerHeight - 64 };
        setLanding(head ? { x: target.x - (head.left + head.width / 2), y: target.y - (head.top + head.height / 2) } : { x: 0, y: 0 });
      };
      void desktopInvoke<WindowPlace | null>("overlay_open", { path }).then(
        (place) => {
          glide(place);
          window.setTimeout(() => void desktopInvoke("overlay_hide").catch(() => undefined), motionLevel.reduced ? 80 : 640);
        },
        () => {
          // Not in the desktop app (a browser trying /overlay): the glide, then the page.
          glide(null);
          window.setTimeout(() => window.location.assign(path), motionLevel.reduced ? 80 : 640);
        },
      );
    };
  }, [motionLevel.reduced, overlay]);
  useEffect(() => {
    if (!overlay) return;
    const reset = () => {
      launchingRef.current = false;
      setLanding(null);
      setQuery("");
      setScope(null);
      setParametersFor(null);
      setConfirming(null);
      setResultMessage(null);
      setSelected(0);
    };
    const onShow = () => {
      reset();
      window.requestAnimationFrame(() => inputRef.current?.focus());
    };
    window.addEventListener("spectra-overlay-show", onShow);
    window.addEventListener("spectra-overlay-hide", reset);
    return () => {
      window.removeEventListener("spectra-overlay-show", onShow);
      window.removeEventListener("spectra-overlay-hide", reset);
    };
  }, [overlay]);

  const onDialogKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys from a portalled list (an open Select) bubble through React but
    // belong to that list: its Escape closes the list, not this step.
    if (!event.currentTarget.contains(event.target as Node)) return;
    // The overlay has no dialog to step back for it: Escape does it here.
    if (overlay && event.key === "Escape") {
      event.preventDefault();
      if (confirming) setConfirming(null);
      else if (parametersFor) setParametersFor(null);
      else if (scope) setScope(null);
      else void desktopInvoke("overlay_hide").catch(() => undefined);
      return;
    }
    if (parametersFor || confirming) return;
    // A request, or Shift+Enter on anything typed: Spectra is asked at once.
    if (event.key === "Enter" && !event.nativeEvent.isComposing && term && (prompting || (event.shiftKey && !scope))) {
      event.preventDefault();
      ask(query);
      return;
    }
    if (event.key === "Backspace" && scope && !query) {
      event.preventDefault();
      setScope(null);
      return;
    }
    if (!rows.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((value) => (value + 1) % rows.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((value) => (value - 1 + rows.length) % rows.length);
    } else if (event.key === "Tab" && !event.shiftKey && current) {
      if (fillIn(current)) event.preventDefault();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (current) runRow(current);
    }
  };

  const placeholder = parametersFor
    ? "Enter a value…"
    : confirming
      ? "Check this first"
      : scope?.kind === "move"
        ? "Which folder?"
        : scope?.kind === "works"
          ? "Find an artifact"
          : scope
          ? `Find in ${scope.name}`
          : "Find anything, or ask Spectra";

  const body = (
    <>
        <div ref={headRef} className="find-head" data-prompting={prompting || undefined}>
          <span className="find-head-glyph" aria-hidden="true">
            <Icon name="search" size={18} className="find-head-search" />
            <SpectraMark size={18} className="find-head-mark" />
          </span>
          <AnimatePresence initial={false}>
            {scope && !parametersFor && !confirming ? (
              <motion.button
                key={scope.kind + scope.name}
                type="button"
                className="find-scope"
                initial={motionLevel.reduced ? false : { opacity: 0, scale: 0.86, x: -6 }}
                animate={{ opacity: 1, scale: 1, x: 0 }}
                exit={{ opacity: 0, scale: 0.86 }}
                transition={{ type: "spring", stiffness: 520, damping: 32 }}
                onClick={() => setScope(null)}
                aria-label={scope.kind === "move" ? `Moving ${scope.name}. Press to stop` : scope.kind === "works" ? "Only artifacts. Press to look for everything" : `Only in ${scope.name}. Press to look everywhere`}
              >
                {scope.kind === "move" ? (
                  <>Move <span className="find-scope-name">{scope.name}</span> to</>
                ) : scope.kind === "works" ? (
                  <span className="find-scope-name">{scope.name}</span>
                ) : (
                  <>In <span className="find-scope-name">{scope.name}</span></>
                )}
                <Icon name="chevronRight" size={12} />
              </motion.button>
            ) : null}
          </AnimatePresence>
          <textarea
            ref={inputRef}
            rows={1}
            value={parametersFor || confirming ? "" : query}
            onChange={(event) => {
              setQuery(event.target.value);
              setResultMessage(null);
              // The field grows with a request, a few lines at most.
              const field = event.currentTarget;
              field.style.height = "auto";
              field.style.height = `${Math.min(field.scrollHeight, 152)}px`;
            }}
            placeholder={placeholder}
            aria-label="Find anything, or ask Spectra"
            aria-controls="find-list"
            spellCheck={prompting}
            aria-activedescendant={current ? `find-${current.id}` : undefined}
            role="combobox"
            aria-expanded={listing}
            readOnly={Boolean(parametersFor || confirming)}
            className="find-input"
          />
          <button type="button" aria-label="Close" onClick={() => closeKBar()} className="find-close">
            <Icon name="close" size={16} />
          </button>
          <span className="find-searching" data-on={searching || undefined} aria-hidden="true" />
        </div>
        {parametersFor ? (
          <form onSubmit={submitParameters} className="space-y-4 p-4">
            <div>
              <p className="text-caption font-semibold text-[var(--text-primary)]">{parametersFor.label}</p>
              <p className="mt-1 text-caption text-[var(--text-secondary)]">{parametersFor.description}</p>
            </div>
            {(parametersFor.command.parameters ?? []).map((parameter) => {
              const value = draft[parameter.name];
              if (parameter.kind === "toggle") {
                return <label key={parameter.name} className="flex items-center justify-between rounded-chip border border-[var(--border-default)] px-3 py-3 text-caption">
                  <span>{parameter.label}</span>
                  <input type="checkbox" checked={value === true} onChange={(event) => setDraft((current) => ({ ...current, [parameter.name]: event.target.checked }))} />
                </label>;
              }
              if (parameter.kind === "select" && parameter.options?.length) {
                return <SelectField
                  key={parameter.name}
                  label={parameter.label}
                  value={typeof value === "string" ? value : ""}
                  onChange={(next) => setDraft((current) => ({ ...current, [parameter.name]: next }))}
                  options={parameter.options}
                  placeholder="Choose…"
                />;
              }
              const multiline = parameter.kind === "textarea";
              return <label key={parameter.name} className="block space-y-1 text-caption font-medium">
                {parameter.label}
                {multiline ? <textarea autoFocus value={typeof value === "string" ? value : ""} onChange={(event) => setDraft((current) => ({ ...current, [parameter.name]: event.target.value }))} placeholder={parameter.placeholder} rows={5} className="w-full resize-y rounded-chip border border-[var(--border-default)] bg-[var(--bg-primary)] px-3 py-2 text-body font-normal outline-none focus:border-[var(--accent-primary)]" /> : <input autoFocus value={typeof value === "string" ? value : ""} onChange={(event) => setDraft((current) => ({ ...current, [parameter.name]: event.target.value }))} placeholder={parameter.placeholder} className="w-full rounded-chip border border-[var(--border-default)] bg-[var(--bg-primary)] px-3 py-2 text-body font-normal outline-none focus:border-[var(--accent-primary)]" />}
              </label>;
            })}
            {resultMessage ? <p role="status" className="text-caption text-[var(--text-secondary)]">{resultMessage}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setParametersFor(null)}>Back</Button>
              <Button type="submit" variant="primary" size="sm" disabled={running}>{running ? "Working…" : "Continue"}</Button>
            </div>
          </form>
        ) : confirming ? (
          <div className="space-y-4 p-4">
            <div>
              <p className="text-caption font-semibold text-[var(--text-primary)]">{confirming.label}?</p>
              <p className="mt-1 text-caption text-[var(--text-secondary)]">{confirming.command.effect?.outcome ?? confirming.description}</p>
            </div>
            {resultMessage ? <p role="status" className="text-caption text-[var(--text-secondary)]">{resultMessage}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(null)}>Cancel</Button>
              <Button type="button" variant="primary" size="sm" disabled={running} onClick={() => executeEntry(confirming, draft)}>{running ? "Working…" : confirming.label}</Button>
            </div>
          </div>
        ) : (
          <>
            <div ref={listRef} id="find-list" role="listbox" aria-label="Results" className="find-list" hidden={prompting}>
              {groups.map((group) => (
                <div key={group.key} role="group" aria-label={group.title ?? "Ask Spectra"} className="find-group" data-group={group.key}>
                  {group.title ? <p className="find-group-title" aria-hidden="true">{group.title}</p> : null}
                  {group.rows.map((row) => {
                    const index = rows.indexOf(row);
                    const active = row === current;
                    return (
                      <FindRowView
                        key={row.id}
                        row={row}
                        query={term}
                        active={active}
                        reduced={motionLevel.reduced}
                        onHover={() => setSelected(index)}
                        onRun={() => runRow(row)}
                        onTab={() => fillIn(row)}
                      />
                    );
                  })}
                </div>
              ))}
              {!rows.length && scope ? <p className="find-quiet">{scope.kind === "move" ? "No folder by that name." : scope.kind === "works" ? "No artifact by that name." : `Nothing in ${scope.name} by that name.`}</p> : null}
            </div>
            <div className="find-foot">
              {prompting ? (
                <span className="find-keys" aria-hidden="true">
                  <Key>Enter</Key><span>Send to Spectra</span>
                  <Key>Esc</Key><span>Close</span>
                </span>
              ) : (
              <span className="find-keys" aria-hidden="true">
                <Key>↑</Key><Key>↓</Key><span>Move</span>
                <Key>Enter</Key><span>{current?.kind === "ask" ? "Ask" : current?.kind === "outside" ? "Add" : "Open"}</span>
                {current && canFill(current, query) ? <><Key>Tab</Key><span>{(current.kind === "thing" && current.container) || (current.kind === "action" && current.action.asksWhere) ? "Narrow" : "Fill in"}</span></> : null}
                {term && !scope ? <><Key>Shift</Key><Key>Enter</Key><span>Ask</span></> : null}
                <Key>Esc</Key><span>{scope ? "Back" : "Close"}</span>
              </span>
              )}
              {resultMessage ? <span role="status" className="find-status">{resultMessage}</span> : null}
            </div>
          </>
        )}
    </>
  );

  if (overlay) {
    return (
      <OverlayIsland
        landing={landing}
        reduced={motionLevel.reduced}
        tabs={islandTabs}
        onTab={(threadId) => launchRef.current(threadHref(threadId))}
        onAway={() => void desktopInvoke("overlay_hide").catch(() => undefined)}
        onKeyDown={onDialogKeyDown}
      >
        {body}
      </OverlayIsland>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeKBar();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        hideCloseButton
        onKeyDown={onDialogKeyDown}
        onEscapeKeyDown={(event) => {
          // Escape steps back one level; only the list closes the bar.
          if (confirming) setConfirming(null);
          else if (parametersFor) setParametersFor(null);
          else if (scope) setScope(null);
          else return;
          event.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
        overlayClassName={leaving ? "find-leaving" : undefined}
        className={`find-box top-[12vh] max-w-[min(680px,calc(100vw-24px))] translate-y-0 gap-0 overflow-hidden p-0${leaving ? " find-leaving" : ""}`}
      >
        <DialogTitle className="sr-only">Find anything</DialogTitle>
        {body}
      </DialogContent>
    </Dialog>
  );
}

function canFill(row: FindRow, query: string) {
  if (row.kind === "ask") return false;
  if (row.kind === "thing" && row.container) return true;
  if (row.kind === "action" && row.action.asksWhere) return true;
  return row.label !== query;
}

function Key({ children }: { children: ReactNode }) {
  return <kbd className="find-key">{children}</kbd>;
}

function GlyphView({ glyph }: { glyph: Glyph }) {
  if (typeof glyph === "string") return <Icon name={glyph} size={16} />;
  const Component = glyph;
  return <Component className="h-4 w-4" />;
}

/** The typed letters, drawn a little stronger where the name holds them. */
function Marked({ text, query }: { text: string; query: string }) {
  const range = matchedRange(text, query);
  if (!range) return <>{text}</>;
  return (
    <>
      {text.slice(0, range[0])}
      <mark className="find-mark">{text.slice(range[0], range[1])}</mark>
      {text.slice(range[1])}
    </>
  );
}

function FindRowView({ row, query, active, reduced, onHover, onRun, onTab }: { row: FindRow; query: string; active: boolean; reduced: boolean; onHover: () => void; onRun: () => void; onTab: () => void }) {
  const ask = row.kind === "ask";
  return (
    <div
      id={`find-${row.id}`}
      role="option"
      aria-selected={active}
      aria-label={ask ? `Ask Spectra: ${row.label}` : row.within ? `${row.label}, ${row.within}` : row.label}
      data-find-row={row.id}
      data-kind={row.kind}
      data-active={active || undefined}
      className="find-row"
      onMouseMove={onHover}
      onClick={onRun}
    >
      {active ? (
        <motion.span
          layoutId="find-cursor"
          className="find-cursor"
          transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 700, damping: 44, mass: 0.6 }}
          aria-hidden="true"
        />
      ) : null}
      <span className="find-tile" data-kind={row.kind} style={row.tint ? { color: row.tint } : undefined} aria-hidden="true">
        {ask ? <SpectraMark size={18} /> : <GlyphView glyph={row.glyph} />}
      </span>
      <span className="find-text">
        {ask ? (
          <span className="find-label">
            <span className="find-ask-lead">Ask Spectra</span> <span className="find-ask-words">“{row.label}”</span>
          </span>
        ) : (
          <span className="find-label">
            <Marked text={row.label} query={query} />
          </span>
        )}
        {row.within && !ask ? <span className="find-within">{row.within}</span> : null}
      </span>
      {row.kind === "outside" ? (
        <button
          type="button"
          className="find-add"
          data-state={row.outside.state}
          onClick={(event) => {
            event.stopPropagation();
            onRun();
          }}
          aria-label={row.outside.state === "added" ? `Open ${row.label}` : `Add ${row.label} to your Library`}
        >
          {row.outside.state === "adding" ? <span className="find-add-spin" aria-hidden="true" /> : row.outside.state === "added" ? <Icon name="check" size={14} /> : <Icon name="add" size={14} />}
          <span>{row.outside.state === "added" ? "Added" : row.outside.state === "adding" ? "Adding" : "Add"}</span>
        </button>
      ) : active && (row.kind === "thing" && row.container) ? (
        <button
          type="button"
          className="find-hint"
          onClick={(event) => {
            event.stopPropagation();
            onTab();
          }}
          aria-label={`Look only in ${row.label}`}
        >
          <kbd className="find-key">Tab</kbd>
        </button>
      ) : active ? (
        <Icon name={ask ? "send" : row.kind === "action" && row.action.asksWhere ? "chevronRight" : "arrowRight"} size={14} className="find-go" />
      ) : null}
    </div>
  );
}

/** The places Ctrl+K and the AI's `app.navigate` open by id. */
export { FIND_PLACES };
