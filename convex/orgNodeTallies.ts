import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { DatabaseReader, DatabaseWriter } from "./_generated/server";
import { internalMutation } from "./functions";

/*
 * How many works, threads and links each workspace holds, however deep they
 * sit in its folders (orgTree.workspaceTallies). One small row per (account,
 * workspace, type) holds a count, moved by the orgNodes trigger only when a
 * node starts or stops being a live card of that workspace and type.
 *
 * These replaced three B-tree aggregate components. Every Library write read
 * and rewrote tree nodes in all three, two of which nothing read: about 1 GB
 * of database I/O a week for a handful of people, and their own storage.
 */

export type TallyKey = { workspaceKey: string; typeKey: string };

const ROOT = "root";

/** Where a node is counted, or null when it is not a live card. */
export function tallyKeyOf(node: Doc<"orgNodes"> | null | undefined): TallyKey | null {
  if (!node || node.deletedAt !== undefined) return null;
  if (node.kind !== "work" && node.kind !== "thread" && node.kind !== "link") return null;
  return { workspaceKey: node.workspaceContextId ?? ROOT, typeKey: node.typeKey ?? node.kind };
}

/** Everything a tally is made of: a change that keeps it touches no count. */
export function orgNodeTallyIdentity(node: Doc<"orgNodes"> | null | undefined) {
  const key = tallyKeyOf(node);
  return key && node ? `${node.accountId}\0${key.workspaceKey}\0${key.typeKey}` : null;
}

async function tallyRow(db: DatabaseReader, accountId: Id<"accounts">, key: TallyKey) {
  return await db
    .query("orgNodeTallies")
    .withIndex("by_account_workspace_type", (q) =>
      q.eq("accountId", accountId).eq("workspaceKey", key.workspaceKey).eq("typeKey", key.typeKey),
    )
    .unique();
}

async function bump(db: DatabaseWriter, accountId: Id<"accounts">, key: TallyKey, delta: number) {
  const row = await tallyRow(db, accountId, key);
  if (!row) {
    if (delta > 0) await db.insert("orgNodeTallies", { accountId, ...key, count: delta });
    return;
  }
  const count = Math.max(0, row.count + delta);
  if (count === 0) await db.delete(row._id);
  else await db.patch(row._id, { count });
}

/** The orgNodes trigger: moves at most two small counts, and only when a node's tally changes. */
export async function tallyOrgNodeChange(
  db: DatabaseWriter,
  oldDoc: Doc<"orgNodes"> | null | undefined,
  newDoc: Doc<"orgNodes"> | null | undefined,
) {
  if (orgNodeTallyIdentity(oldDoc) === orgNodeTallyIdentity(newDoc)) return;
  const before = tallyKeyOf(oldDoc);
  const after = tallyKeyOf(newDoc);
  if (before && oldDoc) await bump(db, oldDoc.accountId, before, -1);
  if (after && newDoc) await bump(db, newDoc.accountId, after, 1);
}

/** A workspace's counts by type, from its few tally rows. */
export async function workspaceTypeCounts(db: DatabaseReader, accountId: Id<"accounts">, workspaceKey: string) {
  const rows = await db
    .query("orgNodeTallies")
    .withIndex("by_account_workspace_type", (q) => q.eq("accountId", accountId).eq("workspaceKey", workspaceKey))
    .take(200);
  return new Map(rows.map((row) => [row.typeKey, row.count]));
}

const REBUILD_KEY = "org-node-tallies";
/** Raised whenever what is counted changes: every account's tallies are rebuilt once. */
const REBUILD_VERSION = 1;
const REBUILD_PAGE = 400;

type RebuildPlace = {
  /** The last account finished, by creation time. */
  after: number;
  account: Id<"accounts"> | null;
  /** The workspace being counted (null: root), once one is found. */
  workspace?: string | null;
  nodes: string | null;
  counts: Record<string, number>;
};

/**
 * Counts every account's live cards once, a workspace at a time, and writes
 * each workspace's rows exactly when its count is complete. Writes meanwhile
 * go through the trigger; a workspace counted in one page is exact, a bigger
 * one may be off by a node that moved during its pages. Runs by itself after
 * a deploy (the nightly sweeper wakes it) and stops once complete.
 */
export const continueCountRebuild = internalMutation({
  args: {},
  handler: async (ctx) => {
    const migration = await ctx.db
      .query("spectraReadModelMigrations")
      .withIndex("by_key", (q) => q.eq("key", REBUILD_KEY))
      .unique();
    const current = migration?.version === REBUILD_VERSION;
    if (current && migration?.state === "complete") return { done: true };
    const place: RebuildPlace =
      current && migration?.state === "running" && migration.cursor
        ? (JSON.parse(migration.cursor) as RebuildPlace)
        : { after: 0, account: null, nodes: null, counts: {} };
    let scanned = 0;
    if (!place.account) {
      const next = await ctx.db
        .query("accounts")
        .withIndex("by_creation_time", (q) => q.gt("_creationTime", place.after))
        .first();
      if (next) {
        place.account = next._id;
        place.after = next._creationTime;
        place.workspace = undefined;
        place.nodes = null;
        place.counts = {};
      }
    }
    const done = !place.account;
    if (place.account) {
      const accountId = place.account;
      if (place.workspace === undefined) {
        const first = await ctx.db
          .query("orgNodes")
          .withIndex("by_account_live_workspace_activity", (q) => q.eq("accountId", accountId).eq("deletedAt", undefined))
          .first();
        if (first) place.workspace = first.workspaceContextId ?? null;
        else place.account = null;
      } else {
        const workspace = place.workspace ?? undefined;
        const page = await ctx.db
          .query("orgNodes")
          .withIndex("by_account_live_workspace_activity", (q) =>
            q.eq("accountId", accountId).eq("deletedAt", undefined).eq("workspaceContextId", workspace as Doc<"orgNodes">["workspaceContextId"]),
          )
          .paginate({ cursor: place.nodes, numItems: REBUILD_PAGE });
        for (const node of page.page) {
          const key = tallyKeyOf(node);
          if (key) place.counts[key.typeKey] = (place.counts[key.typeKey] ?? 0) + 1;
        }
        scanned = page.page.length;
        place.nodes = page.isDone ? null : page.continueCursor;
        if (page.isDone) {
          await writeWorkspaceCounts(ctx.db, accountId, place.workspace ?? ROOT, place.counts);
          place.counts = {};
          const next = await ctx.db
            .query("orgNodes")
            .withIndex("by_account_live_workspace_activity", (q) =>
              q.eq("accountId", accountId).eq("deletedAt", undefined).gt("workspaceContextId", workspace as Doc<"orgNodes">["workspaceContextId"]),
            )
            .first();
          if (next) place.workspace = next.workspaceContextId ?? null;
          else place.account = null;
        }
      }
    }
    const now = Date.now();
    const continuing = current && migration?.state === "running";
    const value = {
      key: REBUILD_KEY,
      version: REBUILD_VERSION,
      state: done ? ("complete" as const) : ("running" as const),
      cursor: done ? undefined : JSON.stringify(place),
      scanned: (continuing ? migration?.scanned ?? 0 : 0) + scanned,
      repaired: (continuing ? migration?.repaired ?? 0 : 0) + scanned,
      createdAt: continuing ? migration?.createdAt ?? now : now,
      updatedAt: now,
    };
    if (migration) await ctx.db.patch(migration._id, value);
    else await ctx.db.insert("spectraReadModelMigrations", value);
    if (!done) await ctx.scheduler.runAfter(0, internal.orgNodeTallies.continueCountRebuild, {});
    return { done };
  },
});

async function writeWorkspaceCounts(db: DatabaseWriter, accountId: Id<"accounts">, workspaceKey: string, counts: Record<string, number>) {
  const rows = await db
    .query("orgNodeTallies")
    .withIndex("by_account_workspace_type", (q) => q.eq("accountId", accountId).eq("workspaceKey", workspaceKey))
    .take(200);
  const seen = new Set<string>();
  for (const row of rows) {
    seen.add(row.typeKey);
    const count = counts[row.typeKey] ?? 0;
    if (count === 0) await db.delete(row._id);
    else if (count !== row.count) await db.patch(row._id, { count });
  }
  for (const [typeKey, count] of Object.entries(counts))
    if (!seen.has(typeKey) && count > 0) await db.insert("orgNodeTallies", { accountId, workspaceKey, typeKey, count });
}
