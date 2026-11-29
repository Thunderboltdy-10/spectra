/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

/*
 * A chat leaves the island whole. A thread has one tab per run and the island
 * shows the newest one still standing, so taking only the newest off brought
 * an older run's tab back in its place: a deleted chat that couldn't be removed.
 */

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "thread-tabs", email: "tabs@example.test", emailVerified: true as const };

async function fixture() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"]) aggregateTest.register(t, name);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Tabs", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Tabs", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const threadId = await ctx.db.insert("spectraThreads", { ownerAccountId: accountId, schoolId, title: "Essay help", origin: "chat", status: "active", messageCount: 0, createdAt: now, updatedAt: now });
    const runs: Id<"spectraAiRuns">[] = [];
    for (const [index, offset] of [2, 1, 0].entries()) {
      const at = now - offset * 1000;
      const runId = await ctx.db.insert("spectraAiRuns", { ownerAccountId: accountId, schoolId, sourceSurface: "chat", status: "completed", phase: "reading", userPrompt: `Run ${index}`, threadId, createdAt: at, updatedAt: at });
      await ctx.db.insert("spectraRunTabs", { ownerAccountId: accountId, schoolId, runId, threadId, surface: "chat", createdAt: at, updatedAt: at });
      runs.push(runId);
    }
    return { accountId, schoolId, threadId, runs };
  });
  return { t, ...ids, user: t.withIdentity(identity) };
}

describe("A chat leaving the island", () => {
  it("takes every one of its tabs, not only the newest", async () => {
    const { user, runs } = await fixture();
    expect(await user.query(api.spectraRuns.listTabs, {})).toHaveLength(1);
    await user.mutation(api.spectraRuns.hideTab, { runId: runs.at(-1)! });
    expect(await user.query(api.spectraRuns.listTabs, {})).toHaveLength(0);
  });

  it("goes when its thread is sent to the Trash", async () => {
    const { t, user, threadId, accountId } = await fixture();
    const nodeId = await t.run(async (ctx) => {
      const now = Date.now();
      return ctx.db.insert("orgNodes", { accountId, kind: "thread", sourceId: threadId, name: "Essay help", parentId: null, orderKey: "a0", createdAt: now, updatedAt: now, activityAt: now });
    });
    await user.mutation(api.orgTree.trash, { nodeIds: [nodeId] });
    expect(await user.query(api.spectraRuns.listTabs, {})).toHaveLength(0);
  });
});
