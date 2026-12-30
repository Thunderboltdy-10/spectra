import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { writeAuditEvent } from "./auditShared";
import { bumpArtifacts, bumpShareable, evaluateArtifactAccessForActor, pushPolicyChange, requireArtifactCapabilityByAuthority } from "./authorityShared";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { sendOnline as askOnline } from "./placeOnlineShared";
import { artifactSummaryFor, listChildNodes, type OrgNode } from "./orgTreeShared";
import { hydrateNodes } from "./orgTreeViews";
import { folderPlace, foldersSharedWith, peopleOf, placeFor, putIn, sharedFoldersAbove, spacePeople, type PutPlace } from "./placeAccess";
import { leavePlace } from "./placeMembers";
import { requireSpectraActor } from "./spectraShared";
import { keepForPerson, workFor } from "./workPeople";

/*
 * Folders and works shared with people, as their pages read them
 * (docs/workspace/11, "Folders and works"). Inviting, changing what someone may
 * do and taking them off is the same as for a space (convex/authority.ts); who
 * may open what is decided in placeAccess.ts.
 */

type Ctx = QueryCtx | MutationCtx;
type Actor = Awaited<ReturnType<typeof requireSpectraActor>>;
const placeType = v.union(v.literal("folder"), v.literal("work"));
/** In a work, what is added to it is put there by adding it (workUnits.update). */
const putPlace = v.union(v.literal("folder"), v.literal("space"));

/** What one folder shows at once; past this, its subfolders have the rest. */
const SHOWN = 200;
const CHANGED_AT_ONCE = 100;
const LOG_SHOWN = 40;

const NO_PLACE = "SHARED_PLACE_NOT_FOUND: That isn't shared with you any more.";

async function names(ctx: Ctx, ids: Iterable<Id<"accounts">>) {
  const found = new Map<Id<"accounts">, { name: string; avatarUrl?: string }>();
  for (const id of new Set(ids)) {
    const account = await ctx.db.get(id);
    found.set(id, { name: account?.name?.trim() || "Someone", ...(account?.avatarUrl ? { avatarUrl: account.avatarUrl } : {}) });
  }
  return found;
}

/** Empty, one or more: how many there are may count what is kept private in it. */
const someItems = (folder: Doc<"orgNodes">) => Math.min(2, folder.childCount ?? 0);

/** The folders shared with this person, each by the one that was shared. Works shared with them are in workUnits.list. */
export const foldersWithMe = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const places = await foldersSharedWith(ctx, actor);
    // One shared inside another they have too is found there.
    const outer = [];
    for (const place of places) {
      const above = place.folder.accessProjection === false || !place.folder.parentId ? null : await folderPlace(ctx, actor, place.folder.parentId);
      if (!above) outer.push(place);
    }
    const people = await names(ctx, outer.map((place) => place.folder.accountId));
    return outer
      .map(({ folder, level }) => ({ folderId: folder._id, name: folder.name, ...(folder.color ? { color: folder.color } : {}), owner: people.get(folder.accountId)!, level, items: someItems(folder), updatedAt: folder.activityAt ?? folder.updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  },
});

/** The works a person sees in a folder that isn't theirs, or that others put in their own: read again for this person, each with whose it is. */
async function worksRead(ctx: QueryCtx, actor: Actor, nodes: readonly OrgNode[], putHere: ReadonlySet<string>) {
  const people = await names(ctx, nodes.map((node) => node.accountId));
  const works = [];
  for (const node of nodes) {
    const artifactId = node.sourceId ? ctx.db.normalizeId("spectraArtifacts", node.sourceId) : null;
    if (!artifactId) continue;
    const access = await evaluateArtifactAccessForActor(ctx, actor, artifactId);
    if (!access.allowed || !access.level) continue;
    const [view] = await hydrateNodes(ctx, [node], { withSource: true });
    if (!view || view.source?.available === false) continue;
    const mine = node.accountId === actor.accountId;
    works.push({
      ...view,
      // Somebody else's: the menus here act on it as shared, never as this person's own place of it.
      source: view.source ? { ...view.source, owned: mine, shared: true } : view.source,
      author: people.get(node.accountId)!.name,
      mine,
      /** Put here by somebody it isn't the folder of. */
      put: putHere.has(artifactId),
      accessLevel: access.level,
    });
  }
  return works;
}

/**
 * A folder as somebody it is shared with sees it: what is in it that they may
 * open, whose each thing is, and who else is here. What its owner keeps
 * private is not hinted at. For the owner: only what the others put in it, the
 * rest being their own Library.
 */
export const folder = query({
  args: { folderId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const id = ctx.db.normalizeId("orgNodes", args.folderId);
    const place = id && (await folderPlace(ctx, actor, id));
    if (!place) return null;
    const shared = place.owner ? (await sharedFoldersAbove(ctx, place.folder._id, actor.accountId))[0] : place.root;
    if (!shared) return null;
    const put = await putIn(ctx, "folder", place.folder._id, SHOWN);
    const children = place.owner ? [] : (await listChildNodes(ctx, place.folder.accountId, place.folder._id)).filter((node) => node.deletedAt === undefined && node.accessProjection !== false);
    const works = await worksRead(ctx, actor, [...children.filter((node) => node.kind === "work").slice(0, SHOWN), ...put], new Set(put.map((node) => node.sourceId!)));
    const crumbs: { folderId: Id<"orgNodes">; name: string }[] = [];
    for (let at: Doc<"orgNodes"> | null = place.folder; at && !place.owner; at = at.parentId ? await ctx.db.get(at.parentId) : null) {
      crumbs.unshift({ folderId: at._id, name: at.name });
      if (at._id === place.root._id) break;
    }
    const members = await peopleOf(ctx, "folder", shared._id);
    const people = await names(ctx, [place.folder.accountId, ...members.keys()]);
    return {
      folderId: place.folder._id,
      name: place.folder.name,
      ...(place.folder.color ? { color: place.folder.color } : {}),
      mine: place.owner,
      level: place.level,
      owner: people.get(place.folder.accountId)!,
      /** The folder that was shared, when this is one inside it. */
      sharedAs: { folderId: shared._id, name: shared.name },
      crumbs,
      people: [...people].map(([accountId, person]) => ({ accountId, ...person, me: accountId === actor.accountId, owner: accountId === place.folder.accountId, level: members.get(accountId) ?? ("modify" as const) })),
      folders: children.filter((node) => node.kind === "folder").slice(0, SHOWN).map((node) => ({ folderId: node._id, name: node.name, ...(node.color ? { color: node.color } : {}), items: someItems(node) })),
      works,
    };
  },
});

/** Puts artifacts of the person's own in a folder or a space shared with them, for everybody in it. They stay in their own Library. */
export const put = mutation({
  args: { type: putPlace, id: v.string(), artifactIds: v.array(v.id("spectraArtifacts")) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const place = await placeFor(ctx, actor, args.type, args.id);
    if (!place || place.owner) throw new Error(NO_PLACE);
    if (place.level !== "modify") throw new Error("SHARED_PLACE_LOOK_ONLY: You can open what is in here, not add to it. Ask whoever shared it.");
    const here = new Set((await ctx.db.query("sharedPlaceItems").withIndex("by_place", (q) => q.eq("placeType", args.type).eq("placeId", args.id)).take(SHOWN + 1)).map((item) => item.artifactId));
    const added: Id<"spectraArtifacts">[] = [];
    for (const artifactId of new Set(args.artifactIds.slice(0, CHANGED_AT_ONCE))) {
      if (here.has(artifactId) || here.size + added.length >= SHOWN) continue;
      // Only what is theirs to share: something shared with them stays its owner's to share on.
      const summary = await artifactSummaryFor(ctx, artifactId);
      if (summary?.ownerAccountId !== actor.accountId || summary.schoolId !== actor.schoolId || summary.status !== "active") continue;
      await requireArtifactCapabilityByAuthority(ctx, actor, artifactId, "share");
      await ctx.db.insert("sharedPlaceItems", { placeType: args.type, placeId: args.id, artifactId, accountId: actor.accountId, createdAt: Date.now() });
      added.push(artifactId);
    }
    if (added.length) {
      await bumpArtifacts(ctx, added, actor.accountId);
      await note(ctx, actor, "shared_place.items.added", `${args.type}:${args.id}`, { added: added.length });
    }
    return { added };
  },
});

/** Takes something somebody put there out of it again: whose it is may, and whose place it is. */
export const takeOut = mutation({
  args: { type: putPlace, id: v.string(), artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const place = await placeFor(ctx, actor, args.type, args.id);
    const items = (await ctx.db.query("sharedPlaceItems").withIndex("by_artifact", (q) => q.eq("artifactId", args.artifactId)).take(50)).filter((item) => item.placeType === args.type && item.placeId === args.id);
    const allowed = items.filter((item) => item.accountId === actor.accountId || place?.owner);
    for (const item of allowed) await ctx.db.delete(item._id);
    if (allowed.length) {
      await bumpArtifacts(ctx, [args.artifactId], actor.accountId);
      await note(ctx, actor, "shared_place.items.taken_out", `${args.type}:${args.id}`, { artifactId: args.artifactId });
    }
    return { takenOut: allowed.length > 0 };
  },
});

/** Keeps things in a shared folder to their owner, or lets the others see them again. */
export const setPrivate = mutation({
  args: { nodeIds: v.array(v.id("orgNodes")), private: v.boolean() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    let changed = 0;
    for (const nodeId of new Set(args.nodeIds.slice(0, CHANGED_AT_ONCE))) {
      const node = await ctx.db.get(nodeId);
      if (!node || node.accountId !== actor.accountId || node.deletedAt !== undefined || (node.kind !== "work" && node.kind !== "folder") || (node.accessProjection === false) === args.private) continue;
      await ctx.db.patch(node._id, { accessProjection: args.private ? false : undefined });
      changed += 1;
    }
    if (changed) await note(ctx, actor, args.private ? "shared_place.items.private" : "shared_place.items.shared", "selection", { changed });
    return { changed };
  },
});

/** Leaves a folder or a work somebody shared. What this person put in it goes with them. */
export const leave = mutation({
  args: { type: placeType, id: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const place = await placeFor(ctx, actor, args.type, args.id);
    if (place?.owner) throw new Error("SHARING_OWNER_INVARIANT: This is yours. Stop sharing it instead.");
    const now = Date.now();
    const grants = await ctx.db.query("accessGrants").withIndex("by_resource", (q) => q.eq("resourceType", args.type).eq("resourceId", args.id)).take(400);
    const mine = grants.filter((grant) => grant.principalType === "account" && grant.principalId === actor.accountId && !grant.revokedAt);
    if (!mine.length) return { left: false };
    for (const grant of mine) await ctx.db.patch(grant._id, { revokedAt: now, updatedAt: now });
    const invitations = await ctx.db.query("shareInvitations").withIndex("by_resource_invitee", (q) => q.eq("resourceType", args.type).eq("resourceId", args.id).eq("inviteeAccountId", actor.accountId)).collect();
    for (const invitation of invitations) if (invitation.status === "accepted") await ctx.db.patch(invitation._id, { status: "revoked", revokedAt: now, updatedAt: now });
    await leavePlace(ctx, actor.accountId, args.type, args.id);
    await bumpShareable(ctx, args.type, args.id, actor.schoolId, actor.accountId);
    await note(ctx, actor, "shared_place.left", args.id, { type: args.type });
    return { left: true };
  },
});

/** What the others changed in a shared work since this person last looked, newest first, and before that. */
export const others = query({
  args: { workUnitId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const id = ctx.db.normalizeId("workUnits", args.workUnitId);
    const found = id && (await workFor(ctx, actor, id));
    if (!found || found.unit.sharedAt === undefined) return null;
    const rows = await ctx.db.query("workLog").withIndex("by_work", (q) => q.eq("workUnitId", found.unit._id)).order("desc").take(LOG_SHOWN);
    const people = await names(ctx, rows.map((row) => row.accountId));
    const seenAt = found.unit.seenAt ?? found.unit.sharedAt;
    const read = [];
    for (const row of rows) {
      // Named only for whoever may open it: the log never tells of something kept private.
      const access = row.artifactId ? await evaluateArtifactAccessForActor(ctx, actor, row.artifactId) : null;
      if (row.artifactId && !access?.allowed) continue;
      const title = row.artifactId ? String((await artifactSummaryFor(ctx, row.artifactId))?.projection?.title ?? "Untitled") : undefined;
      read.push({
        id: row._id,
        kind: row.kind,
        text: row.text,
        ...(row.artifactId ? { artifactId: row.artifactId, title } : {}),
        at: row.at,
        byAi: Boolean(row.byAi),
        mine: row.accountId === actor.accountId,
        who: people.get(row.accountId)!,
        fresh: row.accountId !== actor.accountId && row.at > seenAt,
      });
    }
    return { changes: read, fresh: read.filter((change) => change.fresh).length };
  },
});

export const seen = mutation({
  args: { workUnitId: v.id("workUnits") },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const found = await workFor(ctx, actor, args.workUnitId);
    if (found?.unit.sharedAt !== undefined) await keepForPerson(ctx, found.unit, { seenAt: Date.now() });
    return null;
  },
});

async function note(ctx: MutationCtx, actor: Actor, action: string, targetId: string, metadata: Record<string, string | number>) {
  await writeAuditEvent(ctx, { actorAccountId: actor.accountId, schoolId: actor.schoolId, action, targetType: "shared_place", targetId, metadata, retentionClass: "security" });
  if (action.startsWith("shared_place.items") && targetId !== "selection") await pushPolicyChange(ctx, [], [targetId]);
}

/** Folders looked through for them, and how many are named at once: the page asks again once these are online. */
const LOOKED_IN = 60;
const HELD_SHOWN = 40;

/**
 * What of this person's own the others in a place can't open, because its words
 * are kept on one of this person's computers: it is on its way online, or
 * waits for its computer. What they keep private there is left alone. Asked
 * for a place that isn't shared yet too, so Share can say so first.
 */
async function heldIn(ctx: QueryCtx | MutationCtx, args: { type: PutPlace; id: string }) {
  const actor = await requireSpectraActor(ctx);
  const place = await placeFor(ctx, actor, args.type, args.id);
  if (!place) return null;
  const own = new Set<Id<"spectraArtifacts">>();
  const take = (raw: string | undefined) => {
    const id = raw ? ctx.db.normalizeId("spectraArtifacts", raw) : null;
    if (id) own.add(id);
  };
  for (const item of await ctx.db.query("sharedPlaceItems").withIndex("by_place", (q) => q.eq("placeType", args.type).eq("placeId", args.id)).take(SHOWN)) if (item.accountId === actor.accountId) take(item.artifactId);
  if (place.type === "work") {
    for (const link of place.unit.links) if (!link.private && (link.by ?? place.unit.ownerAccountId) === actor.accountId) take(link.artifactId);
  } else if (place.owner) {
    const space = place.type === "space";
    const root = space ? await ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", actor.accountId).eq("kind", "workspace").eq("sourceId", place.space._id)).first() : place.folder;
    const folders = root ? [root._id] : [];
    for (let at = 0; at < folders.length && at < LOOKED_IN; at += 1)
      for (const node of await listChildNodes(ctx, actor.accountId, folders[at]!)) {
        if (node.deletedAt !== undefined || node.accessProjection === false) continue;
        if (node.kind === "folder") folders.push(node._id);
        // In a space only what was shared with it is anybody else's to open.
        else if (node.kind === "work" && (!space || node.accessProjection === true)) take(node.sourceId);
      }
  }
  const held: { artifactId: Id<"spectraArtifacts">; title: string; storeId: string | null }[] = [];
  for (const artifactId of own) {
    const summary = await artifactSummaryFor(ctx, artifactId);
    const { storageHome, storageStoreId, title } = (summary?.projection ?? {}) as { storageHome?: string; storageStoreId?: string; title?: string };
    if (storageHome === "device" && summary?.ownerAccountId === actor.accountId) held.push({ artifactId, title: title ?? "Untitled", storeId: storageStoreId ?? null });
    if (held.length >= HELD_SHOWN) break;
  }
  const shared =
    place.type === "work" ? place.unit.sharedAt !== undefined : place.type === "space" ? !place.owner || (await spacePeople(ctx, place.space._id)).size > 0 : !place.owner || (await sharedFoldersAbove(ctx, place.folder._id, actor.accountId)).length > 0;
  return { shared, held };
}

const anyPlace = { type: v.union(placeType, v.literal("space")), id: v.string() };

export const keptOnComputer = query({ args: anyPlace, handler: heldIn });

/** Tells the computers that hold them to send them online: for what was in a shared place before that was noticed by itself. */
export const sendOnline = mutation({
  args: anyPlace,
  handler: async (ctx, args) => {
    const kept = await heldIn(ctx, args);
    if (kept?.shared) await askOnline(ctx, kept.held.map((work) => work.artifactId));
    return null;
  },
});
