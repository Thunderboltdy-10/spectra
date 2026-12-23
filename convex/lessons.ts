import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { classIdentity } from "../shared/class-identity";
import {
  cycleDayOn,
  cycleWeekLabel,
  cycleWeeks,
  daysOffFromEvents,
  dayKey,
  expandLessons,
  schoolDays,
  type Lesson,
  type SchoolCalendar,
  type TimetableSlot,
} from "../shared/school-days";

/*
 * Lessons (docs/workspace/04-calendar-tasks.md, "Lessons and the Week 1 /
 * Week 2 rhythm"). ManageBac's timetable names a cycle day and a period, never
 * a date. Lessons are worked out when they are read, from the timetable, the
 * school's period times and its school days (`schoolDays`: terms, days off,
 * the break rule and "This week is Week 2"), with the one shared expander the
 * page, Home, reminders and the AI all use. No lesson is stored per date.
 */

const DAY = 86_400_000;
type Ctx = QueryCtx | MutationCtx;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const text = (value: unknown, max = 300) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const isoDay = (value: unknown) => {
  const day = typeof value === "string" ? value.slice(0, 10) : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
};

/** The school year holding `at`, from the timetable's own year dates; Aug–Jul when it names none. */
function yearAround(at: number, records: readonly Doc<"externalRecords">[]) {
  const today = dayKey(at);
  let latest: { startsOn: string; endsOn: string | undefined } | undefined;
  for (const row of records) {
    const normalized = record(row.normalized);
    const startsOn = isoDay(normalized.academicYearStartsOn);
    const endsOn = isoDay(normalized.academicYearEndsOn);
    if (startsOn && endsOn && startsOn <= today && today <= endsOn) return { startsOn, endsOn };
    if (startsOn && (!latest || startsOn > latest.startsOn)) latest = { startsOn, endsOn };
  }
  // No year holds the day (a summer gap): the newest year the timetable names.
  if (latest) return { startsOn: latest.startsOn, endsOn: latest.endsOn ?? dayKey(Date.parse(`${latest.startsOn}T00:00:00Z`) + 365 * DAY) };
  const date = new Date(at);
  const year = date.getUTCMonth() >= 7 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
  return { startsOn: `${year}-08-01`, endsOn: `${year + 1}-07-31` };
}

/** A person's timetable: their slots with class names, the school's period times and its school days. */
export async function readTimetable(ctx: Ctx, schoolId: Id<"schools">, accountId: Id<"accounts">, at = Date.now()) {
  const [records, classes, periods, choices] = await Promise.all([
    ctx.db.query("externalRecords").withIndex("by_account_type", (q) => q.eq("mappedAccountId", accountId).eq("recordType", "timetable")).take(600),
    ctx.db.query("externalRecords").withIndex("by_account_type", (q) => q.eq("mappedAccountId", accountId).eq("recordType", "class")).take(300),
    ctx.db.query("calendarPeriodMaps").withIndex("by_school_updated", (q) => q.eq("schoolId", schoolId)).take(100),
    ctx.db.query("managebacClassSelections").withIndex("by_account_integration", (q) => q.eq("accountId", accountId)).take(300),
  ]);
  // Only the classes the person chose in School; before they chose any, every class.
  const chosen = new Set(choices.filter((row) => row.selected && row.schoolId === schoolId).map((row) => row.providerClassId));
  const kept = records.filter(
    (row) => !row.tombstone && row.schoolId === schoolId && (!choices.length || !row.providerClassId || chosen.has(row.providerClassId)),
  );
  // One school year only: ManageBac also returns past years' slots for the same
  // classes, which would double-book this year's periods.
  const year = yearAround(at, kept);
  const live = kept.filter((row) => {
    const startsOn = isoDay(record(row.normalized).academicYearStartsOn);
    return !startsOn || startsOn === year.startsOn;
  });
  const names = new Map<string, string>();
  for (const row of classes) {
    const name = text(record(row.normalized).name ?? record(row.normalized).title, 180);
    if (row.providerClassId && name && !names.has(row.providerClassId))
      names.set(row.providerClassId, classIdentity({ providerClassId: row.providerClassId, title: name }).name);
  }
  const slots: TimetableSlot[] = [];
  // A class synced twice is still one lesson in that period.
  const seen = new Set<string>();
  for (const row of live) {
    const normalized = record(row.normalized);
    const cycleDay = Number(normalized.day);
    const periodKey = text(String(normalized.periodKey ?? normalized.period ?? ""), 120);
    if (!Number.isInteger(cycleDay) || cycleDay < 1 || !periodKey) continue;
    const once = `${cycleDay}|${periodKey}|${row.providerClassId ?? text(normalized.title, 180)}`;
    if (seen.has(once)) continue;
    seen.add(once);
    slots.push({
      id: String(row._id),
      cycleDay,
      periodKey,
      title: (row.providerClassId && names.get(row.providerClassId)) || "Class",
      ...(row.providerClassId ? { classId: row.providerClassId } : {}),
      ...(text(normalized.location) ? { location: text(normalized.location) } : {}),
    });
  }
  const stored = await ctx.db
    .query("schoolDays")
    .withIndex("by_school_year", (q) => q.eq("schoolId", schoolId).eq("yearStartsOn", year.startsOn))
    .unique();
  // The longest cycle the timetable names (a two-week rotation is days 1 to 10).
  const cycleLength = stored?.cycleLength ?? Math.max(5, ...slots.map((slot) => slot.cycleDay));
  const calendar: SchoolCalendar = {
    yearStartsOn: year.startsOn,
    yearEndsOn: stored?.yearEndsOn ?? year.endsOn,
    terms: stored?.terms ?? [],
    daysOff: stored?.daysOff ?? [],
    cycleLength,
    breakRule: stored?.breakRule ?? "continue",
    corrections: stored?.corrections ?? [],
  };
  return {
    slots,
    periods: periods.map((period) => ({
      periodKey: period.periodKey, label: period.label, startMinutes: period.startMinutes, endMinutes: period.endMinutes,
      timezone: period.timezone, weekdays: period.weekdays,
    })),
    calendar,
    stored,
  };
}

/** Lessons in a range, for the calendar overview, Home, reminders, the brief and the AI. */
export async function lessonsBetween(ctx: Ctx, schoolId: Id<"schools">, accountId: Id<"accounts">, from: number, to: number) {
  const timetable = await readTimetable(ctx, schoolId, accountId, from);
  if (!timetable.slots.length || !timetable.periods.length) return [];
  const days = schoolDays(timetable.calendar);
  return expandLessons({ days, slots: timetable.slots, periods: timetable.periods, from, to: Math.min(to, from + 62 * DAY) });
}

/** A lesson as the calendar shows any other item: read-only, from the school. */
export function lessonWire(lesson: Lesson, workIds: readonly string[] = []) {
  return {
    id: `lesson:${lesson.key}`,
    seriesId: `lessons:${lesson.slotId}`,
    kind: "official_event" as const,
    title: lesson.title,
    notes: undefined as string | undefined,
    startAt: lesson.startAt as number | undefined,
    endAt: lesson.endAt as number | undefined,
    allDay: false,
    timezone: lesson.timezone,
    timePrecision: "verified_period" as const,
    status: "active" as const,
    sourceLocked: true,
    source: { provider: "managebac", recordId: lesson.slotId, url: undefined, freshAt: undefined, state: { kind: "available" as const, updatedAt: undefined } },
    location: lesson.location,
    teacher: undefined as string | undefined,
    classId: lesson.classId,
    planArtifactId: undefined,
    planTaskId: undefined,
    taskItemId: undefined,
    officialDeadlineItemId: undefined,
    linkedWorkIds: [...workIds],
    revision: 0,
    cycleDay: lesson.cycleDay,
    periodKey: lesson.periodKey,
    periodLabel: lesson.periodLabel,
  };
}

/** Lessons in range with anything attached to them (`outsideItemLinks`, key "lesson:<slot>:<date>"). */
export async function lessonWiresBetween(ctx: Ctx, schoolId: Id<"schools">, accountId: Id<"accounts">, from: number, to: number) {
  const lessons = await lessonsBetween(ctx, schoolId, accountId, from, to);
  if (!lessons.length) return [];
  const links = await ctx.db
    .query("outsideItemLinks")
    .withIndex("by_account_key", (q) => q.eq("accountId", accountId).gte("key", "lesson:").lt("key", "lesson;"))
    .take(300);
  const work = new Map(links.map((row) => [row.key, row.workIds.map(String)]));
  return lessons.map((lesson) => lessonWire(lesson, work.get(`lesson:${lesson.key}`)));
}

/** The cycle week for a date, for the quiet "Week 2" label on the Timetable and Home. */
export const week = query({
  args: { date: v.optional(v.string()) },
  handler: async (ctx, { date }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) return null;
    const timetable = await readTimetable(ctx, actor.schoolId, actor.accountId);
    if (!timetable.slots.length) return null;
    const days = schoolDays(timetable.calendar);
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : dayKey(Date.now());
    // Weekends and days off show the week of the coming school day.
    const coming = days.find((entry) => entry.date >= day);
    const cycleDay = cycleDayOn(days, day) ?? coming?.cycleDay;
    return {
      label: cycleWeekLabel(cycleDay, timetable.calendar.cycleLength) ?? null,
      cycleDay: cycleDay ?? null,
      cycleLength: timetable.calendar.cycleLength,
      schoolDay: cycleDayOn(days, day) !== undefined,
    };
  },
});

// -------------------------------------------------------- School admin › days

/** The school's cycle from its timetable, for an admin who has no lessons of their own. */
async function schoolCycleLength(ctx: Ctx, schoolId: Id<"schools">) {
  const integration = await ctx.db.query("schoolIntegrations").withIndex("by_school_provider", (q) => q.eq("schoolId", schoolId).eq("provider", "managebac")).unique();
  if (!integration) return undefined;
  const rows = await ctx.db.query("externalRecords").withIndex("by_integration_type", (q) => q.eq("integrationId", integration._id).eq("recordType", "timetable")).take(200);
  const days = rows.map((row) => Number(record(row.normalized).day)).filter((day) => Number.isInteger(day) && day >= 1);
  return days.length ? Math.max(5, ...days) : undefined;
}

async function adminOrThrow(ctx: Ctx) {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor || actor.schoolRole !== "school_admin") throw new Error("SCHOOL_ADMIN_REQUIRED: Only your school's admin can change school days.");
  return actor;
}

/** The school days card in School admin › ManageBac: what Spectra counts now, and what the admin set. */
export const schoolYear = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor || actor.schoolRole !== "school_admin") return null;
    const timetable = await readTimetable(ctx, actor.schoolId, actor.accountId);
    if (!timetable.slots.length) timetable.calendar.cycleLength = (await schoolCycleLength(ctx, actor.schoolId)) ?? timetable.calendar.cycleLength;
    const stored = timetable.stored ?? await ctx.db.query("schoolDays").withIndex("by_school_year", (q) => q.eq("schoolId", actor.schoolId)).order("desc").first();
    const calendar = stored
      ? { ...timetable.calendar, yearStartsOn: stored.yearStartsOn, yearEndsOn: stored.yearEndsOn, terms: stored.terms, daysOff: stored.daysOff, cycleLength: stored.cycleLength, breakRule: stored.breakRule, corrections: stored.corrections }
      : timetable.calendar;
    const days = schoolDays(calendar);
    const today = dayKey(Date.now());
    const coming = days.find((entry) => entry.date >= today);
    return {
      yearStartsOn: calendar.yearStartsOn,
      yearEndsOn: calendar.yearEndsOn,
      terms: [...(calendar.terms ?? [])],
      daysOff: stored?.daysOff ?? [],
      cycleLength: calendar.cycleLength,
      breakRule: calendar.breakRule ?? "continue",
      thisWeek: cycleWeekLabel(cycleDayOn(days, today) ?? coming?.cycleDay, calendar.cycleLength) ?? null,
      corrected: (stored?.corrections ?? []).at(-1) ?? null,
      saved: Boolean(stored),
    };
  },
});

async function yearRow(ctx: MutationCtx, schoolId: Id<"schools">, accountId: Id<"accounts">) {
  const timetable = await readTimetable(ctx, schoolId, accountId);
  if (timetable.stored) return timetable.stored;
  const at = Date.now();
  const id = await ctx.db.insert("schoolDays", {
    schoolId,
    yearStartsOn: timetable.calendar.yearStartsOn,
    yearEndsOn: timetable.calendar.yearEndsOn,
    terms: [],
    daysOff: [],
    cycleLength: timetable.slots.length ? timetable.calendar.cycleLength : ((await schoolCycleLength(ctx, schoolId)) ?? timetable.calendar.cycleLength),
    breakRule: "continue",
    corrections: [],
    readAt: at,
    updatedAt: at,
  });
  return (await ctx.db.get(id))!;
}

const dayRange = v.object({ startsOn: v.string(), endsOn: v.optional(v.string()), name: v.optional(v.string()) });

function checkDays(ranges: ReadonlyArray<{ startsOn: string; endsOn?: string }>) {
  for (const range of ranges) {
    if (!isoDay(range.startsOn) || (range.endsOn !== undefined && !isoDay(range.endsOn)) || (range.endsOn && range.endsOn < range.startsOn))
      throw new Error("SCHOOL_DAYS_INVALID: Each range needs a start date on or before its end.");
  }
}

/** Terms, days off and the break rule, from School admin. Every lesson after it moves at once. */
export const setSchoolDays = mutation({
  args: {
    terms: v.optional(v.array(v.object({ startsOn: v.string(), endsOn: v.string() }))),
    daysOff: v.optional(v.array(dayRange)),
    breakRule: v.optional(v.union(v.literal("continue"), v.literal("restart"))),
    cycleLength: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const actor = await adminOrThrow(ctx);
    const row = await yearRow(ctx, actor.schoolId, actor.accountId);
    if (args.terms) checkDays(args.terms);
    if (args.daysOff) checkDays(args.daysOff);
    if (args.cycleLength !== undefined && (!Number.isInteger(args.cycleLength) || args.cycleLength < 1 || args.cycleLength > 20))
      throw new Error("SCHOOL_DAYS_INVALID: A cycle is 1 to 20 days.");
    await ctx.db.patch(row._id, {
      ...(args.terms ? { terms: [...args.terms].sort((a, b) => a.startsOn.localeCompare(b.startsOn)).slice(0, 8) } : {}),
      ...(args.daysOff
        ? {
            daysOff: [
              ...row.daysOff.filter((day) => day.from === "calendar"),
              ...args.daysOff.slice(0, 80).map((day) => ({ ...day, from: "admin" as const })),
            ],
          }
        : {}),
      ...(args.breakRule ? { breakRule: args.breakRule } : {}),
      ...(args.cycleLength ? { cycleLength: args.cycleLength } : {}),
      updatedAt: Date.now(),
    });
  },
});

/** "This week is Week 2": everything from this week on counts from there. */
export const correctWeek = mutation({
  args: { week: v.number(), weekOf: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await adminOrThrow(ctx);
    const row = await yearRow(ctx, actor.schoolId, actor.accountId);
    const weeks = cycleWeeks(row.cycleLength);
    if (!Number.isInteger(args.week) || args.week < 1 || args.week > weeks) throw new Error(`SCHOOL_DAYS_INVALID: Pick a week from 1 to ${weeks}.`);
    const weekOf = isoDay(args.weekOf) ?? dayKey(Date.now());
    const corrections = [...row.corrections.filter((entry) => entry.weekOf !== weekOf), { weekOf, week: args.week, at: Date.now() }]
      .sort((a, b) => a.weekOf.localeCompare(b.weekOf))
      .slice(-12);
    await ctx.db.patch(row._id, { corrections, updatedAt: Date.now() });
  },
});

/** Holidays in the school's calendar links become days off (from: "calendar"); the admin's own stay. */
export async function refreshCalendarDaysOff(ctx: MutationCtx, schoolId: Id<"schools">) {
  const layers = await ctx.db.query("calendarLayers").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).take(20);
  const events: Array<{ title: string; allDay: boolean; startAt: number; endAt: number }> = [];
  for (const layer of layers) {
    const rows = await ctx.db.query("outsideItems").withIndex("by_layer_provider", (q) => q.eq("layerId", layer._id)).take(2_000);
    for (const row of rows)
      if (row.allDay && row.startAt !== undefined && row.endAt !== undefined && !row.repeats)
        events.push({ title: row.title, allDay: true, startAt: row.startAt, endAt: row.endAt });
  }
  const found = daysOffFromEvents(events);
  const rows = await ctx.db.query("schoolDays").withIndex("by_school_year", (q) => q.eq("schoolId", schoolId)).order("desc").take(2);
  for (const row of rows) {
    const inYear = found.filter((day) => day.startsOn <= row.yearEndsOn && (day.endsOn ?? day.startsOn) >= row.yearStartsOn);
    const next = [...row.daysOff.filter((day) => day.from === "admin"), ...inYear.map((day) => ({ ...day, from: "calendar" as const }))];
    if (JSON.stringify(next) !== JSON.stringify(row.daysOff)) await ctx.db.patch(row._id, { daysOff: next, readAt: Date.now(), updatedAt: Date.now() });
  }
}

// ------------------------------------------------- retiring per-date lesson rows

/**
 * Lessons were stored per date until the expander (04). Each slot's rows go,
 * and anything attached to one moves to its lesson key, so a note on Tuesday's
 * Physics stays on Tuesday's Physics.
 */
export async function retireLessonRows(ctx: MutationCtx, slotId: Id<"externalRecords">) {
  const rows = await ctx.db.query("calendarItems").withIndex("by_source_record", (q) => q.eq("sourceRecordId", slotId)).take(200);
  let removed = 0;
  for (const row of rows) {
    if (row.seriesId !== `lessons:${slotId}`) continue;
    const date = row.sourceKey?.match(/:(\d{4}-\d{2}-\d{2})(?::official_event)?$/)?.[1];
    if (date && (row.linkedArtifactIds.length || row.notes)) {
      const key = `lesson:${slotId}:${date}`;
      const known = await ctx.db.query("outsideItemLinks").withIndex("by_account_key", (q) => q.eq("accountId", row.ownerAccountId).eq("key", key)).first();
      const at = Date.now();
      if (known)
        await ctx.db.patch(known._id, { workIds: [...new Set([...known.workIds, ...row.linkedArtifactIds])].slice(0, 40), updatedAt: at });
      else
        await ctx.db.insert("outsideItemLinks", { accountId: row.ownerAccountId, key, title: row.title, workIds: row.linkedArtifactIds.slice(0, 40), createdAt: at, updatedAt: at });
    }
    await ctx.db.delete(row._id);
    removed += 1;
  }
  // A full page with nothing of the old kind in it has nothing more to give; asking again would never end.
  return { removed, more: rows.length === 200 && removed > 0 };
}

/** One pass over every timetable slot: their stored lessons go. Run once after deploy; safe to repeat. */
export const retireAllLessonRows = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }): Promise<{ removed: number; done: boolean }> => {
    const page = await ctx.db
      .query("externalRecords")
      .withIndex("by_type_expiry", (q) => q.eq("recordType", "timetable"))
      .paginate({ cursor: cursor ?? null, numItems: 25 });
    let removed = 0;
    let again = false;
    for (const slot of page.page) {
      const result = await retireLessonRows(ctx, slot._id);
      removed += result.removed;
      again ||= result.more;
    }
    if (again) {
      await ctx.scheduler.runAfter(0, internal.lessons.retireAllLessonRows, { cursor: cursor ?? null });
      return { removed, done: false };
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.lessons.retireAllLessonRows, { cursor: page.continueCursor });
    return { removed, done: page.isDone };
  },
});

