import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { sharedFoldersAbove } from "./placeAccess";

/*
 * What is in a shared place has to be online: the others can't reach their
 * computer. Whatever puts a thing there (a person, their AI, a drag, a whole
 * folder, an import, ChatGPT or Claude) ends in one of the rows below, so the
 * triggers in orgNodeMutation.ts notice it here and nowhere else. The computer
 * that holds the thing is told, and sends it up by itself (deviceMoves.ts,
 * work_keeper.rs), or as soon as it is on again.
 *
 * A row says only "look at this one". Whether it is really shared is asked
 * again when it goes (placeMembers.othersCanOpen), so one kept private or taken
 * out meanwhile stays where it is.
 */

type Trigger = Pick<MutationCtx, "db" | "scheduler">;

/** The computer that holds an artifact, or nothing for one that is online. */
async function heldBy(ctx: Pick<QueryCtx, "db">, artifactId: Id<"spectraArtifacts">) {
  const summary = await ctx.db.query("spectraArtifactSummaries").withIndex("by_artifact", (q) => q.eq("artifactId", artifactId)).first();
  const { storageHome, storageStoreId } = (summary?.projection ?? {}) as { storageHome?: string; storageStoreId?: string };
  return summary && storageHome === "device" && storageStoreId ? { accountId: summary.ownerAccountId, storeId: storageStoreId } : null;
}

/** These are in a shared place: the ones kept on a computer are to go online. */
export async function sendOnline(ctx: Pick<MutationCtx, "db">, artifactIds: Iterable<Id<"spectraArtifacts">>) {
  for (const artifactId of artifactIds) {
    const held = await heldBy(ctx, artifactId);
    if (!held) continue;
    const known = await ctx.db.query("deviceWorksShared").withIndex("by_artifact", (q) => q.eq("artifactId", artifactId)).first();
    if (known?.storeId === held.storeId) continue;
    if (known) await ctx.db.delete(known._id);
    await ctx.db.insert("deviceWorksShared", { ...held, artifactId, createdAt: Date.now() });
  }
}

/** Online, no longer in a shared place, or gone: nothing is asked of its computer. */
export async function staysAsItIs(ctx: Pick<MutationCtx, "db">, artifactId: Id<"spectraArtifacts">) {
  for (const row of await ctx.db.query("deviceWorksShared").withIndex("by_artifact", (q) => q.eq("artifactId", artifactId)).take(5)) await ctx.db.delete(row._id);
}

/** Somebody else is in this space: by name, or with their school. */
export async function spaceHasOthers(ctx: Pick<QueryCtx, "db">, spaceId: Id<"spectraWorkspaces">) {
  const now = Date.now();
  const grants = await ctx.db.query("accessGrants").withIndex("by_resource", (q) => q.eq("resourceType", "workspace").eq("resourceId", spaceId)).take(200);
  return grants.some((grant) => liveGrant(grant, now));
}

const liveGrant = (grant: Doc<"accessGrants"> | undefined | null, now: number) => Boolean(grant && !grant.revokedAt && (!grant.expiresAt || grant.expiresAt > now));

const hasComputer = async (ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">) =>
  (await ctx.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active")).first()) !== null;

/** A row of the Library came, moved, came back from Trash, or was shared or no longer kept private. */
export async function placedSomewhere(ctx: Trigger, before: Doc<"orgNodes"> | null | undefined, node: Doc<"orgNodes"> | null | undefined) {
  if (!node || node.deletedAt !== undefined || (node.kind !== "work" && node.kind !== "folder") || node.accessProjection === false) return;
  const shared = node.sharedAt !== undefined && before?.sharedAt === undefined;
  if (before && !shared && before.deletedAt === undefined && before.parentId === node.parentId && before.accessProjection === node.accessProjection) return;
  if (node.kind === "work") {
    const id = node.sourceId ? ctx.db.normalizeId("spectraArtifacts", node.sourceId) : null;
    // Most are online already, and that is one small read.
    if (!id || !(await heldBy(ctx, id))) return;
    const inSpace = node.accessProjection === true && node.workspaceContextId !== undefined && (await spaceHasOthers(ctx, node.workspaceContextId));
    if (inSpace || (await sharedFoldersAbove(ctx as MutationCtx, node.parentId, node.accountId)).length) await sendOnline(ctx, [id]);
    return;
  }
  // A new folder is empty. One that was moved or shared is looked through, after this.
  if (!before || !(shared || (await sharedFoldersAbove(ctx as MutationCtx, node._id, node.accountId)).length) || !(await hasComputer(ctx, node.accountId))) return;
  await ctx.scheduler.runAfter(0, internal.placeOnline.look, { accountId: node.accountId, folders: [node._id] });
}

/** What a work's owner put in it, once the work is shared. What the others put there is in `sharedPlaceItems`. */
export async function linkedInWork(ctx: Trigger, before: Doc<"workUnits"> | null | undefined, unit: Doc<"workUnits"> | null | undefined) {
  const open = (each: Doc<"workUnits">) =>
    each.sharedAt === undefined || each.removedAt || each.code ? [] : each.links.filter((link) => !link.private && (link.by ?? each.ownerAccountId) === each.ownerAccountId).map((link) => link.artifactId);
  const now = unit ? open(unit) : [];
  if (!now.length) return;
  const known = new Set(before ? open(before) : []);
  await sendOnline(ctx, now.filter((id) => !known.has(id)));
}

/** Somebody joined a space: what is shared in it is theirs to open from now on. */
export async function joinedSpace(ctx: Trigger, before: Doc<"accessGrants"> | null | undefined, grant: Doc<"accessGrants"> | null | undefined) {
  if (grant?.resourceType !== "workspace" || !liveGrant(grant, Date.now()) || (before && liveGrant(before, Date.now()))) return;
  const spaceId = ctx.db.normalizeId("spectraWorkspaces", grant.resourceId);
  const space = spaceId && (await ctx.db.get(spaceId));
  if (space && (await hasComputer(ctx, space.ownerAccountId))) await ctx.scheduler.runAfter(0, internal.placeOnline.look, { accountId: space.ownerAccountId, spaceId: space._id });
}

/** Its home changed: it went online or away, or another computer keeps it now. */
export async function homeChanged(ctx: Trigger, artifactId: Id<"spectraArtifacts">, before: Doc<"spectraArtifacts"> | null | undefined, artifact: Doc<"spectraArtifacts"> | null | undefined) {
  if (before?.storageHome !== "device") return;
  if (artifact?.storageHome !== "device" || artifact.status === "deleted") await staysAsItIs(ctx, artifactId);
  else if (artifact.storageSeeded && !before.storageSeeded) {
    // Its first words reached the computer: only now there is something to send.
    const known = await ctx.db.query("deviceWorksShared").withIndex("by_artifact", (q) => q.eq("artifactId", artifactId)).first();
    if (!known) return;
    await ctx.db.delete(known._id);
    await sendOnline(ctx, [artifactId]);
  } else if (artifact.storageStoreId !== before.storageStoreId) await ctx.scheduler.runAfter(0, internal.placeOnline.look, { accountId: artifact.ownerAccountId, artifactId });
}
