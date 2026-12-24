/// <reference types="vite/client" />
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");
const bridgeKey = "managebac-unchanged-pass-key-0123456789012345678901";
const alice = { subject: "unchanged-pass-alice", email: "alice@unchanged.example.test", emailVerified: true as const };
const counts = { fetched: 0, created: 0, updated: 0, unchanged: 0, tombstoned: 0, projected: 0, skipped: 0, quarantined: 0, conflicts: 0, errors: 0 };

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
}

async function seed(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const now = Date.now() - 10_000;
    const schoolId = await ctx.db.insert("schools", {
      name: "Unchanged pass school", slug: "unchanged-pass", verifiedDomains: [], status: "active",
      timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: alice.subject, email: alice.email, emailVerified: true, name: "Alice", status: "active", createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const integrationId = await ctx.db.insert("schoolIntegrations", {
      schoolId, provider: "managebac", baseUrl: "https://unchanged.example.test", authHeaderName: "X-API-Key", authScheme: "raw",
      status: "connected", tokenMode: "read_only", secretPurpose: "managebac-test", manifestVersion: 1,
      capabilityCoverage: { discovered: 1, verifiedReadable: 1, unverified: 0, failed: 0, quarantined: 0 },
      syncPolicy: { frequencyMinutes: 60, autoCreateClasses: false, autoImportTasks: true, autoApplySafeUpdates: true, conflictMode: "review" },
      freshnessSlaMinutes: 60, requestBudgetPerMinute: 30, bootstrapVersion: 1,
      createdByAccountId: accountId, updatedByAccountId: accountId, createdAt: now, updatedAt: now,
    });
    const capabilityId = await ctx.db.insert("integrationCapabilities", {
      integrationId, schoolId, category: "assignments", name: "Tasks", recordType: "assignment", method: "GET", path: "/tasks",
      purpose: "Tasks", scope: "personal", minimumRole: "student", pagination: "page", changeStrategy: "full_reconciliation",
      freshnessSlaMinutes: 60, contractVersion: "test-v1", permissionState: "read_only", verificationStatus: "verified",
      routeSource: "manual_verified", normalization: {}, lastVerifiedAt: now, lastSuccessAt: now, createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("externalIdentityMappings", {
      integrationId, schoolId, accountId, providerUserId: "mb-alice", verifiedEmailHash: "fixture", status: "verified",
      matchCount: 1, createdAt: now, updatedAt: now,
    });
    return { schoolId, accountId, integrationId, capabilityId };
  });
}

type Seeded = Awaited<ReturnType<typeof seed>>;

/** A claimed current-tasks job, as the scheduled claim leaves it. */
async function claimedJob(t: ReturnType<typeof convexTest>, f: Seeded, trigger: "schedule" | "user", lease: string) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const syncRunId = await ctx.db.insert("externalSyncRuns", {
      integrationId: f.integrationId, schoolId: f.schoolId, accountId: f.accountId, kind: trigger === "schedule" ? "scheduled" : "manual",
      status: "leased", trigger, stage: "claimed", capabilityIds: [f.capabilityId], counts: { ...counts },
      cursorState: { version: 1, startedAt: now, requests: 1, syncKind: "current_tasks", selectionDigest: "classes-101",
        connectionKey: "connection", manifestVersion: 1, completedCapabilityIds: [], classIds: ["101"], yearGroupIds: [],
        targets: { classIds: ["101"], yearGroupIds: [], tasks: [] } },
      leaseToken: lease, leaseExpiresAt: now + 10 * 60_000, syncKind: "current_tasks",
      attemptCount: 1, nextAttemptAt: now, startedAt: now, createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("externalSyncCapabilityRuns", {
      syncRunId, integrationId: f.integrationId, capabilityId: f.capabilityId, status: "queued", pageCount: 0, recordCount: 0, createdAt: now, updatedAt: now,
    });
    const state = await ctx.db.query("schoolSyncStates").first();
    const fields = { state: "running" as const, lastSyncRunId: syncRunId, dueAt: now + 15 * 60_000, updatedAt: now };
    if (state) await ctx.db.patch(state._id, fields);
    else await ctx.db.insert("schoolSyncStates", { accountId: f.accountId, schoolId: f.schoolId, integrationId: f.integrationId, kind: "current_tasks", ...fields });
    return syncRunId;
  });
}

/** One of the student's tasks, as the last good sync left it. */
function storedTask(t: ReturnType<typeof convexTest>, f: Seeded) {
  return t.run((ctx) => ctx.db.insert("externalRecords", {
    integrationId: f.integrationId, schoolId: f.schoolId, providerRecordId: "9", providerRecordKey: "assignment:9",
    recordType: "assignment", classification: "personal", audienceScope: "mapped_user", mappedAccountId: f.accountId, providerClassId: "101",
    normalized: { title: "Enzyme lab" }, payloadVersion: "1", sourceHash: "h1", tombstone: false, syncKind: "current_tasks",
    sourceState: "available", fetchedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
  }));
}

let nonce = 0;
function check(t: ReturnType<typeof convexTest>, f: Seeded, syncRunId: Id<"externalSyncRuns">, lease: string, read: string) {
  const body = { passDigest: read, pages: 2, records: 30, leaseToken: lease };
  const payloadDigest = createHash("sha256").update(canonicalJson(body)).digest("base64url");
  const timestamp = Date.now();
  const value = `unchanged-${++nonce}`;
  const signature = createHmac("sha256", bridgeKey)
    .update(["sync-check", alice.subject, f.integrationId, syncRunId, timestamp, value, payloadDigest].join("|"))
    .digest("base64url");
  return t.withIdentity(alice).mutation(api.managebac.checkUnchangedPass, {
    integrationId: f.integrationId, syncRunId, ...body, payloadDigest, timestamp, nonce: value, signature,
  });
}

function fail(t: ReturnType<typeof convexTest>, f: Seeded, syncRunId: Id<"externalSyncRuns">, lease: string, errorCode: string) {
  const body = { errorCode, errorSummary: "ManageBac didn't answer.", leaseToken: lease };
  const payloadDigest = createHash("sha256").update(canonicalJson(body)).digest("base64url");
  const timestamp = Date.now();
  const value = `failed-${++nonce}`;
  const signature = createHmac("sha256", bridgeKey)
    .update(["sync-fail", alice.subject, f.integrationId, syncRunId, timestamp, value, payloadDigest].join("|"))
    .digest("base64url");
  return t.withIdentity(alice).mutation(api.managebac.failSync, {
    integrationId: f.integrationId, syncRunId, ...body, payloadDigest, timestamp, nonce: value, signature,
  });
}

/** What a full pass's reconciliation leaves: the run completed and its digest on the job. */
async function completeInFull(t: ReturnType<typeof convexTest>, syncRunId: Id<"externalSyncRuns">) {
  await t.run(async (ctx) => {
    const run = (await ctx.db.get(syncRunId))!;
    await ctx.db.patch(syncRunId, { status: "completed", stage: "complete", completedAt: Date.now() });
    const state = (await ctx.db.query("schoolSyncStates").first())!;
    await ctx.db.patch(state._id, { state: "idle", lastSuccessAt: Date.now(), passDigest: run.passDigest });
  });
}

describe("ManageBac unchanged passes", () => {
  const previousKey = process.env.SPECTRA_CONNECTOR_BRIDGE_KEY;
  beforeEach(() => {
    process.env.SPECTRA_CONNECTOR_BRIDGE_KEY = bridgeKey;
  });
  afterEach(() => {
    process.env.SPECTRA_CONNECTOR_BRIDGE_KEY = previousKey;
  });

  it("finishes a scheduled pass that read what the last one stored, without reconciling", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    // The first pass has nothing to compare with: it commits in full and keeps its digest.
    const first = await claimedJob(t, f, "schedule", "lease-1");
    expect(await check(t, f, first, "lease-1", "read-a")).toEqual({ unchanged: false });
    const kept = (await t.run((ctx) => ctx.db.get(first)))!.passDigest;
    expect(kept).toBeTruthy();
    await completeInFull(t, first);

    // The next scheduled pass read the same: it completes as it stands.
    const second = await claimedJob(t, f, "schedule", "lease-2");
    const finished = await check(t, f, second, "lease-2", "read-a");
    expect(finished).toMatchObject({ unchanged: true, status: "completed" });
    const after = await t.run(async (ctx) => ({
      run: await ctx.db.get(second),
      state: await ctx.db.query("schoolSyncStates").first(),
      capabilityRuns: await ctx.db.query("externalSyncCapabilityRuns").collect(),
      seen: await ctx.db.query("externalSyncSeenKeys").collect(),
    }));
    expect(after.run).toMatchObject({ status: "completed", stage: "complete", counts: { fetched: 30, unchanged: 30 } });
    expect(after.state).toMatchObject({ state: "idle", passDigest: kept, lastSyncRunId: second });
    expect(after.state!.dueAt).toBeGreaterThan(Date.now());
    expect(after.capabilityRuns.filter((row) => row.syncRunId === second).map((row) => row.status)).toEqual(["completed"]);
    expect(after.seen).toEqual([]);
  });

  it("reads in full when the provider changed, and until that pass completes", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    const first = await claimedJob(t, f, "schedule", "lease-1");
    await check(t, f, first, "lease-1", "read-a");
    await completeInFull(t, first);

    const changed = await claimedJob(t, f, "schedule", "lease-2");
    expect(await check(t, f, changed, "lease-2", "read-b")).toEqual({ unchanged: false });
    // Its pages may now differ from what was stored: nothing matches until it completes.
    expect((await t.run((ctx) => ctx.db.query("schoolSyncStates").first()))!.passDigest).toBeUndefined();
    const retry = await claimedJob(t, f, "schedule", "lease-3");
    expect(await check(t, f, retry, "lease-3", "read-a")).toEqual({ unchanged: false });
  });

  it.each([
    ["INTEGRATION_PROVIDER_UNAVAILABLE", "available"],
    ["INTEGRATION_RATE_LIMITED", "available"],
    ["INTEGRATION_CREDENTIAL_REJECTED", "available"],
    ["INTEGRATION_PERMISSION_DENIED", "temporarily_unavailable"],
  ])("after %s keeps the student's task %s, and reads in full next time", async (errorCode, sourceState) => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    const first = await claimedJob(t, f, "schedule", "lease-1");
    await check(t, f, first, "lease-1", "read-a");
    await completeInFull(t, first);
    const recordId = await storedTask(t, f);

    const failed = await claimedJob(t, f, "schedule", "lease-2");
    await fail(t, f, failed, "lease-2", errorCode);
    expect(await t.run((ctx) => ctx.db.get(recordId))).toMatchObject({ sourceState });

    // ManageBac answers as it did before the failure, which says nothing about what is stored now.
    const next = await claimedJob(t, f, "schedule", "lease-3");
    expect(await check(t, f, next, "lease-3", "read-a")).toEqual({ unchanged: false });
  });

  it("hides a task once access is refused, also after a sync that only got no answer", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    const recordId = await storedTask(t, f);
    const silent = await claimedJob(t, f, "schedule", "lease-1");
    await fail(t, f, silent, "lease-1", "INTEGRATION_PROVIDER_UNAVAILABLE");
    const refused = await claimedJob(t, f, "schedule", "lease-2");
    await fail(t, f, refused, "lease-2", "INTEGRATION_PERMISSION_DENIED");
    expect(await t.run((ctx) => ctx.db.get(recordId))).toMatchObject({ sourceState: "temporarily_unavailable" });
  });

  it("never skips a pass the student asked for", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    const first = await claimedJob(t, f, "schedule", "lease-1");
    await check(t, f, first, "lease-1", "read-a");
    await completeInFull(t, first);
    const asked = await claimedJob(t, f, "user", "lease-2");
    expect(await check(t, f, asked, "lease-2", "read-a")).toEqual({ unchanged: false });
  });
});

/** The scheduled worker's signed claim. */
function claim(t: ReturnType<typeof convexTest>) {
  const workerId = "convex:worker-test";
  const payloadDigest = createHash("sha256").update(canonicalJson({ workerId })).digest("base64url");
  const timestamp = Date.now();
  const value = `claim-${++nonce}`;
  const signature = createHmac("sha256", bridgeKey).update(["scheduled-claim", timestamp, value, payloadDigest].join("|")).digest("base64url");
  return t.mutation(api.managebac.claimScheduledSync, { workerId, payloadDigest, timestamp, nonce: value, signature });
}

describe("The scheduled claim", () => {
  const previousKey = process.env.SPECTRA_CONNECTOR_BRIDGE_KEY;
  beforeEach(() => {
    process.env.SPECTRA_CONNECTOR_BRIDGE_KEY = bridgeKey;
  });
  afterEach(() => {
    process.env.SPECTRA_CONNECTOR_BRIDGE_KEY = previousKey;
  });

  it("hands the worker its connector context and says when nothing else is due", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("managebacClassSelections", {
        integrationId: f.integrationId, schoolId: f.schoolId, accountId: f.accountId, providerClassId: "101",
        providerRecordKey: "class:101", selected: true, retention: "keep_in_spectra", selectionRevision: 1,
        selectedAt: now, createdAt: now, updatedAt: now,
      });
      await ctx.db.insert("schoolSyncStates", {
        accountId: f.accountId, schoolId: f.schoolId, integrationId: f.integrationId, kind: "current_tasks",
        state: "queued", dueAt: now - 1_000, dueTrigger: "user", updatedAt: now,
      });
    });
    const claimed = await claim(t);
    expect(claimed).toMatchObject({
      syncKind: "current_tasks",
      more: false,
      context: {
        integration: { _id: f.integrationId, baseUrl: "https://unchanged.example.test" },
        capabilities: [{ _id: f.capabilityId, path: "/tasks" }],
        mapping: { status: "verified", providerUserId: "mb-alice" },
        selection: { revision: 1, selectedClassIds: ["101"] },
        actor: { accountId: f.accountId, email: alice.email },
      },
    });
    // What the context call would have answered, the claim already said.
    const asked = await t.run(async (ctx) => ctx.db.get(f.integrationId));
    expect(claimed && "context" in claimed ? claimed.context.integration.schoolId : null).toBe(asked!.schoolId);
    expect(await claim(t)).toBeNull();
  });

  it("rests the job of an account that is gone, so it stops being due", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.patch(f.accountId, { status: "deactivated" });
      await ctx.db.insert("schoolSyncStates", {
        accountId: f.accountId, schoolId: f.schoolId, integrationId: f.integrationId, kind: "current_tasks",
        state: "queued", dueAt: now - 1_000, dueTrigger: "schedule", updatedAt: now,
      });
    });
    expect(await claim(t)).toBeNull();
    const state = await t.run((ctx) => ctx.db.query("schoolSyncStates").first());
    expect(state).toMatchObject({ state: "idle" });
    expect(state!.dueAt).toBeUndefined();
  });

  it("schedules no seen-key purge for a pass that kept none", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    const first = await claimedJob(t, f, "schedule", "lease-1");
    await check(t, f, first, "lease-1", "read-a");
    await completeInFull(t, first);
    const second = await claimedJob(t, f, "schedule", "lease-2");
    expect(await check(t, f, second, "lease-2", "read-a")).toMatchObject({ unchanged: true });
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(scheduled.filter((job) => job.name.includes("purgeSyncSeenKeys"))).toEqual([]);
  });
});

/** The worker saying ManageBac refused the school's key. */
const refuse = (t: ReturnType<typeof convexTest>, f: Seeded, syncRunId: Id<"externalSyncRuns">, lease: string) =>
  fail(t, f, syncRunId, lease, "INTEGRATION_CREDENTIAL_REJECTED");

describe("A key ManageBac refused", () => {
  const previousKey = process.env.SPECTRA_CONNECTOR_BRIDGE_KEY;
  beforeEach(() => {
    process.env.SPECTRA_CONNECTOR_BRIDGE_KEY = bridgeKey;
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => {
    process.env.SPECTRA_CONNECTOR_BRIDGE_KEY = previousKey;
    vi.useRealTimers();
  });
  const HOUR = 60 * 60_000;
  const read = (t: ReturnType<typeof convexTest>, f: Seeded) => t.run(async (ctx) => ({
    integration: (await ctx.db.get(f.integrationId))!,
    states: await ctx.db.query("schoolSyncStates").collect(),
  }));

  it("is tried again by itself, later each time, and then every stopped job runs", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    await refuse(t, f, await claimedJob(t, f, "schedule", "lease-1"), "lease-1");
    // Another job came due while the connection was stopped.
    await t.run((ctx) => ctx.db.insert("schoolSyncStates", {
      accountId: f.accountId, schoolId: f.schoolId, integrationId: f.integrationId, kind: "grades",
      state: "queued", dueAt: Date.now() - 1_000, dueTrigger: "schedule", updatedAt: Date.now(),
    }));
    expect(await claim(t)).toBeNull();
    let now = await read(t, f);
    expect(now.integration.status).toBe("blocked");
    expect(now.integration.keyLook).toEqual({ at: Date.now() + HOUR, refused: 0 });
    expect(now.states.map((state) => [state.state, state.dueAt])).toEqual([["blocked", undefined], ["blocked", undefined]]);

    const first = now.integration.keyLook!.at;
    vi.setSystemTime(first);
    expect(await t.mutation(internal.managebac.lookAtRefusedKey, { integrationId: f.integrationId, at: first })).toEqual({ opened: true });
    now = await read(t, f);
    expect(now.integration.status).toBe("connected");
    expect(now.states.map((state) => [state.state, state.dueAt, state.errorCode])).toEqual([["queued", first, undefined], ["queued", first, undefined]]);

    // Still refused: the next look waits longer, and an old one changes nothing.
    await refuse(t, f, await claimedJob(t, f, "schedule", "lease-2"), "lease-2");
    now = await read(t, f);
    expect(now.integration.keyLook).toEqual({ at: first + 4 * HOUR, refused: 1 });
    expect(await t.mutation(internal.managebac.lookAtRefusedKey, { integrationId: f.integrationId, at: first })).toEqual({ opened: false });

    // It worked in between: a new refusal starts from an hour again.
    await t.run((ctx) => ctx.db.patch(f.integrationId, { status: "connected", lastSyncAt: first + 5 * HOUR }));
    vi.setSystemTime(first + 30 * HOUR);
    await refuse(t, f, await claimedJob(t, f, "schedule", "lease-3"), "lease-3");
    expect((await read(t, f)).integration.keyLook).toEqual({ at: first + 31 * HOUR, refused: 0 });
  });

  it("starts the stopped jobs again when an administrator opens the connection", async () => {
    const t = convexTest(schema, modules);
    const f = await seed(t);
    await refuse(t, f, await claimedJob(t, f, "schedule", "lease-1"), "lease-1");
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("schoolMemberships").first())!._id, { role: "school_admin" }));
    expect(await t.withIdentity(alice).mutation(api.managebac.reopenBlocked, {})).toEqual({ reopened: true });
    const now = await read(t, f);
    expect(now.integration).toMatchObject({ status: "connected" });
    expect(now.integration.keyLook).toBeUndefined();
    expect(now.states[0]).toMatchObject({ state: "queued", dueAt: Date.now() });
  });
});
