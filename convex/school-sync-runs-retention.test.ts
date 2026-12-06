/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { SYNC_RUN_KEEP_MS } from "./schoolSyncRuns";

const modules = import.meta.glob("./**/*.ts");
const NOW = Date.UTC(2026, 11, 7, 3, 10);
const DAY = 24 * 60 * 60_000;
const counts = { fetched: 4, created: 0, updated: 0, unchanged: 4, tombstoned: 0, projected: 0, skipped: 0, quarantined: 0, conflicts: 0, errors: 0 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("School sync run retention", () => {
  it("removes finished runs after two weeks with their children, keeping the latest of a kind and one an open conflict needs", async () => {
    const t = convexTest(schema, modules);
    const ids = await t.run(async (ctx) => {
      const created = NOW - 60 * DAY;
      const schoolId = await ctx.db.insert("schools", {
        name: "Retention school", slug: "retention", verifiedDomains: [], status: "active",
        timezone: "Europe/Madrid", policyVersion: 1, createdAt: created, updatedAt: created,
      });
      const accountId = await ctx.db.insert("accounts", {
        clerkId: "user_retention", email: "retention@example.test", emailVerified: true, name: "Rita", status: "active", createdAt: created, updatedAt: created,
      });
      const integrationId = await ctx.db.insert("schoolIntegrations", {
        schoolId, provider: "managebac", baseUrl: "https://retention.example.test", authHeaderName: "X-API-Key", authScheme: "raw",
        status: "connected", tokenMode: "read_only", secretPurpose: "managebac-test", manifestVersion: 1,
        capabilityCoverage: { discovered: 1, verifiedReadable: 1, unverified: 0, failed: 0, quarantined: 0 },
        syncPolicy: { frequencyMinutes: 60, autoCreateClasses: false, autoImportTasks: true, autoApplySafeUpdates: true, conflictMode: "review" },
        freshnessSlaMinutes: 60, requestBudgetPerMinute: 30, bootstrapVersion: 1,
        createdByAccountId: accountId, updatedByAccountId: accountId, createdAt: created, updatedAt: created,
      });
      const capabilityId = await ctx.db.insert("integrationCapabilities", {
        integrationId, schoolId, category: "assignments", name: "Tasks", recordType: "assignment", method: "GET", path: "/tasks",
        purpose: "Tasks", scope: "personal", minimumRole: "student", pagination: "page", changeStrategy: "full_reconciliation",
        freshnessSlaMinutes: 60, contractVersion: "test-v1", permissionState: "read_only", verificationStatus: "verified",
        routeSource: "manual_verified", normalization: {}, lastVerifiedAt: created, lastSuccessAt: created, createdAt: created, updatedAt: created,
      });
      const run = async (status: "completed" | "failed", daysAgo: number) => {
        const at = NOW - daysAgo * DAY;
        const syncRunId = await ctx.db.insert("externalSyncRuns", {
          integrationId, schoolId, accountId, kind: "scheduled", status, trigger: "schedule", stage: "done",
          capabilityIds: [capabilityId], counts, syncKind: "current_tasks", attemptCount: 1, nextAttemptAt: at,
          startedAt: at, completedAt: at, createdAt: at, updatedAt: at,
        });
        await ctx.db.insert("externalSyncCapabilityRuns", {
          syncRunId, integrationId, capabilityId, status: "completed", pageCount: 1, recordCount: 4, createdAt: at, updatedAt: at,
        });
        await ctx.db.insert("externalSyncSeenKeys", { syncRunId, schoolId, sourceIdentityKey: `id-${daysAgo}`, providerRecordKey: `task:${daysAgo}` });
        await ctx.db.insert("externalQuarantineRecords", {
          syncRunId, integrationId, schoolId, capabilityId, providerRecordKeyHash: "hash", payloadHash: "payload",
          reasonCode: "SHAPE", contractVersion: "test-v1", status: "open", createdAt: at, updatedAt: at,
        });
        return syncRunId;
      };
      const old = await run("completed", 30);
      const withConflict = await run("failed", 25);
      const latest = await run("completed", 20);
      const recent = await run("completed", 2);
      // The sync state still points at a run past its two weeks: the student has not synced since.
      await ctx.db.insert("schoolSyncStates", {
        accountId, schoolId, integrationId, kind: "current_tasks", state: "idle", lastSyncRunId: latest, updatedAt: NOW - 20 * DAY,
      });
      const recordId = await ctx.db.insert("externalRecords", {
        integrationId, schoolId, providerRecordId: "task-1", providerRecordKey: "task:1", recordType: "assignment",
        classification: "class", audienceScope: "class_members", providerClassId: "class-1", normalized: {},
        payloadVersion: "fixture-v1", sourceHash: "v2", tombstone: false, fetchedAt: created, createdAt: created, updatedAt: created,
      });
      await ctx.db.insert("externalSyncConflicts", {
        syncRunId: withConflict, integrationId, schoolId, accountId, recordId, projectionType: "resource",
        kind: "source_changed", oldSource: {}, newSource: {}, affectedLinks: [], suggestedActions: ["detach"],
        status: "open", createdAt: NOW - 25 * DAY, updatedAt: NOW - 25 * DAY,
      });
      return { old, withConflict, latest, recent };
    });

    const result = await t.mutation(internal.sweeper.pass, { task: "schoolRuns", night: "2026-12-07", pass: 1 });
    expect(result?.removed).toEqual({
      externalSyncRuns: 1, externalSyncCapabilityRuns: 1, externalSyncSeenKeys: 1, externalQuarantineRecords: 1,
    });

    await t.run(async (ctx) => {
      const left = async (table: "externalSyncCapabilityRuns" | "externalQuarantineRecords", syncRunId: Id<"externalSyncRuns">) =>
        (await ctx.db.query(table).withIndex("by_sync_run", (q) => q.eq("syncRunId", syncRunId)).collect()).length;
      expect(await ctx.db.get(ids.old)).toBeNull();
      expect(await left("externalSyncCapabilityRuns", ids.old)).toBe(0);
      expect(await left("externalQuarantineRecords", ids.old)).toBe(0);
      // Kept ones wait another two weeks before they are looked at again.
      for (const kept of [ids.latest, ids.withConflict]) {
        expect((await ctx.db.get(kept))?.updatedAt).toBe(NOW);
        expect(await left("externalSyncCapabilityRuns", kept)).toBe(1);
      }
      expect((await ctx.db.get(ids.recent))?.updatedAt).toBe(NOW - 2 * DAY);
    });

    // Once the conflict is settled and the window passes again, its run goes too.
    await t.run(async (ctx) => {
      const conflict = await ctx.db.query("externalSyncConflicts").first();
      await ctx.db.patch(conflict!._id, { status: "dismissed" });
    });
    vi.setSystemTime(NOW + SYNC_RUN_KEEP_MS + DAY);
    await t.mutation(internal.sweeper.pass, { task: "schoolRuns", night: "2026-12-22", pass: 1 });
    await t.run(async (ctx) => {
      expect(await ctx.db.get(ids.withConflict)).toBeNull();
      expect(await ctx.db.get(ids.latest)).not.toBeNull();
    });
  });
});
