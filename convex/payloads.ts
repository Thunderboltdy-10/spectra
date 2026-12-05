import { v } from "convex/values";
import { internalMutation, mutation, query } from "./functions";
import { getAuthenticatedActor } from "./identityShared";
import { requireArtifactCapabilityByAuthority } from "./authorityShared";
import type { Doc, Id } from "./_generated/dataModel";
import { assertPayloadWriteAllowed } from "./syncPolicy";
import { canReadPinnedContent, nativeReferencesForPinnedVersion } from "./retainedContentAccess";
import { storageHasOtherBinding } from "./durableStorageBindings";
import { normalizeSha256 } from "../shared/intake-integrity";
import { forgetPayloadBytes, payloadReadUrl, payloadReceipt, payloadUploadAddress, storedPayloadFacts } from "./blobStore";

function assertHash(hash: string) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("PAYLOAD_HASH_INVALID");
}

async function payloadForWork(
  ctx: Parameters<typeof assertPayloadWriteAllowed>[0],
  actor: NonNullable<Awaited<ReturnType<typeof getAuthenticatedActor>>>,
  workId: Id<"spectraArtifacts">,
  hash: string,
) {
  try { await requireArtifactCapabilityByAuthority(ctx, actor, workId, "read"); }
  catch (error) {
    let authorizedPin = false;
    let retainedPayload: Doc<"payloadObjects"> | null = null;
    await canReadPinnedContent(ctx, actor, workId, async (snapshot, version) => {
      authorizedPin = true;
      const refs = await nativeReferencesForPinnedVersion(ctx, workId, version._id, snapshot);
      for (const reference of refs) {
        const id = ctx.db.normalizeId("payloadObjects", reference);
        const payload = id ? await ctx.db.get(id) : null;
        if (payload?.state === "active" && payload.hash === hash) {
          retainedPayload = payload;
          return true;
        }
      }
      return false;
    });
    // A retained read ends at exact version-owned native references. Neither
    // a current replica nor a source-wide import is a historical capability.
    if (!authorizedPin) throw error;
    return retainedPayload;
  }
  const work = await ctx.db.get(workId);
  if (!work) return null;
  const replicas = await ctx.db
    .query("workReplicas")
    .withIndex("by_work", (q) => q.eq("workId", workId))
    .take(20);
  const references = [
    work.pendingPayloadRef,
    ...replicas.flatMap((replica) => [
      replica.payloadRef,
      replica.projectionBasePayloadRef,
      replica.pendingPayloadRef,
    ]),
  ].filter((ref): ref is string => Boolean(ref));
  for (const reference of [...new Set(references)]) {
    const payloadId = ctx.db.normalizeId("payloadObjects", reference);
    const payload = payloadId ? await ctx.db.get(payloadId) : null;
    if (payload?.state === "active" && payload.hash === hash) return payload;
  }
  const originals = await ctx.db.query("artifactImportJobs").withIndex("by_artifact", q => q.eq("artifactId", workId)).collect();
  const original = originals.find(job => job.originalSha256 === hash && job.originalStorageId && job.status === "imported");
  if (original?.originalStorageId) return { state: "active", storageId: original.originalStorageId, hash, bytes: original.originalBytes ?? 0, mediaType: original.originalMimeType ?? "application/octet-stream" };
  return null;
}

async function assertWorkPayloadWriteAllowed(
  ctx: Parameters<typeof assertPayloadWriteAllowed>[0],
  accountId: Parameters<typeof assertPayloadWriteAllowed>[1],
  workId: Parameters<typeof assertPayloadWriteAllowed>[2],
) {
  const locals = await ctx.db.query("workReplicas")
    .withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "local"))
    .take(50);
  const mountIds = [...new Set(locals
    .filter((replica) => replica.accountId === accountId)
    .flatMap((replica) => replica.mountId ? [replica.mountId] : []))];
  if (!mountIds.length) return assertPayloadWriteAllowed(ctx, accountId, workId);
  for (const mountId of mountIds)
    await assertPayloadWriteAllowed(ctx, accountId, workId, mountId);
}

/**
 * Bytes sent to the address `issueUpload` gave come back as either a Convex
 * storage id or, from the blob Worker, a receipt. A receipt names the R2 key,
 * size and hash the Worker itself measured; nothing the caller says is taken
 * on trust.
 */
type PutArgs = { workId: Id<"spectraArtifacts">; hash: string; storageId?: Id<"_storage">; receipt?: string; bytes: number; mediaType: string };

/** Takes bytes sent to an `issueUpload` address as one account's payload. The caller has checked who may write. */
async function putPayload(ctx: Parameters<typeof forgetPayloadBytes>[0], accountId: Id<"accounts">, args: PutArgs) {
  assertHash(args.hash);
  if (!Number.isSafeInteger(args.bytes) || args.bytes < 0) throw new Error("PAYLOAD_BYTES_INVALID");
  if (args.receipt) return putFromReceipt(ctx, accountId, args.receipt, args);
  if (!args.storageId) throw new Error("PAYLOAD_STORAGE_REQUIRED");
  const storageId = args.storageId;
  const metadata = await ctx.db.system.get(storageId);
  if (!metadata || metadata.size !== args.bytes) throw new Error("PAYLOAD_SIZE_MISMATCH");
  if (normalizeSha256(metadata.sha256) !== args.hash) throw new Error("PAYLOAD_HASH_MISMATCH");
  const existing = await ctx.db.query("payloadObjects").withIndex("by_account_hash", (q) => q.eq("accountId", accountId).eq("hash", args.hash)).unique();
  if (await storageHasOtherBinding(ctx, storageId,
    { table: "payloadObjects", id: existing ? String(existing._id) : "" }))
    throw new Error("PAYLOAD_STORAGE_OWNERSHIP");
  if (existing) {
    if (existing.state === "quarantined") {
      // A caller-supplied redundant storage ID is not proof of upload ownership.
      throw new Error("PAYLOAD_HASH_QUARANTINED");
    }
    if (existing.state === "active") {
      // Legacy rows may predate storage digest verification. Never return a
      // corrupt hash slot as a successful retry of newly verified bytes.
      const stored = existing.storageId === storageId
        ? { size: metadata.size, sha256: normalizeSha256(metadata.sha256) }
        : await storedPayloadFacts(ctx, existing);
      if (!stored || stored.size !== existing.bytes || existing.bytes !== args.bytes)
        throw new Error("PAYLOAD_SIZE_MISMATCH");
      if (stored.sha256 !== args.hash) throw new Error("PAYLOAD_HASH_MISMATCH");
      // A caller-supplied redundant storage ID is not proof of upload ownership.
      return { payloadRef: String(existing._id), deduplicated: true };
    }
    await ctx.db.patch(existing._id, {
      storageId,
      blobKey: undefined,
      bytes: args.bytes,
      mediaType: args.mediaType.slice(0, 120),
      refCount: 0,
      state: "active",
      releasedAt: undefined,
      verifiedAt: Date.now(),
    });
    return { payloadRef: String(existing._id), deduplicated: false };
  }
  const id = await ctx.db.insert("payloadObjects", { accountId, hash: args.hash, storageId, bytes: args.bytes, mediaType: args.mediaType.slice(0, 120), refCount: 0, state: "active", createdAt: Date.now(), verifiedAt: Date.now() });
  return { payloadRef: String(id), deduplicated: false };
}

const putArgs = { workId: v.id("spectraArtifacts"), hash: v.string(), storageId: v.optional(v.id("_storage")), receipt: v.optional(v.string()), bytes: v.number(), mediaType: v.string() };

export const put = mutation({
  args: putArgs,
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    await requireArtifactCapabilityByAuthority(ctx, actor, args.workId, "modify");
    await assertWorkPayloadWriteAllowed(ctx, actor.accountId, args.workId);
    return putPayload(ctx, actor.accountId, args);
  },
});

/*
 * A connector sync runs with no student session (convex/cloudGateway.ts): it
 * keeps the file it agreed on as the linked work's payload, for the account
 * that made the link.
 */
async function linkedWork(ctx: Parameters<typeof forgetPayloadBytes>[0], bindingId: Id<"cloudBindings">, workId?: Id<"spectraArtifacts">) {
  const binding = await ctx.db.get(bindingId);
  if (!binding || (workId && binding.workId !== workId)) throw new Error("CONNECTOR_BINDING_NOT_FOUND");
  await assertWorkPayloadWriteAllowed(ctx, binding.accountId, binding.workId);
  return binding;
}

export const issueUploadForLink = internalMutation({
  args: { bindingId: v.id("cloudBindings") },
  handler: async (ctx, { bindingId }) => {
    const binding = await linkedWork(ctx, bindingId);
    return payloadUploadAddress(ctx, binding.accountId);
  },
});

export const putForLink = internalMutation({
  args: { bindingId: v.id("cloudBindings"), ...putArgs },
  handler: async (ctx, { bindingId, ...args }) => {
    const binding = await linkedWork(ctx, bindingId, args.workId);
    return putPayload(ctx, binding.accountId, args);
  },
});

async function putFromReceipt(
  ctx: Parameters<typeof forgetPayloadBytes>[0],
  accountId: Id<"accounts">,
  token: string,
  args: { hash: string; bytes: number; mediaType: string },
) {
  const receipt = await payloadReceipt(token, accountId);
  const extra = async () => { await forgetPayloadBytes(ctx, { blobKey: receipt.key }); };
  if (receipt.bytes !== args.bytes) { await extra(); throw new Error("PAYLOAD_SIZE_MISMATCH"); }
  if (receipt.sha256 !== args.hash) { await extra(); throw new Error("PAYLOAD_HASH_MISMATCH"); }
  // A key belongs to one row; a retry with the same receipt is that row's.
  const bound = await ctx.db.query("payloadObjects").withIndex("by_blob_key", (q) => q.eq("blobKey", receipt.key)).first();
  if (bound) {
    if (bound.accountId !== accountId || bound.hash !== args.hash) throw new Error("PAYLOAD_STORAGE_OWNERSHIP");
    return { payloadRef: String(bound._id), deduplicated: true };
  }
  const existing = await ctx.db.query("payloadObjects").withIndex("by_account_hash", (q) => q.eq("accountId", accountId).eq("hash", args.hash)).unique();
  if (existing?.state === "quarantined") { await extra(); throw new Error("PAYLOAD_HASH_QUARANTINED"); }
  if (existing?.state === "active") {
    // The same bytes are already kept: the new copy is not needed.
    await extra();
    return { payloadRef: String(existing._id), deduplicated: true };
  }
  const now = Date.now();
  const fields = { storageId: undefined, blobKey: receipt.key, bytes: args.bytes, mediaType: args.mediaType.slice(0, 120), refCount: 0, state: "active" as const, verifiedAt: now };
  if (existing) {
    await ctx.db.patch(existing._id, { ...fields, releasedAt: undefined });
    return { payloadRef: String(existing._id), deduplicated: false };
  }
  const id = await ctx.db.insert("payloadObjects", { accountId, hash: args.hash, ...fields, createdAt: now });
  return { payloadRef: String(id), deduplicated: false };
}

export const head = query({
  args: { hash: v.string() },
  handler: async (ctx, { hash }) => {
    const actor = await getAuthenticatedActor(ctx); if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED"); assertHash(hash);
    const found = await ctx.db.query("payloadObjects").withIndex("by_account_hash", (q) => q.eq("accountId", actor.accountId).eq("hash", hash)).unique();
    return found ? { exists: found.state === "active", bytes: found.bytes, refCount: found.refCount, verifiedAt: found.verifiedAt } : { exists: false };
  },
});

export const get = query({
  args: { hash: v.string(), workId: v.optional(v.id("spectraArtifacts")) },
  handler: async (ctx, { hash, workId }) => {
    const actor = await getAuthenticatedActor(ctx); if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED"); assertHash(hash);
    const found = workId
      ? await payloadForWork(ctx, actor, workId, hash)
      : await ctx.db.query("payloadObjects").withIndex("by_account_hash", (q) => q.eq("accountId", actor.accountId).eq("hash", hash)).unique();
    if (!found || found.state !== "active") return null;
    return { url: await payloadReadUrl(ctx, found), bytes: found.bytes, mediaType: found.mediaType, hash: found.hash };
  },
});

export const issueUpload = mutation({
  args: { workId: v.id("spectraArtifacts") },
  handler: async (ctx, { workId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    await requireArtifactCapabilityByAuthority(ctx, actor, workId, "modify");
    await assertWorkPayloadWriteAllowed(ctx, actor.accountId, workId);
    return payloadUploadAddress(ctx, actor.accountId);
  },
});
