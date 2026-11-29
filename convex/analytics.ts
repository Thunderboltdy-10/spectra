import { internalMutation, query } from "./functions";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { getAuthenticatedActor } from "./identityShared";
import { ANALYTICS_MIGRATIONS, analyticsMigration, upsertAnalyticsRun } from "./analyticsReadModels";
import { upsertArtifactSummary } from "./orgTreeShared";

const DAY = 24 * 60 * 60_000;
const ROW_LIMIT = 2_000;
const preparingState = {
  kind: "partial" as const,
  details: "Historical analytics are still being prepared. Counts will be available when preparation finishes.",
};

function day(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function metricState(
  truncated: boolean,
  computedAt: number,
  detail = "The selected indexed records were aggregated successfully.",
) {
  return truncated
    ? ({
        kind: "partial" as const,
        details: `The range exceeded the ${ROW_LIMIT.toLocaleString()}-record aggregation bound. Narrow the date filter for an exact result.`,
      })
    : ({ kind: "available" as const, updatedAt: computedAt, detail });
}

/** Each day something happened, from the rows the overview has already read. */
function daySeries(
  work: ReadonlyArray<{ createdAt?: number }>,
  runs: ReadonlyArray<{ createdAt: number }>,
) {
  const days = new Map<string, { day: string; work: number; runs: number }>();
  const at = (timestamp: number) => {
    const key = day(timestamp);
    const row = days.get(key) ?? { day: key, work: 0, runs: 0 };
    days.set(key, row);
    return row;
  };
  for (const item of work) if (item.createdAt) at(item.createdAt).work += 1;
  for (const item of runs) at(item.createdAt).runs += 1;
  return [...days.values()].sort((left, right) => left.day.localeCompare(right.day));
}

/** "2026-10-30".."2026-12-02" → ["2026-10", "2026-11", "2026-12"]. */
function monthsBetween(fromDay: string, toDay: string) {
  const months: string[] = [];
  let [year, month] = fromDay.slice(0, 7).split("-").map(Number) as [number, number];
  for (let guard = 0; guard < 24; guard++) {
    const key = `${year}-${String(month).padStart(2, "0")}`;
    months.push(key);
    if (key >= toDay.slice(0, 7)) break;
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

export const personalOverview = query({
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_REQUIRED: Sign in to view analytics.");
    if (
      !Number.isFinite(args.from) ||
      !Number.isFinite(args.to) ||
      args.to <= args.from ||
      args.to - args.from > 367 * DAY
    )
      throw new Error("ANALYTICS_RANGE_INVALID");

    const fromDay = day(args.from);
    const toDay = day(args.to);
    const [artifactMigration, runMigration] = await Promise.all([
      analyticsMigration(ctx, "artifacts"), analyticsMigration(ctx, "runs"),
    ]);
    const workReady = artifactMigration?.state === "complete" && artifactMigration.version === ANALYTICS_MIGRATIONS.artifacts.version;
    const runsReady = runMigration?.state === "complete" && runMigration.version === ANALYTICS_MIGRATIONS.runs.version;
    // AI is counted by month (aiUsageMonth, 06): the months the range touches.
    const months = monthsBetween(fromDay, toDay);
    const [workRows, workspaceRows, runRows, aiMonths] = await Promise.all([
      workReady ? ctx.db
        .query("spectraArtifactSummaries")
        .withIndex("by_account_created", (q) =>
          q
            .eq("ownerAccountId", actor.accountId)
            .gte("createdAt", args.from)
            .lte("createdAt", args.to),
        )
        .order("desc")
        .take(ROW_LIMIT + 1) : [],
      ctx.db
        .query("spectraWorkspaces")
        .withIndex("by_account_status_activity", (q) =>
          q
            .eq("ownerAccountId", actor.accountId)
            .eq("status", "active")
            .gte("lastActivityAt", args.from)
            .lte("lastActivityAt", args.to),
        )
        .take(ROW_LIMIT + 1),
      runsReady ? ctx.db
        .query("spectraAnalyticsRunSummaries")
        .withIndex("by_account_created", (q) =>
          q
            .eq("ownerAccountId", actor.accountId)
            .gte("createdAt", args.from)
            .lte("createdAt", args.to),
        )
        .order("desc")
        .take(ROW_LIMIT + 1) : [],
      ctx.db
        .query("aiUsageMonth")
        .withIndex("by_account_month", (q) =>
          q.eq("accountId", actor.accountId).gte("month", months[0]!).lte("month", months[months.length - 1]!),
        )
        .take(months.length),
    ]);
    const computedAt = Date.now();
    const workTruncated = workRows.length > ROW_LIMIT;
    const workspaceTruncated = workspaceRows.length > ROW_LIMIT;
    const runTruncated = runRows.length > ROW_LIMIT;
    const work = workRows.slice(0, ROW_LIMIT).filter(
      (item) => item.status !== "deleted" && item.blueprintKey !== "timetable",
    );
    // Archived history must not consume the active-workspace aggregation bound.
    const workspaces = workspaceRows.slice(0, ROW_LIMIT);
    const runs = runRows.slice(0, ROW_LIMIT);
    const byType = [...work.reduce((result, item) => {
      if (item.blueprintKey === "timetable") return result;
      result.set(item.blueprintKey, (result.get(item.blueprintKey) ?? 0) + 1);
      return result;
    }, new Map<string, number>())].map(([key, value]) => ({ key, value }));
    const runOutcomes = {
      completed: runs.filter((item) => item.status === "completed").length,
      active: runs.filter((item) =>
        ["queued", "running", "awaiting_confirmation", "awaiting_resolution"].includes(
          item.status,
        ),
      ).length,
      failed: runs.filter((item) => item.status === "failed").length,
      cancelled: runs.filter((item) => item.status === "cancelled").length,
    };
    const settledRuns = runOutcomes.completed + runOutcomes.failed + runOutcomes.cancelled;
    const aiTokens = aiMonths.reduce(
      (sum, row) => sum + row.tokens.input + row.tokens.cachedInput + row.tokens.output + row.tokens.reasoning,
      0,
    );
    const notMeasured = (details: string) => ({ kind: "partial" as const, details });

    return {
      range: { from: args.from, to: args.to, fromDay, toDay },
      computedAt,
      privacy:
        "This response contains only the signed-in account's metadata and aggregate usage meters. Prompt text, thread transcripts, memory claims, and artifact content are excluded from the response.",
      metrics: {
        workCreated: {
          value: workReady ? work.length : null,
          state: workReady ? metricState(workTruncated, computedAt) : preparingState,
        },
        activeWorkspaces: {
          value: workspaces.length,
          state: metricState(workspaceTruncated, computedAt),
        },
        aiRuns: {
          value: runsReady ? runs.length : null,
          state: runsReady ? metricState(runTruncated, computedAt) : preparingState,
        },
        completionRate: {
          value: runsReady ? (settledRuns ? Math.round((runOutcomes.completed / settledRuns) * 100) : 0) : null,
          state: runsReady ? metricState(
            runTruncated,
            computedAt,
            settledRuns
              ? "Completed runs divided by all settled runs in the selected range."
              : "Zero means no settled AI runs exist in the selected range.",
          ) : preparingState,
        },
        modelTokens: {
          value: aiMonths.length ? aiTokens : null,
          state: aiMonths.length
            ? metricState(false, computedAt, "Counted by calendar month: the months this range touches.")
            : notMeasured("No AI use was counted in the months this range touches, so none is shown as zero."),
        },
        // Live editing is measured by the collaboration service, not by Convex (06).
        collaborationBytes: {
          value: null,
          state: notMeasured("Live editing is measured by the collaboration service and is not shown here yet."),
        },
      },
      byType: byType.sort((left, right) => right.value - left.value),
      series: daySeries(work, runs),
      runOutcomes,
      recentWork: work
        .slice()
        .sort((left, right) => (right.createdAt ?? 0) - (left.createdAt ?? 0))
        .slice(0, 8)
        .map((item) => ({
          id: item.artifactId,
          title: typeof item.projection?.title === "string" ? item.projection.title.slice(0, 240) : "Untitled artifact",
          blueprintKey: item.blueprintKey,
          status: item.status,
          createdAt: item.createdAt!,
        })),
      recentRuns: runs
        .slice()
        .sort((left, right) => right.createdAt - left.createdAt)
        .slice(0, 8)
        .map((item) => ({
          id: item.runId,
          title: item.title,
          status: item.status,
          createdAt: item.createdAt,
        })),
    };
  },
});

/** Explicit, resumable rollout. Readers never scan canonical bodies or infer
 * that missing summaries mean a genuinely empty account. */
export const backfillReadModels = internalMutation({
  args: {
    source: v.union(v.literal("artifacts"), v.literal("runs")),
    cursor: v.optional(v.union(v.string(), v.null())),
    limit: v.optional(v.number()),
  },
  handler: (ctx, args) => backfillPage(ctx, args),
});

/**
 * The rollout finishes itself, so no deployment can leave Analytics saying its
 * history is being prepared for ever. Convex allows one paginated query in a
 * function, so each call takes one page of the first unfinished source and
 * books the next. Once both are done the daily check reads two rows and stops.
 */
export const advanceReadModels = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const source of ["artifacts", "runs"] as const) {
      const definition = ANALYTICS_MIGRATIONS[source];
      const migration = await analyticsMigration(ctx, source);
      if (migration?.version === definition.version && migration.state === "complete") continue;
      await backfillPage(ctx, { source });
      await ctx.scheduler.runAfter(250, internal.analytics.advanceReadModels, {});
      return;
    }
  },
});

async function backfillPage(
  ctx: MutationCtx,
  args: { source: "artifacts" | "runs"; cursor?: string | null; limit?: number },
) {
  const definition = ANALYTICS_MIGRATIONS[args.source];
  const migration = await analyticsMigration(ctx, args.source);
  const currentVersion = migration?.version === definition.version;
  if (args.cursor === undefined && currentVersion && migration.state === "complete")
    return { processed: 0, cursor: null, done: true };
  // A supplied continuation must follow the stored progress. An arbitrary
  // tail cursor cannot establish completion without visiting earlier rows.
  if (args.cursor && (!currentVersion || migration.state !== "running" || migration.cursor !== args.cursor))
    throw new Error("ANALYTICS_BACKFILL_CURSOR_STALE: Resume without a cursor to use current progress.");
  const cursor = args.cursor === undefined
    ? (currentVersion ? migration.cursor ?? null : null)
    : args.cursor;
  const options = {
    cursor,
    numItems: Math.min(25, Math.max(1, Math.floor(args.limit ?? 25))),
    maximumBytesRead: 2_000_000,
  };
  const page = args.source === "artifacts"
    ? await ctx.db.query("spectraArtifacts").paginate(options)
    : await ctx.db.query("spectraAiRuns").paginate(options);
  for (const row of page.page) {
    if ("blueprintKey" in row) await upsertArtifactSummary(ctx, row);
    else await upsertAnalyticsRun(ctx, row);
  }
  const now = Date.now();
  const scanned = (cursor === null ? 0 : migration?.scanned ?? 0) + page.page.length;
  const value = {
    key: definition.key, version: definition.version,
    state: page.isDone ? "complete" as const : "running" as const,
    cursor: page.isDone ? undefined : page.continueCursor,
    scanned, repaired: scanned,
    createdAt: migration?.createdAt ?? now, updatedAt: now,
  };
  if (migration) await ctx.db.patch(migration._id, value);
  else await ctx.db.insert("spectraReadModelMigrations", value);
  return { processed: page.page.length, cursor: page.isDone ? null : page.continueCursor, done: page.isDone };
}
