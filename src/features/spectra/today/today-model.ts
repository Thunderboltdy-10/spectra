import type { CalendarItem } from "../calendar/domain/model";
import { addLocalDays, startOfLocalDay } from "../calendar/domain/local-days";
import { dayPart } from "./day-sky";
import type { BriefSettled, BriefSuggestion } from "./daily-brief";

/*
 * Home's words (docs/product/HOME.md): a greeting for the hour and one plain
 * sentence about the day. Pure, so the page and its tests agree on them.
 */

export const AGENDA_DAYS = 14;

export function greeting(hour: number, name?: string | null) {
  // An initial alone ("P") reads as a typo, not a name.
  const first = name?.trim().split(/\s+/)[0]?.replace(/\.$/, "");
  // One clock for the greeting and the brief beneath it (dayPart), so they never disagree.
  const day = dayPart(hour);
  const part = day === "night" ? (hour < 5 ? "Still up" : "Good evening") : `Good ${day}`;
  return first && first.length > 1 ? `${part}, ${first}.` : `${part}.`;
}

/** "today", "tomorrow", "on Friday" within the week, else "on 28 Oct". */
export function relativeDay(at: number, now: number) {
  const days = Math.round((startOfLocalDay(at) - startOfLocalDay(now)) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days > 1 && days < 7) return `on ${new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(at)}`;
  return `on ${new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(at)}`;
}

export type TodayAgenda = {
  /** What happens today, in time order. */
  today: CalendarItem[];
  /** Deadlines and plans after today, within AGENDA_DAYS. */
  upcoming: CalendarItem[];
  /** Everything after today within AGENDA_DAYS: lessons and study time as well as what is due. */
  week?: CalendarItem[];
  /** Tasks with no date yet. */
  open: CalendarItem[];
};

const DUE_KINDS = new Set<CalendarItem["kind"]>(["official_deadline", "task", "milestone", "reminder"]);

export function splitAgenda(items: CalendarItem[], unscheduled: CalendarItem[], now: number): TodayAgenda {
  const dayStart = startOfLocalDay(now);
  const tomorrow = addLocalDays(dayStart, 1);
  const horizon = addLocalDays(dayStart, AGENDA_DAYS);
  const live = items.filter((item) => item.status === "active" && typeof item.startAt === "number").sort((a, b) => a.startAt! - b.startAt!);
  return {
    today: live.filter((item) => item.startAt! >= dayStart && item.startAt! < tomorrow),
    upcoming: live.filter((item) => DUE_KINDS.has(item.kind) && item.startAt! >= tomorrow && item.startAt! < horizon),
    week: live.filter((item) => item.startAt! >= tomorrow && item.startAt! < horizon),
    open: unscheduled.filter((item) => item.status === "active"),
  };
}

/**
 * The agenda less what the student told Spectra is done, cancelled or not
 * theirs (the brief's `settled`, read from memory): Home is one workspace, so
 * what they said in a conversation holds here too. Matched by id, and by title
 * for school tasks, which the brief knows by their school record.
 */
export function withoutSettled(agenda: TodayAgenda | null, settled: readonly BriefSettled[] | undefined): TodayAgenda | null {
  if (!agenda || !settled?.length) return agenda;
  const ids = new Set(settled.map((item) => item.id));
  const titles = new Set(settled.map((item) => item.title.trim().toLowerCase()));
  const keep = (item: CalendarItem) => !ids.has(item.id) && !(DUE_KINDS.has(item.kind) && titles.has(item.title.trim().toLowerCase()));
  return {
    today: agenda.today.filter(keep),
    upcoming: agenda.upcoming.filter(keep),
    ...(agenda.week ? { week: agenda.week.filter(keep) } : {}),
    open: agenda.open.filter(keep),
  };
}

/**
 * The day the week opens on: today while anything is left in it, otherwise the
 * next day with something on, so an empty page is never the big one. With
 * nothing all week it is today.
 */
export function leadDay(days: readonly { entries: readonly { item: Pick<CalendarItem, "startAt" | "endAt" | "allDay"> }[] }[], now: number) {
  const left = days.findIndex(({ entries }, index) => (index === 0 ? entries.some(({ item }) => item.allDay || (item.endAt ?? item.startAt ?? 0) > now) : entries.length > 0));
  return Math.max(0, left);
}

/** The same thing on another day: its time of day stays (across a clock change too), and so does its length. */
export function onDay(item: Pick<CalendarItem, "startAt" | "endAt">, day: number) {
  const at = new Date(item.startAt!);
  const startAt = new Date(new Date(day).setHours(at.getHours(), at.getMinutes(), at.getSeconds(), at.getMilliseconds())).getTime();
  return { startAt, endAt: startAt + ((item.endAt ?? item.startAt!) - item.startAt!) };
}

/** The day in one sentence: what Spectra is doing or asking, what is left today, what is next due. */
export function daySentence({ moving, asking = 0, agenda, works = [], now }: { moving: number; /** Threads stopped at a question for the person. */ asking?: number; agenda: TodayAgenda | null; /** The works in progress that have a day. */ works?: readonly { title: string; startAt: number }[]; now: number }) {
  const parts: string[] = [];
  if (moving) parts.push(`Spectra is working on ${moving === 1 ? "a thread" : `${moving} threads`} for you.`);
  if (asking) parts.push(asking === 1 ? "One thread is waiting for your answer." : `${asking} threads are waiting for your answer.`);
  if (agenda) {
    const later = agenda.today.filter((item) => (item.endAt ?? item.startAt ?? 0) > now);
    const classes = later.filter((item) => item.kind === "official_event").length;
    if (classes) parts.push(`${classes === 1 ? "One class" : `${classes} classes`} left today.`);
    const soon = now + AGENDA_DAYS * 86_400_000;
    const next = [
      ...agenda.today.filter((item) => DUE_KINDS.has(item.kind) && (item.startAt ?? 0) > now),
      ...agenda.upcoming,
      ...works.filter((work) => startOfLocalDay(work.startAt) >= startOfLocalDay(now) && work.startAt < soon),
    ].sort((a, b) => (a.startAt ?? Infinity) - (b.startAt ?? Infinity))[0];
    if (next?.startAt) parts.push(`${next.title} is due ${relativeDay(next.startAt, now)}.`);
    else parts.push("Nothing is due in the next two weeks.");
  }
  return parts.join(" ");
}

/**
 * The first brief's story, before Spectra has written one: what is next from
 * School, or where to begin when nothing has a date yet.
 */
export function firstAhead({ agenda, className, now }: { agenda: TodayAgenda | null; className?: string | null; now: number }) {
  const due = [...(agenda?.today ?? []), ...(agenda?.upcoming ?? [])].filter((item) => DUE_KINDS.has(item.kind) && item.startAt);
  const [next, after] = due;
  if (next?.startAt)
    return `${next.title} is due ${relativeDay(next.startAt, now)}${after?.startAt ? `, then ${after.title} ${relativeDay(after.startAt, now)}` : ""}. Spectra writes you a brief like this each morning.`;
  return className
    ? `Nothing is due yet, so this is a good week to get ahead in ${className}. Spectra writes you a brief like this each morning.`
    : "Nothing is due yet, so this is a good week to get ahead. Spectra writes you a brief like this each morning.";
}

/**
 * Three first questions for an account with no threads yet (F9), from what
 * Spectra can already see: the next date from School, the work touched last,
 * a class. Drawn in the brief's own suggestion rows; each waits in the field.
 */
export function firstQuestions({
  agenda,
  recentWork,
  className,
  now,
}: {
  agenda: TodayAgenda | null;
  recentWork?: { title: string } | null;
  className?: string | null;
  now: number;
}): BriefSuggestion[] {
  const clip = (text: string, length: number) => (text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text);
  const due = [...(agenda?.today ?? []), ...(agenda?.upcoming ?? [])].find((item) => DUE_KINDS.has(item.kind) && item.startAt);
  const questions: BriefSuggestion[] = [];
  if (due?.startAt)
    questions.push({
      kind: "ask",
      title: `Get started on ${clip(due.title, 40)}`,
      why: `It's due ${relativeDay(due.startAt, now)}.`,
      prompt: `Help me get started on ${due.title}, due ${relativeDay(due.startAt, now)}: what is left, and what should I do first?`,
    });
  if (recentWork?.title)
    questions.push({
      kind: "ask",
      title: `Ask about ${clip(recentWork.title, 40)}`,
      why: "It's what you opened last.",
      prompt: `Read ${recentWork.title} and tell me the one thing that would improve it most.`,
    });
  if (className)
    questions.push({
      kind: "ask",
      title: `Quiz me on ${clip(className, 40)}`,
      why: "A few questions show what to revise.",
      prompt: `Ask me five quick questions on what we are studying in ${className}, one at a time.`,
    });
  const fallbacks: BriefSuggestion[] = [
    { kind: "ask", title: "Plan the next two weeks", why: "See what's coming and when to do it.", prompt: "Look at what's coming up in my calendar and tasks, and plan the next two weeks with me." },
    { kind: "ask", title: "Explain something I'm stuck on", why: "Step by step, at your pace.", prompt: "I'm stuck on something in class. Ask me what it is, then explain it step by step." },
    { kind: "ask", title: "Make a revision plan", why: "Short sessions, spread out.", prompt: "Help me make a revision plan for my next test, in short sessions spread over the days before it." },
  ];
  for (const fallback of fallbacks) if (questions.length < 3) questions.push(fallback);
  return questions.slice(0, 3);
}
