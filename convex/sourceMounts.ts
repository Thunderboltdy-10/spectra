import { abilityStates, connectorProvider } from "./connectionsShared";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { createFolderNode, sourceFolderName } from "./orgTreeShared";
import { attachOnlineRoute, freshWalk, joinableSource, rememberFingerprint, routesOf, sourceRoot } from "./sourcesShared";
import { retireOnlineRoute } from "./sourceRoutes";
import { removeBinding } from "./cloudSyncShared";
import { MOUNT_READ, WALK_LEASE_MS, countLink, dropMountRows, nextFollowAt, walkRetryDelay } from "./sourceMountsShared";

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
    /** Where the folder is in its drive, hashed as a computer hashes it (sourcesShared.ts): the same folder joins one source. */
    placeKey: v.optional(v.string()),
    /** The same with the drive itself in it: two accounts' drives are told apart. */
    driveKey: v.optional(v.string()),
    /** Switching a source to this account: the folder fills that source's Library folder and its files find their works. */
    joinSourceId: v.optional(v.id("sources")),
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
    /*
     * A Notion tree is walked by the page that started it, a round per request;
     * marked as having something new, a page that closes mid-walk leaves the
     * rest to the next Spectra that opens (connectors/source-walks.ts), and the
     * walk's last round clears the mark (finishScan). OneDrive and Drive keep
     * their walk on the row instead (saveWalk).
     */
    const pending = args.provider === "notion" && !args.onlyExisting ? { newSeenAt: at } : {};
    const placeKey = args.placeKey && /^[a-f0-9]{64}$/.test(args.placeKey) ? args.placeKey : undefined;
    const driveKey = args.driveKey && /^[a-f0-9]{64}$/.test(args.driveKey) ? args.driveKey : undefined;
    const route = { placeKey, driveKey, joinSourceId: args.joinSourceId };
    // A route switched away from and picked again is the same route again.
    const wasRetired = existing?.retiredAt !== undefined && !args.onlyExisting;
    const unretire = wasRetired ? { retiredAt: undefined, formerAccount: undefined } : {};
    if (existing && (await liveNode(ctx, existing.rootNodeId))) {
      if (existing.state === "stopped" || pending.newSeenAt || wasRetired)
        await ctx.db.patch(existing._id, { state: "active", ...pending, ...unretire, updatedAt: at });
      const sourceId = await attachOnlineRoute(ctx, { ...existing, ...unretire }, route);
      if (args.joinSourceId || wasRetired) await switchedTo(ctx, sourceId, existing._id);
      return { sourceMountId: existing._id, rootNodeId: existing.rootNodeId, reused: true, sourceId };
    }
    if (args.onlyExisting) {
      if (existing) await ctx.db.patch(existing._id, { state: "stopped", newSeenAt: undefined, updatedAt: at });
      return null;
    }
    // The source it joins keeps its Library folder: the files land where they already are.
    const joining = await joinableSource(ctx, actor.accountId, route);
    const joinedRoot = await sourceRoot(ctx, joining);
    // A synced folder lands where it was put, else at the top of the Library with the person's own folders.
    const parentId = args.parentNodeId && args.parentNodeId !== "root" ? ctx.db.normalizeId("orgNodes", args.parentNodeId) : null;
    // A folder inside one this account already syncs is already in the Library, wherever the person put it: it stays there.
    const within = joinedRoot ? null : await folderOnAnotherRoute(ctx, connection, rootExternalId, existing?._id);
    const withinNode = within ? await ctx.db.get(within) : null;
    const folder = joinedRoot ?? withinNode ?? await createFolderNode(ctx, { accountId: actor.accountId, schoolId: actor.schoolId, name: title, parentId, fromSource: true });
    let sourceMountId: Id<"sourceMounts">;
    if (existing) {
      sourceMountId = existing._id;
      await ctx.db.patch(existing._id, { rootNodeId: folder._id, rootTitle: title, state: "active", ...pending, ...unretire, updatedAt: at });
    } else {
      sourceMountId = await ctx.db.insert("sourceMounts", {
        accountId: actor.accountId, connectionId: connection._id, provider: args.provider, rootExternalId, rootTitle: title,
        rootNodeId: folder._id, state: "active", followsNew: args.followsNew, fileCount: 0, folderCount: 0, ...pending,
        createdAt: at, updatedAt: at,
      });
    }
    const mount = (await ctx.db.get(sourceMountId))!;
    const sourceId = await attachOnlineRoute(ctx, mount, route);
    if (args.joinSourceId) await switchedTo(ctx, sourceId, sourceMountId);
    return { sourceMountId, rootNodeId: folder._id, reused: Boolean(joinedRoot), sourceId };
  },
});

/**
 * A source switched to this online route: the other online routes step back
 * (their links cut, their rows kept to switch back to), so each file has one
 * link per provider and one route writes.
 */
async function switchedTo(ctx: MutationCtx, sourceId: Id<"sources">, keep: Id<"sourceMounts">) {
  const routes = await routesOf(ctx, sourceId);
  for (const route of routes.online) if (route._id !== keep) await retireOnlineRoute(ctx, route);
  const at = Date.now();
  await ctx.db.patch(sourceId, { writer: "online", writerNote: "switched", writerChangedAt: at, updatedAt: at });
}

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
    // A folder another of this account's synced folders already brought in (one synced on its own, now inside this
    // one): this one takes it in where the person keeps it, with no second copy.
    const connection = await ctx.db.get(mount.connectionId);
    const absorbed = connection ? await folderOnAnotherRoute(ctx, connection, externalId, mount._id) : null;
    // A source this route joined already has its folders (from a computer, or an account used before): the same one by name.
    const shared = absorbed ?? (mount.sourceId ? await sharedFolder(ctx, actor.accountId, mount.sourceId, parentId, title) : null);
    try {
      nodeId = shared ?? (await createFolderNode(ctx, { accountId: actor.accountId, schoolId: actor.schoolId, name: title, parentId }))._id;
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

/**
 * The Library folder another synced folder of the same account already has for
 * this folder at the source: the top of one synced on its own, or a folder met
 * by another's walk. A parent synced after its child, or a child after its
 * parent, then share that one folder; the files find their works by their ids
 * (priorLink), so nothing comes in twice.
 */
async function folderOnAnotherRoute(
  ctx: Reader,
  connection: Doc<"cloudConnections">,
  externalId: string,
  except?: Id<"sourceMounts">,
): Promise<Id<"orgNodes"> | null> {
  const mounts = await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", connection.accountId)).take(MOUNT_READ.mounts);
  for (const other of mounts) {
    if (other._id === except || other.connectionId !== connection._id || other.state === "stopped" || other.retiredAt !== undefined) continue;
    if (other.rootExternalId === externalId) {
      if (await liveNode(ctx, other.rootNodeId)) return other.rootNodeId;
      continue;
    }
    const row = await ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", other._id).eq("externalId", externalId)).first();
    if (row && (await liveNode(ctx, row.nodeId))) return row.nodeId;
  }
  return null;
}

/** The folder of this name a source's other routes made under a folder, if any. */
async function sharedFolder(ctx: Reader, accountId: Id<"accounts">, sourceId: Id<"sources">, parentId: Id<"orgNodes">, name: string) {
  const routes = await routesOf(ctx, sourceId);
  if (!routes.computer.length && !routes.former.length && routes.online.length < 2) return null;
  for (const named of new Set([sourceFolderName(name), name])) {
    const folder = await ctx.db.query("orgNodes")
      .withIndex("by_account_parent_live_name", (q) => q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined).eq("name", named))
      .filter((q) => q.eq(q.field("kind"), "folder"))
      .first();
    if (folder) return folder._id;
  }
  return null;
}

/** What a scan already has: the pages linked and the folders made, so it only adds what's new. */
export const known = query({
  args: { sourceMountId: v.id("sourceMounts") },
  handler: async (ctx, { sourceMountId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const mount = await ctx.db.get(sourceMountId);
    if (!mount || mount.accountId !== actor.accountId) return null;
    const [links, folders, resources] = await Promise.all([
      ctx.db.query("cloudBindings").withIndex("by_source_mount", (q) => q.eq("sourceMountId", mount._id)).take(MOUNT_READ.links),
      ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id)).take(MOUNT_READ.folders),
      ctx.db.query("sourceResources").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id)).take(MOUNT_READ.links),
    ]);
    return {
      state: mount.state,
      rootNodeId: mount.rootNodeId,
      rootExternalId: mount.rootExternalId,
      rootTitle: mount.rootTitle,
      linked: [...links.map((link) => link.externalId), ...resources.map((resource) => resource.externalId)],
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
    // An account that was signed out or disconnected has nothing to walk until it is back.
    const connections = await ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(MOUNT_READ.mounts);
    // Nor one whose Files is switched off.
    const live = new Set(connections.filter((connection) => connection.state === "active" && abilityStates(connection).files === "on").map((connection) => connection._id));
    return mounts
      .filter((mount) => mount.state === "active" && live.has(mount.connectionId)
        && (mount.walk !== undefined || (mount.followsNew && mount.newSeenAt !== undefined) || nextFollowAt(mount) !== null))
      .map((mount) => ({
        sourceMountId: mount._id, connectionId: mount.connectionId, provider: mount.provider, rootExternalId: mount.rootExternalId,
        title: mount.rootTitle, rootNodeId: mount.rootNodeId, fileCount: mount.fileCount,
        seenAt: mount.newSeenAt ?? mount.walk?.updatedAt ?? mount.updatedAt,
        /** A walk is still going: the next round goes at `retryAt` (now when absent). */
        walking: mount.walk !== undefined,
        retryAt: mount.walk?.retryAt ?? null,
        /** The walk is only a look for new files: followed quietly, said when something came. */
        rescan: mount.walk?.rescan === true,
        /** A OneDrive or Drive folder that follows new files: when it is next looked through (null: not now). */
        followAt: nextFollowAt(mount),
      }));
  },
});

/**
 * Synced folders whose adding stopped after six tries (`walkError`), on
 * accounts that still work: Activity and the Library say so with Try again,
 * not only the account's row in Connections.
 */
export const stoppedWalks = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const mounts = await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(MOUNT_READ.mounts);
    const stopped = mounts.filter((mount) => mount.state === "active" && mount.walkError !== undefined && mount.walk === undefined && mount.retiredAt === undefined);
    if (!stopped.length) return [];
    const connections = await ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(MOUNT_READ.mounts);
    const live = new Set(connections.filter((connection) => connection.state === "active" && abilityStates(connection).files === "on").map((connection) => connection._id));
    return stopped
      .filter((mount) => live.has(mount.connectionId))
      .map((mount) => ({
        sourceMountId: mount._id, connectionId: mount.connectionId, provider: mount.provider,
        title: mount.rootTitle, rootNodeId: mount.rootNodeId, fileCount: mount.fileCount,
        error: mount.walkError!, at: mount.updatedAt,
      }));
  },
});

/**
 * A OneDrive or Drive folder that follows new files, due for its next look
 * (`followAt`): starts a quiet walk that passes over every file already in.
 * `now`: the person asked (Check for new files), so it goes at once and the
 * waits start again. Whichever open Spectra asks first starts it; the rest
 * find it walking.
 */
export const startLook = mutation({
  args: { sourceMountId: v.id("sourceMounts"), now: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const connection = await ctx.db.get(mount.connectionId);
    if (!connection || connection.state !== "active" || abilityStates(connection).files !== "on") return { started: false };
    const at = Date.now();
    if (args.now) {
      if (mount.provider === "notion" || mount.state !== "active" || mount.walk || mount.retiredAt !== undefined) return { started: false };
    } else {
      const due = nextFollowAt(mount);
      if (due === null || due > at) return { started: false };
    }
    await ctx.db.patch(mount._id, {
      walk: { state: freshWalk(mount.rootExternalId, mount.rootNodeId, mount.rootTitle, at), failures: 0, updatedAt: at, rescan: true },
      walkError: undefined, ...(args.now ? { quietScans: 0 } : {}), updatedAt: at,
    });
    return { started: true };
  },
});

/**
 * Takes the next round of a walk, if nobody else is on it: its state, held
 * for a few minutes. Null when there is no walk or another page holds it.
 */
export const claimWalk = mutation({
  args: { sourceMountId: v.id("sourceMounts") },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const at = Date.now();
    if (!mount.walk || mount.state !== "active") return null;
    if ((mount.walk.leaseUntil ?? 0) > at || (mount.walk.retryAt ?? 0) > at) return null;
    await ctx.db.patch(mount._id, { walk: { ...mount.walk, leaseUntil: at + WALK_LEASE_MS } });
    return { state: mount.walk.state, rootNodeId: mount.rootNodeId, rootExternalId: mount.rootExternalId };
  },
});

/**
 * A round went through: where the walk is now, or (`state` absent) that it
 * finished, with what it left out. A finished walk counts as a scan.
 */
export const saveWalk = mutation({
  args: {
    sourceMountId: v.id("sourceMounts"), state: v.optional(v.string()), note: v.optional(v.string()), startedAt: v.number(),
    /** How many files the finished walk brought in. */
    taken: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const at = Date.now();
    if (args.state !== undefined) {
      if (args.state.length > 600_000) throw new Error("WALK_TOO_LARGE");
      await ctx.db.patch(mount._id, {
        walk: { state: args.state, failures: 0, updatedAt: at, ...(mount.walk?.rescan ? { rescan: true } : {}) }, walkError: undefined, updatedAt: at,
      });
      return null;
    }
    // Something that appeared while this walk ran keeps its mark for the next one.
    const newSeenAt = mount.newSeenAt !== undefined && mount.newSeenAt > args.startedAt ? mount.newSeenAt : undefined;
    // A look for new files that found none waits twice as long next time (sourceMountsShared.ts, "New files").
    const quietScans = mount.walk?.rescan && !args.taken ? (mount.quietScans ?? 0) + 1 : 0;
    await ctx.db.patch(mount._id, {
      walk: undefined, walkError: undefined, walkNote: args.note?.slice(0, 600) || undefined,
      lastScanAt: at, newSeenAt, quietScans, updatedAt: at,
    });
    return null;
  },
});

/** A round failed: the walk waits longer each time, and the sixth failure in a row stops it. */
export const walkFailed = mutation({
  /** `state`: where the failed round got to, so the next one doesn't trip over the same files first. */
  args: { sourceMountId: v.id("sourceMounts"), code: v.string(), state: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    if (!mount.walk) return { stopped: false, retryAt: null };
    const at = Date.now();
    const failures = mount.walk.failures + 1;
    const delay = walkRetryDelay(failures);
    if (delay === null) {
      await ctx.db.patch(mount._id, { walk: undefined, walkError: args.code.slice(0, 200), updatedAt: at });
      return { stopped: true, retryAt: null };
    }
    if (args.state !== undefined && args.state.length > 600_000) throw new Error("WALK_TOO_LARGE");
    await ctx.db.patch(mount._id, {
      walk: { ...mount.walk, ...(args.state !== undefined ? { state: args.state } : {}), failures, leaseUntil: undefined, retryAt: at + delay, updatedAt: at },
    });
    return { stopped: false, retryAt: at + delay };
  },
});

/** A PDF or picture a walk brought in: which source file it is, so the next walk passes it over. */
export const rememberResource = mutation({
  args: {
    sourceMountId: v.id("sourceMounts"), externalId: v.string(), workId: v.id("spectraArtifacts"), version: v.optional(v.string()),
    /** The file's bytes hashed, so the same PDF or picture is found again through another route or account. */
    sha256: v.optional(v.string()), size: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const work = await ctx.db.get(args.workId);
    if (!work || work.ownerAccountId !== actor.accountId) throw new Error("WORK_NOT_FOUND");
    await rememberFingerprint(ctx, { accountId: actor.accountId, workId: work._id, sha256: args.sha256?.toLowerCase(), size: args.size });
    const externalId = sourceExternalId(mount.provider, args.externalId);
    const existing = await ctx.db.query("sourceResources")
      .withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", externalId))
      .first();
    if (existing) return existing._id;
    const id = await ctx.db.insert("sourceResources", {
      accountId: actor.accountId, sourceMountId: mount._id, externalId, workId: work._id,
      ...(args.version ? { version: args.version.slice(0, 200) } : {}), createdAt: Date.now(),
    });
    await countLink(ctx, mount._id, 1);
    return id;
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
    const mount = (await ctx.db.query("sourceMounts").withIndex("by_root_node", (q) => q.eq("rootNodeId", nodeId)).take(10))
      .find((row) => row.retiredAt === undefined);
    if (!mount || mount.accountId !== actor.accountId) throw new Error("SYNCED_FOLDER_NOT_FOUND");
    // A route of a source is kept, switched away from, so the person can switch back within 180 days.
    if (mount.sourceId) return { kept: await retireOnlineRoute(ctx, mount) };
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_source_mount", (q) => q.eq("sourceMountId", mount._id)).take(500);
    for (const binding of bindings) await removeBinding(ctx, binding);
    await dropMountRows(ctx, mount._id);
    await ctx.db.delete(mount._id);
    return { kept: bindings.length };
  },
});
