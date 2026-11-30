import type { CalendarItem, CalendarLayerKey } from "./model";

export function formatTime(value: number, timezone: string) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: timezone,
  }).format(value);
}

export function formatDay(value: number, timezone: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: timezone,
  }).format(value);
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
