import { nextDay, weekdayOf, zonedDay, zonedInstant, zonedParts } from "./zoned-time";

/*
 * What Spectra does for someone by itself (docs/workspace/06-data.md,
 * "Background work"): its kinds, its limits, and when a person usually opens
 * Spectra. The queue is convex/backgroundWork.ts.
 */

/** `brief`: the morning brief. `prepare`: works ahead on works. `look`: suggestions. `mail`: sorts email and writes replies ready. `finished`: sums up works just finished. */
export const WORK_KINDS = ["brief", "prepare", "look", "mail", "finished"] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

/** News comes in bursts (a folder is many files, a sync many tasks): this much quiet ends one. */
export const SETTLE_MS = 20_000;
/** Something still being written is quiet for this long before Spectra works ahead on it. An open editor saves every half minute. */
export const WRITING_SETTLE_MS = 2 * 60_000;
/** News that never stops doesn't put the run off for longer than this. */
export const SETTLE_AT_MOST_MS = 5 * 60_000;
/** More runs than this of one kind in a day is a loop, not a busy person: it stops until the next day. */
export const RUNS_A_DAY = 40;
/** Runs that found nothing new cost no AI, but a flood of them is a loop as well. */
export const STARTS_A_DAY = 400;
/** This many unread emails since the last time are worth going through. */
export const MAIL_ENOUGH = 10;
/** Mail and calendar news is thought about this long before they usually come. */
export const BEFORE_THEY_COME_MS = 20 * 60_000;
/** A calendar change this close doesn't wait. */
export const SOON_MS = 24 * 60 * 60_000;
/** One run, with room for the route's five minutes and the callback. */
export const RUN_LEASE_MS = 7 * 60_000;
/** After a run that failed; then it waits for the next news or visit. */
export const RETRY_AFTER_MS = [60_000, 5 * 60_000, 30 * 60_000] as const;

/* ------------------------------------------------ when they usually come */

export const SLOT_MINUTES = 30;
/** The last four weeks count most; what is older still counts a little, for as long again. */
const RECENT_DAYS = 28;
export const OPENINGS_KEPT_DAYS = 56;
const OLDER_WEIGHT = 0.1;
/** Days of openings before Spectra trusts them. */
export const ENOUGH_DAYS = 5;
/** Opening it again within this is the same visit. */
export const SAME_VISIT_MS = 2 * 60 * 60_000;
/** A time is usual when they came around it on this share of days. */
const USUAL_SHARE = 0.4;

export type OpenedDay = { /** "YYYY-MM-DD" where they were. */ day: string; /** The half hours a visit began in, 0 to 47. */ slots: number[] };

export const slotOf = (at: number, timeZone: string) => {
  const { hour, minute } = zonedParts(at, timeZone);
  return Math.floor((hour * 60 + minute) / SLOT_MINUTES);
};

const timeOf = (slot: number) => `${String(Math.floor(slot / 2)).padStart(2, "0")}:${slot % 2 ? "30" : "00"}`;
const isWeekend = (day: string) => weekdayOf(day) >= 5;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Adds a visit to the days kept. The same array back means nothing new to keep. */
export function withOpening(days: readonly OpenedDay[], at: number, timeZone: string): OpenedDay[] {
  const day = zonedDay(at, timeZone);
  const slot = slotOf(at, timeZone);
  const today = days.find((entry) => entry.day === day);
  if (today?.slots.includes(slot)) return days as OpenedDay[];
  const oldest = nextDay(day, -OPENINGS_KEPT_DAYS);
  const next = { day, slots: [...(today?.slots ?? []), slot].sort((a, b) => a - b) };
  return [...days.filter((entry) => entry.day !== day && entry.day > oldest), next].sort((a, b) => a.day.localeCompare(b.day));
}

/**
 * The half hours they usually come at on a weekday or a weekend day, earliest
 * first. A visit counts for the half hour beside it too, since nobody is that
 * punctual; of neighbours only the strongest is kept.
 */
export function usualSlots(days: readonly OpenedDay[], weekend: boolean, today: string): number[] {
  const weights = new Array<number>(48).fill(0);
  let total = 0;
  for (const entry of days) {
    const age = daysBetween(entry.day, today);
    if (isWeekend(entry.day) !== weekend || age < 0 || age > OPENINGS_KEPT_DAYS) continue;
    const weight = age <= RECENT_DAYS ? 1 : OLDER_WEIGHT;
    total += weight;
    for (const slot of new Set(entry.slots.flatMap((each) => [each - 1, each, each + 1]))) if (slot >= 0 && slot < 48) weights[slot]! += entry.slots.includes(slot) ? weight : weight / 2;
  }
  if (!total) return [];
  const peak = (slot: number) => weights[slot]! > 0 && weights[slot]! >= (weights[slot - 1] ?? 0) && weights[slot]! > (weights[slot + 1] ?? 0);
  const peaks = weights.flatMap((weight, slot) => (peak(slot) ? [{ slot, share: weight / total }] : []));
  const usual = peaks.filter(({ share }) => share >= USUAL_SHARE);
  // No time stands out: the likeliest one still beats none.
  const kept = usual.length ? usual : [...peaks].sort((a, b) => b.share - a.share || a.slot - b.slot).slice(0, 1);
  return kept.map(({ slot }) => slot).sort((a, b) => a - b);
}

export type UsualFallback = { /** "HH:MM" the brief is ready for. */ wake: string; /** "HH:MM" school ends, on a day that has any. */ schoolEnds: string };

/** The next moment shortly before they usually come, after `now`. */
export function beforeTheyCome(days: readonly OpenedDay[], now: number, timeZone: string, fallback: UsualFallback): number {
  const today = zonedDay(now, timeZone);
  const known = days.length >= ENOUGH_DAYS;
  for (let ahead = 0; ahead < 8; ahead += 1) {
    const day = nextDay(today, ahead);
    const weekend = isWeekend(day);
    const learned = known ? usualSlots(days, weekend, today).map(timeOf) : [];
    // Weekends may still be unknown when weekdays are not.
    const times = learned.length ? learned : [fallback.wake, ...(weekend ? [] : [fallback.schoolEnds])].sort();
    for (const time of times) {
      const at = zonedInstant(day, time, timeZone) - BEFORE_THEY_COME_MS;
      if (at > now) return at;
    }
  }
  return now + 24 * 60 * 60_000;
}
