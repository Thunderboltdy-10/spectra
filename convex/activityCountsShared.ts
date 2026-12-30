import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { countsAsMade, utcDay, utcMonth, withCount, type CountChange } from "../shared/activity-counts";
import { shownFormat, shownType } from "../shared/saved-visual";

type Db = Pick<MutationCtx, "db">;

export const activityStart = (ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">) =>
  ctx.db.query("activityStarts").withIndex("by_account", (q) => q.eq("accountId", accountId)).unique();

/** Counts things on the days they happened, one write for each month. */
export async function countAll(ctx: Db, accountId: Id<"accounts">, changes: readonly { at: number; change: CountChange }[]) {
  const months = new Map<string, { at: number; change: CountChange }[]>();
  for (const each of changes) months.set(utcMonth(each.at), [...(months.get(utcMonth(each.at)) ?? []), each]);
  for (const [month, inIt] of months) {
    const row = await ctx.db.query("activityMonths").withIndex("by_account_month", (q) => q.eq("accountId", accountId).eq("month", month)).unique();
    const days = inIt.reduce((all, { at, change }) => withCount(all, utcDay(at), change), row?.days ?? []);
    if (row) await ctx.db.patch(row._id, { days });
    else await ctx.db.insert("activityMonths", { accountId, month, days });
  }
}

/** An artifact is there for the first time. What there was before counting began is read in once, apart (activityCounts.ts). */
export async function countMade(ctx: Db, artifact: Pick<Doc<"spectraArtifacts">, "ownerAccountId" | "blueprintKey" | "nativeFormat" | "createdFrom" | "createdAt" | "status">) {
  if (!countsAsMade(artifact.blueprintKey) || artifact.status === "deleted") return;
  const start = await activityStart(ctx, artifact.ownerAccountId);
  if (!start || artifact.createdAt < start.since) return;
  await countAll(ctx, artifact.ownerAccountId, [{ at: artifact.createdAt, change: { made: shownType(artifact.blueprintKey, shownFormat(artifact)) } }]);
}

export async function countHelper(ctx: Db, accountId: Id<"accounts">, now: number) {
  if (await activityStart(ctx, accountId)) await countAll(ctx, accountId, [{ at: now, change: { helper: true } }]);
}
