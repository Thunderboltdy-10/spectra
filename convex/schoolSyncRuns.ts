import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { syncStateFor } from "./schoolSyncShared";

/*
 * How long school sync runs stay (docs/workspace/06-data.md, "How long things
 * stay"). Every scheduled pass leaves a run, most of them passes that found
 * nothing new, and with seven indexes each run costs about ten times its own
 * size. A finished run goes after two weeks with its steps, seen keys and
 * quarantined records. Two kinds stay: the latest run of a student's kind (the
 * sync state points at it, and the connection card dates the last sync from
 * it) and a run an open conflict still resolves through.
 */

const DAY = 24 * 60 * 60_000;
export const SYNC_RUN_KEEP_MS = 14 * DAY;
const FINISHED = ["completed", "partial", "failed", "cancelled", "awaiting_review"] as const;
/** Children read per run; a run with more keeps them for the next pass. */
const CHILDREN_PER_RUN = 500;

async function stillNeeded(ctx: MutationCtx, run: Doc<"externalSyncRuns">) {
  if (run.accountId && run.syncKind) {
    const state = await syncStateFor(ctx, run.accountId, run.integrationId, run.syncKind);
    if (state?.lastSyncRunId === run._id) return true;
  }
  const conflict = await ctx.db
    .query("externalSyncConflicts")
    .withIndex("by_run_status", (q) => q.eq("syncRunId", run._id).eq("status", "open"))
    .first();
  return conflict !== null;
}

/** Deletes up to `batch` runs past their two weeks; `more` when the night should go on. */
export async function sweepSchoolSyncRuns(ctx: MutationCtx, now: number, batch: number) {
  const removed: Record<string, number> = {};
  const count = (table: string, n: number) => {
    if (n) removed[table] = (removed[table] ?? 0) + n;
  };
  let budget = batch;
  let more = false;
  for (const status of FINISHED) {
    if (budget <= 0) break;
    const runs = await ctx.db
      .query("externalSyncRuns")
      .withIndex("by_status_updated", (q) => q.eq("status", status).lt("updatedAt", now - SYNC_RUN_KEEP_MS))
      .take(budget);
    budget -= runs.length;
    more ||= budget <= 0;
    for (const run of runs) {
      // Kept ones wait another two weeks rather than stand at the head of the range every night.
      if (await stillNeeded(ctx, run)) {
        await ctx.db.patch(run._id, { updatedAt: now });
        continue;
      }
      const [steps, seen, quarantined] = await Promise.all([
        ctx.db.query("externalSyncCapabilityRuns").withIndex("by_sync_run", (q) => q.eq("syncRunId", run._id)).take(CHILDREN_PER_RUN),
        ctx.db.query("externalSyncSeenKeys").withIndex("by_run_identity", (q) => q.eq("syncRunId", run._id)).take(CHILDREN_PER_RUN),
        ctx.db.query("externalQuarantineRecords").withIndex("by_sync_run", (q) => q.eq("syncRunId", run._id)).take(CHILDREN_PER_RUN),
      ]);
      for (const row of [...steps, ...seen, ...quarantined]) await ctx.db.delete(row._id);
      count("externalSyncCapabilityRuns", steps.length);
      count("externalSyncSeenKeys", seen.length);
      count("externalQuarantineRecords", quarantined.length);
      if ([steps, seen, quarantined].some((rows) => rows.length === CHILDREN_PER_RUN)) {
        more = true;
        continue;
      }
      await ctx.db.delete(run._id);
      count("externalSyncRuns", 1);
    }
  }
  return { removed, more };
}
