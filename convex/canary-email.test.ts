/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { internal } from "./_generated/api";
import { canarySubject, renderCanaryEmail, type CanaryDigest } from "./canaryEmail";
import { jobsSince } from "./ops";

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  return t;
}

const digest = (overrides: Partial<CanaryDigest> = {}): CanaryDigest => ({
  day: "2026-12-05",
  lines: [],
  days: Array.from({ length: 14 }, (_, index) => ({ day: `2026-11-${String(22 + index).padStart(2, "0")}`, calls: index * 100, computers: 2 })),
  computers: [{ name: "LAPTOP <one>", calls: 900, expected: 600 }],
  jobs: [{ name: "cloudSync:send", runs: 40, failures: 25 }],
  aiMonthMicros: 4_810_000,
  connectorSends: 57,
  jobsFlagged: 0,
  adminUrl: "https://spectra.ink/superadmin?tab=costs",
  ...overrides,
});

it("draws the morning email from the day's numbers, escaped and with every chart", () => {
  const html = renderCanaryEmail(digest({ lines: [{ who: "a@b.c", text: "ran 3,412 times in a day", kind: "job_runs" }], jobsFlagged: 1 }));
  expect(html).toContain('<meta charset="utf-8">');
  expect(html).toContain("1 thing used more than their own work explains");
  expect(html).toContain("$4.81");
  expect(html).toContain("1 job like a loop");
  expect(html).toContain("LAPTOP &lt;one&gt;");
  expect(html).not.toContain("LAPTOP <one>");
  expect(html).toContain("900 of 600");
  expect(html).toContain("40, 25 failed");
  expect(html).toContain("Bridge calls, last two weeks");
  expect(html).toContain("https://spectra.ink/superadmin?tab=costs");
  // Mail clients drop these, so the email must not lean on them.
  expect(html).not.toMatch(/<svg|<script|<style/);
  expect(canarySubject(digest())).toBe("Spectra cost canary: nothing to look at on 2026-12-05");
});

it("says a quiet day plainly", () => {
  const html = renderCanaryEmail(digest({ computers: [], jobs: [] }));
  expect(html).toContain("Everyone&#39;s use matched their own work");
  expect(html).not.toContain("Busiest computers");
  expect(html).not.toContain("To look at");
});

it("builds the digest from a stored report", async () => {
  const t = setup();
  await t.run(async (ctx) => {
    await ctx.db.insert("costCanaryReports", {
      day: "2026-12-05",
      createdAt: Date.parse("2026-12-06T05:15:00Z"),
      lines: [{ kind: "job_runs", job: "nativeOutbox:claim", quantity: 3_412, failures: 0 }],
      computers: 0,
      accounts: 0,
      jobs: [{ name: "nativeOutbox:claim", runs: 3_412, failures: 0 }],
    });
  });
  const result = await t.query(internal.costCanary.digest, { day: "2026-12-05" });
  expect(result).not.toBeNull();
  expect(result!.lines).toEqual([{ who: "Background job nativeOutbox:claim", text: "ran 3,412 times in a day", kind: "job_runs" }]);
  expect(result!.days).toHaveLength(14);
  expect(result!.days.at(-1)!.day).toBe("2026-12-05");
  expect(result!.jobsFlagged).toBe(1);
  expect(await t.query(internal.costCanary.digest, { day: "2026-12-04" })).toBeNull();
});

it("emails only when something is unexpected, and an account at its AI allowance once a month", async () => {
  const t = setup();
  const emails = () => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.includes("costCanary")).length);
  const morning = (day: string, jobTallies: { name: string; runs: number; failures: number }[] = []) =>
    t.mutation(internal.costCanary.record, { now: Date.parse(`${day}T05:15:00Z`), jobTallies });

  expect((await morning("2026-12-05")).lines).toBe(0);
  expect(await emails()).toBe(0);
  expect((await morning("2026-12-06", [{ name: "nativeOutbox:claim", runs: 100_000, failures: 0 }])).lines).toBe(1);
  expect(await emails()).toBe(1);

  await t.run(async (ctx) => {
    const at = Date.parse("2026-12-06T12:00:00Z");
    const accountId = await ctx.db.insert("accounts", { clerkId: "canary", email: "canary@example.test", emailVerified: true, name: "Canary", status: "active", createdAt: at, updatedAt: at });
    const none = { input: 0, cachedInput: 0, output: 0, reasoning: 0 };
    await ctx.db.insert("aiUsageMonth", { accountId, month: "2026-12", costMicros: 1_000_000_000, reportedCostMicros: 0, tokens: none, ownCostMicros: 0, ownTokens: none, runs: 1, updatedAt: at });
  });
  expect((await morning("2026-12-07")).lines).toBe(1);
  expect(await emails()).toBe(2);
  expect((await morning("2026-12-08")).lines).toBe(1);
  expect(await emails()).toBe(2);
});

it("counts a day of background jobs a page at a time, however many ran", async () => {
  const calls: number[] = [];
  const total = 3_400;
  const { tallies, truncated } = await jobsSince({
    runQuery: (async (_query: unknown, { after }: { after: number }) => {
      calls.push(after);
      const rows = Math.min(1_000, total - after);
      return { tallies: [{ name: "cloudSync:claim", runs: rows, failures: after === 0 ? 2 : 0, ...(after === 0 ? { lastError: "HTTP_402" } : {}) }], next: rows === 1_000 ? after + 1_000 : null };
    }) as never,
  }, 0);
  expect(calls).toEqual([0, 1_000, 2_000, 3_000]);
  expect(tallies).toEqual([{ name: "cloudSync:claim", runs: 3_400, failures: 2, lastError: "HTTP_402" }]);
  expect(truncated).toBe(false);
});

it("looks at production's background health without failing on an empty deployment", async () => {
  const t = setup();
  const health = await t.action(internal.ops.health, {});
  expect(health.jobs).toEqual({ lookingLikeLoops: [], busiest: [], truncated: false });
  expect(health.queues.nativeOutboxWaiting).toBe(0);
  expect(health.moverLeft).toBe(0);
});
