import "server-only";
import { createHash } from "node:crypto";
import { callSpectraModel } from "../ai/harness/model";
import { countedSideWork, mayUseAi } from "../ai/side-usage";
import { calendarItemFromWire } from "../calendar/domain/model";
import { readMemory } from "../today/brief-server";
import { nextDay, zonedDay, zonedInstant } from "../today/daily-brief";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { lookPrompt, readLook, type LookContext, type LookFrom, type LookReason } from "../../../../shared/context-look";

/*
 * A look through something new (docs/product/PROPOSALS.md, "When something new
 * comes in"), as the person: what they have, what the school set, what is
 * remembered, read once by the small daily model, which says what is worth a
 * work or a workspace of its own. One call, and none when there is nothing to
 * read or when it isn't time for one.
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

export type LookAsked = { reason: LookReason; timeZone: string; /** What another AI just wrote about them: Memory is still reading it. */ told?: string; /** Setup: where from may be made at once instead of offered. */ make?: LookFrom[] };
export type LookDone = { looked: boolean; made: number; offered: number; waitMs?: number };

async function gather({ timeZone, told }: LookAsked, today: string): Promise<LookContext> {
  const from = zonedInstant(today, "00:00", timeZone);
  const [there, school, calendar, memory] = await Promise.all([
    convexQuery<object, Pick<LookContext, "workspaces" | "works" | "declined" | "artifacts">>("contextLooks:prepare", {}),
    optional(convexQuery<object, unknown>("school:tasks", { view: "current" }), null),
    optional(convexQuery<object, unknown>("calendar:overview", { from, to: zonedInstant(nextDay(today, AHEAD_DAYS), "00:00", timeZone) }), null),
    optional(readMemory(), ""),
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
    dates: rows(calendar, "items")
      .map(calendarItemFromWire)
      .filter((item) => item.status === "active" && item.startAt !== undefined && !(item.kind === "official_event" && !item.allDay) && item.kind !== "scheduled_work_block" && !set.has(item.title.trim().toLowerCase()))
      .map((item) => ({ title: item.title, day: zonedDay(item.startAt!, timeZone) })),
    memory: [told?.trim() ?? "", memory].filter(Boolean).join("\n\n"),
  };
}

export async function lookThrough(asked: LookAsked, signal: AbortSignal): Promise<LookDone> {
  const setup = asked.reason === "setup";
  const today = zonedDay(Date.now(), asked.timeZone);
  const { go, waitMs } = await convexMutation<object, { go: boolean; waitMs?: number }>("contextLooks:claim", { reason: asked.reason, day: today });
  if (!go) return { looked: false, made: 0, offered: 0, ...(waitMs ? { waitMs } : {}) };
  const context = await gather(asked, today);
  if (!context.tasks.length && !context.dates.length && !context.artifacts.length && !context.memory) return { looked: true, made: 0, offered: 0 };
  // Only what came in: what a look made of it last time isn't news.
  const { tasks, dates, artifacts, memory } = context;
  const news = { tasks, dates, artifacts: artifacts.map(({ id, title }) => [id, title]).sort(), memory };
  const mark = createHash("sha256").update(JSON.stringify(news)).digest("hex").slice(0, 40);
  if (!(await convexMutation<object, { fresh: boolean }>("contextLooks:begin", { reason: asked.reason, day: today, mark })).fresh) return { looked: false, made: 0, offered: 0 };
  if (!(await mayUseAi())) return { looked: false, made: 0, offered: 0 };
  const most = setup ? MOST.setup : MOST.later;
  const turn = await countedSideWork(() =>
    callSpectraModel({ messages: lookPrompt(context, { most, setup }), reasoning: "low", purpose: "daily", maxTokens: 4_000, responseFormat: { type: "json_object" }, signal, title: "Spectra look for work" }),
  );
  const found = readLook(turn.text, context, most);
  if (!found.works.length && !found.workspaces.length) return { looked: true, made: 0, offered: 0 };
  return { looked: true, ...(await convexMutation<object, { made: number; offered: number }>("proposals:keepLook", { setup, make: setup ? (asked.make ?? []) : [], ...found })) };
}
