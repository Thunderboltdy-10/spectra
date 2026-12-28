/// <reference types="vite/client" />
import { afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import { settleStudentSyncState } from "./schoolSyncShared";
import { SCHOOL_SYNC_KINDS } from "../shared/school-sync";
import { syncStatus } from "./school";
import type { QueryCtx } from "./_generated/server";
import type { FunctionReturnType } from "convex/server";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "login-student", email: "student@example.test", emailVerified: true };
const counts = { fetched: 0, created: 0, updated: 0, unchanged: 0, tombstoned: 0, projected: 0, skipped: 0, quarantined: 0, conflicts: 0, errors: 0 };
const syncStatusHandler = Reflect.get(syncStatus, "_handler") as (ctx: QueryCtx, args: Record<string, never>) => Promise<FunctionReturnType<typeof api.school.syncStatus>>;
afterEach(() => vi.useRealTimers());

async function fixture() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-23T10:00:00Z"));
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Student", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { schoolId, accountId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const integrationId = await ctx.db.insert("schoolIntegrations", {
      schoolId, provider: "managebac", baseUrl: "https://api.managebac.com", authHeaderName: "auth-token", authScheme: "raw", status: "connected", tokenMode: "read_only", secretPurpose: "managebac-api-token",
      manifestVersion: 1, capabilityCoverage: { discovered: 1, verifiedReadable: 1, unverified: 0, failed: 0, quarantined: 0 },
      syncPolicy: { frequencyMinutes: 60, autoCreateClasses: false, autoImportTasks: true, autoApplySafeUpdates: true, conflictMode: "review" },
      freshnessSlaMinutes: 60, requestBudgetPerMinute: 180, bootstrapVersion: 1, lastSyncAt: now,
      createdByAccountId: accountId, updatedByAccountId: accountId, createdAt: now, updatedAt: now,
    });
    return { schoolId, accountId, integrationId };
  });
  const student = t.withIdentity(identity);
  const run = (syncKind: "classes" | "past_tasks" = "classes") => t.run(async (ctx) => ctx.db.insert("externalSyncRuns", {
    ...ids, kind: "manual", syncKind, status: "completed", trigger: "user", stage: "complete", capabilityIds: [], counts,
    attemptCount: 0, nextAttemptAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
  }));
  return { t, ids, student, run };
}

it("persists a retry gate across requests and increases delays up to one hour", async () => {
  const { t, student } = await fixture();
  for (const minutes of [5, 15, 30, 60, 60]) {
    const now = Date.now();
    expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: true, nextAttemptAt: now + minutes * 60_000 });
    expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: false, reason: "cooldown" });
    vi.setSystemTime(now + minutes * 60_000);
  }
  expect(await t.run((ctx) => ctx.db.query("schoolSyncBootstraps").collect())).toHaveLength(1);
});

it("waits for explicit class confirmation, then completes its own sync before allowing the first brief", async () => {
  const { t, student, run } = await fixture();
  const claim = await student.mutation(api.managebac.claimLoginSync, {});
  const runId = await run();
  await t.run((ctx) => ctx.db.patch(runId, { status: "partial" }));
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt: claim.attemptAt!, runIds: [runId] })).toEqual({ completed: false });
  await t.run((ctx) => ctx.db.patch(runId, { status: "completed" }));
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt: claim.attemptAt! - 1, runIds: [runId] })).toEqual({ completed: false });
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt: claim.attemptAt!, runIds: [runId] })).toEqual({ completed: false, waitingForClasses: true });
  expect(await student.query(api.managebac.onboardingStatus, {})).toMatchObject({ phase: "choose_classes" });
  expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: false, reason: "choose_classes" });
  expect(await student.mutation(api.dailyBriefs.claim, { day: "2026-10-23" })).toBe(false);
  await student.mutation(api.managebac.confirmSchoolSetup, { expectedRevision: 0 });
  expect(await student.query(api.managebac.onboardingStatus, {})).toMatchObject({ phase: "syncing" });
  const selected = await student.mutation(api.managebac.claimLoginSync, {});
  expect(selected).toMatchObject({ claimed: true, classesOnly: false });
  // Repeated confirmation cannot bypass a failed sync's retry budget.
  await student.mutation(api.managebac.confirmSchoolSetup, { expectedRevision: 0 });
  expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: false, reason: "cooldown" });
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt: selected.attemptAt!, runIds: [runId] })).toMatchObject({ completed: true });
  expect(await student.query(api.managebac.onboardingStatus, {})).toMatchObject({ phase: "ready" });
  // The tour must also be completed or skipped before generating the brief.
  expect(await student.mutation(api.dailyBriefs.claim, { day: "2026-10-23" })).toBe(false);
  await t.run(async (ctx) => {
    const account = await ctx.db.query("accounts").first();
    await ctx.db.insert("accountPreferences", { accountId: account!._id, scope: "account", scopeKey: "account", values: { integrations: { setupStatus: "done" } }, schemaVersion: 1, updatedAt: Date.now() });
    await ctx.db.insert("dailyBriefs", { accountId: account!._id, day: "2026-10-23", state: "ready", recap: "Written before school data arrived", claimedAt: Date.now() - 60_000, updatedAt: Date.now() - 60_000 });
  });
  expect(await student.query(api.dailyBriefs.today, { day: "2026-10-23" })).toBeNull();
  expect(await student.mutation(api.dailyBriefs.claim, { day: "2026-10-23" })).toBe(true);
  expect(await student.mutation(api.dailyBriefs.claim, { day: "2026-10-23" })).toBe(false);
  vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
  expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: false, reason: "completed" });
});

it("is done when the school's key was never given a kind, and only for what the sync itself found refused", async () => {
  const { t, ids, student, run } = await fixture();
  const first = await student.mutation(api.managebac.claimLoginSync, {});
  await student.mutation(api.managebac.finishLoginSync, { attemptAt: first.attemptAt!, runIds: [await run()] });
  await student.mutation(api.managebac.confirmSchoolSetup, { expectedRevision: 0 });
  const selected = await student.mutation(api.managebac.claimLoginSync, {});
  const attemptAt = selected.attemptAt!;
  const runIds = [await run(), await run("past_tasks")];
  // Said by the caller, with nothing kept of it.
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt, runIds, refused: ["dropbox_files"] })).toEqual({ completed: false });
  const stateId = await t.run((ctx) => ctx.db.insert("schoolSyncStates", { ...ids, kind: "dropbox_files", state: "blocked", errorCode: "INTEGRATION_SYNC_FAILED", updatedAt: Date.now() }));
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt, runIds, refused: ["dropbox_files"] })).toEqual({ completed: false });
  await t.run((ctx) => ctx.db.patch(stateId, { errorCode: "INTEGRATION_PERMISSION_DENIED" }));
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt, runIds, refused: ["dropbox_files"] })).toMatchObject({ completed: true });
  expect(await student.query(api.managebac.onboardingStatus, {})).toMatchObject({ phase: "ready" });
});

it("lists classes for choosing when only older changes wait for review", async () => {
  const { t, student, run } = await fixture();
  const claim = await student.mutation(api.managebac.claimLoginSync, {});
  const runId = await run();
  await t.run((ctx) => ctx.db.patch(runId, { status: "awaiting_review", stage: "review_conflicts" }));
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt: claim.attemptAt!, runIds: [runId] })).toEqual({ completed: false, waitingForClasses: true });
  expect(await student.query(api.managebac.onboardingStatus, {})).toMatchObject({ phase: "choose_classes" });
});

it("can finish when the reader turns every kind off, once the always-on past tasks have synced", async () => {
  const { t, ids, student, run } = await fixture();
  const first = await student.mutation(api.managebac.claimLoginSync, {});
  await student.mutation(api.managebac.finishLoginSync, { attemptAt: first.attemptAt!, runIds: [await run()] });
  await student.mutation(api.managebac.confirmSchoolSetup, { expectedRevision: 0 });
  const selected = await student.mutation(api.managebac.claimLoginSync, {});
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt: selected.attemptAt!, runIds: [] })).toEqual({ completed: false });
  await t.run(async (ctx) => {
    for (const kind of SCHOOL_SYNC_KINDS) await ctx.db.insert("schoolSyncPreferences", { ...ids, kind, mode: "off", updatedAt: Date.now() });
  });
  // Past tasks can't be turned off, so their run is still waited for.
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt: selected.attemptAt!, runIds: [] })).toEqual({ completed: false });
  expect(await student.mutation(api.managebac.finishLoginSync, { attemptAt: selected.attemptAt!, runIds: [await run("past_tasks")] })).toMatchObject({ completed: true });
  expect(await student.query(api.managebac.onboardingStatus, {})).toMatchObject({ phase: "ready" });
});

it("resumes setup when an admin adds the school's key after signup", async () => {
  const { t, ids, student } = await fixture();
  await t.run((ctx) => ctx.db.patch(ids.integrationId, { status: "disconnected" }));
  expect(await student.query(api.managebac.onboardingStatus, {})).toMatchObject({ phase: "awaiting_connection" });
  expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: false, reason: "not_connected" });
  await t.run((ctx) => ctx.db.patch(ids.integrationId, { status: "connected" }));
  expect(await student.query(api.managebac.onboardingStatus, {})).toMatchObject({ phase: "loading_classes" });
  expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: true, classesOnly: true });
});

it("does not report another person's school-wide sync as this student's success", async () => {
  const { student } = await fixture();
  expect((await student.query(api.school.syncStatus, {})).connection.lastSyncAt).toBeNull();
});

it.each(["idle", "queued", "running"] as const)("keeps %s sync metadata clock-free without a running deadline", async state => {
  const { t, ids, student } = await fixture();
  await t.run(ctx => ctx.db.insert("schoolSyncStates", { ...ids, kind: "classes", state,
    ...(state === "running" ? {} : { dueAt: Date.now() + 60_000 }), updatedAt: Date.now() }));
  const result = await student.run(async ctx => {
    const clock = vi.spyOn(Date, "now").mockImplementation(() => { throw Error("No running sync deadline needs the clock"); });
    try { return await syncStatusHandler(ctx, {}); } finally { clock.mockRestore(); }
  });
  expect(result.kinds.find(row => row.kind === "classes")?.state).toBe(state);
});

it("keeps a sync running until its exact watchdog deadline", async () => {
  const { t, ids, student } = await fixture();
  const dueAt = Date.now() + 60_000;
  await t.run(ctx => ctx.db.insert("schoolSyncStates", { ...ids, kind: "classes", state: "running", dueAt, updatedAt: Date.now() }));
  for (const [now, state] of [[dueAt - 1, "running"], [dueAt, "idle"]] as const) {
    const result = await student.run(async ctx => {
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      try { return await syncStatusHandler(ctx, {}); } finally { clock.mockRestore(); }
    });
    expect(result.kinds.find(row => row.kind === "classes")?.state).toBe(state);
  }
});

it("retries the old setup that incorrectly completed without current memberships", async () => {
  const { t, ids, student } = await fixture();
  await t.run((ctx) => ctx.db.insert("schoolSyncBootstraps", {
    accountId: ids.accountId, integrationId: ids.integrationId,
    attemptCount: 1, lastAttemptAt: Date.now() - 60_000,
    nextAttemptAt: Date.now() + 240_000, completedAt: Date.now() - 30_000,
  }));
  expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: true });
  expect(await student.mutation(api.managebac.claimLoginSync, {})).toMatchObject({ claimed: false, reason: "cooldown" });
  const attempt = await t.run((ctx) => ctx.db.query("schoolSyncBootstraps").unique());
  expect(attempt?.completedAt).toBeUndefined();
});

it.each(["running", "partial", "completed"] as const)("keeps the student status truthful for %s projections", async (status) => {
  const { t, ids, run } = await fixture();
  const runId = await run();
  await t.run(async (ctx) => {
    await ctx.db.insert("schoolSyncStates", { ...ids, kind: "classes", state: "running", lastSyncRunId: runId, updatedAt: Date.now() });
    await settleStudentSyncState(ctx, (await ctx.db.get(runId))!, status, Date.now());
  });
  const state = await t.run((ctx) => ctx.db.query("schoolSyncStates").first());
  expect(state?.state).toBe(status === "completed" ? "idle" : status === "running" ? "running" : "failed");
  expect(state?.lastSuccessAt !== undefined).toBe(status === "completed");
});

it("a sync that only ever gets part of the data waits longer each time", async () => {
  const { t, ids, run } = await fixture();
  const runId = await run();
  await t.run((ctx) => ctx.db.insert("schoolSyncStates", { ...ids, kind: "classes", state: "running", lastSyncRunId: runId, updatedAt: Date.now() }));
  const waits: number[] = [];
  for (let pass = 0; pass < 11; pass += 1) {
    await t.run(async (ctx) => settleStudentSyncState(ctx, (await ctx.db.get(runId))!, "partial", Date.now()));
    waits.push(((await t.run((ctx) => ctx.db.query("schoolSyncStates").first()))!.dueAt! - Date.now()) / 60_000);
  }
  expect(waits).toEqual([5, 5, 5, 8, 16, 32, 64, 128, 256, 360, 360]);
  await t.run(async (ctx) => settleStudentSyncState(ctx, (await ctx.db.get(runId))!, "completed", Date.now()));
  expect((await t.run((ctx) => ctx.db.query("schoolSyncStates").first()))!.failureStreak).toBeUndefined();
});

it("requires an authenticated school member", async () => {
  const { t } = await fixture();
  await expect(t.mutation(api.managebac.claimLoginSync, {})).rejects.toThrow("AUTH");
});

it("only exposes saved sync progress to its owning account", async () => {
  const { t, student, run } = await fixture();
  const runId = await run();
  expect(await student.query(api.managebac.studentSyncProgress, { runIds: [runId] })).toMatchObject([{ syncRunId: runId, status: "completed" }]);
  await t.run((ctx) => ctx.db.patch(runId, { accountId: undefined }));
  await expect(student.query(api.managebac.studentSyncProgress, { runIds: [runId] })).rejects.toThrow("AUTH_FORBIDDEN");
});

it("answers setup without reading the clock, so the query stays cacheable (E2)", async () => {
  const { t, ids, student } = await fixture();
  const created = await t.run(async (ctx) => (await ctx.db.get(ids.accountId))!._creationTime);
  const first = await student.query(api.managebac.onboardingStatus, {});
  expect(first).toMatchObject({ establishedAt: created + 48 * 60 * 60 * 1_000 });
  expect(first).not.toHaveProperty("established");
  vi.setSystemTime(new Date("2026-10-27T10:00:00Z"));
  expect(await student.query(api.managebac.onboardingStatus, {})).toEqual(first);
});

it("allows the first brief on a day after setup has had time to settle (E2)", async () => {
  const { t, ids, student } = await fixture();
  await t.run(async (ctx) => ctx.db.insert("dailyBriefs", { accountId: ids.accountId, day: "2026-10-26", state: "ready", claimedAt: Date.now(), recap: "Done", ahead: "Next", suggestions: [], updatedAt: Date.now() } as never));
  expect(await student.query(api.dailyBriefs.today, { day: "2026-10-23" })).toBeNull();
  expect(await student.query(api.dailyBriefs.today, { day: "2026-10-26" })).toMatchObject({ state: "ready" });
});
