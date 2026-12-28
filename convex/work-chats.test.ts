/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { MAX_WORKING_HELPERS, sweepEndedWorks } from "./workChats";

/*
 * A work has one chat, and helpers it hardly shows (docs/product/WORK.md, "One
 * chat"). What the model is told about helpers is advice; the limits are here.
 */

const modules = import.meta.glob("./**/*.ts");
const person = (subject: string) => ({ subject, email: `${subject}@example.test`, emailVerified: true });

async function setup() {
  const t = convexTest(schema, modules);
  const { accountId, schoolId, essay } = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Chats", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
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
  const ana = t.withIdentity(person("ana"));
  const ben = t.withIdentity(person("ben"));
  const work = async (title: string) => (await ana.mutation(api.workUnits.start, { title, links: [{ artifactId: essay }], key: title })).workUnitId as Id<"workUnits">;
  /** A conversation with something said in it, and the run that answered. */
  const said = async (threadId: Id<"spectraThreads">, status: "running" | "completed" = "completed") =>
    t.run(async (ctx) => {
      const now = Date.now();
      const thread = (await ctx.db.get(threadId))!;
      const executionId = crypto.randomUUID();
      const runId = await ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, sourceSurface: "chat", status, phase: "reading", userPrompt: "Hi", threadId, executionId, createdAt: now, updatedAt: now });
      await ctx.db.insert("spectraMessages", { threadId, schoolId, role: "user", content: "Hi", createdAt: now, ordinal: 1 });
      await ctx.db.patch(threadId, { messageCount: (thread.messageCount ?? 0) + 1, lastRunId: runId, lastMessageAt: now, updatedAt: now });
      return { runId, executionId };
    });
  const loose = (title: string) =>
    t.run((ctx) => ctx.db.insert("spectraThreads", { ownerAccountId: accountId, schoolId, title, origin: "chat", status: "active", messageCount: 0, createdAt: Date.now(), updatedAt: Date.now() }));
  return { t, ana, ben, essay, work, said, loose };
}

describe("a work's chat", () => {
  it("is one, made the first time and the same after that", async () => {
    const { ana, ben, work } = await setup();
    const workUnitId = await work("Economics IA");
    const first = await ana.mutation(api.workChats.open, { workUnitId });
    expect(first.title).toBe("Economics IA");
    expect((await ana.mutation(api.workChats.open, { workUnitId })).threadId).toBe(first.threadId);
    await expect(ben.mutation(api.workChats.open, { workUnitId })).rejects.toThrow("WORK_UNIT_NOT_FOUND");
    expect(await ben.query(api.workChats.about, { workUnitId })).toBeNull();
  });

  it("is the conversation the work was started in, with the work's name", async () => {
    const { t, ana, said, loose } = await setup();
    const threadId = await loose("help with my IA");
    await said(threadId);
    const { workUnitId } = await ana.mutation(api.workUnits.start, { title: "Economics IA", links: [], key: "k", threadId });
    expect((await ana.mutation(api.workChats.open, { workUnitId: workUnitId as Id<"workUnits"> })).threadId).toBe(threadId);
    expect(await t.run((ctx) => ctx.db.get(threadId))).toMatchObject({ title: "Economics IA", workRole: "main" });
  });

  it("takes a conversation moved to it as an earlier chat, and undoing puts both back", async () => {
    const { t, ana, work, said, loose } = await setup();
    const workUnitId = await work("Biology");
    const { threadId: main } = await ana.mutation(api.workChats.open, { workUnitId });
    await said(main);
    const other = await loose("Enzymes");
    await said(other);
    const moved = await ana.mutation(api.workChats.move, { threadId: other, workUnitId });
    expect(moved).toMatchObject({ role: "earlier", title: "Enzymes", from: null });
    expect((await ana.query(api.workChats.about, { workUnitId }))?.earlier.map((each) => each.threadId)).toEqual([other]);
    await ana.mutation(api.workChats.undoMove, { threadId: other, to: null, title: moved.title });
    expect((await t.run((ctx) => ctx.db.get(other)))?.workUnitId).toBeUndefined();
    await expect(ana.mutation(api.workChats.move, { threadId: main, workUnitId: null })).rejects.toThrow("THREAD_IS_THE_WORK");
  });

  it("starts afresh and goes back, losing nothing", async () => {
    const { ana, work, said } = await setup();
    const workUnitId = await work("History");
    const { threadId: first } = await ana.mutation(api.workChats.open, { workUnitId });
    expect(await ana.mutation(api.workChats.renew, { workUnitId })).toEqual({ threadId: first, before: null });
    await said(first);
    const { threadId: second } = await ana.mutation(api.workChats.renew, { workUnitId });
    expect(second).not.toBe(first);
    await said(second);
    await ana.mutation(api.workChats.bringBack, { threadId: first });
    const about = await ana.query(api.workChats.about, { workUnitId });
    expect(about?.main?.threadId).toBe(first);
    expect(about?.earlier.map((each) => each.threadId)).toEqual([second]);
  });

  it("goes out of sight when the work is removed, and comes back with it", async () => {
    const { ana, work, said } = await setup();
    const workUnitId = await work("Physics");
    const { threadId } = await ana.mutation(api.workChats.open, { workUnitId });
    await said(threadId);
    await ana.mutation(api.workUnits.remove, { workUnitId });
    const listed = async () => (await ana.query(api.spectraThreads.list, { brief: true })).threads.map((thread) => thread._id);
    expect(await listed()).toEqual([]);
    expect(await ana.query(api.workUnits.removed, {})).toMatchObject([{ workUnitId, title: "Physics", artifacts: 1 }]);
    await ana.mutation(api.workUnits.restore, { workUnitId });
    expect((await ana.mutation(api.workChats.open, { workUnitId })).threadId).toBe(threadId);
    expect(await listed()).toEqual([threadId]);
    expect(await ana.query(api.workUnits.removed, {})).toEqual([]);
  });

  it("stays for good, when what was around it is deleted 30 days after its work is finished or removed", async () => {
    const { t, ana, essay, work, said, loose } = await setup();
    const finished = await work("Finished");
    const removed = await work("Removed");
    const going = await work("Going on");
    const chats = await Promise.all([finished, removed, going].map(async (workUnitId) => (await ana.mutation(api.workChats.open, { workUnitId })).threadId));
    for (const chat of chats) await said(chat);
    const other = await loose("Nothing to do with it");
    const [before, helper] = [await loose("Before"), await loose("Sources")];
    await said(before);
    await said(helper);
    await t.run(async (ctx) => {
      await ctx.db.patch(before, { workUnitId: finished, workRole: "earlier" });
      await ctx.db.patch(helper, { workUnitId: removed, workRole: "helper" });
    });
    await ana.mutation(api.workUnits.update, { workUnitId: finished, edits: [{ kind: "record_decision", text: "Inflation" }, { kind: "set_status", status: "completed" }] });
    await ana.mutation(api.workUnits.remove, { workUnitId: removed });
    const after = (days: number) => t.run((ctx) => sweepEndedWorks(ctx, Date.now() + days * 86_400_000, 400));
    expect((await after(29)).removed).toEqual({});
    expect((await after(31)).removed).toMatchObject({ spectraThreads: 2, spectraMessages: 2, workUnits: 1 });
    const left = await t.run((ctx) => Promise.all([...chats, other, essay, before, helper].map((id) => ctx.db.get(id as Id<"spectraThreads">))));
    expect(left.map(Boolean)).toEqual([true, true, true, true, true, false, false]);
    // The finished work keeps its chat; the removed one's is an ordinary thread again.
    expect((await ana.mutation(api.workChats.open, { workUnitId: finished })).threadId).toBe(chats[0]);
    expect((await ana.query(api.spectraThreads.list, { brief: true })).threads.map((thread) => thread._id)).toContain(chats[1]);
    expect((await after(62)).removed).toEqual({});
    expect(await ana.query(api.workUnits.get, { workUnitId: finished })).toMatchObject({ status: "completed", decisions: [{ choice: "Inflation" }] });
    expect(await ana.query(api.workUnits.open, { workUnitId: removed })).toBeNull();
  });

  it("stays when its work is taken up again before then", async () => {
    const { t, ana, work, said } = await setup();
    const workUnitId = await work("Back to it");
    const { threadId } = await ana.mutation(api.workChats.open, { workUnitId });
    await said(threadId);
    await ana.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "set_status", status: "completed" }] });
    await ana.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "set_status", status: "active" }] });
    expect((await t.run((ctx) => sweepEndedWorks(ctx, Date.now() + 60 * 86_400_000, 400))).removed).toEqual({});
    expect(await t.run((ctx) => ctx.db.get(threadId))).not.toBeNull();
  });
});

describe("its helpers", () => {
  async function chat() {
    const f = await setup();
    const workUnitId = await f.work("Economics IA");
    const { threadId } = await f.ana.mutation(api.workChats.open, { workUnitId });
    const run = await f.said(threadId, "running");
    const ask = (name: string, extra: { edits?: string[]; then?: string } = {}) => f.ana.mutation(api.workChats.ask, { ...run, name, task: `Do ${name}`, ...extra });
    return { ...f, workUnitId, threadId, run, ask };
  }

  it("are two at a time, have none of their own, and never share an artifact", async () => {
    const { ana, essay, said, ask } = await chat();
    const sources = await ask("Sources", { edits: [essay] });
    await expect(ask("Checker", { edits: [essay] })).rejects.toThrow("HELPER_HOLDS");
    const checker = await ask("Checker");
    await expect(ask("Third")).rejects.toThrow("HELPER_LIMIT");
    expect(MAX_WORKING_HELPERS).toBe(2);
    const own = await said(checker.threadId, "running");
    await expect(ana.mutation(api.workChats.ask, { ...own, name: "Nested", task: "x" })).rejects.toThrow("HELPER_NESTED");
    expect(await ana.query(api.workChats.heldBy, { threadId: checker.threadId, artifactId: essay })).toBe("Sources");
    expect(sources.joined).toBeNull();
  });

  it("belong to a work's chat only", async () => {
    const { ana, said, loose } = await setup();
    const run = await said(await loose("Anything"), "running");
    await expect(ana.mutation(api.workChats.ask, { ...run, name: "Helper", task: "x" })).rejects.toThrow("HELPER_NEEDS_WORK");
  });

  it("tell the chat when they are back, and the same name is the same helper", async () => {
    const { t, ana, workUnitId, threadId, run, ask, said } = await chat();
    const first = await ask("Sources");
    const job = await said(first.threadId);
    await t.run((ctx) => ctx.db.patch(run.runId, { status: "completed" }));
    await ana.mutation(api.workChats.report, { ...job, report: "Found three." });
    const messages = await t.run((ctx) => ctx.db.query("spectraMessages").withIndex("by_thread_ordinal", (q) => q.eq("threadId", threadId)).collect());
    expect(messages.at(-1)).toMatchObject({ role: "assistant", content: "Found three.", metadata: { helper: { name: "Sources" } } });
    expect((await ana.query(api.workChats.about, { workUnitId }))?.helpers).toMatchObject([{ name: "Sources", state: "done", report: "Found three." }]);
    expect((await ask("sources")).threadId).toBe(first.threadId);
  });

  it("keep what they found in the chat even when they come back while it answers", async () => {
    const { t, ana, threadId, ask, said } = await chat();
    const helper = await ask("Sources", { then: "Write the paragraph" });
    const job = await said(helper.threadId);
    // The chat's run has only just started: there is nothing yet that could take this in.
    expect(await ana.mutation(api.workChats.report, { ...job, report: "Made **Slides** (id `z973yzperd8s687wrwhprcyaa98mzpsv`)." })).toEqual({ goOn: null });
    const messages = await t.run((ctx) => ctx.db.query("spectraMessages").withIndex("by_thread_ordinal", (q) => q.eq("threadId", threadId)).collect());
    expect(messages.at(-1)).toMatchObject({ content: "Made **Slides**.", metadata: { helper: { name: "Sources" } } });
  });

  it("say what each is on this moment, to the work's chat and its owner only", async () => {
    const { t, ana, ben, threadId, ask, said } = await chat();
    const helper = await ask("Sources");
    expect(await ana.query(api.workChats.helping, { threadId })).toMatchObject([{ name: "Sources" }]);
    const job = await said(helper.threadId, "running");
    await ana.mutation(api.spectraRuns.appendEvents, { ...job, events: [{ type: "reasoning_delta", payload: { content: "**Weighing the sources**\n\nTwo look sound." } }] });
    expect(await ana.query(api.workChats.helping, { threadId })).toMatchObject([{ name: "Sources", doing: "Weighing the sources" }]);
    expect(await ana.query(api.workChats.helping, { threadId: helper.threadId })).toEqual([]);
    expect(await ben.query(api.workChats.helping, { threadId })).toEqual([]);
    await t.run((ctx) => ctx.db.patch(job.runId, { status: "completed" }));
    expect(await ana.query(api.workChats.helping, { threadId })).toEqual([]);
  });

  it("never stand among the person's own threads or on the island", async () => {
    const { ana, ask, said } = await chat();
    const helper = await ask("Sources");
    await said(helper.threadId);
    const listed = await ana.query(api.spectraThreads.list, {});
    expect(JSON.stringify(listed)).not.toContain(helper.threadId);
  });
});
