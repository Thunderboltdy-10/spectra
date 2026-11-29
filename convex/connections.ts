import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { getAuthenticatedAccount } from "./identityShared";
import { findPrimaryNode } from "./orgTreeShared";

/*
 * Every connection in one shape (docs/workspace/03-connections.md, "One
 * shape"): a computer with Spectra for desktop and an account with files
 * (Notion, Google) read the same way, so the Library's Connected section, a
 * source's view and, later, the Connections page never special-case a kind.
 *
 * State is one of the six (src/features/spectra/sync/states.ts). A computer
 * that hasn't reported for a while is Waiting, not broken: it is off.
 */

/** A computer counts as on when it reported within this window (devices-model.ts DEVICE_ONLINE_MS). */
const DEVICE_ONLINE_MS = 20 * 60_000;
export const CONNECTIONS_READ = { devices: 20, mounts: 100, accounts: 20 } as const;
export const SOURCE_READ = { items: 60, fresh: 30 } as const;

/** Connections are the person's own, school or not. */
async function me(ctx: QueryCtx) {
  if (!(await ctx.auth.getUserIdentity())) return null;
  const account = await getAuthenticatedAccount(ctx);
  return account ? { accountId: account._id } : null;
}

type SourceKind = "computer" | "notion" | "google";
type State = "synced" | "syncing" | "waiting" | "needs-you" | "paused" | "no-access";
type Cue = { state: State; why?: string };

function deviceCue(device: Doc<"bridgeDevices">, now: number): Cue {
  if (now - device.lastSeenAt >= DEVICE_ONLINE_MS) return { state: "waiting", why: `${device.name} is off.` };
  if (device.health?.paused) return { state: "paused" };
  if (device.health?.problem) return { state: "needs-you", why: "Something on this computer needs a look." };
  return { state: "synced" };
}

function accountCue(connection: Doc<"cloudConnections">): Cue {
  if (connection.state !== "active") return { state: "no-access", why: "Sign in again to keep syncing." };
  if (connection.errorCode) return { state: "needs-you", why: "Spectra couldn't reach it last time." };
  return { state: "synced" };
}

function accountGlyph(provider: Doc<"cloudConnections">["provider"]) {
  return provider === "google" ? "drive" : "notion";
}

async function loadSources(ctx: QueryCtx, accountId: Id<"accounts">) {
  const [devices, mounts, accounts] = await Promise.all([
    ctx.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active")).take(CONNECTIONS_READ.devices),
    ctx.db.query("bridgeMounts").withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active")).take(CONNECTIONS_READ.mounts),
    ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(CONNECTIONS_READ.accounts),
  ]);
  return { devices, mounts, accounts };
}

/**
 * The Library's Connected section: each computer and each account with files,
 * with its state, and the synced folders' Library roots so a folder row can
 * look like a synced folder. Three bounded reads.
 */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const actor = await me(ctx);
    if (!actor) return { sources: [], syncedRoots: [] };
    const now = Date.now();
    const { devices, mounts, accounts } = await loadSources(ctx, actor.accountId);
    const deviceById = new Map(devices.map((device) => [String(device._id), device]));
    const sources = [
      ...devices.map((device) => {
        const own = mounts.filter((mount) => mount.deviceId === device._id);
        return {
          key: `computer:${device._id}`,
          kind: "computer" as SourceKind,
          glyph: "computer" as const,
          name: device.name,
          ...deviceCue(device, now),
          folders: own.filter((mount) => !mount.selectedFile).length,
          files: own.reduce((sum, mount) => sum + mount.fileCount, 0),
        };
      }),
      ...accounts
        .filter((connection) => connection.state === "active" || connection.errorCode)
        .map((connection) => ({
          key: `cloud:${connection._id}`,
          kind: connection.provider as SourceKind,
          glyph: accountGlyph(connection.provider),
          name: connection.label,
          ...accountCue(connection),
          folders: 0,
          files: 0,
        })),
    ];
    const syncedRoots = mounts.flatMap((mount) => {
      const device = deviceById.get(String(mount.deviceId));
      if (!device || mount.selectedFile || !mount.rootOrgNodeId) return [];
      return [{ nodeId: String(mount.rootOrgNodeId), sourceKey: `computer:${device._id}`, ...deviceCue(device, now) }];
    });
    return { sources, syncedRoots };
  },
});

type PlaceGroup = { placeId: string | null; placeName: string; items: { nodeId: string; name: string; workId: string }[] };

async function groupByPlace(ctx: QueryCtx, accountId: Id<"accounts">, workIds: string[]) {
  const groups = new Map<string, PlaceGroup>();
  const names = new Map<string, string>();
  for (const workId of workIds) {
    const node = await findPrimaryNode(ctx, accountId, "work", workId);
    if (!node || node.deletedAt !== undefined) continue;
    const placeKey = node.parentId ? String(node.parentId) : "root";
    if (!names.has(placeKey)) {
      const parent = node.parentId ? await ctx.db.get(node.parentId) : null;
      names.set(placeKey, parent && parent.deletedAt === undefined ? parent.name : "Library");
    }
    const group = groups.get(placeKey) ?? { placeId: node.parentId ? String(node.parentId) : null, placeName: names.get(placeKey)!, items: [] };
    group.items.push({ nodeId: String(node._id), name: node.name, workId });
    groups.set(placeKey, group);
  }
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length);
}

/**
 * One source's view (01, "A connected source's view"): its synced folders and
 * where each sits, what of it is in the Library grouped by place, and what
 * Spectra has seen there but not added. Bounded by SOURCE_READ.
 */
export const source = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const actor = await me(ctx);
    if (!actor) return null;
    const now = Date.now();
    const [kind, rawId] = key.split(":");
    if (kind === "computer") {
      const deviceId = ctx.db.normalizeId("bridgeDevices", rawId ?? "");
      const device = deviceId ? await ctx.db.get(deviceId) : null;
      if (!device || device.accountId !== actor.accountId || device.state !== "active") return null;
      const mounts = await ctx.db.query("bridgeMounts").withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "active")).take(CONNECTIONS_READ.mounts);
      const folders = [];
      for (const mount of mounts.filter((row) => !row.selectedFile && row.rootOrgNodeId)) {
        const node = await ctx.db.get(mount.rootOrgNodeId!);
        if (!node || node.deletedAt !== undefined) continue;
        const parent = node.parentId ? await ctx.db.get(node.parentId) : null;
        folders.push({ id: String(mount._id), nodeId: String(node._id), name: node.name, place: parent && parent.deletedAt === undefined ? parent.name : "Library", files: mount.fileCount });
      }
      const replicas = await ctx.db.query("workReplicas").withIndex("by_device_resource", (q) => q.eq("deviceId", device._id)).take(SOURCE_READ.items);
      const fresh = [];
      for (const mount of mounts) {
        if (fresh.length >= SOURCE_READ.fresh) break;
        const pending = await ctx.db.query("syncDiscoveryRequests").withIndex("by_mount_state", (q) => q.eq("mountId", mount._id).eq("state", "pending")).take(SOURCE_READ.fresh - fresh.length);
        for (const request of pending)
          fresh.push({ id: String(request._id), name: request.relativePath.split("/").pop() || request.relativePath, where: mount.rootLabel });
      }
      return {
        key,
        kind: "computer" as SourceKind,
        glyph: "computer" as const,
        name: device.name,
        ...deviceCue(device, now),
        manage: "/devices",
        folders,
        library: await groupByPlace(ctx, actor.accountId, [...new Set(replicas.filter((replica) => replica.kind === "local").map((replica) => String(replica.workId)))]),
        more: replicas.length >= SOURCE_READ.items,
        fresh,
        linked: [] as { externalId: string; workId: string }[],
      };
    }
    if (kind === "cloud") {
      const connectionId = ctx.db.normalizeId("cloudConnections", rawId ?? "");
      const connection = connectionId ? await ctx.db.get(connectionId) : null;
      if (!connection || connection.accountId !== actor.accountId) return null;
      const bindings = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(SOURCE_READ.items);
      return {
        key,
        kind: connection.provider as SourceKind,
        glyph: accountGlyph(connection.provider),
        name: connection.label,
        ...accountCue(connection),
        manage: "/profile/connections",
        folders: [],
        library: await groupByPlace(ctx, actor.accountId, [...new Set(bindings.map((binding) => String(binding.workId)))]),
        more: bindings.length >= SOURCE_READ.items,
        fresh: [],
        // What already syncs, so the Add sheet shows where it is instead of adding it twice.
        linked: bindings.map((binding) => ({ externalId: binding.externalId, workId: String(binding.workId) })),
      };
    }
    return null;
  },
});
