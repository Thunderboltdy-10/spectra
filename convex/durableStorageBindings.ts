import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

type Context = MutationCtx | QueryCtx;

async function intakeBinding(ctx: Context, storageId: Id<"_storage">) {
  const rows = await Promise.all([
    ctx.db.query("artifactAssets").withIndex("by_storage", q => q.eq("storageId", storageId)).first(),
    ctx.db.query("artifactAssets").withIndex("by_candidate_storage", q => q.eq("candidateStorageId", storageId)).first(),
    ctx.db.query("artifactImportJobs").withIndex("by_storage", q => q.eq("originalStorageId", storageId)).first(),
    ctx.db.query("artifactImportJobs").withIndex("by_candidate_storage", q => q.eq("candidateStorageId", storageId)).first(),
  ]);
  return rows.some(Boolean);
}

/** The families that take a file straight from a person's upload and keep it under a row of their own. */
async function uploadBindings(ctx: Context, storageId: Id<"_storage">) {
  const [device, code, staged, feedback, cloudBase, convexCopy, job] = await Promise.all([
    ctx.db.query("deviceBackups").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("codeBackups").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("stagedUploads").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("feedbackReports").withIndex("by_screenshot", q => q.eq("screenshotStorageId", storageId)).take(2),
    ctx.db.query("cloudBindings").withIndex("by_base_blob_storage", q => q.eq("baseBlobKey", undefined).eq("baseStorageId", storageId)).take(2),
    ctx.db.query("payloadObjects").withIndex("by_convex_copy", q => q.eq("convexCopyId", storageId)).take(2),
    ctx.db.query("deviceJobFiles").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
  ]);
  return [["deviceBackups", device], ["codeBackups", code], ["stagedUploads", staged], ["feedbackReports", feedback],
    ["cloudBindings", cloudBase], ["payloadObjects", convexCopy], ["deviceJobFiles", job]] as const;
}

/**
 * A file a caller names by its storage id must be one just uploaded that nothing keeps yet. An id is no
 * proof of whose bytes they are: people who share a work see ids, and binding one would hand its bytes over.
 */
export async function requireFreshUpload(ctx: Context, storageId: Id<"_storage">) {
  const file = await ctx.db.system.get(storageId);
  if (!file || await storageHasOtherBinding(ctx, storageId)) throw new Error("UPLOAD_NOT_FOUND: What you sent did not arrive. Try again.");
  return file;
}

/** New durable bodies must be server-created, separate from native/intake blobs.
 * Permit an exact same-owner retry; never rebind another artifact's bytes. */
export async function assertExclusiveDurableStorage(ctx: Context, storageId: Id<"_storage">,
  artifactId: Id<"spectraArtifacts">, accountId: Id<"accounts">) {
  const foreign = await ctx.db.query("collaborationDurablePayloads")
    .withIndex("by_storage", q => q.eq("storageId", storageId))
    .filter(q => q.or(q.neq(q.field("artifactId"), artifactId), q.neq(q.field("accountId"), accountId))).first();
  const native = await ctx.db.query("payloadObjects").withIndex("by_storage", q => q.eq("storageId", storageId)).first();
  if (foreign || native || await intakeBinding(ctx, storageId) ||
    await ctx.db.query("spectraRuntimeBuilds").withIndex("by_storage", q => q.eq("storageId", storageId)).first() ||
    await ctx.db.query("spectraRunAttachments").withIndex("by_storage", q => q.eq("storageId", storageId)).first() ||
    await ctx.db.query("schoolFiles").withIndex("by_storage", q => q.eq("storageId", storageId)).first()) throw new Error("COLLABORATION_DURABLE_STORAGE_OWNERSHIP");
}

/** Protect older cross-table aliases while each storage family releases its
 * own row. The caller's row is ignored, but every other binding is retained. */
export async function storageHasOtherBinding(ctx: Context, storageId: Id<"_storage">,
  current?: {table: "artifactAssets" | "artifactImportJobs" | "payloadObjects" | "collaborationDurablePayloads" | "spectraRuntimeBuilds" | "spectraRunAttachments" | "schoolFiles" | "deviceBackups" | "codeBackups"; id: string}) {
  // Apply live-state constraints in the index before taking a bounded prefix.
  // Older released aliases must never hide a later binding that owns the bytes.
  const [durable, native, quarantined, asset, candidateAsset, original, candidateOriginal, build, attachment, schoolFile] = await Promise.all([
    ctx.db.query("collaborationDurablePayloads").withIndex("by_storage_status", q => q.eq("storageId", storageId).eq("status", "active")).take(2),
    ctx.db.query("payloadObjects").withIndex("by_storage_state", q => q.eq("storageId", storageId).eq("state", "active")).take(2),
    ctx.db.query("payloadObjects").withIndex("by_storage_state", q => q.eq("storageId", storageId).eq("state", "quarantined")).take(2),
    ctx.db.query("artifactAssets").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("artifactAssets").withIndex("by_candidate_storage", q => q.eq("candidateStorageId", storageId)).take(2),
    ctx.db.query("artifactImportJobs").withIndex("by_storage", q => q.eq("originalStorageId", storageId)).take(2),
    ctx.db.query("artifactImportJobs").withIndex("by_candidate_storage", q => q.eq("candidateStorageId", storageId)).take(2),
    ctx.db.query("spectraRuntimeBuilds").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("spectraRunAttachments").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
    ctx.db.query("schoolFiles").withIndex("by_storage", q => q.eq("storageId", storageId)).take(2),
  ]);
  const groups = [
    ["collaborationDurablePayloads", durable],
    ["payloadObjects", [...native, ...quarantined]],
    ["artifactAssets", [...asset, ...candidateAsset]],
    ["artifactImportJobs", [...original, ...candidateOriginal]],
    ["spectraRuntimeBuilds", build], ["spectraRunAttachments", attachment], ["schoolFiles", schoolFile],
    ...await uploadBindings(ctx, storageId),
  ] as const;
  return groups.some(([table, rows]) => rows.some(row => table !== current?.table || String(row._id) !== current.id));
}

export async function deleteStorageIfNoOtherBinding(ctx: MutationCtx, storageId: Id<"_storage">,
  current: Parameters<typeof storageHasOtherBinding>[2]) {
  if (await storageHasOtherBinding(ctx, storageId, current)) return false;
  if (!await ctx.db.system.get(storageId)) return false;
  await ctx.storage.delete(storageId);
  return true;
}

/** Called after releasing the current row, or before deleting a proven fresh
 * redundant upload. Indexed probes also protect legacy aliases across owners. */
export async function deleteUnboundDurableStorage(ctx: MutationCtx, storageId: Id<"_storage">) {
  const [durable, native, quarantined] = await Promise.all([
    ctx.db.query("collaborationDurablePayloads").withIndex("by_storage_status", q => q.eq("storageId", storageId).eq("status", "active")).first(),
    ctx.db.query("payloadObjects").withIndex("by_storage_state", q => q.eq("storageId", storageId).eq("state", "active")).first(),
    ctx.db.query("payloadObjects").withIndex("by_storage_state", q => q.eq("storageId", storageId).eq("state", "quarantined")).first(),
  ]);
  if (durable || native || quarantined || await intakeBinding(ctx, storageId) ||
    await ctx.db.query("spectraRuntimeBuilds").withIndex("by_storage", q => q.eq("storageId", storageId)).first() ||
    await ctx.db.query("spectraRunAttachments").withIndex("by_storage", q => q.eq("storageId", storageId)).first() ||
    await ctx.db.query("schoolFiles").withIndex("by_storage", q => q.eq("storageId", storageId)).first() ||
    // Uploads, and a Convex copy kept while a move to R2 is checked (blobStore.keepConvexCopies).
    (await uploadBindings(ctx, storageId)).some(([, rows]) => rows.length)) return false;
  if (!await ctx.db.system.get(storageId)) return false;
  await ctx.storage.delete(storageId);
  return true;
}
