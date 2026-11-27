import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { deleteStorageIfNoOtherBinding } from "./durableStorageBindings";
import { internalMutation } from "./orgNodeMutation";

/*
 * Files people attach to a message are kept while the conversation is in use,
 * not for ever. An upload that never finished is removed after an hour. After
 * fourteen days a file's bytes and words go; its row stays, so the message
 * still names the file it came with.
 */

export const STUCK_UPLOAD_MS = 60 * 60 * 1000;
export const ATTACHMENT_KEPT_MS = 14 * 24 * 60 * 60 * 1000;
const PAGE = 100;

/** Called once the row no longer holds the bytes; another file of the same bytes keeps them. */
const dropBytes = (ctx: MutationCtx, storageId: Id<"_storage">, rowId: Id<"spectraRunAttachments">) =>
  deleteStorageIfNoOtherBinding(ctx, storageId, { table: "spectraRunAttachments", id: String(rowId) });

export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const stuck = await ctx.db
      .query("spectraRunAttachments")
      .withIndex("by_status_created", (q) => q.eq("status", "uploading").lt("createdAt", now - STUCK_UPLOAD_MS))
      .take(PAGE);
    for (const row of stuck) {
      await ctx.db.delete(row._id);
      if (row.storageId) await dropBytes(ctx, row.storageId, row._id);
    }
    let expired = 0;
    // Rows from before status was kept have none, and count as active.
    for (const status of ["active", undefined, "quarantined"] as const) {
      const rows = await ctx.db
        .query("spectraRunAttachments")
        .withIndex("by_status_created", (q) => q.eq("status", status).lt("createdAt", now - ATTACHMENT_KEPT_MS))
        .take(PAGE - expired);
      for (const row of rows) {
        await ctx.db.patch(row._id, {
          status: "expired",
          storageId: undefined,
          extractedText: undefined,
          sourceMap: undefined,
          uploadReceipt: undefined,
          expiredAt: now,
          updatedAt: now,
        });
        if (row.storageId) await dropBytes(ctx, row.storageId, row._id);
      }
      expired += rows.length;
      if (expired >= PAGE) break;
    }
    // More left than one pass takes: the next page goes at once.
    if (stuck.length >= PAGE || expired >= PAGE) await ctx.scheduler.runAfter(0, internal.runAttachmentSweep.sweep, {});
    return { removed: stuck.length, expired };
  },
});
