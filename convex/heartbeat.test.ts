/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { internal } from "./_generated/api";
import { HEARTBEAT_JOBS, HEARTBEAT_JOB_NAMES, HEARTBEAT_MS, jobsOnBeat } from "./heartbeat";

const modules = import.meta.glob("./**/*.ts");
const MIDNIGHT = Date.UTC(2026, 11, 7);
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("The heartbeat", () => {
  it("gives each job its old cron's pace on the clock, whatever a few seconds' lateness", () => {
    const paces = (minutes: number, lateMs: number) =>
      new Set(jobsOnBeat(MIDNIGHT + minutes * MINUTE + lateMs).map((job) => HEARTBEAT_JOBS[job].every));
    expect(jobsOnBeat(MIDNIGHT + 20_000)).toEqual([...HEARTBEAT_JOB_NAMES]);
    expect(paces(5, -15_000)).toEqual(new Set([5]));
    expect(paces(10, 40_000)).toEqual(new Set([5, 10]));
    expect(paces(15, 2_000)).toEqual(new Set([5, 15]));
    expect(paces(30, -30_000)).toEqual(new Set([5, 10, 15, 30]));
    // Over a day each job gets exactly the turns its cron had.
    const turns = new Map<string, number>();
    for (let at = MIDNIGHT; at < MIDNIGHT + 24 * 60 * MINUTE; at += HEARTBEAT_MS)
      for (const job of jobsOnBeat(at + 3_000)) turns.set(job, (turns.get(job) ?? 0) + 1);
    for (const job of HEARTBEAT_JOB_NAMES) expect(turns.get(job)).toBe((24 * 60) / HEARTBEAT_JOBS[job].every);
  });

  it("starts nothing when no job has work, and only the job whose work is due", async () => {
    vi.setSystemTime(MIDNIGHT + 10_000);
    const t = convexTest(schema, modules);
    expect(await t.mutation(internal.heartbeat.beat, {})).toEqual({ started: [] });
    await t.run(async (ctx) => {
      const accountId = await ctx.db.insert("accounts", {
        clerkId: "user_heartbeat", email: "beat@example.test", emailVerified: true, name: "Beat",
        status: "active", createdAt: MIDNIGHT - MINUTE, updatedAt: MIDNIGHT - MINUTE,
      });
      await ctx.db.insert("briefSchedules", {
        accountId, clerkId: "user_heartbeat", wakeTime: "07:00", timeZone: "UTC", nextAt: MIDNIGHT - MINUTE, updatedAt: MIDNIGHT - MINUTE,
      });
    });
    expect(await t.mutation(internal.heartbeat.beat, {})).toEqual({ started: ["dispatch-morning-briefs"] });
    // Off its turn (briefs go every ten minutes) the due brief waits for the next one.
    vi.setSystemTime(MIDNIGHT + 5 * MINUTE);
    expect(await t.mutation(internal.heartbeat.beat, {})).toEqual({ started: [] });
  });
});
