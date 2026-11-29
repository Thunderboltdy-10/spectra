/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { observeDatabase } from "../scripts/perf-read-ledger";
import {
  CLAIM_LEFT_BEHIND_MS,
  RUN_TRACE_KEEP_MS,
  SWEEPER_TASKS,
  TRASH_KEEP_MS,
  monthsBefore,
  nightKey,
} from "./sweeper";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "clerk_sweeper", email: "sweeper@example.test", emailVerified: true };
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

function setup() {
  const t = convexTest(schema, modules);
  aggregateTest.register(t, "orgNodeCountByType");
  aggregateTest.register(t, "orgNodeCountByWorkspace");
  aggregateTest.register(t, "orgNodeCountByParent");
  return t;
}

async function seed(ctx: MutationCtx) {
  const now = Date.now();
  const schoolId = await ctx.db.insert("schools", {
    name: "Sweeper school", slug: `sweeper-${crypto.randomUUID()}`, verifiedDomains: [], status: "active",
    timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
  });
  const accountId = await ctx.db.insert("accounts", {
    clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Sweeper",
    status: "active", createdAt: now, updatedAt: now,
  });
  await ctx.db.insert("schoolMemberships", {
    accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now,
  });
  const artifact = (title: string) => ctx.db.insert("spectraArtifacts", {
    ownerAccountId: accountId, schoolId, blueprintKey: "document", schemaVersion: 2, title,
    content: { blocks: [] }, textIndex: title, tags: [], status: "active", createdAt: now, updatedAt: now,
  });
  return { schoolId, accountId, artifact };
}

type Ids = Awaited<ReturnType<typeof seed>>;

async function run(ctx: MutationCtx, ids: Ids, completedAt: number) {
  const runId = await ctx.db.insert("spectraAiRuns", {
    ownerAccountId: ids.accountId, schoolId: ids.schoolId, sourceSurface: "chat", status: "completed",
    userPrompt: "Plan my week", finalSummary: "Done", usage: { tokens: 10 }, createdAt: completedAt - 1_000,
    updatedAt: completedAt, completedAt,
  });
  for (let sequence = 1; sequence <= 3; sequence += 1)
    await ctx.db.insert("spectraRunEvents", { runId, executionId: "x", sequence, type: "step", payload: {}, createdAt: completedAt });
  await ctx.db.insert("spectraRunJobs", {
    runId, executionId: "x", ownerAccountId: ids.accountId, status: "completed", payload: {}, availableAt: completedAt,
    attempt: 1, createdAt: completedAt, updatedAt: completedAt,
  });
  await ctx.db.insert("spectraHarnessCheckpoints", { runId, executionId: "x", state: { messages: ["long"] }, updatedAt: completedAt });
  return runId;
}

const pass = (t: ReturnType<typeof setup>, task: keyof typeof SWEEPER_TASKS) =>
  t.mutation(internal.sweeper.pass, { task, night: nightKey(Date.now()), pass: 1 });

describe("nightly sweeper", () => {
  it("compacts finished runs after 7 days and keeps their answer, usage and open question", async () => {
    const t = setup();
    const now = Date.now();
    const ids = await t.run(async (ctx) => {
      const base = await seed(ctx);
      const old = await run(ctx, base, now - RUN_TRACE_KEEP_MS - DAY);
      await ctx.db.insert("spectraHarnessStates", {
        runId: old, ownerAccountId: base.accountId, executionId: "x", state: { loop: 1 }, updatedAt: now,
      });
      const asked = await run(ctx, base, now - RUN_TRACE_KEEP_MS - DAY);
      const question = await ctx.db.insert("spectraHarnessStates", {
        runId: asked, ownerAccountId: base.accountId, executionId: "x", state: { loop: 1 },
        pending: { kind: "question", question: "Which class?" }, steers: [], updatedAt: now,
      });
      const recent = await run(ctx, base, now - DAY);
      return { old, asked, question, recent };
    });

    const result = await pass(t, "runs");
    expect(result?.removed).toMatchObject({ spectraRunEvents: 6, spectraRunJobs: 2, spectraHarnessCheckpoints: 2, spectraHarnessStates: 1 });

    await t.run(async (ctx) => {
      const events = (runId: Id<"spectraAiRuns">) =>
        ctx.db.query("spectraRunEvents").withIndex("by_run_sequence", (q) => q.eq("runId", runId)).collect();
      const old = await ctx.db.get(ids.old);
      expect(old).toMatchObject({ finalSummary: "Done", usage: { tokens: 10 } });
      expect(old?.compactedAt).toBeDefined();
      expect(await events(ids.old)).toHaveLength(0);
      expect(await ctx.db.query("spectraHarnessStates").withIndex("by_run", (q) => q.eq("runId", ids.old)).unique()).toBeNull();
      expect(await ctx.db.get(ids.question)).toMatchObject({ state: null, pending: { kind: "question", question: "Which class?" } });
      expect((await ctx.db.get(ids.recent))?.compactedAt).toBeUndefined();
      expect(await events(ids.recent)).toHaveLength(3);
      const record = await ctx.db.query("sweeperNights").withIndex("by_night_task", (q) => q.eq("night", nightKey(Date.now())).eq("task", "runs")).unique();
      expect(record).toMatchObject({ passes: 1, more: false, compacted: { spectraAiRuns: 2 } });
      expect(record?.removed.spectraRunEvents).toBe(6);
    });
  });

  it("reads only due runs, however many recent runs there are", async () => {
    const t = setup();
    const now = Date.now();
    await t.run(async (ctx) => {
      const base = await seed(ctx);
      await run(ctx, base, now - RUN_TRACE_KEEP_MS - DAY);
      for (let index = 0; index < 40; index += 1) await run(ctx, base, now - index * HOUR);
    });
    const reads = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await SWEEPER_TASKS.runs({ ...ctx, db: observer.db } as MutationCtx, now);
      return observer.snapshot().reads;
    });
    const runRows = reads.filter((read) => read.table === "spectraAiRuns").reduce((sum, read) => sum + read.documentsReturned, 0);
    expect(runRows).toBe(1);
    expect(reads.reduce((sum, read) => sum + read.documentsReturned, 0)).toBeLessThanOrEqual(10);
  });

  it("thins versions to the last of each hour after 48 hours, keeping named and current ones", async () => {
    const t = setup();
    const now = Date.now();
    const hour = Math.floor((now - 5 * DAY) / HOUR) * HOUR;
    const ids = await t.run(async (ctx) => {
      const base = await seed(ctx);
      const artifactId = await base.artifact("Essay");
      const version = (createdAt: number, extra: Record<string, unknown> = {}) => ctx.db.insert("spectraArtifactVersions", {
        artifactId, ownerAccountId: base.accountId, schoolId: base.schoolId, source: "manual", after: { at: createdAt }, createdAt, ...extra,
      });
      const first = await version(hour + 60_000);
      const second = await version(hour + 10 * 60_000, { parentVersionId: first });
      const last = await version(hour + 20 * 60_000, { parentVersionId: second });
      const named = await version(hour + 2 * HOUR + 60_000, { name: "Draft for Ms Ruiz", parentVersionId: last });
      const afterNamed = await version(hour + 2 * HOUR + 5 * 60_000, { parentVersionId: named });
      const recentA = await version(now - HOUR, { parentVersionId: afterNamed });
      const current = await version(now - HOUR + 60_000, { parentVersionId: recentA });
      await ctx.db.patch(artifactId, { currentVersionId: current });
      return { first, second, last, named, afterNamed, recentA, current };
    });

    const result = await pass(t, "versions");
    expect(result?.removed).toEqual({ spectraArtifactVersions: 2 });

    await t.run(async (ctx) => {
      expect(await ctx.db.get(ids.first)).toBeNull();
      expect(await ctx.db.get(ids.second)).toBeNull();
      const last = await ctx.db.get(ids.last);
      expect(last?.thinLevel).toBe(1);
      expect(last?.parentVersionId).toBeUndefined();
      expect(await ctx.db.get(ids.named)).toMatchObject({ thinLevel: 1 });
      expect(await ctx.db.get(ids.afterNamed)).toMatchObject({ thinLevel: 1 });
      // Within 48 hours everything stays, untouched.
      expect((await ctx.db.get(ids.recentA))?.thinLevel).toBeUndefined();
      expect(await ctx.db.get(ids.current)).not.toBeNull();
    });
    // A second night has nothing left to do at this step.
    expect((await pass(t, "versions"))?.removed).toEqual({});
  });

  it("empties Trash after 30 days and leaves newer Trash alone", async () => {
    const t = setup();
    const now = Date.now();
    const ids = await t.run(async (ctx) => {
      const base = await seed(ctx);
      const node = async (title: string, orderKey: string) => ctx.db.insert("orgNodes", {
        accountId: base.accountId, schoolId: base.schoolId, parentId: null, kind: "work", name: title,
        sourceId: String(await base.artifact(title)), orderKey, typeKey: "document", createdAt: now, updatedAt: now,
      });
      return { old: await node("Old notes", "a"), recent: await node("Recent notes", "b") };
    });
    await t.withIdentity(identity).mutation(api.orgTree.trash, { nodeIds: [ids.old, ids.recent] });
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.old, { deletedAt: now - TRASH_KEEP_MS - DAY });
    });

    const result = await pass(t, "trash");
    expect(result?.removed).toEqual({ orgNodes: 1 });
    await t.run(async (ctx) => {
      expect(await ctx.db.get(ids.old)).toBeNull();
      expect(await ctx.db.get(ids.recent)).toMatchObject({ isTrashRoot: true });
    });
  });

  it("releases claims their client left behind, the way the claims module expires them", async () => {
    const t = setup();
    const now = Date.now();
    const ids = await t.run(async (ctx) => {
      const base = await seed(ctx);
      const artifactId = await base.artifact("Lab report");
      const claim = (status: "active" | "queued", leaseExpiresAt: number) => ctx.db.insert("regionClaims", {
        artifactId, schoolId: base.schoolId, actorKind: "human", actorAccountId: base.accountId, clientId: "client",
        regionId: "body", overlapDomains: [], baseStateVectorHash: "base", status, leaseExpiresAt,
        createdAt: leaseExpiresAt, updatedAt: leaseExpiresAt,
      });
      return {
        stale: await claim("active", now - CLAIM_LEFT_BEHIND_MS - HOUR),
        staleQueued: await claim("queued", now - CLAIM_LEFT_BEHIND_MS - HOUR),
        live: await claim("active", now + 60_000),
        justExpired: await claim("active", now - 60_000),
      };
    });
    expect((await pass(t, "claims"))?.compacted).toEqual({ regionClaims: 2 });
    await t.run(async (ctx) => {
      expect(await ctx.db.get(ids.stale)).toMatchObject({ status: "released", resolution: "expired" });
      expect(await ctx.db.get(ids.staleQueued)).toMatchObject({ status: "released", resolution: "expired" });
      expect(await ctx.db.get(ids.live)).toMatchObject({ status: "active" });
      expect(await ctx.db.get(ids.justExpired)).toMatchObject({ status: "active" });
    });
  });

  it("removes expired model prices, AI usage months past 13 months and its own old records", async () => {
    const t = setup();
    const now = Date.now();
    await t.run(async (ctx) => {
      const base = await seed(ctx);
      const price = (expiresAt: number, key: string) => ctx.db.insert("modelPrices", {
        key, model: `openai/${key}`, day: "2025-01-01", source: "artificial_analysis",
        input: 1, cachedInput: 0.1, output: 4, fetchedAt: now, expiresAt,
      });
      await price(now - 1, "old");
      await price(now + DAY, "new");
      const tokens = { input: 0, cachedInput: 0, output: 0, reasoning: 0 };
      const month = (key: string) => ctx.db.insert("aiUsageMonth", {
        accountId: base.accountId, month: key, costMicros: 0, reportedCostMicros: 0, tokens,
        ownCostMicros: 0, ownTokens: tokens, runs: 0, updatedAt: now,
      });
      await month(monthsBefore(now, 14));
      await month(monthsBefore(now, 12));
      await ctx.db.insert("sweeperNights", {
        night: "2020-01-01", task: "runs", passes: 1, removed: {}, compacted: {}, more: false, startedAt: now - 200 * DAY,
      });
    });
    expect((await pass(t, "records"))?.removed).toEqual({ modelPrices: 1, aiUsageMonth: 1, sweeperNights: 1 });
    await t.run(async (ctx) => {
      expect((await ctx.db.query("modelPrices").collect()).map((row) => row.key)).toEqual(["new"]);
      expect((await ctx.db.query("aiUsageMonth").collect()).map((row) => row.month)).toEqual([monthsBefore(now, 12)]);
    });
  });

  it("starts one chain of passes per task each night", async () => {
    const t = setup();
    await t.mutation(internal.sweeper.night, {});
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const tasks = scheduled
      .filter((job) => job.name.includes("sweeper") && job.name.includes("pass"))
      .map((job) => (job.args[0] as { task: string }).task)
      .sort();
    expect(tasks).toEqual(Object.keys(SWEEPER_TASKS).sort());
  });
});
