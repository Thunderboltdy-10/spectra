import { abilityStates, connectorProvider } from "./connectionsShared";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { createFolderNode, sourceFolderName, syncSourceNodes } from "./orgTreeShared";
import { attachOnlineRoute, joinableSource, rememberFingerprint, routesOf, sourceAtPlace, sourceRoot, type Place } from "./sourcesShared";
import { aboveKeysOf, nest, onlineInside, placeOf, settleInside, sourceAround } from "./nestedSources";
import { retireOnlineRoute } from "./sourceRoutes";
import { removeBinding } from "./cloudSyncShared";
import { ensureChannel } from "./cloudSync";
import { freshWalk } from "./sourceWalkState";
import { keepAside } from "./asideFolders";
import { vAsideFolder } from "./asideShared";
import { patchReplica } from "./replicaProjectionBase";
import { KNOWN_READ, MOUNT_READ, WALK_HANDOFF_MS, WALK_LEASE_MS, countLink, dropMountRows, lookNow, nextFollowAt, sendWalk, walkRetryDelay } from "./sourceMountsShared";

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
    /** The folders above it in its drive, nearest first, each with the names from it down to this one (nestedSources.ts). */
    above: v.optional(v.array(v.object({ placeKey: v.optional(v.string()), driveKey: v.optional(v.string()), rest: v.array(v.string()) }))),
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
    const { placeKey, driveKey } = placeOf(args);
    const route = { placeKey, driveKey, joinSourceId: args.joinSourceId };
    const above = args.above ? { aboveKeys: aboveKeysOf(args.above) } : {};
    // A route switched away from and picked again is the same route again.
    const wasRetired = existing?.retiredAt !== undefined && !args.onlyExisting;
    const unretire = wasRetired ? { retiredAt: undefined, formerAccount: undefined } : {};
    if (existing && (await liveNode(ctx, existing.rootNodeId))) {
      if (existing.state === "stopped" || pending.newSeenAt || wasRetired || (args.above && !existing.aboveKeys))
        await ctx.db.patch(existing._id, { state: "active", ...pending, ...unretire, ...above, updatedAt: at });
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
    // Inside a folder synced another way (a computer's): it is that folder's own sub-folder in the Library, not a second one.
    const around = joinedRoot || !args.above ? null : await sourceAround(ctx, actor.accountId, args.above, joining?._id);
    const folder = joinedRoot ?? withinNode ?? around?.folder ?? await createFolderNode(ctx, { accountId: actor.accountId, schoolId: actor.schoolId, name: title, parentId, fromSource: true });
    let sourceMountId: Id<"sourceMounts">;
    if (existing) {
      sourceMountId = existing._id;
      await ctx.db.patch(existing._id, { rootNodeId: folder._id, rootTitle: title, state: "active", ...pending, ...unretire, ...above, updatedAt: at });
    } else {
      sourceMountId = await ctx.db.insert("sourceMounts", {
        accountId: actor.accountId, connectionId: connection._id, provider: args.provider, rootExternalId, rootTitle: title,
        rootNodeId: folder._id, state: "active", followsNew: args.followsNew, fileCount: 0, folderCount: 0, ...pending, ...above,
        createdAt: at, updatedAt: at,
      });
    }
    const mount = (await ctx.db.get(sourceMountId))!;
    // The provider says when something changes from now on, even in a folder of PDFs alone.
    await ensureChannel(ctx, connection);
    const sourceId = await attachOnlineRoute(ctx, mount, route);
    if (around) await nest(ctx, sourceId, around.source._id);
    // A smaller folder of this account's drive synced before it, through another account of the same person: it goes inside.
    for (const inside of await onlineInside(ctx, actor.accountId, route))
      if (inside.connectionId !== connection._id && inside.sourceId) await nest(ctx, inside.sourceId, sourceId);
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
    /** Where it is in its drive: a folder a computer syncs there is the same one. */
    placeKey: v.optional(v.string()),
    driveKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const externalId = sourceExternalId(mount.provider, args.externalId);
    const title = args.title.trim().slice(0, 200) || "Untitled";
    const place = placeOf(args);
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
    const absorbed = (connection ? await folderOnAnotherRoute(ctx, connection, externalId, mount._id) : null)
      ?? await folderSyncedAnotherWay(ctx, mount, place);
    if (absorbed) await settleInside(ctx, absorbed, parentId);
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
      path: `${parentRow?.path ?? mount.rootTitle}/${title}`.slice(0, 1_000), ...place,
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

/** The Library folder of a folder a walk met that is synced on its own another way, by a computer: the two share their files from here. */
async function folderSyncedAnotherWay(ctx: MutationCtx, mount: Doc<"sourceMounts">, place: Place) {
  if (!mount.sourceId || (!place.placeKey && !place.driveKey)) return null;
  const source = await sourceAtPlace(ctx, mount.accountId, place);
  const root = source && source._id !== mount.sourceId ? await sourceRoot(ctx, source) : null;
  if (!source || !root || root._id === mount.rootNodeId || !(await nest(ctx, source._id, mount.sourceId))) return null;
  // Online first, as when a computer's folder is joined whole, unless the person chose.
  if (source.writerChosenAt === undefined && source.writer !== "online")
    await ctx.db.patch(source._id, { writer: "online", writerNote: "online-joined", writerChangedAt: Date.now() });
  return root._id;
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
      ctx.db.query("cloudBindings").withIndex("by_source_mount", (q) => q.eq("sourceMountId", mount._id)).take(KNOWN_READ.links),
      ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id)).take(KNOWN_READ.folders),
      ctx.db.query("sourceResources").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id)).take(KNOWN_READ.links),
    ]);
    return {
      state: mount.state,
      rootNodeId: mount.rootNodeId,
      rootExternalId: mount.rootExternalId,
      rootTitle: mount.rootTitle,
      /*
       * As text, one line each: Convex answers with at most 1,024 fields in an
       * object and 8,192 entries in a list, and a big folder holds more files
       * than either. `marksText` is what each PDF or picture held when it came
       * in, so one saved again at the source is read again.
       */
      linkedText: [...links.map((link) => link.externalId), ...resources.map((resource) => resource.externalId)].join("\n"),
      marksText: resources.flatMap((resource) => (resource.version ? [`${resource.externalId}\t${resource.version}`] : [])).join("\n"),
      /** For an app from before `linkedText`, during a deploy. */
      linked: [...links.map((link) => link.externalId), ...resources.map((resource) => resource.externalId)].slice(0, 8_000),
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
        /** Until then the app goes on with the walk by itself (sendWalk); an open Spectra takes over only after. */
        handedTo: mount.walk && process.env.SPECTRA_APP_URL?.trim() ? Math.max(mount.walk.leaseUntil ?? 0, (mount.walk.retryAt ?? mount.walk.updatedAt) + WALK_HANDOFF_MS) : null,
        /** Rounds failed in a row, and what the last walk left out. */
        failures: mount.walk?.failures ?? 0,
        note: mount.walk ? null : mount.walkNote ?? null,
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
    await sendWalk(ctx, mount);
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
    await ctx.db.patch(mount._id, { walk: { ...mount.walk, from: mount.walk.from ?? mount.fileCount, leaseUntil: at + WALK_LEASE_MS } });
    return { state: mount.walk.state, rootNodeId: mount.rootNodeId, rootExternalId: mount.rootExternalId, bringIn: mount.aside?.bringIn ?? [] };
  },
});

/** How many files a synced folder holds while its walk goes on: those it had, and those brought in since. */
function countedIn(mount: Doc<"sourceMounts">, state: string) {
  if (mount.walk?.from === undefined) return undefined;
  try {
    const taken = Number((JSON.parse(state) as { taken?: unknown }).taken);
    return Number.isFinite(taken) ? mount.walk.from + Math.max(0, taken) : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the walk that just ended began at the top, not only at folders with something new. */
function wentThroughAll(mount: Doc<"sourceMounts">) {
  try {
    const walk = JSON.parse(mount.walk?.state ?? "{}") as { rootId?: string; partial?: boolean };
    return Boolean(walk.rootId) && !walk.partial;
  } catch {
    return false;
  }
}

/** The files a synced folder holds, counted: a walk's own number also has the ones it only read again. */
async function countFiles(ctx: Reader, id: Id<"sourceMounts">) {
  const [links, resources] = await Promise.all([
    ctx.db.query("cloudBindings").withIndex("by_source_mount", (q) => q.eq("sourceMountId", id)).take(KNOWN_READ.links),
    ctx.db.query("sourceResources").withIndex("by_mount_external", (q) => q.eq("sourceMountId", id)).take(KNOWN_READ.links),
  ]);
  return links.length + resources.length;
}

/**
 * A round went through: where the walk is now, or (`state` absent) that it
 * finished, with what it left out. A finished walk counts as a scan.
 */
export const saveWalk = mutation({
  args: {
    sourceMountId: v.id("sourceMounts"), state: v.optional(v.string()), note: v.optional(v.string()), startedAt: v.number(),
    /** How many files the finished walk brought in. */
    taken: v.optional(v.number()),
    /** A step of the walk already going: a mount that stopped or was let go meanwhile is left as it is. */
    round: v.optional(v.boolean()),
    /** The finished walk's set-aside folders (asideFolders.ts). */
    aside: v.optional(v.array(vAsideFolder)),
    /** The round goes on: it keeps its hold. */
    hold: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const at = Date.now();
    if (args.round && (!mount.walk || mount.state !== "active" || mount.retiredAt !== undefined)) return { going: false };
    if (args.state !== undefined) {
      if (args.state.length > 600_000) throw new Error("WALK_TOO_LARGE");
      const starting = !mount.walk;
      const count = countedIn(mount, args.state);
      await ctx.db.patch(mount._id, {
        ...(count === undefined ? {} : { fileCount: count }),
        walk: {
          state: args.state, failures: 0, updatedAt: at, ...(mount.walk?.rescan ? { rescan: true } : {}),
          ...(mount.walk?.from !== undefined ? { from: mount.walk.from } : {}),
          ...(args.hold ? { leaseUntil: at + WALK_LEASE_MS } : {}),
        },
        walkError: undefined, updatedAt: at,
      });
      if (starting) await sendWalk(ctx, mount);
      return { going: true };
    }
    // Something that appeared while this walk ran keeps its mark for the next one.
    const newSeenAt = mount.newSeenAt !== undefined && mount.newSeenAt > args.startedAt ? mount.newSeenAt : undefined;
    // A look for new files that found none waits twice as long next time (sourceMountsShared.ts, "New files").
    const quietScans = mount.walk?.rescan && !args.taken ? (mount.quietScans ?? 0) + 1 : 0;
    const fileCount = args.taken ? await countFiles(ctx, mount._id) : undefined;
    await ctx.db.patch(mount._id, {
      ...(fileCount === undefined ? {} : { fileCount }),
      walk: undefined, walkError: undefined, walkNote: args.note?.slice(0, 600) || undefined,
      lastScanAt: at, newSeenAt: mount.provider === "notion" ? newSeenAt : undefined, quietScans, updatedAt: at,
    });
    if (args.aside) {
      const now = await ctx.db.get(mount._id);
      if (now) await keepAside(ctx, now, args.aside, wentThroughAll(mount));
    }
    // Something new came to the source while it was walked: once more, quietly.
    if (newSeenAt !== undefined && mount.provider !== "notion") {
      const now = await ctx.db.get(mount._id);
      if (now) await lookNow(ctx, now);
    }
    return { going: false };
  },
});

/** The rest of a big folder's links, after the first ones went with it (sourceRoutes.ts `retireOnlineRoute`). */
export const cutRest = internalMutation({
  args: { sourceMountId: v.id("sourceMounts") },
  handler: async (ctx, { sourceMountId }) => {
    const mount = await ctx.db.get(sourceMountId);
    if (mount && mount.retiredAt !== undefined) await retireOnlineRoute(ctx, mount);
  },
});

/** Whether a walk the app is on goes on, and when: asked after each of its rounds (cloudSync.send). */
export const walkOn = internalMutation({
  /** `lost`: the round's answer never came, so this counts as a failed one. */
  args: { sourceMountId: v.id("sourceMounts"), lost: v.optional(v.boolean()) },
  handler: async (ctx, { sourceMountId, lost }) => {
    const mount = await ctx.db.get(sourceMountId);
    if (!mount?.walk || mount.state !== "active" || mount.retiredAt !== undefined) return { nextAt: null };
    if (lost) {
      const at = Date.now();
      const failures = mount.walk.failures + 1;
      const delay = walkRetryDelay(failures);
      if (delay === null) {
        await ctx.db.patch(mount._id, { walk: undefined, walkError: "NO_ANSWER", updatedAt: at });
        return { nextAt: null };
      }
      await ctx.db.patch(mount._id, { walk: { ...mount.walk, failures, leaseUntil: undefined, retryAt: at + delay, updatedAt: at } });
      return { nextAt: (await sendWalk(ctx, mount, at + delay)) ? at + delay : null };
    }
    const nextAt = Math.max(Date.now(), mount.walk.retryAt ?? 0, mount.walk.leaseUntil ?? 0);
    return { nextAt: (await sendWalk(ctx, mount, nextAt)) ? nextAt : null };
  },
});

/** A round failed: the walk waits longer each time, and the sixth failure in a row stops it. */
export const walkFailed = mutation({
  /** `state`: where the failed round got to, so the next one doesn't trip over the same files first. */
  args: {
    sourceMountId: v.id("sourceMounts"), code: v.string(), state: v.optional(v.string()),
    /** The provider asked for a pause: it is waited, and doesn't count as a failure. */
    pauseMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    if (!mount.walk) return { stopped: false, retryAt: null };
    const at = Date.now();
    const pause = args.pauseMs !== undefined && Number.isFinite(args.pauseMs) ? Math.min(60 * 60_000, Math.max(1_000, args.pauseMs)) : undefined;
    const failures = mount.walk.failures + (pause === undefined ? 1 : 0);
    const delay = pause ?? walkRetryDelay(failures);
    if (delay === null) {
      await ctx.db.patch(mount._id, { walk: undefined, walkError: args.code.slice(0, 200), updatedAt: at });
      return { stopped: true, retryAt: null };
    }
    if (args.state !== undefined && args.state.length > 600_000) throw new Error("WALK_TOO_LARGE");
    const count = args.state === undefined ? undefined : countedIn(mount, args.state);
    await ctx.db.patch(mount._id, {
      ...(count === undefined ? {} : { fileCount: count }),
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
    if (existing) {
      if (args.version && existing.version !== args.version) await ctx.db.patch(existing._id, { version: args.version.slice(0, 200) });
      return existing._id;
    }
    const id = await ctx.db.insert("sourceResources", {
      accountId: actor.accountId, sourceMountId: mount._id, externalId, workId: work._id,
      ...(args.version ? { version: args.version.slice(0, 200) } : {}), createdAt: Date.now(),
    });
    await countLink(ctx, mount._id, 1);
    return id;
  },
});

/** The Spectra file a PDF or picture at the source is, and which version it came in as. */
export const resourceFor = query({
  args: { sourceMountId: v.id("sourceMounts"), externalId: v.string() },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    const mount = actor ? await ctx.db.get(args.sourceMountId) : null;
    if (!actor || !mount || mount.accountId !== actor.accountId) return null;
    const row = await ctx.db.query("sourceResources")
      .withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", sourceExternalId(mount.provider, args.externalId)))
      .first();
    const work = row ? await ctx.db.get(row.workId) : null;
    if (!row || !work || work.status === "deleted" || work.status === "archived") return null;
    return { workId: work._id, version: row.version ?? null, contentHash: work.contentHash ?? null };
  },
});

/** A PDF or picture saved again at the source: the same Spectra file now holds the new bytes. */
export const renewResource = mutation({
  args: {
    sourceMountId: v.id("sourceMounts"), externalId: v.string(), payloadRef: v.string(), sha256: v.string(), size: v.number(), version: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const mount = await ownMount(ctx, args.sourceMountId, actor.accountId);
    const row = await ctx.db.query("sourceResources")
      .withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", sourceExternalId(mount.provider, args.externalId)))
      .first();
    const work = row ? await ctx.db.get(row.workId) : null;
    if (!row || !work || work.ownerAccountId !== actor.accountId) throw new Error("WORK_NOT_FOUND");
    const payloadId = ctx.db.normalizeId("payloadObjects", args.payloadRef);
    const payload = payloadId ? await ctx.db.get(payloadId) : null;
    if (!payload || payload.accountId !== actor.accountId || payload.state !== "active" || payload.hash !== args.sha256) throw new Error("PORTABLE_PAYLOAD_INVALID");
    const at = Date.now();
    const cloud = await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", work._id).eq("kind", "cloud")).first();
    if (cloud)
      await patchReplica(ctx.db, cloud._id, {
        payloadRef: args.payloadRef, baseRevision: cloud.revision, revision: args.sha256, contentHash: args.sha256,
        projectionBasePayloadRef: args.payloadRef, projectionBaseRevision: args.sha256, projectionBaseContentHash: args.sha256,
        state: "current", lastVerifiedAt: at, updatedAt: at,
      });
    await ctx.db.patch(work._id, {
      contentHash: args.sha256, updatedAt: at,
      summary: `${Math.round(args.size).toLocaleString()} bytes · ${work.nativeFormat ?? "file"}`,
    });
    await syncSourceNodes(ctx, "work", work._id, work.title);
    await rememberFingerprint(ctx, { accountId: actor.accountId, workId: work._id, sha256: args.sha256, size: args.size });
    if (args.version) await ctx.db.patch(row._id, { version: args.version.slice(0, 200) });
    return { workId: work._id };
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
