import { query } from "./functions";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation } from "./orgNodeMutation";
import { v, type ObjectType } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { getAuthenticatedActor } from "./identityShared";
import { createTaskWork, isTaskProjection, patchTaskWork, taskTimePatch, trashTaskWork } from "./calendarTaskWork";
import { CALENDAR_DONE_CURSOR } from "../shared/calendar-pagination";
import { lessonWiresBetween } from "./lessons";
import { taskPlanName } from "../shared/planner-provider-refresh";
import { copiedKey } from "./calendarShared";
import {
  CALENDAR_READ_MODEL_VERSION,
  CALENDAR_RANGE_BUCKET_MS,
  CALENDAR_RANGE_BUCKET_LIMIT,
  calendarBucketKey,
  calendarItemReadModelFor,
  calendarItemWire,
  createCalendarReadMetrics,
  plannerTaskCandidates,
  sourceRecordForPlanner,
  upsertCalendarItemReadModel,
  syncCalendarMigrationReadModel,
  syncPlannerTaskReadModels,
  type CalendarReadMetrics,
} from "./calendarReadModels";

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, maximum = 500) {
  return typeof value === "string" ? value.trim().slice(0, maximum) : "";
}

async function actorOrThrow(ctx: Parameters<typeof getAuthenticatedActor>[0]) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_REQUIRED: Sign in to use Calendar.");
  return actor;
}

function itemWire(item: Doc<"calendarItems">) {
  return {
    id: item._id,
    kind: item.kind,
    title: item.title,
    notes: item.notes,
    startAt: item.startAt,
    endAt: item.endAt,
    allDay: item.allDay,
    timezone: item.timezone,
    timePrecision: item.timePrecision,
    status: item.status,
    sourceLocked: item.sourceLocked,
    source: item.sourceProvider
      ? {
          provider: item.sourceProvider,
          recordId: item.sourceRecordId,
          url: item.sourceUrl,
          freshAt: item.sourceFreshAt,
          state:
            item.sourceCapabilityState === "stale"
              ? {
                  kind: "stale",
                  updatedAt: item.sourceFreshAt ?? item.updatedAt,
                }
              : item.sourceCapabilityState === "partial"
                ? {
                    kind: "partial",
                    details: "Exact source time is unavailable.",
                  }
                : item.sourceCapabilityState === "permission_denied"
                  ? { kind: "permission_denied" }
                  : item.sourceCapabilityState === "unsupported"
                    ? { kind: "unsupported" }
                    : item.sourceCapabilityState === "schema_incompatible"
                      ? { kind: "schema_incompatible" }
                      : item.sourceCapabilityState === "unavailable"
                        ? {
                            kind: "unavailable",
                            retryable: true,
                            message: "The source is temporarily unavailable.",
                          }
                        : { kind: "available", updatedAt: item.sourceFreshAt },
        }
      : undefined,
    location: item.location,
    teacher: item.teacher,
    classId: item.classId,
    planArtifactId: item.planArtifactId,
    planTaskId: item.planTaskId,
    taskItemId: item.taskItemId,
    officialDeadlineItemId: item.officialDeadlineItemId,
    linkedWorkIds: item.linkedArtifactIds,
    ...(item.copiedFrom ? { copiedFrom: { app: item.copiedFrom.app, at: item.copiedFrom.at } } : {}),
    revision: item.revision,
  };
}

function planTasks(artifact: Doc<"spectraArtifacts">) {
  return plannerTaskCandidates(artifact)
    .filter((task) => !task.completed)
    .map(({ completed: _completed, ...task }) => task);
}

const CALENDAR_DEFAULT_PAGE_SIZE = 100;
const CALENDAR_MAX_PAGE_SIZE = 250;

type CalendarCursor = {
  kind: "visible" | "partial";
  kindIndex?: number;
  cursor?: string | null;
  phase?: "range" | "wide" | "unscheduled";
  updatedAt?: number;
  key?: string;
};

type KeysetCursor = { updatedAt: number; key: string };

function encodeCursor(value: CalendarCursor | KeysetCursor) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function parseCursor(value: string): unknown {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function decodeCursor(value: string | undefined): CalendarCursor | undefined {
  if (!value) return undefined;
  try {
    const decoded = parseCursor(value) as CalendarCursor;
    return decoded && (decoded.kind === "visible" || decoded.kind === "partial")
      ? decoded
      : undefined;
  } catch {
    return undefined;
  }
}

function decodeKeysetCursor(
  value: string | undefined,
): KeysetCursor | undefined {
  if (!value) return undefined;
  try {
    const decoded = parseCursor(value) as KeysetCursor;
    return typeof decoded.updatedAt === "number" &&
      typeof decoded.key === "string"
      ? decoded
      : undefined;
  } catch {
    return undefined;
  }
}

function rowKeyset(updatedAt: number, key: string): KeysetCursor {
  return { updatedAt, key };
}

function pageSize(value: number | undefined) {
  return Math.min(
    CALENDAR_MAX_PAGE_SIZE,
    Math.max(1, Math.floor(value ?? CALENDAR_DEFAULT_PAGE_SIZE)),
  );
}

type ReadModelRow = NonNullable<
  Awaited<ReturnType<typeof calendarItemReadModelFor>>
>;

function calendarReadModelWire(row: ReadModelRow | null) {
  return row ? calendarItemWire({ ...row, _id: String(row.itemId) }) : null;
}

async function readVisibleCalendarItems(
  ctx: QueryCtx,
  accountId: Id<"accounts">,
  from: number,
  to: number,
  limit: number,
  cursor: CalendarCursor | undefined,
  metrics: CalendarReadMetrics,
  phaseOnly = false,
) {
  const phase = cursor?.kind === "visible" ? (cursor.phase ?? "range") : "range";
  const rows: ReadModelRow[] = [];
  const firstBucket = calendarBucketKey(
    Math.floor(from / CALENDAR_RANGE_BUCKET_MS),
  );
  const lastBucket = calendarBucketKey(
    Math.floor(to / CALENDAR_RANGE_BUCKET_MS),
  );
  metrics.compactQueries += 1;
  // Only one native pagination call per overview query. Each bucket stream
  // owns its continuation, including long and undated events.
  const bucketPage = await ctx.db
    .query("calendarItemRangeBuckets")
    .withIndex("by_account_status_bucket", (q) =>
      phase === "range"
        ? q.eq("ownerAccountId", accountId).eq("status", "active")
            .gte("bucketKey", firstBucket).lte("bucketKey", lastBucket)
        : q.eq("ownerAccountId", accountId).eq("status", "active")
            .eq("bucketKey", phase === "wide" ? "__wide__" : "__unscheduled__"),
    )
    .paginate({
      cursor: cursor?.kind === "visible" ? (cursor.cursor ?? null) : null,
      numItems: limit,
    });
  metrics.rangeRowsRead += bucketPage.page.length;
  for (const bucket of bucketPage.page) {
    if (bucket.startAt !== undefined) {
      if (bucket.startAt > to || (bucket.endAt ?? bucket.startAt) < from) continue;
      const startBucket = Math.floor(bucket.startAt / CALENDAR_RANGE_BUCKET_MS);
      const firstOverlapBucket = Math.max(startBucket, Math.floor(from / CALENDAR_RANGE_BUCKET_MS));
      // An event has one deterministic discovery bucket. No growing seen-id
      // cursor and no duplicate when a long event crosses page boundaries.
      if (phase === "range" && bucket.bucketKey !== calendarBucketKey(firstOverlapBucket)) continue;
      if (phase === "wide" && firstOverlapBucket < startBucket + CALENDAR_RANGE_BUCKET_LIMIT - 1) continue;
    }
    const item = await calendarItemReadModelFor(ctx, bucket.itemId, metrics);
    if (!item) continue;
    if (
      item.startAt !== undefined &&
      !(item.startAt <= to && (item.endAt ?? item.startAt) >= from)
    )
      continue;
    rows.push(item);
  }
  // A client reading the phases side by side asks each to stop at its own end.
  const nextPhase = phaseOnly ? null : phase === "range" ? "wide" : phase === "wide" ? "unscheduled" : null;
  return {
    rows,
    nextCursor: bucketPage.isDone
      ? nextPhase ? encodeCursor({ kind: "visible", phase: nextPhase }) : null
      : encodeCursor({
          kind: "visible",
          phase,
          cursor: bucketPage.continueCursor,
        }),
  };
}

async function readItemKeysetPage(
  ctx: QueryCtx,
  accountId: Id<"accounts">,
  kind: "task" | "official_event" | "official_deadline",
  count: number,
  keyset: KeysetCursor | undefined,
  metrics: CalendarReadMetrics,
) {
  const query = () => ctx.db.query("calendarItemReadModels");
  const tieId = keyset && ctx.db.normalizeId("calendarItems", keyset.key);
  const tied = keyset && tieId
    ? await query().withIndex("by_account_status_kind_updated_item", q =>
        q.eq("ownerAccountId", accountId).eq("status", "active").eq("kind", kind)
          .eq("updatedAt", keyset.updatedAt).gt("itemId", tieId)).take(count)
    : [];
  if (keyset && tieId) metrics.compactQueries += 1;
  if (tied.length === count) return tied;
  metrics.compactQueries += 1;
  const later = await query().withIndex("by_account_status_kind_updated_item", q => {
    const scoped = q.eq("ownerAccountId", accountId).eq("status", "active").eq("kind", kind);
    return keyset ? scoped.gt("updatedAt", keyset.updatedAt) : scoped;
  }).take(count - tied.length);
  return [...tied, ...later];
}

async function readUnscheduledTasks(
  ctx: QueryCtx,
  accountId: Id<"accounts">,
  limit: number,
  cursor: string | undefined,
  metrics: CalendarReadMetrics,
) {
  const keyset = decodeKeysetCursor(cursor);
  const page = await readItemKeysetPage(ctx, accountId, "task", limit + 1, keyset, metrics);
  const candidates = page.slice(0, limit);
  const rows: typeof candidates = [];
  for (const row of candidates) {
    if (row.startAt !== undefined || row.planArtifactId) continue;
    if (!row.sourceProvider) {
      rows.push(row);
      continue;
    }
    // A school task is an item with or without a plan: it waits here until a block is made for it.
    if (!row.sourceRecordId || row.status !== "active") continue;
    metrics.compactQueries += 1;
    const block = await ctx.db.query("calendarItemReadModels")
      .withIndex("by_account_task_status", q => q.eq("ownerAccountId", accountId).eq("taskItemId", row.itemId).eq("status", "active"))
      .first();
    if (!block) rows.push(row);
  }
  const cursorRow = page.length > limit ? candidates.at(-1) : undefined;
  return {
    rows,
    nextCursor: cursorRow
      ? encodeCursor(
          rowKeyset(cursorRow.updatedAt, String(cursorRow.itemId)),
        )
      : null,
  };
}

function plannerGroupWire(rows: readonly Doc<"calendarPlanTaskReadModels">[]) {
  const first = rows[0]!;
  return {
    id: `plan:${first.planArtifactId}`,
    kind: "task" as const,
    title: first.planTitle || first.title,
    notes: rows.length > 1 ? `${rows.length} unscheduled` : undefined,
    allDay: false,
    timezone: "UTC",
    timePrecision: "unknown" as const,
    status: "active" as const,
    sourceLocked: false,
    planArtifactId: first.planArtifactId,
    planTaskId: first.taskId,
    linkedWorkIds: [first.planArtifactId],
    revision: 0,
    dueAt: first.dueAt,
  };
}

type ScheduleRequest = {
  taskItemId?: Id<"calendarItems">;
  planArtifactId?: Id<"spectraArtifacts">;
  planTaskId?: string;
  startAt: number;
  endAt: number;
  timezone: string;
};

/** Receipt recovery checks current authority but creates no new scheduled work. */
async function recoverScheduledBlock(
  ctx: MutationCtx,
  actor: NonNullable<Awaited<ReturnType<typeof getAuthenticatedActor>>>,
  args: ScheduleRequest,
  block: Doc<"calendarItems">,
) {
  const scope = block.scheduleScope;
  const sameRequest = block.kind === "scheduled_work_block" &&
    block.ownerAccountId === actor.accountId && block.schoolId === actor.schoolId &&
    block.planArtifactId === args.planArtifactId &&
    block.startAt === args.startAt && block.endAt === args.endAt && block.timezone === args.timezone &&
    (scope ? scope.requestTaskItemId === args.taskItemId && scope.requestPlanTaskId === args.planTaskId
      : (!args.taskItemId || args.taskItemId === block.taskItemId));
  if (!sameRequest)
    throw new Error("CALENDAR_IDEMPOTENCY_CONFLICT: This scheduling key was already used for another block.");
  if (block.status !== "active")
    throw new Error("CALENDAR_IDEMPOTENCY_REPLAY_REMOVED: This scheduled block is no longer active.");

  // Resolve the admitted IDs, not today's result for a request alias or feed.
  const task = block.taskItemId ? await ctx.db.get(block.taskItemId) : null;
  if (block.taskItemId) {
    if (!task || task.ownerAccountId !== actor.accountId || task.schoolId !== actor.schoolId || task.kind !== "task")
      throw new Error("CALENDAR_TASK_NOT_FOUND: This task is not on your Calendar any more. Refresh Calendar, then try again.");
    if (task.status === "removed") throw new Error("CALENDAR_TASK_UNAVAILABLE: This task is no longer active. Refresh Calendar to see its current state.");
  }
  if (scope && scope.sourceRecordId !== task?.sourceRecordId)
    throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: This task's school record changed. Refresh school data, then try again.");
  if (task?.officialDeadlineItemId !== block.officialDeadlineItemId)
    throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: This task's school record changed. Refresh school data, then try again.");
  if (block.officialDeadlineItemId) {
    const official = await ctx.db.get(block.officialDeadlineItemId);
    if (!official || official.ownerAccountId !== actor.accountId || official.schoolId !== actor.schoolId ||
      official.kind !== "official_deadline" || !official.sourceLocked || official.sourceRecordId !== task?.sourceRecordId)
      throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: This task's school record changed. Refresh school data, then try again.");
  }
  if (block.planArtifactId) {
    const plan = await ctx.db.get(block.planArtifactId);
    if (!plan || plan.ownerAccountId !== actor.accountId ||
      (plan.schoolId !== undefined && plan.schoolId !== actor.schoolId) || plan.blueprintKey !== "planner_task" ||
      !["active", "archived"].includes(plan.status))
      throw new Error("CALENDAR_PLAN_NOT_FOUND: This plan is not available any more. Refresh Calendar, then try again.");
    const content = object(plan.content);
    if (!plannerTaskCandidates(plan).some(candidate => candidate.id === block.planTaskId))
      throw new Error("CALENDAR_PLAN_TASK_NOT_FOUND: This step is no longer in the plan. Refresh Calendar, then try again.");
    if (!scope && args.planTaskId !== block.planTaskId) {
      // Old receipts did not retain the requested visual-subtask alias. Only
      // an extant legacy alias belonging to this same admitted root is safe.
      const sameLegacyRoot = block.planTaskId === "task-1" && !Array.isArray(content.tasks) &&
        Array.isArray(content.subtasks) && content.subtasks.some(candidate => object(candidate).id === args.planTaskId);
      if (!sameLegacyRoot) throw new Error("CALENDAR_IDEMPOTENCY_CONFLICT: This scheduling request was already used for another block. Try placing it again.");
    }
    const sourceRecordId = await sourceRecordForPlanner(ctx, plan._id, actor.accountId);
    const sourceRoot = block.planTaskId === "task-1" ? sourceRecordId : undefined;
    if (task) {
      const linkedDirectly = task.planArtifactId === plan._id && task.planTaskId === block.planTaskId;
      const linkedBySource = Boolean(sourceRoot && task.sourceRecordId === sourceRoot);
      if (!linkedDirectly && !linkedBySource) throw new Error("CALENDAR_TASK_PLAN_MISMATCH: This plan belongs to a different task. Refresh Calendar, then try again.");
      if (sourceRoot && task.sourceRecordId !== sourceRoot) throw new Error("CALENDAR_TASK_PLAN_MISMATCH: This plan belongs to a different task. Refresh Calendar, then try again.");
    } else if (sourceRoot || (block.planTaskId === "task-1" && object(content.source).provider === "managebac")) {
      throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: This task's school record changed. Refresh school data, then try again.");
    }
  } else if (args.planTaskId !== undefined || block.planTaskId !== undefined || !task) {
    throw new Error("CALENDAR_IDEMPOTENCY_CONFLICT: This scheduling request was already used for another block. Try placing it again.");
  }
  return itemWire(block);
}

async function readPlannerTasks(
  ctx: QueryCtx,
  accountId: Id<"accounts">,
  limit: number,
  cursor: string | undefined,
  metrics: CalendarReadMetrics,
) {
  const keyset = decodeKeysetCursor(cursor);
  const pageSize = Math.max(limit * 4, 25);
  const page: Doc<"calendarPlanTaskReadModels">[] = [];
  const separator = keyset?.key.indexOf(":") ?? -1;
  const planId = keyset && separator >= 0
    ? ctx.db.normalizeId("spectraArtifacts", keyset.key.slice(0, separator)) : null;
  if (keyset && planId) {
    metrics.compactQueries += 1;
    page.push(...await ctx.db.query("calendarPlanTaskReadModels")
      .withIndex("by_account_plan_status_updated_task", q =>
        q.eq("ownerAccountId", accountId).eq("planStatus", "active")
          .eq("updatedAt", keyset.updatedAt).eq("planArtifactId", planId)
          .gt("taskId", keyset.key.slice(separator + 1))).take(pageSize + 1));
    if (page.length <= pageSize) {
      metrics.compactQueries += 1;
      page.push(...await ctx.db.query("calendarPlanTaskReadModels")
        .withIndex("by_account_plan_status_updated_task", q =>
          q.eq("ownerAccountId", accountId).eq("planStatus", "active")
            .eq("updatedAt", keyset.updatedAt).gt("planArtifactId", planId))
        .take(pageSize + 1 - page.length));
    }
  }
  if (page.length <= pageSize) {
    metrics.compactQueries += 1;
    page.push(...await ctx.db.query("calendarPlanTaskReadModels")
      .withIndex("by_account_plan_status_updated_task", q => {
        const scoped = q.eq("ownerAccountId", accountId).eq("planStatus", "active");
        return keyset ? scoped.gt("updatedAt", keyset.updatedAt) : scoped;
      }).take(pageSize + 1 - page.length));
  }
  const candidates = page.slice(0, pageSize);
  const grouped = new Map<
    string,
    { rows: (typeof page)[number][]; last: (typeof page)[number] }
  >();
  for (const row of candidates) {
    if (row.taskStatus !== "active" || row.scheduled) continue;
    const prior = grouped.get(String(row.planArtifactId));
    const group = prior ?? { rows: [], last: row };
    group.rows.push(row);
    group.last = row;
    grouped.set(String(row.planArtifactId), group);
  }
  const selectedGroups: Array<{
    last: (typeof page)[number];
    wire: ReturnType<typeof calendarItemWire> | ReturnType<typeof plannerGroupWire>;
  }> = [];
  let examinedGroups = 0;
  for (const group of grouped.values()) {
    examinedGroups++;
    let eligible = group.rows;
    let sourceWire: ReturnType<typeof calendarItemWire> | undefined;
    // ManageBac's single-root projection has the stable task-1 identity.
    // Extra personal tasks in that planner do not inherit its lifecycle.
    const root = eligible.find(row => row.taskId === "task-1" && row.sourceRecordId);
    if (root?.sourceRecordId) {
      metrics.compactQueries += 1;
      const sourceTask = await ctx.db.query("calendarItemReadModels")
        .withIndex("by_account_source_kind", q => q.eq("ownerAccountId", accountId)
          .eq("sourceRecordId", root.sourceRecordId).eq("kind", "task"))
        .unique();
      if (sourceTask && sourceTask.schoolId === root.schoolId) {
        let scheduled = false;
        if (sourceTask.status === "active" && sourceTask.startAt === undefined) {
          metrics.compactQueries += 1;
          const blocks = await ctx.db.query("calendarItemReadModels")
            .withIndex("by_account_task_status", q => q.eq("ownerAccountId", accountId)
              .eq("taskItemId", sourceTask.itemId).eq("status", "active"))
            .take(1);
          scheduled = blocks.length > 0;
        }
        if (sourceTask.status !== "active" || sourceTask.startAt !== undefined || scheduled) {
          eligible = eligible.filter(row => row !== root);
        } else {
          sourceWire = {
            ...calendarReadModelWire(sourceTask)!,
            planArtifactId: root.planArtifactId,
            planTaskId: root.taskId,
            linkedWorkIds: [...new Set([...sourceTask.linkedArtifactIds, root.planArtifactId])],
          };
        }
      } else eligible = eligible.filter(row => row !== root);
    }
    const first = eligible[0];
    if (!first) continue;
    selectedGroups.push({ last: group.last, wire: sourceWire ?? plannerGroupWire(eligible) });
    if (selectedGroups.length === limit) break;
  }
  const plans = selectedGroups.map(group => group.wire);
  const cursorRow =
    examinedGroups < grouped.size
      ? selectedGroups.at(-1)?.last
      : page.length > pageSize
        ? candidates.at(-1)
        : undefined;
  return {
    plans,
    nextCursor: cursorRow
      ? encodeCursor(
          rowKeyset(
            cursorRow.updatedAt,
            `${String(cursorRow.planArtifactId)}:${cursorRow.taskId}`,
          ),
        )
      : null,
  };
}

async function readPartialTimeItems(
  ctx: QueryCtx,
  accountId: Id<"accounts">,
  limit: number,
  cursor: CalendarCursor | undefined,
  metrics: CalendarReadMetrics,
) {
  const kinds = ["official_event", "official_deadline"] as const;
  let kindIndex = cursor?.kind === "partial" ? (cursor.kindIndex ?? 0) : 0;
  let keyset =
    cursor?.kind === "partial" && cursor.updatedAt !== undefined && cursor.key
      ? rowKeyset(cursor.updatedAt, cursor.key)
      : undefined;
  const rows: ReadModelRow[] = [];
  while (kindIndex < kinds.length) {
    const kind = kinds[kindIndex]!;
    const page = await readItemKeysetPage(ctx, accountId, kind, limit + 1, keyset, metrics);
    const candidates = page.slice(0, limit);
    const partialRows = candidates.filter(
      (row) => row.timePrecision === "unknown" || row.startAt === undefined,
    );
    rows.push(...partialRows.slice(0, Math.max(0, limit - rows.length)));
    if (rows.length >= limit) {
      const last = rows.at(-1)!;
      return {
        rows,
        nextCursor: encodeCursor({
          kind: "partial",
          kindIndex,
          updatedAt: last.updatedAt,
          key: String(last.itemId),
        }),
      };
    }
    if (page.length > limit) {
      const last = candidates.at(-1)!;
      return {
        rows,
        nextCursor: encodeCursor({
          kind: "partial",
          kindIndex,
          updatedAt: last.updatedAt,
          key: String(last.itemId),
        }),
      };
    }
    kindIndex += 1;
    keyset = undefined;
  }
  return { rows, nextCursor: null };
}


/**
 * What a class's planner works are: when each is due, whether it was made for
 * a school (ManageBac) task, and whether it's done. A class shelf sorts and
 * files them by this; one indexed row per work, at most 100 works.
 */
export const plannerFacts = query({
  args: { artifactIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    const facts: Array<{ artifactId: string; dueAt: number | null; fromSchool: boolean; done: boolean }> = [];
    for (const raw of args.artifactIds.slice(0, 100)) {
      const artifactId = ctx.db.normalizeId("spectraArtifacts", raw);
      if (!artifactId) continue;
      const rows = await ctx.db
        .query("calendarPlanTaskReadModels")
        .withIndex("by_plan", (q) => q.eq("planArtifactId", artifactId))
        .take(20);
      const own = rows.filter((row) => row.ownerAccountId === actor.accountId);
      if (!own.length) continue;
      const dues = own.flatMap((row) => (row.dueAt === undefined ? [] : [row.dueAt]));
      facts.push({
        artifactId: raw,
        dueAt: dues.length ? Math.min(...dues) : null,
        fromSchool: own.some((row) => row.sourceRecordId !== undefined),
        done: own.every((row) => row.taskStatus === "completed"),
      });
    }
    return facts;
  },
});

const overviewArgs = {
  from: v.number(),
  to: v.number(),
  targetItemId: v.optional(v.id("calendarItems")),
  targetTitle: v.optional(v.string()),
  cursor: v.optional(v.string()),
  unscheduledCursor: v.optional(v.string()),
  partialCursor: v.optional(v.string()),
  migrationCursor: v.optional(v.string()),
  plannerCursor: v.optional(v.string()),
  targetCursor: v.optional(v.string()),
  limit: v.optional(v.number()),
  debug: v.optional(v.boolean()),
  phaseOnly: v.optional(v.boolean()),
};

type CalendarActor = NonNullable<Awaited<ReturnType<typeof getAuthenticatedActor>>>;

const outsideFreshness = (integration: Pick<Doc<"schoolIntegrations">, "lastSyncAt" | "freshnessSlaMinutes"> | null) =>
  Boolean(integration) &&
  (!integration?.lastSyncAt || Date.now() - integration.lastSyncAt > integration.freshnessSlaMinutes * 60_000);

/**
 * Names the calendar a page would be given now, from a few small rows: the
 * person's stamp, and what their school shares (period times, school days,
 * whether its data is stale). The same tag means the same calendar.
 */
async function calendarTag(ctx: QueryCtx, actor: CalendarActor) {
  const [stamp, integration, periods, years] = await Promise.all([
    ctx.db.query("calendarStamps").withIndex("by_account", (q) => q.eq("accountId", actor.accountId)).unique(),
    ctx.db.query("schoolIntegrations").withIndex("by_school_provider", (q) => q.eq("schoolId", actor.schoolId).eq("provider", "managebac")).unique(),
    ctx.db.query("calendarPeriodMaps").withIndex("by_school_updated", (q) => q.eq("schoolId", actor.schoolId)).take(100),
    ctx.db.query("schoolDays").withIndex("by_school_year", (q) => q.eq("schoolId", actor.schoolId)).order("desc").take(5),
  ]);
  return [
    CALENDAR_READ_MODEL_VERSION,
    actor.accountId,
    actor.schoolId,
    stamp?.stamp ?? 0,
    integration ? (outsideFreshness(integration) ? "stale" : "fresh") : "none",
    periods.length,
    periods.at(-1)?.updatedAt ?? 0,
    ...years.map((year) => year.updatedAt),
  ].join(".");
}

export const overview = query({
  args: overviewArgs,
  handler: async (ctx, args) => readOverview(ctx, await actorOrThrow(ctx), args),
});

/** The overview for a page that may hold it already: `overview` is null when `known` still names it. */
export const overviewSince = query({
  args: { ...overviewArgs, known: v.optional(v.string()) },
  handler: async (ctx, { known, ...args }) => {
    const actor = await actorOrThrow(ctx);
    const tag = await calendarTag(ctx, actor);
    return { tag, overview: known === tag ? null : await readOverview(ctx, actor, args) };
  },
});

async function readOverview(ctx: QueryCtx, actor: CalendarActor, args: ObjectType<typeof overviewArgs>) {
  if (
    !Number.isFinite(args.from) ||
    !Number.isFinite(args.to) ||
    args.to <= args.from
  )
    throw new Error("CALENDAR_RANGE_INVALID: Calendar needs a valid date range.");
  const metrics = createCalendarReadMetrics();
  const limit = pageSize(args.limit);
  const visiblePage = args.cursor === CALENDAR_DONE_CURSOR ? { rows: [], nextCursor: null } : await readVisibleCalendarItems(
    ctx,
    actor.accountId,
    args.from,
    args.to,
    limit,
    decodeCursor(args.cursor),
    metrics,
    args.phaseOnly === true,
  );
  const unscheduledPage = args.unscheduledCursor === CALENDAR_DONE_CURSOR ? { rows: [], nextCursor: null } : await readUnscheduledTasks(
    ctx,
    actor.accountId,
    limit,
    args.unscheduledCursor,
    metrics,
  );
  const plannerPage = args.plannerCursor === CALENDAR_DONE_CURSOR ? { plans: [], nextCursor: null } : await readPlannerTasks(
    ctx,
    actor.accountId,
    limit,
    args.plannerCursor,
    metrics,
  );
  const partialPage = args.partialCursor === CALENDAR_DONE_CURSOR ? { rows: [], nextCursor: null } : await readPartialTimeItems(
    ctx,
    actor.accountId,
    limit,
    decodeCursor(args.partialCursor),
    metrics,
  );
  const migrationKeyset = decodeKeysetCursor(args.migrationCursor);
  const migrationRows: Doc<"calendarMigrationReadModels">[] = [];
  const migrationId = migrationKeyset && ctx.db.normalizeId("spectraArtifacts", migrationKeyset.key);
  if (args.migrationCursor !== CALENDAR_DONE_CURSOR && migrationKeyset && migrationId) {
    metrics.compactQueries += 1;
    migrationRows.push(...await ctx.db.query("calendarMigrationReadModels")
      .withIndex("by_account_artifact_status_updated_legacy", q =>
        q.eq("ownerAccountId", actor.accountId).eq("artifactStatus", "active")
          .eq("updatedAt", migrationKeyset.updatedAt).gt("legacyArtifactId", migrationId))
      .take(limit + 1));
  }
  if (args.migrationCursor !== CALENDAR_DONE_CURSOR && migrationRows.length <= limit) {
    metrics.compactQueries += 1;
    migrationRows.push(...await ctx.db
    .query("calendarMigrationReadModels")
    .withIndex("by_account_artifact_status_updated_legacy", (q) => {
      const scoped = q
        .eq("ownerAccountId", actor.accountId)
        .eq("artifactStatus", "active");
      return migrationKeyset
        ? scoped.gt("updatedAt", migrationKeyset.updatedAt)
        : scoped;
    })
    .take(limit + 1 - migrationRows.length));
  }
  const migrationPage = migrationRows.slice(0, limit);
  const migrationCursorRow = migrationRows.length > limit ? migrationPage.at(-1) : undefined;
  const nextMigrationCursor = migrationCursorRow
    ? encodeCursor(
        rowKeyset(
          migrationCursorRow.updatedAt,
          String(migrationCursorRow.legacyArtifactId),
        ),
      )
    : null;
  metrics.compactQueries += 1;
  const integration = await ctx.db
    .query("schoolIntegrations")
    .withIndex("by_school_provider", (q) =>
      q.eq("schoolId", actor.schoolId).eq("provider", "managebac"),
    )
    .unique();
  const targetItems: Array<ReturnType<typeof calendarItemWire>> = [];
  if (args.targetItemId) {
    const target = await calendarItemReadModelFor(
      ctx,
      args.targetItemId,
      metrics,
    );
    // Exact identity is a safe, bounded compatibility fallback while the
    // one-time item backfill is still in progress. Never scan canonical rows
    // for ordinary range discovery.
    if (target?.ownerAccountId === actor.accountId) {
      const wire = calendarReadModelWire(target);
      if (wire) targetItems.push(wire);
    } else if (!target) {
      metrics.canonicalGets += 1;
      const canonical = await ctx.db.get(args.targetItemId);
      if (canonical?.ownerAccountId === actor.accountId)
        targetItems.push(calendarItemWire(canonical));
    }
  }
  const targetTitle = args.targetTitle?.trim();
  let targetTitleCursor: string | null = null;
  if (targetTitle) {
    const titleKeyset = decodeKeysetCursor(args.targetCursor);
    metrics.compactQueries += 1;
    const titleRows = await ctx.db
      .query("calendarItemReadModels")
      .withIndex("by_account_status_title_item", (q) => {
        const scoped = q
          .eq("ownerAccountId", actor.accountId)
          .eq("status", "active")
          .eq("title", targetTitle);
        const itemId = titleKeyset && ctx.db.normalizeId("calendarItems", titleKeyset.key);
        return itemId ? scoped.gt("itemId", itemId) : scoped;
      })
      .take(limit + 1);
    const matches = titleRows.slice(0, limit);
    for (const row of matches) {
      const wire = calendarReadModelWire(row);
      if (wire && !targetItems.some((item) => item.id === wire.id))
        targetItems.push(wire);
    }
    const titleCursorRow = titleRows.length > limit ? matches.at(-1) : undefined;
    targetTitleCursor = titleCursorRow
      ? encodeCursor(rowKeyset(0, String(titleCursorRow.itemId)))
      : null;
  }
  const visibleItems = visiblePage.rows.flatMap((row) => {
    const wire = calendarReadModelWire(row);
    // Lessons stored per date before the expander are left to retire; the expander's come below.
    return wire && !wire.seriesId?.startsWith("lessons:") ? [wire] : [];
  });
  // Lessons are worked out from the timetable for the range, once, with the
  // first page of the range phase (convex/lessons.ts), however it was asked for.
  const visibleCursor = decodeCursor(args.cursor);
  const firstRangePage = !visibleCursor || (visibleCursor.kind === "visible" && (visibleCursor.phase ?? "range") === "range" && !visibleCursor.cursor);
  if (firstRangePage)
    visibleItems.push(...((await lessonWiresBetween(ctx, actor.schoolId, actor.accountId, args.from, args.to)) as unknown as typeof visibleItems));
  const unscheduledTasks = unscheduledPage.rows.flatMap((row) => {
    const wire = calendarReadModelWire(row);
    return wire ? [wire] : [];
  });
  const timezone =
    visiblePage.rows.find((item) => item.timezone && item.timezone !== "UTC")
      ?.timezone ?? "UTC";
  const lastUpdatedAt = visiblePage.rows.reduce(
    (latest, item) => Math.max(latest, item.updatedAt),
    integration?.lastSyncAt ?? 0,
  );
  const stale = outsideFreshness(integration);
  return {
    timezone,
    range: { from: args.from, to: args.to },
    items: visibleItems,
    scheduledWorkBlocks: visibleItems.filter(
      (item) => item.kind === "scheduled_work_block",
    ),
    // A school task with a plan comes once, with its plan.
    unscheduledTasks: [
      ...unscheduledTasks.filter((task) => !plannerPage.plans.some((plan) => plan.id === task.id)),
      ...plannerPage.plans,
    ],
    partialTimeItems: partialPage.rows.flatMap((row) => {
      const wire = calendarReadModelWire(row);
      return wire ? [wire] : [];
    }),
    targetedItems: targetItems,
    pagination: {
      visible: visiblePage.nextCursor,
      unscheduled: unscheduledPage.nextCursor,
      planner: plannerPage.nextCursor,
      partial: partialPage.nextCursor,
      migration: nextMigrationCursor,
      targetTitle: targetTitleCursor,
    },
    sourceState: !integration
      ? { kind: "not_connected" as const }
      : stale
        ? {
            kind: "stale" as const,
            updatedAt: integration.lastSyncAt ?? 0,
            reason: "School data is outside its freshness window.",
          }
        : { kind: "available" as const, updatedAt: integration.lastSyncAt },
    lastUpdatedAt: lastUpdatedAt || undefined,
    migration: {
      pageComplete: migrationPage.every(migration => migration.migrationStatus === "completed"),
      complete:
        nextMigrationCursor === null &&
        migrationPage.every(
          (migration) => migration.migrationStatus === "completed",
        ),
      completeKnown: nextMigrationCursor === null,
      partial: migrationPage.some(
        (migration) => migration.migrationStatus === "partial",
      ),
      migratedArtifacts: migrationPage.length,
      migratedEvents: migrationPage.reduce(
        (sum, item) => sum + item.migratedCount,
        0,
      ),
      skippedEvents: migrationPage.reduce(
        (sum, item) => sum + item.skippedCount,
        0,
      ),
    },
    ...(args.debug ? { readMetrics: metrics } : {}),
  };
}

export const createPersonalItem = mutation({
  args: {
    kind: v.union(
      v.literal("personal_event"),
      v.literal("task"),
      v.literal("milestone"),
      v.literal("reminder"),
    ),
    title: v.string(),
    notes: v.optional(v.string()),
    startAt: v.optional(v.number()),
    endAt: v.optional(v.number()),
    allDay: v.optional(v.boolean()),
    timezone: v.string(),
    linkedArtifactIds: v.optional(v.array(v.id("spectraArtifacts"))),
    actorKind: v.optional(v.union(v.literal("human"), v.literal("ai"))),
    idempotencyKey: v.optional(v.string()),
    /** Later occurrences of a repeating lesson, each its own event. */
    alsoAt: v.optional(v.array(v.object({ startAt: v.number(), endAt: v.optional(v.number()) }))),
    /** A plain calendar entry, not a task: an imported calendar's events. Lessons (alsoAt) are always plain. */
    plain: v.optional(v.boolean()),
    /** The workspace a new task belongs to. */
    workspaceId: v.optional(v.id("spectraWorkspaces")),
    /** Copied from another app: the same `id` again updates the item instead of adding another. */
    copiedFrom: v.optional(v.object({ app: v.string(), id: v.string() })),
  },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    if ((args.alsoAt?.length ?? 0) > 200) throw new Error("CALENDAR_SERIES_TOO_LONG: A series holds at most 200 events.");
    // A task's time is a moment (due then): it starts and ends together.
    if (
      args.startAt !== undefined &&
      args.endAt !== undefined &&
      (args.endAt < args.startAt || (args.endAt === args.startAt && args.kind !== "task"))
    )
      throw new Error("CALENDAR_TIME_INVALID: End must be after start.");
    if (args.copiedFrom && (!args.copiedFrom.id.trim() || args.alsoAt?.length))
      throw new Error("CALENDAR_COPY_INVALID: A copied item needs its own id, and can't repeat.");
    const sourceKey = args.copiedFrom ? copiedKey(args.copiedFrom.id) : undefined;
    const copiedFrom = args.copiedFrom
      ? { app: text(args.copiedFrom.app, 60) || "another app", at: Date.now(), title: text(args.title) || "Untitled item", ...(text(args.notes, 20_000) ? { notes: text(args.notes, 20_000) } : {}) }
      : undefined;
    const copied = sourceKey
      ? await ctx.db.query("calendarItems").withIndex("by_source_key", (q) => q.eq("ownerAccountId", actor.accountId).eq("sourceKey", sourceKey)).first()
      : null;
    if (copied && copiedFrom) {
      // Its time follows where it came from. Words the person has changed here since stay theirs.
      await ctx.db.patch(copied._id, {
        kind: args.kind,
        ...(copied.title === copied.copiedFrom?.title ? { title: copiedFrom.title } : {}),
        ...(args.notes !== undefined && copied.notes === copied.copiedFrom?.notes ? { notes: copiedFrom.notes } : {}),
        startAt: args.startAt,
        endAt: args.endAt,
        allDay: args.allDay === true,
        timezone: args.timezone,
        timePrecision: args.startAt === undefined ? "unknown" : "exact",
        ...(copied.status === "removed" || copied.status === "cancelled" ? { status: "active" as const } : {}),
        copiedFrom: { ...copiedFrom, notes: args.notes === undefined ? copied.copiedFrom?.notes : copiedFrom.notes },
        revision: copied.revision + 1,
        updatedAt: Date.now(),
      });
      return itemWire((await ctx.db.get(copied._id))!);
    }
    const idempotencyKey = args.idempotencyKey?.trim().slice(0, 240);
    if (args.idempotencyKey !== undefined && (!idempotencyKey || idempotencyKey.length < 8))
      throw new Error("CALENDAR_IDEMPOTENCY_KEY_INVALID: This Calendar request is invalid. Try again.");
    const previous = idempotencyKey ? await ctx.db.query("calendarItems")
      .withIndex("by_schedule_idempotency", (q) => q.eq("ownerAccountId", actor.accountId).eq("idempotencyKey", idempotencyKey)).unique() : null;
    // A replay of a task already made returns the same task; the key cannot make another.
    if (previous && isTaskProjection(previous)) {
      const span = args.startAt !== undefined && args.endAt !== undefined && args.endAt > args.startAt && args.allDay !== true;
      const same = previous.title === (text(args.title, 240) || "Untitled task") &&
        (span ? previous.startAt === args.startAt && previous.endAt === args.endAt : previous.endAt === args.startAt);
      if (!same) throw new Error("CALENDAR_IDEMPOTENCY_CONFLICT: This key was already used for another event.");
      if (previous.status === "removed") throw new Error("CALENDAR_IDEMPOTENCY_REPLAY_REMOVED: This event is no longer active.");
      return itemWire(previous);
    }
    // What a person adds is a row of its own (docs/workspace/04, "Tasks are items"): it never
    // becomes an artifact. "Make a plan for this" makes the Plan beside it when it needs one.
    if (previous) {
      const same = previous.kind === args.kind && previous.title === (text(args.title) || "Untitled item") &&
        previous.notes === (text(args.notes, 20_000) || undefined) && previous.startAt === args.startAt &&
        previous.endAt === args.endAt && previous.timezone === args.timezone && previous.allDay === (args.allDay === true) &&
        JSON.stringify(previous.linkedArtifactIds) === JSON.stringify(args.linkedArtifactIds ?? []);
      if (!same) throw new Error("CALENDAR_IDEMPOTENCY_CONFLICT: This key was already used for another event.");
      if (previous.status !== "active") throw new Error("CALENDAR_IDEMPOTENCY_REPLAY_REMOVED: This event is no longer active.");
      return itemWire(previous);
    }
    const now = Date.now();
    const itemId = await ctx.db.insert("calendarItems", {
      ownerAccountId: actor.accountId,
      schoolId: actor.schoolId,
      kind: args.kind,
      title: text(args.title) || "Untitled item",
      notes: text(args.notes, 20_000) || undefined,
      startAt: args.startAt,
      endAt: args.endAt,
      allDay: args.allDay === true,
      timezone: args.timezone,
      timePrecision: args.startAt === undefined ? "unknown" : "exact",
      status: "active",
      sourceLocked: false,
      linkedArtifactIds: args.linkedArtifactIds ?? [],
      revision: 1,
      createdBy: args.actorKind === "ai" ? "ai" : "human",
      idempotencyKey,
      createdAt: now,
      updatedAt: now,
      ...(args.plain ? { plain: true } : {}),
      ...(copiedFrom ? { sourceKey, copiedFrom } : {}),
      ...(args.alsoAt?.length ? { seriesId: crypto.randomUUID() } : {}),
    });
    const first = (await ctx.db.get(itemId))!;
    for (const occurrence of args.alsoAt ?? []) {
      if (occurrence.endAt !== undefined && occurrence.endAt <= occurrence.startAt)
        throw new Error("CALENDAR_TIME_INVALID: End must be after start.");
      const { _id, _creationTime, idempotencyKey: _key, ...rest } = first;
      await ctx.db.insert("calendarItems", { ...rest, startAt: occurrence.startAt, endAt: occurrence.endAt });
    }
    return itemWire(first);
  },
});

export const scheduleTask = mutation({
  args: {
    taskItemId: v.optional(v.id("calendarItems")),
    planArtifactId: v.optional(v.id("spectraArtifacts")),
    planTaskId: v.optional(v.string()),
    startAt: v.number(),
    endAt: v.number(),
    timezone: v.string(),
    actorKind: v.optional(v.union(v.literal("human"), v.literal("ai"))),
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    if (args.endAt <= args.startAt)
      throw new Error("CALENDAR_TIME_INVALID: End must be after start.");
    if (!args.taskItemId && !args.planArtifactId)
      throw new Error("CALENDAR_TASK_REQUIRED: Choose a task or plan to schedule.");
    const idempotencyKey = args.idempotencyKey?.trim().slice(0, 240);
    if (
      args.idempotencyKey !== undefined &&
      (!idempotencyKey || idempotencyKey.length < 8)
    )
      throw new Error("CALENDAR_IDEMPOTENCY_KEY_INVALID: This Calendar request is invalid. Try again.");
    const existingByKey = idempotencyKey
      ? await ctx.db.query("calendarItems")
          .withIndex("by_schedule_idempotency", q => q.eq("ownerAccountId", actor.accountId).eq("idempotencyKey", idempotencyKey))
          .unique()
      : null;
    if (existingByKey) return recoverScheduledBlock(ctx, actor, args, existingByKey);
    let plannerArtifact: Doc<"spectraArtifacts"> | null = null;
    let plannerTask: { id: string; title: string } | undefined;
    let taskItem = args.taskItemId ? await ctx.db.get(args.taskItemId) : null;
    const assertTaskAvailable = (task: Doc<"calendarItems"> | null) => {
      if (!task || task.ownerAccountId !== actor.accountId ||
        task.schoolId !== actor.schoolId || task.kind !== "task")
        throw new Error("CALENDAR_TASK_NOT_FOUND: This task is not on your Calendar any more. Refresh Calendar, then try again.");
      if (task.status !== "active") throw new Error("CALENDAR_TASK_UNAVAILABLE: This task is no longer active. Refresh Calendar to see its current state.");
    };
    if (args.taskItemId) assertTaskAvailable(taskItem);
    if (args.planTaskId && !args.planArtifactId)
      throw new Error("CALENDAR_PLAN_NOT_FOUND: This plan is not available any more. Refresh Calendar, then try again.");
    if (args.planArtifactId) {
      plannerArtifact = await ctx.db.get(args.planArtifactId);
      if (
        !plannerArtifact ||
        plannerArtifact.ownerAccountId !== actor.accountId ||
        (plannerArtifact.schoolId !== undefined && plannerArtifact.schoolId !== actor.schoolId) ||
        plannerArtifact.blueprintKey !== "planner_task" ||
        plannerArtifact.status !== "active"
      )
        throw new Error("CALENDAR_PLAN_NOT_FOUND: This plan is not available any more. Refresh Calendar, then try again.");
      const availableTasks = planTasks(plannerArtifact);
      const content = object(plannerArtifact.content);
      const legacySubtask = !Array.isArray(content.tasks) && Array.isArray(content.subtasks) &&
        content.subtasks.some(candidate => object(candidate).id === args.planTaskId);
      plannerTask =
        (args.planTaskId
          ? availableTasks.find((candidate) => candidate.id === args.planTaskId)
          : availableTasks.length === 1 ? availableTasks[0] : undefined) ??
        // Retain the historical visual-subtask alias only when that subtask
        // actually belongs to the single-root plan, never for arbitrary IDs.
        (legacySubtask && availableTasks.length === 1 ? availableTasks[0] : undefined);
      if (!plannerTask) throw new Error("CALENDAR_PLAN_TASK_NOT_FOUND: This step is no longer in the plan. Refresh Calendar, then try again.");
      const planRow = await ctx.db.query("calendarPlanTaskReadModels")
        .withIndex("by_plan_task", q => q.eq("planArtifactId", plannerArtifact!._id)
          .eq("taskId", plannerTask!.id)).unique();
      // Read models accelerate discovery; only the persisted source projection
      // may authorize the association between a planner and an imported task.
      const sourceRecordId = await sourceRecordForPlanner(ctx, plannerArtifact._id, actor.accountId);
      if (planRow && (planRow.ownerAccountId !== actor.accountId ||
        planRow.schoolId !== plannerArtifact.schoolId || planRow.sourceRecordId !== sourceRecordId))
        throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: This task's school record changed. Refresh school data, then try again.");
      const sourceRootRecordId = plannerTask.id === "task-1" ? sourceRecordId : undefined;
      if (sourceRootRecordId) {
        if (!planRow) throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: This task's school record changed. Refresh school data, then try again.");
        const sourceModel = await ctx.db.query("calendarItemReadModels")
          .withIndex("by_account_source_kind", q => q.eq("ownerAccountId", actor.accountId)
            .eq("sourceRecordId", sourceRootRecordId).eq("kind", "task")).unique();
        if (sourceModel) {
          const sourceTask = await ctx.db.get(sourceModel.itemId);
          assertTaskAvailable(sourceTask);
          if (sourceTask!.sourceRecordId !== sourceRootRecordId ||
            (taskItem && taskItem._id !== sourceTask!._id))
            throw new Error("CALENDAR_TASK_PLAN_MISMATCH: This plan belongs to a different task. Refresh Calendar, then try again.");
          taskItem = sourceTask;
        } else throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: This task's school record changed. Refresh school data, then try again.");
      }
      if (taskItem) {
        const linkedDirectly = taskItem.planArtifactId === plannerArtifact._id &&
          taskItem.planTaskId === plannerTask.id;
        const linkedBySource = Boolean(sourceRootRecordId && taskItem.sourceRecordId === sourceRootRecordId);
        if (!linkedDirectly && !linkedBySource)
          throw new Error("CALENDAR_TASK_PLAN_MISMATCH: This plan belongs to a different task. Refresh Calendar, then try again.");
      } else if (plannerTask.id === "task-1" && object(content.source).provider === "managebac") {
        throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: Refresh school data before scheduling this imported task.");
      }
    }
    const resolvedPlanTaskId = plannerTask?.id ?? args.planTaskId;
    const resolvedTaskItemId = taskItem?._id;
    let officialDeadlineItemId = taskItem?.officialDeadlineItemId;
    if (officialDeadlineItemId) {
      const official = await ctx.db.get(officialDeadlineItemId);
      if (!official || official.ownerAccountId !== actor.accountId ||
        official.schoolId !== actor.schoolId || official.kind !== "official_deadline" ||
        !official.sourceLocked || official.sourceRecordId !== taskItem?.sourceRecordId)
        throw new Error("CALENDAR_SOURCE_LINK_UNAVAILABLE: This task's school record changed. Refresh school data, then try again.");
      officialDeadlineItemId = official._id;
    }
    const title = taskItem?.title ?? plannerTask?.title ?? "Scheduled work";
    const now = Date.now();
    const itemId = await ctx.db.insert("calendarItems", {
      ownerAccountId: actor.accountId,
      schoolId: actor.schoolId,
      kind: "scheduled_work_block",
      title,
      startAt: args.startAt,
      endAt: args.endAt,
      allDay: false,
      timezone: args.timezone,
      timePrecision: "exact",
      status: "active",
      sourceLocked: false,
      taskItemId: resolvedTaskItemId,
      planArtifactId: args.planArtifactId,
      planTaskId: resolvedPlanTaskId,
      officialDeadlineItemId,
      linkedArtifactIds: args.planArtifactId ? [args.planArtifactId] : [],
      idempotencyKey,
      scheduleScope: idempotencyKey ? {
        requestTaskItemId: args.taskItemId,
        requestPlanTaskId: args.planTaskId,
        sourceRecordId: taskItem?.sourceRecordId,
      } : undefined,
      revision: 1,
      createdBy: args.actorKind ?? "human",
      createdAt: now,
      updatedAt: now,
    });
    return itemWire((await ctx.db.get(itemId))!);
  },
});

/**
 * What the owner may move or resize on their Calendar: their own work blocks
 * and the items they added (events, tasks, milestones, reminders). Official
 * and imported source items stay where their source put them.
 */
function isReschedulable(item: Doc<"calendarItems">) {
  return (
    item.kind === "scheduled_work_block" ||
    ((item.kind === "personal_event" ||
      item.kind === "task" ||
      item.kind === "milestone" ||
      item.kind === "reminder") &&
      !item.sourceLocked)
  );
}

export const moveWorkBlock = mutation({
  args: {
    itemId: v.id("calendarItems"),
    startAt: v.number(),
    // Without an end the block keeps its length.
    endAt: v.optional(v.number()),
    expectedRevision: v.number(),
  },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    const item = await ctx.db.get(args.itemId);
    if (
      !item ||
      item.ownerAccountId !== actor.accountId ||
      !isReschedulable(item)
    )
      throw new Error("CALENDAR_WORK_BLOCK_NOT_FOUND: This work block is not on your Calendar any more. Refresh Calendar.");
    if (item.revision !== args.expectedRevision)
      throw new Error(
        "CALENDAR_GESTURE_CONFLICT: Re-resolve the block before moving it.",
      );
    const endAt = args.endAt ?? (typeof item.startAt === "number" && typeof item.endAt === "number"
      ? args.startAt + (item.endAt - item.startAt)
      : args.startAt);
    // A task is due at a moment, so it may start and end together.
    if (endAt < args.startAt || (endAt === args.startAt && item.kind !== "task"))
      throw new Error("CALENDAR_TIME_INVALID: End must be after start.");
    if (isTaskProjection(item)) return itemWire(await patchTaskWork(ctx, item, taskTimePatch(item, args.startAt, endAt)));
    await ctx.db.patch(item._id, {
      startAt: args.startAt,
      endAt,
      revision: item.revision + 1,
      updatedAt: Date.now(),
    });
    return itemWire((await ctx.db.get(item._id))!);
  },
});

export const resizeWorkBlock = mutation({
  args: {
    itemId: v.id("calendarItems"),
    endAt: v.number(),
    expectedRevision: v.number(),
  },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    const item = await ctx.db.get(args.itemId);
    if (
      !item ||
      item.ownerAccountId !== actor.accountId ||
      !isReschedulable(item)
    )
      throw new Error("CALENDAR_WORK_BLOCK_NOT_FOUND: This work block is not on your Calendar any more. Refresh Calendar.");
    if (item.revision !== args.expectedRevision)
      throw new Error(
        "CALENDAR_GESTURE_CONFLICT: Re-resolve the block before resizing it.",
      );
    if (item.startAt === undefined || args.endAt <= item.startAt)
      throw new Error("CALENDAR_TIME_INVALID: End must be after start.");
    if (isTaskProjection(item)) return itemWire(await patchTaskWork(ctx, item, { startAt: item.startAt, dueAt: args.endAt, allDay: false }));
    await ctx.db.patch(item._id, {
      endAt: args.endAt,
      revision: item.revision + 1,
      updatedAt: Date.now(),
    });
    return itemWire((await ctx.db.get(item._id))!);
  },
});

/** Marks a work block done, or (`done: false`) takes the mark back. */
export const completeWorkBlock = mutation({
  args: {
    itemId: v.id("calendarItems"),
    expectedRevision: v.number(),
    done: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    const item = await ctx.db.get(args.itemId);
    if (
      !item ||
      item.ownerAccountId !== actor.accountId ||
      (item.kind !== "scheduled_work_block" && item.kind !== "task" && !isTaskProjection(item))
    )
      throw new Error("CALENDAR_WORK_BLOCK_NOT_FOUND: This work block is not on your Calendar any more. Refresh Calendar.");
    if (item.revision !== args.expectedRevision)
      throw new Error(
        "CALENDAR_GESTURE_CONFLICT: Re-resolve the block before completing it.",
      );
    if (item.status === "removed" || item.status === "cancelled")
      throw new Error("CALENDAR_WORK_BLOCK_UNAVAILABLE: This work block was removed or cancelled, so it cannot be completed.");
    if (isTaskProjection(item)) return itemWire(await patchTaskWork(ctx, item, { status: args.done === false ? "todo" : "done" }));
    await ctx.db.patch(item._id, {
      status: args.done === false ? "active" : "completed",
      completedAt: args.done === false ? undefined : Date.now(),
      revision: item.revision + 1,
      updatedAt: Date.now(),
    });
    return itemWire((await ctx.db.get(item._id))!);
  },
});

export const removePersonalItem = mutation({
  args: { itemId: v.id("calendarItems"), andFollowing: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    const item = await ctx.db.get(args.itemId);
    if (!item || item.ownerAccountId !== actor.accountId)
      throw new Error("CALENDAR_ITEM_NOT_FOUND: This item is not on your Calendar any more. Refresh Calendar.");
    if (item.sourceLocked)
      throw new Error(
        "CALENDAR_SOURCE_LOCKED: Official source records cannot be removed here.",
      );
    if (isTaskProjection(item)) {
      await trashTaskWork(ctx, item);
      return { itemId: item._id };
    }
    await ctx.db.patch(item._id, {
      status: "removed",
      revision: item.revision + 1,
      updatedAt: Date.now(),
    });
    if (args.andFollowing && item.seriesId) {
      const rest = await ctx.db.query("calendarItems")
        .withIndex("by_account_series", (q) => q.eq("ownerAccountId", actor.accountId).eq("seriesId", item.seriesId))
        .take(400);
      for (const other of rest)
        if (other.status === "active" && (other.startAt ?? 0) >= (item.startAt ?? 0))
          await ctx.db.patch(other._id, { status: "removed", revision: other.revision + 1, updatedAt: Date.now() });
    }
    return { itemId: item._id };
  },
});

export const ensureLegacyMigration = mutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    const page = await ctx.db
      .query("spectraArtifacts")
      .withIndex("by_account_blueprint", (q) =>
        q.eq("ownerAccountId", actor.accountId).eq("blueprintKey", "timetable"),
      )
      .paginate({
        cursor: args.cursor ?? null,
        numItems: Math.min(25, Math.max(1, Math.floor(args.limit ?? 10))),
      });
    let migratedArtifacts = 0;
    let migratedEvents = 0;
    let skippedEvents = 0;
    for (const artifact of page.page) {
      const prior = await ctx.db
        .query("calendarMigrations")
        .withIndex("by_legacy_artifact", (q) =>
          q.eq("legacyArtifactId", artifact._id),
        )
        .unique();
      if (
        prior &&
        prior.version >= 1 &&
        (prior.status === "completed" || prior.status === "partial")
      )
        continue;
      const startedAt = Date.now();
      const migrationId =
        prior?._id ??
        (await ctx.db.insert("calendarMigrations", {
          ownerAccountId: actor.accountId,
          schoolId: actor.schoolId,
          legacyArtifactId: artifact._id,
          version: 1,
          status: "running",
          migratedCount: 0,
          skippedCount: 0,
          eventOffset: 0,
          startedAt,
          updatedAt: startedAt,
        }));
      const content = object(artifact.content);
      const events = Array.isArray(content.events) ? content.events : [];
      const eventOffset = Math.max(0, prior?.eventOffset ?? 0);
      const eventEnd = Math.min(events.length, eventOffset + 100);
      let migrated = 0;
      let skipped = 0;
      for (let index = eventOffset; index < eventEnd; index += 1) {
        const event = object(events[index]);
        const legacyEventId = text(event.id, 180) || `event-${index + 1}`;
        const existing = await ctx.db
          .query("calendarItems")
          .withIndex("by_legacy_event", (q) =>
            q
              .eq("legacyArtifactId", artifact._id)
              .eq("legacyEventId", legacyEventId),
          )
          .unique();
        if (existing) continue;
        const startAt =
          typeof event.start === "string"
            ? Date.parse(event.start)
            : Number(event.start);
        const endAt =
          typeof event.end === "string"
            ? Date.parse(event.end)
            : Number(event.end);
        if (
          !Number.isFinite(startAt) ||
          !Number.isFinite(endAt) ||
          endAt <= startAt
        ) {
          skipped += 1;
          continue;
        }
        const locked =
          event.locked === true || typeof event.sourceRef === "string";
        const now = Date.now();
        await ctx.db.insert("calendarItems", {
          ownerAccountId: actor.accountId,
          schoolId: actor.schoolId,
          kind: locked ? "official_event" : "personal_event",
          title: text(event.title) || "Imported Calendar event",
          notes: text(event.notes, 20_000) || undefined,
          startAt,
          endAt,
          allDay: event.allDay === true,
          timezone:
            text(event.timezone, 100) || text(content.timezone, 100) || "UTC",
          timePrecision: "exact",
          status: event.status === "cancelled" ? "cancelled" : "active",
          sourceLocked: locked,
          sourceProvider: locked ? "legacy_timetable" : undefined,
          sourceKey: locked
            ? `legacy:${artifact._id}:${legacyEventId}`
            : undefined,
          sourceUrl:
            typeof event.sourceRef === "string" ? event.sourceRef : undefined,
          sourceCapabilityState: locked ? "available" : undefined,
          location: text(event.location, 300) || undefined,
          taskItemId: undefined,
          linkedArtifactIds: Array.isArray(event.artifactIds)
            ? event.artifactIds.flatMap((id) => {
                const normalized = ctx.db.normalizeId(
                  "spectraArtifacts",
                  String(id),
                );
                return normalized ? [normalized] : [];
              })
            : [],
          recurrence: text(event.recurrence, 500) || undefined,
          legacyArtifactId: artifact._id,
          legacyEventId,
          revision: 1,
          createdBy: "migration",
          createdAt: now,
          updatedAt: now,
        });
        migrated += 1;
      }
      const complete = eventEnd >= events.length;
      const totalMigrated = (prior?.migratedCount ?? 0) + migrated;
      const totalSkipped = (prior?.skippedCount ?? 0) + skipped;
      await ctx.db.patch(migrationId, {
        status: complete ? (totalSkipped ? "partial" : "completed") : "running",
        migratedCount: totalMigrated,
        skippedCount: totalSkipped,
        eventOffset: eventEnd,
        completedAt: complete ? Date.now() : undefined,
        updatedAt: Date.now(),
      });
      await syncCalendarMigrationReadModel(ctx, {
        ...artifact,
        updatedAt: Math.max(artifact.updatedAt, Date.now()),
      });
      if (complete) {
        const tags = new Set(artifact.tags ?? []);
        tags.add("calendar-migrated");
        await ctx.db.patch(artifact._id, {
          tags: [...tags],
          updatedAt: Date.now(),
        });
        migratedArtifacts += 1;
      }
      migratedEvents += migrated;
      skippedEvents += skipped;
      if (!complete)
        return {
          migratedArtifacts,
          migratedEvents,
          skippedEvents,
          cursor: args.cursor ?? null,
          done: false,
        };
    }
    return {
      migratedArtifacts,
      migratedEvents,
      skippedEvents,
      cursor: page.isDone ? null : page.continueCursor,
      done: page.isDone,
    };
  },
});

/** Bounded repair for calendar rows created before the compact read models. */
export const backfillItemReadModels = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const metrics = createCalendarReadMetrics();
    const page = await ctx.db.query("calendarItems").paginate({
      cursor: args.cursor,
      // Each repair can delete and recreate 370 day buckets. Ten items keep
      // worst-case read/write fanout below a single transaction's limits.
      numItems: Math.min(10, Math.max(1, Math.floor(args.limit ?? 10))),
      maximumBytesRead: 2_000_000,
    });
    for (const item of page.page)
      await upsertCalendarItemReadModel(ctx, item, metrics, {
        repairRangeBuckets: true,
      });
    return {
      processed: page.page.length,
      cursor: page.isDone ? null : page.continueCursor,
      done: page.isDone,
      readMetrics: metrics,
    };
  },
});

/** Bounded repair for planner task and legacy timetable metadata rows. */
export const backfillArtifactReadModels = internalMutation({
  args: {
    cursor: v.union(v.string(), v.null()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("spectraArtifacts").paginate({
      cursor: args.cursor,
      numItems: Math.min(50, Math.max(1, Math.floor(args.limit ?? 25))),
    });
    for (const artifact of page.page) {
      if (artifact.blueprintKey === "planner_task")
        await syncPlannerTaskReadModels(ctx, artifact);
      if (artifact.blueprintKey === "timetable")
        await syncCalendarMigrationReadModel(ctx, artifact);
    }
    return {
      processed: page.page.length,
      cursor: page.isDone ? null : page.continueCursor,
      done: page.isDone,
    };
  },
});

/**
 * Something added to the calendar before everything there was a task: made
 * into its task now, when it is first opened, so it opens like the rest.
 * Lessons (a repeating series) and school entries stay as they are.
 */
/** A row the person added themselves, and may change: not a school record, an import, a lesson or a task work. */
async function ownRow(ctx: MutationCtx, accountId: Id<"accounts">, itemId: Id<"calendarItems">) {
  const item = await ctx.db.get(itemId);
  if (!item || item.ownerAccountId !== accountId || item.status === "removed")
    throw new Error("CALENDAR_ITEM_NOT_FOUND: This item is not on your Calendar any more. Refresh Calendar.");
  if (item.sourceLocked || item.sourceProvider || item.plain || isTaskProjection(item))
    throw new Error("CALENDAR_SOURCE_LOCKED: This one is changed where it comes from.");
  return item;
}

/** Changes the title, notes or linked artifacts of an event or task the person added. */
export const editPersonalItem = mutation({
  args: {
    itemId: v.id("calendarItems"),
    title: v.optional(v.string()),
    notes: v.optional(v.string()),
    linkedArtifactIds: v.optional(v.array(v.id("spectraArtifacts"))),
  },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    const item = await ownRow(ctx, actor.accountId, args.itemId);
    const patch: Partial<Doc<"calendarItems">> = {};
    if (args.title !== undefined) patch.title = text(args.title) || item.title;
    if (args.notes !== undefined) patch.notes = text(args.notes, 20_000) || undefined;
    if (args.linkedArtifactIds !== undefined) {
      const ids = [...new Set(args.linkedArtifactIds)].slice(0, 50);
      // Links point at work that is still there.
      for (const id of ids) {
        const artifact = await ctx.db.get(id);
        if (!artifact || artifact.status === "deleted" || artifact.deletionRequestedAt !== undefined)
          throw new Error("CALENDAR_LINK_NOT_FOUND: That artifact isn't there any more.");
      }
      patch.linkedArtifactIds = ids;
    }
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).some((key) => JSON.stringify(patch[key]) !== JSON.stringify(item[key]));
    if (!changed) return itemWire(item);
    await ctx.db.patch(item._id, { ...patch, revision: item.revision + 1, updatedAt: Date.now() });
    return itemWire((await ctx.db.get(item._id))!);
  },
});

/**
 * "Make a plan for this" on an event or task the person added: a Plan named
 * for it, linked from it, opened in the Side. Asked again, the same plan.
 */
export const makePlanFor = mutation({
  args: { itemId: v.id("calendarItems") },
  handler: async (ctx, args) => {
    const actor = await actorOrThrow(ctx);
    const item = await ownRow(ctx, actor.accountId, args.itemId);
    const name = taskPlanName(item.title);
    for (const id of item.linkedArtifactIds) {
      const linked = await ctx.db.get(id);
      if (linked && linked.ownerAccountId === actor.accountId && linked.status === "active" && linked.title === name) return { artifactId: linked._id };
    }
    // No day of its own: the plan sits in the Library, and the task stays the one on the calendar.
    const { artifactId } = await createTaskWork(ctx, actor, {
      title: name,
      notes: item.notes,
      timezone: item.timezone,
      createdBy: "human",
    });
    await ctx.db.patch(item._id, {
      linkedArtifactIds: [artifactId, ...item.linkedArtifactIds].slice(0, 50),
      revision: item.revision + 1,
      updatedAt: Date.now(),
    });
    return { artifactId };
  },
});

// ------------------------------------------------------------------ the Tasks page

/** A person's tasks list holds at most this many rows. */
export const TASK_LIST_CAP = 600;
const TASK_DONE_KEEP_MS = 30 * 86_400_000;

/**
 * The Tasks page (docs/workspace/04, "Tasks"): Spectra's own tasks and the
 * school's, undone ones and those done in the last 30 days. A school task's
 * due date lives on its deadline row, read here. Outside lists come from
 * `calendarLayers.tasks`.
 */
export const taskList = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return [];
    const rows = await ctx.db
      .query("calendarItems")
      .withIndex("by_account_kind", (q) => q.eq("ownerAccountId", actor.accountId).eq("kind", "task"))
      .take(TASK_LIST_CAP);
    const since = Date.now() - TASK_DONE_KEEP_MS;
    const kept = rows.filter((row) => row.status === "active" || (row.status === "completed" && (row.completedAt ?? row.updatedAt) >= since));
    return Promise.all(
      kept.map(async (row) => {
        const deadline = row.startAt === undefined && row.officialDeadlineItemId ? await ctx.db.get(row.officialDeadlineItemId) : null;
        const dueAt = row.startAt ?? deadline?.endAt ?? deadline?.startAt;
        // A school task's class is on its school record. The school stops
        // listing a task some time after it is due; then it can't be opened there.
        const record = row.status === "active" && row.sourceRecordId ? await ctx.db.get(row.sourceRecordId) : null;
        const classId = row.classId ?? record?.providerClassId;
        return {
          ...itemWire(row),
          ...(classId ? { classId } : {}),
          ...(row.sourceRecordId && row.status === "active" && !record ? { schoolGone: true } : {}),
          // ManageBac moved it to its past tasks: School stops calling it late, and so does this list.
          ...(record && record.syncKind === "past_tasks" ? { schoolPast: true } : {}),
          createdAt: row.createdAt,
          ...(dueAt !== undefined ? { dueAt } : {}),
          ...(deadline ? { dueAllDay: deadline.allDay } : {}),
          ...(row.completedAt ? { completedAt: row.completedAt } : {}),
        };
      }),
    );
  },
});
