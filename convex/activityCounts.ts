import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation, mutation, query } from "./functions";
import { activityStart, countAll } from "./activityCountsShared";
import { getAuthenticatedAccount } from "./identityShared";
import { activityDayStart } from "../shared/activity";
import { countsAsMade } from "../shared/activity-counts";
import { shownFormat, shownType } from "../shared/saved-visual";

/*
 * Your activity (docs/product/ACTIVITY.md): counts kept as things happen, so
 * the page reads a few small rows and never the work itself. Counting begins
 * the first time a person is here; the artifacts and days from before are read
 * in once, a page at a time.
 */

const PAGE = 100;
/** Five years of months. */
const MONTHS = 60;

/** Your activity was opened before counting began: it begins now, with this hour, so what they made before shows at once. */
export const begin = mutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const account = await getAuthenticatedAccount(ctx);
    if (account && !(await activityStart(ctx, account._id))) await countHere(ctx, account._id, Date.now());
    return null;
  },
});

/** They are here in a new hour (activity.ts). */
export async function countHere(ctx: MutationCtx, accountId: Id<"accounts">, now: number) {
  if (!(await activityStart(ctx, accountId))) {
    await ctx.db.insert("activityStarts", { accountId, since: now });
    await ctx.scheduler.runAfter(0, internal.activityCounts.readBefore, { accountId, cursor: null });
  }
  await countAll(ctx, accountId, [{ at: now, change: { hour: new Date(now).getUTCHours() } }]);
}

/** What there was before counting began: the days they were here, then their artifacts by the day each was made. */
export const readBefore = internalMutation({
  args: { accountId: v.id("accounts"), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { accountId, cursor }): Promise<null> => {
    const start = await activityStart(ctx, accountId);
    if (!start || start.ready) return null;
    if (cursor === null) {
      const row = await ctx.db.query("accountActivity").withIndex("by_account", (q) => q.eq("accountId", accountId)).unique();
      const here = (row?.days ?? []).flatMap((packed, back) => (packed ? [{ at: activityDayStart(row!.day - back), change: { here: true as const } }] : []));
      if (here.length) await countAll(ctx, accountId, here);
    }
    const page = await ctx.db
      .query("spectraArtifactSummaries")
      .withIndex("by_account_created", (q) => q.eq("ownerAccountId", accountId).lt("createdAt", start.since))
      .paginate({ numItems: PAGE, cursor });
    const made = page.page.flatMap((row) => (row.createdAt && row.status !== "deleted" && countsAsMade(row.blueprintKey) ? [{ at: row.createdAt, change: { made: shownType(row.blueprintKey, shownFormat({ blueprintKey: row.blueprintKey, nativeFormat: row.projection?.nativeFormat, createdFrom: row.projection?.createdFrom })) } }] : []));
    if (made.length) await countAll(ctx, accountId, made);
    if (page.isDone) await ctx.db.patch(start._id, { ready: true });
    else await ctx.scheduler.runAfter(0, internal.activityCounts.readBefore, { accountId, cursor: page.continueCursor });
    return null;
  },
});

/** The person's own counts, and since when helpers and hours are among them. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return null;
    const [start, months] = await Promise.all([
      activityStart(ctx, account._id),
      ctx.db.query("activityMonths").withIndex("by_account_month", (q) => q.eq("accountId", account._id)).order("desc").take(MONTHS),
    ]);
    return { since: start?.since ?? null, ready: Boolean(start?.ready), days: months.reverse().flatMap((row) => row.days) };
  },
});
