import { formatTimeOfDay } from "@/components/ui/when";

/*
 * Times in Mail, the way people say them: "14:05" for today's email,
 * "tomorrow at 8:00" for a scheduled send.
 */

const DAY = 86_400_000;

const startOfDay = (at: number) => {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

const clock = (at: number) => {
  const date = new Date(at);
  return formatTimeOfDay(`${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`);
};

/** In a list: the time for today, the day otherwise. */
export function listTime(at: number, now = Date.now()) {
  if (!at) return "";
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
  if (days === 0) return clock(at);
  if (days === 1) return "Yesterday";
  if (days > 1 && days < 7) return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(at);
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(undefined, sameYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" }).format(at);
}

/** The heading over a day's emails in a list: "Today", "Yesterday", "Monday", "Last week", "March", "March 2025". */
export function dayHeading(at: number, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(at);
  if (days < 14) return "Last week";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(undefined, sameYear ? { month: "long" } : { month: "long", year: "numeric" }).format(at);
}

/** In full, for the reader: "Tue 12 Mar, 14:05". */
export function fullTime(at: number) {
  if (!at) return "";
  return `${new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(at)}, ${clock(at)}`;
}

/** When a scheduled email goes: "today at 17:30", "tomorrow at 8:00", "Monday at 8:00", "12 Mar at 8:00". */
export function sendLabel(at: number, now = Date.now()) {
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY);
  const day =
    days === 0
      ? "today"
      : days === 1
        ? "tomorrow"
        : days > 1 && days < 7
          ? new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(at)
          : new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(at);
  return `${day} at ${clock(at)}`;
}

function atEight(day: number) {
  const date = new Date(day);
  date.setHours(8, 0, 0, 0);
  return date.getTime();
}

export const tomorrowMorning = (now = Date.now()) => atEight(startOfDay(now) + DAY + 3 * 3_600_000);

/** The coming Monday at 8:00; on a Monday, next week's. */
export function mondayMorning(now = Date.now()) {
  const today = new Date(startOfDay(now));
  const ahead = ((8 - today.getDay()) % 7) || 7;
  return atEight(startOfDay(today.getTime() + ahead * DAY + 3 * 3_600_000));
}
