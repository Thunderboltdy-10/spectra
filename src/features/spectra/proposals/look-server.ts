import "server-only";
import { createHash } from "node:crypto";
import { callSpectraModel } from "../ai/harness/model";
import { countedSideWork, mayUseAi } from "../ai/side-usage";
import { calendarItemFromWire, type CalendarItem } from "../calendar/domain/model";
import { outsideItemsBetween } from "../calendar/data/outside-server";
import { readMemory } from "../today/brief-server";
import { nextDay, zonedDay, zonedInstant } from "../today/daily-brief";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { lookPrompt, readLook, type LookContext, type LookFrom, type LookReason } from "../../../../shared/context-look";

/*
 * A look through something new (docs/product/PROPOSALS.md, "When something new
 * comes in"), as the person: what they have, what the school set, what is
 * remembered, read once by the small daily model, which says what is worth a
 * work or a workspace of its own. One call, and none when what there is to read
 * is what the last look read. The queue in convex/backgroundWork.ts says when.
 */

/** Setup looks at everything at once; later only the best one or two are worth a card. */
const MOST = { setup: 6, later: 2 } as const;
const AHEAD_DAYS = 60;
const TASKS = 60;

type Row = Record<string, unknown>;
const rows = (value: unknown, key: string): Row[] => {
  const inner = value && typeof value === "object" ? (value as Row)[key] : undefined;
  return Array.isArray(inner) ? (inner as Row[]) : [];
};
const text = (value: unknown) => (typeof value === "string" ? value : "");
const optional = <T,>(read: Promise<T>, fallback: T) => read.catch(() => fallback);

export type LookAsked = { reason: LookReason; /** The queue's run (convex/backgroundWork.ts). Setup looks on its own. */ lease?: string; timeZone: string; /** What another AI just wrote about them: Memory is still reading it. */ told?: string; /** Setup: where from may be made at once instead of offered. */ make?: LookFrom[] };
export type LookDone = { looked: boolean; made: number; offered: number; waitMs?: number };

/** Their other calendars, for as far ahead as there is something to do about it. */
const OUTSIDE_DAYS = 21;
const OUTSIDE_DATES = 60;
/** Something every week says as much with its next date as with all of them. */
const onceEach = (items: readonly CalendarItem[]) => [...new Map([...items].reverse().map((item) => [item.title.trim().toLowerCase(), item])).values()].reverse();

async function gather({ timeZone, told }: LookAsked, today: string): Promise<LookContext> {
  const from = zonedInstant(today, "00:00", timeZone);
  const midnight = (day: string) => zonedInstant(day, "00:00", timeZone);
  const [there, school, calendar, memory, outside] = await Promise.all([
    convexQuery<object, Pick<LookContext, "workspaces" | "works" | "declined" | "waiting" | "gone" | "artifacts">>("contextLooks:prepare", {}),
    optional(convexQuery<object, unknown>("school:tasks", { view: "current" }), null),
    optional(convexQuery<object, unknown>("calendar:overview", { from, to: zonedInstant(nextDay(today, AHEAD_DAYS), "00:00", timeZone) }), null),
    optional(readMemory(), ""),
    optional(outsideItemsBetween(from, midnight(nextDay(today, OUTSIDE_DAYS)), midnight), [] as CalendarItem[]),
  ]);
  const tasks = rows(school, "tasks")
    .filter((task) => !task.past && (typeof task.dueAt !== "number" || task.dueAt >= from))
    .slice(0, TASKS)
    .map((task) => ({ title: text(task.title), ...(text(task.className) ? { className: text(task.className) } : {}), ...(typeof task.dueAt === "number" ? { due: zonedDay(task.dueAt, timeZone) } : {}) }));
  const set = new Set(tasks.map((task) => task.title.trim().toLowerCase()));
  return {
    today,
    ...there,
    tasks,
    dates: [...rows(calendar, "items").map(calendarItemFromWire), ...onceEach(outside).slice(0, OUTSIDE_DATES)]
      .filter((item) => item.status === "active" && item.startAt !== undefined && !(item.kind === "official_event" && !item.allDay) && item.kind !== "scheduled_work_block" && !set.has(item.title.trim().toLowerCase()))
      .map((item) => ({ title: item.title, day: zonedDay(item.startAt!, timeZone) })),
    memory: [told?.trim() ?? "", memory].filter(Boolean).join("\n\n"),
  };
}

export async function lookThrough(asked: LookAsked, signal: AbortSignal): Promise<LookDone> {
  const setup = asked.reason === "setup";
  const nothing = { looked: false, made: 0, offered: 0 };
  const today = zonedDay(Date.now(), asked.timeZone);
  if (setup) {
    const { go, waitMs } = await convexMutation<object, { go: boolean; waitMs?: number }>("contextLooks:claim", { reason: asked.reason, day: today });
    if (!go) return { ...nothing, ...(waitMs ? { waitMs } : {}) };
  }
  const context = await gather(asked, today);
  const { tasks, dates, artifacts, memory } = context;
  if (!tasks.length && !dates.length && !artifacts.length && !memory) return { ...nothing, looked: true };
  // Only what came in: what a look made of it last time isn't news.
  const news = { tasks, dates, artifacts: artifacts.map(({ id, title }) => [id, title]).sort(), memory, ...(context.gone?.length ? { gone: context.gone } : {}) };
  const mark = createHash("sha256").update(JSON.stringify(news)).digest("hex").slice(0, 40);
  if (!(await convexQuery<object, boolean>("contextLooks:fresh", { mark }))) return nothing;
  if (!(await mayUseAi())) return nothing;
  if (asked.lease && !(await convexMutation<object, { go: boolean }>("backgroundWork:spend", { kind: "look", lease: asked.lease })).go) return nothing;
  const most = setup ? MOST.setup : MOST.later;
  const turn = await countedSideWork(() =>
    callSpectraModel({ messages: lookPrompt(context, { most, setup }), reasoning: "low", purpose: "daily", maxTokens: 4_000, responseFormat: { type: "json_object" }, signal, title: "Spectra look for work" }),
  );
  const { over, ...found } = readLook(turn.text, context, most);
  const kept = await convexMutation<object, { made: number; offered: number; waiting?: number }>("proposals:keepLook", { setup, make: setup ? (asked.make ?? []) : [], ...found, ...(setup ? {} : { over, day: today }) });
  // Found, but there was no room for it: the next news looks again rather than losing it.
  if (!kept.waiting) await convexMutation("contextLooks:looked", { mark, day: today });
  console.info("[spectra:look]", JSON.stringify({ reason: asked.reason, tasks: tasks.length, dates: dates.length, artifacts: artifacts.length, works: found.works.length, spaces: found.workspaces.length, over: over.length, ...kept }));
  return { looked: true, made: kept.made, offered: kept.offered };
}
