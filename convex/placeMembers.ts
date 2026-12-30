import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { bumpArtifacts, capabilitiesForLevel } from "./authorityShared";
import { linkShares, peopleOf, sharedFoldersAbove, spacePeople, type PlaceLevel, type PlaceType, type PutPlace } from "./placeAccess";
import { spaceHasOthers } from "./placeOnlineShared";
import { letChatsGo } from "./workChats";

/*
 * Who a folder or a work is shared with, as it changes: someone joins, leaves
 * or is taken off it. What each may open is worked out in placeAccess.ts from
 * the grants; here is what has to be put right around that.
 */

type Ctx = QueryCtx | MutationCtx;
/** What one person can have put in one place. */
const ITEMS = 200;

/** The folder or the work says that it is shared, so what is asked often need not look for invitations. */
export async function markShared(ctx: MutationCtx, type: PlaceType, placeId: string) {
  const now = Date.now();
  if (type === "folder") {
    const id = ctx.db.normalizeId("orgNodes", placeId);
    const folder = id && (await ctx.db.get(id));
    if (folder && folder.sharedAt === undefined) await ctx.db.patch(folder._id, { sharedAt: now });
    return;
  }
  const id = ctx.db.normalizeId("workUnits", placeId);
  const unit = id && (await ctx.db.get(id));
  if (unit && unit.sharedAt === undefined) await ctx.db.patch(unit._id, { sharedAt: now, seenAt: now });
}

/** Nobody is left in it, and nobody is asked: it is its owner's alone again. */
export async function settleShared(ctx: MutationCtx, type: PlaceType, placeId: string) {
  if ((await peopleOf(ctx, type, placeId)).size) return;
  const invitations = await ctx.db.query("shareInvitations").withIndex("by_resource", (q) => q.eq("resourceType", type).eq("resourceId", placeId)).take(400);
  if (invitations.some((invitation) => invitation.status === "pending")) return;
  const folderId = type === "folder" ? ctx.db.normalizeId("orgNodes", placeId) : null;
  const unitId = type === "work" ? ctx.db.normalizeId("workUnits", placeId) : null;
  if (folderId && (await ctx.db.get(folderId))) await ctx.db.patch(folderId, { sharedAt: undefined });
  const unit = unitId && (await ctx.db.get(unitId));
  if (unit) await ctx.db.patch(unit._id, { sharedAt: undefined, seenAt: undefined });
}

export async function memberOf(ctx: Ctx, workUnitId: Id<"workUnits">, accountId: Id<"accounts">) {
  return await ctx.db.query("workMembers").withIndex("by_work", (q) => q.eq("workUnitId", workUnitId).eq("accountId", accountId)).unique();
}

export async function joinPlace(ctx: MutationCtx, accountId: Id<"accounts">, type: PlaceType, placeId: string) {
  await markShared(ctx, type, placeId);
  if (type !== "work") return;
  const id = ctx.db.normalizeId("workUnits", placeId);
  if (id && !(await memberOf(ctx, id, accountId))) await ctx.db.insert("workMembers", { workUnitId: id, accountId, joinedAt: Date.now(), seenAt: Date.now() });
}

/**
 * Someone is no longer in it. What they put there of their own goes with
 * them, and their chat about it stays theirs, as an ordinary conversation.
 */
export async function leavePlace(ctx: MutationCtx, accountId: Id<"accounts">, type: PutPlace, placeId: string) {
  const items = (await ctx.db.query("sharedPlaceItems").withIndex("by_place", (q) => q.eq("placeType", type).eq("placeId", placeId)).take(ITEMS * 5)).filter((item) => item.accountId === accountId);
  for (const item of items) await ctx.db.delete(item._id);
  const unitId = type === "work" ? ctx.db.normalizeId("workUnits", placeId) : null;
  const unit = unitId && (await ctx.db.get(unitId));
  if (unit) {
    const member = await memberOf(ctx, unit._id, accountId);
    if (member) await ctx.db.delete(member._id);
    const gone = new Set(unit.links.filter((link) => link.by === accountId).map((link) => link.artifactId));
    if (gone.size) await ctx.db.patch(unit._id, { ...withoutLinks(unit, gone), revision: unit.revision + 1 });
    await letChatsGo(ctx, unit._id, accountId);
  }
  await bumpArtifacts(ctx, items.map((item) => item.artifactId), accountId);
  if (type !== "space") await settleShared(ctx, type, placeId);
}

/** A work without some of what it linked: a step that pointed there keeps its words. */
export function withoutLinks(unit: Doc<"workUnits">, gone: ReadonlySet<Id<"spectraArtifacts">>) {
  const without = <Step extends NonNullable<Doc<"workUnits">["next"]>>(step: Step) => (step.artifactId && gone.has(step.artifactId) ? { text: step.text, ...(step.why ? { why: step.why } : {}) } : step);
  return {
    links: unit.links.filter((link) => !gone.has(link.artifactId)),
    ...(unit.next ? { next: without(unit.next) } : {}),
    ...(unit.options ? { options: unit.options.map(without) } : {}),
  };
}

/** The folders and works through which others can open an artifact, with their people: what its owner sees under "who can open this". */
export async function placesSharing(
  ctx: Ctx,
  artifact: { _id: Id<"spectraArtifacts">; ownerAccountId: Id<"accounts"> },
  placements: readonly Doc<"orgNodes">[],
) {
  const found: { type: PutPlace; id: string; title: string; people: Map<Id<"accounts">, PlaceLevel> }[] = [];
  const seen = new Set<string>();
  const add = async (type: PlaceType, id: string, title: string, owner: Id<"accounts">) => {
    if (seen.has(id)) return;
    seen.add(id);
    const people = await peopleOf(ctx, type, id);
    if (owner !== artifact.ownerAccountId) people.set(owner, "modify");
    people.delete(artifact.ownerAccountId);
    if (people.size) found.push({ type, id, title, people });
  };
  const addFolders = async (from: Id<"orgNodes"> | null, owner: Id<"accounts">) => {
    for (const folder of await sharedFoldersAbove(ctx, from, owner)) await add("folder", folder._id, folder.name, owner);
  };
  for (const node of placements)
    if (node.deletedAt === undefined && node.kind === "work" && node.accountId === artifact.ownerAccountId && node.accessProjection !== false) await addFolders(node.parentId, node.accountId);
  for (const item of await ctx.db.query("sharedPlaceItems").withIndex("by_artifact", (q) => q.eq("artifactId", artifact._id)).take(50)) {
    if (item.accountId !== artifact.ownerAccountId) continue;
    const folderId = item.placeType === "folder" ? ctx.db.normalizeId("orgNodes", item.placeId) : null;
    const folder = folderId && (await ctx.db.get(folderId));
    if (folder && folder.deletedAt === undefined) await addFolders(folder._id, folder.accountId);
    const unitId = item.placeType === "work" ? ctx.db.normalizeId("workUnits", item.placeId) : null;
    const unit = unitId && (await ctx.db.get(unitId));
    if (unit && !unit.removedAt) await add("work", unit._id, unit.title, unit.ownerAccountId);
    const spaceId = item.placeType === "space" ? ctx.db.normalizeId("spectraWorkspaces", item.placeId) : null;
    const space = spaceId && (await ctx.db.get(spaceId));
    if (space?.status === "active") {
      const people = await spacePeople(ctx, space._id);
      people.set(space.ownerAccountId, "modify");
      people.delete(artifact.ownerAccountId);
      found.push({ type: "space", id: space._id, title: space.title, people });
    }
  }
  // Works of their own that link it: only shared ones are looked at.
  const units = await ctx.db.query("workUnits").withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", artifact.ownerAccountId)).order("desc").take(200);
  for (const unit of units)
    if (unit.sharedAt !== undefined && !unit.removedAt && !unit.code && linkShares(unit, artifact._id, artifact.ownerAccountId)) await add("work", unit._id, unit.title, unit.ownerAccountId);
  return found;
}

/**
 * Others can open it, or are asked to, because of where it is: a folder, a
 * work or a space shared with them. Then it is kept online. Who may open it is
 * placeAccess.ts's to say; this only says where its words have to be.
 */
export async function othersCanOpen(ctx: Ctx, artifact: { _id: Id<"spectraArtifacts">; ownerAccountId: Id<"accounts"> }) {
  const owner = artifact.ownerAccountId;
  const placements = await ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", owner).eq("kind", "work").eq("sourceId", artifact._id)).take(20);
  for (const node of placements) {
    if (node.deletedAt !== undefined || node.accessProjection === false) continue;
    if (node.accessProjection === true && node.workspaceContextId && (await spaceHasOthers(ctx, node.workspaceContextId))) return true;
    if ((await sharedFoldersAbove(ctx, node.parentId, owner)).length) return true;
  }
  const units = await ctx.db.query("workUnits").withIndex("by_owner_updated", (q) => q.eq("ownerAccountId", owner)).order("desc").take(200);
  if (units.some((unit) => unit.sharedAt !== undefined && !unit.removedAt && !unit.code && linkShares(unit, artifact._id, owner))) return true;
  const put = await ctx.db.query("sharedPlaceItems").withIndex("by_artifact", (q) => q.eq("artifactId", artifact._id)).first();
  return put !== null && (await placesSharing(ctx, artifact, placements)).length > 0;
}

/**
 * Its owner's account is being deleted. A work goes on with whoever can change
 * it and was in it first; with nobody left in it, it goes. Its chats were
 * never the others' and go with their person.
 */
export async function handOverWork(ctx: MutationCtx, unit: Doc<"workUnits">) {
  if (unit.sharedAt === undefined || unit.removedAt || unit.code) return false;
  const people = await peopleOf(ctx, "work", unit._id);
  const members = await ctx.db.query("workMembers").withIndex("by_work", (q) => q.eq("workUnitId", unit._id)).collect();
  const next = members.filter((member) => people.get(member.accountId) === "modify").sort((a, b) => a.joinedAt - b.joinedAt)[0] ?? members.find((member) => people.has(member.accountId));
  if (!next) return false;
  for (const grant of await ctx.db.query("accessGrants").withIndex("by_resource", (q) => q.eq("resourceType", "work").eq("resourceId", unit._id)).take(400))
    if (grant.principalId === next.accountId) await ctx.db.delete(grant._id);
  for (const invitation of await ctx.db.query("shareInvitations").withIndex("by_resource_invitee", (q) => q.eq("resourceType", "work").eq("resourceId", unit._id).eq("inviteeAccountId", next.accountId)).collect()) await ctx.db.delete(invitation._id);
  for (const item of await ctx.db.query("sharedPlaceItems").withIndex("by_place", (q) => q.eq("placeType", "work").eq("placeId", unit._id)).take(ITEMS)) if (item.accountId === next.accountId) await ctx.db.delete(item._id);
  await ctx.db.delete(next._id);
  await ctx.db.patch(unit._id, {
    ownerAccountId: next.accountId,
    links: unit.links.filter((link) => !link.private || (link.by && link.by !== unit.ownerAccountId)).map(({ by, ...link }) => (by === next.accountId ? link : { ...link, by: by ?? unit.ownerAccountId })),
    mainThreadId: next.mainThreadId,
    arrangement: next.arrangement,
    seenAt: next.seenAt,
    // What stood on the card, wasn't suggested and was answered was for the person who is going.
    cardMessage: "",
    notFor: undefined,
    receipts: undefined,
    startKey: undefined,
  });
  await settleShared(ctx, "work", unit._id);
  return true;
}

/**
 * An artifact of somebody whose account is being deleted, that others open
 * through a folder, a work or a space: each keeps it, as something shared with
 * them directly, since the place itself goes with its owner.
 */
export async function keepForOthers(ctx: MutationCtx, artifact: Doc<"spectraArtifacts">) {
  const placements = await ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", artifact._id)).collect();
  const levels = new Map<Id<"accounts">, PlaceLevel>();
  for (const place of await placesSharing(ctx, artifact, placements)) for (const [accountId, level] of place.people) if (levels.get(accountId) !== "modify") levels.set(accountId, level);
  const now = Date.now();
  for (const [accountId, level] of levels)
    await ctx.db.insert("accessGrants", {
      schoolId: artifact.schoolId,
      resourceType: artifact.blueprintKey === "agent" ? "agent" : "artifact",
      resourceId: artifact._id,
      principalType: "account",
      principalId: accountId,
      level,
      capabilities: capabilitiesForLevel(level),
      source: "direct",
      createdByAccountId: artifact.ownerAccountId,
      createdAt: now,
      updatedAt: now,
    });
  return levels.size > 0;
}
