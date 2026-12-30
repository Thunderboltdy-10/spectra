import { wordsWithoutEmbeds } from "../../../../../shared/text-embeds";
import { TASK_GROUPS, startOfLocalDay, taskGroup, type TaskGroup } from "../../../../../shared/task-text";

/*
 * The Tasks page's rows (04, "Tasks"): Spectra's own tasks, the school's and
 * those in Google Tasks or To Do lists, as one shape, grouped by when they are
 * due. Tasks late by more than two months fold away until asked for.
 */

const DAY_MS = 86_400_000;
/** Late by more than this, a task waits under "older" instead of filling Overdue. */
export const OLD_LATE_MS = 60 * DAY_MS;

export type TaskSource = "spectra" | "school" | "outside" | "assignment";

export type TaskRow = {
  /** Unique across sources. */
  key: string;
  id: string;
  source: TaskSource;
  title: string;
  notes?: string;
  dueAt?: number;
  allDay: boolean;
  done: boolean;
  doneAt?: number;
  /** An outside task's list. */
  layerId?: string;
  /** Where it lives outside Spectra, to open it there. */
  url?: string;
  /** A Spectra or school task's revision, for marking it done. */
  revision?: number;
  /** When it was added, for ordering tasks without a date. */
  createdAt?: number;
  /** The school has moved it on (past or no longer listed): late, it waits under "older" as School counts it. */
  schoolSettled?: boolean;
};

export type TaskSection = { id: TaskGroup; name: string; rows: TaskRow[] };

const byDue = (a: TaskRow, b: TaskRow) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.title.localeCompare(b.title);

/** Open tasks in their groups (empty ones left out), the long-late ones apart, and the done ones newest first. */
export function groupTasks(rows: readonly TaskRow[], now = Date.now()) {
  const sections = new Map<TaskGroup, TaskRow[]>();
  const old: TaskRow[] = [];
  const done: TaskRow[] = [];
  for (const row of rows) {
    if (row.done) {
      done.push(row);
      continue;
    }
    const group = taskGroup(row, now);
    if (group === "overdue" && (row.schoolSettled || (row.dueAt !== undefined && row.dueAt < startOfLocalDay(now) - OLD_LATE_MS))) {
      old.push(row);
      continue;
    }
    const list = sections.get(group);
    if (list) list.push(row);
    else sections.set(group, [row]);
  }
  const ordered: TaskSection[] = TASK_GROUPS.flatMap(({ id, name }) => {
    const list = sections.get(id);
    if (!list?.length) return [];
    list.sort(id === "undated" ? (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) : byDue);
    return [{ id, name, rows: list }];
  });
  old.sort((a, b) => (b.dueAt ?? 0) - (a.dueAt ?? 0));
  done.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  return { sections: ordered, old, done };
}

const time = (at: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);

/** When a task is due, said the way a person would: "Today 17:00", "Fri", "3 days late", "12 Dec". */
export function dueLabel(row: Pick<TaskRow, "dueAt" | "allDay">, now = Date.now()): { text: string; late: boolean } | null {
  if (row.dueAt === undefined) return null;
  const today = startOfLocalDay(now);
  const day = startOfLocalDay(row.dueAt);
  const days = Math.round((day - today) / DAY_MS);
  const at = row.allDay ? "" : ` ${time(row.dueAt)}`;
  const late = row.allDay ? day < today : row.dueAt < now;
  if (late) {
    if (days === 0) return { text: `Today${at}`, late };
    if (days === -1) return { text: "Yesterday", late };
    if (days > -14) return { text: `${-days} days late`, late };
  }
  if (days === 0) return { text: `Today${at}`, late };
  if (days === 1) return { text: `Tomorrow${at}`, late };
  if (days > 1 && days < 7) return { text: `${new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(row.dueAt)}${at}`, late };
  const sameYear = new Date(row.dueAt).getFullYear() === new Date(now).getFullYear();
  return {
    text: new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) }).format(row.dueAt),
    late,
  };
}

/** A school task's notes arrive as HTML; the page shows their words. */
export function plainNotes(html: string | undefined) {
  if (!html) return "";
  const spaced = wordsWithoutEmbeds(html).replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "");
  const decoded = spaced
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return decoded.replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}
