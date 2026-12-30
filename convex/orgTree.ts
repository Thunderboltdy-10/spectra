import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { paginationOptsValidator } from "convex/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  normalizeArtifactId,
  requireArtifactAuthority,
  requireArtifactCapability,
  requireSpectraActor,
  requireWorkspaceCapability,
} from "./spectraShared";
import {
  evaluateAccess,
  evaluateArtifactAccessForActor,
  evaluateArtifactAccessForActorWithSummary,
  evaluateAccessForActorWithLoadedResource,
} from "./authorityShared";
import { projectArtifactForAccess } from "./quizPrivacy";
import {
  MAX_TREE_DEPTH,
  breadcrumbNodes,
  createFolderNode,
  createLinkNode,
  ensureGeneralNode,
  ensureWorkspaceNode,
  findPrimaryNode,
  isContainerKind,
  listChildNodes,
  moveNode,
  placeSourceNode,
  purgeTrashedNodes,
  refuseTrashedPurge,
  renameNode,
  requireOwnNode,
  restoreTrashedNode,
  subtreeNodes,
  trashNode,
  trashPurgeBlocked,
  trashSubtreePage as trashSubtreePageRows,
  workspaceContextNodes,
  ARTIFACT_SUMMARY_READ_MODEL_VERSION,
  artifactSummaryFor,
  artifactSummaryProjection,
  type OrgNode,
} from "./orgTreeShared";
import { hydrateNodes, type OrgNodeView } from "./orgTreeViews";
import { workspaceTypeCounts } from "./orgNodeTallies";
import { enqueueStructureRequest } from "./bridgeStructure";
import { diskPlaceOf, folderCreated, folderMoved, folderRenamed, folderRestored, folderTrashed, markForDisk } from "./bridgeFolders";
import { treePagination } from "./orgTreePagination";
import { sharedFoldersAbove } from "./placeAccess";
import { suggestFolderName } from "../shared/folder-name";

/**
 * The tree's public surface. Reads are account-scoped; every write validates
 * server-side (kind rules, cycles, depth, ownership) before it touches a row,
 * so a client cannot construct an impossible tree by calling the API directly.
 */

const vNodeKind = v.union(
  v.literal("folder"),
  v.literal("workspace"),
  v.literal("work"),
  v.literal("thread"),
  v.literal("link"),
);

const MAX_ORG_TREE_PAGE_SIZE = 50;

/**
 * The on-disk path a Library name maps to for a Bridge-mirrored file: same
 * folder, same extension, the node's (already validated) name as the stem.
 * Using the bare name dropped the extension ("Essay.docx" → "Essay draft"),
 * which left the file unopenable by its app. Null when nothing would change.
 */
function mirroredReplicaPath(currentPath: string, name: string) {
  const slash = currentPath.lastIndexOf("/");
  const folder = slash >= 0 ? currentPath.slice(0, slash + 1) : "";
  const base = currentPath.slice(slash + 1);
  const dot = base.lastIndexOf(".");
  const extension = dot > 0 ? base.slice(dot) : "";
  let stem = name.trim();
  if (extension && stem.toLowerCase().endsWith(extension.toLowerCase()))
    stem = stem.slice(0, -extension.length);
  /* Windows drops trailing dots and spaces from a file name. */
  stem = stem.replace(/[. ]+$/, "");
  if (!stem) return null;
  const target = `${folder}${stem}${extension}`;
  return target === currentPath ? null : target;
}

async function resolveParentId(
  ctx: Parameters<typeof requireSpectraActor>[0],
  raw: string | undefined | null,
  accountId: Id<"accounts">,
) {
  if (raw === undefined || raw === null || raw === "" || raw === "root")
    return null;
  const nodeId = ctx.db.normalizeId("orgNodes", raw);
  if (nodeId) return nodeId;
  /* A workspace's own id stands for its place in the tree: a caller (the AI
     among them) often holds the workspace it just made, not that node. */
  if (ctx.db.normalizeId("spectraWorkspaces", raw)) {
    const node = await findPrimaryNode(ctx, accountId, "workspace", raw);
    if (node) return node._id;
  }
  return null;
}

/** A named place that resolves to nothing is refused, never quietly read as the top level. */
function requireResolvedParent(raw: string | undefined | null, parentId: Id<"orgNodes"> | null) {
  if (raw && raw !== "root" && !parentId) throw new Error("That place isn't in your Library.");
}

/* -------------------------------------------------------------------- reads */

/** More types than there are kinds of work; past this a client is not asking about types. */
const MAX_HIDDEN_TYPES = 40;

type ChildOrder = "order" | "name" | "activity" | "size";

/**
 * The live children of a parent through the index for their order. Grouped by
 * type when asked, narrowed to one type when a filter names it.
 */
function liveChildren(
  ctx: QueryCtx,
  { accountId, parentId, order, byType, typeFilter }: {
    accountId: Doc<"orgNodes">["accountId"];
    parentId: Doc<"orgNodes">["parentId"];
    order: ChildOrder;
    byType: boolean;
    typeFilter: string | null;
  },
) {
  const nodes = ctx.db.query("orgNodes");
  if (order === "size") {
    return nodes.withIndex("by_account_parent_live_size", (q) =>
      q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined),
    );
  }
  if (byType) {
    if (order === "name")
      return nodes.withIndex("by_account_parent_live_type_name", (q) => {
        const parent = q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined);
        return typeFilter === null ? parent : parent.eq("typeKey", typeFilter);
      });
    if (order === "activity")
      return nodes.withIndex("by_account_parent_live_type_activity", (q) => {
        const parent = q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined);
        return typeFilter === null ? parent : parent.eq("typeKey", typeFilter);
      });
    return nodes.withIndex("by_account_parent_live_type_order", (q) => {
      const parent = q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined);
      return typeFilter === null ? parent : parent.eq("typeKey", typeFilter);
    });
  }
  if (order === "name")
    return nodes.withIndex("by_account_parent_live_name", (q) =>
      q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined),
    );
  if (order === "activity")
    return nodes.withIndex("by_account_parent_live_activity", (q) =>
      q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined),
    );
  return nodes.withIndex("by_account_parent_live_order", (q) =>
    q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined),
  );
}

/** One level of the tree, ordered, paginated. */
export const listChildren = query({
  args: {
    parentId: v.optional(v.union(v.string(), v.null())),
    paginationOpts: paginationOptsValidator,
    includeTrashed: v.optional(v.boolean()),
    sortKey: v.optional(
      v.union(v.literal("manual"), v.literal("name"), v.literal("updated"), v.literal("type"), v.literal("size")),
    ),
    direction: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
    typeFilter: v.optional(v.string()),
    hiddenTypes: v.optional(v.array(v.string())),
    withoutThreads: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const parentId = await resolveParentId(ctx, args.parentId ?? null, actor.accountId);
    if (args.parentId && args.parentId !== "root" && !parentId)
      return { page: [], isDone: true, continueCursor: "" };
    if (parentId) {
      const parent = await ctx.db.get(parentId);
      if (!parent || parent.accountId !== actor.accountId)
        return { page: [], isDone: true, continueCursor: "" };
    }
    const sortKey = args.sortKey ?? "manual";
    const direction = args.direction ?? "asc";
    const typeFilter =
      args.typeFilter && args.typeFilter !== "all" ? args.typeFilter : null;
    const paginationOpts = {
      ...args.paginationOpts,
      numItems: Math.min(args.paginationOpts.numItems, MAX_ORG_TREE_PAGE_SIZE),
    };
    const live = (order: ChildOrder, byType = typeFilter !== null) =>
      liveChildren(ctx, { accountId: actor.accountId, parentId, order, byType, typeFilter });
    const ordered = args.includeTrashed
      ? ctx.db
          .query("orgNodes")
          .withIndex("by_account_parent_order", (q) =>
            q.eq("accountId", actor.accountId).eq("parentId", parentId),
          )
      : sortKey === "updated"
        ? live("activity").order(direction)
        : sortKey === "size"
        ? live("size").order(direction)
        : sortKey === "name" || sortKey === "type"
          ? live("name", typeFilter !== null || sortKey === "type").order(direction)
          : live("order");
    // Threads live behind the Threads button, not among the work (LIBRARY.md).
    // Types the reader put out of sight are left out of the page, so it still comes back full.
    const hidden = (args.hiddenTypes ?? []).slice(0, MAX_HIDDEN_TYPES);
    // A synced folder emptied by moving its contents out stays out of sight (syncedRootTuck.ts).
    const result = await ordered
      .filter((q) =>
        q.and(
          q.eq(q.field("tuckedAt"), undefined),
          ...(args.withoutThreads ? [q.neq(q.field("kind"), "thread")] : []),
          // Sizes have one index for every type.
          ...(sortKey === "size" && typeFilter !== null ? [q.eq(q.field("typeKey"), typeFilter)] : []),
          ...hidden.map((type) => q.neq(q.field("typeKey"), type)),
        ),
      )
      .paginate(paginationOpts);
    return {
      ...result,
      page: await hydrateNodes(ctx, result.page, {
        withChildCounts: true,
        withSource: true,
        accountId: actor.accountId,
      }),
    };
  },
});

/** Everything under a node, for a workspace view or a bulk operation. */
export const subtree = query({
  args: {
    nodeId: v.string(),
    includeTrashed: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const nodeId = ctx.db.normalizeId("orgNodes", args.nodeId);
    if (!nodeId) return null;
    const node = await ctx.db.get(nodeId);
    if (!node || node.accountId !== actor.accountId) return null;
    const nodes = await subtreeNodes(ctx, node, {
      includeTrashed: args.includeTrashed,
    });
    const limited = nodes.slice(0, Math.min(args.limit ?? 2000, 5000));
    return {
      root: (await hydrateNodes(ctx, [node], {
        withSource: true,
        accountId: actor.accountId,
      }))[0]!,
      nodes: await hydrateNodes(ctx, limited.slice(1), {
        withChildCounts: true,
        withSource: true,
        accountId: actor.accountId,
      }),
      truncated: limited.length < nodes.length,
      total: nodes.length,
    };
  },
});

/** The live contents of a workspace, wherever they sit in the tree (D32). */
export const listWorkspaceContext = query({
  args: {
    workspaceId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const workspaceId = ctx.db.normalizeId(
      "spectraWorkspaces",
      args.workspaceId,
    );
    if (!workspaceId) return null;
    const decision = await evaluateAccess(ctx, "workspace", workspaceId);
    if (!decision.allowed) return null;
    const rows = await ctx.db
      .query("orgNodes")
      .withIndex("by_workspace_context", (q) =>
        q.eq("workspaceContextId", workspaceId),
      )
      .take(Math.min(args.limit ?? 500, 2000));
    const live = rows.filter((row) => row.deletedAt === undefined);
    return {
      workspace: decision.loaded.resource as Doc<"spectraWorkspaces">,
      nodes: await hydrateNodes(ctx, live, {
        withChildCounts: true,
        withSource: true,
        accountId: actor.accountId,
      }),
      accountScoped: live.every((row) => row.accountId === actor.accountId),
    };
  },
});

/** Root-first path so the client can render breadcrumbs without walking. */
export const path = query({
  args: { nodeId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const nodeId = ctx.db.normalizeId("orgNodes", args.nodeId);
    if (!nodeId) return null;
    const node = await ctx.db.get(nodeId);
    if (!node || node.accountId !== actor.accountId) return null;
    const ancestors = await breadcrumbNodes(ctx, node);
    return {
      node: (await hydrateNodes(ctx, [node], { withSource: true, withChildCounts: true, accountId: actor.accountId }))[0]!,
      ancestors: await hydrateNodes(ctx, ancestors),
      depth: ancestors.length,
      maxDepth: MAX_TREE_DEPTH,
    };
  },
});

/**
 * Source truth for things that are already open in the shell.
 *
 * The caller sends only its open tabs, tiles, splits, thread panel and current
 * workspace. That keeps this subscription bounded while letting a rename,
 * move or metadata edit update every open surface in place (D40). Tree rows
 * and board cards already subscribe through their own windowed reads; they do
 * not need to join this selector.
 */
export const liveIdentities = query({
  args: {
    sources: v.array(
      v.object({
        kind: v.union(
          v.literal("work"),
          v.literal("thread"),
          v.literal("workspace"),
        ),
        sourceId: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    if (args.sources.length > 64)
      throw new Error("Observe at most 64 open objects at a time.");
    const seen = new Set<string>();
    const identities = [];
    for (const source of args.sources) {
      const key = `${source.kind}:${source.sourceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const node = await findPrimaryNode(
        ctx,
        actor.accountId,
        source.kind,
        source.sourceId,
      );
      if (!node || node.deletedAt !== undefined) continue;
      const view = (
        await hydrateNodes(ctx, [node], {
          withSource: true,
          accountId: actor.accountId,
        })
      )[0]!;
      const workspace = view.workspaceContextId
        ? await ctx.db.get(view.workspaceContextId)
        : null;
      identities.push({
        kind: source.kind,
        sourceId: source.sourceId,
        nodeId: view.nodeId,
        name: view.workspace?.title ?? view.source?.title ?? view.name,
        summary: view.source?.summary,
        blueprintKey: view.source?.blueprintKey,
        nativeFormat: view.source?.nativeFormat,
        activityAt: view.source?.updatedAt ?? view.activityAt,
        workspaceContextId: view.workspaceContextId,
        workspaceTitle: workspace?.title,
        pinned: view.pinned,
      });
    }
    return { identities };
  },
});

/**
 * The containers under a parent — what a navigation rail needs and nothing more.
 * Unpaginated on purpose: a rail that loaded folders in pages would collapse and
 * re-open as the reader scrolled, and a folder with 500 subfolders is not a
 * shape this product asks anyone to live with.
 */
export const listContainers = query({
  args: { parentId: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const parentId = await resolveParentId(ctx, args.parentId ?? null, actor.accountId);
    if (args.parentId && args.parentId !== "root" && !parentId)
      return { nodes: [] };
    const rows = await ctx.db
      .query("orgNodes")
      .withIndex("by_account_parent_live_order", (q) =>
        q
          .eq("accountId", actor.accountId)
          .eq("parentId", parentId)
          .eq("deletedAt", undefined),
      )
      .take(500);
    const containers = rows
      .filter((row) => isContainerKind(row.kind) && row.tuckedAt === undefined)
      .slice(0, 500);
    return {
      nodes: await hydrateNodes(ctx, containers, {
        withChildCounts: true,
        withSource: true,
        accountId: actor.accountId,
      }),
    };
  },
});

/**
 * The survivals from the old Library, as views over the same tree rather than
 * as rival organizational systems: Recent is activity order, Favorites is the
 * pin, Shared is who else can see it. Each returns nodes with their folder path
 * so a flat list stays navigable.
 */
export const quickView = query({
  args: {
    view: v.union(
      v.literal("recent"),
      v.literal("favorites"),
      v.literal("shared"),
    ),
    kinds: v.optional(v.array(vNodeKind)),
    limit: v.optional(v.number()),
    /** Same contract as `search`: inside a scope, a quick view is that scope's. */
    scopeNodeId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const limit = Math.min(args.limit ?? 200, 300);
    const scopeId =
      args.scopeNodeId && args.scopeNodeId !== "root"
        ? ctx.db.normalizeId("orgNodes", args.scopeNodeId)
        : null;
    const kinds = args.kinds;
    const readLimit = Math.min(limit * (scopeId ? 6 : 2), 600);
    const candidates =
      args.view === "favorites"
        ? await ctx.db
            .query("orgNodes")
            .withIndex("by_account_live_pinned_name", (q) =>
              q
                .eq("accountId", actor.accountId)
                .eq("deletedAt", undefined)
                .eq("pinned", true),
            )
            .take(readLimit)
        : await ctx.db
            .query("orgNodes")
            .withIndex("by_account_live_activity", (q) =>
              q.eq("accountId", actor.accountId).eq("deletedAt", undefined),
            )
            .order("desc")
            .take(readLimit);
    const page: Array<OrgNodeView & { parentPath: string[] }> = [];
    for (const row of candidates) {
      if (page.length >= limit) break;
      if (row.kind === "link" || (kinds && !kinds.includes(row.kind))) continue;
      const ancestors = await breadcrumbNodes(ctx, row);
      if (scopeId && !ancestors.some((ancestor) => ancestor._id === scopeId))
        continue;
      const view = (
        await hydrateNodes(ctx, [row], {
          withSource: true,
          withChildCounts: true,
          accountId: actor.accountId,
        })
      )[0]!;
      if (args.view === "shared" && view.source?.shared !== true) continue;
      page.push({ ...view, parentPath: ancestors.map((node) => node.name) });
    }
    return {
      nodes: page,
      total: page.length,
      hasMore: candidates.length === readLimit,
    };
  },
});

/**
 * Name search over the tree. One surface, deliberately provider-shaped: the
 * ranked ids come from here, so a semantic provider can replace the retrieval
 * step later without changing any caller (N-series).
 */
export const search = query({
  args: {
    term: v.string(),
    kinds: v.optional(v.array(vNodeKind)),
    limit: v.optional(v.number()),
    /**
     * Confine the search to one subtree. A reader inside a workspace is inside
     * its context (D32), so searching there means searching it — not the account
     * with the results mostly somewhere else.
     */
    scopeNodeId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const term = args.term.trim();
    if (!term) return { results: [], provider: "name" as const };
    const scopeId = await resolveParentId(ctx, args.scopeNodeId, actor.accountId);
    const limit = Math.min(args.limit ?? 40, 200);
    const matches = await ctx.db
      .query("orgNodes")
      .withSearchIndex("search_name", (q) =>
        q.search("name", term).eq("accountId", actor.accountId),
      )
      .take(limit * (scopeId ? 6 : 2));
    const kinds = args.kinds;
    const candidates = matches
      .filter((row) => row.deletedAt === undefined)
      .filter((row) => !kinds || kinds.includes(row.kind));
    /* Breadcrumbs make a flat result list navigable, and they are also how a
       scope is enforced: a hit belongs if the scope is one of its ancestors. */
    const withPaths: Array<OrgNodeView & { parentPath: string[] }> = [];
    for (const row of candidates) {
      if (withPaths.length >= limit) break;
      const ancestors = await breadcrumbNodes(ctx, row);
      if (scopeId && !ancestors.some((node) => node._id === scopeId)) continue;
      const view = (
        await hydrateNodes(ctx, [row], {
          withChildCounts: true,
          withSource: true,
          accountId: actor.accountId,
        })
      )[0]!;
      withPaths.push({ ...view, parentPath: ancestors.map((node) => node.name) });
    }
    return { results: withPaths, provider: "name" as const };
  },
});

/** Validate a requested subtree before reading any candidates. */
async function pageScope(
  ctx: Parameters<typeof requireSpectraActor>[0],
  accountId: Id<"accounts">,
  raw?: string | null,
) {
  if (!raw || raw === "root") return null;
  const id = ctx.db.normalizeId("orgNodes", raw);
  const node = id ? await ctx.db.get(id) : null;
  if (!node || node.accountId !== accountId || node.deletedAt !== undefined || !isContainerKind(node.kind))
    throw new Error("This folder is no longer available.");
  return node._id;
}

/** Visible rail branches paginate raw siblings, including empty filtered pages. */
export const containersPage = query({
  args: {
    parentId: v.optional(v.union(v.string(), v.null())),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const parentId = await pageScope(ctx, actor.accountId, args.parentId);
    const paging = treePagination(args.paginationOpts, ["containers", actor.accountId, parentId]);
    const result = await ctx.db.query("orgNodes")
      .withIndex("by_account_parent_live_order", (q) => q.eq("accountId", actor.accountId).eq("parentId", parentId).eq("deletedAt", undefined))
      .paginate(paging.options);
    return paging.result({ ...result, page: await hydrateNodes(ctx, result.page.filter((row) => isContainerKind(row.kind) && row.tuckedAt === undefined), {
      withChildCounts: true, withSource: true, accountId: actor.accountId,
    }) });
  },
});

/** Ranked name search with a resumable, bounded candidate scan. */
export const searchPage = query({
  args: {
    term: v.string(),
    kinds: v.optional(v.array(vNodeKind)),
    scopeNodeId: v.optional(v.union(v.string(), v.null())),
    typeFilter: v.optional(v.string()),
    hiddenTypes: v.optional(v.array(v.string())),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const scopeId = await pageScope(ctx, actor.accountId, args.scopeNodeId);
    const term = args.term.trim();
    if (!term) return { page: [], isDone: true, continueCursor: "" };
    const paging = treePagination(args.paginationOpts, ["search", actor.accountId, scopeId, term, args.kinds ?? null, args.typeFilter ?? "all", ...(args.hiddenTypes ?? [])]);
    const result = await ctx.db.query("orgNodes")
      .withSearchIndex("search_name", (q) => q.search("name", term).eq("accountId", actor.accountId))
      .paginate(paging.options);
    const page: Array<OrgNodeView & { parentPath: string[] }> = [];
    for (const row of result.page) {
      if (row.deletedAt !== undefined || (args.kinds && !args.kinds.includes(row.kind))) continue;
      if (args.typeFilter && args.typeFilter !== "all" && row.typeKey !== args.typeFilter) continue;
      if (row.typeKey && args.hiddenTypes?.includes(row.typeKey)) continue;
      const ancestors = await breadcrumbNodes(ctx, row);
      if (scopeId && !ancestors.some((node) => node._id === scopeId)) continue;
      const view = (await hydrateNodes(ctx, [row], { withChildCounts: true, withSource: true, accountId: actor.accountId }))[0];
      if (view) page.push({ ...view, parentPath: ancestors.map((node) => node.name) });
    }
    return paging.result({ ...result, page });
  },
});

/** Quick views share the same continuation semantics as folders and search. */
export const quickViewPage = query({
  args: {
    view: v.union(v.literal("recent"), v.literal("favorites"), v.literal("shared")),
    kinds: v.optional(v.array(vNodeKind)),
    scopeNodeId: v.optional(v.union(v.string(), v.null())),
    typeFilter: v.optional(v.string()),
    hiddenTypes: v.optional(v.array(v.string())),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const scopeId = await pageScope(ctx, actor.accountId, args.scopeNodeId);
    const paging = treePagination(args.paginationOpts, ["quick", actor.accountId, scopeId, args.view, args.kinds ?? null, args.typeFilter ?? "all", ...(args.hiddenTypes ?? [])]);
    const result = args.view === "favorites"
      ? await ctx.db.query("orgNodes")
        .withIndex("by_account_live_pinned_name", (q) => q.eq("accountId", actor.accountId).eq("deletedAt", undefined).eq("pinned", true))
        .paginate(paging.options)
      : args.kinds?.length === 1
        ? await ctx.db.query("orgNodes")
          .withIndex("by_account_live_kind_activity", (q) => q.eq("accountId", actor.accountId).eq("deletedAt", undefined).eq("kind", args.kinds![0]!))
          .order("desc").paginate(paging.options)
      : await ctx.db.query("orgNodes")
        .withIndex("by_account_live_activity", (q) => q.eq("accountId", actor.accountId).eq("deletedAt", undefined))
        .order("desc").paginate(paging.options);
    const page: Array<OrgNodeView & { parentPath: string[] }> = [];
    for (const row of result.page) {
      if (row.kind === "link" || (args.kinds && !args.kinds.includes(row.kind))) continue;
      if (args.typeFilter && args.typeFilter !== "all" && row.typeKey !== args.typeFilter) continue;
      if (row.typeKey && args.hiddenTypes?.includes(row.typeKey)) continue;
      const ancestors = await breadcrumbNodes(ctx, row);
      if (scopeId && !ancestors.some((node) => node._id === scopeId)) continue;
      const view = (await hydrateNodes(ctx, [row], { withChildCounts: true, withSource: true, accountId: actor.accountId }))[0];
      if (!view || (args.view === "shared" && view.source?.shared !== true)) continue;
      if (row.kind === "work" && row.sourceId && !(view.source?.available && view.source.owned)) {
        const artifactId = normalizeArtifactId(ctx, row.sourceId);
        const access = artifactId
          ? await evaluateArtifactAccessForActor(ctx, actor, artifactId)
          : null;
        if (
          !view.source?.available ||
          !access?.allowed ||
          !access.capabilities.includes("read")
        )
          continue;
      }
      page.push({ ...view, parentPath: ancestors.map((node) => node.name) });
    }
    return paging.result({ ...result, page });
  },
});

/* Tasks live on the calendar and references in their threads; neither is work to pick up. */
const NOT_RECENT_WORK = new Set(["planner_task", "thread_reference", "timetable"]);

/**
 * The works touched last, for the sidebar: a short walk down the activity
 * index that stops as soon as it has enough. Read once when needed rather than
 * subscribed to, since every checkpoint moves this index.
 */
export const recentWorks = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const limit = Math.min(Math.max(Math.floor(args.limit ?? 5), 1), 12);
    const rows = await ctx.db
      .query("orgNodes")
      .withIndex("by_account_live_kind_activity", (q) => q.eq("accountId", actor.accountId).eq("deletedAt", undefined).eq("kind", "work"))
      .order("desc")
      .take(60);
    const seen = new Set<string>();
    const works: Array<{ workId: string; title: string; typeKey: string | null; nativeFormat?: string; activityAt: number; place?: string }> = [];
    for (const row of rows) {
      if (works.length >= limit) break;
      if (row.kind !== "work" || !row.sourceId || seen.has(row.sourceId) || NOT_RECENT_WORK.has(row.typeKey ?? "")) continue;
      seen.add(row.sourceId);
      const view = (await hydrateNodes(ctx, [row], { withSource: true }))[0];
      if (!view?.source?.available || view.source.archived) continue;
      if (!view.source.owned) {
        const artifactId = normalizeArtifactId(ctx, row.sourceId);
        const access = artifactId ? await evaluateArtifactAccessForActor(ctx, actor, artifactId) : null;
        if (!access?.allowed || !access.capabilities.includes("read")) continue;
      }
      works.push({
        workId: row.sourceId,
        title: view.source.title ?? row.name,
        typeKey: view.source.blueprintKey ?? row.typeKey ?? null,
        ...(view.source.nativeFormat ? { nativeFormat: view.source.nativeFormat } : {}),
        // A syllabus Spectra filed keeps its quiet date: nobody has worked on it.
        activityAt: Math.max(row.activityAt ?? row.updatedAt, view.source.filedBySpectra ? 0 : (view.source.updatedAt ?? 0)),
        ...(row.parentId ? { parentId: row.parentId } : {}),
      } as (typeof works)[number]);
    }
    // Two works of one name are told apart by where each is filed: only
    // those read their folder, so the list costs nothing extra otherwise.
    const titles = new Map<string, number>();
    for (const work of works) titles.set(work.title, (titles.get(work.title) ?? 0) + 1);
    for (const work of works as Array<(typeof works)[number] & { parentId?: Id<"orgNodes"> }>) {
      const parentId = work.parentId;
      delete work.parentId;
      if ((titles.get(work.title) ?? 0) < 2 || !parentId) continue;
      const parent = await ctx.db.get(parentId);
      if (parent?.name) work.place = parent.name;
    }
    return works;
  },
});

/** The path each named work is filed at, as an assistant reads it; what isn't in this Library is left out. */
export const pathsForWorks = query({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const paths: Record<string, string> = {};
    for (const id of new Set(args.ids.slice(0, 60))) {
      const workId = ctx.db.normalizeId("spectraArtifacts", id);
      const node = workId ? await findPrimaryNode(ctx, actor.accountId, "work", workId) : null;
      const path = node ? (await breadcrumbNodes(ctx, node)).map((parent) => parent.name).join(" / ") : "";
      if (path) paths[id] = path;
    }
    return paths;
  },
});

/** The Library row that places each named work; ids that are not works are left out. */
export const rowsForWorks = query({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const rows: Record<string, string> = {};
    for (const id of new Set(args.ids.slice(0, 200))) {
      const workId = ctx.db.normalizeId("spectraArtifacts", id);
      const node = workId ? await findPrimaryNode(ctx, actor.accountId, "work", workId) : null;
      if (node) rows[id] = node._id;
    }
    return rows;
  },
});

/**
 * What the tray holds, as Library rows. Each thing is found at the row it was
 * picked at, or else where it lives; `gone` says it is in the Trash. Something
 * the person can open but never filed has no row.
 */
export const rowsForTray = query({
  args: {
    items: v.array(
      v.object({
        key: v.string(),
        kind: v.union(v.literal("artifact"), v.literal("thread"), v.literal("folder"), v.literal("workspace")),
        id: v.string(),
        nodeId: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const own = async (id: string | undefined) => {
      const nodeId = id ? ctx.db.normalizeId("orgNodes", id) : null;
      const node = nodeId ? await ctx.db.get(nodeId) : null;
      return node?.accountId === actor.accountId ? node : null;
    };
    const found = await Promise.all(
      args.items.slice(0, 200).map(async (item) => {
        const picked = await own(item.nodeId);
        if (picked && picked.deletedAt === undefined) return { key: item.key, node: picked };
        const home =
          item.kind === "artifact" || item.kind === "thread"
            ? await findPrimaryNode(ctx, actor.accountId, item.kind === "artifact" ? "work" : "thread", item.id)
            : await own(item.id);
        return { key: item.key, node: home ?? picked };
      }),
    );
    const live = found.flatMap((row) => (row.node && row.node.deletedAt === undefined ? [{ key: row.key, node: row.node }] : []));
    const views = await hydrateNodes(ctx, live.map((row) => row.node), { withChildCounts: true, withSource: true, accountId: actor.accountId });
    const parents = new Map(
      await Promise.all(
        [...new Set(live.flatMap((row) => (row.node.parentId ? [row.node.parentId] : [])))].map(async (id) => [id, (await ctx.db.get(id))?.name] as const),
      ),
    );
    return {
      rows: live.map((row, index) => ({ key: row.key, node: views[index]!, place: row.node.parentId ? parents.get(row.node.parentId) : undefined })),
      gone: found.flatMap((row) => (row.node?.deletedAt !== undefined ? [row.key] : [])),
    };
  },
});

/** What Library rows, artifacts and threads named by id are to the tray, for Spectra putting them there. What the person can't open is left out. */
export const trayItems = query({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const rows = await Promise.all(
      [...new Set(args.ids)].slice(0, 100).map(async (id) => {
        const nodeId = ctx.db.normalizeId("orgNodes", id);
        const artifactId = ctx.db.normalizeId("spectraArtifacts", id);
        const named = nodeId ? await ctx.db.get(nodeId) : null;
        const node = named ?? (await findPrimaryNode(ctx, actor.accountId, artifactId ? "work" : "thread", id));
        if (node?.accountId === actor.accountId && node.deletedAt === undefined) {
          const [view] = await hydrateNodes(ctx, [node], { withSource: true, accountId: actor.accountId });
          return view ? { id, node: view } : null;
        }
        const access = artifactId ? await requireArtifactAuthority(ctx, artifactId).catch(() => null) : null;
        if (!artifactId || access?.artifact.status !== "active") return null;
        const summary = await artifactSummaryFor(ctx, artifactId);
        return { id, artifact: { id: artifactId, title: String(summary?.projection?.title ?? "Untitled"), type: access.artifact.blueprintKey } };
      }),
    );
    return rows.flatMap((row) => (row ? [row] : []));
  },
});

const TRASH_IDS_AT_ONCE = 2_000;

const trashRoots = (ctx: QueryCtx, accountId: Id<"accounts">, until = Infinity) =>
  ctx.db
    .query("orgNodes")
    .withIndex("by_account_trash_root", (q) => q.eq("accountId", accountId).eq("isTrashRoot", true).lte("deletedAt", until))
    .order("desc");

async function trashRows(ctx: QueryCtx, roots: Doc<"orgNodes">[], accountId: Id<"accounts">) {
  const views = await hydrateNodes(ctx, roots, { withChildCounts: true, withSource: true, accountId });
  // Where each was deleted from, so Trash reads as real places and Restore says where it goes back.
  return await Promise.all(views.map(async (view, index) => ({
    ...view,
    parentPath: (await breadcrumbNodes(ctx, roots[index]!)).map((node) => node.name),
  })));
}

/** Trashed roots, newest first, for a Trash view. */
export const trashPage = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const paging = treePagination(args.paginationOpts, ["trash", actor.accountId]);
    const result = paging.result(await trashRoots(ctx, actor.accountId).paginate(paging.options));
    return { ...result, page: await trashRows(ctx, result.page, actor.accountId) };
  },
});

/** The newest of them only: pages opened before `trashPage` still ask this. */
export const listTrash = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    return { nodes: await trashRows(ctx, await trashRoots(ctx, actor.accountId).take(Math.min(args.limit ?? 100, 500)), actor.accountId) };
  },
});

/**
 * Which are in the Trash, also those further down than the page shows: for
 * "Restore all" and "Empty Trash". `until` is when the newest of them came;
 * asked again with it while it is full, what somebody trashes meanwhile stays out.
 */
export const trashIds = query({
  args: { until: v.optional(v.number()) },
  handler: async (ctx, { until }) => {
    const actor = await requireSpectraActor(ctx);
    const roots = await trashRoots(ctx, actor.accountId, until).take(TRASH_IDS_AT_ONCE);
    return { nodeIds: roots.map((node) => node._id), until: until ?? roots[0]?.deletedAt ?? 0 };
  },
});

/** Where a given work, thread or workspace lives right now. */
export const placementForSource = query({
  args: {
    kind: v.union(
      v.literal("work"),
      v.literal("thread"),
      v.literal("workspace"),
    ),
    sourceId: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const node = await findPrimaryNode(
      ctx,
      actor.accountId,
      args.kind,
      args.sourceId,
    );
    if (!node) return null;
    return {
      node: (await hydrateNodes(ctx, [node]))[0]!,
      ancestors: await hydrateNodes(ctx, await breadcrumbNodes(ctx, node)),
    };
  },
});

/* ------------------------------------------------------------------- writes */

/** A folder marked "New files" (syncedRootTuck.ts) was opened: the mark goes. */
export const seenReturned = mutation({
  args: { nodeId: v.id("orgNodes") },
  handler: async (ctx, { nodeId }) => {
    const actor = await requireSpectraActor(ctx);
    const node = await ctx.db.get(nodeId);
    if (!node || node.accountId !== actor.accountId || node.returnedAt === undefined) return null;
    await ctx.db.patch(nodeId, { returnedAt: undefined, indexedAt: Date.now() });
    return null;
  },
});

/** A new folder of the caller's own, on their computer too where it sits in a synced folder. */
export async function makeOwnFolder(ctx: MutationCtx, name: string, parentId: Id<"orgNodes"> | null) {
  const actor = await requireSpectraActor(ctx);
  const node = await createFolderNode(ctx, {
    accountId: actor.accountId,
    schoolId: actor.schoolId ?? undefined,
    name,
    parentId,
  });
  await folderCreated(ctx, actor.accountId, node);
  return node;
}

export const createFolder = mutation({
  args: {
    name: v.string(),
    parentId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const parentId = await resolveParentId(ctx, args.parentId ?? null, actor.accountId);
    requireResolvedParent(args.parentId, parentId);
    const node = await makeOwnFolder(ctx, args.name, parentId);
    return { nodeId: node._id, name: node.name, parentId: node.parentId };
  },
});

/** Renames one of the caller's own items, with its file or folder on their computer. */
export async function renameOwnNode(ctx: MutationCtx, accountId: Id<"accounts">, nodeId: Id<"orgNodes">, name: string) {
  const renamed = await renameNode(ctx, await requireOwnNode(ctx, nodeId, accountId), name);
  if (renamed.kind === "folder") await folderRenamed(ctx, accountId, renamed);
  if (renamed.kind === "work" && renamed.sourceId) {
    const replica = (await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", ctx.db.normalizeId("spectraArtifacts", renamed.sourceId!)!).eq("kind", "local")).take(1))[0];
    const target = replica?.relativePath ? mirroredReplicaPath(replica.relativePath, renamed.name) : null;
    if (replica?.relativePath && target)
      await enqueueStructureRequest(ctx, accountId, ctx.db.normalizeId("spectraArtifacts", renamed.sourceId!)!, "rename", replica.relativePath, target, renamed._id);
  }
  return renamed;
}

export const rename = mutation({
  args: { nodeId: v.id("orgNodes"), name: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const renamed = await renameOwnNode(ctx, actor.accountId, args.nodeId, args.name);
    return { nodeId: renamed._id, name: renamed.name };
  },
});

/** The title was changed where the work is open: a file-backed work's file and Library name follow it. */
export const renameWork = mutation({
  args: { artifactId: v.id("spectraArtifacts"), name: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const node = await findPrimaryNode(ctx, actor.accountId, "work", String(args.artifactId));
    if (!node) return null;
    return { name: (await renameOwnNode(ctx, actor.accountId, node._id, args.name)).name };
  },
});

/** A palette token or a six-digit hex: nothing else is drawn. */
const NODE_COLOR = /^(#[0-9a-f]{6}|var\(--[a-z0-9-]{1,40}\))$/i;

/**
 * Colours a folder, or a workspace (its own colour, as its settings set it).
 * `null` takes a folder's colour away.
 */
export const setColor = mutation({
  args: { nodeIds: v.array(v.id("orgNodes")), color: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    if (args.nodeIds.length > 200) throw new Error("Colour at most 200 folders at a time.");
    const color = args.color?.trim().toLowerCase() || null;
    if (color && !NODE_COLOR.test(color)) throw new Error("That colour cannot be used.");
    const now = Date.now();
    let changed = 0;
    for (const nodeId of new Set(args.nodeIds)) {
      const node = await requireOwnNode(ctx, nodeId, actor.accountId);
      if (node.kind === "folder") {
        if ((node.color ?? null) === color) continue;
        await ctx.db.patch(node._id, { color: color ?? undefined, updatedAt: now });
        changed += 1;
      } else if (node.kind === "workspace" && node.sourceId && color) {
        const workspaceId = ctx.db.normalizeId("spectraWorkspaces", node.sourceId);
        if (!workspaceId) continue;
        await requireWorkspaceCapability(ctx, workspaceId, "modify");
        await ctx.db.patch(workspaceId, { color, updatedAt: now });
        changed += 1;
      }
    }
    return { changed };
  },
});

/** Moves the caller's own items into one place, on their computer too where both sit in one synced folder. */
export async function moveOwnNodes(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  args: {
    nodeIds: Id<"orgNodes">[];
    parentId: Id<"orgNodes"> | null;
    beforeSiblingId?: Id<"orgNodes"> | null;
    afterSiblingId?: Id<"orgNodes"> | null;
    /**
     * An assistant's move, not the person's own hand. Moving something into a
     * shared place shares it, and that is the person's to do: what wasn't
     * shared there already stays theirs alone until they press Share it here.
     */
    byAi?: boolean;
  },
) {
  const moved: Id<"orgNodes">[] = [];
  const keptPrivate: Id<"orgNodes">[] = [];
  const sharedThere = args.byAi ? await sharedFoldersAbove(ctx, args.parentId, accountId) : [];
  // Where each one stood, for the caller's Undo.
  const previous: Array<{ nodeId: Id<"orgNodes">; parentId: Id<"orgNodes"> | null }> = [];
  /* Multi-select keeps the order the caller listed: each node lands after the
     previous one, so a dragged block stays a block. */
  let afterSiblingId = args.afterSiblingId ?? null;
  const withoutFile: Doc<"orgNodes">[] = [];
  for (const nodeId of args.nodeIds) {
    const node = await requireOwnNode(ctx, nodeId, accountId);
    previous.push({ nodeId: node._id, parentId: node.parentId ?? null });
    if (sharedThere.length && (node.kind === "work" || node.kind === "folder") && node.accessProjection !== false) {
      const sharedHere = new Set((await sharedFoldersAbove(ctx, node.parentId, accountId)).map((folder) => folder._id));
      if (sharedThere.some((folder) => !sharedHere.has(folder._id))) {
        await ctx.db.patch(node._id, { accessProjection: false });
        node.accessProjection = false;
        keptPrivate.push(node._id);
      }
    }
    const result = await moveNode(
      ctx,
      node,
      {
        parentId: args.parentId,
        beforeSiblingId: afterSiblingId ? null : (args.beforeSiblingId ?? null),
        afterSiblingId,
      },
      { startsPrivate: args.byAi },
    );
    moved.push(result._id);
    if (result.kind === "folder") await folderMoved(ctx, accountId, result);
    if (result.kind === "work" && result.sourceId) {
      const workId = ctx.db.normalizeId("spectraArtifacts", result.sourceId);
      const replica = workId ? (await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "local")).take(1))[0] : null;
      /* Moved into another folder of the same synced folder, the file moves
         there on disk too. Moved anywhere else, it stays where it is on disk
         and keeps syncing (the answer to "Move it out?"); only a name that
         differs from the file's is mirrored. */
      const into = replica?.mountId && result.parentId ? await diskPlaceOf(ctx, accountId, (await ctx.db.get(result.parentId))!) : null;
      const fileName = replica?.relativePath ? replica.relativePath.split("/").pop()! : null;
      const sameFolder = into && replica?.mountId === into.mount._id && fileName;
      const placed = sameFolder ? (into.path ? `${into.path}/${fileName}` : fileName) : null;
      const named = placed ? (mirroredReplicaPath(placed, result.name) ?? placed) : replica?.relativePath ? mirroredReplicaPath(replica.relativePath, result.name) : null;
      const target = named && named !== replica?.relativePath ? named : null;
      if (workId && replica?.relativePath && target)
        await enqueueStructureRequest(ctx, accountId, workId, "move", replica.relativePath, target, result._id);
      if (!replica) withoutFile.push(result);
    }
    afterSiblingId = result._id;
  }
  if (withoutFile.length) await markForDisk(ctx, accountId, withoutFile[0]!.parentId, withoutFile);
  return { moved, previous, ...(keptPrivate.length ? { keptPrivate } : {}) };
}

export const move = mutation({
  args: {
    nodeIds: v.array(v.id("orgNodes")),
    parentId: v.optional(v.union(v.string(), v.null())),
    beforeSiblingId: v.optional(v.union(v.id("orgNodes"), v.null())),
    afterSiblingId: v.optional(v.union(v.id("orgNodes"), v.null())),
    /** Spectra or another assistant does it for them: nothing is shared by it. */
    byAi: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    if (args.nodeIds.length === 0) return { moved: [], previous: [], keptPrivate: undefined };
    if (args.nodeIds.length > 200)
      throw new Error("Move at most 200 items at a time.");
    const parentId = await resolveParentId(ctx, args.parentId ?? null, actor.accountId);
    requireResolvedParent(args.parentId, parentId);
    const { moved, previous, keptPrivate } = await moveOwnNodes(ctx, actor.accountId, { ...args, parentId });
    return { moved, parentId, previous, ...(keptPrivate ? { keptPrivate } : {}) };
  },
});

/**
 * Puts things together in a new folder: one card dropped on another, or
 * everything picked. The folder goes where the first of them lives, and is
 * named after what they share until someone names it.
 */
export const folderOf = mutation({
  args: { nodeIds: v.array(v.id("orgNodes")), name: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const nodeIds = [...new Set(args.nodeIds)];
    if (!nodeIds.length) throw new Error("Choose something to put in the folder.");
    if (nodeIds.length > 200) throw new Error("Put at most 200 items in a folder at a time.");
    const nodes: OrgNode[] = [];
    for (const nodeId of nodeIds) nodes.push(await requireOwnNode(ctx, nodeId, actor.accountId));
    if (nodes.some((node) => node.kind === "workspace")) throw new Error("A space can't go in a folder.");
    const folder = await createFolderNode(ctx, {
      accountId: actor.accountId,
      schoolId: actor.schoolId ?? undefined,
      name: args.name?.trim() || suggestFolderName(nodes.map((node) => node.name)),
      parentId: nodes[0]!.parentId ?? null,
    });
    await folderCreated(ctx, actor.accountId, folder);
    const { previous } = await moveOwnNodes(ctx, actor.accountId, { nodeIds, parentId: folder._id });
    return { nodeId: folder._id, name: folder.name, parentId: folder.parentId ?? null, previous };
  },
});

/** Takes away a folder made for something that was undone, unless something is in it by now. */
export async function removeEmptyFolder(ctx: MutationCtx, accountId: Id<"accounts">, folder: OrgNode) {
  if (folder.deletedAt !== undefined || (await listChildNodes(ctx, accountId, folder._id)).some((row) => row.deletedAt === undefined)) return false;
  const onDisk = Boolean(folder.bridgeFolder);
  await trashNode(ctx, folder);
  await folderTrashed(ctx, accountId, folder);
  // One made on a computer waits in the Trash, so taking it off the disk can finish.
  if (!onDisk) await purgeTrashedNodes(ctx, [(await ctx.db.get(folder._id))!]);
  return true;
}

/** Undo of `folderOf`: everything goes back where it stood, and the folder goes unless something else is in it by now. */
export const undoFolderOf = mutation({
  args: {
    folderId: v.id("orgNodes"),
    previous: v.array(v.object({ nodeId: v.id("orgNodes"), parentId: v.union(v.id("orgNodes"), v.null()) })),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const folder = await requireOwnNode(ctx, args.folderId, actor.accountId);
    if (folder.kind !== "folder") throw new Error("That is not a folder.");
    for (const { nodeId, parentId } of args.previous.slice(0, 200)) {
      const node = await ctx.db.get(nodeId);
      // Moved or thrown away since: it stays where the person put it.
      if (!node || node.accountId !== actor.accountId || node.deletedAt !== undefined || node.parentId !== folder._id) continue;
      await moveOwnNodes(ctx, actor.accountId, { nodeIds: [nodeId], parentId });
    }
    return { removed: await removeEmptyFolder(ctx, actor.accountId, (await ctx.db.get(folder._id))!) };
  },
});

export const createReference = mutation({
  args: {
    targetNodeId: v.id("orgNodes"),
    parentId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const parentId = await resolveParentId(ctx, args.parentId ?? null, actor.accountId);
    requireResolvedParent(args.parentId, parentId);
    const node = await createLinkNode(ctx, {
      accountId: actor.accountId,
      schoolId: actor.schoolId ?? undefined,
      targetNodeId: args.targetNodeId,
      parentId,
    });
    return { nodeId: node._id, targetNodeId: args.targetNodeId };
  },
});

/** Soft delete: the node and its subtree go to trash, restorable as one. */
export const trash = mutation({
  args: {
    nodeIds: v.array(v.id("orgNodes")),
    /** Spectra AI's deletions stop here: the work goes to Trash and can come back, the file on the computer is never asked for. */
    leaveFiles: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    if (args.nodeIds.length > 200)
      throw new Error("Delete at most 200 items at a time.");
    const results = [];
    /** OneNote notebooks whose folder went to the Trash: their computer is told to stop at once. */
    const stoppedGrants: string[] = [];
    for (const nodeId of args.nodeIds) {
      const node = await requireOwnNode(ctx, nodeId, actor.accountId);
      const sourceWorkId = node.kind === "work" && node.sourceId
        ? ctx.db.normalizeId("spectraArtifacts", node.sourceId)
        : null;
      const replica = sourceWorkId
        ? (await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", sourceWorkId).eq("kind", "local")).take(1))[0]
        : null;
      const sourcePath = replica?.relativePath;
      const trashed = await trashNode(ctx, node);
      if (node.kind === "folder" && trashed.trashed > 0) stoppedGrants.push(...await stopNotebooksRootedAt(ctx, actor.accountId, node._id));
      if (node.kind === "folder" && trashed.trashed > 0 && !args.leaveFiles) await folderTrashed(ctx, actor.accountId, node);
      /* Only a work that just entered Trash asks for its file: trashing one
         already there (a stale second tab, a retried request) changes
         nothing, so it must not queue another deletion of the file. */
      if (sourceWorkId && sourcePath && trashed.trashed > 0 && !args.leaveFiles) await enqueueStructureRequest(ctx, actor.accountId, sourceWorkId, "delete", sourcePath, undefined, node._id);
      results.push(trashed);
    }
    return { trashed: results, stoppedGrants };
  },
});

/**
 * A OneNote notebook's folder deleted in the Library stops that notebook
 * syncing: otherwise its computer would bring every page back. OneNote and
 * its pages are not touched; choosing the notebook again brings it back.
 */
async function stopNotebooksRootedAt(ctx: MutationCtx, accountId: Id<"accounts">, nodeId: Id<"orgNodes">) {
  const mounts = await ctx.db.query("bridgeMounts")
    .withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active"))
    .take(200);
  const now = Date.now();
  const stopped: string[] = [];
  for (const mount of mounts)
    if (mount.provider === "onenote" && mount.rootOrgNodeId === nodeId) {
      await ctx.db.patch(mount._id, { state: "detached", removedInSpectraAt: now, updatedAt: now });
      stopped.push(mount.grantId);
    }
  return stopped;
}

/** Rest of a big folder going to the Trash (see trashSubtreePage). */
export const trashSubtreePage = internalMutation({
  args: { rootId: v.id("orgNodes"), deletedAt: v.number() },
  handler: async (ctx, args) => {
    const root = await ctx.db.get(args.rootId);
    // Restored, or trashed again since: that has the last word.
    if (!root || root.deletedAt !== args.deletedAt) return 0;
    return trashSubtreePageRows(ctx, root, args.deletedAt);
  },
});

export const restore = mutation({
  args: { nodeIds: v.array(v.id("orgNodes")) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const results = [];
    for (const nodeId of args.nodeIds) {
      const node = await requireOwnNode(ctx, nodeId, actor.accountId);
      results.push(await restoreTrashedNode(ctx, node));
      await withdrawFileDeletion(ctx, node);
      // Back on the computer too: the folder made again, its files written back.
      await folderRestored(ctx, actor.accountId, node);
      await ctx.scheduler.runAfter(0, internal.bridgeSync.putBackRestored, { nodeId: node._id });
    }
    return { restored: results };
  },
});

/**
 * Restoring a Bridge-linked work keeps its file. A deletion still waiting for
 * approval or for the device is withdrawn, so the Recycle Bin prompt (or the
 * device) no longer removes the file of a work that is back in the Library.
 * A deletion the device has already claimed or done is left as it is.
 */
async function withdrawFileDeletion(ctx: MutationCtx, node: Doc<"orgNodes">) {
  const workId = node.kind === "work" && node.sourceId
    ? ctx.db.normalizeId("spectraArtifacts", node.sourceId)
    : null;
  if (!workId) return;
  const requests = await ctx.db
    .query("bridgeFsRequests")
    .withIndex("by_work_created", (q) => q.eq("workId", workId))
    .order("desc")
    .take(50);
  const now = Date.now();
  for (const request of requests) {
    if (request.kind !== "delete") continue;
    if (request.state !== "approval-required" && request.state !== "pending") continue;
    await ctx.db.patch(request._id, {
      state: "ignored",
      explanation: "The artifact was restored from Trash, so its file stays on disk.",
      updatedAt: now,
    });
  }
}

const COLLAB_DRAIN_PAGE = 100;

async function drainArtifactCollaboration(
  ctx: MutationCtx,
  artifactId: Id<"spectraArtifacts">,
) {
  for (;;) {
    const rooms = await ctx.db
      .query("collaborationRooms")
      .withIndex("by_artifact_partition", (q) => q.eq("artifactId", artifactId))
      .take(COLLAB_DRAIN_PAGE);
    if (rooms.length === 0) break;
    for (const room of rooms) {
      for (;;) {
        const updates = await ctx.db
          .query("collaborationUpdates")
          .withIndex("by_room_sequence", (q) => q.eq("roomId", room._id))
          .take(COLLAB_DRAIN_PAGE);
        if (updates.length === 0) break;
        for (const row of updates) await ctx.db.delete(row._id);
      }
      for (;;) {
        const snapshots = await ctx.db
          .query("collaborationSnapshots")
          .withIndex("by_room_sequence", (q) => q.eq("roomId", room._id))
          .take(COLLAB_DRAIN_PAGE);
        if (snapshots.length === 0) break;
        for (const row of snapshots) await ctx.db.delete(row._id);
      }
      await ctx.db.delete(room._id);
    }
  }
}

/**
 * One permanent-trash contract for every trashable launch object. Mixed
 * folder/thread/work selections purge atomically with an itemized result, or
 * refuse before any write with a plain sentence.
 */
export const purge = mutation({
  args: { nodeIds: v.array(v.id("orgNodes")) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const roots: OrgNode[] = [];
    for (const nodeId of args.nodeIds) {
      roots.push(await requireOwnNode(ctx, nodeId, actor.accountId));
    }
    return await purgeTrashRoots(ctx, roots);
  },
});

async function purgeTrashRoots(ctx: MutationCtx, roots: OrgNode[]) {
  const refusal = await refuseTrashedPurge(ctx, roots);
  if (refusal) throw new Error(refusal);
  const workIds = new Set<string>();
  for (const root of roots) {
    const subtree = await subtreeNodes(ctx, root, { includeTrashed: true });
    for (const node of subtree)
      if (node.kind === "work" && node.sourceId) workIds.add(node.sourceId);
  }
  for (const sourceId of workIds) {
    const artifactId = ctx.db.normalizeId("spectraArtifacts", sourceId);
    if (artifactId) await drainArtifactCollaboration(ctx, artifactId);
  }
  return await purgeTrashedNodes(ctx, roots);
}

/**
 * Trash empties itself after 30 days (the nightly sweeper, retention.ts): the
 * oldest roots first, a few per pass because each takes its whole subtree.
 * A root a person's own purge would refuse stays where it is.
 */
export async function purgeExpiredTrash(
  ctx: MutationCtx,
  before: number,
  limit: number,
) {
  const due = await ctx.db
    .query("orgNodes")
    .withIndex("by_trash_root_deleted", (q) =>
      q.eq("isTrashRoot", true).lt("deletedAt", before),
    )
    .take(limit * 4);
  let roots = 0;
  let nodes = 0;
  let refused = 0;
  for (const root of due) {
    if (roots >= limit) break;
    if (await trashPurgeBlocked(ctx, root)) {
      refused += 1;
      continue;
    }
    nodes += (await subtreeNodes(ctx, root, { includeTrashed: true })).length;
    await purgeTrashRoots(ctx, [root]);
    roots += 1;
  }
  return { roots, nodes, refused, more: due.length > roots + refused };
}

export const setPinned = mutation({
  args: {
    nodeId: v.id("orgNodes"),
    pinned: v.boolean(),
    /** Make this the only pinned item in its workspace. */
    exclusive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const node = await requireOwnNode(ctx, args.nodeId, actor.accountId);
    const now = Date.now();
    if (args.pinned && args.exclusive && node.workspaceContextId)
      for (const sibling of await workspaceContextNodes(
        ctx,
        node.workspaceContextId,
      ))
        if (sibling._id !== node._id && sibling.pinned === true)
          await ctx.db.patch(sibling._id, { pinned: false, updatedAt: now });
    await ctx.db.patch(node._id, { pinned: args.pinned, updatedAt: now });
    return { nodeId: node._id, pinned: args.pinned };
  },
});

/**
 * Pin by source id rather than by node.
 *
 * Favorites used to be a list of artifact ids in one browser's localStorage, so
 * they were invisible on every other device and to everyone else. They are now
 * `pinned` on the node, which is one source of truth — and this is how the old
 * per-browser list is carried over on first load without asking the client to
 * resolve each id to a node first.
 */
export const pinSources = mutation({
  args: {
    kind: v.union(v.literal("work"), v.literal("thread")),
    sourceIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    if (args.sourceIds.length > 500)
      throw new Error("Pin at most 500 items at a time.");
    const now = Date.now();
    let pinned = 0;
    for (const sourceId of new Set(args.sourceIds)) {
      const node = await findPrimaryNode(
        ctx,
        actor.accountId,
        args.kind,
        sourceId,
      );
      if (!node || node.deletedAt !== undefined || node.pinned === true) continue;
      await ctx.db.patch(node._id, { pinned: true, updatedAt: now });
      pinned += 1;
    }
    return { pinned };
  },
});

/**
 * The account's tree floor: General plus every workspace's node. Idempotent, so
 * the client can call it on first Library load without coordination.
 */
export const ensureAccountRoots = mutation({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const { workspace, node } = await ensureGeneralNode(
      ctx,
      actor.accountId,
      actor.schoolId ?? undefined,
    );
    const workspaces = await ctx.db
      .query("spectraWorkspaces")
      .withIndex("by_account_status", (q) =>
        q.eq("ownerAccountId", actor.accountId).eq("status", "active"),
      )
      .collect();
    let created = 0;
    for (const row of workspaces) {
      const existing = await findPrimaryNode(
        ctx,
        actor.accountId,
        "workspace",
        row._id,
      );
      if (existing) continue;
      await ensureWorkspaceNode(ctx, row);
      created += 1;
    }
    const roots = await listChildNodes(ctx, actor.accountId, null);
    return {
      generalWorkspaceId: workspace._id,
      generalNodeId: node._id,
      workspaceNodesCreated: created,
      rootCount: roots.length,
    };
  },
});

const NOT_ARTIFACTS = new Set(["thread", "link", "planner_task"]);

/** How many artifacts of each kind, and threads, each workspace holds, however deep they sit in its folders. */
export const workspaceTallies = query({
  args: { workspaceIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const ids = [...new Set(args.workspaceIds)].slice(0, 60);
    if (!ids.length) return {};
    const tallies = await Promise.all(ids.map((id) => workspaceTypeCounts(ctx.db, actor.accountId, id)));
    return Object.fromEntries(
      ids.map((id, index) => {
        const counts = tallies[index]!;
        const all = [...counts.values()].reduce((sum, count) => sum + count, 0);
        const threads = counts.get("thread") ?? 0;
        const links = counts.get("link") ?? 0;
        // Tasks are counted on their own: a class with forty deadlines is not forty artifacts.
        const tasks = counts.get("planner_task") ?? 0;
        const kinds = Object.fromEntries([...counts].filter(([key, count]) => count > 0 && !NOT_ARTIFACTS.has(key)));
        return [id, { artifacts: Math.max(0, all - threads - links - tasks), tasks, threads, kinds }];
      }),
    ) as Record<string, { artifacts: number; tasks: number; threads: number; kinds: Record<string, number> }>;
  },
});

/** Cursor-shaped recount of every container's live children: for rows made before childCount existed, and for counts that artifact deletions left too high before they kept them. */
export const backfillChildCounts = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("orgNodes").paginate({
      cursor: args.cursor,
      numItems: 100,
    });
    let containers = 0;
    for (const node of page.page) {
      if (!isContainerKind(node.kind)) continue;
      const children = await ctx.db
        .query("orgNodes")
        .withIndex("by_parent", (q) => q.eq("parentId", node._id))
        .collect();
      await ctx.db.patch(node._id, {
        // A tucked synced folder isn't counted (syncedRootTuck.ts).
        childCount: children.filter((child) => child.deletedAt === undefined && child.tuckedAt === undefined)
          .length,
      });
      containers += 1;
    }
    return {
      processed: page.page.length,
      containers,
      cursor: page.isDone ? null : page.continueCursor,
      done: page.isDone,
    };
  },
});

/* ------------------------------------------------- a workspace's contents */

/**
 * What a workspace holds, as the product talks about it: the live work and
 * threads inside it, hydrated for display. This replaces the old placement
 * table's listing — the tree is now the only thing that knows where work lives,
 * so there is one answer rather than a row per view.
 */
export type WorkspaceContentItem = {
  nodeId: Id<"orgNodes">;
  workspaceId: Id<"spectraWorkspaces">;
  parentId: Id<"orgNodes"> | null;
  kind: "work" | "thread";
  sourceId: string;
  name: string;
  pinned: boolean;
  orderKey: string;
  createdAt: number;
  updatedAt: number;
  artifact: unknown | null;
  thread: unknown | null;
};

async function hydrateWorkNode(
  ctx: Parameters<typeof requireSpectraActor>[0],
  node: OrgNode,
  actor: Awaited<ReturnType<typeof requireSpectraActor>>,
  includeDetails: boolean,
) {
  const artifactId = normalizeArtifactId(ctx, node.sourceId ?? "");
  if (!artifactId) return null;
  let summary: Awaited<ReturnType<typeof artifactSummaryFor>> = null;
  let artifact: Doc<"spectraArtifacts"> | null = null;
  let decision:
    | Awaited<ReturnType<typeof evaluateArtifactAccessForActor>>
    | Awaited<ReturnType<typeof evaluateAccess>>;
  let visibleArtifact: Record<string, unknown>;

  if (includeDetails) {
    // An opened workspace item is an explicit content read. Keep the rich
    // editor/detail path unchanged, but reuse this one row for authority.
    artifact = await ctx.db.get(artifactId);
    const resourceType =
      artifact?.blueprintKey === "agent" ? ("agent" as const) : ("artifact" as const);
    decision = await evaluateAccessForActorWithLoadedResource(
      ctx,
      actor,
      resourceType,
      artifactId,
      artifact
        ? {
            resource: artifact,
            ownerAccountId: artifact.ownerAccountId,
            schoolId: artifact.schoolId,
            lifecycle: artifact.status,
          }
        : null,
    );
    if (!decision.allowed) return null;
    if (!artifact) return null;
    if (artifact.status === "deleted") return null;
    const projected = decision.level
      ? projectArtifactForAccess(artifact, decision.level)
      : artifact;
    visibleArtifact = projected;
  } else {
    // Workspace overview/list requests use the compact authority row. They do
    // not decode content, protected bases, Yjs snapshots or native payloads.
    summary = await artifactSummaryFor(ctx, artifactId);
    if (summary?.readModelVersion === ARTIFACT_SUMMARY_READ_MODEL_VERSION) {
      const resourceType =
        summary.blueprintKey === "agent" ? ("agent" as const) : ("artifact" as const);
      decision = await evaluateArtifactAccessForActorWithSummary(
        ctx,
        actor,
        artifactId,
        resourceType,
        summary,
      );
      if (!decision.allowed) return null;
      visibleArtifact = summary.projection;
    } else {
      // Bounded mixed-record fallback: old/missing summaries may hydrate once
      // while the migration catches up, then the next read is small. Reuse the
      // same canonical row for authority and projection so this branch is one
      // payload read, not a fallback read plus a second permission read.
      artifact = await ctx.db.get(artifactId);
      if (!artifact || artifact.status === "deleted") return null;
      const resourceType =
        artifact.blueprintKey === "agent" ? ("agent" as const) : ("artifact" as const);
      decision = await evaluateAccessForActorWithLoadedResource(
        ctx,
        actor,
        resourceType,
        artifactId,
        {
          resource: artifact,
          ownerAccountId: artifact.ownerAccountId,
          schoolId: artifact.schoolId,
          lifecycle: artifact.status,
        },
      );
      if (!decision.allowed) return null;
      visibleArtifact = artifactSummaryProjection(artifact);
    }
  }
  const authority = decision.loaded;
  if (!authority) return null;
  const authorityResource = authority.resource;
  const authorityBlueprintKey =
    "blueprintKey" in authorityResource ? authorityResource.blueprintKey : undefined;
  const ownership =
    authority.ownerAccountId === actor.accountId
      ? ("owned" as const)
      : ("shared" as const);
  const resourceType =
    authorityBlueprintKey === "agent" ? ("agent" as const) : ("artifact" as const);
  const invitations = await ctx.db
    .query("shareInvitations")
    .withIndex("by_resource", (q) =>
      q.eq("resourceType", resourceType).eq("resourceId", artifactId),
    )
    .collect();
  const now = Date.now();
  const active = invitations.filter(
    (invitation) =>
      (invitation.status === "pending" || invitation.status === "accepted") &&
      (!invitation.expiresAt || invitation.expiresAt > now),
  );
  const workspace = node.workspaceContextId
    ? await ctx.db.get(node.workspaceContextId)
    : null;
  return {
    ...visibleArtifact,
    ownership,
    accessLevel: decision.level ?? null,
    accessReason: decision.reason,
    isShared: ownership === "shared" || active.length > 0,
    sharedWithCount:
      ownership === "owned"
        ? new Set(active.map((invitation) => invitation.inviteeAccountId)).size
        : undefined,
    placements: workspace
      ? [
          {
            workspaceId: workspace._id,
            workspaceTitle: workspace.title,
            nodeId: node._id,
            pinned: node.pinned === true,
          },
        ]
      : [],
    placementStatus: "workspace" as const,
  };
}

function summarizeWorkspaceThread(thread: Doc<"spectraThreads">) {
  return {
    _id: thread._id,
    title: thread.title,
    summaryShort: thread.summaryShort,
    origin: thread.origin,
    workspaceId: thread.workspaceId,
    artifactId: thread.artifactId,
    pinned: thread.pinned,
    messageCount: thread.messageCount,
    status: thread.status,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    lastMessageAt: thread.lastMessageAt,
    lastRunId: thread.lastRunId,
  };
}

async function readWorkspaceContents(
  ctx: Parameters<typeof requireSpectraActor>[0],
  workspaceId: Id<"spectraWorkspaces">,
  includeDetails = true,
) {
  const { actor, workspace } = await requireWorkspaceCapability(
    ctx,
    workspaceId,
  );
  const nodes = await workspaceContextNodes(ctx, workspaceId);
  const items: WorkspaceContentItem[] = [];
  for (const node of nodes) {
    if (node.kind !== "work" && node.kind !== "thread") continue;
    if (!node.sourceId) continue;
    const base = {
      nodeId: node._id,
      workspaceId,
      parentId: node.parentId,
      kind: node.kind,
      sourceId: node.sourceId,
      name: node.name,
      pinned: node.pinned === true,
      orderKey: node.orderKey,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
    };
    if (node.kind === "work") {
      const artifact = await hydrateWorkNode(
        ctx,
        node,
        actor,
        includeDetails,
      );
      if (artifact) items.push({ ...base, artifact, thread: null });
      continue;
    }
    const threadId = ctx.db.normalizeId("spectraThreads", node.sourceId);
    const thread = threadId ? await ctx.db.get(threadId) : null;
    if (!thread || thread.status === "deleted") continue;
    const run = includeDetails && thread.lastRunId
      ? await ctx.db.get(thread.lastRunId)
      : null;
    items.push({
      ...base,
      artifact: null,
      thread: includeDetails
        ? { ...thread, run }
        : summarizeWorkspaceThread(thread),
    });
  }

  /* The AI's own edits settle after a beat, and a staged patch previews in
     place. Both belong to how the workspace reads, not to the tree. */
  const settled =
    workspace.aiState === "edited" &&
    workspace.aiStateExpiresAt &&
    workspace.aiStateExpiresAt <= Date.now()
      ? { ...workspace, aiState: undefined }
      : workspace;
  const visible =
    settled.aiState === "updating" && settled.aiPreview
      ? {
          ...settled,
          title: settled.aiPreview.title ?? settled.title,
          description: settled.aiPreview.description ?? settled.description,
          icon: settled.aiPreview.icon ?? settled.icon,
          color: settled.aiPreview.color ?? settled.color,
        }
      : settled;
  return { workspace: visible, items };
}

export const listWorkspaceContents = query({
  args: {
    workspaceId: v.id("spectraWorkspaces"),
    includeDetails: v.optional(v.boolean()),
  },
  handler: (ctx, args) =>
    readWorkspaceContents(
      ctx,
      args.workspaceId,
      args.includeDetails ?? true,
    ),
});

// HTTP query-string ids are untrusted. Normalize before entering a table-typed
// validator so a stale id becomes a controlled miss, not a Convex
// ArgumentValidationError for spectraWorkspaces.
export const listWorkspaceContentsPublic = query({
  args: {
    workspaceId: v.string(),
    includeDetails: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const workspaceId = ctx.db.normalizeId(
      "spectraWorkspaces",
      args.workspaceId,
    );
    if (!workspaceId) return null;
    try {
      return await readWorkspaceContents(
        ctx,
        workspaceId,
        args.includeDetails ?? true,
      );
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.toLowerCase().includes("space not found")
      )
        return null;
      throw error;
    }
  },
});

/**
 * File a work in a workspace, or in General when no workspace is named. One
 * call covers adding, moving between workspaces, and taking something out of a
 * workspace, because a work has exactly one home (I1, I4).
 */
export const placeWork = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    parentId: v.optional(v.id("orgNodes")),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    if (args.workspaceId)
      await requireWorkspaceCapability(ctx, args.workspaceId, "modify");
    const { artifact, capabilities } = await requireArtifactCapability(
      ctx,
      args.artifactId,
    );
    if (
      artifact.blueprintKey === "timetable" &&
      ((artifact.tags ?? []).includes("system-timetable") ||
        (artifact.tags ?? []).includes("managebac") ||
        artifact.createdFrom?.contextSummary === "Personal Spectra timetable" ||
        artifact.createdFrom?.contextSummary ===
          "Automatic ManageBac timetable bootstrap")
    )
      throw new Error(
        "Your Timetable stays in General and cannot be moved into a space.",
      );
    const parent = args.parentId
      ? await requireOwnNode(ctx, args.parentId, actor.accountId)
      : null;
    const before = await findPrimaryNode(
      ctx,
      actor.accountId,
      "work",
      args.artifactId,
    );
    const node = await placeSourceNode(ctx, {
      accountId: actor.accountId,
      schoolId: actor.schoolId ?? undefined,
      kind: "work",
      sourceId: args.artifactId,
      name: artifact.title,
      target: parent
        ? { parentId: parent._id }
        : args.workspaceId
          ? { workspaceId: args.workspaceId }
          : {},
      placedByAccountId: actor.accountId,
      /* Never let a recipient's own filing promote itself into an access grant:
         only somebody who can share the work can project access with it. */
      mayShare: capabilities.includes("share"),
      relocate: !parent && !args.workspaceId,
    });
    const workspaceId = node.workspaceContextId;
    if (workspaceId) {
      const now = Date.now();
      await ctx.db.patch(workspaceId, { updatedAt: now, lastActivityAt: now });
    }
    return {
      nodeId: node._id,
      workspaceId,
      created: before === null || before.deletedAt !== undefined,
    };
  },
});

/**
 * Take an item out of a workspace. It moves to General rather than disappearing:
 * removing something from a shelf is not deleting it (D31).
 */
export const removeFromWorkspace = mutation({
  args: { nodeId: v.id("orgNodes") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const node = await requireOwnNode(ctx, args.nodeId, actor.accountId);
    if (node.workspaceContextId)
      await requireWorkspaceCapability(ctx, node.workspaceContextId, "modify");
    const general = await ensureGeneralNode(
      ctx,
      actor.accountId,
      actor.schoolId ?? undefined,
    );
    const from = node.workspaceContextId;
    if (from !== general.workspace._id)
      await moveNode(ctx, node, { parentId: general.node._id });
    if (from) {
      const now = Date.now();
      await ctx.db.patch(from, { updatedAt: now, lastActivityAt: now });
    }
    let artifactStillExists = true;
    if (node.kind === "work" && node.sourceId) {
      const artifactId = normalizeArtifactId(ctx, node.sourceId);
      const artifact = artifactId ? await ctx.db.get(artifactId) : null;
      artifactStillExists = Boolean(artifact && artifact.status !== "deleted");
    }
    return {
      nodeId: node._id,
      workspaceId: from,
      generalWorkspaceId: general.workspace._id,
      kind: node.kind,
      sourceId: node.sourceId,
      artifactStillExists,
    };
  },
});
