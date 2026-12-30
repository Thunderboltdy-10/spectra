/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

/*
 * Helpers (docs/ai/HARNESS.md, "Helpers"), the same in a thread, a work and a
 * code project. What the model is told about them is advice; how many work at
 * once, who waits and who answers whom is kept here. The clock stands still, so
 * nothing starts by itself: `starts` is what the app does when it is woken.
 */

const modules = import.meta.glob("./**/*.ts");
const person = (subject: string) => ({ subject, email: `${subject}@example.test`, emailVerified: true });
type Thread = Id<"spectraThreads">;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Helpers", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const account = async (name: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const accountId = await account("ana");
    await account("ben");
    const essay = await ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, schoolId, blueprintKey: "document", title: "Essay", tags: [], content: { type: "doc", content: [] }, textIndex: "Essay", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("spectraArtifactSummaries", { readModelVersion: 2, artifactId: essay, ownerAccountId: accountId, schoolId, blueprintKey: "document", status: "active", updatedAt: now, searchText: "", projection: { title: "Essay" } });
    return { accountId, schoolId, essay };
  });
  const { accountId, schoolId, essay } = ids;
  const ana = t.withIdentity(person("ana"));
  const ben = t.withIdentity(person("ben"));

  /** A run with its place, as the app begins one, already at work. */
  async function runs(threadId: Thread, prompt: string, submissionKey: string) {
    const begun = await ana.mutation(api.spectraRuns.beginRun, { sourceSurface: "chat", userPrompt: prompt, submissionKey, threadId, modelUsed: "m", goAhead: "f", letIn: "chat" });
    await t.run((ctx) => ctx.db.patch(begun.runId, { status: "running" }));
    return { runId: begun.runId, executionId: begun.executionId };
  }
  const thread = (extra: object = {}) => t.run((ctx) => ctx.db.insert("spectraThreads", { ownerAccountId: accountId, schoolId, title: "Anything", origin: "chat", status: "active", messageCount: 0, createdAt: Date.now(), updatedAt: Date.now(), ...extra }));
  async function work(title: string, code?: object) {
    const workUnitId = (await ana.mutation(api.workUnits.start, { title, links: [{ artifactId: essay }], key: title })).workUnitId as Id<"workUnits">;
    if (code) await t.run((ctx) => ctx.db.patch(workUnitId, { code: { artifactId: essay, ...code } as never }));
    return { workUnitId, threadId: (await ana.mutation(api.workChats.open, { workUnitId })).threadId };
  }
  /** A chat that is answering, and what it does with helpers. */
  async function chat(threadId: Thread) {
    const run = await runs(threadId, "Hi", `chat:${threadId}`);
    const ask = (name: string, extra: object = {}) => ana.mutation(api.helpers.ask, { ...run, name, task: `Do ${name}`, ...extra });
    const helping = async () => Object.fromEntries((await ana.query(api.helpers.helping, { threadId })).map((each) => [each.name, each.state]));
    return { threadId, run, ask, helping };
  }
  const starts = async (threadId: Thread) => {
    const next = await ana.query(api.helpers.next, { threadId });
    if (next?.go !== "start") throw new Error("It has nothing to begin");
    const run = await runs(threadId, next.prompt, next.key);
    await ana.mutation(api.helpers.begun, { threadId });
    return { ...run, prompt: next.prompt };
  };
  const settle = (run: { runId: Id<"spectraAiRuns">; executionId: string }, status: "completed" | "failed") => ana.mutation(api.spectraRuns.updateStatus, { runId: run.runId, executionId: run.executionId, status });
  const isBack = async (run: { runId: Id<"spectraAiRuns">; executionId: string }, report = "Done it.") => {
    await settle(run, "completed");
    await ana.mutation(api.helpers.report, { runId: run.runId, executionId: run.executionId, report });
  };
  /** Paused at a question, as the app leaves a run that asks. */
  const pausesAt = async (run: { runId: Id<"spectraAiRuns">; executionId: string }, kind: "question" | "permission", question: string) => {
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("spectraHarnessStates", { runId: run.runId, ownerAccountId: accountId, executionId: run.executionId, state: {}, pending: { kind: "question", toolCallId: "call-1", toolName: kind === "question" ? "ask_chat" : "computer_ask", question, options: kind === "question" ? undefined : [{ key: "allow", label: "Allow" }, { key: "deny", label: "Don't allow" }] }, updatedAt: now } as never);
    });
    await ana.mutation(api.spectraRuns.updateStatus, { runId: run.runId, executionId: run.executionId, status: "awaiting_resolution" });
    await ana.mutation(api.helpers.asks, { runId: run.runId, executionId: run.executionId, kind, question });
  };
  const messages = (threadId: Thread) => t.run((ctx) => ctx.db.query("spectraMessages").withIndex("by_thread_ordinal", (q) => q.eq("threadId", threadId)).collect());
  /** What is on its way to the app, by the function that sends it. */
  const onItsWay = async (name: string) => (await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).filter((each) => each.name.includes(name)).map((each) => each.args[0] as Record<string, unknown>);
  return { ...ids, t, ana, ben, thread, work, chat, starts, settle, isBack, pausesAt, messages, onItsWay };
}

describe("places", () => {
  it("are three in an ordinary thread and in a work, and one more waits its turn", async () => {
    const f = await setup();
    for (const threadId of [await f.thread(), (await f.work("Economics IA")).threadId]) {
      const { ask, helping } = await f.chat(threadId);
      const came = [];
      for (const name of ["One", "Two", "Three", "Four"]) came.push((await ask(name)).came);
      expect(came).toEqual(["started", "started", "started", "waits"]);
      expect(await helping()).toEqual({ One: "working", Two: "working", Three: "working", Four: "waiting" });
    }
  });

  it("are five in a code project", async () => {
    const f = await setup();
    const { ask } = await f.chat((await f.work("Site", { place: { projectId: "p1", computer: "Desk" } })).threadId);
    const came = [];
    for (const name of ["A", "B", "C", "D", "E", "F"]) came.push((await ask(name)).came);
    expect(came.filter((each) => each === "started")).toHaveLength(5);
    expect(came.at(-1)).toBe("waits");
  });

  it("come free when one is back, asks or is lost, and the next begins by itself", async () => {
    const f = await setup();
    const threadId = await f.thread();
    const { ask, helping } = await f.chat(threadId);
    const [one, two, three] = [await ask("One"), await ask("Two"), await ask("Three")];
    for (const name of ["Four", "Five", "Six"]) await ask(name);
    const [first, second, third] = [await f.starts(one.threadId), await f.starts(two.threadId), await f.starts(three.threadId)];
    await f.isBack(first);
    expect(await helping()).toMatchObject({ Two: "working", Three: "working", Four: "working", Five: "waiting" });
    await f.pausesAt(second, "question", "Which year?");
    expect(await helping()).toMatchObject({ Two: "asking", Five: "working", Six: "waiting" });
    // Its worker died: nobody will ever report it.
    await f.t.run((ctx) => ctx.db.patch(third.runId, { leaseExpiresAt: Date.now() - 60 * 60_000, updatedAt: Date.now() - 60 * 60_000 }));
    await f.t.mutation(internal.spectraRuns.reconcileStaleRuns, {});
    expect(await helping()).toMatchObject({ Six: "working" });
    expect((await f.messages(threadId)).filter((message) => message.metadata?.helper).map((message) => message.metadata.helper)).toMatchObject([{ name: "One" }, { name: "Three", failed: true }]);
  });

  it("are not taken by those from before, however many there were", async () => {
    const f = await setup();
    const { ask } = await f.chat(await f.thread());
    for (let index = 0; index < 12; index += 1) await f.isBack(await f.starts((await ask(`Helper ${index}`)).threadId));
    expect((await ask("One more")).came).toBe("started");
  });

  it("follow the admin's number at once, also for those who wait already", async () => {
    const f = await setup();
    const { ask, helping } = await f.chat(await f.thread());
    for (const name of ["One", "Two", "Three", "Four"]) await ask(name);
    await f.t.run((ctx) => ctx.db.insert("limitOverrides", { scope: "everyone", limit: "helpers_thread", value: 4, endsAt: Number.MAX_SAFE_INTEGER, setAt: Date.now(), setByAccountId: f.accountId } as never));
    await f.t.mutation(internal.helpers.sweep, { now: true });
    expect(await helping()).toMatchObject({ Four: "working" });
  });

  it("are given again when the wake-up was lost, and given up after three tries that fail", async () => {
    const f = await setup();
    const threadId = await f.thread();
    const { ask, helping } = await f.chat(threadId);
    const { threadId: helper } = await ask("One");
    const tried = async () => (await f.t.run((ctx) => ctx.db.get(helper)))!.helper!.startingAt!;
    vi.setSystemTime(Date.now() + 61_000);
    expect(await helping()).toEqual({ One: "waiting" });
    await f.t.mutation(internal.helpers.sweep, {});
    expect(await helping()).toEqual({ One: "working" });
    for (let index = 0; index < 3; index += 1) {
      await f.t.mutation(internal.helpers.notBegun, { threadId: helper, startingAt: await tried(), error: "It broke" });
      await f.t.mutation(internal.helpers.fill, { threadId: helper });
    }
    expect(await helping()).toEqual({});
    expect((await f.messages(threadId)).at(-1)?.metadata?.helper).toMatchObject({ name: "One", failed: true });
  });
});

describe("a helper", () => {
  it("has none of its own, and never shares an artifact with another", async () => {
    const f = await setup();
    const { ask } = await f.chat(await f.thread());
    const sources = await ask("Sources", { edits: [f.essay] });
    const checker = await ask("Checker", { edits: [f.essay] });
    // There is room, and still it waits: Sources is changing the essay.
    expect(checker.came).toBe("waits");
    const other = await ask("Other");
    expect(await f.ana.query(api.helpers.heldBy, { threadId: other.threadId, artifactId: f.essay })).toBe("Sources");
    const own = await f.starts(sources.threadId);
    await expect(f.ana.mutation(api.helpers.ask, { runId: own.runId, executionId: own.executionId, name: "Nested", task: "x" })).rejects.toThrow("HELPER_NESTED");
    await f.isBack(own);
    expect(await f.ana.query(api.helpers.next, { threadId: checker.threadId })).toMatchObject({ go: "start" });
  });

  it("is given only what its person can open, and is told the name of nothing else", async () => {
    const f = await setup();
    const { ask } = await f.chat(await f.thread());
    const bens = await f.t.run(async (ctx) => {
      const ben = (await ctx.db.query("accounts").collect()).find((each) => each.name === "ben")!;
      return await ctx.db.insert("spectraArtifacts", { ownerAccountId: ben._id, schoolId: f.schoolId, blueprintKey: "document", title: "Ben's diary", tags: [], content: { type: "doc", content: [] }, textIndex: "", status: "active", createdAt: 1, updatedAt: 1 });
    });
    await expect(ask("Reader", { edits: [bens] })).rejects.toThrow("HELPER_INVALID");
  });

  it("is the same one under the same name, with whichever AI the chat has now", async () => {
    const f = await setup();
    const threadId = await f.thread();
    const { ask } = await f.chat(threadId);
    const first = await ask("Sources");
    await f.isBack(await f.starts(first.threadId));
    await f.t.run((ctx) => ctx.db.patch(threadId, { runtime: { provider: "claude", model: "haiku" } as never }));
    expect((await ask("sources")).threadId).toBe(first.threadId);
    const helper = () => f.t.run((ctx) => ctx.db.get(first.threadId));
    expect(await helper()).toMatchObject({ models: { main: "claude:haiku" }, workRole: "helper" });
    // One named for the job stands before the chat's, for that job.
    await f.isBack(await f.starts(first.threadId));
    await ask("sources", { model: "codex:luna", simple: true });
    expect(await helper()).toMatchObject({ models: { main: "codex:luna" }, helper: { simple: true } });
  });

  it("gets the messages the chat hands over, word for word", async () => {
    const f = await setup();
    const threadId = await f.thread();
    await f.t.run(async (ctx) => {
      const say = (ordinal: number, role: "user" | "assistant", content: string) => ctx.db.insert("spectraMessages", { threadId, schoolId: f.schoolId, role, content, createdAt: ordinal, ordinal });
      await say(1, "user", "My teacher wants exactly three sources from after 2015.");
      for (let index = 2; index < 30; index += 1) await say(index, "assistant", `Something else ${index}`);
      await say(30, "user", "Use the Madrid data.");
    });
    const { ask } = await f.chat(threadId);
    const { prompt } = await f.starts((await ask("Sources", { last: 2, find: "teacher sources" })).threadId);
    expect(prompt).toContain("three sources from after 2015");
    expect(prompt).toContain("Use the Madrid data.");
    expect(prompt).not.toContain("Something else 12");
  });

  it("asks, takes no place meanwhile, and goes on with the answer in the same run", async () => {
    const f = await setup();
    const threadId = await f.thread();
    const { run, ask, helping } = await f.chat(threadId);
    const { threadId: helper } = await ask("Sources");
    const job = await f.starts(helper);
    await f.settle(run, "completed");
    await f.pausesAt(job, "question", "Which year is it about?");
    expect(await helping()).toEqual({ Sources: "asking" });
    // The chat was at rest, so it goes on by itself to answer.
    expect(await f.onItsWay("wakeChat")).toMatchObject([{ threadId, prompt: expect.stringContaining("Which year is it about?") }]);
    const answering = (await f.chat(await f.thread())).run;
    expect(await f.ana.mutation(api.helpers.answer, { ...answering, name: "Sources", text: "2019" })).toBe("missing");
    await f.t.run((ctx) => ctx.db.patch(run.runId, { status: "running" }));
    expect(await f.ana.mutation(api.helpers.answer, { ...run, name: "sources", text: "2019" })).toBe("given");
    expect(await f.ana.query(api.helpers.next, { threadId: helper })).toMatchObject({ go: "answer", runId: job.runId, toolCallId: "call-1", text: "2019" });
  });

  it("waits for the person when it needs leave, and the chat can't give it", async () => {
    const f = await setup();
    const threadId = await f.thread();
    const { run, ask } = await f.chat(threadId);
    await f.pausesAt(await f.starts((await ask("Builder")).threadId), "permission", "Delete the folder?");
    expect(await f.ana.mutation(api.helpers.answer, { ...run, name: "Builder", text: "Yes, allowed" })).toBe("theirs");
    expect(await f.ana.query(api.helpers.helping, { threadId })).toMatchObject([{ state: "asking", permission: { toolCallId: "call-1", options: [{ key: "allow" }, { key: "deny" }] } }]);
    expect(await f.onItsWay("wakeChat")).toEqual([]);
    expect(await f.ben.query(api.helpers.helping, { threadId })).toEqual([]);
  });
});

describe("the way back", () => {
  it("wakes a chat at rest that meant to go on, and leaves the report folded when nothing follows", async () => {
    const f = await setup();
    const threadId = await f.thread();
    const { run, ask } = await f.chat(threadId);
    const [plain, then] = [await f.starts((await ask("Deck")).threadId), await f.starts((await ask("Sources", { then: "Write the paragraph" })).threadId)];
    await f.settle(run, "completed");
    await f.isBack(plain, "Made **Slides** (id `z973yzperd8s687wrwhprcyaa98mzpsv`).");
    expect((await f.messages(threadId)).at(-1)).toMatchObject({ role: "assistant", content: "Made **Slides**.", metadata: { helper: { name: "Deck" } } });
    expect(await f.onItsWay("wakeChat")).toEqual([]);
    await f.isBack(then, "Found three.");
    expect(await f.onItsWay("wakeChat")).toMatchObject([{ threadId, prompt: expect.stringMatching(/Found three\.[\s\S]*Write the paragraph/) }]);
  });

  it("tells a chat that was ending what it had no time to take in", async () => {
    const f = await setup();
    const threadId = await f.thread();
    const { run, ask } = await f.chat(threadId);
    const job = await f.starts((await ask("Sources", { then: "Write the paragraph" })).threadId);
    // The chat's run has only just started or is ending: there is nothing that could take this in.
    await f.isBack(job, "Found three.");
    expect(await f.onItsWay("wakeChat")).toEqual([]);
    await f.settle(run, "completed");
    expect(await f.onItsWay("wakeChat")).toMatchObject([{ prompt: expect.stringContaining("Found three.") }]);
  });

  it("stops with the answer that asked for them, those that only waited too", async () => {
    const f = await setup();
    const { run, ask, helping } = await f.chat(await f.thread());
    const first = await ask("One");
    for (const name of ["Two", "Three", "Four"]) await ask(name);
    const job = await f.starts(first.threadId);
    const stopped = await f.ana.mutation(api.spectraRuns.stopRun, run);
    expect(stopped.helpers).toEqual([{ runId: job.runId, executionId: job.executionId }]);
    await f.ana.mutation(api.spectraRuns.stopRun, stopped.helpers![0]!);
    expect(await helping()).toEqual({});
  });

  it("goes with a thread that becomes a work's chat, and stays out of the person's threads", async () => {
    const f = await setup();
    const threadId = await f.thread();
    const { ask } = await f.chat(threadId);
    const helper = await ask("Sources");
    await f.starts(helper.threadId);
    expect(JSON.stringify(await f.ana.query(api.spectraThreads.list, {}))).not.toContain(helper.threadId);
    const { workUnitId } = await f.ana.mutation(api.workUnits.start, { title: "Essay on trade", links: [{ artifactId: f.essay }], key: "k", threadId });
    await f.t.run(async (ctx) => {
      const unit = (await ctx.db.get(workUnitId as Id<"workUnits">))!;
      if (unit.mainThreadId !== threadId) throw new Error("The thread didn't become its chat");
    });
    expect((await f.ana.query(api.workChats.about, { workUnitId: workUnitId as Id<"workUnits"> }))?.helpers).toMatchObject([{ name: "Sources", state: "working" }]);
  });
});
