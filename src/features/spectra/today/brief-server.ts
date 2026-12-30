import "server-only";
import { callSpectraModel } from "../ai/harness/model";
import { ProviderUnavailableError } from "../ai/harness/types";
import { countedSideWork } from "../ai/side-usage";
import { calendarItemFromWire, type CalendarItem } from "../calendar/domain/model";
import { outsideItemsBetween } from "../calendar/data/outside-server";
import { plainTextFromStored } from "../rich-content/adapters";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import type { MemoryHead } from "../../../../shared/memory-files";
import { reviewedWeek } from "../../../../shared/week-review";
import {
  briefMessages,
  nextDay,
  parseBrief,
  plainBrief,
  REVIEW_SUGGESTIONS,
  zonedInstant,
  type BriefContext,
  type BriefContextItem,
  type BriefWeek,
} from "./daily-brief";

/*
 * Writing the morning brief (docs/product/HOME.md, "The morning brief"), as
 * the student: from Home when it opens, or from the scheduler before they
 * wake. Everything it reads goes through the student's own queries, so it
 * sees exactly what they may see. The claim lets one writer through per day.
 */

const AGENDA_DAYS = 14;
/** A quiet fortnight still has something on the way. */
const LOOK_AHEAD_DAYS = 45;
const MODEL_ATTEMPTS = 2;
const DUE_KINDS = new Set<CalendarItem["kind"]>(["official_deadline", "task", "milestone", "reminder"]);

type Row = Record<string, unknown>;

const rows = (value: unknown, key: string): Row[] => {
  if (Array.isArray(value)) return value as Row[];
  const inner = value && typeof value === "object" ? (value as Row)[key] : undefined;
  return Array.isArray(inner) ? (inner as Row[]) : [];
};
const text = (value: unknown) => (typeof value === "string" ? value : "");
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** A part that cannot be read is left out rather than failing the brief. */
const optional = <T,>(read: Promise<T>, fallback: T) => read.catch(() => fallback);

/** `review`: also what the week held, for the Sunday review. */
export async function gatherBriefContext(day: string, timeZone: string, review = false): Promise<BriefContext> {
  const todayStart = zonedInstant(day, "00:00", timeZone);
  const yesterdayStart = zonedInstant(nextDay(day, -1), "00:00", timeZone);
  const tomorrowStart = zonedInstant(nextDay(day), "00:00", timeZone);
  const horizon = zonedInstant(nextDay(day, AGENDA_DAYS), "00:00", timeZone);
  const farHorizon = zonedInstant(nextDay(day, LOOK_AHEAD_DAYS), "00:00", timeZone);
  const yesterday = (at: number | undefined) => at !== undefined && at >= yesterdayStart && at < todayStart;

  const week = review ? reviewedWeek(day) : null;
  const weekStart = week ? zonedInstant(week, "00:00", timeZone) : 0;
  // Sunday's own hours count in the week it closes; Monday's do not.
  const weekEnd = week ? zonedInstant(nextDay(week, 7), "00:00", timeZone) : 0;
  const [threadPage, artifacts, calendar, school, workspaces, memory, mail, held, outside, units] = await Promise.all([
    optional(convexQuery<object, unknown>("spectraThreads:list", { limit: week ? 60 : 30 }), null),
    optional(convexQuery<object, unknown>("spectraArtifacts:list", { placement: "all", limit: 40 }), null),
    optional(convexQuery<object, unknown>("calendar:overview", { from: todayStart, to: farHorizon }), null),
    optional(convexQuery<object, unknown>("school:tasks", { view: "current" }), null),
    optional(convexQuery<object, unknown>("spectraWorkspaces:list", {}), null),
    optional(readMemory(), ""),
    optional(readMail(yesterdayStart - MAIL_DAYS * 86_400_000), [] as KeptMail[]),
    week ? optional(readWeek(weekStart, weekEnd), null) : Promise.resolve(null),
    // Their Google and Outlook calendars, for what today holds and how full the days ahead are.
    optional(outsideItemsBetween(todayStart, horizon, (day) => zonedInstant(day, "00:00", timeZone)), [] as CalendarItem[]),
    readUnits(),
  ]);

  const going = units.filter((unit) => text(unit.status) === "active").map(unitItem);
  const threads = rows(threadPage, "threads").filter((thread) => text(thread.status) === "active");
  const works = rows(artifacts, "artifacts")
    .filter(
      (work) =>
        text(work.status) === "active" &&
        text(work.blueprintKey) !== "thread_reference" &&
        !(Array.isArray(work.tags) && work.tags.includes("managebac")),
    )
    .sort((a, b) => (num(b.updatedAt) ?? 0) - (num(a.updatedAt) ?? 0));
  const workItem = (work: Row): BriefContextItem => ({
    id: text(work._id),
    title: text(work.title) || "Untitled",
    ...(text(work.summary) ? { note: text(work.summary) } : {}),
    at: num(work.updatedAt),
    type: text(work.blueprintKey),
  });

  const items = [...rows(calendar, "items").map(calendarItemFromWire), ...outside];
  const live = items.filter((item) => item.status === "active" && item.startAt !== undefined);
  const agendaItem = (item: CalendarItem): BriefContextItem => ({
    id: item.id,
    title: item.title,
    ...(item.notes ? { note: item.notes } : {}),
    at: item.startAt,
  });

  // School tasks not on the calendar yet are still coming; the calendar's own copy wins.
  const dueItems = live.filter((item) => DUE_KINDS.has(item.kind) && item.startAt! >= tomorrowStart);
  const onCalendar = new Set(dueItems.map((item) => item.title.trim().toLowerCase()));
  const schoolComing = rows(school, "tasks").flatMap((task): BriefContextItem[] => {
    const at = num(task.dueAt);
    if (task.past || at === undefined || at < tomorrowStart || onCalendar.has(text(task.title).trim().toLowerCase())) return [];
    return [{ id: `school:${text(task.recordId)}`, title: text(task.title), ...(text(task.className) ? { note: text(task.className) } : {}), at }];
  });
  const coming = [...dueItems.map(agendaItem), ...schoolComing].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));

  return {
    day,
    timeZone,
    yesterdayThreads: threads
      .filter((thread) => yesterday(num(thread.lastMessageAt) ?? num(thread.updatedAt)))
      .map((thread) => ({
        id: text(thread._id),
        title: text(thread.title) || "Untitled thread",
        note: plainTextFromStored(text(thread.summaryShort) || text(thread.previewText)),
      })),
    yesterdayWorks: works.filter((work) => yesterday(num(work.updatedAt))).map(workItem),
    recentWorks: works.slice(0, 12).map(workItem),
    today: live.filter((item) => item.startAt! >= todayStart && item.startAt! < tomorrowStart).map(agendaItem),
    due: coming.filter((item) => (item.at ?? 0) < horizon),
    later: coming.filter((item) => (item.at ?? 0) >= horizon),
    places: rows(workspaces, "workspaces")
      .filter((workspace) => text(workspace.status) !== "archived")
      .map((workspace) => text(workspace.title))
      .filter(Boolean)
      .slice(0, 20),
    late: rows(school, "tasks")
      .filter((task) => !task.past && num(task.dueAt) !== undefined && num(task.dueAt)! < todayStart)
      .map((task) => ({
        id: `school:${text(task.recordId)}`,
        title: text(task.title),
        ...(text(task.className) ? { note: text(task.className) } : {}),
        at: num(task.dueAt),
      })),
    open: rows(calendar, "unscheduledTasks")
      .map(calendarItemFromWire)
      .filter((item) => item.status === "active")
      .map(agendaItem),
    ...(going.length ? { going } : {}),
    ...(memory ? { memory } : {}),
    ...(mail.length
      ? {
          mail: [...mail]
            .sort((a, b) => Number(b.unread) - Number(a.unread) || b.receivedAt - a.receivedAt)
            .map((email) => ({ id: `mail:${email.id}`, title: `${email.from}: ${email.subject}${email.unread ? " (unread)" : ""}`, note: email.snippet, at: email.receivedAt })),
        }
      : {}),
    ...(held
      ? {
          week: {
            ...held,
            finished: units.filter((unit) => text(unit.status) === "completed" && (num(unit.updatedAt) ?? 0) >= weekStart && (num(unit.updatedAt) ?? 0) < weekEnd).map(unitItem),
            going,
            threads: threads
              .filter((thread) => {
                const at = num(thread.lastMessageAt) ?? num(thread.updatedAt) ?? 0;
                return at >= weekStart && at < weekEnd;
              })
              .map((thread) => ({ id: text(thread._id), title: text(thread.title) || "Untitled thread", note: plainTextFromStored(text(thread.summaryShort) || text(thread.previewText)) })),
            works: works.filter((work) => (num(work.updatedAt) ?? 0) >= weekStart && (num(work.updatedAt) ?? 0) < weekEnd).map(workItem),
          } satisfies BriefWeek,
        }
      : {}),
  };
}

/** Email the brief weighs: the last few days of what was kept (convex/mailStore.ts). */
const MAIL_DAYS = 3;
const MAIL_READ = 25;
type KeptMail = { id: string; from: string; subject: string; snippet: string; receivedAt: number; unread: boolean };

async function readMail(since: number) {
  return convexQuery<object, KeptMail[]>("mailStore:recent", { since, limit: MAIL_READ });
}

/** Their works, as the brief reads them. */
async function readUnits() {
  const units = await optional(convexQuery<object, unknown>("workUnits:list", {}), null);
  return (Array.isArray(units) ? (units as Row[]) : []).filter((unit) => unit.fixture !== true);
}

const unitItem = (unit: Row): BriefContextItem => ({
  id: `unit:${text(unit.workUnitId)}`,
  title: text(unit.title),
  note: [text(unit.goal), text(unit.cardMessage), text(unit.dueDay) ? `due ${text(unit.dueDay)}${text(unit.dueTime) ? ` ${text(unit.dueTime)}` : ""}` : ""].filter(Boolean).join(". "),
});

/** What the week held that is not in the lists the brief already reads: what was due, and email. */
async function readWeek(from: number, to: number): Promise<Omit<BriefWeek, "threads" | "works" | "finished" | "going">> {
  const [calendar, received, sent] = await Promise.all([
    optional(convexQuery<object, unknown>("calendar:overview", { from, to }), null),
    optional(convexQuery<object, KeptMail[]>("mailStore:recent", { since: from, limit: 60 }), [] as KeptMail[]),
    optional(convexQuery<object, number>("mail:sentBetween", { from, to }), 0),
  ]);
  const due = rows(calendar, "items")
    .map(calendarItemFromWire)
    .filter((item) => DUE_KINDS.has(item.kind) && item.startAt !== undefined && item.startAt >= from && item.startAt < to)
    .map((item) => ({ id: item.id, title: item.title, at: item.startAt, ...(item.status !== "active" ? { note: item.status } : {}) }));
  return { due, emailsReceived: received.filter((mail) => mail.receivedAt < to).length, emailsSent: sent };
}

/** Topics read in full: the ones touched most lately, where "that task is done" lands. */
const MEMORY_TOPICS_READ = 3;
const MEMORY_TOPIC_CHARS = 1_000;

/**
 * The student's memory as the brief reads it: what Spectra knows about them,
 * their preferences, every topic's summary and the latest topics in full.
 * Nothing when they turned memory off.
 */
export async function readMemory() {
  const head = await convexQuery<object, MemoryHead>("spectraMemory:head", {});
  if (!head?.enabled) return "";
  const latest = [...head.topics].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MEMORY_TOPICS_READ);
  const topics = await Promise.all(
    latest.map((topic) =>
      optional(
        convexQuery<object, { title: string; content: string } | null>("spectraMemory:readTopic", { slug: topic.slug }),
        null,
      ),
    ),
  );
  const parts = [
    head.about.trim() ? `About them:\n${head.about.trim()}` : "",
    head.preferences.trim() ? `Their preferences:\n${head.preferences.trim()}` : "",
    head.topics.length
      ? `Topics:\n${head.topics.map((topic) => `- ${topic.title}: ${topic.summary}${topic.source === "passport" ? ` (brought from ${topic.origin || "another AI"}: background, may be dated)` : ""}`).join("\n")}`
      : "",
    ...topics.flatMap((topic) =>
      topic?.content.trim() ? [`${topic.title}:\n${topic.content.trim().slice(0, MEMORY_TOPIC_CHARS)}`] : [],
    ),
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** The model's brief, topped up where it came back thin; the plain one if the model can't. */
async function composeBrief(context: BriefContext, signal: AbortSignal) {
  const plain = plainBrief(context);
  for (let attempt = 0; attempt < MODEL_ATTEMPTS; attempt += 1) {
    try {
      const turn = await callSpectraModel({
        messages: briefMessages(context),
        reasoning: "medium",
        purpose: "daily",
        // Reasoning counts against this; a tight limit leaves no room for the answer.
        maxTokens: 8_000,
        responseFormat: { type: "json_object" },
        signal,
        title: "Spectra morning brief",
      });
      const written = parseBrief(turn.text, context);
      const suggestions = [
        ...written.suggestions,
        ...plain.suggestions.filter((move) => !written.suggestions.some((kept) => kept.kind === move.kind)),
      ].slice(0, written.review ? REVIEW_SUGGESTIONS : Math.max(written.suggestions.length, 4));
      return {
        recap: written.recap,
        ahead: written.ahead ?? plain.ahead,
        ...(written.review ? { review: written.review } : {}),
        suggestions,
        ...(written.settled ? { settled: written.settled } : {}),
      };
    } catch (error) {
      // A failed attempt falls through to the next, then to the plain brief.
      // A model out of reach was already tried on every route.
      if (signal.aborted || error instanceof ProviderUnavailableError) break;
    }
  }
  return plain;
}

/** Writes the day's brief unless it is written or being written; true when this call wrote it. */
export async function writeMorningBrief({ day, timeZone, signal }: { day: string; timeZone: string; signal: AbortSignal }) {
  const claimed = await convexMutation<{ day: string }, boolean>("dailyBriefs:claim", { day });
  if (!claimed) return false;
  try {
    // Written once: Monday's brief leaves Sunday's review as it is, and writes one only for whoever has none.
    const reviewed = reviewedWeek(day) && (await optional(convexQuery<{ day: string }, { reviewed?: boolean } | null>("dailyBriefs:today", { day }), null))?.reviewed;
    const context = await gatherBriefContext(day, timeZone, !reviewed);
    await convexMutation("dailyBriefs:save", { day, ...(await countedSideWork(() => composeBrief(context, signal))) });
    return true;
  } catch (error) {
    await convexMutation("dailyBriefs:save", { day, failed: true }).catch(() => undefined);
    throw error;
  }
}
