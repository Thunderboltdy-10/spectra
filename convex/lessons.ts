import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { query } from "./functions";
import { internalMutation } from "./orgNodeMutation";
import { getAuthenticatedActor } from "./identityShared";
import { isoDay, lessonsBetween, readTimetable, record, text, type Ctx } from "./lessonsShared";
import {
  cycleDayOn,
  cycleWeekLabel,
  dayKey,
  packSchoolDays,
  type Lesson,
  type SchoolDay,
} from "../shared/school-days";

/*
 * Lessons (docs/workspace/04-calendar-tasks.md, "Lessons and the Week 1 /
 * Week 2 rhythm"). ManageBac's timetable names a cycle day and a period, never
 * a date; its calendar names each date with school and that date's cycle day.
 * Lessons are worked out from the two when they are read, with the one shared
 * expander the page, Home, reminders and the AI all use. No lesson is stored
 * per date, so a holiday added in ManageBac empties its days at the next sync.
 */

export { lessonsBetween };

const DAY = 86_400_000;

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
    const { days, cycleLength } = timetable.yearOf(timetable.slots[0]!.program);
    const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : dayKey(Date.now());
    // A day off shows its own week's label and a weekend the week it leads into; a holiday week is no week of the cycle.
    const at = Date.parse(`${day}T00:00:00Z`);
    const weekday = new Date(at).getUTCDay() || 7;
    const until = dayKey(at + (7 - weekday + (weekday > 5 ? 7 : 0)) * DAY);
    const coming = days.find((entry) => entry.date >= day && entry.date <= until);
    const cycleDay = cycleDayOn(days, day) ?? coming?.cycleDay;
    return {
      label: cycleWeekLabel(cycleDay, cycleLength) ?? null,
      cycleDay: cycleDay ?? null,
      cycleLength,
      schoolDay: cycleDayOn(days, day) !== undefined,
    };
  },
});

// ------------------------------------------------- the days, from ManageBac

export type ProviderYear = { programs: string[]; yearStartsOn: string; yearEndsOn: string; cycleLength: number; days: SchoolDay[] };

/** Copies the school's calendar from ManageBac. Nothing is written when it is the same as before. */
export async function keepSchoolDays(ctx: MutationCtx, schoolId: Id<"schools">, years: readonly ProviderYear[]) {
  const at = Date.now();
  const wanted = new Map<string, Array<{ programs: string[]; yearEndsOn: string; cycleLength: number; days: number[] }>>();
  for (const year of years) {
    const yearStartsOn = isoDay(year.yearStartsOn);
    const yearEndsOn = isoDay(year.yearEndsOn);
    const cycleLength = Math.round(year.cycleLength);
    if (!yearStartsOn || !yearEndsOn || !(cycleLength >= 1 && cycleLength <= 40)) continue;
    const days = packSchoolDays(yearStartsOn, year.days.filter((day) => day.cycleDay <= cycleLength));
    // A calendar nobody has filled in says nothing about the year.
    if (!days.length) continue;
    const kept = wanted.get(yearStartsOn) ?? [];
    // Programmes that share a calendar share its row.
    const twin = kept.find((row) => row.yearEndsOn === yearEndsOn && row.cycleLength === cycleLength && row.days.join() === days.join());
    if (twin) twin.programs = [...new Set([...twin.programs, ...year.programs])];
    else kept.push({ programs: [...new Set(year.programs)], yearEndsOn, cycleLength, days });
    wanted.set(yearStartsOn, kept);
  }
  let changed = false;
  for (const [yearStartsOn, next] of wanted) {
    const rows = await ctx.db.query("schoolDays").withIndex("by_school_year", (q) => q.eq("schoolId", schoolId).eq("yearStartsOn", yearStartsOn)).take(40);
    const print = (row: { programs?: string[]; yearEndsOn: string; cycleLength: number; days?: number[] }) =>
      JSON.stringify([[...(row.programs ?? [])].sort(), row.yearEndsOn, row.cycleLength, row.days ?? null]);
    const have = new Set(rows.map(print));
    const want = new Set(next.map(print));
    for (const row of rows) {
      if (want.has(print(row))) continue;
      await ctx.db.delete(row._id);
      changed = true;
    }
    for (const row of next) {
      if (have.has(print(row))) continue;
      await ctx.db.insert("schoolDays", { schoolId, yearStartsOn, ...row, readAt: at, updatedAt: at });
      changed = true;
    }
  }
  return changed;
}

// ----------------------------------------------- School admin › lesson times

/**
 * The periods the school's timetable uses, each with its clock time once it has
 * one. ManageBac shares which period a class is in but not when it starts, so
 * the times are the one thing the school says itself.
 */
export const schoolPeriods = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor || actor.schoolRole !== "school_admin") return null;
    const [school, integration, times] = await Promise.all([
      ctx.db.get(actor.schoolId),
      ctx.db.query("schoolIntegrations").withIndex("by_school_provider", (q) => q.eq("schoolId", actor.schoolId).eq("provider", "managebac")).unique(),
      ctx.db.query("calendarPeriodMaps").withIndex("by_school_updated", (q) => q.eq("schoolId", actor.schoolId)).take(100),
    ]);
    const slots = integration
      ? await ctx.db.query("externalRecords").withIndex("by_integration_type", (q) => q.eq("integrationId", integration._id).eq("recordType", "timetable")).take(200)
      : [];
    const used = new Set(slots.flatMap((row) => (row.tombstone ? [] : [text(String(record(row.normalized).periodKey ?? record(row.normalized).period ?? ""), 120)])).filter(Boolean));
    const byKey = new Map(times.map((row) => [row.periodKey, row]));
    return {
      timezone: school?.timezone ?? "UTC",
      periods: [...new Set([...used, ...byKey.keys()])]
        .sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))
        .map((periodKey) => {
          const row = byKey.get(periodKey);
          return {
            periodKey,
            used: used.has(periodKey),
            ...(row
              ? { id: row._id, label: row.label, startMinutes: row.startMinutes, endMinutes: row.endMinutes, timezone: row.timezone, weekdays: row.weekdays }
              : {}),
          };
        }),
    };
  },
});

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

