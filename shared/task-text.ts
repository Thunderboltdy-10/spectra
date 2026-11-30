/*
 * Tasks (docs/workspace/04-calendar-tasks.md, "Tasks"): quick add reads a due
 * date out of what the person typed ("Bio essay Friday"), in the browser, and
 * the page groups tasks by when they are due. Days are the person's local days.
 */

const DAY_MS = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export type QuickTask = { title: string; dueAt?: number; allDay: boolean; matched?: string };

/** Midnight of the local day holding `at`. */
export function startOfLocalDay(at: number) {
  const date = new Date(at);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}
const addLocalDays = (at: number, days: number) => {
  const date = new Date(at);
  date.setDate(date.getDate() + days);
  return date.getTime();
};

const weekdayIndex = (word: string) => WEEKDAYS.findIndex((day) => day === word || day.slice(0, 3) === word || (word.length >= 3 && day.startsWith(word)));
const monthIndex = (word: string) => MONTHS.findIndex((month) => month === word || (word.length >= 3 && month.startsWith(word)));

const TIME = String.raw`(?:\s+(?:at\s+)?(?<time>\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2}))?`;
const DUE = String.raw`(?:\s+(?:due|by|on|for))?`;

/**
 * "Bio essay Friday" → "Bio essay", due Friday. Understands today, tonight,
 * tomorrow, weekdays ("fri", "next friday"), "in 3 days", "12 Dec", "Dec 12",
 * "12/12" (day first unless `monthFirst`), with an optional time ("at 5pm").
 * Only a date at the end of the text counts, so "Read Monday's notes" stays a title.
 */
export function readQuickTask(text: string, now = Date.now(), options: { monthFirst?: boolean } = {}): QuickTask {
  const raw = text.replace(/\s+/g, " ").trim();
  const today = startOfLocalDay(now);
  const patterns: Array<{ re: RegExp; day: (m: RegExpExecArray) => number | undefined }> = [
    { re: new RegExp(String.raw`${DUE}\s+(?<word>today|tonight)${TIME}$`, "i"), day: () => today },
    { re: new RegExp(String.raw`${DUE}\s+(?<word>tomorrow|tmrw|tmr)${TIME}$`, "i"), day: () => addLocalDays(today, 1) },
    {
      re: new RegExp(String.raw`${DUE}\s+(?<next>next\s+)?(?<weekday>mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)${TIME}$`, "i"),
      day: (m) => {
        const target = weekdayIndex(m.groups!.weekday!.toLowerCase());
        if (target < 0) return undefined;
        const dow = new Date(today).getDay();
        // "next friday" is the Friday of next week; a plain "friday" is the coming one, today included.
        if (m.groups!.next) return addLocalDays(today, 7 - ((dow + 6) % 7) + ((target + 6) % 7));
        return addLocalDays(today, (target - dow + 7) % 7);
      },
    },
    {
      re: new RegExp(String.raw`${DUE}\s+in\s+(?<n>\d{1,3}|a|one|two|three)\s+(?<unit>days?|weeks?)${TIME}$`, "i"),
      day: (m) => {
        const words: Record<string, number> = { a: 1, one: 1, two: 2, three: 3 };
        const n = words[m.groups!.n!.toLowerCase()] ?? Number(m.groups!.n);
        return addLocalDays(today, n * (m.groups!.unit!.toLowerCase().startsWith("w") ? 7 : 1));
      },
    },
    {
      re: new RegExp(String.raw`${DUE}\s+(?<d>\d{1,2})(?:st|nd|rd|th)?\s+(?<month>[a-z]{3,9})${TIME}$`, "i"),
      day: (m) => dateAhead(today, monthIndex(m.groups!.month!.toLowerCase()), Number(m.groups!.d)),
    },
    {
      re: new RegExp(String.raw`${DUE}\s+(?<month>[a-z]{3,9})\s+(?<d>\d{1,2})(?:st|nd|rd|th)?${TIME}$`, "i"),
      day: (m) => dateAhead(today, monthIndex(m.groups!.month!.toLowerCase()), Number(m.groups!.d)),
    },
    {
      re: new RegExp(String.raw`${DUE}\s+(?<a>\d{1,2})[/.](?<b>\d{1,2})${TIME}$`, "i"),
      day: (m) => {
        const [a, b] = [Number(m.groups!.a), Number(m.groups!.b)];
        return options.monthFirst ? dateAhead(today, a - 1, b) : dateAhead(today, b - 1, a);
      },
    },
  ];
  for (const { re, day } of patterns) {
    const match = re.exec(` ${raw}`);
    if (!match) continue;
    const dueDay = day(match);
    const title = ` ${raw}`.slice(0, match.index).trim();
    if (dueDay === undefined || !title) continue;
    const time = readTime(match.groups?.time) ?? (match.groups?.word?.toLowerCase() === "tonight" ? 20 * 60 : undefined);
    if (time === undefined) return { title, dueAt: dueDay, allDay: true, matched: match[0].trim() };
    const at = new Date(dueDay);
    at.setHours(Math.floor(time / 60), time % 60, 0, 0);
    return { title, dueAt: at.getTime(), allDay: false, matched: match[0].trim() };
  }
  return { title: raw, allDay: true };
}

function readTime(value: string | undefined) {
  if (!value) return undefined;
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(value.trim());
  if (!match) return undefined;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const half = match[3]?.toLowerCase();
  if (half === "pm" && hours < 12) hours += 12;
  if (half === "am" && hours === 12) hours = 0;
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : undefined;
}

/** The next time that day and month come round, today included. */
function dateAhead(today: number, month: number, day: number) {
  if (month < 0 || month > 11 || day < 1 || day > 31) return undefined;
  const year = new Date(today).getFullYear();
  for (const candidate of [year, year + 1]) {
    const date = new Date(candidate, month, day);
    if (date.getMonth() !== month) return undefined;
    if (date.getTime() >= today) return date.getTime();
  }
  return undefined;
}

export type TaskGroup = "overdue" | "today" | "week" | "later" | "undated";
export const TASK_GROUPS: ReadonlyArray<{ id: TaskGroup; name: string }> = [
  { id: "overdue", name: "Overdue" },
  { id: "today", name: "Today" },
  { id: "week", name: "This week" },
  { id: "later", name: "Later" },
  { id: "undated", name: "No date" },
];

/** Where a task sits on the Tasks page. A week ends on Sunday night. */
export function taskGroup(task: { dueAt?: number; allDay?: boolean }, now = Date.now()): TaskGroup {
  if (task.dueAt === undefined) return "undated";
  const today = startOfLocalDay(now);
  const tomorrow = addLocalDays(today, 1);
  const overdue = task.allDay ? task.dueAt < today : task.dueAt < now;
  if (overdue) return "overdue";
  if (task.dueAt < tomorrow) return "today";
  const weekEnd = addLocalDays(today, 7 - ((new Date(today).getDay() + 6) % 7));
  return task.dueAt < weekEnd ? "week" : "later";
}

/** How long ago a done task stays: 30 days, then it is gone (04, "How long things stay"). */
export const DONE_TASK_KEEP_MS = 30 * DAY_MS;
