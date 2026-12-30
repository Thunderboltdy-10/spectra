import type { CalendarItem, CalendarLayerKey } from "./model";

// Making a formatter is slow and a week draws hundreds of times; one per zone is kept.
const timeFormatters = new Map<string, Intl.DateTimeFormat>();
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(cache: Map<string, Intl.DateTimeFormat>, timezone: string, options: Intl.DateTimeFormatOptions) {
  let formatter = cache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, { ...options, timeZone: timezone });
    cache.set(timezone, formatter);
  }
  return formatter;
}

export function formatTime(value: number, timezone: string) {
  return formatterFor(timeFormatters, timezone, { hour: "numeric", minute: "2-digit" }).format(value);
}

/** The time beside the hours column, which already says which half of the day it is. */
export function formatClock(value: number, timezone: string) {
  return formatTime(value, timezone).replace(/\s*[AP]\.?M\.?$/i, "");
}

const twelveHours = () => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;

/** An hour of the grid, written like the times on it: 7 AM or 07:00. */
export function hourLabel(hour: number, twelve = twelveHours()) {
  return twelve ? `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}` : `${String(hour).padStart(2, "0")}:00`;
}

export function formatDay(value: number, timezone: string) {
  return formatterFor(dayFormatters, timezone, { weekday: "short", day: "numeric", month: "short" }).format(value);
}

export function layerFor(item: CalendarItem): CalendarLayerKey {
  if (item.outside) return "outside";
  if (item.kind === "official_event") return "classes";
  if (item.kind === "official_deadline") return "deadlines";
  if (item.kind === "scheduled_work_block") return "work";
  // A task that fills hours is still a task; only lessons and other plain events are personal.
  if (item.kind === "personal_event") return item.planArtifactId ? "tasks" : "personal";
  return "tasks";
}

/** The owner's own work blocks and the items they added (events, tasks,
    milestones, reminders) move; official and imported source items do not
    (the server enforces the same rule). */
export function isReschedulable(item: CalendarItem) {
  return (
    Boolean(item.outside?.event) ||
    item.kind === "scheduled_work_block" ||
    ((item.kind === "personal_event" ||
      item.kind === "task" ||
      item.kind === "milestone" ||
      item.kind === "reminder") &&
      !item.sourceLocked)
  );
}

/** Due at a moment rather than taking time: a ManageBac deadline, a task's due time. */
export function isDeadline(item: CalendarItem) {
  return item.kind === "official_deadline" || (item.endAt !== undefined && item.endAt === item.startAt);
}
