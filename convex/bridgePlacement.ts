/**
 * Where a folder brought in by the Bridge lands in the Library. A folder named
 * for a class ("Physics", "Maths") goes into that class ("Physics HL",
 * "Mathematics"), whether it is the folder the person chose or one directly
 * inside it. Anything ambiguous stays where it was chosen.
 */
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { createFolderNode, sourceFolderName } from "./orgTreeShared";

/** Words that name a level, year or programme rather than the subject. */
const NOISE = new Set([
  "ib", "dp", "ibdp", "myp", "hl", "sl", "hs", "y1", "y2", "year", "grade", "class", "classes", "of", "the", "and", "notes", "course",
]);

/** Short names students use for a subject, mapped to one canonical word. */
const ALIASES: Record<string, string> = {
  math: "mathematics",
  maths: "mathematics",
  mathematic: "mathematics",
  cs: "computer",
  compsci: "computer",
  econ: "economics",
  eco: "economics",
  eng: "english",
  bio: "biology",
  chem: "chemistry",
  phys: "physics",
  tok: "theory",
};

/** Words that only follow another subject word ("Computer Science"). */
const TRAILING = new Set(["science", "knowledge"]);

export function subjectWords(name: string): Set<string> {
  const words = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word && !NOISE.has(word) && !/^\d+$/.test(word))
    .map((word) => ALIASES[word] ?? word);
  return new Set(words.filter((word, index) => !(TRAILING.has(word) && index > 0)));
}

/**
 * The one class a folder name refers to, or null. A class matches when every
 * subject word of the folder is in the class name (or the other way round);
 * among matches the class with the fewest extra words wins, and a tie is no
 * match at all.
 */
export function matchClass<T extends { name: string }>(folderName: string, classes: readonly T[]): T | null {
  const folder = subjectWords(folderName);
  if (folder.size === 0) return null;
  let best: T | null = null;
  let bestExtra = Infinity;
  let tied = false;
  for (const candidate of classes) {
    const words = subjectWords(candidate.name);
    if (words.size === 0) continue;
    const covers = [...folder].every((word) => words.has(word)) || [...words].every((word) => folder.has(word));
    if (!covers) continue;
    const extra = Math.abs(words.size - folder.size);
    if (extra < bestExtra) {
      best = candidate;
      bestExtra = extra;
      tied = false;
    } else if (extra === bestExtra) {
      tied = true;
    }
  }
  return tied ? null : best;
}

/** The account's class workspaces, as Library nodes. */
export async function classWorkspaceNodes(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">): Promise<Doc<"orgNodes">[]> {
  const nodes = await ctx.db
    .query("orgNodes")
    .withIndex("by_account_kind_source", (q) => q.eq("accountId", accountId).eq("kind", "workspace"))
    .take(300);
  return nodes.filter((node) => node.deletedAt === undefined);
}

/**
 * The parent for a path inside a mount: a top-level subfolder named for a
 * class goes into that class when the chosen folder itself is not in one,
 * unless the synced folder already holds one of that name (one synced
 * online first, say): that one stands for it.
 */
export async function mountPathBase(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"accounts">,
  rootId: Id<"orgNodes">,
  segments: readonly string[],
): Promise<Id<"orgNodes">> {
  if (segments.length === 0) return rootId;
  const root = await ctx.db.get(rootId);
  if (!root || root.workspaceContextId !== undefined) return rootId;
  if (await childFolder(ctx, accountId, rootId, sourceFolderName(segments[0]!))) return rootId;
  const match = matchClass(segments[0], await classWorkspaceNodes(ctx, accountId));
  return match?._id ?? rootId;
}

/** A synced folder, as finding a place inside it needs it. */
export type SyncedRoot = { _id: Id<"bridgeMounts">; rootOrgNodeId: Id<"orgNodes"> };

async function stampedFolder(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, mountId: Id<"bridgeMounts">, path: string) {
  const rows = await ctx.db.query("orgNodes")
    .withIndex("by_bridge_folder", (q) => q.eq("bridgeFolder.mountId", mountId).eq("bridgeFolder.path", path))
    .take(5);
  return rows.find((node) => node.accountId === accountId && node.kind === "folder" && node.deletedAt === undefined) ?? null;
}

/**
 * The deepest Library folder known to stand for part of a path inside a synced
 * folder, and how much of the path it covers. A folder someone moved into a
 * workspace or renamed is found here, where its name no longer tells.
 */
async function knownFolder(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"accounts">,
  mounts: readonly Id<"bridgeMounts">[],
  segments: readonly string[],
): Promise<{ nodeId: Id<"orgNodes">; depth: number } | null> {
  for (let depth = segments.length; depth > 0; depth--) {
    const path = segments.slice(0, depth).join("/");
    for (const mountId of mounts) {
      const node = await stampedFolder(ctx, accountId, mountId, path);
      if (node) return { nodeId: node._id, depth };
    }
  }
  return null;
}

async function childFolder(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, parentId: Id<"orgNodes">, name: string) {
  // A person may have two folders of one name; the first takes the file.
  return ctx.db.query("orgNodes")
    .withIndex("by_account_parent_live_name", (q) => q.eq("accountId", accountId).eq("parentId", parentId).eq("deletedAt", undefined).eq("name", name))
    .filter((q) => q.eq(q.field("kind"), "folder"))
    .first();
}

/** The Library folders standing for a path inside a synced folder, outermost first, as far as they exist. */
export async function mountFolderChain(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"accounts">,
  mount: SyncedRoot,
  segments: readonly string[],
): Promise<{ nodeIds: Id<"orgNodes">[]; whole: boolean }> {
  const known = await knownFolder(ctx, accountId, [mount._id], segments);
  let parentId = known?.nodeId ?? (await mountPathBase(ctx, accountId, mount.rootOrgNodeId, segments));
  const nodeIds = [...new Set([mount.rootOrgNodeId, parentId])];
  for (const name of segments.slice(known?.depth ?? 0)) {
    const folder = await childFolder(ctx, accountId, parentId, sourceFolderName(name));
    if (!folder) return { nodeIds, whole: false };
    parentId = folder._id;
    nodeIds.push(parentId);
  }
  return { nodeIds, whole: true };
}

/**
 * The Library folder for a path inside a synced folder, made where it is
 * missing. Each remembers the folder it stands for. `twins` are the same folder
 * on other computers: one Library folder stands for all of them.
 */
export async function ensureMountFolder(
  ctx: MutationCtx,
  actor: { accountId: Id<"accounts">; schoolId: Id<"schools"> },
  mount: SyncedRoot,
  segments: readonly string[],
  twins: readonly Id<"bridgeMounts">[] = [],
): Promise<Id<"orgNodes">> {
  if (!segments.length) return mount.rootOrgNodeId;
  const { accountId, schoolId } = actor;
  const known = await knownFolder(ctx, accountId, [mount._id, ...twins], segments);
  let parentId = known?.nodeId ?? (await mountPathBase(ctx, accountId, mount.rootOrgNodeId, segments));
  for (let depth = known?.depth ?? 0; depth < segments.length; depth++) {
    const name = sourceFolderName(segments[depth]!);
    const bridgeFolder = { mountId: mount._id, path: segments.slice(0, depth + 1).join("/") };
    const existing = await childFolder(ctx, accountId, parentId, name);
    const folder: Doc<"orgNodes"> = existing ?? (await createFolderNode(ctx, { accountId, schoolId, name, parentId, fromSource: true }));
    // One left by a folder that no longer syncs stands for this one now.
    const standsFor = folder.bridgeFolder ? await ctx.db.get(folder.bridgeFolder.mountId) : null;
    if (standsFor?.state !== "active") await ctx.db.patch(folder._id, { bridgeFolder });
    parentId = folder._id;
  }
  return parentId;
}

/** The Library folders standing for one synced folder's folders now stand for another's, under `prefix` in it. */
export async function restampMountFolders(ctx: MutationCtx, from: Id<"bridgeMounts">, to: Id<"bridgeMounts">, prefix = "") {
  const rows = await ctx.db.query("orgNodes")
    .withIndex("by_bridge_folder", (q) => q.eq("bridgeFolder.mountId", from))
    .take(1_000);
  for (const node of rows)
    if (node.bridgeFolder)
      await ctx.db.patch(node._id, { bridgeFolder: { mountId: to, path: prefix ? `${prefix}/${node.bridgeFolder.path}` : node.bridgeFolder.path } });
}

type TwinSide = {
  deviceId: Id<"bridgeDevices">;
  rootKey?: string;
  selectedFile?: string;
  provider?: "onenote";
  doubleSyncRisk: boolean;
  cloudKey?: string;
  cloudAccount?: string;
  driveKey?: string;
  rootOrgNodeId?: Id<"orgNodes">;
  _id?: Id<"bridgeMounts">;
  linkedToMountId?: Id<"bridgeMounts">;
};

type DriveSide = { cloudAccount?: string; driveKey?: string };

/**
 * Not told apart: the same account's drive, as far as both computers can
 * tell. Every personal OneDrive has one address, so two people's personal
 * drives differ only by the drive key newer Bridges send.
 */
const sameDrive = (a: DriveSide, b: DriveSide) =>
  (!a.cloudAccount || !b.cloudAccount || a.cloudAccount === b.cloudAccount) &&
  (!a.driveKey || !b.driveKey || a.driveKey === b.driveKey);

/** Folders (or single files) of this account at one place in one cloud drive, on any computer. */
export async function sameCloudPlace(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, mount: { cloudKey?: string; cloudAccount?: string; driveKey?: string; selectedFile?: string }) {
  if (!mount.cloudKey) return [];
  const found = await ctx.db.query("bridgeMounts")
    .withIndex("by_account_cloud_key", (q) => q.eq("accountId", accountId).eq("cloudKey", mount.cloudKey))
    .take(20);
  return found.filter((other) => other.selectedFile === mount.selectedFile && sameDrive(mount, other));
}

/**
 * The same folder selected on another of this account's computers: one at the
 * same place in a cloud drive (OneDrive, Dropbox, iCloud, Google Drive), or
 * linked by hand. Its files are one set of works with a copy on each computer,
 * never brought in twice. The path alone says it only for a folder in a cloud
 * drive whose Bridge is too old to tell the place: two computers may well have
 * the same path and nothing in common.
 */
export async function twinMounts(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, mount: TwinSide) {
  const twins: Doc<"bridgeMounts">[] = [];
  const add = (twin: Doc<"bridgeMounts"> | null) => {
    if (twin && twin._id !== mount._id && twin.deviceId !== mount.deviceId && twin.state !== "revoked" &&
      twin.selectedFile === mount.selectedFile && twin.accountId === accountId && !twins.some((known) => known._id === twin._id))
      twins.push(twin);
  };
  if (mount.linkedToMountId) add(await ctx.db.get(mount.linkedToMountId));
  if (mount._id)
    for (const twin of await ctx.db.query("bridgeMounts").withIndex("by_linked_to", (q) => q.eq("linkedToMountId", mount._id)).take(10)) add(twin);
  for (const twin of await sameCloudPlace(ctx, accountId, mount)) add(twin);
  const rootKey = mount.rootKey;
  if (!rootKey) return twins;
  const devices = await ctx.db.query("bridgeDevices")
    .withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active"))
    .take(20);
  for (const other of devices) {
    if (other._id === mount.deviceId) continue;
    const twin = await ctx.db.query("bridgeMounts")
      .withIndex("by_device_root_key", (q) => q.eq("deviceId", other._id).eq("rootKey", rootKey))
      .unique();
    if (!twin) continue;
    const together = mount.rootOrgNodeId !== undefined && twin.rootOrgNodeId === mount.rootOrgNodeId && !mount.selectedFile;
    const told = mount.cloudKey && twin.cloudKey ? mount.cloudKey === twin.cloudKey : mount.provider === "onenote" || (mount.doubleSyncRisk && twin.doubleSyncRisk);
    if (together || (told && sameDrive(mount, twin))) add(twin);
  }
  return twins;
}
