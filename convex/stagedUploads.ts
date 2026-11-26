import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation } from "./functions";
import { storageHasOtherBinding } from "./durableStorageBindings";
import { requireSpectraActor } from "./spectraShared";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * A request too large for the server's own body limit goes to storage first
 * and the server reads it from there. Nothing here is kept: the bytes go as
 * soon as the request is done, and anything left over goes within the hour.
 */

const KEPT_MS = 60 * 60 * 1000;
const OPEN_PER_ACCOUNT = 40;

async function drop(ctx: MutationCtx, row: { _id: Id<"stagedUploads">; storageId?: Id<"_storage"> }) {
  if (row.storageId && await ctx.db.system.get(row.storageId)) await ctx.storage.delete(row.storageId);
  await ctx.db.delete(row._id);
}

export const begin = mutation({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const open = await ctx.db.query("stagedUploads").withIndex("by_account", (q) => q.eq("accountId", actor._id)).take(OPEN_PER_ACCOUNT + 1);
    if (open.length > OPEN_PER_ACCOUNT) throw new Error("UPLOADS_BUSY: Too many files are being sent at once. Wait a moment and try again.");
    const stagedId = await ctx.db.insert("stagedUploads", { accountId: actor._id, createdAt: Date.now() });
    return { stagedId, uploadUrl: await ctx.storage.generateUploadUrl() };
  },
});

/** Where the server reads what was sent. Only bytes that arrived for this upload and belong to nothing else. */
export const claim = mutation({
  args: { stagedId: v.id("stagedUploads"), storageId: v.id("_storage") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const row = await ctx.db.get(args.stagedId);
    const file = await ctx.db.system.get(args.storageId);
    if (!row || row.accountId !== actor._id || row.storageId || !file || file._creationTime < row.createdAt - 60_000)
      throw new Error("UPLOAD_NOT_FOUND: What you sent did not arrive. Try again.");
    const taken = await ctx.db.query("stagedUploads").withIndex("by_storage", (q) => q.eq("storageId", args.storageId)).first();
    if (taken || await storageHasOtherBinding(ctx, args.storageId, { table: "schoolFiles", id: "" }))
      throw new Error("UPLOAD_NOT_FOUND: What you sent did not arrive. Try again.");
    await ctx.db.patch(row._id, { storageId: args.storageId });
    const url = await ctx.storage.getUrl(args.storageId);
    if (!url) throw new Error("UPLOAD_NOT_FOUND: What you sent did not arrive. Try again.");
    return { url, bytes: file.size };
  },
});

export const done = mutation({
  args: { stagedId: v.id("stagedUploads") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const row = await ctx.db.get(args.stagedId);
    if (row && row.accountId === actor._id) await drop(ctx, row);
    return null;
  },
});

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("stagedUploads").withIndex("by_created", (q) => q.lt("createdAt", Date.now() - KEPT_MS)).take(100);
    for (const row of rows) await drop(ctx, row);
    if (rows.length === 100) await ctx.scheduler.runAfter(0, internal.stagedUploads.sweep, {});
    return null;
  },
});
