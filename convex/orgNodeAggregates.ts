import { TableAggregate } from "@convex-dev/aggregate";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import type { DataModel, Doc, Id } from "./_generated/dataModel";
import { internalMutation } from "./functions";

type CountKey = [state: string, dimension: string, typeKey: string, activityAt: number];

function stateOf(node: Doc<"orgNodes">) {
  return node.deletedAt === undefined &&
    (node.kind === "work" || node.kind === "thread" || node.kind === "link")
    ? "live-card"
    : "other";
}

function typeOf(node: Doc<"orgNodes">) {
  return node.typeKey ?? node.kind;
}

/*
 * The last place of every key once held the node's activity time. Patches that
 * only touch activity are skipped (they change no count), so the stored key
 * fell behind the document, and a later move or delete looked for the wrong
 * key and left the old entry counted: a workspace said it held work that was
 * gone. Nothing reads positions, only counts, so that place is now always 0.
 */
const NO_ACTIVITY = 0;

type OrgNodeAggregate = {
  Namespace: Id<"accounts">;
  Key: CountKey;
  DataModel: DataModel;
  TableName: "orgNodes";
};

export const orgNodeCountByType = new TableAggregate<OrgNodeAggregate>(
  components.orgNodeCountByType,
  {
    namespace: (node) => node.accountId,
    sortKey: (node) => [stateOf(node), typeOf(node), "", NO_ACTIVITY],
  },
);

export const orgNodeCountByWorkspace = new TableAggregate<OrgNodeAggregate>(
  components.orgNodeCountByWorkspace,
  {
    namespace: (node) => node.accountId,
    sortKey: (node) => [
      stateOf(node),
      node.workspaceContextId ?? "root",
      typeOf(node),
      NO_ACTIVITY,
    ],
  },
);

export const orgNodeCountByParent = new TableAggregate<OrgNodeAggregate>(
  components.orgNodeCountByParent,
  {
    namespace: (node) => node.accountId,
    sortKey: (node) => [
      stateOf(node),
      node.parentId ?? "root",
      typeOf(node),
      NO_ACTIVITY,
    ],
  },
);

export const orgNodeAggregates = [
  orgNodeCountByType,
  orgNodeCountByWorkspace,
  orgNodeCountByParent,
] as const;

export type OrgNodeCountKind = "type" | "workspace" | "parent";

/** Everything a count key is made of: a patch that changes none of it leaves the aggregates alone. */
export function orgNodeCountIdentity(
  kind: OrgNodeCountKind,
  node: Doc<"orgNodes">,
) {
  const state = stateOf(node);
  const typeKey = typeOf(node);
  if (kind === "type") return `${node.accountId}\0${state}\0${typeKey}`;
  if (kind === "workspace")
    return `${node.accountId}\0${state}\0${node.workspaceContextId ?? "root"}\0${typeKey}`;
  return `${node.accountId}\0${state}\0${node.parentId ?? "root"}\0${typeKey}`;
}

export function skipUnchangedCountTrigger(
  aggregate: (typeof orgNodeAggregates)[number],
  kind: OrgNodeCountKind,
) {
  const inner = aggregate.idempotentTrigger();
  return async (
    ctx: Parameters<typeof inner>[0],
    change: Parameters<typeof inner>[1],
  ) => {
    if (
      change.operation === "update" &&
      orgNodeCountIdentity(kind, change.oldDoc) ===
        orgNodeCountIdentity(kind, change.newDoc)
    )
      return;
    await inner(ctx, change);
  };
}

/** Idempotent, cursor-shaped backfill for the N1 migration and later repairs. */
export const backfill = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("orgNodes").paginate({
      cursor: args.cursor,
      numItems: 200,
    });
    for (const node of page.page)
      for (const aggregate of orgNodeAggregates)
        await aggregate.insertIfDoesNotExist(ctx, node);
    return {
      processed: page.page.length,
      cursor: page.isDone ? null : page.continueCursor,
      done: page.isDone,
    };
  },
});

const COUNT_REBUILD_KEY = "org-node-counts";
/** Raised whenever the key shape changes: every account's counts are rebuilt once. */
const COUNT_KEY_VERSION = 2;
const REBUILD_PAGE = 200;

type RebuildPlace = { after: number; account: Id<"accounts"> | null; nodes: string | null };

/**
 * Rebuilds the counts one account at a time: its trees are cleared, then its
 * nodes are put back page by page. Writes made meanwhile go through the
 * triggers with the new keys, and putting a node back skips one already there,
 * so nothing is counted twice. Runs by itself after a deploy (a cron wakes it)
 * and stops once complete at the current version.
 */
export const continueCountRebuild = internalMutation({
  args: {},
  handler: async (ctx) => {
    const migration = await ctx.db
      .query("spectraReadModelMigrations")
      .withIndex("by_key", (q) => q.eq("key", COUNT_REBUILD_KEY))
      .unique();
    const current = migration?.version === COUNT_KEY_VERSION;
    if (current && migration?.state === "complete") return { done: true };
    const place: RebuildPlace =
      current && migration?.state === "running" && migration.cursor
        ? (JSON.parse(migration.cursor) as RebuildPlace)
        : { after: 0, account: null, nodes: null };
    let scanned = 0;
    if (!place.account) {
      const next = await ctx.db
        .query("accounts")
        .withIndex("by_creation_time", (q) => q.gt("_creationTime", place.after))
        .first();
      if (next) {
        for (const aggregate of orgNodeAggregates) await aggregate.clear(ctx, { namespace: next._id });
        place.account = next._id;
        place.after = next._creationTime;
        place.nodes = null;
      }
    }
    const done = !place.account;
    if (place.account) {
      const accountId = place.account;
      const page = await ctx.db
        .query("orgNodes")
        .withIndex("by_account_parent_order", (q) => q.eq("accountId", accountId))
        .paginate({ cursor: place.nodes, numItems: REBUILD_PAGE });
      for (const node of page.page)
        for (const aggregate of orgNodeAggregates) await aggregate.insertIfDoesNotExist(ctx, node);
      scanned = page.page.length;
      place.nodes = page.isDone ? null : page.continueCursor;
      if (page.isDone) place.account = null;
    }
    const now = Date.now();
    const continuing = current && migration?.state === "running";
    const value = {
      key: COUNT_REBUILD_KEY,
      version: COUNT_KEY_VERSION,
      state: done ? ("complete" as const) : ("running" as const),
      cursor: done ? undefined : JSON.stringify(place),
      scanned: (continuing ? migration?.scanned ?? 0 : 0) + scanned,
      repaired: (continuing ? migration?.repaired ?? 0 : 0) + scanned,
      createdAt: continuing ? migration?.createdAt ?? now : now,
      updatedAt: now,
    };
    if (migration) await ctx.db.patch(migration._id, value);
    else await ctx.db.insert("spectraReadModelMigrations", value);
    if (!done) await ctx.scheduler.runAfter(0, internal.orgNodeAggregates.continueCountRebuild, {});
    return { done };
  },
});
