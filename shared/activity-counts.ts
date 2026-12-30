/*
 * The counts behind Your activity (docs/product/ACTIVITY.md): for each day of a
 * person, the hours they had Spectra open, what they made and how many helpers
 * began. Kept in UTC, a month to a row, and laid on the person's own clock here.
 * Never what anything was about.
 */

export type DayCounts = {
  /** "2026-12-29", UTC. */
  day: string;
  /** One bit for each hour of the day (UTC) Spectra was in use. */
  hours: number;
  /** Known to have been here before hours were counted. */
  here?: boolean;
  made?: { type: string; count: number }[];
  helpers?: number;
};

export const utcDay = (at: number) => new Date(at).toISOString().slice(0, 10);
export const utcMonth = (at: number) => utcDay(at).slice(0, 7);

/** What comes in from school or a folder of theirs, or isn't an artifact to anyone, isn't something they made. */
const NOT_MADE: ReadonlySet<string> = new Set(["timetable", "planner_task", "resource"]);
export const countsAsMade = (type: string) => !NOT_MADE.has(type);

export type CountChange = { hour?: number; here?: true; made?: string; helper?: true };

/** The month's days with one more thing counted. */
export function withCount(days: readonly DayCounts[], day: string, change: CountChange): DayCounts[] {
  const before = days.find((each) => each.day === day) ?? { day, hours: 0 };
  const next: DayCounts = { ...before };
  if (change.hour !== undefined) next.hours = before.hours | (1 << change.hour);
  if (change.here) next.here = true;
  if (change.helper) next.helpers = (before.helpers ?? 0) + 1;
  if (change.made) {
    const type = change.made;
    const known = before.made?.some((each) => each.type === type);
    next.made = known ? before.made!.map((each) => (each.type === type ? { type, count: each.count + 1 } : each)) : [...(before.made ?? []), { type, count: 1 }];
  }
  return [...days.filter((each) => each.day !== day), next].sort((a, b) => a.day.localeCompare(b.day));
}

/** A day on the person's own clock, as days since 1970: neighbours are one apart, whatever the clocks do. */
export function ownDay(at: number) {
  const date = new Date(at);
  return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

export type ActivitySummary = {
  /** Hours here on each of the person's days; 0 is a day known only as "here". */
  days: ReadonlyMap<number, number>;
  /** How many days had Spectra in use at each hour of the person's clock. */
  clock: readonly number[];
  longest: number;
  /** The run that goes on today, or did until yesterday. */
  current: number;
  made: { type: string; count: number }[];
};

export function summariseCounts(days: readonly DayCounts[], now: number): ActivitySummary {
  const here = new Map<number, number>();
  const clock = Array.from({ length: 24 }, () => 0);
  const made = new Map<string, number>();
  for (const row of days) {
    const start = Date.parse(`${row.day}T00:00:00Z`);
    // Midday, so it is the same day on nearly every clock.
    if (row.here && !row.hours) here.set(ownDay(start + 43_200_000), here.get(ownDay(start + 43_200_000)) ?? 0);
    for (let hour = 0; hour < 24; hour += 1) {
      if (!(row.hours & (1 << hour))) continue;
      const at = start + hour * 3_600_000;
      here.set(ownDay(at), (here.get(ownDay(at)) ?? 0) + 1);
      clock[new Date(at).getHours()]! += 1;
    }
    for (const { type, count } of row.made ?? []) if (countsAsMade(type)) made.set(type, (made.get(type) ?? 0) + count);
  }
  let longest = 0;
  let run = 0;
  let last = Number.NEGATIVE_INFINITY;
  for (const day of [...here.keys()].sort((a, b) => a - b)) {
    run = day === last + 1 ? run + 1 : 1;
    last = day;
    longest = Math.max(longest, run);
  }
  return {
    days: here,
    clock,
    longest,
    current: ownDay(now) - last <= 1 ? run : 0,
    made: [...made].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
  };
}

/** Made and helpers since a moment, day by day: a day counts whole. */
export function countedSince(days: readonly DayCounts[], from: number) {
  const first = utcDay(from);
  let made = 0;
  let helpers = 0;
  for (const row of days) {
    if (row.day < first) continue;
    made += (row.made ?? []).reduce((sum, each) => sum + (countsAsMade(each.type) ? each.count : 0), 0);
    helpers += row.helpers ?? 0;
  }
  return { made, helpers };
}
