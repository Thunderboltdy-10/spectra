/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";

/* What one AI did and thought for a reply, for the next one; and which AI a person picks. */

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  const person = (clerkId: string) => t.withIdentity({ subject: clerkId, email: `${clerkId}@example.test`, emailVerified: true });
  const threadId = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "S", slug: "s", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const [ana] = await Promise.all(["ana", "bo"].map(async (clerkId) => {
      const accountId = await ctx.db.insert("accounts", { clerkId, email: `${clerkId}@example.test`, emailVerified: true, name: clerkId, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    }));
    return ctx.db.insert("spectraThreads", { ownerAccountId: ana!, schoolId, title: "Osmosis", origin: "chat", status: "active", messageCount: 0, createdAt: now, updatedAt: now });
  });
  return { t, ana: person("ana"), bo: person("bo"), threadId };
}

describe("what was done for a reply", () => {
  it("gives each step with how it went and what it printed, and the thinking that was shown, to its own person only", async () => {
    const { t, ana, bo, threadId } = await setup();
    const { runId, executionId } = await ana.mutation(api.spectraRuns.beginRun, { sourceSurface: "chat", userPrompt: "Explain osmosis", submissionKey: "one", threadId, modelUsed: "m" });
    const messageId = await t.run(async (ctx) => {
      const say = async (sequence: number, type: string, payload: object) => void (await ctx.db.insert("spectraRunEvents", { runId, executionId, sequence, type, payload: { type, runId, ...payload }, createdAt: sequence }));
      await say(101, "reasoning_delta", { id: "a", content: "Cells first, " });
      await say(102, "step", { id: "s1", label: "Reading Cell notes", status: "running" });
      await say(103, "reasoning_delta", { id: "a", content: "then water." });
      await say(104, "step_output", { id: "s1", output: "Osmosis: page 4" });
      await say(105, "step", { id: "s1", label: "Read Cell notes", status: "done" });
      return ctx.db.insert("spectraMessages", { threadId, role: "assistant", content: "Water moves.", runId, createdAt: 200 });
    });
    expect(await ana.query(api.threadSteps.ofReply, { threadId, messageId })).toEqual({
      steps: [{ label: "Read Cell notes", status: "done", output: "Osmosis: page 4" }],
      thought: "Cells first, then water.",
    });
    expect(await ana.query(api.threadSteps.thoughts, { threadId, runIds: [runId] })).toEqual([{ runId, thought: "Cells first, then water." }]);
    await expect(bo.query(api.threadSteps.ofReply, { threadId, messageId })).rejects.toThrow("Thread not found");
  });
});

describe("which AI a person picks", () => {
  it("lists the chats they picked one for, and nobody else's", async () => {
    const { ana, bo, threadId } = await setup();
    expect(await ana.query(api.aiModels.picks, {})).toEqual([]);
    await ana.mutation(api.spectraThreads.setModels, { threadId, main: "claude:opus@high" });
    expect(await ana.query(api.aiModels.picks, {})).toEqual([{ threadId, title: "Osmosis", main: "claude:opus@high" }]);
    expect(await bo.query(api.aiModels.picks, {})).toEqual([]);
  });
});
