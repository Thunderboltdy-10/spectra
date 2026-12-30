/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  admitSideWork,
  ALLOWANCE_SPENT_MESSAGE,
  artificialAnalysisPrices,
  assertAiAllowance,
  costMicros,
  day,
  mergePrices,
  openRouterPrices,
  priceKey,
  recordRunCost,
  SIDE_WORK_PER_HOUR,
} from "./aiCost";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "ai-cost-person", email: "person@aicost.test", emailVerified: true };

describe("prices", () => {
  it("finds one model under every name it goes by", () => {
    expect(priceKey("openai/gpt-5.5")).toBe("gpt-5-5");
    expect(priceKey("gpt-5-5")).toBe("gpt-5-5");
    expect(priceKey("codex/gpt-5.5")).toBe("gpt-5-5");
    expect(priceKey("anthropic/claude-sonnet-4.5:beta")).toBe("claude-sonnet-4-5");
    expect(priceKey("openai/gpt-5-2025-08-07")).toBe("gpt-5");
  });

  it("prices each token kind, cached input at its own price or as input", () => {
    const tokens = { input: 1_000, cachedInput: 2_000, output: 500, reasoning: 200 };
    // $1/M input, $0.10/M cached, $4/M output: 1000 + 200 + 2000 micros.
    expect(costMicros(tokens, { input: 1, cachedInput: 0.1, output: 4 })).toBe(3_200);
    expect(costMicros(tokens, { input: 1, output: 4 })).toBe(5_000);
    // Reasoning priced apart only where a provider prices it apart.
    expect(costMicros(tokens, { input: 1, cachedInput: 0.1, output: 4, reasoning: 8 })).toBe(1_000 + 200 + 1_200 + 1_600);
    // Input the provider also kept for later requests costs a quarter more.
    expect(costMicros({ ...tokens, cacheWrite: 800 }, { input: 1, cachedInput: 0.1, output: 4 })).toBe(3_200 + 200);
  });

  it("takes Artificial Analysis first and OpenRouter for what it lacks", () => {
    const primary = artificialAnalysisPrices([
      { slug: "gpt-5-5", pricing: { price_1m_input_tokens: 1.25, price_1m_output_tokens: 10 } },
      { slug: "free-model", pricing: { price_1m_input_tokens: 0, price_1m_output_tokens: 0 } },
    ]);
    const fallback = openRouterPrices({
      data: [
        { id: "openai/gpt-5.5", pricing: { prompt: "0.0000013", completion: "0.00001", input_cache_read: "0.000000125" } },
        { id: "z-ai/glm-5.3", pricing: { prompt: "0.0000005", completion: "0.000002" } },
      ],
    });
    const merged = mergePrices(primary, fallback, ["gpt-5-5", "glm-5-3", "missing"]);
    expect(merged).toHaveLength(2);
    const gpt = merged.find((price) => price.key === "gpt-5-5")!;
    expect(gpt).toMatchObject({ source: "artificial_analysis", input: 1.25, output: 10 });
    expect(gpt.cachedInput).toBeCloseTo(0.125);
    expect(merged.find((price) => price.key === "glm-5-3")).toMatchObject({ source: "openrouter" });
  });
});

async function setup() {
  const t = convexTest(schema, modules);
  const accountId = await t.run(async (ctx) => {
    const now = Date.now();
    const id = await ctx.db.insert("accounts", {
      clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Person",
      status: "active", createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("modelPrices", {
      key: "gpt-5-5", model: "openai/gpt-5.5", day: day(now), source: "artificial_analysis",
      input: 1, cachedInput: 0.1, output: 4, fetchedAt: now, expiresAt: now + 1,
    });
    return id;
  });
  return { t, accountId };
}

const report = (tokens: { input: number; cachedInput: number; output: number }, own?: { input: number; output: number }) => ({
  byModel: {
    "spectra|openai/gpt-5.5": { source: "spectra", model: "openai/gpt-5.5", ...tokens, reasoning: 0, calls: 1, reportedCostMicros: 9 },
    ...(own ? { "own_subscription|codex/gpt-5.5": { source: "own_subscription", model: "codex/gpt-5.5", ...own, cachedInput: 0, reasoning: 0, calls: 1 } } : {}),
  },
});

describe("a person's month", () => {
  it("adds only each report's growth, and keeps own subscriptions apart", async () => {
    const { t, accountId } = await setup();
    await t.run(async (ctx) => {
      const run = { runId: "run" as unknown as Id<"spectraAiRuns">, executionId: "e", workerId: "w" };
      const now = Date.now();
      const first = await recordRunCost(ctx, { accountId, usage: report({ input: 1_000, cachedInput: 0, output: 0 }), newRun: true, now, run });
      const second = await recordRunCost(ctx, {
        accountId, usage: report({ input: 3_000, cachedInput: 1_000, output: 500 }, { input: 10_000, output: 0 }),
        before: first, newRun: false, now, run,
      });
      // Reported again unchanged: nothing more.
      await recordRunCost(ctx, { accountId, usage: report({ input: 3_000, cachedInput: 1_000, output: 500 }, { input: 10_000, output: 0 }), before: second, newRun: false, now, run });
      const row = (await ctx.db.query("aiUsageMonth").collect())[0]!;
      expect(row.runs).toBe(1);
      expect(row.tokens).toEqual({ input: 3_000, cachedInput: 1_000, output: 500, reasoning: 0 });
      expect(row.costMicros).toBe(3_000 + 100 + 2_000);
      expect(row.ownTokens.input).toBe(10_000);
      expect(row.ownCostMicros).toBe(10_000);
      expect(row.reportedCostMicros).toBe(9);
    });
  });

  it("counts a model's long requests at the price it asks for them", async () => {
    const { t, accountId } = await setup();
    await t.run(async (ctx) => {
      const now = Date.now();
      const price = { key: priceKey("anthropic/claude-haiku-5.5"), model: "claude-haiku-5-5", day: day(now), input: 0.1, cachedInput: 0.01, output: 0.5, source: "openrouter" as const, fetchedAt: now, expiresAt: now + 1_000 };
      await ctx.db.insert("modelPrices", price);
      const entry = { source: "spectra", model: "anthropic/claude-haiku-5.5", input: 100_000, cachedInput: 0, output: 0, reasoning: 0, calls: 1 };
      await recordRunCost(ctx, { accountId, usage: { byModel: { short: entry, long: { ...entry, long: true } } }, newRun: true, now, run: { runId: "run" as unknown as Id<"spectraAiRuns">, executionId: "e", workerId: "w" } });
      expect((await ctx.db.query("aiUsageMonth").collect())[0]!.costMicros).toBe(10_000 + 50_000);
    });
  });

  it("adds work outside a run to the same month, a search at what it was billed", async () => {
    const { t, accountId } = await setup();
    const person = t.withIdentity(identity);
    await person.mutation(api.aiCost.recordSideWork, { usage: report({ input: 1_000, cachedInput: 0, output: 100 }) });
    await person.mutation(api.aiCost.recordSideWork, { usage: report({ input: 1_000, cachedInput: 0, output: 100 }) });
    const row = await t.run(async (ctx) => (await ctx.db.query("aiUsageMonth").collect())[0]!);
    // Each report is its own work, so both count, and neither is a run.
    expect(row).toMatchObject({ accountId, runs: 0, costMicros: 2 * (1_000 + 400) });
    expect(row.tokens.input).toBe(2_000);
    await person.mutation(api.aiCost.recordSideWork, {
      usage: { byModel: { a: { source: "spectra", model: "openai/gpt-5.5", input: 10, cachedInput: 0, output: 10, reasoning: 0, calls: 1, reportedCostMicros: 5_000, billedAsReported: true } } },
    });
    expect((await t.run(async (ctx) => (await ctx.db.query("aiUsageMonth").collect())[0]!)).costMicros).toBe(2_800 + 5_000);
    // Nobody signed in: nothing is written.
    await t.mutation(api.aiCost.recordSideWork, { usage: report({ input: 1, cachedInput: 0, output: 1 }) }).catch(() => null);
    expect(await t.run(async (ctx) => (await ctx.db.query("aiUsageMonth").collect()).length)).toBe(1);
  });

  it("says when the month is used, for work that goes on without AI", async () => {
    const { t } = await setup();
    const person = t.withIdentity(identity);
    expect(await person.mutation(api.aiCost.beginSideWork, {})).toBe(true);
    await person.mutation(api.aiCost.recordSideWork, { usage: report({ input: 2_000_000, cachedInput: 0, output: 0 }) });
    expect(await person.mutation(api.aiCost.beginSideWork, {})).toBe(false);
  });

  it("holds a script's flood of side work before any of it is paid for, and only for the hour", async () => {
    const { t, accountId } = await setup();
    const now = Date.parse("2026-12-03T10:05:00Z");
    await t.run(async (ctx) => {
      await admitSideWork(ctx, accountId, now);
      const row = (await ctx.db.query("spectraRunAdmissions").collect())[0]!;
      // It is not a run: the hour's runs are counted apart.
      expect(row).toMatchObject({ count: 0, side: { count: 1 } });
      await ctx.db.patch(row._id, { side: { ...row.side!, count: SIDE_WORK_PER_HOUR } });
      await expect(admitSideWork(ctx, accountId, now)).rejects.toThrow("AI_SIDE_WORK_BUSY");
      await admitSideWork(ctx, accountId, now + 3_600_000);
    });
  });

  it("warns once at 80% and holds new runs at 100%", async () => {
    const { t, accountId } = await setup();
    await t.run(async (ctx) => {
      const run = { runId: "run" as unknown as Id<"spectraAiRuns">, executionId: "e", workerId: "w" };
      const now = Date.now();
      // $1.60 of input at $1/M.
      const first = await recordRunCost(ctx, { accountId, usage: report({ input: 1_600_000, cachedInput: 0, output: 0 }), newRun: true, now, run });
      let row = (await ctx.db.query("aiUsageMonth").collect())[0]!;
      expect(row.warnedAt).toBe(now);
      await assertAiAllowance(ctx, accountId, now);
      await recordRunCost(ctx, { accountId, usage: report({ input: 2_000_000, cachedInput: 0, output: 0 }), before: first, newRun: false, now: now + 1, run });
      row = (await ctx.db.query("aiUsageMonth").collect())[0]!;
      expect(row.warnedAt).toBe(now);
      await expect(assertAiAllowance(ctx, accountId, now)).rejects.toThrow(ALLOWANCE_SPENT_MESSAGE);
    });
    const mine = await t.withIdentity(identity).query(api.aiCost.mine, {});
    expect(mine).toMatchObject({ share: 1, warned: true });
  });

  it("schedules a price for a model it doesn't know, once per worker", async () => {
    const { t, accountId } = await setup();
    await t.run(async (ctx) => {
      const run = { runId: "run" as unknown as Id<"spectraAiRuns">, executionId: "e", workerId: "w" };
      const usage = { byModel: { a: { source: "spectra", model: "new/unknown-9", input: 100, cachedInput: 0, output: 10, reasoning: 0, calls: 1 } } };
      const now = Date.now();
      const first = await recordRunCost(ctx, { accountId, usage, newRun: true, now, run });
      expect(first?.lateKeys).toEqual(["unknown-9"]);
      await recordRunCost(ctx, { accountId, usage, before: first, newRun: false, now, run });
      const scheduled = await ctx.db.system.query("_scheduled_functions").collect();
      expect(scheduled.filter((job) => job.name.includes("priceLate"))).toHaveLength(1);
    });
  });
});
