import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { getAuthenticatedAccount } from "./identityShared";
import { findPrimaryNode } from "./orgTreeShared";
import { defaultNickname } from "./connectionsShared";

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

/** The tenant every personal Microsoft account signs in to. */
const PERSONAL_MICROSOFT = "9188040d-6c67-4c5b-b112-36a304b66dad";
type SourceKind = "computer" | "notion" | "google" | "microsoft";
type State = "synced" | "syncing" | "waiting" | "needs-you" | "paused" | "no-access";
type Cue = { state: State; why?: string };

function deviceCue(device: Doc<"bridgeDevices">, now: number, owed = false): Cue {
  if (now - device.lastSeenAt >= DEVICE_ONLINE_MS) {
    // How long it has been quiet, so an old silence doesn't read like a short wait.
    const days = Math.floor((now - device.lastSeenAt) / 86_400_000);
    const since = days >= 2 ? ` for ${days} days` : days === 1 ? " since yesterday" : "";
    return { state: "waiting", why: `${device.name} has been off${since}, or Spectra for desktop is closed there. Its folders catch up when it's back.` };
  }
  if (device.health?.paused) return { state: "paused" };
  // A folder there waiting for its next try is on its way, not broken (newer Spectra for desktop says so).
  if (device.health?.problem === "folder-waiting")
    return { state: "waiting", why: `${device.health.problemFolder ?? "A folder"} waits for its next try on ${device.name}.` };
  if (device.health?.problem) return { state: "needs-you", why: "Something on this computer needs a look." };
  // Spectra still owes it changes: it isn't in step until they land.
  if (owed) return { state: "waiting", why: `Changes are waiting to reach ${device.name}.` };
  return { state: "synced" };
}

/** Whether changes made in Spectra still wait to be written on this computer. One indexed read. */
async function owesDevice(ctx: QueryCtx, deviceId: Id<"bridgeDevices">) {
  return Boolean(await ctx.db.query("bridgeWriteRequests").withIndex("by_device_state_retry", (q) => q.eq("deviceId", deviceId).eq("state", "pending")).first());
}

function accountCue(connection: Doc<"cloudConnections">): Cue {
  if (connection.state !== "active") return { state: "no-access", why: "Sign in again to keep syncing." };
  if (connection.errorCode) return { state: "needs-you", why: "Spectra couldn't reach it last time." };
  return { state: "synced" };
}

function accountGlyph(provider: Doc<"cloudConnections">["provider"]) {
  return provider === "google" ? "google" : provider === "microsoft" ? "microsoft" : "notion";
}

async function loadSources(ctx: QueryCtx, accountId: Id<"accounts">) {
  const [devices, mounts, accounts, cloudMounts] = await Promise.all([
    ctx.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active")).take(CONNECTIONS_READ.devices),
    ctx.db.query("bridgeMounts").withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active")).take(CONNECTIONS_READ.mounts),
    ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(CONNECTIONS_READ.accounts),
    ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(CONNECTIONS_READ.mounts),
  ]);
  return { devices, mounts, accounts, cloudMounts };
}

export type SyncedFolder = {
  /** The mount's id: a computer's folder or a cloud account's. */
  id: string;
  sourceKey: string;
  kind: SourceKind;
  nodeId: string;
  files: number;
  folders: number;
} & Cue;

/**
 * Every synced folder in one shape (02-sync.md, "Where the data lives"), from
 * computers (`bridgeMounts`) and cloud accounts (`sourceMounts`) alike, so no
 * page knows which table a folder lives in.
 */
function syncedFoldersOf(sources: Awaited<ReturnType<typeof loadSources>>, now: number): SyncedFolder[] {
  const deviceById = new Map(sources.devices.map((device) => [String(device._id), device]));
  const accountById = new Map(sources.accounts.map((connection) => [String(connection._id), connection]));
  return [
    ...sources.mounts.flatMap((mount) => {
      const device = deviceById.get(String(mount.deviceId));
      if (!device || mount.selectedFile || !mount.rootOrgNodeId) return [];
      return [{
        id: String(mount._id), sourceKey: `computer:${device._id}`, kind: "computer" as SourceKind, nodeId: String(mount.rootOrgNodeId),
        files: mount.fileCount, folders: 0, ...deviceCue(device, now),
      }];
    }),
    ...sources.cloudMounts.flatMap((mount) => {
      const connection = accountById.get(String(mount.connectionId));
      if (!connection || mount.state === "stopped") return [];
      const cue: Cue = mount.state === "paused" ? { state: "paused" } : accountCue(connection);
      return [{
        id: String(mount._id), sourceKey: `cloud:${connection._id}`, kind: connection.provider as SourceKind, nodeId: String(mount.rootNodeId),
        files: mount.fileCount, folders: mount.folderCount, ...cue,
      }];
    }),
  ];
}

/** The synced folders alone, for a page that only needs to know which folders sync. */
export const syncedFolders = query({
  args: {},
  handler: async (ctx) => {
    const actor = await me(ctx);
    if (!actor) return [];
    return syncedFoldersOf(await loadSources(ctx, actor.accountId), Date.now());
  },
});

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
    const loaded = await loadSources(ctx, actor.accountId);
    const { devices, mounts, accounts } = loaded;
    const synced = syncedFoldersOf(loaded, now);
    const owed = await Promise.all(devices.map((device) => owesDevice(ctx, device._id)));
    const sources = [
      ...devices.map((device, index) => {
        const own = mounts.filter((mount) => mount.deviceId === device._id);
        return {
          key: `computer:${device._id}`,
          kind: "computer" as SourceKind,
          glyph: "computer" as const,
          name: device.name,
          ...deviceCue(device, now, owed[index]),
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
          name: connection.nickname ?? defaultNickname(connection.provider, connection.email, connection.label),
          ...(connection.colour ? { colour: connection.colour } : {}),
          // Whose OneDrive it is: on a computer, the same drive's folder is left to this account.
          ...(connection.provider === "microsoft" ? { personal: connection.externalId.startsWith(`${PERSONAL_MICROSOFT}!`) } : {}),
          ...accountCue(connection),
          folders: synced.filter((folder) => folder.sourceKey === `cloud:${connection._id}`).length,
          files: synced.filter((folder) => folder.sourceKey === `cloud:${connection._id}`).reduce((sum, folder) => sum + folder.files, 0),
        })),
    ];
    const syncedRoots = synced.map((folder) => ({ nodeId: folder.nodeId, sourceKey: folder.sourceKey, state: folder.state, ...(folder.why ? { why: folder.why } : {}) }));
    return { sources, syncedRoots };
  },
});

/** A source's synced folders with where each sits in the Library. */
async function placedFolders(ctx: QueryCtx, folders: SyncedFolder[]) {
  const placed = [];
  for (const folder of folders) {
    const node = await ctx.db.get(ctx.db.normalizeId("orgNodes", folder.nodeId)!);
    if (!node || node.deletedAt !== undefined) continue;
    const parent = node.parentId ? await ctx.db.get(node.parentId) : null;
    placed.push({ id: folder.id, nodeId: folder.nodeId, name: node.name, place: parent && parent.deletedAt === undefined ? parent.name : "Library", files: folder.files });
  }
  return placed;
}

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
      const folders = await placedFolders(ctx, syncedFoldersOf({ devices: [device], mounts, accounts: [], cloudMounts: [] }, now));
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
        ...deviceCue(device, now, await owesDevice(ctx, device._id)),
        manage: "/connections/computers",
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
      const [bindings, cloudMounts] = await Promise.all([
        ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(SOURCE_READ.items),
        ctx.db.query("sourceMounts").withIndex("by_connection_root", (q) => q.eq("connectionId", connection._id)).take(CONNECTIONS_READ.mounts),
      ]);
      return {
        key,
        kind: connection.provider as SourceKind,
        glyph: accountGlyph(connection.provider),
        name: connection.nickname ?? defaultNickname(connection.provider, connection.email, connection.label),
        ...accountCue(connection),
        manage: `/connections/accounts/${connection._id}`,
        folders: await placedFolders(ctx, syncedFoldersOf({ devices: [], mounts: [], accounts: [connection], cloudMounts }, now)),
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

/** Files already synced from a computer folder that sits inside a cloud drive, read per mount. */
const ALSO_ON_READ = { mounts: 40, files: 2_000, names: 300 } as const;
const fileKey = (name: string) => name.trim().toLowerCase();

/**
 * Which of these file names Spectra already has from a computer folder that
 * lives inside OneDrive, Google Drive or the like (the Bridge marks those).
 * The Add sheet shows "Already on <computer>" on them, so bringing the same
 * file in again through Microsoft or Google is a choice, not an accident.
 */
export const alsoOnComputers = query({
  args: { names: v.array(v.string()) },
  handler: async (ctx, { names }) => {
    const actor = await me(ctx);
    if (!actor || !names.length) return {} as Record<string, string>;
    const wanted = new Set(names.slice(0, ALSO_ON_READ.names).map(fileKey));
    const mounts = (await ctx.db.query("bridgeMounts").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active")).take(ALSO_ON_READ.mounts))
      .filter((mount) => mount.doubleSyncRisk || mount.cloudKey);
    const found: Record<string, string> = {};
    const deviceNames = new Map<string, string>();
    let read = 0;
    for (const mount of mounts) {
      if (read >= ALSO_ON_READ.files) break;
      const replicas = await ctx.db.query("workReplicas").withIndex("by_mount", (q) => q.eq("mountId", mount._id)).take(ALSO_ON_READ.files - read);
      read += replicas.length;
      for (const replica of replicas) {
        const name = replica.relativePath?.split("/").pop();
        if (!name || !wanted.has(fileKey(name)) || found[fileKey(name)]) continue;
        if (!deviceNames.has(String(mount.deviceId))) deviceNames.set(String(mount.deviceId), (await ctx.db.get(mount.deviceId))?.name ?? "your computer");
        found[fileKey(name)] = deviceNames.get(String(mount.deviceId))!;
      }
    }
    return found;
  },
});
