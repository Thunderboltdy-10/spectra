/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

/* Where a thread's conversation with Codex or Claude is kept, how an edit reaches it, and that it goes with its thread. */

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "agent-sessions", email: "sessions@example.test", emailVerified: true as const };
const session = { provider: "claude" as const, sessionId: "s1", computerId: "pc", throughMessageId: "" };

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Sessions", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Sessions", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const threadId = await ctx.db.insert("spectraThreads", { ownerAccountId: accountId, schoolId, title: "Snake", origin: "chat", status: "active", messageCount: 0, createdAt: now, updatedAt: now });
    const runs: Id<"spectraAiRuns">[] = [];
    const messages: Id<"spectraMessages">[] = [];
    const say = (role: "user" | "assistant", content: string, runId: Id<"spectraAiRuns">, createdAt: number) =>
      ctx.db.insert("spectraMessages", { threadId, role, content, runId, createdAt });
    for (const index of [0, 1]) {
      const at = now - 10_000 + index * 1_000;
      const runId = await ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, sourceSurface: "chat", status: "completed", phase: "reading", userPrompt: `Run ${index}`, threadId, createdAt: at, updatedAt: at });
      runs.push(runId);
      messages.push(await say("user", `Question ${index}`, runId, at));
      // One the person added while the run worked.
      if (index === 1) messages.push(await say("user", "And in blue", runId, at + 100));
      await say("assistant", `Answer ${index}`, runId, at + 500);
    }
    await ctx.db.patch(threadId, { lastRunId: runs[1] });
    return { accountId, threadId, runs, messages };
  });
  const user = t.withIdentity(identity);
  const thread = () => t.run((ctx) => ctx.db.get(ids.threadId));
  const forgets = () => t.run((ctx) => ctx.db.query("agentForgets").collect());
  const deleteForGood = async () => {
    const nodeId = await t.run((ctx) => {
      const now = Date.now();
      return ctx.db.insert("orgNodes", { accountId: ids.accountId, kind: "thread", sourceId: ids.threadId, name: "Snake", parentId: null, orderKey: "a0", createdAt: now, updatedAt: now, activityAt: now });
    });
    await user.mutation(api.orgTree.trash, { nodeIds: [nodeId] });
    // In the Trash it can still come back, and so can what was said.
    expect(await forgets()).toEqual([]);
    await user.mutation(api.orgTree.purge, { nodeIds: [nodeId] });
  };
  return { t, ...ids, user, thread, forgets, deleteForGood };
}

describe("a thread's conversation on a computer", () => {
  it("is kept by the newest run only", async () => {
    const { user, threadId, runs, thread } = await fixture();
    expect(await user.mutation(api.agentSessions.record, { threadId, runId: runs[1]!, session: { ...session, throughMessageId: runs[1]!, told: ["now"], coding: true } })).toEqual({ kept: true });
    expect(await user.mutation(api.agentSessions.record, { threadId, runId: runs[0]!, session: null })).toEqual({ kept: false });
    expect((await thread())?.agentSessions).toMatchObject([{ sessionId: "s1", throughMessageId: runs[1], coding: true }]);
    expect(await user.query(api.spectraThreads.getSummary, { threadId })).toMatchObject({ agentSessions: [{ sessionId: "s1" }] });
  });

  it("is one for each AI on each computer, the last used first, and the single one of before is among them", async () => {
    const { t, user, threadId, runs, thread } = await fixture();
    await t.run((ctx) => ctx.db.patch(threadId, { agentSession: { ...session, throughMessageId: runs[0]! } }));
    const record = (next: Partial<typeof session> & { provider?: never } | (Omit<typeof session, "provider"> & { provider: "claude" | "codex" })) => user.mutation(api.agentSessions.record, { threadId, runId: runs[1]!, session: { ...session, ...next } as never });
    await record({ provider: "codex", sessionId: "c1", computerId: "pc", throughMessageId: runs[1]! });
    expect((await thread())?.agentSessions?.map((each) => each.sessionId)).toEqual(["c1", "s1"]);
    expect((await thread())?.agentSession).toBeUndefined();
    await record({ provider: "claude", sessionId: "s2", computerId: "laptop", throughMessageId: runs[1]! });
    await record({ provider: "claude", sessionId: "s1", computerId: "pc", throughMessageId: runs[1]! });
    expect((await thread())?.agentSessions?.map((each) => `${each.sessionId} ${each.computerId}`)).toEqual(["s1 pc", "s2 laptop", "c1 pc"]);
  });

  it("goes back in each AI's own conversation to the first of the messages it heard that are taken back", async () => {
    const { t, user, threadId, runs, messages, thread } = await fixture();
    const by = (provider: string, index: number) => t.run(async (ctx) => {
      const reply = (await ctx.db.query("spectraMessages").withIndex("by_run", (q) => q.eq("runId", runs[index]!)).collect()).find((message) => message.role === "assistant");
      await ctx.db.patch(reply!._id, { metadata: { answeredWith: provider } });
    });
    await by("claude", 0);
    await by("codex", 1);
    const kept = [{ ...session, throughMessageId: runs[0]! }, { ...session, provider: "codex" as const, sessionId: "c1", throughMessageId: runs[1]! }];
    await t.run((ctx) => ctx.db.patch(threadId, { agentSessions: kept }));
    // Claude never heard the second question: nothing of its own goes back.
    await user.mutation(api.spectraThreads.rewindThread, { threadId, messageId: messages[1]! });
    expect((await thread())?.agentSessions?.map((each) => each.backTo)).toEqual([undefined, runs[1]]);
    await user.mutation(api.spectraThreads.rewindThread, { threadId, messageId: messages[0]! });
    expect((await thread())?.agentSessions?.map((each) => each.backTo)).toEqual([runs[0], runs[1]]);
  });

  it("is nobody else's to change", async () => {
    const { t, threadId, runs } = await fixture();
    await expect(t.withIdentity({ subject: "someone-else" }).mutation(api.agentSessions.record, { threadId, runId: runs[1]!, session: null })).rejects.toThrow();
  });

  it("remembers the project and the mode", async () => {
    const { user, threadId, thread } = await fixture();
    expect(await user.query(api.agentSessions.computerOf, { threadId })).toBeNull();
    await user.mutation(api.agentSessions.setAgentProject, { threadId, project: { projectId: "p1", computerId: "pc", name: " Snake " } });
    await user.mutation(api.agentSessions.setAgentMode, { threadId, mode: "ask" });
    expect(await thread()).toMatchObject({ agentProject: { projectId: "p1", name: "Snake" }, agentMode: "ask" });
    expect(await user.query(api.agentSessions.computerOf, { threadId })).toBe("pc");
  });

  it("goes back to the message an edit replaces, and is not gone on with when that one was added midway", async () => {
    const first = await fixture();
    await first.user.mutation(api.agentSessions.record, { threadId: first.threadId, runId: first.runs[1]!, session });
    await first.user.mutation(api.spectraThreads.rewindThread, { threadId: first.threadId, messageId: first.messages[1]! });
    expect((await first.thread())?.agentSessions?.[0]?.backTo).toBe(first.runs[1]);

    const second = await fixture();
    await second.user.mutation(api.agentSessions.record, { threadId: second.threadId, runId: second.runs[1]!, session });
    await second.user.mutation(api.spectraThreads.rewindThread, { threadId: second.threadId, messageId: second.messages[2]! });
    expect((await second.thread())?.agentSessions?.[0]?.backTo).toBe("gone");
  });

  it("is deleted with its thread, once its computer is there", async () => {
    const { user, threadId, runs, forgets, deleteForGood } = await fixture();
    await user.mutation(api.agentSessions.record, { threadId, runId: runs[1]!, session });
    await deleteForGood();
    const rows = await forgets();
    expect(rows).toMatchObject([{ threadId, computerId: "pc" }]);
    const listed = await user.query(api.agentSessions.forgets, {});
    expect(listed).toEqual([{ id: rows[0]!._id, threadId, computerId: "pc" }]);
    await user.mutation(api.agentSessions.forgotten, { ids: [rows[0]!._id] });
    expect(await forgets()).toEqual([]);
  });

  it("asks nothing of a computer for a thread that had none", async () => {
    const { forgets, deleteForGood } = await fixture();
    await deleteForGood();
    expect(await forgets()).toEqual([]);
  });
});
