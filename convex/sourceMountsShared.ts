import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/* The synced-folder steps other modules call (kept apart so they don't import the org-tree triggers). */

type Writer = Pick<MutationCtx, "db">;

/** Read at most this many links or folders of one synced folder at once. */
export const MOUNT_READ = { links: 2_000, folders: 500, mounts: 100 } as const;

/** A link made inside a synced folder counts towards it. */
export async function countLink(ctx: Writer, mountId: Id<"sourceMounts">, change: 1 | -1) {
  const mount = await ctx.db.get(mountId);
  if (mount) await ctx.db.patch(mount._id, { fileCount: Math.max(0, mount.fileCount + change), updatedAt: Date.now() });
}

/** A page appeared under one Spectra syncs as part of a synced folder: mark the folder for its next scan. */
export async function noteNewAtSource(ctx: Writer, parent: Doc<"cloudBindings">) {
  if (!parent.sourceMountId) return false;
  const mount = await ctx.db.get(parent.sourceMountId);
  if (!mount || mount.state !== "active" || !mount.followsNew) return false;
  const at = Date.now();
  await ctx.db.patch(mount._id, { newSeenAt: at, updatedAt: at });
  return true;
}

/** A connection that goes takes its synced folders' rows; the Library folders and their pages stay. */
export async function removeMountsForConnection(ctx: Writer, connectionId: Id<"cloudConnections">) {
  const mounts = await ctx.db.query("sourceMounts").withIndex("by_connection_root", (q) => q.eq("connectionId", connectionId)).take(50);
  for (const mount of mounts) {
    const folders = await ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id)).take(MOUNT_READ.folders);
    for (const folder of folders) await ctx.db.delete(folder._id);
    await ctx.db.delete(mount._id);
  }
  return mounts.length;
}
