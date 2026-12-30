/*
 * Days and wall-clock times where a person lives, daylight saving included.
 * Shared by the morning brief, background work and schedules, on the page,
 * the server and Convex alike.
 */

const pad = (value: number) => String(value).padStart(2, "0");

/** The wall-clock parts of `at` in `timeZone`. */
export function zonedParts(at: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return { year: +parts.year!, month: +parts.month!, day: +parts.day!, hour: +parts.hour!, minute: +parts.minute!, second: +parts.second! };
}

/** "YYYY-MM-DD" for the day `at` falls on in `timeZone`. */
export function zonedDay(at: number, timeZone: string) {
  const { year, month, day } = zonedParts(at, timeZone);
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** The instant a wall-clock time on a day happens in `timeZone`. */
export function zonedInstant(day: string, time: string, timeZone: string) {
  const [year, month, date] = day.split("-").map(Number);
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  const wall = Date.UTC(year!, month! - 1, date!, hour, minute);
  let at = wall;
  // Two passes settle the zone's offset, daylight saving included.
  for (let pass = 0; pass < 2; pass += 1) {
    const seen = zonedParts(at, timeZone);
    at += wall - Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
  }
  return at;
}

/** The day `count` days after "YYYY-MM-DD". */
export function nextDay(day: string, count = 1) {
  const [year, month, date] = day.split("-").map(Number);
  const next = new Date(Date.UTC(year!, month! - 1, date! + count));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/** Monday 0 to Sunday 6. */
export const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/** A valid IANA zone, else UTC. */
export function readTimeZone(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return "UTC";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}
