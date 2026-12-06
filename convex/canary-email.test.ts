/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { internal } from "./_generated/api";
import { canarySubject, renderCanaryEmail, type CanaryDigest } from "./canaryEmail";

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"])
    aggregateTest.register(t, name);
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

it("looks at production's background health without failing on an empty deployment", async () => {
  const t = setup();
  const health = await t.query(internal.ops.health, {});
  expect(health.jobs).toEqual({ lookingLikeLoops: [], busiest: [], truncated: false });
  expect(health.queues.nativeOutboxWaiting).toBe(0);
  expect(health.moverLeft).toBe(0);
});
