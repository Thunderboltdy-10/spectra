/// <reference types="vite/client" />
import { createHash, createHmac } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { effectiveLimit, personStorageRow } from "./limitsShared";
import { observeDatabase } from "../scripts/perf-read-ledger";
import { detectLimitations, verificationStrength, type EvaluationCaseResult } from "../src/features/spectra/agents/foundry/evaluation";
import { pumpTimers } from "../src/test/convex-timers";

const modules = import.meta.glob("./**/*.ts");
afterEach(() => vi.useRealTimers());

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const school = (slug: string) => ctx.db.insert("schools", {
      name: slug, slug, verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const member = async (clerkId: string, schoolId: Id<"schools">) => {
      const accountId = await ctx.db.insert("accounts", {
        clerkId, email: `${clerkId}@example.test`, emailVerified: true, name: clerkId, status: "active", createdAt: now, updatedAt: now,
      });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const capped = await school("capped-school");
    const other = await school("other-school");
    return { capped, other, student: await member("capped-student", capped), neighbour: await member("other-student", other) };
  });
  const zero = { input: 0, cachedInput: 0, output: 0, reasoning: 0 };
  /** The person's AI this month, in millionths of a dollar. */
  const spend = (accountId: Id<"accounts">, schoolId: Id<"schools">, costMicros: number) =>
    t.run(async (ctx) => {
      const month = new Date(Date.now()).toISOString().slice(0, 7);
      const row = await ctx.db.query("aiUsageMonth").withIndex("by_account_month", (q) => q.eq("accountId", accountId).eq("month", month)).unique();
      if (row) await ctx.db.patch(row._id, { costMicros });
      else
        await ctx.db.insert("aiUsageMonth", {
          accountId, schoolId, month, costMicros, reportedCostMicros: 0, tokens: zero, ownCostMicros: 0, ownTokens: zero, runs: 1, updatedAt: Date.now(),
        });
    });
  /** An override as the superadmin's Limits tab writes it. */
  const override = (input: { scope: "everyone" | "school" | "person"; value: number; endsAt: number; schoolId?: Id<"schools">; accountId?: Id<"accounts"> }) =>
    t.run((ctx) => ctx.db.insert("limitOverrides", { ...input, limit: "ai_month", setByAccountId: ids.student, setAt: Date.now() }));
  let meterKey = 0;
  const useTokens = (schoolId: Id<"schools">, accountId: Id<"accounts">, input: number, output: number) =>
    Promise.all([
      t.mutation(internal.metering.record, {
        schoolId, accountId, category: "model_input_tokens", quantity: input, sourceType: "spectra_run",
        idempotencyKey: `fixture-${meterKey++}`, occurredAt: Date.now(),
      }),
      t.mutation(internal.metering.record, {
        schoolId, accountId, category: "model_output_tokens", quantity: output, sourceType: "spectra_run",
        idempotencyKey: `fixture-${meterKey++}`, occurredAt: Date.now(),
      }),
    ]);
  let submission = 0;
  const begin = (subject: string) => t.withIdentity({ subject, email: `${subject}@example.test`, emailVerified: true })
    .mutation(api.spectraRuns.beginRun, { sourceSurface: "chat", userPrompt: "Explain photosynthesis.", submissionKey: `k-${submission++}` });
  return { t, ids, spend, override, useTokens, begin };
}

it("stops new AI requests once the person's month is used, only for them, until the 1st", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const { ids, spend, begin } = await fixture();
  await spend(ids.student, ids.capped, 1_999_999);
  await expect(begin("capped-student")).resolves.toMatchObject({ created: true });
  await spend(ids.student, ids.capped, 2_000_000);
  await expect(begin("capped-student")).rejects.toThrow("You've used this month's AI");
  // Someone else, even at another school, is not affected.
  await expect(begin("other-student")).resolves.toMatchObject({ created: true });
  vi.setSystemTime(new Date("2026-10-01T00:00:01Z"));
  await expect(begin("capped-student")).resolves.toMatchObject({ created: true });
});

it("an override gives more at once, the most specific wins, and it ends by itself", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const { t, ids, spend, override, useTokens, begin } = await fixture();
  await spend(ids.student, ids.capped, 3_000_000);
  await expect(begin("capped-student")).rejects.toThrow("You've used this month's AI");
  // "+$3 until Friday": $5 for this person until midnight after Friday.
  const friday = Date.parse("2026-10-03T00:00:00Z");
  await override({ scope: "person", accountId: ids.student, schoolId: ids.capped, value: 5_000_000, endsAt: friday });
  // A smaller school-wide one doesn't undo the person's own.
  await override({ scope: "school", schoolId: ids.capped, value: 1_000_000, endsAt: Number.MAX_SAFE_INTEGER });
  await expect(begin("capped-student")).resolves.toMatchObject({ created: true });
  vi.setSystemTime(new Date("2026-10-03T00:00:01Z"));
  await spend(ids.student, ids.capped, 1_500_000);
  // Friday has passed: the school's $1 applies again.
  await expect(begin("capped-student")).rejects.toThrow("You've used this month's AI");
  // Token totals per school still add up for the usage pages.
  await useTokens(ids.capped, ids.student, 5_000, 5_000);
  const totals = await t.run((ctx) => ctx.db.query("schoolUsageTotals").withIndex("by_school_period", (q) => q.eq("schoolId", ids.capped)).collect());
  expect(Object.fromEntries(totals.map((row) => [row.periodKey, row.quantity]))).toMatchObject({ "day:2026-10-03": 10_000, total: 10_000 });
});

const BRIDGE_KEY = "agent-bridge-fixture-key-with-at-least-32-chars";
const sign = (operation: string, subject: string, subjectId: string, payloadDigest: string, nonce = `n-${Math.random()}`) => {
  const timestamp = Date.now();
  const signature = createHmac("sha256", BRIDGE_KEY)
    .update([operation, subject, subjectId, timestamp, nonce, payloadDigest].join("|"))
    .digest("base64url");
  return { timestamp, nonce, signature };
};

it.each(["self", "literal", "human"] as const)("derives honest verification strength for %s evidence at signed settlement", async kind => {
  vi.stubEnv("SPECTRA_SECRET_BRIDGE_KEY", BRIDGE_KEY);
  vi.stubEnv("SPECTRA_AGENT_EVAL_BRIDGE_KEY", BRIDGE_KEY);
  try {
    const value = await fixture();
    const { agentId, student } = await withAgent(value);
    const cases: EvaluationCaseResult[] = (["contract", "mission_truth", "adversarial"] as const).map(layer => ({
      caseId: layer, layer, required: true, passed: true, score: 1,
      reason: "Fixture judgement", judgedBy: kind === "human" && layer === "mission_truth" ? "human" : "self",
    }));
    if (kind !== "self") cases.push({ caseId: "literal", layer: "regression", required: true, passed: true, score: 1, reason: "Exact expected value" });
    const results = cases.map(entry => ({ ...entry, category: entry.layer, responseExcerpt: "Fixture answer", latencyMs: 1 }));
    const begun = await student.mutation(api.agents.beginEvalRun, {
      agentId, modelId: "fixture", provider: "fixture",
      cases: cases.map(entry => ({ id: entry.caseId, prompt: "Fixture request", expected: "Fixture expectation", category: entry.layer, required: true })),
    });
    const digest = createHash("sha256").update(canonical({ results })).digest("base64url");
    const result = await student.mutation(api.agents.settleEvalRun, {
      evalRunId: begun.evalRunId, results, payloadDigest: digest,
      ...sign("agent-eval-settle", "capped-student", begun.evalRunId, digest),
    });
    const expected = kind === "self" ? "weak" : kind === "literal" ? "moderate" : "strong";
    expect(result.verificationStrength).toBe(expected);
    expect(verificationStrength(cases, detectLimitations(cases, { hasRegressionBaseline: false }))).toBe(expected);
  } finally {
    vi.unstubAllEnvs();
  }
});

/** The settlement digest's sorted-key JSON (convex/agents.ts canonical). */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}

async function withAgent(fixtureValue: Awaited<ReturnType<typeof fixture>>) {
  const { t, ids } = fixtureValue;
  const agentId = await t.run((ctx) => ctx.db.insert("spectraArtifacts", {
    ownerAccountId: ids.student, schoolId: ids.capped, blueprintKey: "agent", title: "Study coach", summary: "Coaches study.",
    content: { instructions: { text: "Help students plan revision with calm practical steps and honest limits." }, routing: { enabled: false, description: "", examples: [], negativeExamples: [] }, tools: [], resources: [] },
    schemaVersion: 1, tags: [], status: "active", createdAt: Date.now(), updatedAt: Date.now(),
  }));
  const student = t.withIdentity({ subject: "capped-student", email: "capped-student@example.test", emailVerified: true });
  const totals = async () => Object.fromEntries((await t.run((ctx) => ctx.db.query("schoolUsageTotals")
    .withIndex("by_school_period", (q) => q.eq("schoolId", ids.capped)).collect())).map((row) => [row.periodKey, row.quantity]));
  return { agentId, student, totals };
}

it("gates a retry like a new request and does not meter the earlier attempt twice", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const value = await fixture();
  const { t, ids, spend, begin } = value;
  const run = await begin("capped-student");
  await t.run((ctx) => ctx.db.patch(run.runId, { status: "failed", usage: { promptTokens: 300, completionTokens: 100 } }));
  await spend(ids.student, ids.capped, 2_000_000);
  const student = t.withIdentity({ subject: "capped-student", email: "capped-student@example.test", emailVerified: true });
  await expect(student.mutation(api.spectraRuns.resetForRetry, { runId: run.runId, executionId: run.executionId, retryKey: "r-1" }))
    .rejects.toThrow("You've used this month's AI");
  vi.setSystemTime(new Date("2026-10-01T08:00:00Z"));
  const retried = await student.mutation(api.spectraRuns.resetForRetry, { runId: run.runId, executionId: run.executionId, retryKey: "r-2" });
  expect((await t.run((ctx) => ctx.db.get(run.runId)))?.usage).toBeUndefined();
  expect(retried.executionId).not.toBe(run.executionId);
});

it("admits Agent Foundry and evaluation work within the allowance and meters only server-signed token reports", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  vi.stubEnv("SPECTRA_SECRET_BRIDGE_KEY", BRIDGE_KEY);
  try {
    const value = await fixture();
    const { spend, ids } = value;
    const { agentId, student, totals } = await withAgent(value);
    await expect(student.mutation(api.agents.admitModelWork, { agentId })).resolves.toEqual({ admitted: true });

    const report = { agentId, purpose: "agent_foundry" as const, inputTokens: 700, outputTokens: 200 };
    const signed = sign("agent-model-work", "capped-student", agentId, "agent_foundry:700:200");
    await student.mutation(api.agents.recordModelWork, { ...report, ...signed });
    expect(await totals()).toEqual({ "day:2026-09-28": 900, "month:2026-09": 900, total: 900 });
    // A replay, a browser-invented report and an altered count all fail.
    await expect(student.mutation(api.agents.recordModelWork, { ...report, ...signed })).rejects.toThrow("AGENT_BRIDGE_REPLAYED");
    await expect(student.mutation(api.agents.recordModelWork, { ...report, timestamp: Date.now(), nonce: "forged", signature: "AAAA" }))
      .rejects.toThrow("AGENT_BRIDGE_INVALID");
    await expect(student.mutation(api.agents.recordModelWork, { ...report, inputTokens: 1, ...sign("agent-model-work", "capped-student", agentId, "agent_foundry:700:200") }))
      .rejects.toThrow("AGENT_BRIDGE_INVALID");
    expect(await totals()).toEqual({ "day:2026-09-28": 900, "month:2026-09": 900, total: 900 });

    // Evaluation: begun within the allowance, its signed per-case tokens metered at settlement.
    const cases = [{ id: "c1", prompt: "Plan my week.", expected: "A plan.", category: "quality", required: true }];
    const begun = await student.mutation(api.agents.beginEvalRun, { agentId, modelId: "m", provider: "p", cases });
    const results = [{ caseId: "c1", category: "quality", required: true, score: 1, passed: true, reason: "ok", responseExcerpt: "A plan.", latencyMs: 5, inputTokens: 60, outputTokens: 40 }];
    const digest = createHash("sha256").update(canonical({ results })).digest("base64url");
    await student.mutation(api.agents.settleEvalRun, {
      evalRunId: begun.evalRunId, results, payloadDigest: digest,
      ...sign("agent-eval-settle", "capped-student", begun.evalRunId, digest),
    });
    expect(await totals()).toEqual({ "day:2026-09-28": 1_000, "month:2026-09": 1_000, total: 1_000 });

    // With the month used, both kinds of agent model work are refused.
    await spend(ids.student, ids.capped, 2_000_000);
    await expect(student.mutation(api.agents.admitModelWork, { agentId })).rejects.toThrow("You've used this month's AI");
    await expect(student.mutation(api.agents.beginEvalRun, { agentId, modelId: "m", provider: "p", cases }))
      .rejects.toThrow("You've used this month's AI");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("an operator backfill rebuilds totals that predate the rollup, exactly and without double counting", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const { t, ids, useTokens } = await fixture();
  // Usage metered before the rollup shipped: ledger events exist, totals do not.
  await t.run(async (ctx) => {
    const meter = (schoolId: Id<"schools">, accountId: Id<"accounts">, category: "model_input_tokens" | "model_output_tokens" | "storage_bytes", day: string, quantity: number, dimensionsKey = "") =>
      ctx.db.insert("meterEvents", {
        schoolId, accountId, category, quantity, sourceType: "test", idempotencyKey: `${day}:${category}:${dimensionsKey}:${quantity}`,
        occurredAt: Date.parse(`${day}T09:00:00Z`), createdAt: Date.now(),
      });
    await meter(ids.capped, ids.student, "model_input_tokens", "2026-08-30", 700);
    await meter(ids.capped, ids.student, "model_output_tokens", "2026-08-30", 300);
    await meter(ids.capped, ids.student, "model_input_tokens", "2026-09-27", 40, "model=a");
    await meter(ids.capped, ids.student, "model_input_tokens", "2026-09-27", 60, "model=b");
    await meter(ids.other, ids.neighbour, "model_output_tokens", "2026-09-01", 5);
    await meter(ids.capped, ids.student, "storage_bytes", "2026-09-27", 9_999);
  });
  // Usage after the rollup is already in the totals, and must stay counted once.
  await useTokens(ids.capped, ids.student, 10, 5);
  const totals = (schoolId: Id<"schools">) => t.run(async (ctx) => Object.fromEntries(
    (await ctx.db.query("schoolUsageTotals").withIndex("by_school_period", (q) => q.eq("schoolId", schoolId).eq("category", "model_tokens")).collect())
      .map((row) => [row.periodKey, row.quantity]),
  ));
  expect(await totals(ids.capped)).toEqual({ "day:2026-09-28": 15, "month:2026-09": 15, total: 15 });

  await t.mutation(internal.metering.backfillSchoolUsageTotals, {});
  await t.finishAllScheduledFunctions(pumpTimers());
  const expected = {
    "day:2026-08-30": 1_000, "day:2026-09-27": 100, "day:2026-09-28": 15,
    "month:2026-08": 1_000, "month:2026-09": 115, total: 1_115,
  };
  expect(await totals(ids.capped)).toEqual(expected);
  expect(await totals(ids.other)).toEqual({ "day:2026-09-01": 5, "month:2026-09": 5, total: 5 });

  // Finished: a second call is a no-op, and a deliberate re-run changes nothing.
  expect(await t.mutation(internal.metering.backfillSchoolUsageTotals, {})).toMatchObject({ state: "complete" });
  await t.mutation(internal.metering.backfillSchoolUsageTotals, { restart: true });
  await t.finishAllScheduledFunctions(pumpTimers());
  expect(await totals(ids.capped)).toEqual(expected);
  // New usage keeps adding on top of the rebuilt totals.
  await useTokens(ids.capped, ids.student, 1, 1);
  expect(await totals(ids.capped)).toMatchObject({ "day:2026-09-28": 17, "month:2026-09": 117, total: 1_117 });
});

it("meters a stopped run from its heartbeat usage, then only the growth the worker reports afterwards", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const { t, ids, begin } = await fixture();
  const student = t.withIdentity({ subject: "capped-student", email: "capped-student@example.test", emailVerified: true });
  const run = await begin("capped-student");
  const target = { runId: run.runId, executionId: run.executionId };
  await student.mutation(api.spectraRuns.claimExecution, { ...target, workerId: "worker-a" });
  // The heartbeat stores usage only when it renews the lease.
  vi.setSystemTime(new Date("2026-09-28T10:01:05Z"));
  await student.mutation(api.spectraRuns.heartbeat, { ...target, workerId: "worker-a", usage: { promptTokens: 300, completionTokens: 100 } });
  const totals = async () => (await t.run((ctx) => ctx.db.query("schoolUsageTotals")
    .withIndex("by_school_period", (q) => q.eq("schoolId", ids.capped)).collect())).find((row) => row.periodKey === "total")?.quantity;
  await student.mutation(api.spectraRuns.stopRun, target);
  expect(await totals()).toBe(400);
  // The worker notices Stop after one more model call and reports its final total.
  const final = { ...target, status: "cancelled" as const, usage: { promptTokens: 500, completionTokens: 150 } };
  await student.mutation(api.spectraRuns.updateStatus, final);
  expect(await totals()).toBe(650);
  await student.mutation(api.spectraRuns.updateStatus, final);
  expect(await totals()).toBe(650);
});

it("meters the stored usage of a run whose worker died", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const { t, ids, begin } = await fixture();
  const student = t.withIdentity({ subject: "capped-student", email: "capped-student@example.test", emailVerified: true });
  const run = await begin("capped-student");
  const target = { runId: run.runId, executionId: run.executionId };
  await student.mutation(api.spectraRuns.claimExecution, { ...target, workerId: "worker-a" });
  vi.setSystemTime(new Date("2026-09-28T10:01:05Z"));
  await student.mutation(api.spectraRuns.heartbeat, { ...target, workerId: "worker-a", usage: { promptTokens: 700, completionTokens: 200 } });
  vi.setSystemTime(new Date("2026-09-28T10:10:00Z"));
  await t.mutation(internal.spectraRuns.reconcileStaleRuns, {});
  const rows = await t.run((ctx) => ctx.db.query("schoolUsageTotals")
    .withIndex("by_school_period", (q) => q.eq("schoolId", ids.capped)).collect());
  expect(rows.find((row) => row.periodKey === "total")?.quantity).toBe(900);
  expect((await t.run((ctx) => ctx.db.get(run.runId)))?.status).toBe("failed");
});

it("meters a replacement worker's own usage after a lease takeover", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const { t, ids, begin } = await fixture();
  const student = t.withIdentity({ subject: "capped-student", email: "capped-student@example.test", emailVerified: true });
  const run = await begin("capped-student");
  const target = { runId: run.runId, executionId: run.executionId };
  const totals = async () => (await t.run((ctx) => ctx.db.query("schoolUsageTotals")
    .withIndex("by_school_period", (q) => q.eq("schoolId", ids.capped)).collect())).find((row) => row.periodKey === "total")?.quantity;
  await student.mutation(api.spectraRuns.claimExecution, { ...target, workerId: "worker-a" });
  await student.mutation(api.spectraRuns.updateStatus, { ...target, workerId: "worker-a", status: "running", usage: { promptTokens: 300, completionTokens: 100 } });
  vi.setSystemTime(new Date("2026-09-28T10:01:05Z"));
  await student.mutation(api.spectraRuns.heartbeat, { ...target, workerId: "worker-a", usage: { promptTokens: 500, completionTokens: 120 } });
  expect(await totals()).toBe(400);
  // worker-a dies; worker-b takes the expired lease and starts counting from zero.
  vi.setSystemTime(new Date("2026-09-28T10:20:00Z"));
  await student.mutation(api.spectraRuns.claimExecution, { ...target, workerId: "worker-b" });
  expect(await totals()).toBe(620);
  const final = { ...target, workerId: "worker-b", status: "completed" as const, usage: { promptTokens: 200, completionTokens: 50 } };
  await student.mutation(api.spectraRuns.updateStatus, final);
  expect(await totals()).toBe(870);
  await student.mutation(api.spectraRuns.updateStatus, final);
  expect(await totals()).toBe(870);
});

it("meters each worker of a long run that hands itself on, and what comes after its last status", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const { t, ids, begin } = await fixture();
  const student = t.withIdentity({ subject: "capped-student", email: "capped-student@example.test", emailVerified: true });
  const run = await begin("capped-student");
  const target = { runId: run.runId, executionId: run.executionId };
  const totals = async () => (await t.run((ctx) => ctx.db.query("schoolUsageTotals")
    .withIndex("by_school_period", (q) => q.eq("schoolId", ids.capped)).collect())).find((row) => row.periodKey === "total")?.quantity;
  // Three workers of the same size: the second and third used to be read as the first one's total and not counted.
  for (const workerId of ["worker-a", "worker-b", "worker-c"]) {
    await student.mutation(api.spectraRuns.claimExecution, { ...target, workerId });
    vi.setSystemTime(Date.now() + 65_000);
    await student.mutation(api.spectraRuns.heartbeat, { ...target, workerId, usage: { promptTokens: 300, completionTokens: 100 } });
    await student.mutation(api.spectraRuns.reportUsage, { ...target, workerId, usage: { promptTokens: 400, completionTokens: 100 } });
    // As a hand-off leaves it: nobody holds the run.
    if (workerId !== "worker-c") await t.run((ctx) => ctx.db.patch(run.runId, { workerId: undefined }));
  }
  expect(await totals()).toBe(1_500);
  const done = { promptTokens: 500, completionTokens: 100 };
  await student.mutation(api.spectraRuns.updateStatus, { ...target, status: "completed", usage: done });
  expect(await totals()).toBe(1_600);
  // The thread's name and the notes come after the reply.
  await student.mutation(api.spectraRuns.reportUsage, { ...target, workerId: "worker-c", usage: { promptTokens: 700, completionTokens: 150 } });
  await student.mutation(api.spectraRuns.reportUsage, { ...target, workerId: "worker-c", usage: { promptTokens: 700, completionTokens: 150 } });
  expect(await totals()).toBe(1_850);
  // An execution that was replaced says nothing.
  await student.mutation(api.spectraRuns.reportUsage, { ...target, executionId: "old", workerId: "worker-c", usage: { promptTokens: 9_000, completionTokens: 0 } });
  expect(await totals()).toBe(1_850);
});

it("runs an agent's checks once at a time, and again after a run that was cut off", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-28T10:00:00Z"));
  const { agentId, student } = await withAgent(await fixture());
  const cases = [{ id: "c1", prompt: "Plan my week.", expected: "A plan.", category: "quality", required: true }];
  const begin = () => student.mutation(api.agents.beginEvalRun, { agentId, modelId: "m", provider: "p", cases });
  await begin();
  await expect(begin()).rejects.toThrow("AGENT_EVAL_RUNNING");
  vi.setSystemTime(new Date("2026-09-28T10:07:00Z"));
  await expect(begin()).resolves.toMatchObject({ cases });
});

it("reads only the person's own, their school's and everyone's running overrides (read budget)", async () => {
  const { t, ids, override } = await fixture();
  const later = Date.now() + 86_400_000;
  // Overrides for other people and the other school, and ended ones, must not be read.
  for (let index = 0; index < 20; index++) await override({ scope: "person", accountId: ids.neighbour, value: 9_000_000, endsAt: later });
  for (let index = 0; index < 20; index++) await override({ scope: "school", schoolId: ids.other, value: 9_000_000, endsAt: later });
  await override({ scope: "person", accountId: ids.student, value: 1, endsAt: Date.now() - 1 });
  await override({ scope: "person", accountId: ids.student, value: 3_000_000, endsAt: later });
  await override({ scope: "everyone", value: 2_500_000, endsAt: later });
  await t.run(async (ctx) => {
    await ctx.db.insert("personStorage", { accountId: ids.student, bytes: 1_000, updatedAt: Date.now() });
    await ctx.db.insert("personStorage", { accountId: ids.neighbour, bytes: 2_000, updatedAt: Date.now() });
  });
  const measured = await t.run(async (ctx) => {
    const observer = observeDatabase(ctx.db);
    const observed = { ...ctx, db: observer.db } as typeof ctx;
    const limit = await effectiveLimit(observed, { accountId: ids.student, schoolId: ids.capped }, "ai_month", Date.now());
    const stored = await personStorageRow(observed, ids.student);
    return { limit, stored: stored?.bytes, snapshot: observer.snapshot() };
  });
  expect(measured.limit).toMatchObject({ value: 3_000_000, source: "person" });
  expect(measured.stored).toBe(1_000);
  const returned = measured.snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0);
  expect(returned).toBe(3);
  expect(measured.snapshot.reads.every((row) => !row.postIndexFilter)).toBe(true);
});
