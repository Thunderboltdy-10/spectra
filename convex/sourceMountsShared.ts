import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { abilityStates } from "./connectionsShared";
import { freshWalk } from "./sourceWalkState";

/* The synced-folder steps other modules call (kept apart so they don't import the org-tree triggers). */

type Writer = Pick<MutationCtx, "db">;
type Starter = Pick<MutationCtx, "db" | "scheduler">;

/** Read at most this many links or folders of one synced folder at once. */
export const MOUNT_READ = { links: 2_000, folders: 2_500, mounts: 100 } as const;
/** What a walk's lookup reads: every file and folder a walk may have brought in (folder-walk.ts). */
export const KNOWN_READ = { links: 10_000, folders: 2_500 } as const;

/**
 * A link made inside a synced folder counts towards it. While a walk brings
 * files in, several at a time, it keeps the count itself (`walk.from`): every
 * file writing the one row would make them wait for each other.
 */
export async function countLink(ctx: Writer, mountId: Id<"sourceMounts">, change: 1 | -1) {
  const mount = await ctx.db.get(mountId);
  if (mount?.walk?.from !== undefined) {
    if (change === 1) return;
    await ctx.db.patch(mount._id, { walk: { ...mount.walk, from: mount.walk.from - 1 }, fileCount: Math.max(0, mount.fileCount - 1) });
    return;
  }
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

/** A walk the app's server took on: an open Spectra goes on with it only after this long without a step. */
export const WALK_HANDOFF_MS = 45_000;

/**
 * Asks the app to go on with a synced folder's walk by itself
 * (src/lib/connectors/walk-job.ts), so it runs at full speed with no Spectra
 * open. Where that can't be (no app address, the person signed out
 * everywhere), an open Spectra goes on with it (connectors/source-walks.tsx).
 */
export async function sendWalk(ctx: Starter, mount: Pick<Doc<"sourceMounts">, "_id" | "accountId" | "connectionId" | "provider">, at = Date.now()) {
  if (mount.provider === "notion" || !process.env.SPECTRA_APP_URL?.trim()) return false;
  const account = await ctx.db.get(mount.accountId);
  if (!account?.clerkId) return false;
  await ctx.scheduler.runAt(at, internal.cloudSync.send, { job: {
    kind: "walk", sourceMountId: mount._id, connectionId: mount.connectionId, provider: mount.provider, clerkId: account.clerkId,
  } });
  return true;
}

/** Folders inside a synced folder where something new appeared, or a PDF or picture was saved again. */
export type SourceNews = Array<{ id: string; nodeId: Id<"orgNodes">; depth: number }>;

/**
 * Looks in a synced folder at once, quietly: through the folders something new
 * appeared in, or all of it without `news`. One already being walked is looked
 * through again when that walk ends (saveWalk).
 */
export async function lookNow(ctx: Starter, mount: Doc<"sourceMounts">, news?: SourceNews) {
  if (mount.provider === "notion" || mount.state !== "active" || !mount.followsNew || mount.retiredAt !== undefined) return false;
  const connection = await ctx.db.get(mount.connectionId);
  if (!connection || connection.state !== "active" || abilityStates(connection).files !== "on") return false;
  const at = Date.now();
  if (mount.walk) {
    await ctx.db.patch(mount._id, { newSeenAt: at, updatedAt: at });
    return false;
  }
  await ctx.db.patch(mount._id, {
    walk: { state: freshWalk(mount.rootExternalId, mount.rootNodeId, mount.rootTitle, at, news), failures: 0, updatedAt: at, rescan: true },
    walkError: undefined, quietScans: 0, updatedAt: at,
  });
  await sendWalk(ctx, mount);
  return true;
}

/** Every folder an account syncs, looked through for what's new. Notion's trees are marked for the next Spectra open. */
export async function lookThroughAll(ctx: Starter, connection: Doc<"cloudConnections">) {
  const mounts = await ctx.db.query("sourceMounts").withIndex("by_connection_root", (q) => q.eq("connectionId", connection._id)).take(MOUNT_READ.mounts);
  let looking = 0;
  for (const mount of mounts) {
    if (mount.provider === "notion") {
      if (mount.state !== "active" || !mount.followsNew || mount.retiredAt !== undefined) continue;
      const at = Date.now();
      // Older than the grace a tree being brought in has, so it goes at once.
      await ctx.db.patch(mount._id, { newSeenAt: mount.newSeenAt ?? at - WALK_LEASE_MS, updatedAt: at });
      looking += 1;
    } else if (await lookNow(ctx, mount)) looking += 1;
  }
  return looking;
}

/**
 * Something the source's change list named that Spectra has no link for: where
 * it lands among the account's synced folders. A new file or folder inside one
 * is looked for in that folder alone, and so is a PDF or picture already in
 * Spectra whose bytes changed.
 */
export type SourceChange = { fileId: string; version?: string; mark?: string; parentId?: string };

/** Different folders one batch of changes is matched against; past it, whole folders are looked through. */
const NEWS_FOLDERS = 200;

export async function followSourceChanges(ctx: Starter, connection: Doc<"cloudConnections">, changes: readonly SourceChange[]) {
  if (!changes.length) return 0;
  const mounts = (await ctx.db.query("sourceMounts").withIndex("by_connection_root", (q) => q.eq("connectionId", connection._id)).take(MOUNT_READ.mounts))
    .filter((mount) => mount.provider !== "notion" && mount.state === "active" && mount.followsNew && mount.retiredAt === undefined);
  if (!mounts.length) return 0;
  const byParent = new Map<string, SourceChange[]>();
  for (const change of changes) if (change.parentId) byParent.set(change.parentId, [...(byParent.get(change.parentId) ?? []), change]);
  let looking = 0;
  for (const mount of mounts) {
    if (byParent.size > NEWS_FOLDERS) {
      if (await lookNow(ctx, mount)) looking += 1;
      continue;
    }
    const news: SourceNews = [];
    for (const [parentId, inside] of byParent) {
      const folder = parentId === mount.rootExternalId
        ? { id: parentId, nodeId: mount.rootNodeId, depth: 0 }
        : await ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", parentId)).first()
          .then((row) => (row ? { id: parentId, nodeId: row.nodeId, depth: Math.max(1, row.path.split("/").length - 1) } : null));
      // A folder the person deleted in Spectra stays deleted, with what is new in it.
      const node = folder ? await ctx.db.get(folder.nodeId) : null;
      if (!folder || !node || node.deletedAt !== undefined) continue;
      let fresh = false;
      for (const change of inside) {
        const [resource, inner] = await Promise.all([
          ctx.db.query("sourceResources").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", change.fileId)).first(),
          ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", change.fileId)).first(),
        ]);
        // A folder Spectra already has only says something inside it moved, which is listed by itself.
        if (inner) continue;
        const now = change.mark ?? change.version;
        if (!resource || (now && resource.version !== now)) fresh = true;
      }
      if (fresh) news.push(folder);
    }
    if (news.length && await lookNow(ctx, mount, news)) looking += 1;
  }
  return looking;
}

/*
 * New files in a synced OneDrive or Drive folder. The account's change list
 * says when one appears (followSourceChanges, after a push or when Spectra is
 * opened); this is the net under it, for a drive whose list can't say (Drive
 * shares only what was picked) or a push that was lost: the folder is looked
 * through again for files it doesn't have yet (a walk that passes over every
 * file it knows). The first look is half an hour after the last; each look that finds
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
