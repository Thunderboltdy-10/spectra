/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { DEVICE_SEEN_EVERY_MS, holdForVersion, touchDevice, versionBelow } from "./bridgeGate";
import { describe as describeLine, expectedCalls, mergeCallsByPath, unexplainedComputers } from "./costCanary";

const modules = import.meta.glob("./**/*.ts");
const credential = "bridge-gate-test-credential-0000000001";

function setupTest() {
  const t = convexTest(schema, modules);
  aggregateTest.register(t, "orgNodeCountByType");
  aggregateTest.register(t, "orgNodeCountByWorkspace");
  aggregateTest.register(t, "orgNodeCountByParent");
  return t;
}

async function seed(t: ReturnType<typeof setupTest>, appVersion = "0.1.3") {
  return t.run(async (ctx) => {
    const now = Date.now() - 60 * 60_000;
    const schoolId = await ctx.db.insert("schools", {
      name: "Gate School", slug: `gate-${crypto.randomUUID()}`, verifiedDomains: [], status: "active",
      timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: "clerk_gate", email: "gate@example.test", emailVerified: true, name: "Gate",
      status: "active", createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", {
      accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now,
    });
    const credentialHash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential))),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const deviceId = await ctx.db.insert("bridgeDevices", {
      accountId, name: "Desk", platform: "windows", credentialHash, protocolVersion: "1.0",
      appVersion, pairedAt: now, lastSeenAt: now, state: "active",
    });
    return { accountId, deviceId, schoolId };
  });
}

describe("versions Spectra lets sync", () => {
  it("compares versions by their numbers", () => {
    expect(versionBelow("0.1.3", "0.1.4")).toBe(true);
    expect(versionBelow("0.1.10", "0.1.9")).toBe(false);
    expect(versionBelow("0.2.0+dev", "0.2.0")).toBe(false);
    expect(versionBelow("1.0", "1.0.1")).toBe(true);
    expect(holdForVersion("0.1.3", { blockedVersions: ["0.1.3"] })).toBe("update");
    expect(holdForVersion("0.1.3", { minimumVersion: "0.1.2", blockedVersions: [] })).toBeNull();
    expect(holdForVersion("0.1.3", null)).toBeNull();
  });
});

describe("Spectra holds a computer's syncing", () => {
  it("says so in the work signal and hands out no work while the platform is stopped", async () => {
    const t = setupTest();
    const { accountId } = await seed(t);
    expect((await t.query(api.bridgeSync.workSignal, { credential })).hold).toBeNull();
    await t.run((ctx) => ctx.db.insert("platformControls", { scope: "background", stopped: true, updatedByAccountId: accountId, updatedAt: Date.now() }));
    const signal = await t.query(api.bridgeSync.workSignal, { credential });
    expect(signal).toMatchObject({ hold: "stopped", busy: false, write: null, fs: null, export: null });
    expect(await t.mutation(api.bridgeSync.claimWrite, { credential })).toEqual({ request: null });
    expect(await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential })).toEqual({ request: null, hasMore: false });
    expect(await t.mutation(api.bridgeSync.claimExports, { credential })).toEqual({ exports: [] });
    expect(await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true })).toEqual({ request: null });
  });

  it("tells a version below the minimum to update and refuses what it sends", async () => {
    const t = setupTest();
    const { accountId, deviceId } = await seed(t, "0.1.2");
    await t.run((ctx) => ctx.db.insert("bridgeReleasePolicy", { key: "bridge", minimumVersion: "0.1.3", blockedVersions: [], updatedByAccountId: accountId, updatedAt: Date.now() }));
    expect((await t.query(api.bridgeSync.workSignal, { credential })).hold).toBe("update");
    const mountId = await t.run((ctx) => ctx.db.insert("bridgeMounts", {
      accountId, deviceId, rootLabel: "Folder", grantId: "grant_gate", state: "active",
      fileCount: 0, doubleSyncRisk: false, createdAt: Date.now(), updatedAt: Date.now(),
    }));
    await expect(t.mutation(api.bridgeSync.reportChanges, { credential, mountId, changes: [] })).rejects.toThrow("BRIDGE_UPDATE_REQUIRED");
  });
});

describe("last seen", () => {
  it("moves at most every five minutes from sync calls", async () => {
    const t = setupTest();
    const { deviceId } = await seed(t);
    const at = Date.now();
    const seen = () => t.run(async (ctx) => (await ctx.db.get(deviceId))!.lastSeenAt);
    await t.run((ctx) => ctx.db.patch(deviceId, { lastSeenAt: at - 60_000 }));
    await t.run(async (ctx) => touchDevice(ctx, (await ctx.db.get(deviceId))!, at));
    expect(await seen()).toBe(at - 60_000);
    await t.run(async (ctx) => touchDevice(ctx, (await ctx.db.get(deviceId))!, at + DEVICE_SEEN_EVERY_MS));
    expect(await seen()).toBe(at + DEVICE_SEEN_EVERY_MS);
  });
});

describe("the daily cost canary", () => {
  it("judges a computer by the files it moved, not by other people", () => {
    expect(expectedCalls(undefined)).toBe(10_000);
    expect(expectedCalls(100)).toBe(4_500);
    const rows = [
      { id: "busy", calls: 9_000, work: 400 },
      { id: "loop", calls: 16_000, work: 70 },
      { id: "old idle", calls: 600 },
      { id: "old loop", calls: 37_000 },
    ];
    expect(unexplainedComputers(rows).map(({ row }) => row.id)).toEqual(["loop", "old loop"]);
    expect(describeLine({ kind: "bridge_calls", quantity: 16_000, expected: 3_600, work: 70, callsByPath: [{ path: "bridgeSync:claimWrite", calls: 5_000 }] }))
      .toBe("16,000 calls for 70 files moved, where 3,600 would explain them. Most: bridgeSync:claimWrite 5,000");
  });

  it("keeps a computer's busiest functions across reports", () => {
    expect(mergeCallsByPath([{ path: "a", calls: 5 }], [{ path: "b", calls: 9 }, { path: "a", calls: 6 }]))
      .toEqual([{ path: "a", calls: 11 }, { path: "b", calls: 9 }]);
  });

  it("adds a computer's reported calls and work to its day and reports what work does not explain", async () => {
    const t = setupTest();
    const { accountId, deviceId } = await seed(t);
    const byPath = [{ path: "bridgeSync:claimWrite", calls: 4_000 }];
    await t.mutation(api.bridge.reportHealth, { credential, paused: false, folders: 1, appVersion: "0.3.0", calls: 9_000, work: 10, callsByPath: byPath });
    await t.mutation(api.bridge.reportHealth, { credential, paused: false, folders: 1, appVersion: "0.3.0", calls: 9_000, work: 10, callsByPath: byPath });
    const rows = await t.run((ctx) => ctx.db.query("bridgeDailyCalls").collect());
    expect(rows).toEqual([expect.objectContaining({ deviceId, accountId, calls: 18_000, work: 20, callsByPath: [{ path: "bridgeSync:claimWrite", calls: 8_000 }] })]);
    // Yesterday, as the morning run sees it.
    const yesterday = new Date(Date.now() - 24 * 60 * 60_000).toISOString().slice(0, 10);
    await t.run(async (ctx) => {
      await ctx.db.patch(rows[0]!._id, { day: yesterday });
      // A busy computer whose files explain its calls is not listed.
      await ctx.db.insert("bridgeDailyCalls", { deviceId, accountId, day: yesterday, calls: 20_000, work: 800 });
    });
    const result = await t.mutation(internal.costCanary.run, {});
    expect(result).toEqual({ day: yesterday, lines: 1 });
    const report = await t.run((ctx) => ctx.db.query("costCanaryReports").unique());
    expect(report!.lines[0]).toMatchObject({ kind: "bridge_calls", quantity: 18_000, expected: 2_100, work: 20 });
  });
});
