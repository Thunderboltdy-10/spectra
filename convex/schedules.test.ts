/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

/*
 * Schedules (docs/product/SCHEDULES.md): five at most, on time and once, paused
 * when nobody looks and resumed once. The app that runs them is a stand-in
 * here: it prepares the run, answers with what the test says, and reports.
 */

const modules = import.meta.glob("./**/*.ts");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A Monday at 07:00 in Madrid. */
const NOW = Date.parse("2026-01-12T06:00:00Z");
const ZONE = "Europe/Madrid";
const person = (subject: string) => ({ subject, email: `${subject}@example.test`, emailVerified: true });

let t: ReturnType<typeof convexTest>;
let accountId: Id<"accounts">;
let schoolId: Id<"schools">;
/** What the next runs answer; an Error is a run that fails. */
let answers: Array<string | Error>;
let asked: string[];
let refuse: Response | null;
/** Set: runs stay at work until the test ends them. */
let held: Array<() => Promise<void>> | null;

const ana = () => t.withIdentity(person("ana"));
const at = (hour: string, day = "2026-01-12") => Date.parse(`${day}T${hour}:00+01:00`);
const schedules = () => t.run((ctx) => ctx.db.query("schedules").collect());
const runs = () => t.run((ctx) => ctx.db.query("scheduleRuns").collect());
const make = (words = "What is due tomorrow", when: object = { every: "day", time: "08:00" }, key = words) =>
  ana().mutation(api.schedules.make, { key, words, when: when as never, timeZone: ZONE });

/** The clock goes to a moment, stopping for everything that wakes up on the way. */
async function until(moment: number) {
  while (Date.now() < moment) {
    vi.advanceTimersByTime(Math.min(moment - Date.now(), 10 * 60_000));
    await t.finishInProgressScheduledFunctions();
  }
  for (let round = 0; round < 6; round += 1) {
    vi.advanceTimersByTime(5);
    await t.finishInProgressScheduledFunctions();
  }
}
const visit = async () => {
  await t.run((ctx) => ctx.db.patch(accountId, { lastSeenAt: Date.now() }));
  await ana().mutation(api.backgroundWork.opened, { timeZone: ZONE });
  await until(Date.now() + 1_000);
};

/** The app, as /api/spectra/schedules and the run it starts would do. */
async function app(body: { runId: Id<"scheduleRuns">; clerkId: string }) {
  if (refuse) return refuse;
  const prepared = await t.withIdentity(person(body.clerkId)).mutation(api.schedules.prepare, { runId: body.runId });
  if (!prepared) return Response.json({ ok: true });
  asked.push(prepared.prompt);
  const said = answers.shift() ?? "Two things are due.";
  if (held) held.push(() => finish(prepared, said, body.clerkId));
  else await finish(prepared, said, body.clerkId);
  return Response.json({ ok: true });
}

async function finish(prepared: { threadId: Id<"spectraThreads">; prompt: string; key: string }, said: string | Error, clerkId: string) {
  await t.run(async (ctx) => {
    const now = Date.now();
    const failed = said instanceof Error;
    const aiRun = await ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, sourceSurface: "chat", status: failed ? "failed" : "completed", phase: "reading", userPrompt: "x", threadId: prepared.threadId, executionId: "e", submissionKey: prepared.key, ...(failed ? { error: said.message } : {}), createdAt: now, updatedAt: now } as never);
    await ctx.db.insert("spectraMessages", { threadId: prepared.threadId, role: "user", content: prepared.prompt, createdAt: now, ordinal: 1 });
    if (!failed) await ctx.db.insert("spectraMessages", { threadId: prepared.threadId, role: "assistant", content: said, metadata: { hasOperationalTrace: true }, createdAt: now, ordinal: 2 });
    await ctx.db.patch(prepared.threadId, { lastRunId: aiRun });
  });
  await t.withIdentity(person(clerkId)).mutation(api.schedules.report, { threadId: prepared.threadId });
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("SPECTRA_COLLAB_BRIDGE_KEY", "k".repeat(48));
  vi.stubEnv("SPECTRA_APP_URL", "https://app.example.test");
  answers = [];
  asked = [];
  refuse = null;
  held = null;
  t = convexTest(schema, modules);
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) =>
    new URL(String(input)).pathname === "/api/spectra/schedules" ? app(JSON.parse(String(init.body))) : Response.json({}));
  await t.run(async (ctx) => {
    schoolId = await ctx.db.insert("schools", { name: "S", slug: "s", verifiedDomains: [], status: "active", timezone: ZONE, policyVersion: 1, createdAt: NOW, updatedAt: NOW });
    for (const name of ["ana", "ben"]) {
      const id = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", lastSeenAt: NOW, createdAt: NOW, updatedAt: NOW });
      await ctx.db.insert("schoolMemberships", { accountId: id, schoolId, role: "student", status: "active", joinedAt: NOW, createdAt: NOW, updatedAt: NOW });
      if (name === "ana") accountId = id;
    }
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("keeping five", () => {
  it("refuses a sixth, and deleting one or a one-off that ran frees a place", async () => {
    for (const words of ["a", "b", "c", "d"]) await make(words);
    const once = await make("once", { every: "once", day: "2026-01-12", time: "08:00" });
    await expect(make("f")).rejects.toThrow("SCHEDULES_FULL");
    // The same press again is the same schedule, full or not.
    expect((await make("a")).id).toBe((await schedules())[0]!._id);
    await until(at("08:01"));
    expect((await schedules()).find((row) => row._id === once.id)!.state).toBe("done");
    const { id } = await make("f");
    await expect(make("g")).rejects.toThrow("SCHEDULES_FULL");
    // Giving the one-off a new time needs a place as well.
    await expect(ana().mutation(api.schedules.change, { scheduleId: once.id, when: { every: "day", time: "09:00" } })).rejects.toThrow("SCHEDULES_FULL");
    await ana().mutation(api.schedules.remove, { scheduleId: id });
    await ana().mutation(api.schedules.change, { scheduleId: once.id, when: { every: "day", time: "09:00" } });
    expect((await schedules()).find((row) => row._id === once.id)).toMatchObject({ state: "on", nextAt: at("09:00") });
  });

  it("keeps to what is theirs, and to a time that is still to come", async () => {
    const { id } = await make();
    const ben = t.withIdentity(person("ben"));
    expect(await ben.query(api.schedules.mine, {})).toEqual([]);
    expect(await ben.query(api.schedules.get, { scheduleId: id })).toBeNull();
    for (const act of [ben.mutation(api.schedules.runNow, { scheduleId: id }), ben.mutation(api.schedules.remove, { scheduleId: id }), ben.mutation(api.schedules.change, { scheduleId: id, words: "x" })])
      await expect(act).rejects.toThrow("SCHEDULE_NOT_FOUND");
    await expect(make("late", { every: "once", day: "2026-01-11", time: "08:00" })).rejects.toThrow("SCHEDULE_WHEN_PASSED");
    await expect(make("  ")).rejects.toThrow("SCHEDULE_WORDS_REQUIRED");
  });
});

describe("running", () => {
  it("runs on time, keeps the answer, and leaves no conversation behind", async () => {
    const { id } = await make();
    expect((await ana().query(api.schedules.mine, {}))[0]).toMatchObject({ name: "What is due tomorrow", nextAt: at("08:00"), fresh: false, running: false });
    await until(at("08:01"));
    const [row] = await ana().query(api.schedules.mine, {});
    expect(row).toMatchObject({ lastEnd: "done", fresh: true, running: false, nextAt: at("08:00", "2026-01-13") });
    const { results } = (await ana().query(api.schedules.get, { scheduleId: id }))!;
    expect(results).toMatchObject([{ content: "Two things are due.", opened: false }]);
    // Never among their conversations, while it runs or after, and gone soon.
    expect((await ana().query(api.spectraThreads.list, {})).threads).toEqual([]);
    await until(at("08:30"));
    expect(await t.run(async (ctx) => [await ctx.db.query("spectraThreads").collect(), await ctx.db.query("spectraMessages").collect()])).toEqual([[], []]);
    await ana().mutation(api.schedules.seen, { runId: results[0]!.id });
    expect((await ana().query(api.schedules.mine, {}))[0]!.fresh).toBe(false);
  });

  it("starts once when two servers or two wake-ups start it", async () => {
    const { id } = await make();
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(id))!;
      await ctx.scheduler.cancel(row.jobId!);
    });
    vi.setSystemTime(at("08:00"));
    const fire = () => t.mutation(internal.schedules.fire, { id, at: at("08:00") });
    const started = await Promise.all([fire(), fire(), fire()]);
    expect(started.filter(Boolean)).toHaveLength(1);
    expect(await runs()).toHaveLength(1);
    // Two servers given the same run prepare the same conversation, for one run.
    const runId = (await runs())[0]!._id;
    const [one, two] = await Promise.all([ana().mutation(api.schedules.prepare, { runId }), ana().mutation(api.schedules.prepare, { runId })]);
    expect(one).toEqual(two);
    expect(await t.run((ctx) => ctx.db.query("spectraThreads").collect())).toHaveLength(1);
  });

  it("keeps the hour when the clocks change", async () => {
    vi.setSystemTime(Date.parse("2026-03-27T12:00:00Z"));
    await t.run((ctx) => ctx.db.patch(accountId, { lastSeenAt: Date.now() }));
    await make();
    await until(Date.parse("2026-03-31T00:00:00Z"));
    const hours = (await runs()).map((run) => new Date(run.startedAt).toISOString().slice(0, 16));
    expect(hours).toEqual(["2026-03-28T07:00", "2026-03-29T06:00", "2026-03-30T06:00"]);
  });

  it("says nothing when there is nothing new, and tells the next run what was said", async () => {
    answers = ["Two things are due.", "NOTHING NEW", "One thing."];
    const { id } = await make();
    await until(at("09:00", "2026-01-13"));
    expect((await schedules())[0]).toMatchObject({ lastEnd: "nothing", unopened: 1 });
    await until(at("09:00", "2026-01-14"));
    expect(asked[0]).toContain("first time");
    expect(asked[2]).toContain("Two things are due.");
    expect((await ana().query(api.schedules.get, { scheduleId: id }))!.results.map(({ content }) => content)).toEqual(["One thing.", "Two things are due."]);
  });

  it("keeps the last seven results", async () => {
    answers = Array.from({ length: 12 }, (_, index) => `Answer ${index + 1}`);
    const { id } = await make();
    for (let day = 0; day < 9; day += 1) {
      await until(at("09:00") + day * DAY);
      await ana().mutation(api.schedules.seen, { runId: (await ana().query(api.schedules.get, { scheduleId: id }))!.results[0]!.id });
      await t.run((ctx) => ctx.db.patch(accountId, { lastSeenAt: Date.now() }));
    }
    const { results } = (await ana().query(api.schedules.get, { scheduleId: id }))!;
    expect(results.map(({ content }) => content)).toEqual(["Answer 9", "Answer 8", "Answer 7", "Answer 6", "Answer 5", "Answer 4", "Answer 3"]);
    expect(await runs()).toHaveLength(7);
  });

  it("tries a failed one again, once, and then says so", async () => {
    answers = [new Error("The model is away."), "Worked."];
    await make();
    await until(at("08:05"));
    expect((await schedules())[0]).not.toHaveProperty("lastEnd");
    const [waits] = await ana().query(api.schedules.mine, {});
    expect(waits).toMatchObject({ running: false });
    expect(waits!.againAt).toBeGreaterThan(Date.now());
    await until(at("08:15"));
    expect((await schedules())[0]).toMatchObject({ lastEnd: "done" });
    answers = [new Error("The model is away."), new Error("Still away.")];
    await until(at("08:25", "2026-01-13"));
    expect((await schedules())[0]).toMatchObject({ lastEnd: "failed", unopened: 1 });
    expect(await runs()).toMatchObject([{ state: "done" }, { state: "failed", error: "Still away." }]);
  });

  it("runs one person's one after another, and the next begins when one ends, fails or is deleted", async () => {
    held = [];
    answers = ["one", new Error("The model stopped."), "three", "four"];
    const ids = [];
    for (const words of ["a", "b", "c", "d"]) ids.push((await make(words)).id);
    await until(at("08:01"));
    expect((await ana().query(api.schedules.mine, {})).every((row) => row.running)).toBe(true);
    expect(held).toHaveLength(1);
    await held[0]!();
    await until(Date.now() + 1_000);
    expect(held).toHaveLength(2);
    await held[1]!();
    await until(Date.now() + 1_000);
    // The failed one waits its ten minutes; it doesn't hold up the line.
    expect(held).toHaveLength(3);
    const third = asked.length;
    await ana().mutation(api.schedules.remove, { scheduleId: ids[2]! });
    await until(Date.now() + 1_000);
    expect(asked).toHaveLength(third + 1);
    await held[3]!();
    await until(at("08:15"));
    expect(held).toHaveLength(5);
  });

  it("comes back in a minute when they have too much at work themselves, using up no try", async () => {
    await make();
    refuse = Response.json({ ok: false, error: "Several AI requests are already running. Wait for one to finish, or stop one, before starting another." }, { status: 503 });
    await until(at("08:05"));
    expect(await runs()).toMatchObject([{ state: "running", attempts: 1 }]);
    expect((await ana().query(api.schedules.mine, {}))[0]).toMatchObject({ running: true });
    refuse = null;
    await until(at("08:07"));
    expect(await runs()).toMatchObject([{ state: "done", content: "Two things are due." }]);
  });

  it("goes at once when the person presses Run now while it waits to be tried again", async () => {
    answers = [new Error("The model is away."), "Worked."];
    const { id } = await make();
    await until(at("08:01"));
    expect(await ana().mutation(api.schedules.runNow, { scheduleId: id })).toMatchObject({ started: true });
    await until(at("08:02"));
    expect(await runs()).toMatchObject([{ state: "done", content: "Worked." }]);
    expect((await ana().query(api.schedules.mine, {}))[0]).not.toHaveProperty("againAt");
    // Its own later wake-up finds it done.
    await until(at("08:20"));
    expect(asked).toHaveLength(2);
  });

  it("waits when the app is turned away by its host, and finds a run that was lost", async () => {
    refuse = new Response("", { status: 402 });
    await make();
    await until(at("08:20"));
    expect(await runs()).toMatchObject([{ state: "running", attempts: 1 }]);
    refuse = null;
    await until(at("09:30"));
    expect(await runs()).toMatchObject([{ state: "done" }]);
    // A wake-up that never came: the heartbeat finds it.
    await t.run(async (ctx) => ctx.scheduler.cancel((await ctx.db.query("schedules").first())!.jobId!));
    vi.setSystemTime(at("08:10", "2026-01-13"));
    expect(await t.mutation(internal.schedules.sweep, {})).toMatchObject({ late: 1 });
    await until(at("08:12", "2026-01-13"));
    expect(await runs()).toMatchObject([{ state: "done" }, { state: "done" }]);
  });
});

describe("pausing", () => {
  it("pauses after a week away; opening Spectra resumes it and runs it once", async () => {
    answers = Array.from({ length: 20 }, () => "NOTHING NEW");
    await make();
    await until(at("09:00", "2026-01-22"));
    const [row] = await schedules();
    expect(row).toMatchObject({ state: "paused", pausedBy: "away" });
    expect(row!.nextAt).toBeUndefined();
    const before = asked.length;
    // Nobody ran it for the days that passed.
    await until(at("09:00", "2026-01-25"));
    expect(asked).toHaveLength(before);
    await visit();
    expect(asked).toHaveLength(before + 1);
    expect((await schedules())[0]).toMatchObject({ state: "on", nextAt: at("08:00", "2026-01-26") });
    await visit();
    expect(asked).toHaveLength(before + 1);
  });

  it("pauses after seven results in a row that nobody opened, and nothing new isn't one", async () => {
    answers = ["1", "2", "NOTHING NEW", "3", "4", "5", "6", "7", "8", "9"];
    // Every three hours from 08:00: five a day.
    await make("What is new", { every: "hours", hours: 3, time: "08:00" });
    await until(at("20:30"));
    expect((await schedules())[0]).toMatchObject({ state: "on", unopened: 4 });
    await until(at("23:00", "2026-01-13"));
    expect((await schedules())[0]).toMatchObject({ state: "paused", pausedBy: "unopened", unopened: 7 });
    expect(asked).toHaveLength(8);
    await until(at("09:00", "2026-01-14"));
    expect(asked).toHaveLength(8);
    await visit();
    expect(asked).toHaveLength(9);
    expect((await schedules())[0]).toMatchObject({ state: "on", unopened: 1 });
  });

  it("starts counting again when one is opened, and leaves alone what the person paused", async () => {
    const { id } = await make("What is new", { every: "hours", hours: 3, time: "08:00" });
    await until(at("20:30"));
    await ana().mutation(api.schedules.seen, { runId: (await ana().query(api.schedules.get, { scheduleId: id }))!.results[0]!.id });
    expect((await schedules())[0]!.unopened).toBe(0);
    await ana().mutation(api.schedules.change, { scheduleId: id, paused: true });
    const before = asked.length;
    vi.setSystemTime(at("09:00", "2026-01-15"));
    await visit();
    expect((await schedules())[0]).toMatchObject({ state: "paused", pausedBy: "person" });
    // A new time for one they paused doesn't start it either.
    await ana().mutation(api.schedules.change, { scheduleId: id, when: { every: "day", time: "10:00" } });
    await until(at("11:00", "2026-01-15"));
    expect(asked).toHaveLength(before);
    await ana().mutation(api.schedules.change, { scheduleId: id, paused: false });
    expect((await schedules())[0]).toMatchObject({ state: "on", nextAt: at("10:00", "2026-01-16") });
  });

  it("goes by the clock of where they are now", async () => {
    await make();
    await t.run((ctx) => ctx.db.patch(accountId, { lastSeenAt: Date.now() }));
    await ana().mutation(api.backgroundWork.opened, { timeZone: "Europe/London" });
    await until(Date.now() + 1_000);
    expect((await schedules())[0]).toMatchObject({ timeZone: "Europe/London", nextAt: at("09:00") });
  });
});

describe("a result", () => {
  it("goes on as an ordinary conversation that starts with it, the same one each time", async () => {
    const { id } = await make();
    await until(at("08:01"));
    const { results } = (await ana().query(api.schedules.get, { scheduleId: id }))!;
    const { threadId } = await ana().mutation(api.schedules.takeFurther, { runId: results[0]!.id });
    expect((await ana().mutation(api.schedules.takeFurther, { runId: results[0]!.id })).threadId).toBe(threadId);
    const { messages } = await ana().query(api.spectraThreads.get, { threadId });
    expect(messages).toMatchObject([{ role: "assistant", content: "Two things are due." }]);
    expect((await ana().query(api.spectraThreads.list, {})).threads).toMatchObject([{ _id: threadId, title: "What is due tomorrow" }]);
    // Deleting the schedule leaves the conversation.
    await ana().mutation(api.schedules.remove, { scheduleId: id });
    await until(Date.now() + 1_000);
    expect(await runs()).toEqual([]);
    expect((await ana().query(api.spectraThreads.list, {})).threads).toHaveLength(1);
  });

  it("of a one-off goes a week after it was read", async () => {
    const { id } = await make("once", { every: "once", day: "2026-01-12", time: "08:00" });
    await until(at("08:01"));
    await ana().mutation(api.schedules.seen, { runId: (await ana().query(api.schedules.get, { scheduleId: id }))!.results[0]!.id });
    vi.setSystemTime(NOW + 6 * DAY);
    await t.mutation(internal.schedules.sweep, {});
    expect(await schedules()).toHaveLength(1);
    vi.setSystemTime(NOW + 8 * DAY);
    await t.mutation(internal.schedules.sweep, {});
    expect([await schedules(), await runs()]).toEqual([[], []]);
  });
});

describe("Spectra making one for them", () => {
  it("makes, changes, pauses and deletes through its own command, and undoing the run puts each back", async () => {
    const command = async (args: Record<string, unknown>) => {
      const runId = await t.run((ctx) => ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, sourceSurface: "chat", userPrompt: "x", status: "running", phase: "applying", executionId: "e", createdAt: Date.now(), updatedAt: Date.now() } as never));
      const operationId = await t.run((ctx) => ctx.db.insert("spectraOperations", { runId, executionId: "e", actorType: "ai", type: "app.command", status: "executing", requiresConfirmation: false, input: { command: "manage_schedule", args }, affected: [], createdAt: Date.now() }));
      const result = await ana().mutation(api.spectraApplicationWrites.execute, { runId, executionId: "e", operationId, expectedCommand: "manage_schedule", expectedArgs: args }) as { id?: string; name: string };
      await t.run(async (ctx) => {
        await ctx.db.patch(operationId, { status: "executed" });
        await ctx.db.patch(runId, { status: "completed" });
      });
      return { result, undo: () => ana().mutation(api.spectraRunUndo.reverseWrites, { runId, executionId: "e" }) };
    };
    const week = { every: "week", days: [6], time: "17:00" };
    const made = await command({ action: "make", words: "Plan my week.", when: week, timezone: ZONE });
    const id = made.result.id!;
    expect(await schedules()).toMatchObject([{ name: "Plan my week", timeZone: ZONE, state: "on" }]);
    const changed = await command({ action: "change", id, when: { every: "day", time: "09:00" } });
    expect(await schedules()).toMatchObject([{ when: { every: "day", time: "09:00" } }]);
    expect((await changed.undo()).left).toEqual([]);
    expect(await schedules()).toMatchObject([{ when: week, state: "on" }]);
    const paused = await command({ action: "pause", id });
    expect(await schedules()).toMatchObject([{ state: "paused", pausedBy: "person" }]);
    await paused.undo();
    expect(await schedules()).toMatchObject([{ state: "on" }]);
    const deleted = await command({ action: "delete", id });
    expect(await schedules()).toEqual([]);
    await deleted.undo();
    expect(await schedules()).toMatchObject([{ name: "Plan my week", words: "Plan my week.", when: week, state: "on" }]);
  });
});
