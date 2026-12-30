/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { upsertArtifactSummary } from "./orgTreeShared";
import schema from "./schema";
import { pumpTimers } from "../src/test/convex-timers";

/* Your activity's counts: kept as things happen, with what was there before read in once. */

const modules = import.meta.glob("./**/*.ts");
const HOUR = 3_600_000;
beforeEach(() => void vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 9) }));
afterEach(() => void vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  const accountId = await t.run((ctx) => ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: 1, updatedAt: 1 }));
  const make = (type: string, createdAt: number) =>
    t.run(async (ctx) => {
      const id: Id<"spectraArtifacts"> = await ctx.db.insert("spectraArtifacts", { ownerAccountId: accountId, blueprintKey: type, title: "One", content: {}, schemaVersion: 1, tags: [], status: "active", createdAt, updatedAt: createdAt } as never);
      await upsertArtifactSummary(ctx, (await ctx.db.get(id))!);
      return id;
    });
  return { t, make, me: t.withIdentity({ subject: "ana", email: "ana@example.test", emailVerified: true }) };
}

it("reads in what was there before once, then counts as things happen", async () => {
  const { t, make, me } = await setup();
  await make("document", Date.UTC(2026, 10, 3));
  await make("quiz", Date.UTC(2026, 11, 28));
  // A school's task comes in by itself.
  await make("planner_task", Date.UTC(2026, 11, 28));
  await me.mutation(api.activity.beat, { areas: 0 });
  // Made between the beginning and the reading: counted once.
  vi.setSystemTime(Date.now() + 1_000);
  const last = await make("document", Date.now());
  await t.finishAllScheduledFunctions(pumpTimers());
  // Changed later, it isn't made again.
  await t.run(async (ctx) => upsertArtifactSummary(ctx, { ...(await ctx.db.get(last))!, updatedAt: Date.now() + 5 }));
  const mine = (await me.query(api.activityCounts.mine, {}))!;
  expect(mine.ready).toBe(true);
  expect(mine.days.map(({ day, made }) => [day, made])).toEqual([
    ["2026-11-03", [{ type: "document", count: 1 }]],
    ["2026-12-28", [{ type: "quiz", count: 1 }]],
    ["2026-12-29", [{ type: "document", count: 1 }]],
  ]);
});

it("counts the hours someone is here", async () => {
  const { t, me } = await setup();
  await me.mutation(api.activity.beat, { areas: 0 });
  vi.setSystemTime(Date.now() + 5 * 60_000);
  await me.mutation(api.activity.beat, { areas: 0 });
  vi.setSystemTime(Date.now() + HOUR);
  await me.mutation(api.activity.beat, { areas: 0 });
  await t.finishAllScheduledFunctions(pumpTimers());
  expect((await me.query(api.activityCounts.mine, {}))!.days).toMatchObject([{ day: "2026-12-29", hours: (1 << 9) | (1 << 10) }]);
  await expect(t.query(api.activityCounts.mine, {})).rejects.toThrow("AUTH_NOT_SIGNED_IN");
});

it("begins when the page is opened first, and only once", async () => {
  const { t, make, me } = await setup();
  await make("document", Date.UTC(2026, 10, 3));
  await me.mutation(api.activityCounts.begin, {});
  await me.mutation(api.activityCounts.begin, {});
  await t.finishAllScheduledFunctions(pumpTimers());
  const mine = (await me.query(api.activityCounts.mine, {}))!;
  expect(mine).toMatchObject({ since: expect.any(Number), ready: true });
  expect(mine.days.flatMap(({ made }) => made ?? [])).toEqual([{ type: "document", count: 1 }]);
});
