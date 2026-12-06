import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { forgetBlob } from "./blobStore";
import { deleteStorageIfNoOtherBinding } from "./durableStorageBindings";

/*
 * Where a chat attachment's bytes are: an R2 key (`r/<runAttachmentId>/…`)
 * or, for older uploads, a Convex file. A follow-up run copies the row and
 * shares the same bytes, so they go only once no other row holds them.
 */

type Held = Pick<Doc<"spectraRunAttachments">, "_id" | "storageId" | "blobKey">;

/** Lets a row's bytes go unless another attachment row still holds them; how many went. */
export async function dropAttachmentBytes(ctx: MutationCtx, row: Held) {
  let dropped = 0;
  if (row.storageId && (await deleteStorageIfNoOtherBinding(ctx, row.storageId, { table: "spectraRunAttachments", id: String(row._id) })))
    dropped += 1;
  const blobKey = row.blobKey;
  if (blobKey) {
    const holders = await ctx.db.query("spectraRunAttachments").withIndex("by_blob_key", (q) => q.eq("blobKey", blobKey)).take(2);
    if (!holders.some((holder) => holder._id !== row._id)) {
      await forgetBlob(ctx, blobKey);
      dropped += 1;
    }
  }
  return dropped;
}
