import { calendarLocalTimeToEpoch } from "./calendar-time";

/*
 * School days and lessons (docs/workspace/04-calendar-tasks.md, "Lessons and
 * the Week 1 / Week 2 rhythm"). ManageBac's timetable names a cycle day and a
 * period, never a date; its calendar names the dates with school and the cycle
 * day of each. One expander turns the two into dated lessons for any range, so
 * nothing is stored per date and a holiday simply has none.
 */

const DAY_MS = 86_400_000;

export type SchoolDay = { date: string; cycleDay: number };

export const dayKey = (epochDay: number) => new Date(epochDay).toISOString().slice(0, 10);
const parseDay = (value: string | undefined) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value.slice(0, 10))) return undefined;
  return Date.parse(`${value.slice(0, 10)}T00:00:00.000Z`);
};
const weekday = (epochDay: number) => new Date(epochDay).getUTCDay();

/** How many school weeks one rotation spans: a 10-day cycle is Week 1 and Week 2. A cycle that isn't whole weeks has none to name. */
export function cycleWeeks(cycleLength: number) {
  return cycleLength % 5 === 0 ? Math.max(1, cycleLength / 5) : 1;
}

/** "Week 2" for a cycle day; nothing for a one-week cycle. */
export function cycleWeekLabel(cycleDay: number | undefined, cycleLength: number) {
  if (!cycleDay || cycleWeeks(cycleLength) < 2) return undefined;
  return `Week ${Math.ceil(cycleDay / 5)}`;
}

/** A year kept small: the cycle day of each date from `yearStartsOn` on, 0 where there is no school. */
export function packSchoolDays(yearStartsOn: string, days: readonly SchoolDay[]): number[] {
  const start = parseDay(yearStartsOn);
  const packed: number[] = [];
  if (start === undefined) return packed;
  for (const { date, cycleDay } of days) {
    const at = parseDay(date);
    const index = at === undefined ? -1 : (at - start) / DAY_MS;
    if (index < 0 || index > 400 || !Number.isInteger(cycleDay) || cycleDay < 1) continue;
    while (packed.length <= index) packed.push(0);
    packed[index] = cycleDay;
  }
  return packed;
}

export function unpackSchoolDays(yearStartsOn: string, packed: readonly number[]): SchoolDay[] {
  const start = parseDay(yearStartsOn);
  if (start === undefined) return [];
  return packed.flatMap((cycleDay, index) => (cycleDay ? [{ date: dayKey(start + index * DAY_MS), cycleDay }] : []));
}

/**
 * For a school whose ManageBac calendar hasn't been read: every weekday counts,
 * from the first Monday of the year. Holidays aren't known, so none is left out.
 */
export function countedSchoolDays(year: { yearStartsOn: string; yearEndsOn: string; cycleLength: number }): SchoolDay[] {
  const start = parseDay(year.yearStartsOn);
  if (start === undefined) return [];
  const end = parseDay(year.yearEndsOn) ?? start + 365 * DAY_MS;
  const cycle = Math.max(1, Math.min(40, Math.round(year.cycleLength) || 5));
  const days: SchoolDay[] = [];
  for (let day = start + ((8 - weekday(start)) % 7) * DAY_MS; day <= end; day += DAY_MS)
    if (weekday(day) !== 0 && weekday(day) !== 6) days.push({ date: dayKey(day), cycleDay: (days.length % cycle) + 1 });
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
