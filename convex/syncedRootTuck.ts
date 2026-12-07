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
 */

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
  // Something landed in a place: a tucked folder is back.
  const arrived =
    newDoc?.parentId && newDoc.deletedAt === undefined && (!oldDoc || oldDoc.parentId !== newDoc.parentId || oldDoc.deletedAt !== undefined);
  if (arrived && newDoc?.parentId) {
    const parent = await db.get(newDoc.parentId);
    if (parent?.tuckedAt !== undefined) await db.patch(parent._id, { tuckedAt: undefined, indexedAt: now });
  }
  // Something moved out of a place, to another live place.
  const left = oldDoc?.parentId && oldDoc.deletedAt === undefined && newDoc && newDoc.deletedAt === undefined && newDoc.parentId !== oldDoc.parentId;
  if (!left || !oldDoc?.parentId) return;
  const parent = await db.get(oldDoc.parentId);
  if (!parent || parent.deletedAt !== undefined || parent.tuckedAt !== undefined || parent.kind !== "folder") return;
  if (await hasLiveChild(db, parent)) return;
  if (!(await syncedRoot(db, parent._id))) return;
  await db.patch(parent._id, { tuckedAt: now, indexedAt: now });
}
