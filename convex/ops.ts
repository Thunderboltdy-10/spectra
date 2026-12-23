import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalAction, internalQuery } from "./functions";
import { BLOB_MAX_BYTES } from "../shared/blob-signing";

const DAY_MS = 24 * 60 * 60_000;
/** Scheduled runs one query reads. Convex allows a query about 4,000 reads, and a day passed 3,400 in December 2026. */
const JOBS_PAGE = 1_000;
/** Pages of them read for one look back: 40,000 runs, far past the busiest day. */
const JOBS_PAGES = 40;
/** A background job that runs more than this in a day is a loop until shown otherwise. */
export const JOB_RUNS_PER_DAY = 3_000;
/** A background job that fails this often in a day is retrying something that won't work. */
export const JOB_FAILURES_PER_DAY = 25;

type ScheduledRun = { name: string; state: { kind: string; error?: string } };
export type JobTally = { name: string; runs: number; failures: number; lastError?: string };

/** Runs and failures per background job, busiest first. */
export function tallyJobs(rows: ScheduledRun[]): JobTally[] {
  const byName = new Map<string, JobTally>();
  for (const row of rows) {
    const name = row.name.replace(/\.js:/, ":");
    const tally = byName.get(name) ?? { name, runs: 0, failures: 0 };
    tally.runs += 1;
    if (row.state.kind === "failed") {
      tally.failures += 1;
      if (row.state.error) tally.lastError = row.state.error.slice(0, 160);
    }
    byName.set(name, tally);
  }
  return [...byName.values()].sort((left, right) => right.runs - left.runs);
}

/** The jobs whose day looks like a loop: too many runs, or the same failure again and again. */
export function loopingJobs(tallies: JobTally[]) {
  return tallies
    .filter((tally) => tally.runs > JOB_RUNS_PER_DAY || tally.failures >= JOB_FAILURES_PER_DAY)
    .sort((left, right) => right.failures - left.failures || right.runs - left.runs);
}

/** Two pages' counts as one, busiest first. */
export function mergeTallies(pages: JobTally[][]): JobTally[] {
  const byName = new Map<string, JobTally>();
  for (const tally of pages.flat()) {
    const known = byName.get(tally.name);
    byName.set(tally.name, known
      ? { ...known, runs: known.runs + tally.runs, failures: known.failures + tally.failures, ...(tally.lastError ? { lastError: tally.lastError } : {}) }
      : tally);
  }
  return [...byName.values()].sort((left, right) => right.runs - left.runs);
}

/** One page of the background jobs scheduled after a time, counted; `next` is where the following page starts. */
export const jobsPage = internalQuery({
  args: { after: v.number() },
  handler: async (ctx, { after }): Promise<{ tallies: JobTally[]; next: number | null }> => {
    const rows = await ctx.db.system
      .query("_scheduled_functions")
      .withIndex("by_creation_time", (q) => q.gt("_creationTime", after))
      .take(JOBS_PAGE);
    return { tallies: tallyJobs(rows), next: rows.length === JOBS_PAGE ? rows.at(-1)!._creationTime : null };
  },
});

/** Background jobs scheduled since a time (Convex keeps them for a week), a page at a time. */
export async function jobsSince(ctx: Pick<ActionCtx, "runQuery">, since: number): Promise<{ tallies: JobTally[]; truncated: boolean }> {
  const pages: JobTally[][] = [];
  let after: number | null = since;
  while (after !== null && pages.length < JOBS_PAGES) {
    const page: { tallies: JobTally[]; next: number | null } = await ctx.runQuery(internal.ops.jobsPage, { after });
    pages.push(page.tallies);
    after = page.next;
  }
  return { tallies: mergeTallies(pages), truncated: after !== null };
}

async function count(query: { take: (n: number) => Promise<unknown[]> }, cap = 500) {
  const rows = await query.take(cap);
  return rows.length === cap ? `${cap}+` : rows.length;
}

type Count = number | string;
type Health = {
  jobs: { lookingLikeLoops: JobTally[]; busiest: JobTally[]; truncated: boolean };
  bridgeCallers: Record<"today" | "yesterday", Array<{ device: string; calls: number; work?: number; top?: Array<{ path: string; calls: number }> }>>;
  failingSchoolSyncs: Array<{ integration: string; kind: string; streak?: number; dueAt?: number }>;
  queues: Record<string, Count>;
  moverLeft: Count;
};

/**
 * One look at production's background health, for the person running it:
 * `npx convex run ops:health --prod` (or scripts/ops/with-prod.sh). Reads a
 * day of scheduled jobs and a few capped counts, nothing per person. Each part
 * is a query of its own, so a busy day can't outgrow what one query may read.
 */
export const health = internalAction({
  args: {},
  handler: async (ctx): Promise<Health> => {
    const now = Date.now();
    const { tallies, truncated } = await jobsSince(ctx, now - DAY_MS);
    const [people, queues] = await Promise.all([ctx.runQuery(internal.ops.callersAndSyncs, { now }), ctx.runQuery(internal.ops.queues, {})]);
    return {
      jobs: {
        lookingLikeLoops: loopingJobs(tallies),
        busiest: tallies.slice(0, 12),
        truncated,
      },
      ...people,
      ...queues,
    };
  },
});

export const callersAndSyncs = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, { now }) => {
    const today = new Date(now).toISOString().slice(0, 10);
    const yesterday = new Date(now - DAY_MS).toISOString().slice(0, 10);
    const callers = async (day: string) =>
      (await ctx.db.query("bridgeDailyCalls").withIndex("by_day", (q) => q.eq("day", day)).take(1_000))
        .sort((left, right) => right.calls - left.calls)
        .slice(0, 5)
        .map((row) => ({ device: row.deviceId, calls: row.calls, work: row.work, top: row.callsByPath?.slice(0, 3) }));
    // From 0: a kind with nothing due has no time, and those are most rows.
    const failingSyncs = (await ctx.db.query("schoolSyncStates").withIndex("by_due", (q) => q.gte("dueAt", 0)).take(1_000))
      .filter((row) => (row.failureStreak ?? 0) > 0)
      .map((row) => ({ integration: row.integrationId, kind: row.kind, streak: row.failureStreak, dueAt: row.dueAt }));
    return {
      bridgeCallers: { today: await callers(today), yesterday: await callers(yesterday) },
      failingSchoolSyncs: failingSyncs.slice(0, 20),
    };
  },
});

export const queues = internalQuery({
  args: {},
  handler: async (ctx) => {
    return {
      queues: {
        nativeOutboxWaiting: await count(ctx.db.query("nativeOutbox").withIndex("by_state_due", (q) => q.eq("state", "waiting"))),
        nativeOutboxParked: await count(ctx.db.query("nativeOutbox").withIndex("by_state_due", (q) => q.eq("state", "parked"))),
        cloudSyncWaiting: await count(ctx.db.query("cloudBindings").withIndex("by_state_due", (q) => q.eq("state", "waiting"))),
        cloudSyncParked: await count(ctx.db.query("cloudBindings").withIndex("by_state_due", (q) => q.eq("state", "parked"))),
        searchIndexWaiting: await count(ctx.db.query("semanticIndexQueue").withIndex("by_status_due", (q) => q.eq("status", "waiting"))),
        bridgeWritesPending: await count(ctx.db.query("bridgeWriteRequests").withIndex("by_state_updated", (q) => q.eq("state", "pending"))),
      },
      moverLeft: await count(
        ctx.db.query("payloadObjects").withIndex("by_state_blob_bytes", (q) => q.eq("state", "active").eq("blobKey", undefined).lte("bytes", BLOB_MAX_BYTES)),
      ),
    };
  },
});
