import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { defaultNickname } from "./connectionsShared";
import { query } from "./functions";
import { getAuthenticatedActor } from "./identityShared";
import { folderByNames, onlineInside, placeOf, sourceAround } from "./nestedSources";
import { MOUNT_READ } from "./sourceMountsShared";
import { routesOf, sourceAtPlace, sourceRoot } from "./sourcesShared";
import type { AddPlanItem, PlanFolder, SyncedBy } from "../shared/add-plan";

/*
 * What adding something would come to, before it is added
 * (docs/workspace/02-sync.md, "Before you add"): whether it is already here,
 * inside something that syncs, around something that does, or the same folder a
 * computer brings in. Only reads; the sync itself sorts each of these out
 * whatever order they come in (nestedSources.ts), so this says it, no more.
 */

type Reader = Pick<QueryCtx, "db">;

async function folderRead(ctx: Reader, node: Doc<"orgNodes">): Promise<PlanFolder> {
  const parent = node.parentId ? await ctx.db.get(node.parentId) : null;
  return { nodeId: node._id, name: node.name, place: parent?.name ?? null, ...(parent ? { placeId: parent._id } : {}) };
}

/** How a source reaches Spectra now: a computer first, since that is what an online folder could double. */
async function carriedBy(ctx: Reader, sourceId: Id<"sources">, except?: Id<"cloudConnections">): Promise<SyncedBy | null> {
  const routes = await routesOf(ctx, sourceId);
  const [computer] = routes.liveComputer;
  if (computer) return { kind: "computer", name: (await ctx.db.get(computer.deviceId))?.name ?? "your computer" };
  const online = routes.liveOnline.find((route) => route.connectionId !== except);
  const connection = online ? await ctx.db.get(online.connectionId) : null;
  return connection ? { kind: "account", name: connection.nickname ?? defaultNickname(connection.provider, connection.email, connection.label) } : null;
}

const vPlace = { placeKey: v.optional(v.string()), driveKey: v.optional(v.string()) };

export const look = query({
  args: {
    connectionId: v.string(),
    items: v.array(v.object({
      externalId: v.string(),
      name: v.string(),
      folder: v.boolean(),
      ...vPlace,
      above: v.optional(v.array(v.object({ ...vPlace, rest: v.array(v.string()) }))),
      /** Folders inside it that could be one a computer syncs. */
      holds: v.optional(v.array(v.object(vPlace))),
    })),
  },
  handler: async (ctx, args): Promise<AddPlanItem[]> => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const connectionId = ctx.db.normalizeId("cloudConnections", args.connectionId);
    const connection = connectionId ? await ctx.db.get(connectionId) : null;
    if (!connection || connection.accountId !== actor.accountId) return [];
    const mounts = (await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).take(MOUNT_READ.mounts))
      .filter((mount) => mount.connectionId === connection._id && mount.state !== "stopped" && mount.retiredAt === undefined);
    const live = async (id: Id<"orgNodes"> | undefined) => {
      const node = id ? await ctx.db.get(id) : null;
      return node && node.deletedAt === undefined ? node : null;
    };
    const external = (raw: string) => (connection.provider === "notion" ? raw.replace(/-/g, "").toLowerCase() : raw);

    const one = async (item: (typeof args.items)[number]): Promise<AddPlanItem> => {
      const base = { externalId: item.externalId, name: item.name, folder: item.folder };
      const id = external(item.externalId);
      const place = placeOf(item);
      if (item.folder) {
        const same = mounts.find((mount) => mount.rootExternalId === id);
        const sameRoot = await live(same?.rootNodeId);
        if (sameRoot) return { ...base, state: "here", at: await folderRead(ctx, sameRoot) };
        for (const mount of mounts) {
          const row = await ctx.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", mount._id).eq("externalId", id)).first();
          const node = await live(row?.nodeId);
          if (node) return { ...base, state: "here", at: await folderRead(ctx, node), within: mount.rootTitle };
        }
        const twin = await sourceAtPlace(ctx, actor.accountId, place);
        const twinRoot = await sourceRoot(ctx, twin);
        const by = twin && twinRoot ? await carriedBy(ctx, twin._id) : null;
        if (twinRoot && by) return { ...base, state: "joins", at: await folderRead(ctx, twinRoot), by };
      } else {
        const binding = await ctx.db.query("cloudBindings").withIndex("by_connection_external", (q) => q.eq("connectionId", connection._id).eq("externalId", id)).first();
        if (binding) return { ...base, state: "here", workId: binding.workId };
      }
      const around = item.above?.length ? await sourceAround(ctx, actor.accountId, item.above) : null;
      const aroundBy = around ? await carriedBy(ctx, around.source._id) : null;
      if (around && aroundBy) {
        if (item.folder) return { ...base, state: "inside", at: await folderRead(ctx, around.folder ?? around.root), within: around.root.name, by: aroundBy };
        // A file: the folder it is in there, and the work it already is.
        const names = item.above!.find((entry) => entry.rest.length && sameKeys(entry, around.source))?.rest.slice(0, -1) ?? [];
        const folder = await folderByNames(ctx, actor.accountId, around.root._id, names);
        const title = item.name.replace(/\.[^.]+$/, "").trim();
        const node = folder ? await ctx.db.query("orgNodes")
          .withIndex("by_account_parent_live_name", (q) => q.eq("accountId", actor.accountId).eq("parentId", folder._id).eq("deletedAt", undefined).eq("name", title))
          .filter((q) => q.eq(q.field("kind"), "work")).first() : null;
        if (node) return { ...base, state: "here", at: await folderRead(ctx, folder!), within: around.root.name, by: aroundBy, ...(node.sourceId ? { workId: node.sourceId } : {}) };
      }
      // What it holds that is here already, by whichever way it came.
      const holds: Array<PlanFolder & { by: SyncedBy | null }> = [];
      if (item.folder) {
        for (const mount of await onlineInside(ctx, actor.accountId, place)) {
          const node = await live(mount.rootNodeId);
          if (node) holds.push({ ...(await folderRead(ctx, node)), by: null });
        }
        for (const inner of (item.holds ?? []).slice(0, 20)) {
          const source = await sourceAtPlace(ctx, actor.accountId, placeOf(inner));
          const node = await sourceRoot(ctx, source);
          if (source && node && !holds.some((entry) => entry.nodeId === node._id)) holds.push({ ...(await folderRead(ctx, node)), by: await carriedBy(ctx, source._id) });
        }
      }
      return { ...base, state: "new", ...(holds.length ? { holds } : {}) };
    };
    return Promise.all(args.items.slice(0, 25).map(one));
  },
});

function sameKeys(place: { placeKey?: string; driveKey?: string }, source: Doc<"sources">) {
  return Boolean((place.driveKey && place.driveKey === source.driveKey) || (place.placeKey && place.placeKey === source.placeKey));
}

/** The folders computers sync from inside a cloud drive, by name: what a folder about to be added is searched for. */
export const computerFolders = query({
  args: {},
  handler: async (ctx): Promise<Array<{ name: string; placeKey?: string; driveKey?: string }>> => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const mounts = await ctx.db.query("bridgeMounts").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active")).take(60);
    return mounts.filter((mount) => !mount.selectedFile && !mount.provider && (mount.cloudKey || mount.driveKey))
      .map((mount) => ({ name: mount.rootLabel, ...(mount.cloudKey ? { placeKey: mount.cloudKey } : {}), ...(mount.driveKey ? { driveKey: mount.driveKey } : {}) }));
  },
});
