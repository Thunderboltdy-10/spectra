import { USAGE_DAYS_KEPT } from "./aiUsage";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./orgNodeMutation";
import { isSurvivingPinnedEmbed } from "./artifactEmbedOwnership";
import { releaseSnapshotObject } from "./artifactSnapshots";
import { reconcileDurablePayloadOwners } from "./durablePayloadOwnership";
import { purgeExpiredTrash } from "./orgTree";
import { platformStopped } from "./platformControls";
import { TRASH_KEEP_MS } from "../shared/trash";
import { LIBRARY_REMOVAL_KEEP_MS } from "./libraryIndexShared";
import { settleTaskMoves } from "./taskMoves";
import { sweepSentCopies } from "./sentCopies";
import { sweepMail } from "./mail";
import { sweepCalendar } from "./calendarLayers";
import { sweepLimitOverrides } from "./limitsShared";
import { sweepSchoolSyncRuns } from "./schoolSyncRuns";
import { sweepEndedWorks } from "./workChats";
import { sweepRan } from "./ran";
import { sweepTalks } from "./spectraTalks";

/*
 * One nightly sweeper (docs/workspace/06-data.md, "How long things stay").
 * Each task reads only due rows through an index, removes or compacts them in
 * passes with a budget, and records how many rows each table lost. A task
 * that is still busy after its last pass continues the next night.
 */

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** Runs keep their full trace this long (Trace). */
export const RUN_TRACE_KEEP_MS = 7 * DAY;
/** Trash empties itself after this long (Truth). */
export { TRASH_KEEP_MS };
/** A claim whose lease ran out this long ago was left behind by its client. */
export const CLAIM_LEFT_BEHIND_MS = DAY;
/** The sweeper's own records. */
export const SWEEPER_RECORD_KEEP_MS = 90 * DAY;
/** Model prices and AI usage months (Telemetry daily totals). */
export const AI_USAGE_KEEP_MONTHS = 13;

/**
 * Versions thin in steps: everything for 48 hours, then the last of each hour
 * until 14 days, the last of each day until 3 months, the last of each week
 * after. `thinLevel` says which step last looked at a version.
 */
export const VERSION_STEPS = [
  { level: undefined, after: 48 * HOUR, bucket: HOUR },
  { level: 1, after: 14 * DAY, bucket: DAY },
  { level: 2, after: 91 * DAY, bucket: WEEK },
] as const;

/** Passes one task may take in a night before it continues the next. */
export const MAX_PASSES = 20;
const RUNS_PER_PASS = 20;
const ROWS_PER_PASS = 400;
const SCHOOL_RUNS_PER_PASS = 100;
/**
 * Each version is read with the next one of its artifact and every version sharing its
 * snapshot, inline content included: 120 at a time read past the 16 MB limit on real data,
 * so the step failed every night and nothing thinned.
 */
const VERSIONS_PER_PASS = 16;
const TRASH_ROOTS_PER_PASS = 3;
const SMALL_BATCH = 200;

type Counts = Record<string, number>;
type PassResult = { removed: Counts; compacted: Counts; more: boolean };
type Task = (ctx: MutationCtx, now: number) => Promise<PassResult>;

function add(counts: Counts, table: string, n: number) {
  if (n > 0) counts[table] = (counts[table] ?? 0) + n;
}

const TERMINAL_RUN = new Set<Doc<"spectraAiRuns">["status"]>(["completed", "failed", "cancelled"]);

/**
 * A finished run older than 7 days keeps its final message, its receipts
 * (operations, memory changes, change groups) and its usage totals. Its event
 * log, harness transcript and worker jobs go. A question it stopped at stays,
 * because the thread still shows it.
 */
async function compactRuns(ctx: MutationCtx, now: number): Promise<PassResult> {
  const removed: Counts = {};
  const compacted: Counts = {};
  const runs = await ctx.db
    .query("spectraAiRuns")
    .withIndex("by_compaction", (q) =>
      q.eq("compactedAt", undefined).gt("completedAt", 0).lt("completedAt", now - RUN_TRACE_KEEP_MS),
    )
    .take(RUNS_PER_PASS);
  let budget = ROWS_PER_PASS;
  let more = runs.length === RUNS_PER_PASS;
  for (const run of runs) {
    if (!TERMINAL_RUN.has(run.status)) continue;
    const events = await ctx.db
      .query("spectraRunEvents")
      .withIndex("by_run_sequence", (q) => q.eq("runId", run._id))
      .take(budget + 1);
    const finished = events.length <= budget;
    for (const event of events.slice(0, budget)) await ctx.db.delete(event._id);
    add(removed, "spectraRunEvents", Math.min(events.length, budget));
    budget -= Math.min(events.length, budget);
    if (!finished) {
      more = true;
      break;
    }
    const jobs = await ctx.db
      .query("spectraRunJobs")
      .withIndex("by_run_execution", (q) => q.eq("runId", run._id))
      .take(SMALL_BATCH);
    for (const job of jobs) await ctx.db.delete(job._id);
    add(removed, "spectraRunJobs", jobs.length);
    const checkpoint = await ctx.db
      .query("spectraHarnessCheckpoints")
      .withIndex("by_run", (q) => q.eq("runId", run._id))
      .unique();
    if (checkpoint) {
      await ctx.db.delete(checkpoint._id);
      add(removed, "spectraHarnessCheckpoints", 1);
    }
    const harness = await ctx.db
      .query("spectraHarnessStates")
      .withIndex("by_run", (q) => q.eq("runId", run._id))
      .unique();
    if (harness) {
      const pending = harness.pending as { kind?: unknown } | undefined;
      if (pending?.kind === "question") {
        await ctx.db.patch(harness._id, {
          state: null,
          toolOperations: undefined,
          answer: undefined,
          steers: undefined,
          updatedAt: now,
        });
        add(compacted, "spectraHarnessStates", 1);
      } else {
        await ctx.db.delete(harness._id);
        add(removed, "spectraHarnessStates", 1);
      }
    }
    await ctx.db.patch(run._id, { compactedAt: now });
    add(compacted, "spectraAiRuns", 1);
    budget -= jobs.length + 3;
    if (budget <= 0) {
      more = true;
      break;
    }
  }
  return { removed, compacted, more };
}

/** Why a version stays whatever its age. */
async function versionKept(
  ctx: MutationCtx,
  version: Doc<"spectraArtifactVersions">,
  artifact: Doc<"spectraArtifacts"> | null,
) {
  if (!artifact || artifact.status === "deleted") return true; // its deletion owns it
  if (version.name) return true;
  if (artifact.currentVersionId === version._id) return true;
  // Agent versions are releases, feedback and usage keys.
  if (artifact.blueprintKey === "agent") return true;
  const pins = await ctx.db
    .query("artifactEmbeds")
    .withIndex("by_pinned_version", (q) => q.eq("pinnedVersionId", version._id))
    .take(10);
  if (pins.some(isSurvivingPinnedEmbed)) return true;
  const build = await ctx.db
    .query("spectraRuntimeBuilds")
    .withIndex("by_artifact_version", (q) =>
      q.eq("artifactId", version.artifactId).eq("artifactVersionId", version._id),
    )
    .first();
  if (build) return true;
  // "Undo what Spectra did" reads the change group while its snapshots last.
  const groups = await ctx.db
    .query("changeGroups")
    .withIndex("by_version", (q) => q.eq("versionId", version._id))
    .take(10);
  return groups.some((group) => group.snapshotsTrimmed !== true);
}

async function removeVersion(ctx: MutationCtx, row: Doc<"spectraArtifactVersions">, removed: Counts) {
  // Its parent may have just gone in this pass, which re-pointed this row.
  const version = (await ctx.db.get(row._id)) ?? row;
  const children = await ctx.db
    .query("spectraArtifactVersions")
    .withIndex("by_parent", (q) => q.eq("parentVersionId", version._id))
    .take(SMALL_BATCH);
  for (const child of children) await ctx.db.patch(child._id, { parentVersionId: version.parentVersionId });
  const groups = await ctx.db
    .query("changeGroups")
    .withIndex("by_version", (q) => q.eq("versionId", version._id))
    .take(10);
  for (const group of groups) await ctx.db.patch(group._id, { versionId: undefined });
  await reconcileDurablePayloadOwners(ctx, "spectraArtifactVersions", String(version._id), null);
  await ctx.db.delete(version._id);
  if (version.snapshotRef) await releaseSnapshotObject(ctx, version.schoolId, version.snapshotRef);
  if (version.beforeSnapshotRef) await releaseSnapshotObject(ctx, version.schoolId, version.beforeSnapshotRef);
  add(removed, "spectraArtifactVersions", 1);
}

/**
 * Each step looks at a version once, as it ages past the step: if the next
 * version of the same artifact falls in the same hour (day, week), this one
 * goes; otherwise it is the last of its bucket and stays.
 */
async function thinVersions(ctx: MutationCtx, now: number): Promise<PassResult> {
  const removed: Counts = {};
  const compacted: Counts = {};
  const artifacts = new Map<Id<"spectraArtifacts">, Doc<"spectraArtifacts"> | null>();
  let budget = VERSIONS_PER_PASS;
  let more = false;
  for (const step of VERSION_STEPS) {
    if (budget <= 0) break;
    const due = await ctx.db
      .query("spectraArtifactVersions")
      .withIndex("by_thin_created", (q) => q.eq("thinLevel", step.level).lt("createdAt", now - step.after))
      .take(budget);
    budget -= due.length;
    more ||= budget <= 0;
    const nextLevel = (step.level ?? 0) + 1;
    for (const version of due) {
      if (!artifacts.has(version.artifactId)) artifacts.set(version.artifactId, await ctx.db.get(version.artifactId));
      const artifact = artifacts.get(version.artifactId) ?? null;
      const next = await ctx.db
        .query("spectraArtifactVersions")
        .withIndex("by_artifact_created", (q) => q.eq("artifactId", version.artifactId).gt("createdAt", version.createdAt))
        .first();
      const sameBucket = next !== null && Math.floor(next.createdAt / step.bucket) === Math.floor(version.createdAt / step.bucket);
      if (sameBucket && !(await versionKept(ctx, version, artifact))) await removeVersion(ctx, version, removed);
      else {
        await ctx.db.patch(version._id, { thinLevel: nextLevel });
        add(compacted, "spectraArtifactVersions", 1);
      }
    }
  }
  return { removed, compacted, more };
}

async function emptyTrash(ctx: MutationCtx, now: number): Promise<PassResult> {
  const result = await purgeExpiredTrash(ctx, now - TRASH_KEEP_MS, TRASH_ROOTS_PER_PASS);
  const removed: Counts = {};
  add(removed, "orgNodes", result.nodes);
  return { removed, compacted: {}, more: result.more };
}

/**
 * Claims expire lazily, when someone next works on the same artifact. The ones
 * nobody came back for stay active forever; they are released here with the
 * claims module's own "expired" resolution, and the collaboration sweep
 * removes them with every other released claim.
 */
async function retireClaims(ctx: MutationCtx, now: number): Promise<PassResult> {
  const compacted: Counts = {};
  let more = false;
  for (const status of ["active", "queued", "paused"] as const) {
    const rows = await ctx.db
      .query("regionClaims")
      .withIndex("by_status_expiry", (q) => q.eq("status", status).lt("leaseExpiresAt", now - CLAIM_LEFT_BEHIND_MS))
      .take(SMALL_BATCH);
    for (const row of rows)
      await ctx.db.patch(row._id, {
        status: "released",
        resolution: "expired",
        queuePosition: undefined,
        releasedAt: now,
        updatedAt: now,
      });
    add(compacted, "regionClaims", rows.length);
    more ||= rows.length === SMALL_BATCH;
  }
  return { removed: {}, compacted, more };
}

export function monthsBefore(now: number, months: number) {
  const date = new Date(now);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  return date.toISOString().slice(0, 7);
}

/** Model prices past their 400 days, AI usage months and legacy meter rows past 13 months, the sweeper's own old records, Library removal markers and what Spectra ran by itself past 30 days. */
async function expireRecords(ctx: MutationCtx, now: number): Promise<PassResult> {
  const removed: Counts = {};
  const prices = await ctx.db
    .query("modelPrices")
    .withIndex("by_expires", (q) => q.lt("expiresAt", now))
    .take(SMALL_BATCH);
  for (const row of prices) await ctx.db.delete(row._id);
  add(removed, "modelPrices", prices.length);
  const months = await ctx.db
    .query("aiUsageMonth")
    .withIndex("by_month", (q) => q.lt("month", monthsBefore(now, AI_USAGE_KEEP_MONTHS)))
    .take(SMALL_BATCH);
  for (const row of months) await ctx.db.delete(row._id);
  add(removed, "aiUsageMonth", months.length);
  const days = await ctx.db
    .query("aiUsageDays")
    .withIndex("by_day", (q) => q.lt("day", new Date(now - USAGE_DAYS_KEPT * 24 * 60 * 60_000).toISOString().slice(0, 10)))
    .take(SMALL_BATCH);
  for (const row of days) await ctx.db.delete(row._id);
  add(removed, "aiUsageDays", days.length);
  // Meters are log lines now (06); the old rows age out like the months.
  const meters = await ctx.db
    .query("usageMeters")
    .withIndex("by_day", (q) => q.lt("day", `${monthsBefore(now, AI_USAGE_KEEP_MONTHS)}-01`))
    .take(SMALL_BATCH);
  for (const row of meters) await ctx.db.delete(row._id);
  add(removed, "usageMeters", meters.length);
  const nights = await ctx.db
    .query("sweeperNights")
    .withIndex("by_started", (q) => q.lt("startedAt", now - SWEEPER_RECORD_KEEP_MS))
    .take(SMALL_BATCH);
  for (const row of nights) await ctx.db.delete(row._id);
  add(removed, "sweeperNights", nights.length);
  const letters = await ctx.db
    .query("landingInvites")
    .withIndex("by_sent", (q) => q.lt("sentAt", now - SWEEPER_RECORD_KEEP_MS))
    .take(SMALL_BATCH);
  for (const row of letters) await ctx.db.delete(row._id);
  add(removed, "landingInvites", letters.length);
  const markers = await ctx.db
    .query("libraryRemovals")
    .withIndex("by_removed", (q) => q.lt("removedAt", now - LIBRARY_REMOVAL_KEEP_MS))
    .take(SMALL_BATCH);
  for (const row of markers) await ctx.db.delete(row._id);
  add(removed, "libraryRemovals", markers.length);
  // Notices of source deletes outlive the Trash entry they point at by nothing; held ones never expire.
  const notices = [];
  for (const state of ["trashed", "kept", "restored"] as const)
    notices.push(...(await ctx.db
      .query("sourceDeletes")
      .withIndex("by_state_updated", (q) => q.eq("state", state).lt("updatedAt", now - TRASH_KEEP_MS))
      .take(SMALL_BATCH)));
  for (const row of notices) await ctx.db.delete(row._id);
  add(removed, "sourceDeletes", notices.length);
  // Folder changes a computer settled, or the person let go of.
  const folderOps = [];
  for (const state of ["done", "dropped", "failed"] as const)
    folderOps.push(...(await ctx.db
      .query("bridgeFolderOps")
      .withIndex("by_state_updated", (q) => q.eq("state", state).lt("updatedAt", now - TRASH_KEEP_MS))
      .take(SMALL_BATCH)));
  for (const row of folderOps) await ctx.db.delete(row._id);
  add(removed, "bridgeFolderOps", folderOps.length);
  const ran = await sweepRan(ctx, now);
  add(removed, "ran", ran.removed);
  const talks = await sweepTalks(ctx, now);
  add(removed, "spectraTalks", talks.removed);
  return {
    removed,
    compacted: {},
    more: [prices, months, days, meters, nights, markers].some((rows) => rows.length === SMALL_BATCH) || ran.more || talks.more || notices.length >= SMALL_BATCH || folderOps.length >= SMALL_BATCH,
  };
}

/** Work that had its own cron: each returns at once when it has nothing to do. */
async function kickMaintenance(ctx: MutationCtx): Promise<PassResult> {
  await ctx.scheduler.runAfter(0, internal.memory.maintain, {});
  await ctx.scheduler.runAfter(0, internal.spectraArtifacts.continueSummaryBackfill, {});
  await ctx.scheduler.runAfter(0, internal.orgNodeTallies.continueCountRebuild, {});
  await ctx.scheduler.runAfter(0, internal.schoolRecordSummaries.continueBackfill, {});
  await ctx.scheduler.runAfter(0, internal.analytics.advanceReadModels, {});
  return { removed: {}, compacted: {}, more: false };
}

export const SWEEPER_TASKS = {
  runs: compactRuns,
  versions: thinVersions,
  trash: emptyTrash,
  claims: retireClaims,
  records: expireRecords,
  maintenance: kickMaintenance,
  taskMoves: settleTaskMoves,
  calendar: async (ctx, now) => {
    const { removed, more } = await sweepCalendar(ctx, now, ROWS_PER_PASS);
    return { removed, compacted: {}, more };
  },
  works: async (ctx, now) => {
    const { removed, more } = await sweepEndedWorks(ctx, now, ROWS_PER_PASS);
    return { removed, compacted: {}, more };
  },
  mail: async (ctx, now) => {
    const { removed, more } = await sweepMail(ctx, now, ROWS_PER_PASS);
    return { removed, compacted: {}, more };
  },
  sharing: async (ctx, now) => {
    const { removed, more } = await sweepSentCopies(ctx, now, ROWS_PER_PASS);
    return { removed, compacted: {}, more };
  },
  schoolRuns: async (ctx, now) => {
    const { removed, more } = await sweepSchoolSyncRuns(ctx, now, SCHOOL_RUNS_PER_PASS);
    return { removed, compacted: {}, more };
  },
  limits: async (ctx, now) => {
    const { removed, more } = await sweepLimitOverrides(ctx, now, ROWS_PER_PASS);
    return { removed, compacted: {}, more };
  },
} satisfies Record<string, Task>;

export type SweeperTask = keyof typeof SWEEPER_TASKS;
const vTask = v.union(...(Object.keys(SWEEPER_TASKS) as SweeperTask[]).map((task) => v.literal(task)));

export function nightKey(at: number) {
  return new Date(at).toISOString().slice(0, 10);
}

function merge(into: Counts, from: Counts) {
  const out = { ...into };
  for (const [table, n] of Object.entries(from)) add(out, table, n);
  return out;
}

/** The nightly cron: one chain of passes per task. */
export const night = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    if (await platformStopped(ctx, "background")) return null;
    const night = nightKey(Date.now());
    for (const task of Object.keys(SWEEPER_TASKS) as SweeperTask[])
      await ctx.scheduler.runAfter(0, internal.sweeper.pass, { task, night, pass: 1 });
    return null;
  },
});

export const pass = internalMutation({
  args: { task: vTask, night: v.string(), pass: v.number() },
  handler: async (ctx, args): Promise<PassResult | null> => {
    if (await platformStopped(ctx, "background")) return null;
    const now = Date.now();
    const result = await SWEEPER_TASKS[args.task](ctx, now);
    const record = await ctx.db
      .query("sweeperNights")
      .withIndex("by_night_task", (q) => q.eq("night", args.night).eq("task", args.task))
      .unique();
    const continues = result.more && args.pass < MAX_PASSES;
    const fields = {
      passes: args.pass,
      removed: merge(record?.removed ?? {}, result.removed),
      compacted: merge(record?.compacted ?? {}, result.compacted),
      more: result.more,
      finishedAt: continues ? undefined : now,
    };
    if (record) await ctx.db.patch(record._id, fields);
    else await ctx.db.insert("sweeperNights", { night: args.night, task: args.task, startedAt: now, ...fields });
    if (continues) await ctx.scheduler.runAfter(0, internal.sweeper.pass, { ...args, pass: args.pass + 1 });
    return { removed: result.removed, compacted: result.compacted, more: result.more };
  },
});
