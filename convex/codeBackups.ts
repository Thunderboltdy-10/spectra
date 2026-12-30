import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { blobReceiptUnder, bytesReadUrl } from "./blobStore";
import { requireFreshUpload } from "./durableStorageBindings";
import { backupUploadAddress, forgetBackup } from "./deviceWorks";
import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { requireArtifactCapability } from "./spectraShared";

/*
 * Backups of code projects (docs/workspace/12-code.md, "With a backup"). The
 * desktop app makes the packs and is the only one that reads them again; here
 * they are bytes in the order they came. Only the owner may add, read or drop
 * them: sharing the item in the Library shares none of its files.
 */

const PAGE = 100;

async function ownProject(ctx: Parameters<typeof requireArtifactCapability>[0], artifactId: Id<"spectraArtifacts">) {
  const { actor, artifact } = await requireArtifactCapability(ctx, artifactId, "delete");
  if (artifact.ownerAccountId !== actor.accountId || artifact.blueprintKey !== "code") throw new Error("CODE_BACKUP_NOT_YOURS");
  return actor.accountId;
}

export const uploadUrl = mutation({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => backupUploadAddress(ctx, await ownProject(ctx, args.artifactId), true),
});

export const record = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    storageId: v.optional(v.id("_storage")),
    receipt: v.optional(v.string()),
    bytes: v.number(),
    files: v.number(),
    begins: v.boolean(),
    ends: v.boolean(),
    computerName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const accountId = await ownProject(ctx, args.artifactId);
    const receipt = args.receipt ? await blobReceiptUnder(args.receipt, "d", accountId) : null;
    if (receipt && (await ctx.db.query("codeBackups").withIndex("by_blob_key", (q) => q.eq("blobKey", receipt.key)).first()))
      throw new Error("BACKUP_RECEIPT_USED");
    if (!receipt && !args.storageId) throw new Error("BACKUP_BYTES_MISSING");
    if (!receipt && args.storageId) await requireFreshUpload(ctx, args.storageId);
    await ctx.db.insert("codeBackups", {
      accountId,
      artifactId: args.artifactId,
      ...(receipt ? { blobKey: receipt.key } : { storageId: args.storageId }),
      bytes: receipt?.bytes ?? args.bytes,
      files: args.files,
      begins: args.begins,
      ends: args.ends,
      ...(args.computerName?.trim() ? { computerName: args.computerName.trim().slice(0, 80) } : {}),
      createdAt: Date.now(),
    });
    if (args.ends) await ctx.scheduler.runAfter(0, internal.codeBackups.prune, { artifactId: args.artifactId });
  },
});

/** The packs that make the newest whole backup, oldest first. */
function newest(rows: Doc<"codeBackups">[]) {
  const end = rows.findLastIndex((row) => row.ends);
  const begin = rows.slice(0, end + 1).findLastIndex((row) => row.begins);
  return begin < 0 ? [] : rows.slice(begin, end + 1);
}

const packsOf = (ctx: Pick<QueryCtx, "db">, artifactId: Id<"spectraArtifacts">) =>
  ctx.db.query("codeBackups").withIndex("by_artifact", (q) => q.eq("artifactId", artifactId));

export const latest = query({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    await ownProject(ctx, args.artifactId);
    const packs = newest(await packsOf(ctx, args.artifactId).collect());
    const last = packs.at(-1);
    if (!last) return null;
    return {
      at: last.createdAt,
      files: last.files,
      computerName: last.computerName ?? null,
      packs: await Promise.all(packs.map((row) => bytesReadUrl(ctx, row))),
    };
  },
});

/** Packs from before the newest whole backup go, a backup that stopped half way included. */
export const prune = internalMutation({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const rows = await packsOf(ctx, args.artifactId).collect();
    const first = newest(rows)[0];
    if (!first) return;
    for (const row of rows.slice(0, rows.indexOf(first))) {
      await forgetBackup(ctx, "codeBackups", row);
      await ctx.db.delete(row._id);
    }
  },
});

/** Turned off, or the item is deleted for good. */
export const drop = internalMutation({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const rows = await packsOf(ctx, args.artifactId).take(PAGE);
    for (const row of rows) {
      await forgetBackup(ctx, "codeBackups", row);
      await ctx.db.delete(row._id);
    }
    if (rows.length === PAGE) await ctx.scheduler.runAfter(0, internal.codeBackups.drop, args);
  },
});

export const forget = mutation({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    await ownProject(ctx, args.artifactId);
    await ctx.scheduler.runAfter(0, internal.codeBackups.drop, args);
  },
});
