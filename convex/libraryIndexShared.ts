import type { Doc, Id } from "./_generated/dataModel";
import type { DatabaseWriter } from "./_generated/server";

/*
 * The Library index on the device (06, "Loading fast"). Every write to a
 * Library row stamps `indexedAt`, and a row removed for good leaves a marker
 * for 30 days, so a device asks one query for what changed since its cursor.
 * Older cursors reload the index from the start.
 */

const DAY = 24 * 60 * 60_000;
export const LIBRARY_REMOVAL_KEEP_MS = 30 * DAY;

/** Called by the orgNodes trigger. Writes through the inner db, so it never re-triggers. */
export async function stampLibraryChange(
  ctx: { db: DatabaseWriter },
  id: Id<"orgNodes">,
  oldDoc: Doc<"orgNodes"> | null,
  newDoc: Doc<"orgNodes"> | null,
) {
  const now = Date.now();
  if (newDoc) {
    if (newDoc.indexedAt !== now) await ctx.db.patch(id, { indexedAt: now });
    return;
  }
  if (oldDoc) await ctx.db.insert("libraryRemovals", { accountId: oldDoc.accountId, nodeId: id, removedAt: now });
}
