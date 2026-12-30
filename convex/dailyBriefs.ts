import { v } from "convex/values";
import { internalMutation, mutation, query } from "./functions";
import { noteNews } from "./backgroundWork";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { briefSettledValidator, briefSuggestionValidator, weekReviewFields } from "./dailyBriefSchema";
import { getAuthenticatedAccount } from "./identityShared";
import { platformStopped } from "./platformControls";
import { schoolSetupForAccount } from "./schoolSetupShared";
import { startUnit } from "./workUnits";
import { AWAY_AFTER_MS } from "../shared/away";
import { reviewedWeek } from "../shared/week-review";

/*
 * The morning brief (docs/product/HOME.md, "The morning brief"). Each account
 * keeps one row, for the reader's current day: the next day's claim replaces
 * it, keeping the last brief only as `previous`, which Home shows until the
 * new day's is ready and which goes once it is. A claim lets one writer
 * through per day; a failed or abandoned claim can be taken again after a
 * while. A brief is written once a day and never on request.
 *
 * Sunday's brief also holds the review of the week (HOME.md, "The Sunday
 * review"). It stays through Monday, across Monday's claim, until it is put
 * away; a goal taken on becomes a work.
 *
 * Each student's wake-up time is kept as a schedule; a cron hands the due
 * ones to the app a little before they wake, so the brief is waiting. A
 * reader away for three days stops getting them: their schedule rests, out of
 * the cron's way, until Home opens again, writes that day's brief there and
 * sets the schedule going.
 */

const RECLAIM_AFTER_MS = 15 * 60_000;
/** Two devices in different time zones can be a day apart: the earlier day waits this long, or each would replace the other's brief forever. */
const EARLIER_DAY_AFTER_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
/** How long before waking the brief is written. */
export const BRIEF_LEAD_MS = 30 * 60_000;
/** A schedule missed by more than this (the app was down) skips that morning. */
const STALE_AFTER_MS = 3 * 60 * 60_000;
const DISPATCH_BATCH = 50;
/** Days without opening Home after which the briefs stop. */
const IDLE_AFTER_MS = AWAY_AFTER_MS;
/** Home tells the schedule it was seen at most this often. */
const SEEN_EVERY_MS = 6 * 60 * 60_000;
/** Where a resting schedule waits: past any morning the cron will reach before Home sets it again. */
const RESTING_MS = 365 * DAY_MS;

async function rowOf(ctx: QueryCtx, accountId: Id<"accounts">) {
  return await ctx.db
    .query("dailyBriefs")
    .withIndex("by_account", (q) => q.eq("accountId", accountId))
    .first();
}

/** Whoever finished setting up gets a brief, with or without a school's systems behind it. */
function briefAllowed(setup: { setupComplete: boolean; establishedAt: number | null; phase: string }, at: number) {
  const established = setup.establishedAt !== null && at > setup.establishedAt;
  return established || (setup.setupComplete && (setup.phase === "ready" || setup.phase === "awaiting_connection"));
}

/** The end of a "YYYY-MM-DD" day, the latest that day can be anywhere: a query compares with this, not the clock. */
function endOfDay(day: string) {
  const start = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(start) ? start + 24 * 60 * 60 * 1_000 : 0;
}

/** The brief a row keeps from before `day`: its own when it is an earlier day's, else the one it replaced. */
function earlierBrief(row: Doc<"dailyBriefs">, day: string) {
  if (row.day < day && row.state === "ready")
    return { day: row.day, recap: row.recap ?? "", ahead: row.ahead, suggestions: row.suggestions ?? [], settled: row.settled };
  if (row.previous && row.previous.day < day)
    return { day: row.previous.day, recap: row.previous.recap ?? "", ahead: row.previous.ahead, suggestions: row.previous.suggestions ?? [], settled: row.previous.settled };
  return undefined;
}

/** The review the row holds for `day`: Sunday's, until Monday ends. */
const reviewOf = (row: Doc<"dailyBriefs">, day: string) => (row.review && row.review.week === reviewedWeek(day) ? row.review : undefined);

/** Whoever joined at the week's end, or after it, has no week to look back on. */
function joinedTooLate(establishedAt: number | null, day: string) {
  const week = reviewedWeek(day);
  return Boolean(week && establishedAt !== null && establishedAt > Date.parse(`${week}T00:00:00Z`) + 7 * DAY_MS);
}

/**
 * Today's brief: its state, or "absent" when there is none for `day` yet.
 * Until it is ready, `previous` is the last day's, which Home keeps showing.
 * `review` is the week's, until it is put away; `reviewed` says there is none
 * left to write: it is written, or they weren't here for the week. Null only for a reader with no brief at all.
 */
export const today = query({
  args: { day: v.string() },
  handler: async (ctx, { day }) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return null;
    const setup = await schoolSetupForAccount(ctx, account._id);
    if (!briefAllowed(setup, endOfDay(day))) return null;
    const row = await rowOf(ctx, account._id);
    if (!row) return null;
    if (row.claimedAt < (setup.completedAt ?? 0)) return null;
    const previous = row.day === day && row.state === "ready" ? undefined : earlierBrief(row, day);
    const kept = reviewOf(row, day);
    const { closedAt, ...open } = kept ?? { closedAt: undefined };
    const review = { ...(kept || joinedTooLate(setup.establishedAt, day) ? { reviewed: true } : {}), ...(kept && !closedAt ? { review: open as Omit<NonNullable<typeof kept>, "closedAt"> } : {}) };
    if (row.day !== day) return { state: "absent" as const, claimedAt: 0, recap: undefined, ahead: undefined, suggestions: [], ...review, ...(previous ? { previous } : {}) };
    return {
      state: row.state,
      recap: row.recap,
      ahead: row.ahead,
      ...review,
      suggestions: row.suggestions ?? [],
      settled: row.settled ?? [],
      claimedAt: row.claimedAt,
      ...(previous ? { previous } : {}),
    };
  },
});

/** Takes the day's brief for writing; false when it is written or being written. */
export const claim = mutation({
  args: { day: v.string() },
  handler: async (ctx, { day }) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const setup = await schoolSetupForAccount(ctx, account._id);
    if (!briefAllowed(setup, Date.now())) return false;
    const completedAt = setup.completedAt ?? 0;
    const now = Date.now();
    const row = await rowOf(ctx, account._id);
    if (row && row.day === day) {
      if (row.claimedAt >= completedAt) {
        if (row.state === "ready") return false;
        if (now - row.claimedAt < RECLAIM_AFTER_MS) return false;
      }
    } else if (row && row.day > day && now - row.claimedAt < EARLIER_DAY_AFTER_MS) return false;
    // The last brief stays on the page while this one is written.
    const previous = row && row.claimedAt >= completedAt ? earlierBrief(row, day) : undefined;
    const review = row && row.claimedAt >= completedAt ? reviewOf(row, day) : undefined;
    const fresh = { day, state: "writing" as const, claimedAt: now, recap: undefined, ahead: undefined, week: undefined, review, suggestions: undefined, settled: undefined, previous, updatedAt: now };
    if (row) await ctx.db.patch(row._id, fresh);
    else await ctx.db.insert("dailyBriefs", { accountId: account._id, ...fresh });
    return true;
  },
});

export const save = mutation({
  args: {
    day: v.string(),
    recap: v.optional(v.string()),
    ahead: v.optional(v.string()),
    /** The app before the review sent Monday's sentences here; nothing keeps them now. */
    week: v.optional(v.string()),
    review: v.optional(v.object(weekReviewFields)),
    suggestions: v.optional(v.array(briefSuggestionValidator)),
    settled: v.optional(briefSettledValidator),
    failed: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const row = await rowOf(ctx, account._id);
    if (!row || row.day !== args.day) return;
    await ctx.db.patch(row._id, {
      state: args.failed ? "failed" : "ready",
      recap: args.recap?.slice(0, 600),
      ahead: args.ahead?.slice(0, 600),
      ...(args.review && args.review.week === reviewedWeek(args.day)
        ? { review: { ...args.review, done: args.review.done.slice(0, 700), made: args.review.made.slice(0, 4), goals: args.review.goals.slice(0, 3) } }
        : {}),
      suggestions: args.suggestions?.slice(0, 5),
      settled: args.settled?.slice(0, 14),
      // A failed brief leaves the last one showing; a written one replaces it.
      ...(args.failed ? {} : { previous: undefined }),
      updatedAt: Date.now(),
    });
  },
});

/** Marks a suggestion acted on, with what it made or added. */
export const mark = mutation({
  args: { day: v.string(), index: v.number(), doneId: v.optional(v.string()) },
  handler: async (ctx, { day, index, doneId }) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const row = await rowOf(ctx, account._id);
    const suggestions = row?.day === day ? row.suggestions : undefined;
    if (!row || !suggestions?.[index]) return;
    await ctx.db.patch(row._id, {
      suggestions: suggestions.map((item, at) => (at === index ? { ...item, done: true, ...(doneId ? { doneId } : {}) } : item)),
    });
  },
});

/** Takes a goal of the review on: the work it already is, or one started for it. Answers with the work. */
export const takeGoal = mutation({
  args: { week: v.string(), index: v.number() },
  handler: async (ctx, { week, index }) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const row = await rowOf(ctx, account._id);
    const review = row?.review;
    const goal = review?.week === week ? review.goals[index] : undefined;
    if (!row || !review || !goal) return null;
    let workUnitId = goal.workUnitId ? ctx.db.normalizeId("workUnits", goal.workUnitId) : null;
    const going = workUnitId ? await ctx.db.get(workUnitId) : null;
    if (!going || going.ownerAccountId !== account._id || going.removedAt) {
      const links = (goal.uses ?? []).flatMap((id) => {
        const artifactId = ctx.db.normalizeId("spectraArtifacts", id);
        return artifactId ? [{ artifactId }] : [];
      });
      workUnitId = await startUnit(ctx, { title: goal.title, goal: goal.title, links, ...(goal.why ? { cardMessage: goal.why } : {}), ...(goal.dueDay ? { dueDay: goal.dueDay } : {}) }, `review:${week}:${index}`);
      if (goal.first) await ctx.db.patch(workUnitId, { next: { text: goal.first } });
    }
    await ctx.db.patch(row._id, {
      review: { ...review, goals: review.goals.map((entry, at) => (at === index ? { ...entry, workUnitId: String(workUnitId), taken: true } : entry)) },
    });
    return String(workUnitId);
  },
});

/** Puts the week's review away, or back. */
export const closeReview = mutation({
  args: { week: v.string(), closed: v.boolean() },
  handler: async (ctx, { week, closed }) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const row = await rowOf(ctx, account._id);
    if (row?.review?.week === week) await ctx.db.patch(row._id, { review: { ...row.review, closedAt: closed ? Date.now() : undefined } });
  },
});

/** Keeps the student's wake-up time; `wakeAt` is the next one, worked out where the zone is known. */
export const setSchedule = mutation({
  args: { enabled: v.boolean(), wakeTime: v.string(), timeZone: v.string(), wakeAt: v.number() },
  handler: async (ctx, { enabled, wakeTime, timeZone, wakeAt }) => {
    const account = await getAuthenticatedAccount(ctx);
    if (!account) return;
    const row = await ctx.db
      .query("briefSchedules")
      .withIndex("by_account", (q) => q.eq("accountId", account._id))
      .first();
    if (!enabled) {
      if (row) await ctx.db.delete(row._id);
      return;
    }
    const nextAt = wakeAt - BRIEF_LEAD_MS;
    const now = Date.now();
    const seen = row?.seenAt !== undefined && now - row.seenAt < SEEN_EVERY_MS;
    if (row && seen && row.wakeTime === wakeTime && row.timeZone === timeZone && row.nextAt === nextAt) return;
    const fields = { clerkId: account.clerkId, wakeTime, timeZone, nextAt, seenAt: now, updatedAt: now };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("briefSchedules", { accountId: account._id, ...fields });
  },
});

/** Whether dispatchDue has work (heartbeat.ts); never narrower than what it reads. */
export async function briefsDue(ctx: Pick<QueryCtx, "db">, now: number) {
  return Boolean(await ctx.db.query("briefSchedules").withIndex("by_next", (q) => q.lte("nextAt", now)).first());
}

/** The heartbeat job: hands each brief due now to the app and moves its schedule to the next morning. */
export const dispatchDue = internalMutation({
  args: {},
  handler: async (ctx) => {
    if ((await platformStopped(ctx, "background")) || (await platformStopped(ctx, "ai"))) return null;
    const now = Date.now();
    const due = await ctx.db
      .query("briefSchedules")
      .withIndex("by_next", (q) => q.lte("nextAt", now))
      .take(DISPATCH_BATCH);
    for (const schedule of due) {
      const setup = await schoolSetupForAccount(ctx, schedule.accountId);
      if (!briefAllowed(setup, now)) {
        await ctx.db.patch(schedule._id, { nextAt: now + DAY_MS });
        continue;
      }
      if (now - (schedule.seenAt ?? schedule.updatedAt) > IDLE_AFTER_MS) {
        await ctx.db.patch(schedule._id, { nextAt: now + RESTING_MS });
        continue;
      }
      if (now - schedule.nextAt < STALE_AFTER_MS) {
        await noteNews(ctx, schedule.accountId, "brief", { settleMs: 0 });
        // A new day brings works nearer their end: what changed since is worked ahead on too.
        await noteNews(ctx, schedule.accountId, "prepare");
      }
      // Whole days on; Home sets the exact instant again across daylight saving.
      const days = Math.floor((now - schedule.nextAt) / DAY_MS) + 1;
      await ctx.db.patch(schedule._id, { nextAt: schedule.nextAt + days * DAY_MS });
    }
  },
});

