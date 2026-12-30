import type { MutationCtx } from "./_generated/server";
import type { PutPlace } from "./placeAccess";

/** A folder, a work or a space is gone for good: nothing about who it was shared with stays. */
export async function forgetPlace(ctx: MutationCtx, type: PutPlace, placeId: string) {
  let removed = 0;
  const drop = async (rows: ReadonlyArray<{ _id: Parameters<typeof ctx.db.delete>[0] }>) => {
    for (const row of rows) await ctx.db.delete(row._id);
    removed += rows.length;
  };
  const resourceType = type === "space" ? "workspace" : type;
  await drop(await ctx.db.query("accessGrants").withIndex("by_resource", (q) => q.eq("resourceType", resourceType).eq("resourceId", placeId)).take(400));
  await drop(await ctx.db.query("shareInvitations").withIndex("by_resource", (q) => q.eq("resourceType", resourceType).eq("resourceId", placeId)).take(400));
  await drop(await ctx.db.query("sharedPlaceItems").withIndex("by_place", (q) => q.eq("placeType", type).eq("placeId", placeId)).take(400));
  const unitId = type === "work" ? ctx.db.normalizeId("workUnits", placeId) : null;
  if (!unitId) return removed;
  await drop(await ctx.db.query("workMembers").withIndex("by_work", (q) => q.eq("workUnitId", unitId)).take(400));
  await drop(await ctx.db.query("workLog").withIndex("by_work", (q) => q.eq("workUnitId", unitId)).take(400));
  return removed;
}
