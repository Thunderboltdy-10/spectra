import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation } from "./orgNodeMutation";
import { query } from "./functions";
import { getAuthenticatedActor } from "./identityShared";
import { activeDevice } from "./bridgeAuth";
import { raiseNeedsYou, settleNeedsYou } from "./needsYou";
import { lookNow } from "./sourceMountsShared";
import { asideCause, asideQuestion, asideTitle, openAside, vAsideFolder, withFound, type AsideMount } from "./asideShared";
import type { AsideFolder } from "../src/lib/connectors/bulk-folders";

/*
 * Source material a synced folder set aside, asked about once
 * (asideShared.ts). The person ticks the folders that should come in too, or
 * leaves them where they are; either way it isn't asked again, and the choice
 * can be changed from the folder itself.
 */

type Ref = Id<"sourceMounts"> | Id<"bridgeMounts">;

/** The synced folder a question is about: an online one or a computer's, the account's own. */
async function ownAsideMount(ctx: Pick<QueryCtx, "db">, raw: string, accountId: Id<"accounts">): Promise<AsideMount | null> {
  const id: Ref | null = ctx.db.normalizeId("sourceMounts", raw) ?? ctx.db.normalizeId("bridgeMounts", raw);
  const mount = id ? await ctx.db.get(id) : null;
  return mount && mount.accountId === accountId ? mount : null;
}

/** The synced folder whose top is this Library folder, when it set anything aside. */
async function asideMountAt(ctx: Pick<QueryCtx, "db">, nodeId: Id<"orgNodes">, accountId: Id<"accounts">): Promise<AsideMount | null> {
  const [online, computer] = await Promise.all([
    ctx.db.query("sourceMounts").withIndex("by_root_node", (q) => q.eq("rootNodeId", nodeId)).take(10),
    ctx.db.query("bridgeMounts").withIndex("by_root_org_node", (q) => q.eq("rootOrgNodeId", nodeId)).take(10),
  ]);
  return [...online, ...computer].find((mount) => mount.accountId === accountId && mount.aside?.found.length) ?? null;
}

/** Keeps what a look set aside, and raises, changes or clears its question. */
export async function keepAside(ctx: MutationCtx, mount: AsideMount, found: readonly AsideFolder[], whole: boolean) {
  const aside = withFound(mount.aside, found, whole);
  if (JSON.stringify(aside) !== JSON.stringify(mount.aside)) await patchAside(ctx, mount, aside);
  await ask(ctx, { ...mount, aside } as AsideMount);
  return aside;
}

async function patchAside(ctx: MutationCtx, mount: AsideMount, aside: AsideMount["aside"]) {
  if ("rootTitle" in mount) await ctx.db.patch(mount._id, { aside });
  else await ctx.db.patch(mount._id, { aside });
}

async function ask(ctx: MutationCtx, mount: AsideMount) {
  const open = openAside(mount);
  if (open.length) await raiseNeedsYou(ctx, mount.accountId, asideCause(mount._id), asideQuestion(mount, open));
  else await settleNeedsYou(ctx, mount.accountId, asideCause(mount._id));
}

/** What a synced folder set aside, with the answer each folder has. By the question's id, or the synced folder's. */
export const list = query({
  args: { needsYouId: v.optional(v.id("needsYou")), mountId: v.optional(v.string()), nodeId: v.optional(v.id("orgNodes")) },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const row = args.needsYouId ? await ctx.db.get(args.needsYouId) : null;
    const raw = args.mountId ?? (row?.accountId === actor.accountId && row.causeKey.startsWith("aside:") ? row.causeKey.slice("aside:".length) : null);
    const mount = raw ? await ownAsideMount(ctx, raw, actor.accountId) : args.nodeId ? await asideMountAt(ctx, args.nodeId, actor.accountId) : null;
    if (!mount?.aside?.found.length) return null;
    const left = new Set(mount.aside.leave);
    return {
      mountId: String(mount._id),
      title: asideTitle(mount),
      folders: mount.aside.found.map((folder) => ({ ...folder, left: left.has(folder.id) })),
    };
  },
});

/**
 * The person's answer: these come in, every other one set aside stays where
 * it is. What comes in follows at once: online the folder is looked through
 * again, on a computer its Bridge is asked to.
 */
export const answer = mutation({
  args: { mountId: v.string(), bringIn: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const mount = await ownAsideMount(ctx, args.mountId, actor.accountId);
    if (!mount?.aside) throw new Error("SOURCE_MOUNT_NOT_FOUND");
    const wanted = new Set(args.bringIn);
    const chosen = mount.aside.found.filter((folder) => wanted.has(folder.id));
    const rest = mount.aside.found.filter((folder) => !wanted.has(folder.id));
    const aside = {
      found: rest,
      bringIn: [...new Set([...mount.aside.bringIn, ...chosen.map((folder) => folder.id)])],
      leave: rest.map((folder) => folder.id),
    };
    await patchAside(ctx, mount, aside);
    await settleNeedsYou(ctx, mount.accountId, asideCause(mount._id));
    const files = chosen.reduce((sum, folder) => sum + folder.count, 0);
    if (!chosen.length) return { files, folders: 0, rescan: null };
    if ("rootTitle" in mount) {
      const now = await ctx.db.get(mount._id);
      if (now) await lookNow(ctx, now);
      return { files, folders: chosen.length, rescan: null };
    }
    const at = Date.now();
    // Approved as a folder picked by hand, so the folder's rule for new files doesn't hold them back either.
    for (const folder of chosen) {
      const path = `${folder.id}/`;
      const request = await ctx.db.query("syncDiscoveryRequests").withIndex("by_mount_path", (q) => q.eq("mountId", mount._id).eq("relativePath", path)).first();
      if (request) await ctx.db.patch(request._id, { state: "approved", updatedAt: at });
      else await ctx.db.insert("syncDiscoveryRequests", {
        accountId: mount.accountId, deviceId: mount.deviceId, mountId: mount._id, localResourceId: `picked:${path}`, relativePath: path,
        size: 0, nativeFormat: "unknown", state: "approved", createdAt: at, updatedAt: at,
      });
    }
    // The Bridge on that computer hears it as Sync now, wherever this was answered.
    await ctx.db.patch(mount.deviceId, { syncNowAt: at });
    return { files, folders: chosen.length, rescan: mount.grantId };
  },
});

/** A computer's folder was gone through: what it set aside, and which folders the person asked for. */
export const report = mutation({
  args: { credential: v.string(), mountId: v.id("bridgeMounts"), folders: v.array(vAsideFolder), complete: v.boolean() },
  handler: async (ctx, args) => {
    const device = await activeDevice(ctx, args.credential);
    if (!device) throw new Error("BRIDGE_CREDENTIAL_INVALID");
    const mount = await ctx.db.get(args.mountId);
    if (!mount || mount.deviceId !== device._id || mount.state !== "active") throw new Error("MOUNT_NOT_ACTIVE");
    const aside = await keepAside(ctx, mount, args.folders, args.complete);
    return { bringIn: aside?.bringIn ?? [] };
  },
});
