import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { getAuthenticatedAccount } from "./identityShared";
import { findNodesForSource, restoreTrashedNode, trashNode } from "./orgTreeShared";
import { raiseNeedsYou, settleNeedsYou } from "./needsYou";
import { retryBridgeWrite, retryFolderOp } from "./bridgeFolders";
import { settleHeldOut } from "./bridgeStructure";
import { retryEmail } from "./mail";
import { MASS_WINDOW_MS, heldBatchTitle, massChangeHeld } from "../shared/sync-protocol";
import { trashGoesAt } from "../shared/trash";

/*
 * A delete at the source never takes the content (docs/workspace/02-sync.md).
 * When a computer, Drive or Notion deletes something Spectra syncs, the
 * artifact goes to Spectra's Trash with its content, and the bell says so once,
 * with Restore. Deletes are gathered per source for two minutes first, so the
 * mass-change guard can hold a batch that looks like an accident (a folder
 * emptied, a drive wiped) until the person decides.
 */

type Writer = Pick<MutationCtx, "db" | "scheduler">;
type Reader = Pick<QueryCtx, "db">;

export type DeleteSource =
  | { kind: "mount"; mount: Doc<"bridgeMounts"> }
  | { kind: "connection"; connection: Doc<"cloudConnections"> };

/** Read at most this many rows of a batch in one transaction; the rest follow in pages. */
const BATCH_PAGE = 100;
/** The held batch's sentence counts this far. */
const HELD_COUNT_CAP = 1_000;
/** A broken file reported again within this long is the same one. */
const UNREADABLE_SEEN_MS = 24 * 60 * 60_000;
/** The bell lists the newest notices; it never reads further. */
export const SOURCE_DELETE_NOTICES = 30;

export function sourceKeyOf(source: DeleteSource) {
  return source.kind === "mount" ? `mount:${source.mount._id}` : `connection:${source.connection._id}`;
}

async function sourceName(ctx: Reader, source: DeleteSource) {
  if (source.kind === "connection") return source.connection.provider === "notion" ? "Notion" : "Drive";
  const device = await ctx.db.get(source.mount.deviceId);
  return device?.name?.trim() || "your computer";
}

/** "on Ana's laptop", "in Drive". */
export function sourcePlace(sourceKey: string, where: string) {
  return `${sourceKey.startsWith("mount:") ? "on" : "in"} ${where}`;
}

async function workTitle(ctx: Reader, workId: Id<"spectraArtifacts">) {
  const work = await ctx.db.get(workId);
  return work?.title?.trim() || "Untitled";
}

/**
 * Something synced was deleted at its source. It joins the source's open
 * batch; the first delete of a batch schedules the guard's look at it.
 */
export async function noteSourceDelete(
  ctx: Writer,
  source: DeleteSource,
  item: { workId: Id<"spectraArtifacts">; replicaId?: Id<"workReplicas">; bindingId?: Id<"cloudBindings">; reason?: "unreadable" },
) {
  const sourceKey = sourceKeyOf(source);
  const accountId = source.kind === "mount" ? source.mount.accountId : source.connection.accountId;
  const open = await ctx.db.query("sourceDeletes").withIndex("by_work_state", (q) => q.eq("workId", item.workId).eq("state", "pending")).first();
  if (open) return;
  if (item.reason === "unreadable") {
    // The same broken file seen again: it is already counted.
    for (const state of ["held", "kept"] as const) {
      const seen = await ctx.db.query("sourceDeletes").withIndex("by_work_state", (q) => q.eq("workId", item.workId).eq("state", state)).order("desc").first();
      if (seen?.reason === "unreadable" && Date.now() - seen.updatedAt < UNREADABLE_SEEN_MS) return;
    }
  }
  const first = !(await ctx.db.query("sourceDeletes").withIndex("by_source_state", (q) => q.eq("sourceKey", sourceKey).eq("state", "pending")).first());
  const now = Date.now();
  await ctx.db.insert("sourceDeletes", {
    accountId,
    sourceKey,
    workId: item.workId,
    where: await sourceName(ctx, source),
    folder: source.kind === "mount" ? source.mount.rootLabel : undefined,
    title: await workTitle(ctx, item.workId),
    replicaId: item.replicaId,
    bindingId: item.bindingId,
    ...(item.reason ? { reason: item.reason } : {}),
    state: "pending",
    createdAt: now,
    updatedAt: now,
  });
  if (first) await ctx.scheduler.runAfter(MASS_WINDOW_MS, internal.sourceDeletes.settleBatch, { sourceKey });
}

/** What a folder holds, for the guard's share: the mount's last count, or the connection's links. */
async function folderSize(ctx: Reader, sourceKey: string) {
  const [kind, id] = sourceKey.split(":");
  if (kind === "mount") {
    const mount = await ctx.db.get(id as Id<"bridgeMounts">);
    return mount?.fileCount ?? 0;
  }
  const links = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", id as Id<"cloudConnections">)).take(1_000);
  return links.length;
}

/** Every place the work is filed goes to the Trash; each node keeps its own way back. */
async function trashWork(ctx: MutationCtx, row: Doc<"sourceDeletes">) {
  // A file that can't be opened any more isn't gone: Spectra's version simply stays.
  if (row.reason === "unreadable") {
    await ctx.db.patch(row._id, { state: "kept", readAt: Date.now(), updatedAt: Date.now() });
    return;
  }
  const nodes = await findNodesForSource(ctx, "work", String(row.workId));
  for (const node of nodes) if (node.accountId === row.accountId && node.deletedAt === undefined) await trashNode(ctx, node);
  if (row.replicaId) {
    const replica = await ctx.db.get(row.replicaId);
    if (replica?.state === "unavailable") await ctx.db.patch(replica._id, { unavailableReason: "deleted-at-source", updatedAt: Date.now() });
  }
  await ctx.db.patch(row._id, { state: "trashed", readAt: undefined, updatedAt: Date.now() });
}

const heldCause = (sourceKey: string) => `held:${sourceKey}`;

async function me(ctx: Parameters<typeof getAuthenticatedAccount>[0]) {
  const account = await getAuthenticatedAccount(ctx);
  if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return account;
}

/** The guard's look at a batch, two minutes after its first delete. */
export const settleBatch = internalMutation({
  args: { sourceKey: v.string() },
  handler: async (ctx, { sourceKey }) => {
    const pending = await ctx.db.query("sourceDeletes").withIndex("by_source_state", (q) => q.eq("sourceKey", sourceKey).eq("state", "pending")).take(BATCH_PAGE + 1);
    if (!pending.length) return { held: 0, trashed: 0 };
    // A batch held earlier stays held: what follows it joins it, never slips past.
    const alreadyHeld = await ctx.db.query("sourceDeletes").withIndex("by_source_state", (q) => q.eq("sourceKey", sourceKey).eq("state", "held")).first();
    const batch = pending.map(() => ({ count: 1, kind: "delete" as const }));
    const now = Date.now();
    if (alreadyHeld || massChangeHeld(batch, await folderSize(ctx, sourceKey), "source")) {
      for (const row of pending.slice(0, BATCH_PAGE)) await ctx.db.patch(row._id, { state: "held", updatedAt: now });
      if (pending.length > BATCH_PAGE) await ctx.scheduler.runAfter(0, internal.sourceDeletes.settleBatch, { sourceKey });
      const first = pending[0]!;
      const heldRows = await ctx.db.query("sourceDeletes").withIndex("by_source_state", (q) => q.eq("sourceKey", sourceKey).eq("state", "held")).take(HELD_COUNT_CAP);
      const items = heldRows.length;
      const brokenCount = heldRows.filter((row) => row.reason === "unreadable").length;
      const broken = brokenCount === 0 ? "none" : brokenCount === items ? "all" : "some";
      const title = first.folder
        ? heldBatchTitle(first.where, items, first.folder, broken)
        : `${first.where} removed ${items.toLocaleString("en-GB")} synced ${items === 1 ? "file" : "files"}`;
      await raiseNeedsYou(ctx, first.accountId, heldCause(sourceKey), {
        kind: "held_batch",
        title,
        detail: broken === "none"
          ? "Nothing is deleted in Spectra until you choose."
          : "Spectra kept the versions that open. Check that computer before you change anything there.",
        actions: broken === "all"
          ? [
              { label: "Keep Spectra's versions", to: "settle", settle: "keep-held" },
              { label: "Show me", to: "show" },
            ]
          : [
              { label: "Delete them in Spectra too", to: "settle", settle: "trash-held" },
              { label: "Keep them", to: "settle", settle: "keep-held" },
              { label: "Show me", to: "show" },
            ],
      });
      return { held: Math.min(pending.length, BATCH_PAGE), trashed: 0 };
    }
    for (const row of pending) await trashWork(ctx, row);
    return { held: 0, trashed: pending.length };
  },
});

/** A held batch, a page at a time: to the Trash, or kept in Spectra. */
export const settleHeldPage = internalMutation({
  args: { sourceKey: v.string(), choice: v.union(v.literal("trash-held"), v.literal("keep-held")) },
  handler: async (ctx, { sourceKey, choice }) => {
    const held = await ctx.db.query("sourceDeletes").withIndex("by_source_state", (q) => q.eq("sourceKey", sourceKey).eq("state", "held")).take(BATCH_PAGE);
    for (const row of held) {
      if (choice === "trash-held") await trashWork(ctx, row);
      else await ctx.db.patch(row._id, { state: "kept", readAt: Date.now(), updatedAt: Date.now() });
    }
    if (held.length === BATCH_PAGE) await ctx.scheduler.runAfter(0, internal.sourceDeletes.settleHeldPage, { sourceKey, choice });
    return { settled: held.length };
  },
});

/**
 * The person's answer from Needs you, made in place: a held batch to the
 * Trash or kept, or something that stopped tried again at once.
 */
export const settleHeld = mutation({
  args: { needsYouId: v.id("needsYou"), choice: v.union(v.literal("trash-held"), v.literal("keep-held"), v.literal("retry")) },
  handler: async (ctx, { needsYouId, choice }) => {
    const account = await me(ctx);
    const entry = await ctx.db.get(needsYouId);
    if (!entry || entry.accountId !== account._id) throw new Error("NEEDS_YOU_NOT_FOUND");
    if (choice === "retry") {
      const retried = entry.causeKey.startsWith("folder:") ? await retryFolderOp(ctx, account._id, entry.causeKey)
        : entry.causeKey.startsWith("write:") ? await retryBridgeWrite(ctx, account._id, entry.causeKey)
          : entry.causeKey.startsWith("email:") ? await retryEmail(ctx, account._id, entry.causeKey)
            : false;
      if (!retried) throw new Error("NEEDS_YOU_NOT_FOUND");
      return { settled: true };
    }
    // A notice with nothing left to decide: read, and gone.
    if (entry.causeKey.startsWith("copied:")) {
      await settleNeedsYou(ctx, account._id, entry.causeKey);
      return { settled: true };
    }
    if (entry.causeKey.startsWith("held-out:")) {
      const mountId = ctx.db.normalizeId("bridgeMounts", entry.causeKey.slice("held-out:".length));
      if (!mountId) throw new Error("NEEDS_YOU_NOT_FOUND");
      await settleHeldOut(ctx, mountId, choice);
      await settleNeedsYou(ctx, account._id, entry.causeKey);
      return { settled: true };
    }
    if (!entry.causeKey.startsWith("held:")) throw new Error("NEEDS_YOU_NOT_FOUND");
    const sourceKey = entry.causeKey.slice("held:".length);
    await settleNeedsYou(ctx, account._id, entry.causeKey);
    await ctx.scheduler.runAfter(0, internal.sourceDeletes.settleHeldPage, { sourceKey, choice });
    return { settled: true };
  },
});

/** Restore from the bell: back in the Library, and for a computer, back on its disk. */
export const restore = mutation({
  args: { id: v.id("sourceDeletes") },
  handler: async (ctx, { id }) => {
    const account = await me(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.accountId !== account._id) throw new Error("NOTICE_NOT_FOUND");
    if (row.state !== "trashed") return { restored: false };
    const nodes = await findNodesForSource(ctx, "work", String(row.workId));
    for (const node of nodes) if (node.accountId === account._id && node.deletedAt !== undefined && node.isTrashRoot) await restoreTrashedNode(ctx, node);
    await ctx.db.patch(row._id, { state: "restored", readAt: Date.now(), updatedAt: Date.now() });
    if (row.replicaId) await ctx.scheduler.runAfter(0, internal.bridgeSync.putBackDeleted, { replicaId: row.replicaId });
    return { restored: true };
  },
});

/**
 * The file came back at its source (taken out of the Recycle Bin, say): the
 * same artifact comes back with it, never a second one.
 */
export async function sourceDeleteUndone(ctx: MutationCtx, workId: Id<"spectraArtifacts">) {
  const now = Date.now();
  for (const state of ["pending", "held", "trashed"] as const) {
    const rows = await ctx.db.query("sourceDeletes").withIndex("by_work_state", (q) => q.eq("workId", workId).eq("state", state)).take(5);
    for (const row of rows) {
      if (state === "trashed") {
        const nodes = await findNodesForSource(ctx, "work", String(workId));
        for (const node of nodes) if (node.accountId === row.accountId && node.deletedAt !== undefined && node.isTrashRoot) await restoreTrashedNode(ctx, node);
      }
      await ctx.db.patch(row._id, { state: "restored", readAt: row.readAt ?? now, updatedAt: now });
    }
  }
}

export const markRead = mutation({
  args: { ids: v.array(v.id("sourceDeletes")) },
  handler: async (ctx, { ids }) => {
    const account = await me(ctx);
    const now = Date.now();
    for (const id of ids.slice(0, SOURCE_DELETE_NOTICES)) {
      const row = await ctx.db.get(id);
      if (row && row.accountId === account._id && !row.readAt) await ctx.db.patch(id, { readAt: now });
    }
    return { read: true };
  },
});

export type SourceDeleteNotice = {
  _id: Id<"sourceDeletes">;
  workId: Id<"spectraArtifacts">;
  title: string;
  place: string;
  /** When Spectra's Trash lets it go. */
  until: number;
  createdAt: number;
  readAt?: number;
};

/** The bell's notices: what went to the Trash because its source deleted it. */
export async function loadSourceDeleteNotices(ctx: Reader, accountId: Id<"accounts">, args: { unreadOnly?: boolean; limit?: number }): Promise<SourceDeleteNotice[]> {
  const rows = await ctx.db
    .query("sourceDeletes")
    .withIndex("by_account_state_updated", (q) => q.eq("accountId", accountId).eq("state", "trashed"))
    .order("desc")
    .take(Math.max(1, Math.min(args.limit ?? SOURCE_DELETE_NOTICES, SOURCE_DELETE_NOTICES)));
  return rows
    .filter((row) => !args.unreadOnly || !row.readAt)
    .map((row) => ({
      _id: row._id,
      workId: row.workId,
      title: row.title,
      place: sourcePlace(row.sourceKey, row.where),
      until: trashGoesAt(row.updatedAt),
      createdAt: row.updatedAt,
      readAt: row.readAt,
    }));
}

/** A held batch's items, for "Show me" on its Needs you entry. */
export const held = query({
  args: { needsYouId: v.id("needsYou") },
  handler: async (ctx, { needsYouId }) => {
    const account = await getAuthenticatedAccount(ctx).catch(() => null);
    const entry = await ctx.db.get(needsYouId);
    if (!account || !entry || entry.accountId !== account._id || !entry.causeKey.startsWith("held:")) return [];
    const sourceKey = entry.causeKey.slice("held:".length);
    const rows = await ctx.db.query("sourceDeletes").withIndex("by_source_state", (q) => q.eq("sourceKey", sourceKey).eq("state", "held")).take(BATCH_PAGE);
    return rows.map((row) => ({
      _id: row._id, workId: row.workId, title: row.title,
      // A broken file is still on the computer; putting Spectra's back over it is the person's call there.
      canPutBack: Boolean(row.replicaId) && row.reason !== "unreadable",
      ...(row.reason ? { reason: row.reason } : {}),
    }));
  },
});

/** One held item put back where it was on the computer; the batch closes when nothing is left in it. */
export const putBack = mutation({
  args: { id: v.id("sourceDeletes") },
  handler: async (ctx, { id }) => {
    const account = await me(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.accountId !== account._id || row.state !== "held" || !row.replicaId) throw new Error("NOTICE_NOT_FOUND");
    await ctx.db.patch(row._id, { state: "restored", readAt: Date.now(), updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.bridgeSync.putBackDeleted, { replicaId: row.replicaId });
    const left = await ctx.db.query("sourceDeletes").withIndex("by_source_state", (q) => q.eq("sourceKey", row.sourceKey).eq("state", "held")).first();
    if (!left) await settleNeedsYou(ctx, account._id, heldCause(row.sourceKey));
    return { putBack: true };
  },
});
