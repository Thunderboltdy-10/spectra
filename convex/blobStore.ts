import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction } from "./functions";
import { deleteUnboundDurableStorage } from "./durableStorageBindings";
import { normalizeSha256 } from "../shared/intake-integrity";
import {
  BLOB_UPLOAD_TTL_MS,
  blobAddress,
  blobReadExpiry,
  readBlobReceipt,
  type BlobReceipt,
} from "../shared/blob-signing";

/*
 * Where a payload's bytes are (docs/workspace/06-data.md, "Bytes go to R2").
 * A payload row holds either an R2 key or, until the mover reaches it, a
 * Convex storage id. Everything that reads, checks or releases payload bytes
 * goes through here, so the rest of Convex never asks which one it is.
 *
 * R2 is used when the blob Worker is configured (BLOB_WORKER_URL and
 * BLOB_SIGNING_KEY). Without it, as on a local instance, bytes stay in Convex
 * storage and nothing else changes.
 */

type Located = Pick<Doc<"payloadObjects">, "storageId" | "blobKey"> & Partial<Pick<Doc<"payloadObjects">, "convexCopyId">>;

export function blobStoreConfig() {
  const origin = process.env.BLOB_WORKER_URL?.trim();
  const secret = process.env.BLOB_SIGNING_KEY?.trim();
  return origin && secret ? { origin, secret } : null;
}

/** A fresh key under the owner's prefix. A key is used once. */
export function newPayloadBlobKey(accountId: Id<"accounts">) {
  return `p/${accountId}/${crypto.randomUUID()}`;
}

/** Where a server sends new bytes: the blob Worker when there is one, Convex storage otherwise. */
export async function payloadUploadAddress(ctx: MutationCtx, accountId: Id<"accounts">) {
  const config = blobStoreConfig();
  if (!config) return ctx.storage.generateUploadUrl();
  return blobAddress(config.origin, config.secret, "PUT", newPayloadBlobKey(accountId), Date.now() + BLOB_UPLOAD_TTL_MS);
}

/** The Worker's own word for what it stored under this owner's prefix, or an error. */
export async function payloadReceipt(token: string, accountId: Id<"accounts">): Promise<BlobReceipt> {
  const config = blobStoreConfig();
  const receipt = config ? await readBlobReceipt(config.secret, token) : null;
  if (!receipt || !receipt.key.startsWith(`p/${accountId}/`)) throw new Error("PAYLOAD_RECEIPT_INVALID");
  return receipt;
}

/** A short-lived address to read the bytes. */
export async function payloadReadUrl(ctx: QueryCtx, payload: Located) {
  if (payload.blobKey) {
    const config = blobStoreConfig();
    if (!config) return null;
    return blobAddress(config.origin, config.secret, "GET", payload.blobKey, blobReadExpiry(Date.now()));
  }
  return payload.storageId ? ctx.storage.getUrl(payload.storageId) : null;
}

/*
 * The same R2 path for bytes that aren't payloads: document images, large
 * collaboration snapshots, chat attachments and desktop backups. Each row
 * holds a `blobKey` beside its old `storageId`. A key is `<kind>/<owner>/<id>`:
 * the owner part ties a Worker receipt to the one row (or account) it was
 * issued for, as `p/<account>/` does for payloads.
 */
export type BlobKind = "a" | "c" | "r" | "d";

/** Where a client sends new bytes for one owner, or null when there is no blob Worker. */
export async function blobUploadAddress(kind: BlobKind | "p", owner: string) {
  const config = blobStoreConfig();
  if (!config) return null;
  return blobAddress(config.origin, config.secret, "PUT", `${kind}/${owner}/${crypto.randomUUID()}`, Date.now() + BLOB_UPLOAD_TTL_MS);
}

/** The Worker's receipt for bytes under one owner's prefix, or an error. */
export async function blobReceiptUnder(token: string, kind: BlobKind | "p", owner: string): Promise<BlobReceipt> {
  const config = blobStoreConfig();
  const receipt = config ? await readBlobReceipt(config.secret, token) : null;
  if (!receipt || !receipt.key.startsWith(`${kind}/${owner}/`)) throw new Error("BLOB_RECEIPT_INVALID");
  return receipt;
}

export type Bytes = { blobKey?: string; storageId?: Id<"_storage"> };

/** Whether a row holds bytes anywhere. */
export const keepsBytes = (row: Bytes) => Boolean(row.blobKey || row.storageId);

/**
 * A short-lived address for a row's bytes: R2 first, then the Convex file it
 * had before the move (kept beside the key while copies are kept).
 */
export async function bytesReadUrl(ctx: Pick<QueryCtx, "storage">, row: Bytes) {
  const config = row.blobKey ? blobStoreConfig() : null;
  if (row.blobKey && config) return blobAddress(config.origin, config.secret, "GET", row.blobKey, blobReadExpiry(Date.now()));
  return row.storageId ? ctx.storage.getUrl(row.storageId) : null;
}

/**
 * A row's bytes, for an action: R2 first, then the Convex file. Null when
 * neither has them (the caller checks size and digest as before).
 */
export async function storedBytes(ctx: Pick<ActionCtx, "storage">, row: Bytes): Promise<Blob | null> {
  const config = row.blobKey ? blobStoreConfig() : null;
  if (row.blobKey && config) {
    const address = await blobAddress(config.origin, config.secret, "GET", row.blobKey, Date.now() + BLOB_UPLOAD_TTL_MS);
    const response = await fetch(address).catch(() => null);
    if (response?.ok) return response.blob();
    if (!row.storageId) return null;
  }
  return row.storageId ? ctx.storage.get(row.storageId) : null;
}

/**
 * Server-side bytes straight to R2 under `<kind>/<owner>/`: the Worker's
 * receipt token for the exact key asked for, null when there is no Worker
 * (the caller keeps Convex storage), an error when the Worker didn't take them.
 */
export async function putBlob(kind: BlobKind | "s", owner: string, body: BodyInit, mediaType: string) {
  const config = blobStoreConfig();
  if (!config) return null;
  const key = `${kind}/${owner}/${crypto.randomUUID()}`;
  const address = await blobAddress(config.origin, config.secret, "PUT", key, Date.now() + BLOB_UPLOAD_TTL_MS);
  const response = await fetch(address, { method: "PUT", headers: { "Content-Type": mediaType }, body }).catch(() => null);
  const sent = response?.ok ? ((await response.json().catch(() => null)) as { receipt?: string } | null) : null;
  const receipt = sent?.receipt ? await readBlobReceipt(config.secret, sent.receipt) : null;
  if (receipt?.key !== key) throw new Error(`BLOB_NOT_KEPT: the blob store answered ${response?.status ?? "nothing"}`);
  return { token: sent!.receipt!, receipt };
}

/** Lets one R2 object go (an idempotent delete, retried in the background). */
export async function forgetBlob(ctx: Pick<MutationCtx, "scheduler">, blobKey: string | undefined) {
  if (blobKey) await ctx.scheduler.runAfter(0, internal.blobStore.deleteBlob, { key: blobKey, attempt: 0 });
}

/** The size and hash of the bytes as kept. R2 bytes were proven by the
 * Worker's receipt when they arrived; Convex bytes are read from storage. */
export async function storedPayloadFacts(ctx: QueryCtx, payload: Located & Pick<Doc<"payloadObjects">, "bytes" | "hash">) {
  if (payload.blobKey) return { size: payload.bytes, sha256: payload.hash, contentType: undefined as string | undefined };
  if (!payload.storageId) return null;
  const metadata = await ctx.db.system.get(payload.storageId);
  return metadata ? { size: metadata.size, sha256: normalizeSha256(metadata.sha256), contentType: metadata.contentType } : null;
}

/** Let the bytes go once nothing holds the row. R2 deletes run as an action. */
export async function forgetPayloadBytes(ctx: MutationCtx, payload: Located) {
  if (payload.convexCopyId) await dropConvexCopy(ctx, payload.convexCopyId);
  if (payload.blobKey) {
    await ctx.scheduler.runAfter(0, internal.blobStore.deleteBlob, { key: payload.blobKey, attempt: 0 });
    return true;
  }
  return payload.storageId ? deleteUnboundDurableStorage(ctx, payload.storageId) : false;
}

/**
 * While the first move to R2 is being checked, the mover keeps each Convex
 * file it copied (BLOB_KEEP_CONVEX_COPIES=1). Nothing reads the copy; it is
 * there to go back to, and blobMover.dropConvexCopies lets them all go.
 */
/** One run of a mover copies at most this many files... */
export const MOVER_FILES_PER_RUN = 20;
/** ...and at most this many bytes. */
export const MOVER_BYTES_PER_RUN = 64 * 1024 * 1024;

export const keepConvexCopies = () => process.env.BLOB_KEEP_CONVEX_COPIES?.trim() === "1";

export async function dropConvexCopy(ctx: Pick<MutationCtx, "db" | "storage">, storageId: Id<"_storage">) {
  if (await ctx.db.system.get(storageId)) await ctx.storage.delete(storageId).catch(() => undefined);
}

const DELETE_ATTEMPTS = 6;

export const deleteBlob = internalAction({
  args: { key: v.string(), attempt: v.number() },
  handler: async (ctx, { key, attempt }) => {
    const config = blobStoreConfig();
    if (!config) return null;
    const address = await blobAddress(config.origin, config.secret, "DELETE", key, Date.now() + BLOB_UPLOAD_TTL_MS);
    const response = await fetch(address, { method: "DELETE" }).catch(() => null);
    if (response && (response.ok || response.status === 404)) return null;
    // R2 deletes are idempotent; a failed one tries again later, a little slower each time.
    if (attempt + 1 < DELETE_ATTEMPTS)
      await ctx.scheduler.runAfter(60_000 * 4 ** attempt, internal.blobStore.deleteBlob, { key, attempt: attempt + 1 });
    return null;
  },
});
