import type { WorkUnitRead } from "../work-units/work-unit-model";

/* The works on the passport: those going on, then the finished ones by the month they were finished in. */

export type FinishedTold = { workUnitId: string; finishedAt: number; words?: string };
export type FinishedEntry = { unit: WorkUnitRead; finishedAt: number; words?: string };

/** From the day it was started to the day it was finished; only the start while it goes on. The year is said when it is not this one. */
export function workDays(startedAt: number, finishedAt: number | null, now: number, locale?: string) {
  const end = finishedAt === null ? null : Math.max(startedAt, finishedAt);
  const thisYear = new Date(now).getFullYear();
  const year = [startedAt, end ?? startedAt].some((at) => new Date(at).getFullYear() !== thisYear);
  const format = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", ...(year ? { year: "numeric" as const } : {}) });
  return end === null ? `Started ${format.format(startedAt)}` : format.formatRange(startedAt, end);
}

const monthKey = (at: number) => {
  const day = new Date(at);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}`;
};

export function passportWorks(units: readonly WorkUnitRead[], told: readonly FinishedTold[], locale?: string) {
  const byId = new Map(told.map((work) => [work.workUnitId, work]));
  const going = units.filter((unit) => unit.status === "active").sort((a, b) => b.workedAt - a.workedAt);
  const finished = units
    .filter((unit) => unit.status === "completed")
    .map((unit): FinishedEntry => {
      const known = byId.get(String(unit.workUnitId));
      return { unit, finishedAt: known?.finishedAt ?? unit.updatedAt, ...(known?.words ? { words: known.words } : {}) };
    })
    .sort((a, b) => b.finishedAt - a.finishedAt);
  const months: { key: string; label: string; works: FinishedEntry[] }[] = [];
  for (const work of finished) {
    const key = monthKey(work.finishedAt);
    let month = months.at(-1);
    if (month?.key !== key) months.push((month = { key, label: new Date(work.finishedAt).toLocaleDateString(locale, { month: "long", year: "numeric" }), works: [] }));
    month.works.push(work);
  }
  return { going, months, finished: finished.length };
}
