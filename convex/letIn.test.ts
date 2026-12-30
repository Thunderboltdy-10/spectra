/// <reference types="vite/client" />
import { readdirSync, readFileSync } from "node:fs";
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isServerMark, ONLY_SERVER, serverMark } from "../shared/from-server";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";

/*
 * Whose words may work on a person's computer (docs/workspace/12-code.md, "From
 * another device"). The computer decides; here nothing is written down for a
 * project's chat without its word, and no page can pretend to be the server.
 */

const modules = import.meta.glob("./**/*.ts");
const KEY = "a-key-only-the-server-and-convex-have";
const PC = "pc-1";
const letIn = { goAhead: "f".repeat(64), letIn: PC };

afterEach(() => void vi.unstubAllEnvs());

async function setup() {
  const t = convexTest(schema, modules);
  const { accountId, schoolId } = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Let in", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    return { accountId, schoolId };
  });
  const ana = t.withIdentity({ subject: "ana", email: "ana@example.test", emailVerified: true });
  const thread = (extra: object = {}) => t.run((ctx) => ctx.db.insert("spectraThreads", { ownerAccountId: accountId, schoolId, title: "Snake", origin: "chat", status: "active", messageCount: 0, createdAt: Date.now(), updatedAt: Date.now(), ...extra } as never)) as Promise<Id<"spectraThreads">>;
  const project = () => thread({ agentProject: { projectId: "p1", name: "Snake", computerId: PC } });
  const begin = (threadId: Id<"spectraThreads">, given: object = {}) => ana.mutation(api.spectraRuns.beginRun, { sourceSurface: "chat", userPrompt: "Hi", submissionKey: crypto.randomUUID(), threadId, modelUsed: "m", ...given });
  const goAheadOf = (runId: Id<"spectraAiRuns">) => t.run(async (ctx) => (await ctx.db.get(runId))?.goAhead ?? null);
  const pending = { kind: "question", toolCallId: "call-1", toolName: "computer_ask", question: "Delete it?", options: [{ key: "allow", label: "Allow" }, { key: "deny", label: "Don't allow" }] };
  const working = (run: { runId: Id<"spectraAiRuns">; executionId: string }) => t.run(async (ctx) => {
    await ctx.db.patch(run.runId, { status: "running" });
    await ctx.db.insert("spectraHarnessStates", { runId: run.runId, ownerAccountId: accountId, executionId: run.executionId, state: {}, updatedAt: Date.now() } as never);
  });
  /** Paused at something only the person may allow. */
  const asks = (run: { runId: Id<"spectraAiRuns">; executionId: string }) => t.run(async (ctx) => {
    await ctx.db.patch(run.runId, { status: "awaiting_resolution" });
    const row = await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", run.runId)).unique();
    await ctx.db.patch(row!._id, { pending });
  });
  return { t, ana, thread, project, begin, goAheadOf, working, asks };
}

describe("a project's chat", () => {
  it("takes no message without the word of the computer it is on", async () => {
    const f = await setup();
    const threadId = await f.project();
    await expect(f.begin(threadId)).rejects.toThrow("NOT_LET_IN");
    await expect(f.begin(threadId, { goAhead: letIn.goAhead })).rejects.toThrow("NOT_LET_IN");
    await expect(f.begin(threadId, { ...letIn, letIn: "another-pc" })).rejects.toThrow("NOT_LET_IN");
    expect(await f.t.run((ctx) => ctx.db.query("spectraAiRuns").collect())).toEqual([]);
    const run = await f.begin(threadId, letIn);
    expect(await f.goAheadOf(run.runId)).toBe(letIn.goAhead);
  });

  it("takes nothing into a run that works there either, and any device may say no", async () => {
    const f = await setup();
    const run = await f.begin(await f.project(), letIn);
    await f.working(run);
    const { runId, executionId } = run;
    await expect(f.ana.mutation(api.spectraHarness.queueSteer, { runId, executionId, text: "Now this" })).rejects.toThrow("NOT_LET_IN");
    await f.asks(run);
    const answer = (said: object, given: object = {}) => f.ana.mutation(api.spectraHarness.answer, { runId, executionId, toolCallId: "call-1", answer: { kind: "question", ...said }, ...given });
    const no = { parts: [{ id: "q1", keys: ["deny"] }] };
    await expect(answer({ choiceKey: "allow" })).rejects.toThrow("NOT_LET_IN");
    await expect(answer({ choiceKey: "deny", text: "Do this instead" })).rejects.toThrow("NOT_LET_IN");
    await expect(answer({ parts: [{ id: "q1", keys: ["deny"], text: "Do this instead" }] })).rejects.toThrow("NOT_LET_IN");
    await expect(answer(no, { withWords: true })).rejects.toThrow("NOT_LET_IN");
    await answer(no);
    expect(await f.goAheadOf(runId)).toBe(letIn.goAhead);
  });

  it("says which computer a page has to tell, only to its owner", async () => {
    const f = await setup();
    const threadId = await f.project();
    const { runId } = await f.begin(threadId, letIn);
    expect(await f.ana.query(api.codeProjects.worksOn, { threadId })).toMatchObject({ computerId: PC });
    expect(await f.ana.query(api.codeProjects.worksOn, { runId })).toMatchObject({ computerId: PC });
    expect(await f.ana.query(api.codeProjects.worksOn, { threadId: await f.thread() })).toBeNull();
    const now = Date.now();
    await f.t.run(async (ctx) => {
      const schoolId = (await ctx.db.query("schools").first())!._id;
      const accountId = await ctx.db.insert("accounts", { clerkId: "ben", email: "ben@example.test", emailVerified: true, name: "Ben", status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    });
    expect(await f.t.withIdentity({ subject: "ben", email: "ben@example.test", emailVerified: true }).query(api.codeProjects.worksOn, { threadId })).toBeNull();
  });
});

it("a run in any other chat loses its go-ahead once something is said into it without one", async () => {
  const f = await setup();
  const run = await f.begin(await f.thread(), { goAhead: "a".repeat(64) });
  await f.working(run);
  const steer = (given: object) => f.ana.mutation(api.spectraHarness.queueSteer, { runId: run.runId, executionId: run.executionId, text: "And this", ...given });
  await steer({ goAhead: "b".repeat(64) });
  expect(await f.goAheadOf(run.runId)).toBe("b".repeat(64));
  await steer({});
  expect(await f.goAheadOf(run.runId)).toBeNull();
  await steer({ goAhead: "c".repeat(64) });
  expect(await f.goAheadOf(run.runId)).toBeNull();
});

describe("what only Spectra's server may call", () => {
  it("is refused to a page, and taken with the server's mark for that function", async () => {
    const f = await setup();
    vi.stubEnv("SPECTRA_COLLAB_BRIDGE_KEY", KEY);
    const threadId = await f.thread();
    await expect(f.begin(threadId)).rejects.toThrow("ONLY_SERVER");
    await expect(f.begin(threadId, { server: await serverMark(KEY, "spectraHarness:answer") })).rejects.toThrow("ONLY_SERVER");
    await expect(f.begin(threadId, { server: await serverMark("another key", "spectraRuns:beginRun") })).rejects.toThrow("ONLY_SERVER");
    await expect(f.begin(threadId, { server: await serverMark(KEY, "spectraRuns:beginRun") })).resolves.toMatchObject({ created: true });
  });

  it("has a mark that ends, and can't be made to last", async () => {
    const mark = await serverMark(KEY, "a:b", 0);
    expect(await isServerMark(KEY, "a:b", mark, 60_000)).toBe(true);
    expect(await isServerMark(KEY, "a:b", mark, 6 * 60_000)).toBe(false);
    expect(await isServerMark(KEY, "a:b", `${10 ** 15}.${mark.split(".")[1]}`, 60_000)).toBe(false);
    expect(await isServerMark(KEY, "a:b", undefined, 60_000)).toBe(false);
  });

  it("is the same list on both sides", () => {
    const folder = new URL(".", import.meta.url);
    const checked = readdirSync(folder).filter((name) => name.endsWith(".ts") && !name.includes(".test.")).flatMap((name) =>
      [...readFileSync(new URL(name, folder), "utf8").matchAll(/onlyServer\("([^"]+)"/g)].map((found) => found[1]));
    expect(new Set(checked)).toEqual(ONLY_SERVER);
  });
});
