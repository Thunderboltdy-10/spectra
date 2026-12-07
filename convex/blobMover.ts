import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./functions";
import { platformStopped } from "./platformControls";
import { deleteUnboundDurableStorage } from "./durableStorageBindings";
import {
  MOVER_BYTES_PER_RUN,
  MOVER_FILES_PER_RUN,
  blobStoreConfig,
  dropConvexCopy,
  forgetPayloadBytes,
  keepConvexCopies,
  newPayloadBlobKey,
} from "./blobStore";
import { dropKeptFiles, keptRows, vMovedTable } from "./blobMoverTables";
import { BLOB_MAX_BYTES, BLOB_UPLOAD_TTL_MS, blobAddress, readBlobReceipt } from "../shared/blob-signing";

/*
 * Bytes that arrived before R2, or from a Bridge that still sends to Convex,
 * are copied across a few at a time (docs/workspace/06-data.md, "Bytes go to
 * R2"). Each run has a budget in files and bytes; the smallest go first, so a
 * run never stalls behind one large file. A row moves only once R2 holds the
 * exact bytes, and only then does its Convex copy go. While the first move
 * is checked (BLOB_KEEP_CONVEX_COPIES=1) the Convex copy stays, unread, until
 * dropConvexCopies; checkMoved compares what R2 holds with each row.
 */

export { MOVER_BYTES_PER_RUN, MOVER_FILES_PER_RUN };

export const due = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => {
    if (await platformStopped(ctx, "background")) return [];
    const rows = await ctx.db
      .query("payloadObjects")
      .withIndex("by_state_blob_bytes", (q) => q.eq("state", "active").eq("blobKey", undefined).lte("bytes", BLOB_MAX_BYTES))
      .take(Math.min(limit, MOVER_FILES_PER_RUN));
    return rows.flatMap((row) => (row.storageId ? [{ payloadId: row._id, storageId: row.storageId, accountId: row.accountId, bytes: row.bytes, hash: row.hash, mediaType: row.mediaType }] : []));
  },
});

/** The row takes its R2 key when the Worker's receipt matches it exactly. */
export const adopt = internalMutation({
  args: { payloadId: v.id("payloadObjects"), storageId: v.id("_storage"), receipt: v.string() },
  handler: async (ctx, { payloadId, storageId, receipt: token }) => {
    const config = blobStoreConfig();
    const receipt = config ? await readBlobReceipt(config.secret, token) : null;
    if (!receipt) return "refused" as const;
    const row = await ctx.db.get(payloadId);
    const matches = row && row.state === "active" && !row.blobKey && row.storageId === storageId &&
      receipt.key.startsWith(`p/${row.accountId}/`) && receipt.bytes === row.bytes && receipt.sha256 === row.hash;
    if (!matches) {
      // The row changed while its bytes were copied; the copy is not needed.
      await forgetPayloadBytes(ctx, { blobKey: receipt.key });
      return "changed" as const;
    }
    if (keepConvexCopies()) {
      await ctx.db.patch(payloadId, { blobKey: receipt.key, storageId: undefined, convexCopyId: storageId });
      return "moved" as const;
    }
    await ctx.db.patch(payloadId, { blobKey: receipt.key, storageId: undefined });
    await deleteUnboundDurableStorage(ctx, storageId);
    return "moved" as const;
  },
});

/** Snapshots of cloud links still in Convex storage (docs/workspace/02-sync.md, "Moving existing folders and links over"). */
export const dueBases = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => {
    if (await platformStopped(ctx, "background")) return [];
    const rows = await ctx.db
      .query("cloudBindings")
      .withIndex("by_base_blob_storage", (q) => q.eq("baseBlobKey", undefined).gte("baseStorageId", "" as Id<"_storage">))
      .take(Math.min(limit, MOVER_FILES_PER_RUN));
    return rows.flatMap((row) => (row.baseStorageId ? [{ bindingId: row._id, storageId: row.baseStorageId }] : []));
  },
});

/** The link takes its R2 snapshot when it still has the base that was copied. */
export const adoptBase = internalMutation({
  args: { bindingId: v.id("cloudBindings"), storageId: v.id("_storage"), key: v.string(), receipt: v.string() },
  handler: async (ctx, { bindingId, storageId, key, receipt: token }) => {
    const config = blobStoreConfig();
    const receipt = config ? await readBlobReceipt(config.secret, token) : null;
    if (!receipt || receipt.key !== key) return "refused" as const;
    const row = await ctx.db.get(bindingId);
    if (!row || row.baseStorageId !== storageId || row.baseBlobKey) {
      // A sync replaced the base while it was copied; the copy is not needed.
      await forgetPayloadBytes(ctx, { blobKey: key });
      return "changed" as const;
    }
    if (keepConvexCopies()) {
      await ctx.db.patch(bindingId, { baseBlobKey: key, baseStorageId: undefined, baseConvexCopyId: storageId });
      return "moved" as const;
    }
    await ctx.db.patch(bindingId, { baseBlobKey: key, baseStorageId: undefined });
    await ctx.storage.delete(storageId).catch(() => undefined);
    return "moved" as const;
  },
});

export const move = internalAction({
  args: {},
  handler: async (ctx) => {
    const config = blobStoreConfig();
    if (!config) return { moved: 0, bytes: 0 };
    const rows: Array<{ payloadId: Id<"payloadObjects">; storageId: Id<"_storage">; accountId: Id<"accounts">; bytes: number; mediaType: string }> =
      await ctx.runQuery(internal.blobMover.due, { limit: MOVER_FILES_PER_RUN });
    let moved = 0;
    let bytes = 0;
    for (const row of rows) {
      if (bytes + row.bytes > MOVER_BYTES_PER_RUN && moved > 0) break;
      const blob = await ctx.storage.get(row.storageId);
      if (!blob) continue;
      const address = await blobAddress(config.origin, config.secret, "PUT", newPayloadBlobKey(row.accountId), Date.now() + BLOB_UPLOAD_TTL_MS);
      const response = await fetch(address, { method: "PUT", headers: { "Content-Type": row.mediaType }, body: blob }).catch(() => null);
      const sent = response?.ok ? ((await response.json().catch(() => null)) as { receipt?: string } | null) : null;
      // A failed copy leaves the row as it was; the next run tries again.
      if (!sent?.receipt) break;
      const outcome = await ctx.runMutation(internal.blobMover.adopt, { payloadId: row.payloadId, storageId: row.storageId, receipt: sent.receipt });
      if (outcome === "moved") {
        moved += 1;
        bytes += row.bytes;
      }
    }
    // Link snapshots go after files, in what is left of the run's budget.
    if (moved < MOVER_FILES_PER_RUN) {
      const bases: Array<{ bindingId: Id<"cloudBindings">; storageId: Id<"_storage"> }> =
        await ctx.runQuery(internal.blobMover.dueBases, { limit: MOVER_FILES_PER_RUN - moved });
      for (const base of bases) {
        if (bytes >= MOVER_BYTES_PER_RUN) break;
        const blob = await ctx.storage.get(base.storageId);
        if (!blob) continue;
        const key = `s/${base.bindingId}/${crypto.randomUUID()}`;
        const address = await blobAddress(config.origin, config.secret, "PUT", key, Date.now() + BLOB_UPLOAD_TTL_MS);
        const response = await fetch(address, { method: "PUT", headers: { "Content-Type": "application/json" }, body: blob }).catch(() => null);
        const sent = response?.ok ? ((await response.json().catch(() => null)) as { receipt?: string } | null) : null;
        if (!sent?.receipt) break;
        const outcome = await ctx.runMutation(internal.blobMover.adoptBase, { bindingId: base.bindingId, storageId: base.storageId, key, receipt: sent.receipt });
        if (outcome === "moved") {
          moved += 1;
          bytes += blob.size;
        }
      }
    }
    if (moved) console.info("blob-mover", { moved, bytes });
    return { moved, bytes };
  },
});

const CHECK_PAGE = 50;

/** Every table whose rows the movers give an R2 key. */
const vCheckedTable = v.union(v.literal("payloadObjects"), v.literal("cloudBindings"), vMovedTable);

/** One page of moved rows whose Convex copy is still kept. */
export const keptPage = internalQuery({
  args: { table: vCheckedTable, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { table, cursor }) => {
    if (table !== "payloadObjects" && table !== "cloudBindings") return keptRows(ctx, table, cursor);
    if (table === "payloadObjects") {
      const page = await ctx.db.query("payloadObjects").paginate({ cursor, numItems: CHECK_PAGE });
      return {
        rows: page.page.flatMap((row) => row.convexCopyId && row.blobKey && row.state === "active"
          ? [{ id: row._id as string, key: row.blobKey, bytes: row.bytes as number | null }] : []),
        cursor: page.isDone ? null : page.continueCursor,
      };
    }
    const page = await ctx.db.query("cloudBindings").paginate({ cursor, numItems: CHECK_PAGE });
    const rows = [];
    for (const row of page.page) {
      if (!row.baseConvexCopyId || !row.baseBlobKey) continue;
      // A snapshot's size is the kept copy's.
      const copy = await ctx.db.system.get(row.baseConvexCopyId);
      rows.push({ id: row._id as string, key: row.baseBlobKey, bytes: copy ? copy.size : null });
    }
    return { rows, cursor: page.isDone ? null : page.continueCursor };
  },
});

/**
 * Checks one page of moved bytes: R2 must answer for each key with the size
 * Convex holds (the Worker's receipt already matched the hash when it moved).
 * Run with cursor null for each table, then again with the returned cursor
 * until it is null. Changes nothing.
 */
export const checkMoved = internalAction({
  args: { table: vCheckedTable, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { table, cursor }) => {
    const config = blobStoreConfig();
    if (!config) throw new Error("BLOB_STORE_NOT_CONFIGURED");
    const page: { rows: Array<{ id: string; key: string; bytes: number | null }>; cursor: string | null } =
      await ctx.runQuery(internal.blobMover.keptPage, { table, cursor });
    const problems: Array<{ id: string; problem: string }> = [];
    for (const row of page.rows) {
      const address = await blobAddress(config.origin, config.secret, "GET", row.key, Date.now() + BLOB_UPLOAD_TTL_MS);
      const response = await fetch(address, { method: "HEAD" }).catch(() => null);
      if (!response?.ok) {
        problems.push({ id: row.id, problem: `R2 answered ${response?.status ?? "nothing"}` });
        continue;
      }
      const size = Number(response.headers.get("X-Blob-Size") ?? response.headers.get("Content-Length") ?? NaN);
      const expected = row.bytes;
      if (expected !== null && size !== expected) problems.push({ id: row.id, problem: `R2 holds ${size} bytes, expected ${expected}` });
    }
    return { checked: page.rows.length, problems, cursor: page.cursor };
  },
});

/**
 * Once the move is confirmed: lets one page of kept Convex copies go. Run
 * with cursor null for each table, then with the returned cursor until it is
 * null. Unset BLOB_KEEP_CONVEX_COPIES first, so new moves stop keeping them.
 */
export const dropConvexCopies = internalMutation({
  args: { table: vCheckedTable, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { table, cursor }) => {
    if (table !== "payloadObjects" && table !== "cloudBindings") return dropKeptFiles(ctx, table, cursor);
    let dropped = 0;
    if (table === "payloadObjects") {
      const page = await ctx.db.query("payloadObjects").paginate({ cursor, numItems: 100 });
      for (const row of page.page) {
        if (!row.convexCopyId) continue;
        await ctx.db.patch(row._id, { convexCopyId: undefined });
        await deleteUnboundDurableStorage(ctx, row.convexCopyId);
        dropped += 1;
      }
      return { dropped, cursor: page.isDone ? null : page.continueCursor };
    }
    const page = await ctx.db.query("cloudBindings").paginate({ cursor, numItems: 100 });
    for (const row of page.page) {
      if (!row.baseConvexCopyId) continue;
      await ctx.db.patch(row._id, { baseConvexCopyId: undefined });
      await dropConvexCopy(ctx, row.baseConvexCopyId);
      dropped += 1;
    }
    return { dropped, cursor: page.isDone ? null : page.continueCursor };
  },
});

/** An upload this old was never going to be committed: nothing is still sending it. */
const UNFINISHED_UPLOAD_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Convex files an upload left behind without ever committing a row to them
 * (found by comparing _storage with every table that names a file). Each is
 * checked again here against the rows that can hold one, and only a day-old
 * file goes.
 */
export const dropUnfinishedUploads = internalMutation({
  args: { storageIds: v.array(v.id("_storage")) },
  handler: async (ctx, { storageIds }) => {
    if (storageIds.length > 100) throw new Error("At most 100 files at a time.");
    let dropped = 0;
    for (const storageId of storageIds) {
      const file = await ctx.db.system.get(storageId);
      if (!file || Date.now() - file._creationTime < UNFINISHED_UPLOAD_AGE_MS) continue;
      if (await deleteUnboundDurableStorage(ctx, storageId)) dropped += 1;
    }
    return { dropped };
  },
});
