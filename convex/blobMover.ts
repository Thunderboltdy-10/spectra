import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./functions";
import { platformStopped } from "./platformControls";
import { deleteUnboundDurableStorage } from "./durableStorageBindings";
import { blobStoreConfig, forgetPayloadBytes, newPayloadBlobKey } from "./blobStore";
import { BLOB_MAX_BYTES, BLOB_UPLOAD_TTL_MS, blobAddress, readBlobReceipt } from "../shared/blob-signing";

/*
 * Bytes that arrived before R2, or from a Bridge that still sends to Convex,
 * are copied across a few at a time (docs/workspace/06-data.md, "Bytes go to
 * R2"). Each run has a budget in files and bytes; the smallest go first, so a
 * run never stalls behind one large file. A row moves only once R2 holds the
 * exact bytes, and only then does its Convex copy go.
 */

/** One run copies at most this many files... */
export const MOVER_FILES_PER_RUN = 20;
/** ...and at most this many bytes. */
export const MOVER_BYTES_PER_RUN = 64 * 1024 * 1024;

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
