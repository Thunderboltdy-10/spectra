import type { Doc, Id } from "./_generated/dataModel";
import type { DatabaseWriter } from "./_generated/server";

/*
 * Emptied synced folders (01-map.md, "Where things land"). People bring in a
 * whole folder and then file each sub-folder where it belongs. Once the last
 * thing has moved out of a synced folder's top, the folder is tucked: Library
 * lists leave it out, so no empty shell stays where it first landed. It is
 * still the same synced folder: Connections shows it, its link still opens it,
 * and the moment anything lands at its top again (a new file from the source,
 * something moved or restored into it) it is back. Trashing is not moving: a
 * folder whose contents went to the Trash stays in view.
 *
 * A tucked folder is not counted in its parent's `childCount` (the "3 items"
 * beside a folder, and whether it is empty). Brought back by a new file from
 * its source, it is marked (`returnedAt`) so the Library says "New files"
 * until it is opened, renamed or moved.
 */

/** A marked folder says "New files" for at most this long. */
export const RETURNED_SHOWN_MS = 14 * 24 * 60 * 60_000;

/** The parent's count, kept in step by hand: writes through the inner db run no other trigger. */
async function bumpCount(db: DatabaseWriter, parentId: Id<"orgNodes"> | null | undefined, delta: number) {
  if (!parentId || !delta) return;
  const parent = await db.get(parentId);
  if (!parent || parent.childCount === undefined) return;
  await db.patch(parentId, { childCount: Math.max(0, parent.childCount + delta) });
}

/** Counted in its parent: live and not tucked. Ordinary writes count every live child; this corrects for tucked ones. */
const tuckedLive = (doc: Doc<"orgNodes"> | null) => Boolean(doc && doc.deletedAt === undefined && doc.tuckedAt !== undefined && doc.parentId);

/** Whether a node is the top of something that syncs: a source, an account's folder or a computer's. */
async function syncedRoot(db: DatabaseWriter, nodeId: Id<"orgNodes">) {
  const [source, online, computer] = await Promise.all([
    db.query("sources").withIndex("by_root_node", (q) => q.eq("rootNodeId", nodeId)).first(),
    db.query("sourceMounts").withIndex("by_root_node", (q) => q.eq("rootNodeId", nodeId)).first(),
    db.query("bridgeMounts").withIndex("by_root_org_node", (q) => q.eq("rootOrgNodeId", nodeId)).first(),
  ]);
  return Boolean(source || (online && online.state !== "stopped") || (computer && computer.state === "active" && !computer.selectedFile));
}

async function hasLiveChild(db: DatabaseWriter, parent: Doc<"orgNodes">) {
  const child = await db
    .query("orgNodes")
    .withIndex("by_account_parent_live_order", (q) => q.eq("accountId", parent.accountId).eq("parentId", parent._id).eq("deletedAt", undefined))
    .first();
  return child !== null;
}

/** Called by the orgNodes trigger, through the inner db; stamps the folder so devices' indexes see it. */
export async function tuckEmptiedSyncedRoot(db: DatabaseWriter, oldDoc: Doc<"orgNodes"> | null, newDoc: Doc<"orgNodes"> | null) {
  const now = Date.now();
  // A tucked folder moved, trashed or restored by an ordinary write was counted as any live child: undo that.
  if (tuckedLive(oldDoc) || tuckedLive(newDoc)) {
    const same = oldDoc?.parentId === newDoc?.parentId && tuckedLive(oldDoc) === tuckedLive(newDoc);
    if (!same) {
      if (tuckedLive(oldDoc)) await bumpCount(db, oldDoc!.parentId, 1);
      if (tuckedLive(newDoc)) await bumpCount(db, newDoc!.parentId, -1);
    }
  }
  // Opened, renamed or moved: a folder marked "New files" has been seen.
  if (oldDoc?.returnedAt !== undefined && newDoc?.returnedAt !== undefined && (oldDoc.parentId !== newDoc.parentId || oldDoc.name !== newDoc.name)) {
    await db.patch(newDoc._id, { returnedAt: undefined, indexedAt: now });
  }
  // Something landed in a place: a tucked folder is back, marked when a new file from its source brought it.
  const arrived =
    newDoc?.parentId && newDoc.deletedAt === undefined && (!oldDoc || oldDoc.parentId !== newDoc.parentId || oldDoc.deletedAt !== undefined);
  if (arrived && newDoc?.parentId) {
    const parent = await db.get(newDoc.parentId);
    if (parent?.tuckedAt !== undefined) {
      await db.patch(parent._id, { tuckedAt: undefined, indexedAt: now, ...(!oldDoc ? { returnedAt: now } : {}) });
      if (parent.deletedAt === undefined) await bumpCount(db, parent.parentId, 1);
    }
  }
  // Something moved out of a place, to another live place.
  const left = oldDoc?.parentId && oldDoc.deletedAt === undefined && newDoc && newDoc.deletedAt === undefined && newDoc.parentId !== oldDoc.parentId;
  if (!left || !oldDoc?.parentId) return;
  const parent = await db.get(oldDoc.parentId);
  if (!parent || parent.deletedAt !== undefined || parent.tuckedAt !== undefined || parent.kind !== "folder") return;
  if (await hasLiveChild(db, parent)) return;
  if (!(await syncedRoot(db, parent._id))) return;
  await db.patch(parent._id, { tuckedAt: now, returnedAt: undefined, indexedAt: now });
  await bumpCount(db, parent.parentId, -1);
}
