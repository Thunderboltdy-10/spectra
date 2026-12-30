import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { isSurvivingPinnedEmbed } from "./artifactEmbedOwnership";
import { deleteStorageIfNoOtherBinding } from "./durableStorageBindings";
import { recordMeterEvent } from "./metering";
import { normalizeSha256 } from "../shared/intake-integrity";

/** Whether an artifact somewhere still shows exactly this version of the project. */
export async function buildIsPinned(ctx: MutationCtx, build: Doc<"spectraRuntimeBuilds">) {
  const pinned = await ctx.db
    .query("artifactEmbeds")
    .withIndex("by_pinned_version", (q) => q.eq("pinnedVersionId", build.artifactVersionId))
    .filter((q) => q.eq(q.field("removedAt"), undefined))
    .first();
  return Boolean(pinned && isSurvivingPinnedEmbed(pinned));
}

/**
 * Lets a build's stored file go, and with it the address anybody may have
 * kept: that one works for as long as the file is there. Null when the file
 * isn't surely this build's own, so it stays.
 */
export async function releaseBuildFile(ctx: MutationCtx, build: Doc<"spectraRuntimeBuilds">, owner: { schoolId?: Id<"schools">; accountId: Id<"accounts"> }) {
  if (!build.storageId) return 0;
  const file = await ctx.db.system.get("_storage", build.storageId);
  const own = file !== null && build.payloadBytes !== undefined && build.payloadHash !== undefined && file.size === build.payloadBytes && normalizeSha256(file.sha256) === normalizeSha256(build.payloadHash);
  if (!own) return null;
  if (!(await deleteStorageIfNoOtherBinding(ctx, build.storageId, { table: "spectraRuntimeBuilds", id: String(build._id) }))) return 0;
  if (owner.schoolId)
    await recordMeterEvent(ctx, {
      schoolId: owner.schoolId, accountId: owner.accountId, category: "storage_bytes", quantity: -file.size, sourceType: "runtime_build_release", sourceId: String(build._id),
      idempotencyKey: `runtime-release:${String(build._id)}`, dimensions: { runtime: build.runtime }, occurredAt: Date.now(),
    });
  return file.size;
}
