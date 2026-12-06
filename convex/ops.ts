import type { QueryCtx } from "./_generated/server";
import { internalQuery } from "./functions";
import { BLOB_MAX_BYTES } from "../shared/blob-signing";

const DAY_MS = 24 * 60 * 60_000;
/** Scheduled runs read for one look back; enough for a day at today's size. */
const JOBS_READ = 20_000;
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

/** Background jobs scheduled since a time (Convex keeps them for a week). */
export async function jobsSince(ctx: Pick<QueryCtx, "db">, since: number) {
  const rows = await ctx.db.system
    .query("_scheduled_functions")
    .withIndex("by_creation_time", (q) => q.gt("_creationTime", since))
    .take(JOBS_READ);
  return { tallies: tallyJobs(rows), truncated: rows.length === JOBS_READ };
}

async function count(query: { take: (n: number) => Promise<unknown[]> }, cap = 1_000) {
  const rows = await query.take(cap);
  return rows.length === cap ? `${cap}+` : rows.length;
}

/**
 * One look at production's background health, for the person running it:
 * `npx convex run ops:health --prod` (or scripts/ops/with-prod.sh). Reads a
 * day of scheduled jobs and a few capped counts, nothing per person.
 */
export const health = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const { tallies, truncated } = await jobsSince(ctx, now - DAY_MS);
    const today = new Date(now).toISOString().slice(0, 10);
    const yesterday = new Date(now - DAY_MS).toISOString().slice(0, 10);
    const callers = async (day: string) =>
      (await ctx.db.query("bridgeDailyCalls").withIndex("by_day", (q) => q.eq("day", day)).take(5_000))
        .sort((left, right) => right.calls - left.calls)
        .slice(0, 5)
        .map((row) => ({ device: row.deviceId, calls: row.calls, work: row.work, top: row.callsByPath?.slice(0, 3) }));
    const failingSyncs = (await ctx.db.query("schoolSyncStates").withIndex("by_due").take(2_000))
      .filter((row) => (row.failureStreak ?? 0) > 0)
      .map((row) => ({ integration: row.integrationId, kind: row.kind, streak: row.failureStreak, dueAt: row.dueAt }));
    return {
      jobs: {
        lookingLikeLoops: loopingJobs(tallies),
        busiest: tallies.slice(0, 12),
        truncated,
      },
      bridgeCallers: { today: await callers(today), yesterday: await callers(yesterday) },
      failingSchoolSyncs: failingSyncs.slice(0, 20),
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
