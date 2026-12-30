"use client";

import { objectAttrs } from "@/components/ui/spectra-targets";
import { useHiddenTypes } from "./hidden-types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useConvex, useMutation, usePaginatedQuery } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import type { FunctionReference } from "convex/server";
import { createKeptWork } from "../bridge/device-works";
import { removeBridgeFolder } from "../bridge/client";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { useAuthedArgs } from "../data/use-authed-args";
import { identityFailureMessage } from "@/components/ui/truthful-state";
import { libraryIndex, useIndexAnswer, useIndexSince } from "../library-index/library-index";
import { answersSearch, hiddenThere, isTypeAsked, passes, typeThere, type IndexRequest } from "../library-index/index-query";
import type { Understood } from "../library-index/understand";

/**
 * The tree's client. Every read here is a live Convex subscription, so a rename
 * or a move lands on every open surface without a refetch — which is what makes
 * identity feel single rather than copied (D40).
 *
 * While a live answer loads, lists draw from the Library index on the device
 * (library-index/), and every live answer is written back to it. The live
 * answer always wins: if a row is wrong, the server is wrong.
 */

export type TreeNode = {
  nodeId: string;
  parentId: string | null;
  kind: "folder" | "workspace" | "work" | "thread" | "link";
  name: string;
  sourceId?: string;
  orderKey: string;
  workspaceContextId?: string;
  pinned: boolean;
  /** A folder's own colour. */
  color?: string;
  isContainer: boolean;
  childCount?: number;
  createdAt: number;
  updatedAt: number;
  /** When the thing itself last changed — what every recency view orders by. */
  activityAt: number;
  /** In bytes, to two figures; places have none. */
  size?: number;
  /** The work type, as the type filter keys on it. */
  typeKey?: string;
  trashedAt?: number;
  /** A synced folder whose contents all moved elsewhere: kept out of lists. */
  tucked?: true;
  /** Brought back by a new file from its source: "New files" until opened. */
  returned?: true;
  /** A work in a workspace that its people can see; absent, it is private to its author. */
  sharedWithWorkspace?: boolean;
  /** A folder of theirs shared with people (features/spectra/places). */
  sharedOut?: true;
  /** Kept to its owner in a shared folder. */
  keptPrivate?: true;
  target?: {
    nodeId: string;
    kind: TreeNode["kind"];
    name: string;
    sourceId?: string;
    /** A linked work's type, so its card draws as that work. */
    typeKey?: string;
    nativeFormat?: string;
    color?: string;
    available: boolean;
  };
  workspace?: {
    workspaceId: string;
    title: string;
    icon?: string;
    color?: string;
    /** The engraving on its cover, when its name does not already say it. */
    motif?: string;
    status: "active" | "archived";
    starterKey?: string;
    isClass?: boolean;
  };
  source?: {
    blueprintKey?: string;
    title?: string;
    summary?: string;
    updatedAt: number;
    available: boolean;
    owned: boolean;
    shared: boolean;
    aiState?: string;
    storageHome?: "device";
    storageStoreId?: string;
    /** The Office or OneNote format the work came from, so it wears that app's icon. */
    nativeFormat?: string;
  };
  /** The connection it syncs with (`computer:<id>`, `cloud:<id>`); absent when made or uploaded in Spectra. */
  from?: string;
  /** Present on flat listings (search, quick views) so a row stays locatable. */
  parentPath?: string[];
};

export type QuickViewKey = "recent" | "favorites" | "shared";

export type LiveIdentity = {
  kind: "work" | "thread" | "workspace";
  sourceId: string;
  nodeId: string;
  name: string;
  summary?: string;
  blueprintKey?: string;
  activityAt: number;
  workspaceContextId?: string;
  workspaceTitle?: string;
  pinned: boolean;
};

const EMPTY_LIVE_IDENTITIES: LiveIdentity[] = [];

const ROOT = "root";
const nodeArg = (parentId: string | null) => (parentId ?? ROOT) as string;

type PageStatus = "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";

/**
 * A live page with the device's index under it: until the first live page
 * lands, the index's rows are shown and the page reads as loading more. Live
 * rows are written back; a complete live list also drops what it no longer holds.
 */
function useIndexed<T extends TreeNode>(
  live: { results: T[]; status: PageStatus },
  request: IndexRequest | null,
  pageSize: number,
) {
  const waiting = live.status === "LoadingFirstPage";
  // As many rows as the live page will bring, so nothing jumps when it lands.
  const fromIndex = useIndexAnswer(request && waiting ? request : null, pageSize);
  const requestKey = request ? JSON.stringify(request) : null;
  useEffect(() => {
    if (!request || waiting) return;
    libraryIndex.upsert(live.results);
    // Only a whole folder can say what left it; searches and quick views only add.
    if (request.kind !== "children" || live.status !== "Exhausted") return;
    const seen = new Set(live.results.map((row) => row.nodeId));
    libraryIndex.remove(
      libraryIndex.answerNow(request, Number.MAX_SAFE_INTEGER).filter((row) => !seen.has(row.nodeId)).map((row) => row.nodeId),
    );
    // The request key stands for the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.results, live.status, requestKey, waiting]);
  const showIndex = waiting && fromIndex !== null && fromIndex.length > 0;
  useEffect(() => {
    // Page timings (06) can tell a list drawn from the device from one that waited.
    if (showIndex && typeof performance !== "undefined") performance.mark("spectra:library-from-device");
  }, [showIndex]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => (request ? live.results.filter((row) => passes(row, request)) : live.results), [live.results, requestKey]);
  return {
    nodes: (showIndex ? fromIndex : shown) as T[],
    status: (showIndex ? "LoadingMore" : live.status) as PageStatus,
    fromDevice: showIndex,
  };
}

/** How many artifacts and threads each workspace holds. */
export function useWorkspaceTallies(workspaceIds: readonly string[]) {
  const key = [...workspaceIds].sort().join(",");
  const ids = useMemo(() => (key ? key.split(",") : []), [key]);
  return useQuery(api.orgTree.workspaceTallies, ids.length ? { workspaceIds: ids } : "skip") ?? null;
}

/** A place to go into: a folder or workspace, or a reference to one. */
export function isPlaceNode(node: TreeNode): boolean {
  if (node.kind === "folder" || node.kind === "workspace") return true;
  return node.kind === "link" && (node.target?.kind === "folder" || node.target?.kind === "workspace");
}

/**
 * The folders inside a place, in the place's own order: the order the List
 * view shows and a person arranges. A folder that arrives joins the end, so
 * nothing already on the shelf moves while a sync brings in folders, and every
 * folder shows at once, however many files sit beside them. A reference to a
 * folder lives among the files and is put after them by the shelf.
 */
export function useShelfFolders(placeId: string, enabled = true) {
  return useTreeChildren(placeId, { sortKey: "manual", typeFilter: "folder", pageSize: 100, enabled });
}

/** The children of one folder, paginated so a 2k-item folder still opens fast. */
export function useTreeChildren(
  parentId: string | null,
  options?: {
    enabled?: boolean;
    pageSize?: number;
    sortKey?: "manual" | "name" | "updated" | "type" | "size";
    direction?: "asc" | "desc";
    typeFilter?: string;
    /** Leave threads out: they live behind the Threads button. */
    withoutThreads?: boolean;
    /** Kinds to leave out here whatever the reader hides. Constant for the caller. */
    withoutType?: string | readonly string[];
  },
) {
  const chosenHidden = useHiddenTypes();
  const withoutKey = [options?.withoutType ?? []].flat().join(",");
  const hiddenTypes = useMemo(() => {
    const left = withoutKey ? withoutKey.split(",").filter((type) => !chosenHidden?.includes(type)) : [];
    return left.length ? [...(chosenHidden ?? []), ...left] : chosenHidden;
  }, [chosenHidden, withoutKey]);
  const enabled = options?.enabled ?? true;
  const result = usePaginatedQuery(
    api.orgTree.listChildren,
    useAuthedArgs(
      enabled
        ? {
            parentId: nodeArg(parentId),
            sortKey: options?.sortKey,
            direction: options?.direction,
            typeFilter: typeThere(options?.typeFilter),
            hiddenTypes: hiddenThere(hiddenTypes),
            withoutThreads: options?.withoutThreads,
          }
        : "skip",
    ),
    { initialNumItems: options?.pageSize ?? 50 },
  );
  const indexed = useIndexed(
    { results: result.results as unknown as TreeNode[], status: result.status },
    enabled
      ? {
          kind: "children",
          parentId,
          sortKey: options?.sortKey,
          direction: options?.direction,
          typeFilter: options?.typeFilter,
          hiddenTypes,
          withoutThreads: options?.withoutThreads,
        }
      : null,
    options?.pageSize ?? 50,
  );
  return {
    nodes: indexed.nodes,
    status: indexed.status,
    loadMore: result.loadMore,
    isLoading: indexed.status === "LoadingFirstPage",
    fromDevice: indexed.fromDevice,
  };
}

/** Containers under a parent, for the navigation rail. */
export function useTreeContainers(parentId: string | null, enabled = true) {
  const result = usePaginatedQuery(
    api.orgTree.containersPage,
    useAuthedArgs(enabled ? { parentId: nodeArg(parentId) } : "skip"),
    { initialNumItems: 50 },
  );
  const indexed = useIndexed(
    { results: result.results as unknown as TreeNode[], status: result.status },
    enabled ? { kind: "children", parentId, containers: true } : null,
    50,
  );
  return { nodes: indexed.nodes, status: indexed.status, loadMore: result.loadMore };
}

export function useTreePath(nodeId: string | null) {
  const result = useQuery(
    api.orgTree.path,
    useAuthedArgs(nodeId ? { nodeId } : "skip"),
  );
  if (!result) return null;
  return {
    node: result.node as unknown as TreeNode,
    ancestors: result.ancestors as unknown as TreeNode[],
    depth: result.depth,
    maxDepth: result.maxDepth,
  };
}

export function useTreeSearch(
  term: string,
  kinds?: TreeNode["kind"][],
  scopeNodeId?: string | null,
  typeFilter?: string,
) {
  const hiddenTypes = useHiddenTypes();
  const trimmed = term.trim();
  const result = usePaginatedQuery(
    api.orgTree.searchPage,
    useAuthedArgs(
      trimmed.length >= 2
        ? {
            term: trimmed,
            kinds,
            typeFilter: typeThere(typeFilter),
            hiddenTypes: hiddenThere(hiddenTypes),
            scopeNodeId: scopeNodeId ?? undefined,
          }
        : "skip",
    ),
    { initialNumItems: 50 },
  );
  const indexed = useIndexed(
    { results: result.results as unknown as TreeNode[], status: result.status },
    trimmed.length >= 2 ? { kind: "search", term: trimmed, kinds, scopeNodeId, typeFilter, hiddenTypes } : null,
    50,
  );
  return {
    active: trimmed.length >= 2,
    results: indexed.nodes,
    status: indexed.status,
    loadMore: result.loadMore,
    fromDevice: indexed.fromDevice,
  };
}

const NO_ROWS: TreeNode[] = [];
/** How many answers a search that was understood shows; past this, more words find it sooner. */
const UNDERSTOOD_LIMIT = 200;
const FOUND_WITHOUT_WORDS: TreeNode["kind"][] = ["folder", "workspace", "work"];

/**
 * The Library's search box. Words alone are a name search. Once more was
 * understood (library-index/understand.ts) the device's index answers, because
 * it holds the kinds, days and places of everything, and one subscription to
 * what changed since keeps it live. A device without the whole index reads
 * names and recent things from the server and keeps the ones that fit.
 */
export function useLibrarySearch({ words, narrow }: Pick<Understood, "words" | "narrow">, scopeNodeId?: string | null, typeFilter?: string) {
  const hiddenTypes = useHiddenTypes();
  const byName = useTreeSearch(narrow ? "" : words, undefined, scopeNodeId, typeFilter);

  const since = useIndexSince();
  const [from, setFrom] = useState<number | null>(null);
  const on = narrow !== null;
  // The moment the search began: a later one would start a subscription of its own.
  if (on && from === null && since !== null) setFrom(since);
  if (!on && from !== null) setFrom(null);
  const changes = useQuery(api.libraryIndex.changesSince, useAuthedArgs(on && from !== null ? { since: from, paginationOpts: { cursor: null, numItems: 200 } } : "skip"));
  useEffect(() => {
    if (!changes || changes.reload) return;
    libraryIndex.upsert(changes.page as unknown as TreeNode[]);
    libraryIndex.remove(changes.removed);
  }, [changes]);
  const answer = useIndexAnswer(narrow ? { kind: "search", term: words, narrow, scopeNodeId, typeFilter, hiddenTypes } : null, UNDERSTOOD_LIMIT);

  const ask = on && since === null;
  const place = narrow?.spaceIds?.length === 1 ? narrow.spaceIds[0] : (scopeNodeId ?? undefined);
  const byWords = usePaginatedQuery(
    api.orgTree.searchPage,
    useAuthedArgs(ask && words.length >= 2 ? { term: words, scopeNodeId: place } : "skip"),
    { initialNumItems: 50 },
  );
  const called = usePaginatedQuery(
    api.orgTree.searchPage,
    useAuthedArgs(ask && narrow!.literal !== words ? { term: narrow!.literal, scopeNodeId: scopeNodeId ?? undefined } : "skip"),
    { initialNumItems: 50 },
  );
  const latest = usePaginatedQuery(
    api.orgTree.quickViewPage,
    useAuthedArgs(ask && words.length < 2 ? { view: "recent" as const, kinds: narrow!.types?.includes("thread") ? undefined : FOUND_WITHOUT_WORDS, scopeNodeId: place } : "skip"),
    { initialNumItems: 100 },
  );
  const main = words.length >= 2 ? byWords : latest;
  const asked = useMemo(() => {
    if (!ask || !narrow) return NO_ROWS;
    const known = new Map([...main.results, ...called.results].map((row) => [row.nodeId as string, row as unknown as TreeNode]));
    return [...known.values()]
      .filter((row) => passes(row, { hiddenTypes }) || isTypeAsked(row, narrow))
      .map((row) => ({ row, rank: answersSearch(row, words, narrow) }))
      .filter(({ rank }) => rank >= 0)
      .sort((a, b) => b.rank - a.rank || b.row.activityAt - a.row.activityAt)
      .map(({ row }) => row);
  }, [ask, called.results, hiddenTypes, main.results, narrow, words]);
  // The narrowing happens after the reading, so a short page asks for the next by itself, a few times.
  const more = useRef({ key: "", times: 0 });
  const key = narrow ? JSON.stringify([words, narrow]) : "";
  useEffect(() => {
    if (more.current.key !== key) more.current = { key, times: 0 };
    if (!ask || main.status !== "CanLoadMore" || asked.length >= 30 || more.current.times >= 8) return;
    more.current.times += 1;
    main.loadMore(100);
  }, [ask, asked.length, key, main]);

  if (!narrow) return byName;
  return ask
    ? { active: true, results: asked, status: main.status as PageStatus, loadMore: main.loadMore, fromDevice: false }
    : { active: true, results: (answer ?? NO_ROWS) as TreeNode[], status: (answer ? "Exhausted" : "LoadingFirstPage") as PageStatus, loadMore: () => undefined, fromDevice: true };
}

export function useTreeQuickView(
  view: QuickViewKey | null,
  kinds?: TreeNode["kind"][],
  scopeNodeId?: string | null,
  typeFilter?: string,
) {
  const hiddenTypes = useHiddenTypes();
  const result = usePaginatedQuery(
    api.orgTree.quickViewPage,
    useAuthedArgs(
      view
        ? { view, kinds, typeFilter: typeThere(typeFilter), hiddenTypes: hiddenThere(hiddenTypes), scopeNodeId: scopeNodeId ?? undefined }
        : "skip",
    ),
    { initialNumItems: 50 },
  );
  const indexed = useIndexed(
    { results: result.results as unknown as TreeNode[], status: result.status },
    view ? { kind: "quick", view, kinds, scopeNodeId, typeFilter, hiddenTypes } : null,
    50,
  );
  return {
    nodes: indexed.nodes,
    status: indexed.status,
    loadMore: result.loadMore,
    fromDevice: indexed.fromDevice,
  };
}

export function useTreeTrash(enabled: boolean) {
  const result = usePaginatedQuery(api.orgTree.trashPage, useAuthedArgs(enabled ? {} : "skip"), { initialNumItems: 50 });
  return {
    nodes: (result.status === "LoadingFirstPage" ? null : result.results) as TreeNode[] | null,
    status: result.status,
    loadMore: result.loadMore,
  };
}

/**
 * The node a work, thread or workspace lives at. A workspace surface needs this
 * to scope itself: the reader picked a workspace, but the tree is addressed by
 * node.
 */
export function useTreePlacement(
  kind: "work" | "thread" | "workspace",
  sourceId: string | null | undefined,
) {
  const result = useQuery(
    api.orgTree.placementForSource,
    useAuthedArgs(sourceId ? { kind, sourceId } : "skip"),
  );
  if (!result) return null;
  return {
    node: result.node as unknown as TreeNode,
    ancestors: result.ancestors as unknown as TreeNode[],
  };
}

/** One bounded subscription for the objects already open in the shell. */
export function useLiveOrgIdentities(
  sources: ReadonlyArray<{
    kind: LiveIdentity["kind"];
    sourceId: string;
  }>,
) {
  const boundedSources = useMemo(() => sources.slice(0, 64), [sources]);
  const result = useQuery(
    api.orgTree.liveIdentities,
    useAuthedArgs(
      boundedSources.length ? { sources: boundedSources } : "skip",
    ),
  );
  return result ? (result.identities as LiveIdentity[]) : EMPTY_LIVE_IDENTITIES;
}

const OFFLINE = "You're offline. Try this again once you're back.";
const offline = () => typeof navigator !== "undefined" && !navigator.onLine;

/** Library transactions have no durable offline queue. Reject before enqueueing. */
function useOnlineTreeMutation<Mutation extends FunctionReference<"mutation">>(
  reference: Mutation,
) {
  const mutation = useMutation(reference);
  return useCallback((...args: Parameters<typeof mutation>) => {
    if (offline()) return Promise.reject(new Error(OFFLINE));
    return mutation(...args);
  }, [mutation]);
}

const TRASH_AT_ONCE = 25;

/**
 * Everything that was in the Trash when this began, not only what the page has
 * read so far; a few at a time, each a write of its own. One that can't be done
 * (somebody just restored it) stays, and the others go on.
 */
export async function throughTrash<Id extends string>(ask: (until?: number) => Promise<{ nodeIds: Id[]; until: number }>, act: (nodeIds: Id[]) => Promise<unknown>) {
  const tried = new Set<string>();
  let until: number | undefined;
  let done = 0;
  let failed: unknown;
  for (;;) {
    const read = await ask(until);
    until ??= read.until;
    // What was already tried and still stands there is not tried twice, so this always ends.
    const nodeIds = read.nodeIds.filter((nodeId) => !tried.has(nodeId));
    if (nodeIds.length === 0) {
      if (failed) throw failed;
      return done;
    }
    for (let at = 0; at < nodeIds.length; at += TRASH_AT_ONCE) {
      const some = nodeIds.slice(at, at + TRASH_AT_ONCE);
      for (const nodeId of some) tried.add(nodeId);
      try {
        await act(some);
        done += some.length;
      } catch (error) {
        failed ??= error;
        let went = 0;
        if (some.length > 1) for (const nodeId of some) await act([nodeId]).then(() => { went += 1; }, () => undefined);
        // None of them: it isn't about one of them, so the rest would fail too.
        if (!went) throw error;
        done += went;
      }
    }
  }
}

/**
 * Every write the organizer can perform. Each one is a single server
 * transaction: the client never sequences a move out of two calls, because a
 * half-applied move is a lost item.
 */
export function useTreeActions() {
  const createFolder = useOnlineTreeMutation(api.orgTree.createFolder);
  const rename = useOnlineTreeMutation(api.orgTree.rename);
  const move = useOnlineTreeMutation(api.orgTree.move);
  const folderOf = useOnlineTreeMutation(api.orgTree.folderOf);
  const undoFolderOf = useOnlineTreeMutation(api.orgTree.undoFolderOf);
  const trash = useOnlineTreeMutation(api.orgTree.trash);
  const restore = useOnlineTreeMutation(api.orgTree.restore);
  const purge = useOnlineTreeMutation(api.orgTree.purge);
  const setPinned = useOnlineTreeMutation(api.orgTree.setPinned);
  const createReference = useOnlineTreeMutation(api.orgTree.createReference);
  const ensureRoots = useOnlineTreeMutation(api.orgTree.ensureAccountRoots);
  const createWork = useOnlineTreeMutation(api.spectraArtifacts.create);
  const convex = useConvex();

  return useMemo(() => {
    const allInTrash = (act: (nodeIds: Id<"orgNodes">[]) => Promise<unknown>) =>
      throughTrash<Id<"orgNodes">>((until) => convex.query(api.orgTree.trashIds, until === undefined ? {} : { until }), act);
    return {
      createFolder: (name: string, parentId: string | null) =>
        createFolder({ name, parentId: nodeArg(parentId) }),
      rename: (nodeId: string, name: string) =>
        rename({ nodeId: nodeId as Id<"orgNodes">, name }),
      move: (
        nodeIds: string[],
        parentId: string | null,
        neighbours?: { beforeSiblingId?: string; afterSiblingId?: string },
      ) =>
        move({
          nodeIds: nodeIds as Id<"orgNodes">[],
          parentId: nodeArg(parentId),
          beforeSiblingId:
            (neighbours?.beforeSiblingId as Id<"orgNodes">) ?? undefined,
          afterSiblingId:
            (neighbours?.afterSiblingId as Id<"orgNodes">) ?? undefined,
        }),
      /** A new folder holding these, made where the first of them lives. */
      folderOf: (nodeIds: string[], name?: string) =>
        folderOf({ nodeIds: nodeIds as Id<"orgNodes">[], name }),
      undoFolderOf: (folderId: string, previous: readonly { nodeId: string; parentId: string | null }[]) =>
        undoFolderOf({
          folderId: folderId as Id<"orgNodes">,
          previous: previous as { nodeId: Id<"orgNodes">; parentId: Id<"orgNodes"> | null }[],
        }),
      trash: async (nodeIds: string[]) => {
        const result = await trash({ nodeIds: nodeIds as Id<"orgNodes">[] });
        // A notebook's folder deleted here: this computer stops it now, even
        // with OneNote closed. Another computer, or an older server, stops it
        // on its next pass.
        for (const grantId of (result as { stoppedGrants?: string[] } | undefined)?.stoppedGrants ?? []) void removeBridgeFolder(grantId).catch(() => undefined);
        return result;
      },
      restore: (nodeIds: string[]) =>
        restore({ nodeIds: nodeIds as Id<"orgNodes">[] }),
      purge: (nodeIds: string[]) =>
        purge({ nodeIds: nodeIds as Id<"orgNodes">[] }),
      restoreAll: () => allInTrash((nodeIds) => restore({ nodeIds })),
      emptyTrash: () => allInTrash((nodeIds) => purge({ nodeIds })),
      setPinned: (nodeId: string, pinned: boolean) =>
        setPinned({ nodeId: nodeId as Id<"orgNodes">, pinned }),
      createReference: (targetNodeId: string, parentId: string | null) =>
        createReference({
          targetNodeId: targetNodeId as Id<"orgNodes">,
          parentId: nodeArg(parentId),
        }),
      ensureRoots: () => ensureRoots({}),
      createWorkHere: (input: {
        blueprintKey: string;
        title: string;
        summary?: string;
        content?: unknown;
        parentId: string | null;
      }) =>
        // Offline fails at once, before asking where the work is kept.
        offline() ? Promise.reject(new Error(OFFLINE)) : createKeptWork(input, (home) =>
          createWork({
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            blueprintKey: input.blueprintKey as any,
            title: input.title,
            summary: input.summary,
            content: input.content,
            source: "manual",
            parentNodeId: (input.parentId ?? ROOT) as Id<"orgNodes"> | "root",
            ...home,
          }),
        ),
    };
  },
    [
      convex,
      createFolder,
      rename,
      move,
      folderOf,
      undoFolderOf,
      trash,
      restore,
      purge,
      setPinned,
      createReference,
      ensureRoots,
      createWork,
    ],
  );
}

/**
 * LIBRARY_* codes are organizer/command preconditions, never connectivity.
 * Map them the same way describeFailure maps AUTH_* — raw codes must not reach
 * toasts or agent outcomes as the only user-visible text.
 */
function libraryFailureMessage(raw: string): string | null {
  if (/LIBRARY_FOLDER_NAME_REQUIRED/i.test(raw))
    return "Enter a folder name first.";
  if (/LIBRARY_TARGETS_REQUIRED/i.test(raw)) return "Select something first.";
  if (/LIBRARY_RENAME_PARAMS_REQUIRED/i.test(raw))
    return "Choose one item and enter a new name.";
  if (/LIBRARY_DESTINATION_REQUIRED/i.test(raw))
    return "Choose where to put it.";
  if (/\bLIBRARY_[A-Z0-9_]+\b/.test(raw))
    return "Could not update the Library. Try again.";
  return null;
}

/** A stable failure message: the server's reason, or a plain fallback. */
export function treeFailureMessage(error: unknown, fallback: string) {
  /* The sentence we wrote, from the ConvexError data production keeps. A
     redacted frame with no words reads as empty; use the fallback. */
  const message = error instanceof Error ? readConvexError(error).message : "";
  /* AUTH_* identity codes must win over LIBRARY_* if a frame ever carries both
     (LIBRARY catch-all must not mask sign-in / school membership failures). */
  return (
    identityFailureMessage(message) ??
    libraryFailureMessage(message) ??
    (message || fallback)
  );
}

export function useTreeErrorReporter(report: (message: string) => void) {
  return useCallback(
    (error: unknown, fallback: string) => {
      report(treeFailureMessage(error, fallback));
    },
    [report],
  );
}

/** The App Map's object type for a Library node. */
const NODE_OBJECT_TYPE: Record<TreeNode["kind"], string> = {
  work: "artifact",
  folder: "folder",
  workspace: "workspace",
  thread: "thread",
  link: "link",
};

/** `data-spectra-object` for a Library row or tile: the AI's performer finds it by its node id. */
export function nodeObjectAttrs(node: Pick<TreeNode, "kind" | "nodeId" | "keptPrivate" | "sharedWithWorkspace">) {
  return {
    ...objectAttrs(NODE_OBJECT_TYPE[node.kind], node.nodeId),
    // Who else may know it is here, for a cursor on it (places/place-hands.ts).
    ...(node.keptPrivate ? { "data-shared-with": "nobody" } : node.sharedWithWorkspace ? { "data-shared-with": "space" } : {}),
  };
}
