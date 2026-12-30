import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

/*
 * Folders and works shared with people (docs/workspace/11, "Folders and works").
 *
 * A shared folder shares what is in it, now and later: access is worked out
 * from where a thing is each time it is asked for, so something moved out, kept
 * private or put in Trash is gone for the others at once, with nothing to take
 * back. A shared work shares its record and the artifacts it links. Neither
 * ever shares a conversation.
 *
 * What is shared is only what belongs to the person who put it there: something
 * that was shared with them stays its owner's to share on.
 *
 * This is the one place that decides it. authorityShared asks here for people,
 * for the AI, for ChatGPT and Claude and for live editing alike.
 */

type Ctx = QueryCtx | MutationCtx;
/** Who is asking. Their school is the one they are in now. */
type Person = { accountId: Id<"accounts">; schoolId: Id<"schools"> };
export type PlaceType = "folder" | "work";
/** Where somebody may put something of theirs for the others. A space is shared by convex/workspaceSharing.ts; this is the one part of it that is alike. */
export type PutPlace = PlaceType | "space";
export type PlaceLevel = "read" | "modify";

/** As deep as a Library goes (orgTreeShared.MAX_TREE_DEPTH). */
const DEPTH = 33;
/** More folders and works than anybody has shared with them. */
const PLACES = 200;

/** Never shared with a folder or a work: a person's own calendar, tasks and conversations. */
const NEVER_SHARED = new Set(["timetable", "planner_task", "thread_reference"]);

const stronger = (a: PlaceLevel | null, b: PlaceLevel): PlaceLevel => (a === "modify" || b === "modify" ? "modify" : "read");

/** The live invitations a person accepted to folders, or to works. */
async function grantsOf(ctx: Ctx, person: Person, type: PlaceType) {
  const now = Date.now();
  const grants = await ctx.db
    .query("accessGrants")
    .withIndex("by_principal_resource_source", (q) => q.eq("principalType", "account").eq("principalId", person.accountId).eq("resourceType", type).eq("source", "direct"))
    .take(PLACES);
  const levels = new Map<string, PlaceLevel>();
  for (const grant of grants)
    if (!grant.revokedAt && (!grant.expiresAt || grant.expiresAt > now) && grant.schoolId === person.schoolId)
      levels.set(grant.resourceId, stronger(levels.get(grant.resourceId) ?? null, grant.level));
  return levels;
}

export type FolderPlace = { type: "folder"; folder: Doc<"orgNodes">; level: PlaceLevel; owner: boolean; /** The folder that was shared, which this one is in or is. */ root: Doc<"orgNodes"> };
export type WorkPlace = { type: "work"; unit: Doc<"workUnits">; level: PlaceLevel; owner: boolean };

/** Whether a person may open a folder: theirs, shared with them, or inside one that is. */
export async function folderPlace(ctx: Ctx, person: Person, folderId: Id<"orgNodes">, known?: Map<string, PlaceLevel>): Promise<FolderPlace | null> {
  const folder = await ctx.db.get(folderId);
  if (!folder || folder.kind !== "folder" || folder.deletedAt !== undefined) return null;
  if (folder.schoolId && folder.schoolId !== person.schoolId) return null;
  if (folder.accountId === person.accountId) return { type: "folder", folder, level: "modify", owner: true, root: folder };
  const granted = known ?? (await grantsOf(ctx, person, "folder"));
  if (!granted.size) return null;
  let level: PlaceLevel | null = null;
  let root = folder;
  let at = folder;
  for (let depth = 0; depth < DEPTH; depth += 1) {
    const here = granted.get(at._id);
    if (here) {
      level = stronger(level, here);
      root = at;
    }
    // Kept private: whatever is shared above no longer counts from here down.
    if (at.accessProjection === false || !at.parentId) break;
    const above: Doc<"orgNodes"> | null = await ctx.db.get(at.parentId);
    // A big folder goes to Trash a page at a time: what is in it is gone for the others from the first.
    if (above?.deletedAt !== undefined) return null;
    if (!above || above.kind !== "folder" || above.deletedAt !== undefined || above.accountId !== folder.accountId) break;
    at = above;
  }
  return level && { type: "folder", folder, level, owner: false, root };
}

/** Whether a person may open a work. A code project is never shared this way: its own page shares it through GitHub. */
export async function workPlace(ctx: Ctx, person: Person, workUnitId: Id<"workUnits">): Promise<WorkPlace | null> {
  const unit = await ctx.db.get(workUnitId);
  if (!unit || unit.removedAt || unit.code || unit.schoolId !== person.schoolId) return null;
  if (unit.ownerAccountId === person.accountId) return { type: "work", unit, level: "modify", owner: true };
  const level = (await grantsOf(ctx, person, "work")).get(workUnitId);
  return level ? { type: "work", unit, level, owner: false } : null;
}

export type SpacePlace = { type: "space"; space: Doc<"spectraWorkspaces">; level: PlaceLevel; owner: boolean };

/** Whether a person is in a space: theirs, or shared with them or with their school. */
export async function spacePlace(ctx: Ctx, person: Person, spaceId: Id<"spectraWorkspaces">): Promise<SpacePlace | null> {
  const space = await ctx.db.get(spaceId);
  if (!space || space.status !== "active" || space.schoolId !== person.schoolId) return null;
  if (space.ownerAccountId === person.accountId) return { type: "space", space, level: "modify", owner: true };
  const now = Date.now();
  let level: PlaceLevel | null = null;
  for (const grant of await ctx.db.query("accessGrants").withIndex("by_resource", (q) => q.eq("resourceType", "workspace").eq("resourceId", spaceId)).collect()) {
    if (grant.source !== "direct" || grant.revokedAt || (grant.expiresAt && grant.expiresAt <= now)) continue;
    if (grant.principalType === "account" ? grant.principalId === person.accountId : grant.principalType === "school" && grant.principalId === person.schoolId) level = stronger(level, grant.level);
  }
  return level && { type: "space", space, level, owner: false };
}

export async function placeFor(ctx: Ctx, person: Person, type: PutPlace, placeId: string) {
  if (type === "space") {
    const id = ctx.db.normalizeId("spectraWorkspaces", placeId);
    return id && (await spacePlace(ctx, person, id));
  }
  if (type === "folder") {
    const id = ctx.db.normalizeId("orgNodes", placeId);
    return id && (await folderPlace(ctx, person, id));
  }
  const id = ctx.db.normalizeId("workUnits", placeId);
  return id && (await workPlace(ctx, person, id));
}

/** The works shared with a person, live ones only. */
export async function worksSharedWith(ctx: Ctx, person: Person) {
  const levels = await grantsOf(ctx, person, "work");
  const found = await Promise.all(
    [...levels].map(async ([raw, level]) => {
      const id = ctx.db.normalizeId("workUnits", raw);
      const unit = id && (await ctx.db.get(id));
      return unit && !unit.removedAt && !unit.code && unit.schoolId === person.schoolId && unit.ownerAccountId !== person.accountId ? { unit, level } : null;
    }),
  );
  return found.filter((each) => each !== null);
}

/** The folders shared with a person, each the one that was shared, live ones only. */
export async function foldersSharedWith(ctx: Ctx, person: Person) {
  const levels = await grantsOf(ctx, person, "folder");
  const found = await Promise.all(
    [...levels.keys()].map(async (raw) => {
      const id = ctx.db.normalizeId("orgNodes", raw);
      return id && (await folderPlace(ctx, person, id, levels));
    }),
  );
  return found.filter((place): place is FolderPlace => Boolean(place && !place.owner));
}

/**
 * A link of a shared work that lets the others open what it points at: the
 * work's owner's own, not kept private. What somebody else put there is in
 * `sharedPlaceItems`, written only when they did it themselves: the record's
 * own word for who did (`by`) is a name to show, never a reason to open.
 */
export const linkShares = (unit: Doc<"workUnits">, artifactId: Id<"spectraArtifacts">, artifactOwner: Id<"accounts">) =>
  artifactOwner === unit.ownerAccountId && unit.links.some((link) => link.artifactId === artifactId && !link.private && (link.by ?? unit.ownerAccountId) === artifactOwner);

export type PlaceSource = { kind: "folder"; folderId: Id<"orgNodes">; level: PlaceLevel } | { kind: "work"; workUnitId: Id<"workUnits">; level: PlaceLevel } | { kind: "space"; spaceId: Id<"spectraWorkspaces">; level: PlaceLevel };

/** What a person may do with somebody else's artifact because of the folders and works they share. */
export async function artifactThroughPlaces(
  ctx: Ctx,
  person: Person,
  artifact: { _id: Id<"spectraArtifacts">; ownerAccountId: Id<"accounts">; blueprintKey: string },
  /** Every place the artifact is in, whoever's. */
  placements: readonly Doc<"orgNodes">[],
): Promise<{ level: PlaceLevel | null; sources: PlaceSource[] }> {
  let level: PlaceLevel | null = null;
  const sources: PlaceSource[] = [];
  if (NEVER_SHARED.has(artifact.blueprintKey)) return { level, sources };
  const add = (source: PlaceSource) => {
    level = stronger(level, source.level);
    sources.push(source);
  };
  const [folders, works, put] = await Promise.all([
    grantsOf(ctx, person, "folder"),
    grantsOf(ctx, person, "work"),
    // What somebody put in a folder, a work or a space that isn't theirs.
    ctx.db.query("sharedPlaceItems").withIndex("by_artifact", (q) => q.eq("artifactId", artifact._id)).take(50),
  ]);
  if (folders.size)
    for (const node of placements) {
      if (node.deletedAt !== undefined || node.accountId !== artifact.ownerAccountId || node.kind !== "work" || !node.parentId || node.accessProjection === false) continue;
      const place = await folderPlace(ctx, person, node.parentId, folders);
      if (place) add({ kind: "folder", folderId: place.root._id, level: place.level });
    }
  for (const raw of works.keys()) {
    const id = ctx.db.normalizeId("workUnits", raw);
    const place = id && (await workPlace(ctx, person, id));
    if (place && linkShares(place.unit, artifact._id, artifact.ownerAccountId)) add({ kind: "work", workUnitId: place.unit._id, level: place.level });
  }
  for (const item of put) {
    if (item.accountId !== artifact.ownerAccountId) continue;
    const place = await placeFor(ctx, person, item.placeType, item.placeId);
    if (!place || !(await stillIn(ctx, item))) continue;
    if (place.type === "folder") add({ kind: "folder", folderId: place.root._id, level: place.level });
    else if (place.type === "work") add({ kind: "work", workUnitId: place.unit._id, level: place.level });
    else add({ kind: "space", spaceId: place.space._id, level: place.level });
  }
  return { level, sources };
}

/** Whoever put it there is still one of the people the place is shared with. */
async function stillIn(ctx: Ctx, item: Doc<"sharedPlaceItems">) {
  const membership = await ctx.db
    .query("schoolMemberships")
    .withIndex("by_account_status", (q) => q.eq("accountId", item.accountId).eq("status", "active"))
    .first();
  return Boolean(membership && (await placeFor(ctx, { accountId: item.accountId, schoolId: membership.schoolId }, item.placeType, item.placeId)));
}

/** What others put in a place, as the rows their owners keep them in, newest first. */
export async function putIn(ctx: Ctx, type: PutPlace, placeId: string, limit = 200) {
  const items = await ctx.db.query("sharedPlaceItems").withIndex("by_place", (q) => q.eq("placeType", type).eq("placeId", placeId)).order("desc").take(limit);
  const nodes = await Promise.all(
    items.map(async (item) => {
      const homes = await ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", item.accountId).eq("kind", "work").eq("sourceId", item.artifactId)).take(10);
      return homes.find((node) => node.deletedAt === undefined) ?? null;
    }),
  );
  return nodes.filter((node) => node !== null);
}

/** Everybody a folder or a work is shared with, its owner not counted, with what each may do. */
export const peopleOf = (ctx: Ctx, type: PlaceType, placeId: string) => grantees(ctx, type, placeId);
/** Everybody a space is shared with by name; one shared with a whole school names nobody. */
export const spacePeople = (ctx: Ctx, spaceId: Id<"spectraWorkspaces">) => grantees(ctx, "workspace", spaceId);

async function grantees(ctx: Ctx, type: PlaceType | "workspace", placeId: string) {
  const now = Date.now();
  const grants = await ctx.db.query("accessGrants").withIndex("by_resource", (q) => q.eq("resourceType", type).eq("resourceId", placeId)).take(PLACES);
  const people = new Map<Id<"accounts">, PlaceLevel>();
  for (const grant of grants) {
    if (grant.principalType !== "account" || grant.source !== "direct" || grant.revokedAt || (grant.expiresAt && grant.expiresAt <= now)) continue;
    const accountId = grant.principalId ? ctx.db.normalizeId("accounts", grant.principalId) : null;
    if (accountId) people.set(accountId, stronger(people.get(accountId) ?? null, grant.level));
  }
  return people;
}

/** The shared folders a thing is in, nearest first: who hears when it moves. */
export async function sharedFoldersAbove(ctx: Ctx, from: Id<"orgNodes"> | null | undefined, accountId: Id<"accounts">) {
  const shared: Doc<"orgNodes">[] = [];
  let next = from;
  for (let depth = 0; next && depth < DEPTH; depth += 1) {
    const at: Doc<"orgNodes"> | null = await ctx.db.get(next);
    if (!at || at.kind !== "folder" || at.accountId !== accountId) break;
    if (at.sharedAt !== undefined) shared.push(at);
    if (at.accessProjection === false) break;
    next = at.parentId;
  }
  return shared;
}
