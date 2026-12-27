import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./orgNodeMutation";
import { trashNode } from "./orgTreeShared";
import { sourceAtPlace, sourceRoot } from "./sourcesShared";
import { relateComputerRoute } from "./nestedSources";

/*
 * Where an older OneDrive folder is in its drive (docs/workspace/02-sync.md,
 * "Sources and routes"). Folders brought in through Microsoft before place
 * keys carry none, so a computer syncing the same folder could not find them
 * and made a second Library folder with every file in it twice. Microsoft is
 * asked once for such a folder's place (the connector job "place"). A new
 * computer folder that may be one of them holds its files back for a moment
 * (`placingUntil`) and joins the online folder when an answer matches; with
 * no match, or no answer in time, it goes on as a folder of its own.
 */

/** How long a new computer folder waits for the answers before it goes on without them. */
export const PLACE_HOLD_MS = 90_000;
/** One folder is asked about at most once a day. */
export const PLACE_ASK_AGAIN_MS = 24 * 60 * 60_000;
/** Folders asked about at once for one account. */
const PLACE_ASK_MAX = 20;

type Writer = MutationCtx;
type Keys = { placeKey?: string; driveKey?: string };

const HEX64 = /^[a-f0-9]{64}$/;

function keyless(mount: Doc<"sourceMounts">) {
  return mount.provider === "microsoft" && mount.state !== "stopped" && mount.retiredAt === undefined && (!mount.driveKey || !mount.aboveKeys);
}

/** Asked lately, and no answer yet. */
function awaited(mount: Doc<"sourceMounts">, now: number) {
  return mount.placeAskedAt !== undefined && now - mount.placeAskedAt < PLACE_HOLD_MS &&
    (mount.placeAnsweredAt ?? 0) < mount.placeAskedAt;
}

/** Asks Microsoft where one OneDrive folder with no place is. True when asked. */
export async function askPlace(ctx: Writer, mount: Doc<"sourceMounts">, delayMs = 0) {
  if (!keyless(mount)) return false;
  const now = Date.now();
  if (mount.placeAskedAt !== undefined && now - mount.placeAskedAt < PLACE_ASK_AGAIN_MS) return false;
  const connection = await ctx.db.get(mount.connectionId);
  if (!connection || connection.state !== "active") return false;
  await ctx.db.patch(mount._id, { placeAskedAt: now });
  await ctx.scheduler.runAfter(delayMs, internal.cloudSync.send, {
    job: { kind: "place", sourceMountId: mount._id, connectionId: mount.connectionId, itemId: mount.rootExternalId, provider: "microsoft" },
  });
  return true;
}

/**
 * The account's OneDrive folders with no place are asked about. True while an
 * answer is still to come: a new computer folder then waits for it.
 */
export async function askPlaces(ctx: Writer, accountId: Id<"accounts">) {
  const mounts = (await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(200)).filter(keyless);
  const now = Date.now();
  let asked = 0;
  let waiting = false;
  for (const mount of mounts) {
    if (awaited(mount, now)) waiting = true;
    else if (asked < PLACE_ASK_MAX && await askPlace(ctx, mount)) {
      asked += 1;
      waiting = true;
    }
  }
  return waiting;
}

/**
 * The Library folder made for a computer folder that joined another: it goes
 * when nothing but empty folders is in it. Those stand for folders on the
 * computer, so they are unhooked from it first: going to the Trash here
 * never deletes anything there.
 */
async function dropMadeRoot(ctx: Writer, held: Doc<"bridgeMounts">, rootId: Id<"orgNodes">) {
  const root = await ctx.db.get(rootId);
  if (!root || root.deletedAt !== undefined) return;
  const usedByMount = await ctx.db.query("bridgeMounts").withIndex("by_root_org_node", (q) => q.eq("rootOrgNodeId", rootId))
    .filter((q) => q.neq(q.field("state"), "revoked")).first();
  const usedOnline = await ctx.db.query("sourceMounts").withIndex("by_root_node", (q) => q.eq("rootNodeId", rootId)).first();
  if (usedByMount || usedOnline) return;
  const folders: Doc<"orgNodes">[] = [];
  const queue: Id<"orgNodes">[] = [rootId];
  while (queue.length) {
    const parentId = queue.shift()!;
    const children = await ctx.db.query("orgNodes")
      .withIndex("by_account_parent_order", (q) => q.eq("accountId", held.accountId).eq("parentId", parentId))
      .take(101);
    for (const child of children) {
      if (child.deletedAt !== undefined) continue;
      // Anything but a folder, or more than a few: kept, as the person may have put it there.
      if (child.kind !== "folder" || folders.length >= 100) return;
      folders.push(child);
      queue.push(child._id);
    }
  }
  for (const folder of folders) if (folder.bridgeFolder) await ctx.db.patch(folder._id, { bridgeFolder: undefined });
  await trashNode(ctx, root);
}

function samePlace(mount: Pick<Doc<"bridgeMounts">, "cloudKey" | "driveKey">, keys: Keys) {
  if (mount.driveKey && keys.driveKey) return mount.driveKey === keys.driveKey;
  return Boolean(mount.cloudKey && keys.placeKey && mount.cloudKey === keys.placeKey);
}

/**
 * A computer folder that waited turns out to be an online folder already in
 * Spectra: it takes that folder's source and Library folder. The folder and
 * source made for it a moment ago are empty, and go.
 */
async function joinOnline(ctx: Writer, held: Doc<"bridgeMounts">, source: Doc<"sources">) {
  const at = Date.now();
  const root = await sourceRoot(ctx, source);
  if (!root) {
    await ctx.db.patch(held._id, { placingUntil: undefined, updatedAt: at });
    return false;
  }
  const oldRootId = held.rootOrgNodeId;
  const oldSourceId = held.sourceId;
  await ctx.db.patch(held._id, { sourceId: source._id, rootOrgNodeId: root._id, placingUntil: undefined, updatedAt: at });
  if (oldRootId && oldRootId !== root._id) await dropMadeRoot(ctx, held, oldRootId);
  if (oldSourceId && oldSourceId !== source._id) {
    const otherComputer = await ctx.db.query("bridgeMounts").withIndex("by_source", (q) => q.eq("sourceId", oldSourceId)).first();
    const otherOnline = await ctx.db.query("sourceMounts").withIndex("by_source", (q) => q.eq("sourceId", oldSourceId)).first();
    if (!otherComputer && !otherOnline) await ctx.db.delete(oldSourceId);
  }
  const patch: Partial<Doc<"sources">> = {};
  if (!source.placeKey && held.cloudKey) patch.placeKey = held.cloudKey;
  if (!source.driveKey && held.driveKey) patch.driveKey = held.driveKey;
  if (Object.keys(patch).length) await ctx.db.patch(source._id, { ...patch, updatedAt: at });
  return true;
}

/**
 * Microsoft's answer for one folder (or its failure, with no keys): the
 * folder and its source learn their place, a waiting computer folder at the
 * same place joins it, and the others go on once no answer is still to come.
 */
export const placed = internalMutation({
  args: { sourceMountId: v.id("sourceMounts"), placeKey: v.optional(v.string()), driveKey: v.optional(v.string()), above: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const mount = await ctx.db.get(args.sourceMountId);
    if (!mount) return { state: "gone" as const, joined: 0 };
    const now = Date.now();
    const keys: Keys = {
      ...(args.placeKey && HEX64.test(args.placeKey) ? { placeKey: args.placeKey } : {}),
      ...(args.driveKey && HEX64.test(args.driveKey) ? { driveKey: args.driveKey } : {}),
    };
    await ctx.db.patch(mount._id, {
      placeAnsweredAt: now,
      ...(mount.placeKey || !keys.placeKey ? {} : { placeKey: keys.placeKey }),
      ...(mount.driveKey || !keys.driveKey ? {} : { driveKey: keys.driveKey }),
      ...(args.above ? { aboveKeys: args.above.filter((key) => HEX64.test(key)).slice(0, 48) } : {}),
    });
    const source = mount.sourceId ? await ctx.db.get(mount.sourceId) : null;
    const held = (await ctx.db.query("bridgeMounts")
      .withIndex("by_account_state", (q) => q.eq("accountId", mount.accountId).eq("state", "active"))
      .filter((q) => q.gt(q.field("placingUntil"), now))
      .take(50));
    let joined = 0;
    const left: typeof held = [];
    for (const computer of held) {
      if (source && (keys.placeKey || keys.driveKey) && samePlace(computer, keys) && await joinOnline(ctx, computer, source)) joined += 1;
      else {
        // Not the same folder, but maybe one around this one.
        await relateComputerRoute(ctx, computer._id);
        left.push(computer);
      }
    }
    if (source && (keys.placeKey || keys.driveKey)) {
      // Two folders brought in separately before (the same place twice): left as they are.
      const there = await sourceAtPlace(ctx, mount.accountId, keys);
      if (!there || there._id === source._id) {
        const patch: Partial<Doc<"sources">> = {};
        if (!source.placeKey && keys.placeKey) patch.placeKey = keys.placeKey;
        if (!source.driveKey && keys.driveKey) patch.driveKey = keys.driveKey;
        if (Object.keys(patch).length) await ctx.db.patch(source._id, { ...patch, updatedAt: now });
      }
    }
    if (left.length) {
      const others = await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", mount.accountId)).take(200);
      if (!others.some((other) => other._id !== mount._id && awaited(other, now)))
        for (const computer of left) await ctx.db.patch(computer._id, { placingUntil: undefined, updatedAt: now });
    }
    return { state: Object.keys(keys).length ? ("placed" as const) : ("unknown" as const), joined };
  },
});

/** Whether a new computer folder at this place waits for Microsoft's answers first. */
export async function holdForPlaces(ctx: Writer, mount: Doc<"bridgeMounts">) {
  if (mount.selectedFile || mount.provider || !(mount.cloudKey || mount.driveKey)) return false;
  if (!(await askPlaces(ctx, mount.accountId))) return false;
  await ctx.db.patch(mount._id, { placingUntil: Date.now() + PLACE_HOLD_MS });
  return true;
}
