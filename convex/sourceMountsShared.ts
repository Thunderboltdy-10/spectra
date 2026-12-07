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

/**
 * A connection that goes: its synced folders stop, and the Library folders
 * and their pages stay. Each one that is a route of a source is remembered
 * for 180 days with the account it went through (sourcesShared.ts), so
 * signing in to that account again picks it up where it was; the rest go.
 */
export async function removeMountsForConnection(ctx: Writer, connectionId: Id<"cloudConnections">) {
  const connection = await ctx.db.get(connectionId);
  const mounts = await ctx.db.query("sourceMounts").withIndex("by_connection_root", (q) => q.eq("connectionId", connectionId)).take(50);
  const at = Date.now();
  for (const mount of mounts) {
    if (mount.sourceId && connection) {
      await ctx.db.patch(mount._id, {
        state: "stopped", retiredAt: mount.retiredAt ?? at, walk: undefined, walkError: undefined, newSeenAt: undefined,
        formerAccount: { provider: connection.provider, externalId: connection.externalId, label: connection.email ?? connection.label },
        updatedAt: at,
      });
      continue;
    }
    await dropMountRows(ctx, mount._id);
    await ctx.db.delete(mount._id);
  }
  return mounts.length;
}

/** A synced folder's own bookkeeping, before its row goes: its folders' and resources' source ids. */
export async function dropMountRows(ctx: Writer, mountId: Id<"sourceMounts">) {
  const folders = await ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mountId)).take(MOUNT_READ.folders);
  for (const folder of folders) await ctx.db.delete(folder._id);
  const resources = await ctx.db.query("sourceResources").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mountId)).take(MOUNT_READ.links);
  for (const resource of resources) await ctx.db.delete(resource._id);
}

/** How long a walk waits after its nth failed round in a row; the sixth in a row stops it (null). */
export const WALK_RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 3 * 60 * 60_000] as const;
export const WALK_MAX_FAILURES = WALK_RETRY_MS.length + 1;
export function walkRetryDelay(failures: number) {
  return failures >= 1 && failures <= WALK_RETRY_MS.length ? WALK_RETRY_MS[failures - 1]! : null;
}
/** A round holds the walk this long; a page that closed mid-round lets go by itself. */
export const WALK_LEASE_MS = 3 * 60_000;

/*
 * New files in a synced OneDrive or Drive folder (Notion says when a page is
 * made; these two don't): while Spectra is open, the folder is looked through
 * again for files it doesn't have yet (a walk that passes over every file it
 * knows). The first look is half an hour after the last; each look that finds
 * nothing doubles the wait, up to a day, and after about a week of nothing
 * new the looking stops until something starts it again (a new file found,
 * Check for new files, or adding it again).
 */
export const FOLLOW_FIRST_MS = 30 * 60_000;
export const FOLLOW_MAX_MS = 24 * 60 * 60_000;
/** Quiet looks in a row after which it stops by itself: 30m, 1h, 2h, 4h, 8h, 16h, then a day six times. */
export const FOLLOW_STOP_AFTER = 12;

/** How long after the last look the next one goes, or null when it has stopped. */
export function followWait(quietScans: number) {
  if (quietScans >= FOLLOW_STOP_AFTER) return null;
  return Math.min(FOLLOW_MAX_MS, FOLLOW_FIRST_MS * 2 ** Math.max(0, quietScans));
}

/** When a synced folder is next looked through for new files; null when it isn't followed or has stopped. */
export function nextFollowAt(mount: Pick<Doc<"sourceMounts">, "provider" | "followsNew" | "state" | "walk" | "walkError" | "retiredAt" | "lastScanAt" | "createdAt" | "quietScans">) {
  if (mount.provider === "notion" || !mount.followsNew || mount.state !== "active" || mount.walk || mount.walkError !== undefined || mount.retiredAt !== undefined) return null;
  const wait = followWait(mount.quietScans ?? 0);
  return wait === null ? null : (mount.lastScanAt ?? mount.createdAt) + wait;
}
