/*
 * The limits (docs/workspace/06-data.md, "Limits"; 09, "Limits"): AI each
 * month, in dollars, storage per person, in bytes, and how many helpers work
 * at once in one chat, where the next one waits its turn. Their defaults
 * live here; overrides for everyone, a school or a person live in
 * `limitOverrides`, and the most specific one still running wins.
 */

export const MICROS_PER_DOLLAR = 1_000_000;
const GB = 1024 ** 3;

export type LimitId = "ai_month" | "storage" | "helpers_thread" | "helpers_project";
export type LimitScope = "everyone" | "school" | "person";

export const LIMITS: Record<LimitId, { name: string; unit: "micros" | "bytes" | "count"; defaultValue: number; step: number }> = {
  ai_month: { name: "AI each month", unit: "micros", defaultValue: 2 * MICROS_PER_DOLLAR, step: MICROS_PER_DOLLAR },
  storage: { name: "Storage", unit: "bytes", defaultValue: 5 * GB, step: GB },
  helpers_thread: { name: "Helpers at once in a thread or work", unit: "count", defaultValue: 3, step: 1 },
  helpers_project: { name: "Helpers at once in a code project", unit: "count", defaultValue: 5, step: 1 },
};

/** Where an effective limit came from, most specific last. */
export type LimitSource = "default" | LimitScope;

/** An override with no end date still sorts by when it ends. */
export const NO_END = Number.MAX_SAFE_INTEGER;

/** Ended overrides stay listed this long, then the sweeper removes them. */
export const ENDED_KEEP_MS = 30 * 24 * 60 * 60_000;

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** How far `timeZone` is ahead of UTC at `at`, in ms. */
function offsetAt(at: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const local = Date.UTC(value("year"), value("month") - 1, value("day"), value("hour"), value("minute"), value("second"));
  return local - Math.floor(at / 1000) * 1000;
}

function validZone(timeZone: string | undefined) {
  if (!timeZone) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

/**
 * The moment an override "until Friday" ends: midnight after that day, in the
 * school's time zone (09, "Edge cases"). Null for a day that isn't one.
 */
export function endOfDay(dayText: string, timeZone?: string) {
  const match = DAY_PATTERN.exec(dayText);
  if (!match) return null;
  const zone = validZone(timeZone);
  const midnightUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1);
  if (!Number.isFinite(midnightUtc)) return null;
  // Twice, so a day that changes the clock still lands on local midnight.
  let at = midnightUtc - offsetAt(midnightUtc, zone);
  at = midnightUtc - offsetAt(at, zone);
  return at;
}

/** A limit's value in words: "$5" or "8 GB". */
export function limitWords(limit: LimitId, value: number) {
  if (LIMITS[limit].unit === "count") return String(value);
  if (LIMITS[limit].unit === "micros") {
    const dollars = value / MICROS_PER_DOLLAR;
    return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
  }
  const gb = value / GB;
  return gb >= 1 ? `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB` : `${Math.round(value / 1024 ** 2)} MB`;
}

/** The value an admin typed (dollars or GB) in the limit's unit, or null. */
export function limitFromInput(limit: LimitId, text: string) {
  const number = Number(text.replace(/[$,\s]|gb/gi, ""));
  if (!Number.isFinite(number) || number <= 0 || number > 100_000) return null;
  if (LIMITS[limit].unit === "count") return Number.isInteger(number) && number <= 20 ? number : null;
  return Math.round(number * (LIMITS[limit].unit === "micros" ? MICROS_PER_DOLLAR : GB));
}

export type OverrideLike = { scope: LimitScope; value: number; endsAt: number; setAt: number };

/** The most specific override still running; the newest wins within a scope. */
export function winningOverride<T extends OverrideLike>(rows: T[], now: number): T | null {
  const rank: Record<LimitScope, number> = { everyone: 0, school: 1, person: 2 };
  let best: T | null = null;
  for (const row of rows) {
    if (row.endsAt <= now) continue;
    if (!best || rank[row.scope] > rank[best.scope] || (rank[row.scope] === rank[best.scope] && row.setAt > best.setAt)) best = row;
  }
  return best;
}
