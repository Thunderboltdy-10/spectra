import { connectorProvider } from "./connectionsShared";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { createFolderNode, ensureGeneralNode } from "./orgTreeShared";
import { removeBinding } from "./cloudSyncShared";
import { MOUNT_READ } from "./sourceMountsShared";

/*
 * Synced folders from cloud accounts (docs/workspace/02-sync.md, "Where the
 * data lives"). A Notion page with its subpages, or a Drive folder, is one
 * Library folder; the folders inside it are Library folders with a
 * `syncedFolders` row that keeps their source id, so the person can rename and
 * move anything in Spectra and every page keeps syncing: each page's link is
 * its own (`cloudBindings`), found by identity, never by where it sits.
 *
 * The import itself runs in the connector routes (they hold the provider
 * client); these are the bookkeeping steps they call, each one idempotent, so
 * a scan that stops halfway picks up where it was.
 */

type Reader = Pick<QueryCtx, "db">;

/** Read at most this many links or folders of one synced folder at once. */

const provider = connectorProvider;

export const sourceExternalId = (kind: "notion" | "google" | "microsoft", raw: string) => {
  const id = kind === "notion" ? raw.replace(/-/g, "").toLowerCase() : raw;
  // OneDrive's ids carry a "!" (personal drives) between the drive and the item.
  if (!(kind === "microsoft" ? /^[A-Za-z0-9_!-]{8,200}$/ : /^[A-Za-z0-9_-]{8,200}$/).test(id)) throw new Error("REMOTE_INVALID");
  return id;
};

async function actorOf(ctx: Parameters<typeof getAuthenticatedActor>[0]) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return actor;
}

async function ownMount(ctx: Reader, id: Id<"sourceMounts">, accountId: Id<"accounts">) {
  const mount = await ctx.db.get(id);
  if (!mount || mount.accountId !== accountId) throw new Error("SOURCE_MOUNT_NOT_FOUND");
  return mount;
}

async function liveNode(ctx: Reader, id: Id<"orgNodes"> | undefined) {
  const node = id ? await ctx.db.get(id) : null;
  return node && node.deletedAt === undefined ? node : null;
}

/**
 * Start (or pick up) a synced folder: its Library folder and its row. A second
 * request for the same root reuses both, unless the person deleted the folder,
 * which makes a new one.
 */
export const begin = mutation({
  args: {
    connectionId: v.id("cloudConnections"),
    provider,
    rootExternalId: v.string(),
    title: v.string(),
    parentNodeId: v.optional(v.string()),
    followsNew: v.boolean(),
    /** A scan for what's new: never makes the folder again. One the person deleted stops following. */
    onlyExisting: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.accountId !== actor.accountId || connection.state !== "active" || connection.provider !== args.provider)
      throw new Error("CONNECTION_NOT_FOUND");
    const rootExternalId = sourceExternalId(args.provider, args.rootExternalId);
    const title = args.title.trim().slice(0, 200) || "Untitled";
    const existing = await ctx.db.query("sourceMounts")
      .withIndex("by_connection_root", (q) => q.eq("connectionId", connection._id).eq("rootExternalId", rootExternalId))
      .first();
    const at = Date.now();
    if (existing && (await liveNode(ctx, existing.rootNodeId))) {
      if (existing.state === "stopped") await ctx.db.patch(existing._id, { state: "active", updatedAt: at });
      return { sourceMountId: existing._id, rootNodeId: existing.rootNodeId, reused: true };
    }
    if (args.onlyExisting) {
      if (existing) await ctx.db.patch(existing._id, { state: "stopped", newSeenAt: undefined, updatedAt: at });
      return null;
    }
    // A synced folder always has a place: the one chosen, else General.
    const parentId = (args.parentNodeId && args.parentNodeId !== "root" ? ctx.db.normalizeId("orgNodes", args.parentNodeId) : null) ??
      (await ensureGeneralNode(ctx, actor.accountId, actor.schoolId ?? undefined)).node._id;
    const folder = await createFolderNode(ctx, { accountId: actor.accountId, schoolId: actor.schoolId, name: title, parentId });
    if (existing) {
      await ctx.db.patch(existing._id, { rootNodeId: folder._id, rootTitle: title, state: "active", updatedAt: at });
      return { sourceMountId: existing._id, rootNodeId: folder._id, reused: false };
    }
    const sourceMountId = await ctx.db.insert("sourceMounts", {
      accountId: actor.accountId, connectionId: connection._id, provider: args.provider, rootExternalId, rootTitle: title,
      rootNodeId: folder._id, state: "active", followsNew: args.followsNew, fileCount: 0, folderCount: 0,
      createdAt: at, updatedAt: at,
    });
    return { sourceMountId, rootNodeId: folder._id, reused: false };
  },
});

/**
 * The Library folder for a folder at the source (a Notion page with subpages,
 * a Drive subfolder). The same source id always gets the same folder, wherever
 * the person has moved it since. One they deleted stays deleted: what was in
 * it at the source doesn't come back by itself (`nodeId: null`).
 */
export const folderFor = mutation({
  args: {
    sourceMountId: v.id("sourceMounts"),
    externalId: v.string(),
    title: v.string(),
    parentExternalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const externalId = sourceExternalId(mount.provider, args.externalId);
    const title = args.title.trim().slice(0, 200) || "Untitled";
    const known = await ctx.db.query("syncedFolders")
      .withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", externalId))
      .first();
    if (known) return { nodeId: (await liveNode(ctx, known.nodeId)) ? known.nodeId : null };
    const parentExternal = args.parentExternalId ? sourceExternalId(mount.provider, args.parentExternalId) : null;
    const parentRow = parentExternal && parentExternal !== mount.rootExternalId
      ? await ctx.db.query("syncedFolders")
        .withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", parentExternal))
        .first()
      : null;
    const parentId = parentRow ? parentRow.nodeId : mount.rootNodeId;
    if (!(await liveNode(ctx, parentId))) return { nodeId: null };
    let nodeId: Id<"orgNodes">;
    try {
      nodeId = (await createFolderNode(ctx, { accountId: actor.accountId, schoolId: actor.schoolId, name: title, parentId }))._id;
    } catch (error) {
      // Deeper than the Library nests: the pages sit in the deepest folder it allows.
      if (error instanceof Error && /nested too deeply/.test(error.message)) return { nodeId: parentId };
      throw error;
    }
    const at = Date.now();
    await ctx.db.insert("syncedFolders", {
      accountId: actor.accountId, sourceMountId: mount._id, nodeId, externalId,
      path: `${parentRow?.path ?? mount.rootTitle}/${title}`.slice(0, 1_000),
      createdAt: at, updatedAt: at,
    });
    await ctx.db.patch(mount._id, { folderCount: mount.folderCount + 1, updatedAt: at });
    return { nodeId };
  },
});

/** What a scan already has: the pages linked and the folders made, so it only adds what's new. */
export const known = query({
  args: { sourceMountId: v.id("sourceMounts") },
  handler: async (ctx, { sourceMountId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const mount = await ctx.db.get(sourceMountId);
    if (!mount || mount.accountId !== actor.accountId) return null;
    const [links, folders] = await Promise.all([
      ctx.db.query("cloudBindings").withIndex("by_source_mount", (q) => q.eq("sourceMountId", mount._id)).take(MOUNT_READ.links),
      ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id)).take(MOUNT_READ.folders),
    ]);
    return {
      state: mount.state,
      rootNodeId: mount.rootNodeId,
      rootExternalId: mount.rootExternalId,
      linked: links.map((link) => link.externalId),
      folders: folders.map((folder) => ({ externalId: folder.externalId, nodeId: folder.nodeId })),
    };
  },
});

/** A scan finished: the time, and the "something new" mark cleared. */
export const finishScan = mutation({
  args: { sourceMountId: v.id("sourceMounts"), seenAt: v.number() },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const at = Date.now();
    // A page that appeared while this scan ran keeps its mark for the next one.
    const newSeenAt = mount.newSeenAt !== undefined && mount.newSeenAt > args.seenAt ? mount.newSeenAt : undefined;
    await ctx.db.patch(mount._id, { lastScanAt: at, newSeenAt, updatedAt: at });
    return { newSeenAt: newSeenAt ?? null };
  },
});

/** The synced folders with something new at the source: the Library brings those in when it opens. */
export const waiting = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const mounts = await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(MOUNT_READ.mounts);
    return mounts
      .filter((mount) => mount.state === "active" && mount.followsNew && mount.newSeenAt !== undefined)
      .map((mount) => ({ sourceMountId: mount._id, connectionId: mount.connectionId, provider: mount.provider, rootExternalId: mount.rootExternalId, seenAt: mount.newSeenAt! }));
  },
});

/**
 * Keep a synced folder as an ordinary Spectra folder: it stops following its
 * source, and what is in it stays as Spectra's own copies. Used when the
 * account is gone ("Disconnected, kept in Spectra") or the person is done
 * syncing it.
 */
export const keepInSpectra = mutation({
  args: { nodeId: v.id("orgNodes") },
  handler: async (ctx, { nodeId }) => {
    const actor = await actorOf(ctx);
    const mount = await ctx.db.query("sourceMounts").withIndex("by_root_node", (q) => q.eq("rootNodeId", nodeId)).first();
    if (!mount || mount.accountId !== actor.accountId) throw new Error("SYNCED_FOLDER_NOT_FOUND");
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_source_mount", (q) => q.eq("sourceMountId", mount._id)).take(500);
    for (const binding of bindings) await removeBinding(ctx, binding);
    const folders = await ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id)).take(500);
    for (const folder of folders) await ctx.db.delete(folder._id);
    await ctx.db.delete(mount._id);
    return { kept: bindings.length };
  },
});
