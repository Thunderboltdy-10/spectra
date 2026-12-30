import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { workPlace } from "./placeAccess";

/*
 * A work as one person has it. What it is about is one record for everybody it
 * is shared with; its chat, the chats from before, its helpers and how it was
 * left are each person's own. The owner's are on the work itself, somebody
 * else's in `workMembers`. Everything about a work's chats goes through here,
 * so nobody is ever handed another person's.
 */

type Ctx = QueryCtx | MutationCtx;
/** `person`: whose chat and helpers this one has, when not its owner's. */
export type WorkOf = Doc<"workUnits"> & { person?: Id<"accounts"> };

export const personOf = (unit: WorkOf) => unit.person ?? unit.ownerAccountId;

const memberRow = (ctx: Ctx, unitId: Id<"workUnits">, accountId: Id<"accounts">) =>
  ctx.db.query("workMembers").withIndex("by_work", (q) => q.eq("workUnitId", unitId).eq("accountId", accountId)).unique();

/** The work as this person has it. Whether they may open it is `workFor`'s to say. */
export async function asPerson(ctx: Ctx, unit: Doc<"workUnits">, accountId: Id<"accounts">): Promise<WorkOf> {
  if (unit.ownerAccountId === accountId) return unit;
  const member = await memberRow(ctx, unit._id, accountId);
  return { ...unit, person: accountId, mainThreadId: member?.mainThreadId, arrangement: member?.arrangement, seenAt: member?.seenAt, notFor: undefined, receipts: member?.receipts };
}

/** The work, for somebody who may open it; to change it, for somebody who may do that. */
export async function workFor(ctx: Ctx, actor: { accountId: Id<"accounts">; schoolId: Id<"schools"> }, workUnitId: Id<"workUnits">) {
  const unit = await ctx.db.get(workUnitId);
  if (!unit || unit.removedAt || unit.schoolId !== actor.schoolId) return null;
  if (unit.ownerAccountId === actor.accountId) return { unit: unit as WorkOf, level: "modify" as const, owner: true };
  const place = await workPlace(ctx, actor, workUnitId);
  return place && { unit: await asPerson(ctx, place.unit, actor.accountId), level: place.level, owner: false };
}

/** What is this person's own of the work: their chat, how they left it, what they saw. */
export async function keepForPerson(ctx: MutationCtx, unit: WorkOf, patch: Partial<Pick<Doc<"workMembers">, "mainThreadId" | "arrangement" | "seenAt" | "receipts">>) {
  if (!unit.person) return await ctx.db.patch(unit._id, patch);
  const member = await memberRow(ctx, unit._id, unit.person);
  if (member) await ctx.db.patch(member._id, patch);
  else await ctx.db.insert("workMembers", { workUnitId: unit._id, accountId: unit.person, joinedAt: Date.now(), ...patch });
}

/** The conversations one person has in a work. Always asked for by whose they are. */
export const threadsInWork = (ctx: Ctx, unit: WorkOf, role: "main" | "earlier" | "helper", limit: number) =>
  ctx.db
    .query("spectraThreads")
    .withIndex("by_work_person", (q) => q.eq("workUnitId", unit._id).eq("ownerAccountId", personOf(unit)).eq("workRole", role))
    .order("desc")
    .take(limit);
