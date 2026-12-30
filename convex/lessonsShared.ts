import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { classIdentity } from "../shared/class-identity";
import {
  countedSchoolDays,
  dayKey,
  expandLessons,
  unpackSchoolDays,
  type SchoolDay,
  type TimetableSlot,
} from "../shared/school-days";

/*
 * Reading someone's timetable (docs/workspace/04-calendar-tasks.md, "Lessons
 * and the Week 1 / Week 2 rhythm"). Reads only, and imports nothing that
 * writes, so the background queue the write triggers use can read it too.
 */

const DAY = 86_400_000;
export type Ctx = QueryCtx | MutationCtx;

export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export const text = (value: unknown, max = 300) => (typeof value === "string" ? value.trim().slice(0, max) : "");
export const isoDay = (value: unknown) => {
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

type SchoolYear = { cycleLength: number; days: SchoolDay[] };
type Slot = TimetableSlot & { program?: string };

/** A person's timetable: their slots with class names, the school's period times and the days there is school. */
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
  const programs = new Map<string, string>();
  for (const row of classes) {
    const program = text(record(row.normalized).program, 120);
    if (row.providerClassId && program) programs.set(row.providerClassId, program);
    const name = text(record(row.normalized).name ?? record(row.normalized).title, 180);
    if (row.providerClassId && name && !names.has(row.providerClassId))
      names.set(row.providerClassId, classIdentity({ providerClassId: row.providerClassId, title: name }).name);
  }
  const slots: Slot[] = [];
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
      ...(row.providerClassId && programs.has(row.providerClassId) ? { program: programs.get(row.providerClassId) } : {}),
    });
  }
  const stored = await ctx.db
    .query("schoolDays")
    .withIndex("by_school_year", (q) => q.eq("schoolId", schoolId).eq("yearStartsOn", year.startsOn))
    .take(40);
  const known = stored.flatMap((row) =>
    row.days ? [{ programs: row.programs ?? [], cycleLength: row.cycleLength, days: unpackSchoolDays(row.yearStartsOn, row.days) }] : [],
  );
  let counted: SchoolYear | undefined;
  /** The calendar of a class's programme; the school's first where the class names none. */
  const yearOf = (program?: string): SchoolYear =>
    known.find((row) => program && row.programs.includes(program)) ??
    known[0] ??
    (counted ??= (() => {
      // The longest cycle the timetable names (a two-week rotation is days 1 to 10).
      const cycleLength = Math.max(5, ...slots.map((slot) => slot.cycleDay));
      return { cycleLength, days: countedSchoolDays({ yearStartsOn: year.startsOn, yearEndsOn: year.endsOn, cycleLength }) };
    })());
  return {
    slots,
    periods: periods.map((period) => ({
      periodKey: period.periodKey, label: period.label, startMinutes: period.startMinutes, endMinutes: period.endMinutes,
      timezone: period.timezone, weekdays: period.weekdays,
    })),
    yearOf,
  };
}

/** Lessons in a range, for the calendar overview, Home, reminders, the brief and the AI. */
export async function lessonsBetween(ctx: Ctx, schoolId: Id<"schools">, accountId: Id<"accounts">, from: number, to: number) {
  const timetable = await readTimetable(ctx, schoolId, accountId, from);
  if (!timetable.slots.length || !timetable.periods.length) return [];
  const byYear = new Map<SchoolYear, Slot[]>();
  for (const slot of timetable.slots) {
    const year = timetable.yearOf(slot.program);
    byYear.set(year, [...(byYear.get(year) ?? []), slot]);
  }
  return [...byYear]
    .flatMap(([{ days }, slots]) => expandLessons({ days, slots, periods: timetable.periods, from, to: Math.min(to, from + 62 * DAY) }))
    .sort((a, b) => a.startAt - b.startAt || a.title.localeCompare(b.title));
}
