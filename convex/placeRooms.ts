import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { workspaceIsClass } from "./orgTreeShared";
import { placeFor, sharedFoldersAbove, spacePeople } from "./placeAccess";
import { requireSpectraActor } from "./spectraShared";

/*
 * Who may be seen in the Library (docs/design/LIFE.md, "Spectra's cursor"):
 * only people together in a folder, a work or a space that is shared, and only
 * there. A person's own Library has no room, and neither does a class space,
 * where a whole class would be watched browsing.
 *
 * The room itself is kept by the gateway (scripts/place-rooms.mjs) and holds
 * nothing. This says who may come in, each time it is asked.
 */

type Person = { accountId: Id<"accounts">; schoolId: Id<"schools"> };
export const roomPlace = v.union(v.literal("folder"), v.literal("work"), v.literal("space"));

/** The places being in this one hangs on, itself first; null when it has no room for this person. */
async function roomFor(ctx: QueryCtx, person: Person, type: "folder" | "work" | "space", id: string): Promise<string[] | null> {
  const place = await placeFor(ctx, person, type, id);
  if (!place) return null;
  if (place.type === "work") return place.unit.sharedAt === undefined ? null : [`work:${place.unit._id}`];
  if (place.type === "space") {
    if (workspaceIsClass(place.space)) return null;
    // One open to a whole school without naming anybody is no more a place to be seen in than a class.
    return (await spacePeople(ctx, place.space._id)).size ? [`space:${place.space._id}`] : null;
  }
  const shared = await sharedFoldersAbove(ctx, place.folder._id, place.folder.accountId);
  return shared.length ? [...new Set([`folder:${place.folder._id}`, ...shared.map((folder) => `folder:${folder._id}`)])] : null;
}

/** Whether a page is in a place where others may see them, and what it hangs on. Live: once it isn't, the page leaves. */
export const room = query({
  args: { type: roomPlace, id: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    return await roomFor(ctx, actor, args.type, args.id);
  },
});

/** More than one step of an AI ever touches. */
const NEAR = 6;

/** The shared places something of this person's own is right in: where the others there would see their AI at it. */
export const near = query({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const found: { id: string; room: string }[] = [];
    for (const id of args.ids.slice(0, NEAR)) {
      const unitId = ctx.db.normalizeId("workUnits", id);
      if (unitId) {
        if (await roomFor(ctx, actor, "work", unitId)) found.push({ id, room: `work:${unitId}` });
        continue;
      }
      const nodeId = ctx.db.normalizeId("orgNodes", id);
      const artifactId = ctx.db.normalizeId("spectraArtifacts", id);
      const node = nodeId
        ? await ctx.db.get(nodeId)
        : artifactId && (await ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", actor.accountId).eq("kind", "work").eq("sourceId", artifactId)).filter((q) => q.eq(q.field("deletedAt"), undefined)).first());
      if (!node || node.accountId !== actor.accountId || node.deletedAt !== undefined || node.accessProjection === false || !node.parentId) continue;
      const parent = await ctx.db.get(node.parentId);
      if (parent?.kind === "workspace") {
        // In a space only what was shared with it is seen by the others.
        if (node.accessProjection === true && parent.sourceId && (await roomFor(ctx, actor, "space", parent.sourceId))) found.push({ id, room: `space:${parent.sourceId}` });
        continue;
      }
      const [shared] = await sharedFoldersAbove(ctx, node.parentId, actor.accountId);
      if (shared) found.push({ id, room: `folder:${node.parentId}` });
    }
    return found;
  },
});
