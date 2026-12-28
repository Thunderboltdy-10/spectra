import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { removeBinding } from "./cloudSyncShared";
import { MOUNT_READ, sendWalk } from "./sourceMountsShared";
import { FORMER_ROUTE_MS, routesOf, sourceRoot } from "./sourcesShared";
import { freshWalk } from "./sourceWalkState";

/*
 * Steps that change a source's routes and cut links (sources.ts); apart from
 * sourcesShared.ts so the sync modules that ask whether a route may write
 * don't import the link bookkeeping.
 */

/**
 * An online route is switched away from: its links are cut (the works stay,
 * as they are), and its row stays, marked, so the person can switch back and
 * every file finds its work again.
 */
export async function retireOnlineRoute(ctx: Pick<MutationCtx, "db" | "storage" | "scheduler">, mount: Doc<"sourceMounts">) {
  const bindings = await ctx.db.query("cloudBindings").withIndex("by_source_mount", (q) => q.eq("sourceMountId", mount._id)).take(MOUNT_READ.links);
  for (const binding of bindings) await removeBinding(ctx, binding);
  if (bindings.length === MOUNT_READ.links) await ctx.scheduler.runAfter(0, internal.sourceMounts.cutRest, { sourceMountId: mount._id });
  const at = Date.now();
  await ctx.db.patch(mount._id, { retiredAt: mount.retiredAt ?? at, state: "stopped", walk: undefined, walkError: undefined, newSeenAt: undefined, updatedAt: at });
  return bindings.length;
}

/**
 * Signing in to an account used before: its synced folders that were kept
 * when it was disconnected point at the new connection again. One whose
 * source has no other online route picks up at once (its folder walked again,
 * every file finding its work); one whose source moved to another account
 * waits as "Switch back".
 */
export async function reattachFormerRoutes(ctx: Pick<MutationCtx, "db" | "scheduler">, connection: Doc<"cloudConnections">) {
  const mounts = await ctx.db.query("sourceMounts").withIndex("by_account", (q) => q.eq("accountId", connection.accountId)).take(200);
  const at = Date.now();
  let picked = 0;
  for (const mount of mounts) {
    const former = mount.formerAccount;
    if (!former || former.provider !== connection.provider || former.externalId !== connection.externalId) continue;
    if (mount.retiredAt !== undefined && at - mount.retiredAt > FORMER_ROUTE_MS) continue;
    await ctx.db.patch(mount._id, { connectionId: connection._id, updatedAt: at });
    const source = mount.sourceId ? await ctx.db.get(mount.sourceId) : null;
    if (!source) continue;
    const routes = await routesOf(ctx, source._id);
    if (routes.liveOnline.length) continue;
    const root = await sourceRoot(ctx, source);
    if (!root) continue;
    await ctx.db.patch(mount._id, {
      state: "active", retiredAt: undefined, formerAccount: undefined, rootNodeId: root._id,
      walk: { state: freshWalk(mount.rootExternalId, root._id, mount.rootTitle, at), failures: 0, updatedAt: at },
      updatedAt: at,
    });
    await sendWalk(ctx, { ...mount, connectionId: connection._id });
    picked += 1;
  }
  return picked;
}
