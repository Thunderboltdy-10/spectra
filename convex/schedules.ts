import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { projectsOf } from "./codeProjects";
import { APP_UNAVAILABLE, derivedKey, hostRefusedDelay, postSigned } from "./executionScheduler";
import { platformStopped } from "./platformStop";
import { noteRan } from "./ran";
import { vScheduleWhen } from "./schedulesSchema";
import { isActiveRunStatus } from "./spectraRunLifecycle";
import { requireSpectraActor } from "./spectraShared";
import { dropWrittenDown } from "./threadHistoryShared";
import {
  aboutMail,
  KEPT_RUNS,
  MAX_NAME,
  MAX_SCHEDULES,
  MAX_WORDS,
  nameFrom,
  nextRun,
  ONCE_KEPT_MS,
  PAUSE_AWAY_MS,
  PAUSE_UNOPENED,
  readWhen,
  saysNothing,
  schedulePrompt,
  type ScheduleHas,
  type ScheduleWhen,
} from "../shared/schedules";
import { readTimeZone } from "../shared/zoned-time";

/*
 * Schedules (docs/product/SCHEDULES.md): something Spectra does for someone at
 * a set time.
 *
 *   its time comes → fire → dispatch → /api/spectra/schedules, as the person
 *   → an ordinary run in a conversation out of sight → report → kept here
 *
 * Each wake-up names the time it is for, and starting moves that time on in
 * the same transaction, so two of them run it once. A run may read, search the
 * web, make artifacts and, when that was asked, put email in order; what it
 * may not do is refused where commands run (spectraApplicationWrites.ts), not
 * only in words.
 */

type Ctx = Pick<MutationCtx, "db" | "scheduler">;
type Row = Doc<"schedules">;
type Run = Doc<"scheduleRuns">;

/** A run held up by the platform's switch is looked at again after this. */
const HELD_MS = 30 * 60_000;
/** Longer than any run takes, hand-offs between workers included. */
const LEASE_MS = 45 * 60_000;
const ATTEMPTS = 2;
const RETRY_MS = 10 * 60_000;
/** They have as many AI requests at work as one person may (spectraRuns.ts): soon there is room again. */
const BUSY = "Several AI requests are already running";
const BUSY_MS = 60_000;
/** The run's own last writes come first. */
const FORGET_AFTER_MS = 15 * 60_000;
const SWEEP = 50;
const MADE_KEPT = 40;
/** A one-off somebody read goes sooner. */
const READ_ONCE_KEPT_MS = 7 * 86_400_000;

const schedulesOf = (ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">) =>
  ctx.db.query("schedules").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(60);

async function ownSchedule(ctx: QueryCtx | MutationCtx, id: Id<"schedules">) {
  const actor = await requireSpectraActor(ctx);
  const row = await ctx.db.get(id);
  if (!row || row.accountId !== actor.accountId) throw new Error("SCHEDULE_NOT_FOUND: That schedule isn't there any more.");
  return row;
}

async function ownRun(ctx: QueryCtx | MutationCtx, id: Id<"scheduleRuns">) {
  const run = await ctx.db.get(id);
  if (!run) throw new Error("SCHEDULE_RUN_NOT_FOUND: That result isn't kept any more.");
  return { run, row: await ownSchedule(ctx, run.scheduleId) };
}

async function cancelJob(ctx: Ctx, row: Row) {
  if (row.jobId) await ctx.scheduler.cancel(row.jobId).catch(() => undefined);
}

/** Sets when it runs next, or puts a one-off away when there is no next time. */
async function setNext(ctx: Ctx, row: Row, after: number, patch: Partial<Row> = {}) {
  await cancelJob(ctx, row);
  const when = patch.when ?? row.when;
  const nextAt = nextRun(when, patch.timeZone ?? row.timeZone, after);
  const now = Date.now();
  if (nextAt === null) {
    await ctx.db.patch(row._id, { ...patch, state: "done", pausedBy: undefined, nextAt: now + ONCE_KEPT_MS, jobId: undefined, updatedAt: now });
    return;
  }
  const jobId = await ctx.scheduler.runAt(nextAt, internal.schedules.fire, { id: row._id, at: nextAt });
  await ctx.db.patch(row._id, { ...patch, state: "on", pausedBy: undefined, nextAt, jobId, updatedAt: now });
}

async function pause(ctx: Ctx, row: Row, by: NonNullable<Row["pausedBy"]>, patch: Partial<Row> = {}) {
  await cancelJob(ctx, row);
  await ctx.db.patch(row._id, { ...patch, state: "paused", pausedBy: by, nextAt: undefined, jobId: undefined, updatedAt: Date.now() });
}

/** Begins one run, unless the last one is still at work. */
async function begin(ctx: Ctx, row: Row, now: number): Promise<Id<"scheduleRuns"> | null> {
  const running = row.runningId ? await ctx.db.get(row.runningId) : null;
  if (running?.state === "running" && (running.leaseUntil ?? 0) > now) {
    // One that waits to be tried again goes now.
    if (running.claimedAt || !running.waitUntil) return null;
    await ctx.db.patch(running._id, { waitUntil: undefined });
    await ctx.db.patch(row._id, { againAt: undefined });
    await ctx.scheduler.runAfter(0, internal.schedules.dispatch, { runId: running._id });
    return running._id;
  }
  const runId = await ctx.db.insert("scheduleRuns", { scheduleId: row._id, accountId: row.accountId, state: "running", startedAt: now, leaseUntil: now + LEASE_MS, attempts: 1 });
  await ctx.db.patch(row._id, { runningId: runId });
  await ctx.scheduler.runAfter(0, internal.schedules.dispatch, { runId });
  return runId;
}

/** Its time came. A second wake-up for the same time finds it moved on, and does nothing. */
export const fire = internalMutation({
  args: { id: v.id("schedules"), at: v.number() },
  handler: async (ctx, { id, at }): Promise<Id<"scheduleRuns"> | null> => {
    const found = await ctx.db.get(id);
    if (!found || found.state !== "on" || found.nextAt !== at) return null;
    // This is that job, at work: there is none to cancel.
    const row = { ...found, jobId: undefined };
    const account = await ctx.db.get(row.accountId);
    if (!account || account.status !== "active") return null;
    const now = Date.now();
    if ((await platformStopped(ctx, "background")) || (await platformStopped(ctx, "ai"))) {
      const nextAt = now + HELD_MS;
      await ctx.db.patch(id, { nextAt, jobId: await ctx.scheduler.runAt(nextAt, internal.schedules.fire, { id, at: nextAt }) });
      return null;
    }
    if (now - (account.lastSeenAt ?? account.updatedAt) > PAUSE_AWAY_MS) {
      await pause(ctx, row, "away");
      return null;
    }
    const runId = await begin(ctx, row, now);
    // From now, not from when it was due: times that passed meanwhile are one run, not many.
    await setNext(ctx, row, Math.max(at, now));
    return runId;
  },
});

export const dispatch = internalAction({
  args: { runId: v.id("scheduleRuns") },
  handler: async (ctx, { runId }): Promise<void> => {
    const clerkId = await ctx.runMutation(internal.schedules.claim, { runId });
    if (!clerkId) return;
    try {
      await postSigned("/api/spectra/schedules", { runId, clerkId }, derivedKey("SPECTRA_COLLAB_BRIDGE_KEY", "spectra-event-callback:v1"), "spectra-scheduler");
    } catch (error) {
      await ctx.runMutation(internal.schedules.lost, { runId, error: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
    }
  },
});

/** Everything of theirs that is at work or waiting to be. */
async function atWork(ctx: Ctx, accountId: Id<"accounts">) {
  const rows = await schedulesOf(ctx, accountId);
  const runs = await Promise.all(rows.map((row) => (row.runningId ? ctx.db.get(row.runningId) : null)));
  return runs.filter((run): run is Run => run?.state === "running").sort((a, b) => a.startedAt - b.startedAt);
}

/** One ended or gave up its turn: the next that waits begins. */
async function nextInLine(ctx: Ctx, accountId: Id<"accounts">, now: number) {
  const runs = await atWork(ctx, accountId);
  if (runs.some((run) => run.claimedAt)) return;
  const next = runs.find((run) => (run.waitUntil ?? 0) <= now);
  if (next) await ctx.scheduler.runAfter(0, internal.schedules.dispatch, { runId: next._id });
}

/**
 * Whose run it is, while it still waits to begin. One person's runs go one
 * after another: five set for eight o'clock would otherwise leave no room for
 * what they ask themselves at that moment.
 */
export const claim = internalMutation({
  args: { runId: v.id("scheduleRuns") },
  handler: async (ctx, { runId }): Promise<string | null> => {
    const run = await ctx.db.get(runId);
    if (!run || run.state !== "running" || run.threadId || !(await ctx.db.get(run.scheduleId))) return null;
    const now = Date.now();
    if (run.claimedAt || (await atWork(ctx, run.accountId)).some((other) => other._id !== runId && other.claimedAt)) return null;
    const account = await ctx.db.get(run.accountId);
    if (account?.status !== "active" || !account.clerkId) return null;
    await ctx.db.patch(runId, { claimedAt: now, waitUntil: undefined, leaseUntil: now + LEASE_MS });
    await ctx.db.patch(run.scheduleId, { againAt: undefined });
    return account.clerkId;
  },
});

/** The last answer that said something, for a run to go on from. */
async function lastSaid(ctx: Pick<QueryCtx, "db">, scheduleId: Id<"schedules">) {
  const runs = await ctx.db.query("scheduleRuns").withIndex("by_schedule", (q) => q.eq("scheduleId", scheduleId)).order("desc").take(KEPT_RUNS + 3);
  const last = runs.find((run) => run.state === "done" && run.content);
  const looked = runs.find((run) => run.state === "done" || run.state === "nothing");
  return last && looked ? { said: last.content!, at: looked.startedAt } : null;
}

/**
 * The app is about to run it: the conversation it runs in, out of everybody's
 * sight, and what it is asked. Asked twice, both get the same conversation,
 * and `beginRun` starts one run for one key.
 */
export const prepare = mutation({
  args: { runId: v.id("scheduleRuns") },
  handler: async (ctx, { runId }) => {
    const actor = await requireSpectraActor(ctx);
    const { run, row } = await ownRun(ctx, runId);
    if (run.state !== "running") return null;
    const now = Date.now();
    const mail = aboutMail(row.words);
    const project = (await projectsOf(ctx, row.accountId)).some((unit) => !unit.removedAt && unit.code?.repository && row.words.toLocaleLowerCase().includes(unit.title.toLocaleLowerCase()));
    const last = await lastSaid(ctx, row._id);
    const threadId = run.threadId ?? (await ctx.db.insert("spectraThreads", {
      ownerAccountId: actor.accountId, schoolId: actor.schoolId, title: row.name, titleSetByOwner: true, origin: "chat", status: "active",
      scheduleRunId: runId, messageCount: 0, readSchemaVersion: 1, createdAt: now, updatedAt: now,
    }));
    if (!run.threadId) await ctx.db.patch(runId, { threadId });
    return {
      threadId, key: `schedule:${runId}:${run.attempts}`, timeZone: row.timeZone,
      prompt: schedulePrompt({ name: row.name, words: row.words, when: row.when as ScheduleWhen, mail, project, last: last && { ...last, timeZone: row.timeZone } }),
    };
  },
});

/** What a schedule's run may touch, for the run itself (run/harness/attempt.ts). Null: an ordinary conversation. */
export const forRun = query({
  args: { threadId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const id = ctx.db.normalizeId("spectraThreads", args.threadId);
    const thread = id ? await ctx.db.get(id) : null;
    if (!thread?.scheduleRunId || thread.ownerAccountId !== actor.accountId) return null;
    const run = await ctx.db.get(thread.scheduleRunId);
    const row = run ? await ctx.db.get(run.scheduleId) : null;
    return row ? { mail: aboutMail(row.words), made: (row.made ?? []).map(String) } : { mail: false, made: [] as string[] };
  },
});

/** Only the last results are kept, and the newest run whatever came of it. */
async function trim(ctx: Ctx, scheduleId: Id<"schedules">) {
  const runs = await ctx.db.query("scheduleRuns").withIndex("by_schedule", (q) => q.eq("scheduleId", scheduleId)).order("desc").take(60);
  let results = 0;
  for (const [index, run] of runs.entries()) {
    if (run.state === "done" && (results += 1) <= KEPT_RUNS) continue;
    if (index > 0 && run.state !== "running") await dropRun(ctx, run);
  }
}

async function dropRun(ctx: Ctx, run: Run) {
  if (run.threadId) await ctx.scheduler.runAfter(0, internal.schedules.forget, { threadId: run.threadId });
  await ctx.db.delete(run._id);
}

async function fail(ctx: Ctx, run: Run, error: string, now: number, waitMs = RETRY_MS) {
  if (run.threadId) await ctx.scheduler.runAfter(FORGET_AFTER_MS, internal.schedules.forget, { threadId: run.threadId });
  console.warn("[spectra.schedules.failed]", JSON.stringify({ attempts: run.attempts, error: error.slice(0, 160) }));
  const turnedAway = error.startsWith(APP_UNAVAILABLE) || error.includes(BUSY);
  if (run.attempts < ATTEMPTS || turnedAway) {
    // Nothing ran when the host turned it away, so that uses up no try. It still ends within a day.
    if (!turnedAway || now - run.startedAt < 86_400_000) {
      await ctx.db.patch(run._id, { attempts: run.attempts + (turnedAway ? 0 : 1), threadId: undefined, claimedAt: undefined, waitUntil: now + waitMs, error, leaseUntil: now + waitMs + LEASE_MS });
      await ctx.scheduler.runAfter(waitMs, internal.schedules.dispatch, { runId: run._id });
      if (waitMs > BUSY_MS && (await ctx.db.get(run.scheduleId))) await ctx.db.patch(run.scheduleId, { againAt: now + waitMs });
      await nextInLine(ctx, run.accountId, now);
      return;
    }
  }
  await ctx.db.patch(run._id, { state: "failed", endedAt: now, leaseUntil: undefined, threadId: undefined, error });
  const row = await ctx.db.get(run.scheduleId);
  if (row) await noteSchedule(ctx, run, row.name, now, { ok: false, error: "It didn't finish after several tries." });
  if (row) await ctx.db.patch(row._id, { ...(row.runningId === run._id ? { runningId: undefined, againAt: undefined } : {}), lastAt: now, lastEnd: "failed", updatedAt: now });
  await trim(ctx, run.scheduleId);
  await nextInLine(ctx, run.accountId, now);
}

/** Its line in Settings, "What ran by itself". The answer itself stays with the schedule. */
const noteSchedule = (ctx: Ctx, run: Run, name: string, now: number, how: { ok: boolean; out?: string; error?: string }) =>
  noteRan(ctx, run.accountId, { key: `schedule:${run._id}`, kind: "background", title: name, where: "A schedule", ms: Math.max(0, now - (run.claimedAt ?? run.startedAt)), ...how });

/** Keeps what the run answered, and counts it as unopened until somebody opens it. */
async function keep(ctx: MutationCtx, run: Run, message: Doc<"spectraMessages">, now: number) {
  const row = await ctx.db.get(run.scheduleId);
  await ctx.scheduler.runAfter(FORGET_AFTER_MS, internal.schedules.forget, { threadId: run.threadId! });
  if (!row) return void (await ctx.db.delete(run._id));
  const kept = { endedAt: now, leaseUntil: undefined, threadId: undefined, error: undefined };
  await noteSchedule(ctx, run, row.name, now, { ok: true, out: saysNothing(message.content) ? "There was nothing new to say." : "What it found is with the schedule." });
  const ended = { ...(row.runningId === run._id ? { runningId: undefined, againAt: undefined } : {}), lastAt: now, updatedAt: now };
  if (saysNothing(message.content)) {
    // Nothing to open, so nothing to be new or to be left unopened.
    await ctx.db.patch(run._id, { ...kept, state: "nothing" });
    await ctx.db.patch(row._id, { ...ended, lastEnd: "nothing" });
    return trim(ctx, row._id);
  }
  const { artifacts, sources, widgets } = (message.metadata ?? {}) as { artifacts?: Array<{ id: string; action?: string }>; sources?: unknown; widgets?: unknown };
  await ctx.db.patch(run._id, { ...kept, state: "done", content: message.content, metadata: { ...(artifacts ? { artifacts } : {}), ...(sources ? { sources } : {}), ...(widgets ? { widgets } : {}) } });
  const made = (artifacts ?? []).flatMap((each) => (each.action === "created" ? ctx.db.normalizeId("spectraArtifacts", each.id) ?? [] : []));
  const unopened = row.unopened + 1;
  const next = { ...ended, lastEnd: "done" as const, fresh: true, hasResults: true, unopened, made: [...new Set([...(row.made ?? []), ...made])].slice(-MADE_KEPT) };
  if (row.state === "on" && unopened >= PAUSE_UNOPENED) await pause(ctx, row, "unopened", next);
  else await ctx.db.patch(row._id, next);
  await trim(ctx, row._id);
}

/** How the AI's run ended, read from the run itself, so telling it twice or late changes nothing. */
async function settle(ctx: MutationCtx, run: Run, now: number): Promise<boolean> {
  if (run.state !== "running" || !run.threadId) return false;
  const thread = await ctx.db.get(run.threadId);
  const asked = thread?.lastRunId ? await ctx.db.get(thread.lastRunId) : null;
  if (asked && isActiveRunStatus(asked.status) && (run.leaseUntil ?? 0) > now) return false;
  const answer = asked?.status === "completed"
    ? await ctx.db.query("spectraMessages").withIndex("by_thread_ordinal", (q) => q.eq("threadId", run.threadId!)).order("desc").first()
    : null;
  if (answer?.role === "assistant") {
    await keep(ctx, run, answer, now);
    await nextInLine(ctx, run.accountId, now);
  } else await fail(ctx, run, asked?.error ?? "LOST: The run never came back.", now);
  return true;
}

/** The run is over (run/harness/attempt.ts). */
export const report = mutation({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }): Promise<null> => {
    const actor = await requireSpectraActor(ctx);
    const thread = await ctx.db.get(threadId);
    if (!thread?.scheduleRunId || thread.ownerAccountId !== actor.accountId) return null;
    const run = await ctx.db.get(thread.scheduleRunId);
    if (run && run.threadId === threadId) await settle(ctx, run, Date.now());
    return null;
  },
});

/** The app couldn't begin it. */
export const lost = internalMutation({
  args: { runId: v.id("scheduleRuns"), error: v.string() },
  handler: async (ctx, { runId, error }): Promise<null> => {
    const run = await ctx.db.get(runId);
    if (!run || run.state !== "running") return null;
    const now = Date.now();
    const thread = run.threadId ? await ctx.db.get(run.threadId) : null;
    // It began after all: only the answer to the call was lost.
    if (thread?.lastRunId) return void (await settle(ctx, run, now)), null;
    await fail(ctx, run, error, now, error.startsWith(APP_UNAVAILABLE) ? hostRefusedDelay(run.startedAt, now) : error.includes(BUSY) ? BUSY_MS : RETRY_MS);
    return null;
  },
});

/** The conversation a run was in goes: its answer is kept with the schedule. */
export const forget = internalMutation({
  args: { threadId: v.id("spectraThreads") },
  handler: async (ctx, { threadId }): Promise<null> => {
    const thread = await ctx.db.get(threadId);
    if (!thread?.scheduleRunId) return null;
    const [messages, tabs] = await Promise.all([
      ctx.db.query("spectraMessages").withIndex("by_thread", (q) => q.eq("threadId", threadId)).collect(),
      ctx.db.query("spectraRunTabs").withIndex("by_thread", (q) => q.eq("threadId", threadId)).collect(),
    ]);
    for (const each of [...messages, ...tabs]) await ctx.db.delete(each._id);
    await dropWrittenDown(ctx, threadId);
    await ctx.db.delete(threadId);
    return null;
  },
});

/** They opened Spectra (backgroundWork.ts). One left alone too long goes on, and runs once, however many times passed. */
export const cameBack = internalMutation({
  args: { accountId: v.id("accounts"), timeZone: v.string(), visit: v.boolean() },
  handler: async (ctx, { accountId, timeZone, visit }): Promise<null> => {
    const now = Date.now();
    for (const row of await schedulesOf(ctx, accountId)) {
      // They live by another clock now: its hour is that clock's.
      const moved = row.timeZone === timeZone ? {} : { timeZone };
      if (row.state === "on" && row.timeZone !== timeZone) await setNext(ctx, row, now, moved);
      if (!visit || row.state !== "paused" || row.pausedBy === "person") continue;
      await setNext(ctx, row, now, { ...moved, unopened: 0 });
      await begin(ctx, row, now);
    }
    return null;
  },
});

// ------------------------------------------------------------ The person's

const line = (row: Row) => ({
  id: row._id, name: row.name, words: row.words, when: row.when as ScheduleWhen, timeZone: row.timeZone, state: row.state,
  ...(row.pausedBy ? { pausedBy: row.pausedBy } : {}), ...(row.state === "on" && row.nextAt ? { nextAt: row.nextAt } : {}),
  ...(row.lastAt ? { lastAt: row.lastAt, lastEnd: row.lastEnd } : {}), fresh: row.fresh === true, hasResults: row.hasResults === true, running: row.runningId !== undefined && !row.againAt, ...(row.againAt ? { againAt: row.againAt } : {}),
});
export type ScheduleLine = ReturnType<typeof line>;

/** Every schedule as one line, for Home, the sidebar and the AI. */
export const mine = query({
  args: {},
  handler: async (ctx): Promise<ScheduleLine[]> => {
    const { accountId } = await requireSpectraActor(ctx);
    return (await schedulesOf(ctx, accountId)).map(line);
  },
});

/** One schedule with its last results, newest first. */
export const get = query({
  args: { scheduleId: v.string() },
  handler: async (ctx, args) => {
    const { accountId } = await requireSpectraActor(ctx);
    const id = ctx.db.normalizeId("schedules", args.scheduleId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.accountId !== accountId) return null;
    const runs = await ctx.db.query("scheduleRuns").withIndex("by_schedule", (q) => q.eq("scheduleId", row._id)).order("desc").take(KEPT_RUNS + 3);
    return {
      ...line(row),
      results: runs.filter((run) => run.state === "done").slice(0, KEPT_RUNS).map((run) => ({
        id: run._id, at: run.endedAt ?? run.startedAt, content: run.content ?? "", metadata: run.metadata as Record<string, unknown> | undefined,
        opened: run.openedAt !== undefined, ...(run.continuedIn ? { continuedIn: run.continuedIn } : {}),
      })),
    };
  },
});

/** What they have connected, so only ready-made ones that can work are offered. */
export const has = query({
  args: {},
  handler: async (ctx): Promise<ScheduleHas> => {
    const { accountId } = await requireSpectraActor(ctx);
    const [connections, mailbox, school, projects] = await Promise.all([
      ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(20),
      ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).first(),
      ctx.db.query("schoolSyncStates").withIndex("by_account_integration_kind", (q) => q.eq("accountId", accountId)).first(),
      projectsOf(ctx, accountId),
    ]);
    return {
      mail: Boolean(mailbox) && connections.some((each) => each.state === "active" && each.abilities?.mail === "on"),
      school: Boolean(school),
      projects: projects.filter((unit) => !unit.removedAt && unit.code?.repository).map((unit) => unit.title).slice(0, 20),
    };
  },
});

const cleanWords = (words: string) => {
  const clean = words.replace(/\u0000/g, "").trim().slice(0, MAX_WORDS);
  if (!clean) throw new Error("SCHEDULE_WORDS_REQUIRED: Say what it should do.");
  return clean;
};
const cleanWhen = (when: unknown, timeZone: string, now: number): ScheduleWhen => {
  const clean = readWhen(when);
  if (!clean) throw new Error("SCHEDULE_WHEN_INVALID: Say when it should run.");
  if (nextRun(clean, timeZone, now) === null) throw new Error("SCHEDULE_WHEN_PASSED: That time has already gone. Choose one still to come.");
  return clean;
};
const cleanName = (name: string | undefined, words: string) => name?.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) || nameFrom(words);

/** Deleting one, or a one-off that ran, frees its place. */
async function assertPlace(ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">, except?: Id<"schedules">) {
  const taken = (await schedulesOf(ctx, accountId)).filter((row) => row.state !== "done" && row._id !== except).length;
  if (taken >= MAX_SCHEDULES) throw new Error(`SCHEDULES_FULL: You have ${MAX_SCHEDULES} schedules, which is the most there can be. Delete one to make room.`);
}

export const make = mutation({
  args: { key: v.string(), words: v.string(), when: vScheduleWhen, timeZone: v.string(), name: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ id: Id<"schedules">; name: string; nextAt?: number }> => {
    const { accountId } = await requireSpectraActor(ctx);
    const key = args.key.slice(0, 200);
    const known = (await schedulesOf(ctx, accountId)).find((row) => row.key === key);
    if (known) return { id: known._id, name: known.name, nextAt: known.nextAt };
    await assertPlace(ctx, accountId);
    const now = Date.now();
    const timeZone = readTimeZone(args.timeZone);
    const words = cleanWords(args.words);
    const when = cleanWhen(args.when, timeZone, now);
    const name = cleanName(args.name, words);
    const id = await ctx.db.insert("schedules", { accountId, key, name, words, when, timeZone, state: "on", unopened: 0, createdAt: now, updatedAt: now });
    await setNext(ctx, (await ctx.db.get(id))!, now);
    return { id, name, nextAt: (await ctx.db.get(id))!.nextAt };
  },
});

export const change = mutation({
  args: { scheduleId: v.id("schedules"), words: v.optional(v.string()), when: v.optional(vScheduleWhen), timeZone: v.optional(v.string()), name: v.optional(v.string()), paused: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<{ name: string; nextAt?: number }> => {
    const row = await ownSchedule(ctx, args.scheduleId);
    const now = Date.now();
    const timeZone = args.timeZone ? readTimeZone(args.timeZone) : row.timeZone;
    const words = args.words === undefined ? row.words : cleanWords(args.words);
    // A name made from the words follows them; one that was given stays.
    const name = args.name !== undefined ? cleanName(args.name, words) : words !== row.words && row.name === nameFrom(row.words) ? nameFrom(words) : row.name;
    const patch = { words, name, timeZone };
    if (args.paused === true) {
      if (row.state === "done") throw new Error("SCHEDULE_DONE: That one has run already, so there is nothing to pause.");
      await pause(ctx, row, "person", { ...patch, ...(args.when ? { when: cleanWhen(args.when, timeZone, now) } : {}) });
    } else if (args.when || args.paused === false || timeZone !== row.timeZone) {
      const when = cleanWhen(args.when ?? row.when, timeZone, now);
      if (row.state === "done") await assertPlace(ctx, row.accountId, row._id);
      // A new time doesn't start one they paused.
      if (row.state === "paused" && row.pausedBy === "person" && args.paused === undefined) await ctx.db.patch(row._id, { ...patch, when, updatedAt: now });
      else await setNext(ctx, row, now, { ...patch, when, unopened: 0 });
    } else await ctx.db.patch(row._id, { ...patch, updatedAt: now });
    const { nextAt, state } = (await ctx.db.get(row._id))!;
    return { name, ...(state === "on" ? { nextAt } : {}) };
  },
});

async function removeSchedule(ctx: Ctx, row: Row) {
  await cancelJob(ctx, row);
  for (const run of await ctx.db.query("scheduleRuns").withIndex("by_schedule", (q) => q.eq("scheduleId", row._id)).collect()) await dropRun(ctx, run);
  await ctx.db.delete(row._id);
}

/** With its results. What it made in the Library, and conversations that went on from it, stay. */
export const remove = mutation({
  args: { scheduleId: v.id("schedules") },
  handler: async (ctx, { scheduleId }): Promise<{ name: string }> => {
    const row = await ownSchedule(ctx, scheduleId);
    await removeSchedule(ctx, row);
    await nextInLine(ctx, row.accountId, Date.now());
    return { name: row.name };
  },
});

export const runNow = mutation({
  args: { scheduleId: v.id("schedules") },
  handler: async (ctx, { scheduleId }): Promise<{ name: string; started: boolean }> => {
    const row = await ownSchedule(ctx, scheduleId);
    return { name: row.name, started: (await begin(ctx, row, Date.now())) !== null };
  },
});

/** They opened a result. */
export const seen = mutation({
  args: { runId: v.id("scheduleRuns") },
  handler: async (ctx, { runId }): Promise<null> => {
    const { run, row } = await ownRun(ctx, runId);
    const now = Date.now();
    if (!run.openedAt) await ctx.db.patch(runId, { openedAt: now });
    if (row.fresh || row.unopened) await ctx.db.patch(row._id, { fresh: undefined, unopened: 0, ...(row.state === "done" ? { nextAt: now + READ_ONCE_KEPT_MS } : {}) });
    return null;
  },
});

/** A result taken further: an ordinary conversation that starts with that answer, the same one each time. */
export const takeFurther = mutation({
  args: { runId: v.id("scheduleRuns") },
  handler: async (ctx, { runId }): Promise<{ threadId: Id<"spectraThreads"> }> => {
    const actor = await requireSpectraActor(ctx);
    const { run, row } = await ownRun(ctx, runId);
    const known = run.continuedIn ? await ctx.db.get(run.continuedIn) : null;
    if (known?.status === "active") return { threadId: known._id };
    if (run.state !== "done" || !run.content) throw new Error("SCHEDULE_RUN_NOT_FOUND: That result isn't kept any more.");
    const now = Date.now();
    const threadId = await ctx.db.insert("spectraThreads", {
      ownerAccountId: actor.accountId, schoolId: actor.schoolId, title: row.name, titleGeneratedAt: now, origin: "chat", status: "active",
      messageCount: 1, previewText: run.content.replace(/\s+/g, " ").trim().slice(0, 240), readSchemaVersion: 1, lastMessageAt: now, createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("spectraMessages", { threadId, schoolId: actor.schoolId, role: "assistant", content: run.content, ...(run.metadata ? { metadata: run.metadata } : {}), createdAt: now, ordinal: 1 });
    await ctx.db.patch(runId, { continuedIn: threadId });
    return { threadId };
  },
});

// ----------------------------------------------------------- The heartbeat

const late = (ctx: Pick<QueryCtx, "db">, now: number) =>
  ctx.db.query("schedules").withIndex("by_state_next", (q) => q.eq("state", "on").gt("nextAt", 0).lte("nextAt", now - 60_000));
const finished = (ctx: Pick<QueryCtx, "db">, now: number) =>
  ctx.db.query("schedules").withIndex("by_state_next", (q) => q.eq("state", "done").gt("nextAt", 0).lte("nextAt", now));
const overdue = (ctx: Pick<QueryCtx, "db">, now: number) =>
  ctx.db.query("scheduleRuns").withIndex("by_state_lease", (q) => q.eq("state", "running").lte("leaseUntil", now));

/** Whether a wake-up or a run was lost, or a one-off's time is up (heartbeat.ts). */
export async function schedulesDue(ctx: Pick<QueryCtx, "db">, now: number) {
  return Boolean((await late(ctx, now).first()) ?? (await overdue(ctx, now).first()) ?? (await finished(ctx, now).first()));
}

export const sweep = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ late: number; lost: number; gone: number }> => {
    const now = Date.now();
    const [waiting, lostRuns, gone] = await Promise.all([late(ctx, now).take(SWEEP), overdue(ctx, now).take(SWEEP), finished(ctx, now).take(SWEEP)]);
    for (const row of waiting) await ctx.scheduler.runAfter(0, internal.schedules.fire, { id: row._id, at: row.nextAt! });
    for (const run of lostRuns) if (!(await settle(ctx, run, now))) await fail(ctx, run, run.error ?? "LOST: The run never came back.", now);
    for (const row of gone) await removeSchedule(ctx, row);
    return { late: waiting.length, lost: lostRuns.length, gone: gone.length };
  },
});
