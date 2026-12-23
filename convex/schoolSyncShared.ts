/**
 * Per-student School sync: preferences, job state and what a job may reach. Plain helpers (no
 * registered functions) shared by the sync machinery (./managebac.ts), the visibility check
 * (./managebacVisibility.ts) and the School API (./school.ts).
 */
import type { Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  OLD_TASK_RESTORE_LIMIT,
  OLD_TASK_RESTORE_MAX_RANGE_MS,
  SCHOOL_SYNC_KIND_INFO,
  effectiveSchoolSyncMode,
  shapeAutoRunAt,
  modeAdmitsTrigger,
  recordSyncKind,
  type SchoolSyncKind,
  type SchoolSyncMode,
} from "../shared/school-sync";
import type { vSchoolSyncKind, vSchoolSyncTrigger } from "./schoolSyncSchema";
import { getActorForAccountId } from "./identityShared";
import { createSchoolRecordListReader } from "./schoolRecordSummaries";

type Ctx = QueryCtx | MutationCtx;
export const LOGIN_SYNC_SETUP_VERSION = 3;
/** Long enough that a brief can't land in the middle of someone's first setup. */
const ESTABLISHED_AFTER_MS = 48 * 60 * 60 * 1_000;

/**
 * The same durable gate drives onboarding and the first morning brief. It
 * never reads the clock: a query that does is not served from cache. Callers
 * compare `establishedAt` with their own time (a query with the day it is
 * given, a mutation with now, the browser with its clock).
 */
export async function schoolSetupForAccount(ctx: Ctx, accountId: Id<"accounts">) {
  const actor = await getActorForAccountId(ctx, accountId);
  const preferences = await ctx.db.query("accountPreferences").withIndex("by_account_scope_key", (q) => q.eq("accountId", accountId).eq("scope", "account").eq("scopeKey", "account")).unique();
  // Setup finished (or put off with Finish later) stands where the retired tour did.
  const setupComplete = preferences?.values?.integrations?.setupStatus === "done";
  const account = await ctx.db.get(accountId);
  const establishedAt = account ? account._creationTime + ESTABLISHED_AFTER_MS : null;
  const base = { accountId, setupComplete, establishedAt, schoolAdmin: actor?.schoolRole === "school_admin", completedAt: null as number | null, integrationId: null as Id<"schoolIntegrations"> | null };
  if (!actor) return { ...base, phase: "no_school" as const };
  const integration = await ctx.db.query("schoolIntegrations").withIndex("by_school_provider", (q) => q.eq("schoolId", actor.schoolId).eq("provider", "managebac")).unique();
  if (!integration || !["connected", "degraded"].includes(integration.status)) return { ...base, phase: "awaiting_connection" as const };
  const attempt = await ctx.db.query("schoolSyncBootstraps").withIndex("by_account_integration", (q) => q.eq("accountId", accountId).eq("integrationId", integration._id)).unique();
  const current = attempt?.setupVersion === LOGIN_SYNC_SETUP_VERSION;
  const connected = { ...base, integrationId: integration._id };
  if (current && attempt.classSelectionConfirmedAt !== undefined && attempt.completedAt !== undefined)
    return { ...connected, phase: "ready" as const, completedAt: attempt.completedAt };
  if (current && attempt.classSelectionConfirmedAt !== undefined) return { ...connected, phase: "syncing" as const };
  if (current && attempt.classesListedAt !== undefined) return { ...connected, phase: "choose_classes" as const };
  return { ...connected, phase: "loading_classes" as const };
}
export type SyncTrigger = Infer<typeof vSchoolSyncTrigger>;

// The validator and the shared list name the same kinds.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const kindsMatch: Same<Infer<typeof vSchoolSyncKind>, SchoolSyncKind> = true;
void kindsMatch;

/** Class identity rows are how a student chooses classes at all; no mode hides or purges them. */
export const CLASS_IDENTITY_TYPES = new Set(["class", "course", "membership"]);

/** Most stored tasks one grades or dropbox job reads per pass. */
export const MAX_TASK_TARGETS = 1_500;

export type SyncPreferences = Awaited<ReturnType<typeof loadSyncPreferences>>;

/** One student's modes for one connection. Read once per transaction and reuse. */
export async function loadSyncPreferences(
  ctx: Ctx,
  accountId: Id<"accounts">,
  integrationId: Id<"schoolIntegrations">,
) {
  const [preferences, overrides] = await Promise.all([
    ctx.db.query("schoolSyncPreferences")
      .withIndex("by_account_integration_kind", (q) => q.eq("accountId", accountId).eq("integrationId", integrationId))
      .take(50),
    ctx.db.query("schoolSyncClassOverrides")
      .withIndex("by_account_integration_kind_class", (q) => q.eq("accountId", accountId).eq("integrationId", integrationId))
      .take(2_000),
  ]);
  const chosen = new Map(preferences.map((row) => [row.kind, row.mode] as const));
  const byClass = new Map(overrides.map((row) => [`${row.kind}|${row.providerClassId}`, row.mode] as const));
  const modeFor = (kind: SchoolSyncKind, providerClassId?: string): SchoolSyncMode =>
    effectiveSchoolSyncMode(kind, chosen.get(kind), providerClassId ? byClass.get(`${kind}|${providerClassId}`) : undefined);
  return {
    chosen: (kind: SchoolSyncKind) => chosen.get(kind),
    overrides,
    modeFor,
    /** Whether a run with this trigger may sync this kind for this class (or the kind as a whole). */
    admits: (kind: SchoolSyncKind, trigger: SyncTrigger, providerClassId?: string) =>
      modeAdmitsTrigger(modeFor(kind, providerClassId), trigger),
    /** Whether the kind runs in the background for the kind itself or any overridden class. */
    hasAuto: (kind: SchoolSyncKind) =>
      modeFor(kind) === "auto" ||
      (SCHOOL_SYNC_KIND_INFO[kind].classScoped && overrides.some((row) => row.kind === kind && modeFor(kind, row.providerClassId) === "auto")),
    /** Whether anything of the kind may sync at all. */
    hasAny: (kind: SchoolSyncKind) =>
      modeFor(kind) !== "off" ||
      (SCHOOL_SYNC_KIND_INFO[kind].classScoped && overrides.some((row) => row.kind === kind && modeFor(kind, row.providerClassId) !== "off")),
  };
}

/** The kind a stored or incoming record belongs to, for preference checks. */
export function kindOfRecord(
  record: Pick<Doc<"externalRecords">, "recordType" | "normalized"> & { syncKind?: SchoolSyncKind },
  now: number,
): SchoolSyncKind | undefined {
  return record.syncKind ?? recordSyncKind(record.recordType, record.normalized, { classArchived: false, now });
}

/** Whether a student's preferences hide a record. Class identity rows are never hidden. */
export function hiddenByPreferences(
  preferences: SyncPreferences,
  record: Pick<Doc<"externalRecords">, "recordType" | "normalized" | "providerClassId"> & { syncKind?: SchoolSyncKind },
  now: number,
) {
  if (CLASS_IDENTITY_TYPES.has(record.recordType)) return false;
  const kind = kindOfRecord(record, now);
  return kind !== undefined && preferences.modeFor(kind, record.providerClassId) === "off";
}

export async function syncStateFor(
  ctx: Ctx,
  accountId: Id<"accounts">,
  integrationId: Id<"schoolIntegrations">,
  kind: SchoolSyncKind,
) {
  return ctx.db.query("schoolSyncStates")
    .withIndex("by_account_integration_kind", (q) => q.eq("accountId", accountId).eq("integrationId", integrationId).eq("kind", kind))
    .first();
}

type StateScope = {
  accountId: Id<"accounts">;
  schoolId: Id<"schools">;
  integrationId: Id<"schoolIntegrations">;
  kind: SchoolSyncKind;
};
type StatePatch = Partial<Omit<Doc<"schoolSyncStates">, "_id" | "_creationTime" | "accountId" | "schoolId" | "integrationId" | "kind">>;

/**
 * Problems that say the school's ManageBac does not give a kind at all (the key
 * was never granted the route, or the API has none). They stand until a sync
 * of that kind succeeds, not merely starts, so the kind never flashes back
 * into School's choices while a sync runs.
 */
export const SCHOOL_REFUSAL_CODES: ReadonlySet<string> = new Set(["INTEGRATION_PERMISSION_DENIED", "INTEGRATION_ENDPOINT_UNAVAILABLE"]);

/**
 * When a job that just failed may run again. Every run is a new row with its
 * own attempt count, so the wait grows with the job's failures in a row
 * instead: 1, 2, 4 … minutes, at most 6 hours. One broken student job once
 * retried every minute for a week.
 */
export function failureRetryAt(streak: number, now: number) {
  return now + Math.min(6 * 60 * 60_000, 60_000 * 2 ** Math.max(0, streak - 1));
}

/**
 * When a kind the school's ManageBac refused is tried again: after 1, 2, 4 …
 * days, at most two weeks. Only the school's admin can change the answer, and
 * reading the routes again after that tries every refused kind at once
 * (managebac:replaceCapabilityManifest). It was asked every day for good.
 */
export function refusalRetryAt(streak: number, now: number) {
  return now + Math.min(14, 2 ** Math.max(0, streak - 1)) * 24 * 60 * 60_000;
}

/** Writes one job's state, creating its row on first use. Schedules the worker for a new due time. */
export async function writeSyncState(ctx: MutationCtx, scope: StateScope, patch: StatePatch) {
  const now = Date.now();
  const existing = await syncStateFor(ctx, scope.accountId, scope.integrationId, scope.kind);
  // Nothing due means no range of older tasks waiting either.
  const fields = "dueAt" in patch && patch.dueAt === undefined ? { ...patch, dueWindow: undefined } : patch;
  if (existing) await ctx.db.patch(existing._id, { ...fields, updatedAt: now });
  else await ctx.db.insert("schoolSyncStates", { ...scope, state: "idle", ...fields, updatedAt: now });
  const dueAt = patch.dueAt;
  if (typeof dueAt === "number" && dueAt !== existing?.dueAt)
    await scheduleManageBacDispatch(ctx, scope.integrationId, dueAt);
}

/** A wake-up due about now may be the one running (scheduled functions can start a little early). */
const DISPATCH_SLACK_MS = 1_000;

/**
 * Makes sure the ManageBac worker wakes by `at`. One wake-up claims every job then due, and
 * each finished wake-up schedules the next (managebac:scheduleNextDispatch), so a wake-up
 * already scheduled between now and `at` covers this one: students due together share it.
 */
export async function scheduleManageBacDispatch(ctx: MutationCtx, integrationId: Id<"schoolIntegrations">, at: number) {
  const now = Date.now();
  const marker = await ctx.db.query("managebacDispatcher").first();
  if (marker && marker.scheduledFor > now + DISPATCH_SLACK_MS && marker.scheduledFor <= at) return;
  const scheduledFor = Math.max(now, at);
  if (marker) await ctx.db.patch(marker._id, { scheduledFor });
  else await ctx.db.insert("managebacDispatcher", { scheduledFor });
  await ctx.scheduler.runAt(scheduledFor, internal.executionScheduler.dispatchManageBacSync, { integrationId, scheduledFor: at });
}

/** Applying staged changes is still running; partial results are never successful syncs. */
export async function settleStudentSyncState(
  ctx: MutationCtx,
  run: Doc<"externalSyncRuns">,
  status: "running" | "completed" | "partial",
  now: number,
) {
  if (!run.accountId || !run.syncKind) return;
  const scope = { accountId: run.accountId, schoolId: run.schoolId, integrationId: run.integrationId, kind: run.syncKind };
  const current = await syncStateFor(ctx, scope.accountId, scope.integrationId, scope.kind);
  // A newer sync may have taken over while this run's projections drained.
  if (current?.lastSyncRunId !== run._id) return;
  const preferences = await loadSyncPreferences(ctx, run.accountId, run.integrationId);
  // A pass that can't finish waits longer each time, like one that failed: every five minutes for good helped nobody.
  const failureStreak = status === "partial" ? (current.failureStreak ?? 0) + 1 : undefined;
  const dueAt = status === "running" ? now + 5 * 60_000
    : status === "completed" ? nextAutoRunAt(preferences, run.syncKind, now, now, await schoolTimezone(ctx, run.schoolId))
    : status === "partial" && preferences.hasAuto(run.syncKind)
      ? Math.max(now + 5 * 60_000, failureRetryAt(failureStreak!, now)) : undefined;
  await writeSyncState(ctx, scope, {
    state: status === "running" ? "running" : status === "completed" ? "idle" : "failed",
    ...(status === "completed" ? { lastSuccessAt: now } : {}),
    ...(status === "running" ? {} : { failureStreak }),
    // Only a completed pass describes what is stored; anything else leaves the next one to read in full.
    passDigest: status === "completed" ? run.passDigest : undefined,
    dueAt,
    dueTrigger: dueAt === undefined ? undefined : "schedule",
    errorCode: status === "partial" ? "INTEGRATION_SYNC_PARTIAL" : undefined,
    errorSummary: status === "partial" ? "Some data could not be synced." : undefined,
  });
}

/** When Auto should next run this kind, or undefined when nothing of it is Auto. */
export function nextAutoRunAt(preferences: SyncPreferences, kind: SchoolSyncKind, lastSuccessAt: number | undefined, now: number,
  timezone?: string) {
  const due = autoDueAt(preferences, kind, lastSuccessAt, now);
  return due === undefined ? undefined : shapeAutoRunAt(kind, due, timezone);
}

/**
 * When Auto is due by its interval alone: a student looking now gets what is due now, night
 * or not, and kinds kept fresher while they are here use that shorter interval.
 */
export function autoDueAt(preferences: SyncPreferences, kind: SchoolSyncKind, lastSuccessAt: number | undefined, now: number, open = false) {
  if (!preferences.hasAuto(kind)) return undefined;
  const info = SCHOOL_SYNC_KIND_INFO[kind];
  const every = (open ? info.openEveryMinutes ?? info.autoEveryMinutes : info.autoEveryMinutes) * 60_000;
  return Math.max(now, (lastSuccessAt ?? now) + every);
}

/** The school's timezone, for Auto's quiet hours. */
export async function schoolTimezone(ctx: { db: MutationCtx["db"] | QueryCtx["db"] }, schoolId: Id<"schools">) {
  return (await ctx.db.get(schoolId))?.timezone;
}

/**
 * Puts a job in the worker's queue. A student's or the AI's request runs as soon as possible;
 * the schedule never moves an earlier request later.
 */
export async function queueSyncJob(ctx: MutationCtx, scope: StateScope, trigger: SyncTrigger, at = Date.now(),
  window?: PastTaskWindow) {
  const current = await syncStateFor(ctx, scope.accountId, scope.integrationId, scope.kind);
  if (!window && current?.dueAt !== undefined && current.dueAt <= at && (current.dueTrigger !== "schedule" || trigger === "schedule")) return;
  await writeSyncState(ctx, scope, {
    dueAt: at,
    dueTrigger: trigger,
    // A request for older tasks replaces any range still waiting; any other request drops it.
    dueWindow: window,
    ...(current?.state === "running" ? {} : { state: trigger === "schedule" ? (current?.state ?? "idle") : "queued" }),
  });
}

type ClassRow = { providerClassId: string; archived: boolean };

/** The student's selected classes, with whether each is archived in ManageBac. */
export async function selectedClasses(
  ctx: Ctx,
  accountId: Id<"accounts">,
  integrationId: Id<"schoolIntegrations">,
): Promise<ClassRow[]> {
  const selections = await ctx.db.query("managebacClassSelections")
    .withIndex("by_account_integration", (q) => q.eq("accountId", accountId).eq("integrationId", integrationId))
    .take(500);
  const selectedIds = [...new Set(selections.filter((row) => row.selected).map((row) => row.providerClassId))];
  if (!selectedIds.length) return [];
  const read = await createSchoolRecordListReader(ctx);
  return Promise.all(selectedIds.map(async (providerClassId) => {
    const rows = await read(accountId, "classes", 10, providerClassId);
    const archived = rows.some((row) => row.integrationId === integrationId && !row.tombstone &&
      CLASS_IDENTITY_TYPES.has(row.recordType) && isArchived(row.normalized));
    return { providerClassId, archived };
  }));
}

export function isArchived(normalized: unknown) {
  const value = normalized && typeof normalized === "object" ? (normalized as Record<string, unknown>) : {};
  return value.archived === true || value.archived === "true";
}

export type SyncTargets = {
  classIds: string[];
  yearGroupIds: string[];
  tasks: Array<{ classId: string; taskId: string }>;
  /** Bringing back older past tasks: only those due in this range, at most `limit` of them. */
  window?: { from: number; to: number; limit: number };
};

/** One class and due-date range of older past tasks to bring back. */
export type PastTaskWindow = { classId: string; from: number; to: number };

/**
 * What one job may reach: the selected classes whose mode admits the trigger, the student's
 * year groups, or the stored tasks of those classes. Computed here, never by the route.
 */
export async function syncTargets(
  ctx: Ctx,
  input: {
    integration: Doc<"schoolIntegrations">;
    accountId: Id<"accounts">;
    kind: SchoolSyncKind;
    trigger: SyncTrigger;
    preferences: SyncPreferences;
    mapping: Doc<"externalIdentityMappings"> | null;
    window?: PastTaskWindow;
  },
): Promise<SyncTargets> {
  const { integration, accountId, kind, trigger, preferences } = input;
  const empty: SyncTargets = { classIds: [], yearGroupIds: [], tasks: [] };
  if (kind === "calendar_events") return empty;
  if (kind === "past_tasks" && input.window) {
    // One of the student's own classes (selected or not: an old class may be archived), and
    // only a bounded range of its tasks. Never the whole history.
    const { classId, from, to } = input.window;
    const read = await createSchoolRecordListReader(ctx);
    const known = (await read(accountId, "classes", 10, classId))
      .some((row) => row.integrationId === integration._id && !row.tombstone && CLASS_IDENTITY_TYPES.has(row.recordType));
    if (!known || !preferences.admits("past_tasks", trigger, classId)) return empty;
    return { ...empty, classIds: [classId], window: { from, to: Math.min(to, from + OLD_TASK_RESTORE_MAX_RANGE_MS), limit: OLD_TASK_RESTORE_LIMIT } };
  }
  if (kind === "cas") {
    if (!preferences.admits("cas", trigger)) return empty;
    const read = await createSchoolRecordListReader(ctx);
    const classRows = await read(accountId, "classes", 500);
    const yearGroups = new Set<string>();
    if (input.mapping?.providerYearGroupId) yearGroups.add(input.mapping.providerYearGroupId);
    for (const row of classRows) {
      if (row.integrationId !== integration._id || row.tombstone) continue;
      const value = row.normalized && typeof row.normalized === "object" ? (row.normalized as Record<string, unknown>) : {};
      const yearGroupId = String(value.yearGroupId ?? "").trim();
      if (/^\d+$/.test(yearGroupId)) yearGroups.add(yearGroupId);
    }
    return { ...empty, yearGroupIds: [...yearGroups].sort() };
  }
  const classes = (await selectedClasses(ctx, accountId, integration._id))
    .filter((row) => preferences.admits(kind, trigger, row.providerClassId))
    // Archived classes have no current work; their tasks are the archive.
    .filter((row) => kind !== "current_tasks" || !row.archived);
  const classIds = classes.map((row) => row.providerClassId).sort();
  if (kind !== "grades" && kind !== "dropbox_files") return { ...empty, classIds };
  const now = Date.now();
  const tasks: Array<{ classId: string; taskId: string; due: number }> = [];
  const read = await createSchoolRecordListReader(ctx);
  for (const classId of classIds)
    for (const taskKind of ["current_tasks", "past_tasks"] as const) {
      const rows = await read(accountId, taskKind, MAX_TASK_TARGETS, classId);
      for (const row of rows) {
        if (row.integrationId !== integration._id || row.tombstone) continue;
        const value = row.normalized && typeof row.normalized === "object" ? (row.normalized as Record<string, unknown>) : {};
        const dueRaw = value.dueAt;
        const due = typeof dueRaw === "string" ? Date.parse(dueRaw) : typeof dueRaw === "number" ? dueRaw : Number.NaN;
        // Grades exist once work is due; a submission can exist any time.
        if (kind === "grades" && taskKind === "current_tasks" && Number.isFinite(due) && due > now) continue;
        tasks.push({ classId, taskId: row.providerRecordId, due: Number.isFinite(due) ? due : 0 });
      }
    }
  tasks.sort((a, b) => b.due - a.due || a.taskId.localeCompare(b.taskId));
  const bounded = tasks.slice(0, MAX_TASK_TARGETS).map(({ classId, taskId }) => ({ classId, taskId }));
  return { ...empty, classIds: [...new Set(bounded.map((task) => task.classId))].sort(), tasks: bounded };
}
