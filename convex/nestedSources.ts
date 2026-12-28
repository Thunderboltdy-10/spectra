import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { MOUNT_READ } from "./sourceMountsShared";
import { moveNode, sourceFolderName } from "./orgTreeShared";
import { familyOf, sourceAtPlace, sourceRoot, type Place } from "./sourcesShared";

/*
 * A folder synced one way that lies inside, or around, a folder synced
 * another way (docs/workspace/02-sync.md, "Sources and routes"): Physics from
 * a computer and IBDP1 around it from OneDrive, in either order. The two keep
 * their own routes and share their files: one Library folder for what is in
 * both, no second copies, and one route that writes.
 *
 * What is where is told by digests of each folder's place in its drive
 * (sourcesShared.ts, `Place`), never by a path: an online folder keeps those
 * of the folders above it and of each folder its walk met.
 */

type Reader = Pick<QueryCtx, "db">;

/** A folder above another in its drive, nearest first, with the names from it down to that one. */
export type Above = Place & { rest: string[] };

const HEX64 = /^[a-f0-9]{64}$/;
const ABOVE_MAX = 24;

export const placeOf = (raw: Place): Place => ({
  ...(raw.placeKey && HEX64.test(raw.placeKey) ? { placeKey: raw.placeKey } : {}),
  ...(raw.driveKey && HEX64.test(raw.driveKey) ? { driveKey: raw.driveKey } : {}),
});

export const aboveKeysOf = (above: ReadonlyArray<Place>) =>
  [...new Set(above.slice(0, ABOVE_MAX).flatMap((place) => Object.values(placeOf(place)) as string[]))];

const keysOf = (place: Place) => Object.values(placeOf(place)) as string[];

async function childNamed(ctx: Reader, accountId: Id<"accounts">, parentId: Id<"orgNodes">, name: string) {
  const wanted = new Set([name, sourceFolderName(name)].map((entry) => entry.trim().toLowerCase()));
  const children = await ctx.db.query("orgNodes")
    .withIndex("by_account_parent_order", (q) => q.eq("accountId", accountId).eq("parentId", parentId)).take(500);
  return children.find((child) => child.kind === "folder" && child.deletedAt === undefined && wanted.has(child.name.trim().toLowerCase())) ?? null;
}

/** The Library folder reached from one by names, or null when any step isn't there. */
export async function folderByNames(ctx: Reader, accountId: Id<"accounts">, rootId: Id<"orgNodes">, names: readonly string[]) {
  let at: Doc<"orgNodes"> | null = await ctx.db.get(rootId);
  for (const name of names) {
    if (!at) return null;
    at = await childNamed(ctx, accountId, at._id, name);
  }
  return at;
}

/**
 * The synced folder around a place, nearest first: its source, its Library
 * folder, and the Library folder the place itself is there, when it is.
 */
export async function sourceAround(ctx: Reader, accountId: Id<"accounts">, above: readonly Above[], except?: Id<"sources">) {
  for (const place of above.slice(0, ABOVE_MAX)) {
    const source = await sourceAtPlace(ctx, accountId, placeOf(place));
    const root = source && source._id !== except ? await sourceRoot(ctx, source) : null;
    if (source && root) return { source, root, folder: await folderByNames(ctx, accountId, root._id, place.rest) };
  }
  return null;
}

/** The Library folder an online folder's walk made for a place, and whose walk it was. */
export async function walkedFolderAt(ctx: Reader, accountId: Id<"accounts">, place: Place) {
  const { placeKey, driveKey } = placeOf(place);
  const rows = [
    ...(driveKey ? await ctx.db.query("syncedFolders").withIndex("by_account_drive", (q) => q.eq("accountId", accountId).eq("driveKey", driveKey)).take(5) : []),
    ...(placeKey ? await ctx.db.query("syncedFolders").withIndex("by_account_place", (q) => q.eq("accountId", accountId).eq("placeKey", placeKey)).take(5) : []),
  ];
  for (const row of rows) {
    // The same path in two personal drives: the drive's own key settles it.
    if (driveKey && row.driveKey && row.driveKey !== driveKey) continue;
    const [node, mount] = await Promise.all([ctx.db.get(row.nodeId), ctx.db.get(row.sourceMountId)]);
    if (node && node.deletedAt === undefined && mount && mount.retiredAt === undefined && mount.state !== "stopped") return { node, mount };
  }
  return null;
}

/** The account's online folders that lie somewhere inside a place. */
export async function onlineInside(ctx: Reader, accountId: Id<"accounts">, place: Place) {
  const { placeKey, driveKey } = placeOf(place);
  if (!placeKey && !driveKey) return [];
  const mounts = await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(MOUNT_READ.mounts);
  return mounts.filter((mount) => {
    if (mount.retiredAt !== undefined || mount.state === "stopped" || !mount.aboveKeys) return false;
    // With both drives named, only the drive's own key counts.
    return driveKey && mount.driveKey ? mount.aboveKeys.includes(driveKey) : Boolean(placeKey && mount.aboveKeys.includes(placeKey));
  });
}

/** Records that one source's folder lies inside another's. False when it would go round in a circle. */
export async function nest(ctx: Pick<MutationCtx, "db">, innerId: Id<"sources">, outerId: Id<"sources">) {
  if (innerId === outerId) return false;
  let above = await ctx.db.get(outerId);
  for (let hops = 0; above?.partOf && hops < 8; hops += 1) {
    if (above.partOf === innerId) return false;
    above = await ctx.db.get(above.partOf);
  }
  const inner = await ctx.db.get(innerId);
  if (!inner || inner.partOf === outerId) return Boolean(inner);
  // The nearest one around it is kept: a folder two levels up is reached through it.
  if (inner.partOf && (await ctx.db.get(inner.partOf)) && (await familyOf(ctx, inner)).some((source) => source._id === outerId)) return true;
  await ctx.db.patch(innerId, { partOf: outerId, updatedAt: Date.now() });
  return true;
}

/**
 * A folder already in the Library, now inside a bigger one coming in: loose at
 * the top of the Library, where it landed by itself, it goes in its place in
 * the bigger one. Anywhere else the person put it there, and it stays.
 */
export async function settleInside(ctx: MutationCtx, nodeId: Id<"orgNodes">, parentId: Id<"orgNodes">) {
  const node = await ctx.db.get(nodeId);
  if (!node || node.deletedAt !== undefined || node.parentId || node._id === parentId) return false;
  try {
    await moveNode(ctx, node, { parentId });
    return true;
  } catch {
    // Deeper than the Library nests, or a workspace being deleted: it stays where it is.
    return false;
  }
}

/**
 * A computer's folder, just given its source, set beside what is synced
 * online around it or inside it. The files then find each other (findSameFile,
 * sameFileOnline) whichever came first.
 */
export async function relateComputerRoute(ctx: MutationCtx, mountId: Id<"bridgeMounts">) {
  const mount = await ctx.db.get(mountId);
  if (!mount?.sourceId || mount.selectedFile || mount.provider || !keysOf({ placeKey: mount.cloudKey, driveKey: mount.driveKey }).length) return;
  const place: Place = { placeKey: mount.cloudKey, driveKey: mount.driveKey };
  const around = await walkedFolderAt(ctx, mount.accountId, place);
  if (around?.mount.sourceId) await nest(ctx, mount.sourceId, around.mount.sourceId);
  for (const inside of await onlineInside(ctx, mount.accountId, place)) {
    if (!inside.sourceId || inside.sourceId === mount.sourceId) continue;
    if (await nest(ctx, inside.sourceId, mount.sourceId) && mount.rootOrgNodeId) await settleInside(ctx, inside.rootNodeId, mount.rootOrgNodeId);
  }
}
