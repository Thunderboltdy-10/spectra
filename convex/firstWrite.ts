import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { insertWriteRequest } from "./bridgeWriteBase";
import { storedFidelityMap } from "../shared/fidelity-map-storage";
import { BRIDGE_WRITE_EXPIRES_MS, deriveSyncIdempotencyKey, localMaterializationTarget } from "../shared/replica-truth";

/** A file that has never been written: the Bridge creates one only for a `new:` base. */
export const neverWritten = (replica: Pick<Doc<"workReplicas">, "revision">) => replica.revision.startsWith("new:");

type Target = { replica: Doc<"workReplicas">; mount: Doc<"bridgeMounts">; relativePath: string; localResourceId: string };

/** Asks the computer to write a work's file from the copy Spectra holds. */
export async function queueFileWrite(
  ctx: MutationCtx,
  work: Doc<"spectraArtifacts">,
  { replica, mount, relativePath, localResourceId }: Target,
  file: { payloadRef: string; contentHash: string; fidelityMap: unknown },
  now: number,
) {
  // The replica's own: a write is taken only while the two still match (bridgeSync.refreshWriteClaim).
  const baseRevision = replica.revision;
  const idempotencyKey = await deriveSyncIdempotencyKey({
    workId: String(work._id),
    target: localMaterializationTarget(String(mount._id), relativePath),
    baseRevision,
    targetRevision: file.contentHash,
    direction: "cloud-to-local",
  });
  const requestId = await insertWriteRequest(ctx.db, {
    accountId: replica.accountId, workId: work._id, replicaId: replica._id, deviceId: mount.deviceId, mountId: mount._id,
    localResourceId, relativePath, payloadRef: file.payloadRef,
    baseRevision, targetRevision: file.contentHash, contentHash: file.contentHash, idempotencyKey,
    regionIds: [], partNames: [], projectionBaseContent: work.content,
    projectionBaseContentHash: work.contentHash, projectionBaseTextIndex: work.textIndex,
    projectionBaseFidelityMap: storedFidelityMap(file.fidelityMap), state: "pending", retryAt: now, attemptCount: 0,
    expiresAt: now + BRIDGE_WRITE_EXPIRES_MS, createdAt: now, updatedAt: now,
  });
  await ctx.db.insert("syncOperations", { accountId: replica.accountId, workId: work._id, replicaId: replica._id, idempotencyKey, direction: "cloud-to-local", revisionBefore: baseRevision, revisionAfter: file.contentHash, state: "pending", actorKind: "restore", createdAt: now, updatedAt: now });
  return requestId;
}

/**
 * A new page whose first save to the computer failed has no file there to
 * compare with, so nothing looked owed and it never got one. Asked for again
 * from the copy Spectra holds. False when it is not such a file, or can't be.
 */
export async function retryFirstWrite(ctx: MutationCtx, replica: Doc<"workReplicas">) {
  if (replica.state !== "error" || !neverWritten(replica) || !replica.mountId || !replica.relativePath || !replica.localResourceId) return false;
  const [work, mount, cloud] = await Promise.all([
    ctx.db.get(replica.workId),
    ctx.db.get(replica.mountId),
    ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud")).first(),
  ]);
  if (work?.status !== "active" || mount?.state !== "active" || cloud?.state !== "current" || !cloud.payloadRef || !cloud.contentHash) return false;
  const payloadId = ctx.db.normalizeId("payloadObjects", cloud.payloadRef);
  const payload = payloadId ? await ctx.db.get(payloadId) : null;
  if (payload?.state !== "active" || payload.accountId !== replica.accountId || payload.hash !== cloud.contentHash) return false;
  const now = Date.now();
  await queueFileWrite(ctx, work, { replica, mount, relativePath: replica.relativePath, localResourceId: replica.localResourceId },
    { payloadRef: cloud.payloadRef, contentHash: cloud.contentHash, fidelityMap: replica.fidelityMap }, now);
  await ctx.db.patch(replica._id, { state: "pending", errorCode: undefined, errorMessage: undefined, errorAt: undefined, updatedAt: now });
  return true;
}
