import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { defaultNickname } from "./connectionsShared";
import { retireOnlineRoute } from "./sourceRoutes";
import { askPlace } from "./sourcePlaces";
import { findPrimaryNode } from "./orgTreeShared";
import { sendWalk } from "./sourceMountsShared";
import { freshWalk } from "./sourceWalkState";
import { internal } from "./_generated/api";
import {
  FORMER_ROUTE_MS, attachComputerRoute, findSameFile, routesOf, sourceRoot, writerOf, type SourceRoutes,
} from "./sourcesShared";

/*
 * Sources and routes (docs/workspace/02-sync.md, "Sources and routes"): what
 * Connections and a folder's details show of where things come from, and the
 * person's own changes to it: which route writes, switching account, and
 * switching back. The bookkeeping is in sourcesShared.ts.
 */

type Reader = Pick<QueryCtx, "db">;

async function actorOf(ctx: Parameters<typeof getAuthenticatedActor>[0]) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return actor;
}

async function ownSource(ctx: Reader, id: Id<"sources">, accountId: Id<"accounts">) {
  const source = await ctx.db.get(id);
  if (!source || source.accountId !== accountId) throw new Error("SOURCE_NOT_FOUND");
  return source;
}

const accountName = (connection: Doc<"cloudConnections">) =>
  connection.nickname ?? defaultNickname(connection.provider, connection.email, connection.label);

/** A source as Connections and Details show it: its routes, which one writes, and the ones to switch back to. */
async function describe(ctx: Reader, source: Doc<"sources">, routes: SourceRoutes) {
  const connections = new Map<string, Doc<"cloudConnections"> | null>();
  for (const mount of [...routes.online, ...routes.former])
    if (!connections.has(mount.connectionId)) connections.set(mount.connectionId, await ctx.db.get(mount.connectionId));
  const devices = new Map<string, Doc<"bridgeDevices"> | null>();
  for (const mount of routes.computer)
    if (!devices.has(mount.deviceId)) devices.set(mount.deviceId, await ctx.db.get(mount.deviceId));
  const live = new Set<string>([...routes.liveOnline, ...routes.liveComputer].map((route) => route._id));
  const root = await sourceRoot(ctx, source);
  const writer = writerOf(source, routes);
  return {
    sourceId: source._id,
    title: root?.name ?? source.title,
    rootNodeId: root?._id ?? null,
    writer,
    /** Both kinds of route are there, so which one writes is a choice. */
    canChooseWriter: routes.liveOnline.length > 0 && routes.liveComputer.length > 0,
    writerChosen: source.writerChosenAt !== undefined,
    /** Where it is in a cloud drive is known: the same folder can be found online to sync through an account. */
    inDrive: Boolean(source.placeKey || source.driveKey),
    writerNote: source.writerNote ?? null,
    writerChangedAt: source.writerChangedAt ?? null,
    online: routes.online.map((mount) => {
      const connection = connections.get(mount.connectionId) ?? null;
      return {
        sourceMountId: mount._id, provider: mount.provider, connectionId: mount.connectionId,
        account: connection ? accountName(connection) : mount.formerAccount?.label ?? "An account",
        live: live.has(mount._id), state: mount.state, files: mount.fileCount, folders: mount.folderCount,
        walking: mount.walk !== undefined, walkError: mount.walkError ?? null, walkNote: mount.walkNote ?? null,
        writes: writer === "online" && live.has(mount._id),
      };
    }),
    computers: routes.computer.map((mount) => {
      const device = devices.get(mount.deviceId) ?? null;
      return {
        mountId: mount._id, deviceId: mount.deviceId, device: device?.name ?? "A computer", folder: mount.rootLabel,
        live: live.has(mount._id), files: mount.fileCount, writes: writer === "computer" && live.has(mount._id),
      };
    }),
    former: routes.former.map((mount) => {
      const connection = connections.get(mount.connectionId) ?? null;
      return {
        sourceMountId: mount._id, provider: mount.provider,
        account: connection ? accountName(connection) : mount.formerAccount?.label ?? "An account",
        retiredAt: mount.retiredAt!,
        /** Its account is connected: switching back is one press. */
        canSwitchBack: connection?.state === "active",
        until: mount.retiredAt! + FORMER_ROUTE_MS,
      };
    }),
  };
}

export type SourceView = Awaited<ReturnType<typeof describe>>;

/** Every source of the person's, with its routes: Connections' "What syncs". */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const sources = await ctx.db.query("sources").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(200);
    const views = [];
    for (const source of sources) {
      const routes = await routesOf(ctx, source._id);
      if (!routes.online.length && !routes.computer.length && !routes.former.length) continue;
      views.push(await describe(ctx, source, routes));
    }
    return views;
  },
});

/**
 * Where a folder or work in the Library came from: the source it is in, the
 * path inside it, and its own links (an artifact's account and file, its copy
 * on a computer). Null when it came from nowhere but Spectra. A folder or
 * file moved out of its synced folder still knows its source: by the synced
 * folder it is (syncedFolders, `orgNodes.bridgeFolder`) or its file's link.
 */
async function originOf(ctx: Reader, accountId: Id<"accounts">, node: Doc<"orgNodes">) {
  // Up from the node to the folder a source fills, keeping the folders on the way.
  const chain: Doc<"orgNodes">[] = [];
  let source: Doc<"sources"> | null = null;
  let current: Doc<"orgNodes"> | null = node;
  for (let hops = 0; current && hops < 16; hops++) {
    const here: Doc<"sources"> | null = await ctx.db.query("sources").withIndex("by_root_node", (q) => q.eq("rootNodeId", current!._id)).first();
    if (here && here.accountId === accountId) {
      source = here;
      break;
    }
    chain.unshift(current);
    current = current.parentId ? await ctx.db.get(current.parentId) : null;
  }
  let path = source ? chain.filter((step) => step.kind === "folder").map((step) => step.name) : [];
  let moved = false;
  const workId = node.kind === "work" && node.sourceId ? ctx.db.normalizeId("spectraArtifacts", node.sourceId) : null;
  const [bindings, locals] = workId ? await Promise.all([
    ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(10),
    ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "local")).take(10),
  ]) : [[], []];

  // Moved out of its synced folder: the nearest synced folder on the way up says which source.
  if (!source) {
    for (let index = chain.length - 1; index >= 0 && !source; index--) {
      const step = chain[index]!;
      if (step.kind !== "folder") continue;
      const below = chain.slice(index + 1).filter((entry) => entry.kind === "folder").map((entry) => entry.name);
      const online = await ctx.db.query("syncedFolders").withIndex("by_node", (q) => q.eq("nodeId", step._id)).first();
      const onlineMount = online && online.accountId === accountId ? await ctx.db.get(online.sourceMountId) : null;
      const bridgeMount = !onlineMount && step.bridgeFolder ? await ctx.db.get(step.bridgeFolder.mountId) : null;
      const sourceId = onlineMount?.sourceId ?? bridgeMount?.sourceId;
      const found = sourceId ? await ctx.db.get(sourceId) : null;
      if (!found || found.accountId !== accountId) continue;
      source = found;
      moved = true;
      const at = online ? online.path.split("/").slice(1) : (step.bridgeFolder?.path ?? "").split("/").filter(Boolean);
      path = [...at, ...below];
    }
    // A file of a synced folder, moved on its own.
    for (const binding of bindings) {
      if (source || !binding.sourceMountId) continue;
      const mount = await ctx.db.get(binding.sourceMountId);
      const found = mount?.sourceId ? await ctx.db.get(mount.sourceId) : null;
      if (found && found.accountId === accountId) {
        source = found;
        moved = true;
        path = [];
      }
    }
  }

  const links = [];
  for (const binding of bindings) {
    const connection = await ctx.db.get(binding.connectionId);
    links.push({
      provider: binding.provider, connectionId: binding.connectionId, account: connection ? accountName(connection) : "An account",
      title: binding.externalTitle ?? null, url: binding.externalUrl ?? null, state: binding.state,
    });
  }
  const copies = [];
  for (const replica of locals) {
    const device = replica.deviceId ? await ctx.db.get(replica.deviceId) : null;
    const mount = replica.mountId ? await ctx.db.get(replica.mountId) : null;
    copies.push({ device: device?.name ?? "A computer", deviceId: replica.deviceId ?? null, path: [mount?.rootLabel, replica.relativePath].filter(Boolean).join("/"), state: replica.state });
  }
  if (!source && !links.length && !copies.length) return null;
  return {
    source: source ? await describe(ctx, source, await routesOf(ctx, source._id)) : null,
    /** The folders below the source's folder, down to this one. */
    path,
    /** It sits elsewhere in the Library than its source's folder. */
    moved,
    links,
    copies,
  };
}

export type NodeOrigin = NonNullable<Awaited<ReturnType<typeof originOf>>>;

/**
 * What finds a source's folder in an account (the connector routes' "switch"):
 * the names it goes by and where it is in its drive. The account's own copy
 * of the folder is the one with the same name and place.
 */
export const placeOf = query({
  args: { sourceId: v.id("sources") },
  handler: async (ctx, { sourceId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const source = await ctx.db.get(sourceId);
    if (!source || source.accountId !== actor.accountId) return null;
    const routes = await routesOf(ctx, source._id);
    const root = await sourceRoot(ctx, source);
    const names = [...new Set([
      ...routes.computer.map((mount) => mount.rootLabel), ...routes.online.map((mount) => mount.rootTitle),
      ...routes.former.map((mount) => mount.rootTitle), source.title, root?.name,
    ].flatMap((name) => (name?.trim() ? [name.trim()] : [])))].slice(0, 4);
    return {
      title: root?.name ?? source.title, names,
      ...(source.placeKey ? { placeKey: source.placeKey } : {}), ...(source.driveKey ? { driveKey: source.driveKey } : {}),
      /** The accounts it already syncs through: switching to one of them is no switch. */
      connections: routes.online.map((mount) => mount.connectionId),
    };
  },
});

export const forNode = query({
  args: { nodeId: v.id("orgNodes") },
  handler: async (ctx, { nodeId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const node = await ctx.db.get(nodeId);
    if (!node || node.accountId !== actor.accountId || node.deletedAt !== undefined) return null;
    return originOf(ctx, actor.accountId, node);
  },
});

/** The same for an open artifact, found by its work. */
export const forWork = query({
  args: { workId: v.string() },
  handler: async (ctx, { workId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const node = await findPrimaryNode(ctx, actor.accountId, "work", workId);
    if (!node || node.deletedAt !== undefined) return null;
    return originOf(ctx, actor.accountId, node);
  },
});

/** The person picks which route writes while both are there. */
export const chooseWriter = mutation({
  args: { sourceId: v.id("sources"), writer: v.union(v.literal("online"), v.literal("computer")) },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const source = await ownSource(ctx, args.sourceId, actor.accountId);
    const routes = await routesOf(ctx, source._id);
    if (!(args.writer === "online" ? routes.liveOnline : routes.liveComputer).length) throw new Error("ROUTE_UNAVAILABLE");
    const at = Date.now();
    // Writes already on their way finish; every new one goes the chosen way.
    await ctx.db.patch(source._id, { writer: args.writer, writerChosenAt: at, writerNote: "chosen", writerChangedAt: at, updatedAt: at });
    return { writer: args.writer };
  },
});

/**
 * Switch back to an account used before for this source. Its folder is
 * walked again; each file there finds the work it was (by its bytes, or its
 * name where it was), so nothing comes in twice and every work keeps its
 * history, comments and place. The account in use steps back the same way.
 */
export const switchBack = mutation({
  args: { sourceId: v.id("sources"), sourceMountId: v.id("sourceMounts") },
  handler: async (ctx, args) => {
    const actor = await actorOf(ctx);
    const source = await ownSource(ctx, args.sourceId, actor.accountId);
    const mount = await ctx.db.get(args.sourceMountId);
    if (!mount || mount.accountId !== actor.accountId || mount.sourceId !== source._id) throw new Error("SOURCE_ROUTE_NOT_FOUND");
    const connection = await ctx.db.get(mount.connectionId);
    if (!connection || connection.state !== "active" || connection.errorCode === "DISCONNECTING")
      throw new Error(`CONNECTION_NOT_FOUND: Sign in to ${mount.formerAccount?.label ?? "that account"} again first.`);
    const routes = await routesOf(ctx, source._id);
    for (const route of routes.online) if (route._id !== mount._id) await retireOnlineRoute(ctx, route);
    const root = await sourceRoot(ctx, source);
    const at = Date.now();
    const rootNodeId = root?._id ?? mount.rootNodeId;
    await ctx.db.patch(mount._id, {
      state: "active", retiredAt: undefined, formerAccount: undefined, rootNodeId, walkError: undefined, walkNote: undefined,
      walk: { state: freshWalk(mount.rootExternalId, rootNodeId, mount.rootTitle, at), failures: 0, updatedAt: at },
      updatedAt: at,
    });
    await ctx.db.patch(source._id, { writer: "online", writerNote: "switched", writerChangedAt: at, updatedAt: at });
    await sendWalk(ctx, mount);
    return { sourceMountId: mount._id };
  },
});

/**
 * Before an online route brings a file in: whether Spectra has it already
 * (sourcesShared.ts `findSameFile`). The connector routes ask this with the
 * file's bytes hashed.
 */
export const sameFile = query({
  args: {
    provider: v.union(v.literal("notion"), v.literal("google"), v.literal("microsoft")),
    sourceMountId: v.optional(v.id("sourceMounts")),
    parentNodeId: v.optional(v.string()),
    title: v.string(),
    sha256: v.optional(v.string()),
    want: v.union(v.literal("work"), v.literal("resource")),
    blueprint: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const mount = args.sourceMountId ? await ctx.db.get(args.sourceMountId) : null;
    if (mount && mount.accountId !== actor.accountId) return null;
    const parentNodeId = args.parentNodeId ? ctx.db.normalizeId("orgNodes", args.parentNodeId) : null;
    return findSameFile(ctx, {
      accountId: actor.accountId, provider: args.provider, mount, parentNodeId,
      title: args.title.trim().slice(0, 300), sha256: args.sha256?.toLowerCase(), want: args.want,
      ...(args.blueprint ? { blueprint: args.blueprint } : {}),
    });
  },
});

/**
 * Gives every synced folder made before sources its source, a page at a time:
 * a computer's folders first (twins and the same place in a drive share one),
 * then online ones (joining a computer's at the same place when the folder
 * had told where it is). Safe to run again; it stops when nothing is left.
 */
export const backfill = internalMutation({
  args: { cursor: v.optional(v.string()), phase: v.optional(v.union(v.literal("computer"), v.literal("online"))) },
  handler: async (ctx, args) => {
    const phase = args.phase ?? "computer";
    if (phase === "computer") {
      const page = await ctx.db.query("bridgeMounts").paginate({ numItems: 100, cursor: args.cursor ?? null });
      let attached = 0;
      for (const mount of page.page) {
        if (mount.sourceId || mount.selectedFile || mount.state === "revoked") continue;
        await attachComputerRoute(ctx, mount);
        attached += 1;
      }
      const next = { phase: page.isDone ? ("online" as const) : phase, ...(page.isDone ? {} : { cursor: page.continueCursor }) };
      // Pages until the table ends, then the online ones; each page once.
      await ctx.scheduler.runAfter(0, internal.sources.backfill, next);
      return { phase, attached, done: false };
    }
    const page = await ctx.db.query("sourceMounts").paginate({ numItems: 100, cursor: args.cursor ?? null });
    let attached = 0;
    let asked = 0;
    for (const mount of page.page) {
      if (!mount.sourceId) {
        const at = Date.now();
        const sourceId = await ctx.db.insert("sources", {
          accountId: mount.accountId, title: mount.rootTitle, rootNodeId: mount.rootNodeId, writer: "online", createdAt: at, updatedAt: at,
        });
        await ctx.db.patch(mount._id, { sourceId });
        attached += 1;
      }
      // A OneDrive folder from before place keys: Microsoft says where it is, a second apart (sourcePlaces.ts).
      if (await askPlace(ctx, (await ctx.db.get(mount._id))!, asked * 1_000)) asked += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.sources.backfill, { phase, cursor: page.continueCursor });
    return { phase, attached, done: page.isDone };
  },
});
