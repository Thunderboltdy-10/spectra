import { calendarLocalTimeToEpoch } from "./calendar-time";

/*
 * School days and lessons (docs/workspace/04-calendar-tasks.md, "Lessons and
 * the Week 1 / Week 2 rhythm"). ManageBac names a cycle day and a period, never
 * a date. Cycle days count school days only: weekdays inside a term that are
 * not a day off. One expander turns the timetable into dated lessons for any
 * range, the same in the browser (the Calendar) and on the server (reminders,
 * the brief, the AI), so nothing is stored per date.
 */

const DAY_MS = 86_400_000;
/** A run of this many weekdays without school is a break the break rule applies to. */
export const BREAK_WEEKDAYS = 5;

export type BreakRule = "continue" | "restart";

export type SchoolCalendar = {
  /** The academic year, "YYYY-MM-DD". */
  yearStartsOn: string;
  yearEndsOn: string;
  /** Terms inside the year; none known means every weekday of the year counts. */
  terms?: ReadonlyArray<{ startsOn: string; endsOn: string }>;
  /** Single days and ranges without school: holidays, days off. */
  daysOff?: ReadonlyArray<{ startsOn: string; endsOn?: string }>;
  /** Days in one rotation: 10 for a two-week timetable. */
  cycleLength: number;
  breakRule?: BreakRule;
  /** "This week is Week 2", from the school admin: the week starting `weekOf` is that week, and later weeks count on from it. */
  corrections?: ReadonlyArray<{ weekOf: string; week: number }>;
  /** Cycle days the provider names for given dates; they win over counting. */
  providerCycleDays?: Readonly<Record<string, number>>;
};

export type SchoolDay = { date: string; cycleDay: number };

export const dayKey = (epochDay: number) => new Date(epochDay).toISOString().slice(0, 10);
const parseDay = (value: string | undefined) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value.slice(0, 10))) return undefined;
  return Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);
};
const weekday = (epochDay: number) => new Date(epochDay).getUTCDay();
const mondayOf = (epochDay: number) => epochDay - ((weekday(epochDay) + 6) % 7) * DAY_MS;

/** How many school weeks one rotation spans: a 10-day cycle is Week 1 and Week 2. */
export function cycleWeeks(cycleLength: number) {
  return Math.max(1, Math.ceil(cycleLength / 5));
}

/** "Week 2" for a cycle day; nothing for a one-week cycle. */
export function cycleWeekLabel(cycleDay: number | undefined, cycleLength: number) {
  if (!cycleDay || cycleWeeks(cycleLength) < 2) return undefined;
  return `Week ${Math.ceil(cycleDay / 5)}`;
}

/**
 * Every school day of the year with its cycle day. Counting starts at the
 * first school day (the first Monday of the year when no term dates are
 * known, as before). After a break of a week or more, "restart" goes back to
 * day 1; "continue" carries on where it stopped.
 */
export function schoolDays(calendar: SchoolCalendar): SchoolDay[] {
  const yearStart = parseDay(calendar.yearStartsOn);
  if (yearStart === undefined) return [];
  const yearEnd = parseDay(calendar.yearEndsOn) ?? yearStart + 365 * DAY_MS;
  const cycle = Math.max(1, Math.min(40, Math.round(calendar.cycleLength) || 5));
  const terms = (calendar.terms ?? [])
    .map((term) => ({ from: parseDay(term.startsOn), to: parseDay(term.endsOn) }))
    .filter((term): term is { from: number; to: number } => term.from !== undefined && term.to !== undefined && term.to >= term.from);
  const off = new Set<number>();
  for (const range of calendar.daysOff ?? []) {
    const from = parseDay(range.startsOn);
    const to = parseDay(range.endsOn) ?? from;
    if (from === undefined || to === undefined) continue;
    for (let day = from; day <= Math.min(to, from + 120 * DAY_MS); day += DAY_MS) off.add(day);
  }
  const corrections = new Map<number, number>();
  for (const correction of calendar.corrections ?? []) {
    const at = parseDay(correction.weekOf);
    if (at !== undefined && correction.week >= 1) corrections.set(mondayOf(at), Math.min(correction.week, cycleWeeks(cycle)));
  }
  const inTerm = (day: number) => !terms.length || terms.some((term) => day >= term.from && day <= term.to);
  // Without term dates, day 1 is the first Monday of the year, as it always was.
  const first = terms.length ? Math.min(...terms.map((term) => term.from)) : yearStart + ((8 - weekday(yearStart)) % 7) * DAY_MS;

  const days: SchoolDay[] = [];
  let index = 0; // school days counted so far in the rotation
  let missedWeekdays = 0;
  let correctedWeek: number | undefined;
  for (let day = Math.max(first, yearStart); day <= yearEnd; day += DAY_MS) {
    const dow = weekday(day);
    if (dow === 0 || dow === 6) continue;
    if (dow === 1) correctedWeek = corrections.get(day);
    if (!inTerm(day) || off.has(day)) {
      missedWeekdays += 1;
      continue;
    }
    const date = dayKey(day);
    if (missedWeekdays >= BREAK_WEEKDAYS && calendar.breakRule === "restart") index = 0;
    missedWeekdays = 0;
    if (correctedWeek !== undefined) {
      // The first school day of a corrected week starts that week of the rotation.
      index = (correctedWeek - 1) * 5;
      correctedWeek = undefined;
    }
    const named = calendar.providerCycleDays?.[date];
    if (named && named >= 1 && named <= cycle) index = named - 1;
    days.push({ date, cycleDay: (index % cycle) + 1 });
    index += 1;
  }
  return days;
}

export type TimetableSlot = {
  id: string;
  cycleDay: number;
  periodKey: string;
  title: string;
  classId?: string;
  location?: string;
};

export type PeriodTime = {
  periodKey: string;
  label?: string;
  startMinutes: number;
  endMinutes: number;
  timezone: string;
  /** 1 = Monday … 5 = Friday; empty means every school day. */
  weekdays: readonly number[];
};

export type Lesson = {
  /** Stable per slot and date: notes and artifacts attach to it. */
  key: string;
  slotId: string;
  classId?: string;
  title: string;
  location?: string;
  periodKey: string;
  periodLabel?: string;
  date: string;
  cycleDay: number;
  startAt: number;
  endAt: number;
  timezone: string;
};

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The lessons between `from` and `to` (epoch ms), worked out from the timetable and the school days. */
export function expandLessons(input: {
  days: readonly SchoolDay[];
  slots: readonly TimetableSlot[];
  periods: readonly PeriodTime[];
  from: number;
  to: number;
}): Lesson[] {
  const periods = new Map(input.periods.map((period) => [period.periodKey, period]));
  const byCycleDay = new Map<number, TimetableSlot[]>();
  for (const slot of input.slots) byCycleDay.set(slot.cycleDay, [...(byCycleDay.get(slot.cycleDay) ?? []), slot]);
  // A day's lessons can sit up to a day either side of UTC midnight.
  const fromKey = dayKey(input.from - DAY_MS);
  const toKey = dayKey(input.to + DAY_MS);
  const lessons: Lesson[] = [];
  for (const day of input.days) {
    if (day.date < fromKey || day.date > toKey) continue;
    const dow = weekday(Date.parse(`${day.date}T00:00:00.000Z`));
    for (const slot of byCycleDay.get(day.cycleDay) ?? []) {
      const period = periods.get(slot.periodKey);
      if (!period) continue;
      if (period.weekdays.length && !period.weekdays.includes(dow)) continue;
      let startAt: number;
      let endAt: number;
      try {
        startAt = calendarLocalTimeToEpoch(`${day.date}T${clock(period.startMinutes)}`, period.timezone, "earlier");
        endAt = calendarLocalTimeToEpoch(`${day.date}T${clock(period.endMinutes)}`, period.timezone, "earlier");
      } catch {
        continue;
      }
      if (endAt <= input.from || startAt >= input.to) continue;
      lessons.push({
        key: `${slot.id}:${day.date}`,
        slotId: slot.id,
        ...(slot.classId ? { classId: slot.classId } : {}),
        title: slot.title,
        ...(slot.location ? { location: slot.location } : {}),
        periodKey: slot.periodKey,
        ...(period.label ? { periodLabel: period.label } : {}),
        date: day.date,
        cycleDay: day.cycleDay,
        startAt,
        endAt,
        timezone: period.timezone,
      });
    }
  }
  return lessons.sort((a, b) => a.startAt - b.startAt || a.title.localeCompare(b.title));
}

/** The cycle day of one date, if it is a school day. */
export function cycleDayOn(days: readonly SchoolDay[], date: string) {
  return days.find((day) => day.date === date)?.cycleDay;
}

const HOLIDAY_WORDS = /\b(holiday|holidays|break|vacation|half[- ]?term|no school|day off|school closed|closure|recess|mid[- ]?term|bank holiday|inset|in-service|teacher training)\b/i;

/** All-day events on a school calendar that mean no school (a holiday, half term, an INSET day). */
export function daysOffFromEvents(events: ReadonlyArray<{ title: string; allDay: boolean; startAt: number; endAt: number }>) {
  const ranges: Array<{ startsOn: string; endsOn: string }> = [];
  for (const event of events) {
    if (!event.allDay || !HOLIDAY_WORDS.test(event.title)) continue;
    // An all-day event ends at the start of the day after its last day.
    ranges.push({ startsOn: dayKey(event.startAt), endsOn: dayKey(Math.max(event.startAt, event.endAt - DAY_MS)) });
  }
  return ranges;
}
