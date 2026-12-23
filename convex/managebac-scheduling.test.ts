/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { v } from "convex/values";
import schema from "./schema";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { failureRetryAt, refusalRetryAt } from "./schoolSyncShared";
import { pumpTimers } from "../src/test/convex-timers";

const modules = import.meta.glob("./**/*.ts");
afterEach(() => vi.useRealTimers());

describe("bounded ManageBac scheduling repair", () => {
  it("continues both indexed streams with tied times, excluding blocked and unscheduled integrations", async () => {
    vi.useFakeTimers();
    const dispatched: { integrationId: Id<"schoolIntegrations">; scheduledFor: number }[] = [];
    const t = convexTest(schema, {
      ...modules,
      // Execute real pagination/continuation jobs, but contain HTTP dispatch
      // inside the disposable test. No provider or live stack is contacted.
      "./executionScheduler.ts": async () => ({
        dispatchManageBacSync: internalAction({
          args: { integrationId: v.id("schoolIntegrations"), scheduledFor: v.number() },
          handler: async (_ctx, args) => { dispatched.push(args); },
        }),
      }),
    });
    const scheduledFor = Date.now() + 60_000;
    const expected = await t.run(async ctx => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", {
        name: "Scheduling fixture", slug: "scheduling-fixture", verifiedDomains: [],
        status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
      });
      const accountId = await ctx.db.insert("accounts", {
        clerkId: "scheduler-fixture", email: "scheduler@example.test", emailVerified: true,
        name: "Fixture", status: "active", createdAt: now, updatedAt: now,
      });
      const ids: Id<"schoolIntegrations">[] = [];
      for (const [status, count] of [["connected", 250], ["degraded", 120], ["revoked", 250]] as const) {
        for (let index = 0; index < count; index++) {
          const id = await ctx.db.insert("schoolIntegrations", {
            schoolId, provider: "managebac", baseUrl: "https://provider.example.test",
            authHeaderName: "X-API-Key", authScheme: "raw", status, tokenMode: "read_only",
            secretPurpose: "fixture", manifestVersion: 1,
            capabilityCoverage: { discovered: 0, verifiedReadable: 0, unverified: 0, failed: 0, quarantined: 0 },
            syncPolicy: { frequencyMinutes: 60, autoCreateClasses: false, autoImportTasks: false, autoApplySafeUpdates: false, conflictMode: "review" },
            freshnessSlaMinutes: 60, requestBudgetPerMinute: 30, bootstrapVersion: 1,
            createdByAccountId: accountId, updatedByAccountId: accountId, createdAt: now, updatedAt: now,
            nextSyncAt: index === 0 ? undefined : scheduledFor,
            blockedReason: index === 1 ? "Fixture blocked" : undefined,
          });
          if (status !== "revoked" && index > 1) ids.push(id);
        }
      }
      return ids;
    });
    const first = await t.mutation(internal.managebac.scheduleExisting, { limit: 10_000 });
    expect(first).toEqual({ scanned: 100, scheduled: 98, done: false });
    await t.finishAllScheduledFunctions(pumpTimers());
    // One worker wake-up claims any school's due work, so the repair shares wake-ups instead of
    // queuing one per connection, and never wakes for a blocked, unscheduled or revoked one.
    expect(dispatched.length).toBeGreaterThan(0);
    expect(dispatched.length).toBeLessThan(expected.length);
    expect(dispatched.every(row => expected.includes(row.integrationId))).toBe(true);
    expect(dispatched.every(row => row.scheduledFor === scheduledFor)).toBe(true);
  });

  it("finishes an empty repair without an endless continuation chain", async () => {
    vi.useFakeTimers();
    const t = convexTest(schema, modules);
    expect(await t.mutation(internal.managebac.scheduleExisting, {}))
      .toEqual({ scanned: 0, scheduled: 0, done: false });
    await t.finishAllScheduledFunctions(pumpTimers());
    expect(await t.mutation(internal.managebac.scheduleExisting, { stream: "students" }))
      .toEqual({ scanned: 0, scheduled: 0, done: true });
  });
});

describe("ManageBac retries after a failed sync", () => {
  it("asks for a kind the school's key was never given after 1, 2, 4 … days, at most two weeks", () => {
    expect([1, 2, 3, 4, 5, 30].map((streak) => refusalRetryAt(streak, 0) / 86_400_000)).toEqual([1, 2, 4, 8, 14, 14]);
  });

  it("wakes the worker less and less while the app refuses, and at once drains what waited when it is back", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-12T00:00:00Z"));
    const t = convexTest(schema, modules);
    const integrationId = await t.run(async (ctx) => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", { name: "S", slug: "s", verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
      const accountId = await ctx.db.insert("accounts", { clerkId: "outage", email: "o@example.test", emailVerified: true, name: "O", status: "active", createdAt: now, updatedAt: now });
      const id = await ctx.db.insert("schoolIntegrations", {
        schoolId, provider: "managebac", baseUrl: "https://api.managebac.com", authHeaderName: "auth-token", authScheme: "raw", status: "connected", tokenMode: "read_only", secretPurpose: "p",
        manifestVersion: 1, capabilityCoverage: { discovered: 1, verifiedReadable: 1, unverified: 0, failed: 0, quarantined: 0 },
        syncPolicy: { frequencyMinutes: 60, autoCreateClasses: false, autoImportTasks: true, autoApplySafeUpdates: true, conflictMode: "review" },
        freshnessSlaMinutes: 60, requestBudgetPerMinute: 180, bootstrapVersion: 1, createdByAccountId: accountId, updatedByAccountId: accountId, createdAt: now, updatedAt: now,
      });
      for (const kind of ["classes", "grades"] as const)
        await ctx.db.insert("schoolSyncStates", { accountId, schoolId, integrationId: id, kind, state: "idle", dueAt: now - 60 * 60_000, updatedAt: now });
      return id;
    });
    let wakes = 0;
    // A day of the 15-minute cron, every wake-up refused.
    for (let tick = 0; tick < 96; tick += 1) {
      const { woken } = await t.mutation(internal.managebac.wakeOverdueSyncs, {});
      wakes += woken;
      if (woken) await t.mutation(internal.managebac.scheduleNextDispatch, { integrationId, failed: true });
      vi.setSystemTime(Date.now() + 15 * 60_000);
    }
    expect(wakes).toBeLessThanOrEqual(27);
    const back = await t.mutation(internal.managebac.scheduleNextDispatch, { integrationId, failed: false, full: true });
    expect(back.next).toBe(Date.now());
    expect(await t.run((ctx) => ctx.db.query("managebacDispatcher").first())).not.toHaveProperty("retryAt");
    vi.useRealTimers();
  });

  it("waits twice as long after each failure in a row, up to six hours", () => {
    const now = 1_000_000;
    // A sync that failed every minute for a week ran 7,000 times; this runs about 15.
    expect([1, 2, 3, 4, 10, 20].map((streak) => (failureRetryAt(streak, now) - now) / 60_000)).toEqual([1, 2, 4, 8, 360, 360]);
  });
});
