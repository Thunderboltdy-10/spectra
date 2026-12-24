import { assertExclusiveDurableStorage } from "./durableStorageBindings";
import { dropDuplicateBytes, durableBytes, validateContentAdoption, validateDurablePayload } from "./collaborationDurablePayload";
import { blobUploadAddress, bytesReadUrl } from "./blobStore";
import { v, type ObjectType } from "convex/values";
import { internalMutation, mutation, query } from "./functions";
import { getAuthenticatedActor } from "./identityShared";
import { requireActorArtifactCapability } from "./authorityShared";
import { canReadPinnedContent } from "./retainedContentAccess";
import { isDurableContentRef } from "../shared/durable-content";
import { contentDependencyValidator, resolveContentDependencies } from "./durableContentDependencies";
import { reconcileDurablePayloadOwners } from "./durablePayloadOwnership";
import { MAX_DURABLE_PAYLOAD_BYTES } from "../shared/durable-content";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { PAYLOAD_RELEASE_GRACE_MS } from "../shared/replica-truth";

async function authority(ctx: QueryCtx | MutationCtx, artifactId: Id<"spectraArtifacts">, modify: boolean) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
  await requireActorArtifactCapability(ctx, actor, artifactId, modify ? "modify" : "read");
  const policy = await ctx.db.query("resourcePolicies").withIndex("by_resource", q =>
    q.eq("resourceType", "artifact").eq("resourceId", artifactId)).unique();
  return { actor, policyVersion: policy?.version ?? 0 };
}

export const issueUpload = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    /** The server reads the blob Worker's receipt, so bytes may go to R2. */
    blobs: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { actor, policyVersion } = await authority(ctx, args.artifactId, true);
    const url = (args.blobs ? await blobUploadAddress("c", args.artifactId) : null) ?? await ctx.storage.generateUploadUrl();
    return { url, policyVersion, accountId: actor.accountId, clerkId: actor.clerkId };
  },
});

export const checkpointHead = query({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const { actor, policyVersion } = await authority(ctx, args.artifactId, true);
    const room = await ctx.db.query("collaborationRooms").withIndex("by_artifact_partition", q => q.eq("artifactId", args.artifactId).eq("partitionKey", "root")).unique();
    if (!room || room.status === "closed" || (room.lastProjectionSequence ?? 0) >= room.nextSequence - 1) return null;
    return { artifactId: args.artifactId, accountId: actor.accountId, policyVersion, partitionKey: "root", roomId: room._id, schemaVersion: room.schemaVersion };
  },
});

/** Where a work's live document stands, or null before anyone has written in it. */
export const liveRoom = query({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const { actor, policyVersion } = await authority(ctx, args.artifactId, true);
    const room = await ctx.db.query("collaborationRooms").withIndex("by_artifact_partition", q => q.eq("artifactId", args.artifactId).eq("partitionKey", "root")).unique();
    if (!room || room.status === "closed" || room.nextSequence <= 1) return null;
    return { artifactId: args.artifactId, accountId: actor.accountId, policyVersion, partitionKey: "root", roomId: room._id,
      schemaVersion: room.schemaVersion, nextSequence: room.nextSequence };
  },
});

const adoptArgs = {
  artifactId: v.id("spectraArtifacts"),
  storageId: v.optional(v.id("_storage")),
  /** Bytes kept in R2: the blob Worker's receipt for them. */
  receipt: v.optional(v.string()),
  digest: v.string(), byteLength: v.number(), policyVersion: v.number(), dependencies: v.optional(contentDependencyValidator),
};

/** Takes uploaded content into an artifact, for someone already known to be allowed to change it. */
export async function adoptContent(ctx: MutationCtx, actor: { accountId: Id<"accounts"> }, args: ObjectType<typeof adoptArgs>) {
    const { policyVersion } = args;
    if (args.storageId) await assertExclusiveDurableStorage(ctx, args.storageId, args.artifactId, actor.accountId);
    const existing = await ctx.db.query("collaborationDurablePayloads").withIndex("by_artifact_digest", q =>
      q.eq("artifactId", args.artifactId).eq("digest", args.digest)).filter(q => q.and(
        q.eq(q.field("status"), "active"), q.eq(q.field("kind"), "projection"),
        q.eq(q.field("accountId"), actor.accountId), q.eq(q.field("policyVersion"), policyVersion))).first();
    if (existing) {
      await validateDurablePayload(ctx, {artifactId: args.artifactId, payloadRef: String(existing._id), digest: args.digest, byteLength: args.byteLength, kind: "projection"});
      await dropDuplicateBytes(ctx, existing, args, args.artifactId);
      return { payloadRef: String(existing._id), dependencies: existing.dependencies };
    }
    if (!/^[a-f0-9]{64}$/.test(args.digest) || args.byteLength <= 0 || args.byteLength > MAX_DURABLE_PAYLOAD_BYTES)
      throw new Error("COLLABORATION_DURABLE_PAYLOAD_INTEGRITY");
    const kept = await durableBytes(ctx, { ...args, accountId: actor.accountId }, "COLLABORATION_DURABLE_PAYLOAD_INTEGRITY");
    const dependencies = await resolveContentDependencies(ctx, args.artifactId, args.dependencies);
    const { storageId: _storageId, receipt: _receipt, ...rest } = args;
    const id = await ctx.db.insert("collaborationDurablePayloads", {
      ...rest, ...kept, accountId: actor.accountId, kind: "projection", manifestVersion: 1,
      dependencies,
      mediaType: "application/vnd.spectra.content+json", status: "active", createdAt: Date.now(),
    });
    await ctx.scheduler.runAfter(PAYLOAD_RELEASE_GRACE_MS, internal.durablePayloadOwnership.release, { payloadRef: String(id) });
    await reconcileDurablePayloadOwners(ctx, "collaborationDurablePayloads", String(id), { dependencies });
    return { payloadRef: String(id), dependencies };
}

export const adopt = internalMutation({
  args: adoptArgs,
  handler: async (ctx, args) => {
    const { actor, policyVersion } = await authority(ctx, args.artifactId, true);
    if (policyVersion !== args.policyVersion) throw new Error("COLLABORATION_GATEWAY_FORBIDDEN");
    return adoptContent(ctx, actor, args);
  },
});

export const read = query({
  args: { artifactId: v.id("spectraArtifacts"), payloadRef: v.id("collaborationDurablePayloads"), digest: v.string() },
  handler: async (ctx, args) => {
    try { await authority(ctx, args.artifactId, false); }
    catch (error) {
      const actor = await getAuthenticatedActor(ctx);
      if (!actor) throw error;
      const contains = (value: unknown): boolean => {
        if (isDurableContentRef(value)) return value.spectraContentRef.payloadRef === args.payloadRef && value.spectraContentRef.digest === args.digest;
        return Boolean(value && typeof value === "object" && Object.values(value).some(contains));
      };
      const retained = await canReadPinnedContent(ctx, actor, args.artifactId, contains);
      if (!retained) throw error;
    }
    const row = await ctx.db.get(args.payloadRef);
    if (!row || row.artifactId !== args.artifactId || row.kind !== "projection" || row.status !== "active" || row.digest !== args.digest)
      throw new Error("COLLABORATION_DURABLE_PAYLOAD_INVALID");
    return { url: await bytesReadUrl(ctx, row), digest: row.digest, byteLength: row.byteLength };
  },
});

export const validateWrite = query({
  args: {artifactId:v.id("spectraArtifacts"), content:v.any()},
  handler: async (ctx,args) => {
    const {actor} = await authority(ctx,args.artifactId,true);
    await validateContentAdoption(ctx,args.artifactId,actor.accountId,args.content);
    return true;
  },
});
