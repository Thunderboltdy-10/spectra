/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { observeDatabase } from "../scripts/perf-read-ledger";
import { POLICY_PRESETS } from "../shared/sync-policy";

/*
 * Sync settings and the first-time questions (02-sync.md): the same five
 * answers for any synced folder, changed by its Library folder, and a delete
 * or move with no answer yet asked once, then remembered.
 */

const modules = import.meta.glob("./**/*.ts");

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

const key = (n: number) => `lr_${n.toString(16).padStart(16, "0")}`;
const hash = (n: number) => n.toString(16).padStart(64, "0");

async function seed(t: ReturnType<typeof setupTest>, { syncDeletes = true } = {}) {
  const credential = `sync-settings-test-credential-${crypto.randomUUID()}`;
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Settings School", slug: `settings-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const clerkId = `clerk_settings_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "settings@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const credentialHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential))), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const deviceId = await ctx.db.insert("bridgeDevices", {
      accountId, name: "Ana's laptop", platform: "windows", credentialHash, protocolVersion: "1", appVersion: "1", pairedAt: now, lastSeenAt: now, state: "active",
    });
    const rootOrgNodeId = await ctx.db.insert("orgNodes", { accountId, schoolId, parentId: null, kind: "folder", name: "School", orderKey: "a", createdAt: now, updatedAt: now });
    const mountId = await ctx.db.insert("bridgeMounts", {
      accountId, deviceId, rootLabel: "School", grantId: "grant_settings", rootKey: "e".repeat(64), rootOrgNodeId, state: "active", fileCount: 3,
      doubleSyncRisk: false, lastScanId: crypto.randomUUID(), lastScanAt: now, createdAt: now, updatedAt: now, syncDeletes: syncDeletes || undefined,
    });
    const connectionId = await ctx.db.insert("cloudConnections", {
      accountId, provider: "notion", externalId: "notion-workspace", botId: "bot", label: "Ana's Notion", token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 },
      state: "active", lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    return { accountId, clerkId, deviceId, mountId, rootOrgNodeId, connectionId };
  });
  const resources = [1, 2, 3].map((n) => ({ localResourceId: key(n), relativePath: `Essay ${n}.docx`, size: 10, contentHash: hash(n), nativeFormat: "docx" }));
  const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: ids.mountId, resources });
  const works = registrations.map((registration) => registration.workId as Id<"spectraArtifacts">);
  const me = t.withIdentity({ subject: ids.clerkId, email: "settings@example.test", emailVerified: true });

  /** A change made in Spectra waiting for its first-time answer. */
  const waitFor = (n: number, kind: "delete" | "move", createdAt = Date.now()) =>
    t.run(async (ctx) => {
      const workId = works[n - 1]!;
      const replica = (await ctx.db.query("workReplicas").collect()).find((row) => row.workId === workId && row.kind === "local")!;
      return ctx.db.insert("bridgeFsRequests", {
        accountId: ids.accountId, workId, replicaId: replica._id, deviceId: ids.deviceId, mountId: ids.mountId, localResourceId: key(n),
        direction: "spectra-to-disk", kind, sourceRelativePath: `Essay ${n}.docx`, ...(kind === "move" ? { targetRelativePath: `Old/Essay ${n}.docx` } : {}),
        idempotencyKey: `wait-${n}-${kind}`, state: "approval-required", explanation: "Waiting for your answer.", createdAt, updatedAt: createdAt,
      });
    });
  const requests = () => t.run((ctx) => ctx.db.query("bridgeFsRequests").collect());
  return { ...ids, credential, works, me, waitFor, requests };
}

describe("a computer's synced folder", () => {
  it("shows its five answers by its Library folder, delete unanswered until asked", async () => {
    const t = setupTest();
    const world = await seed(t);
    const settings = await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId });
    expect(settings).toMatchObject({ kind: "computer", grantId: "grant_settings", name: "School", where: "Ana's laptop", files: 3, legacy: false, fixed: {} });
    expect(settings?.settings.onDelete).toBeNull();
    expect(Object.keys(settings!.settings).sort()).toEqual(["kept", "moves", "newFiles", "onDelete", "when"]);
  });

  it("changes one answer and keeps the rest", async () => {
    const t = setupTest();
    const world = await seed(t);
    const before = (await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId }))!.settings;
    await world.me.mutation(api.syncSettings.change, { nodeId: world.rootOrgNodeId, setting: { key: "when", value: "only-sync-now" }, idempotencyKey: "k1" });
    await world.me.mutation(api.syncSettings.change, { nodeId: world.rootOrgNodeId, setting: { key: "onDelete", value: "both" }, idempotencyKey: "k2" });
    const after = (await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId }))!.settings;
    expect(after).toEqual({ ...before, when: "only-sync-now", onDelete: "both" });
  });

  it("saves for an older account whose stored skips gained the newer defaults", async () => {
    const t = setupTest();
    const world = await seed(t);
    // Every default skip plus 30 of the person's own: over 100 in all, 30 their own.
    await t.run(async (ctx) => {
      const now = Date.now();
      const own = Array.from({ length: 30 }, (_, n) => `Drafts ${n}/**`);
      const { excludeGlobs, ...rest } = POLICY_PRESETS.both;
      await ctx.db.insert("syncPolicies", {
        accountId: world.accountId, scopeKind: "account", scopeId: String(world.accountId), ...rest, excludeGlobs: [...excludeGlobs, ...own], createdAt: now, updatedAt: now,
      });
    });
    await world.me.mutation(api.syncSettings.change, { nodeId: world.rootOrgNodeId, setting: { key: "when", value: "only-sync-now" }, idempotencyKey: "old" });
    expect((await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId }))?.settings.when).toBe("only-sync-now");
  });

  it("offers the new sync to a folder made before it, once", async () => {
    const t = setupTest();
    const world = await seed(t, { syncDeletes: false });
    expect((await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId }))?.legacy).toBe(true);
    // A choice about something else had stored the old answer for moves with it.
    await world.me.mutation(api.syncSettings.change, { nodeId: world.rootOrgNodeId, setting: { key: "when", value: "only-sync-now" }, idempotencyKey: "before" });
    await world.me.mutation(api.syncSettings.turnOnNewSync, { nodeId: world.rootOrgNodeId });
    const after = await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId });
    expect(after?.legacy).toBe(false);
    expect(after?.settings).toMatchObject({ moves: "at-source-too", when: "only-sync-now" });
  });

  it("starts a folder added now with moves and deletes following, and never offers it the new sync", async () => {
    const t = setupTest();
    const world = await seed(t, { syncDeletes: false });
    const add = (grantId: string, rootKey: string, extra = {}) => t.mutation(api.bridgeSync.registerMount, {
      credential: world.credential, rootLabel: "Physics EE", grantId, rootKey, scanId: crypto.randomUUID(), fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [], ...extra,
    });
    const mount = async (id: Id<"bridgeMounts">) => (await t.run((ctx) => ctx.db.get(id)))!;
    const added = await mount(await add("grant_a1", "a".repeat(64)));
    const settings = async () => await world.me.query(api.syncSettings.forNode, { nodeId: added.rootOrgNodeId! });
    expect(await settings()).toMatchObject({ legacy: false, settings: { moves: "at-source-too", onDelete: null } });
    // Its answers are read, not copied: a later choice for every folder still reaches it.
    await t.run((ctx) => ctx.db.insert("syncPolicies", {
      accountId: world.accountId, scopeKind: "account", scopeId: String(world.accountId), ...POLICY_PRESETS.both, contentDirection: "local-to-spectra", discovery: "ask", createdAt: 1, updatedAt: 1,
    }));
    expect((await settings())?.settings).toMatchObject({ newFiles: "show-under-new", moves: "at-source-too" });
    // One file picked on its own keeps its place on the computer.
    expect((await mount(await add("grant_b1", "b".repeat(64), { rootLabel: "Essay.docx", selectedFile: "Essay.docx" }))).syncDeletes).toBeUndefined();
  });

  it("keeps its settings when the computer is set up again", async () => {
    const t = setupTest();
    const world = await seed(t);
    await world.me.mutation(api.syncSettings.change, { nodeId: world.rootOrgNodeId, setting: { key: "moves", value: "only-in-spectra" }, idempotencyKey: "mine" });
    const credential = `sync-settings-again-${crypto.randomUUID()}`;
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...device } = (await ctx.db.get(world.deviceId))!;
      await ctx.db.patch(_id, { state: "revoked" });
      const credentialHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential))), (byte) => byte.toString(16).padStart(2, "0")).join("");
      await ctx.db.insert("bridgeDevices", { ...device, credentialHash, pairedAt: _creationTime });
    });
    const again = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "School", grantId: "grant_c1", rootKey: "e".repeat(64), scanId: crypto.randomUUID(), fileCount: 3, doubleSyncRisk: false, ownerLockPaths: [],
    }).then((id) => t.run((ctx) => ctx.db.get(id)));
    expect(again).toMatchObject({ rootOrgNodeId: world.rootOrgNodeId, syncDeletes: true });
    await t.run((ctx) => ctx.db.patch(world.mountId, { state: "revoked" }));
    expect((await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId }))?.settings.moves).toBe("only-in-spectra");
  });

  it("brings PDFs and images into an older folder that still leaves them out, and nothing else", async () => {
    const t = setupTest();
    const world = await seed(t);
    const before = await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId });
    expect(before?.skippedKinds).toEqual(expect.arrayContaining(["pdf", "image", "video"]));
    expect(await world.me.mutation(api.syncSettings.bringKindsIn, { nodeId: world.rootOrgNodeId, kinds: ["pdf", "image"], idempotencyKey: "media" })).toEqual({ changed: true });
    const after = await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId });
    expect(after?.skippedKinds).not.toContain("pdf");
    expect(after?.skippedKinds).not.toContain("image");
    expect(after?.skippedKinds).toContain("video");
    expect(after?.settings).toEqual(before?.settings);
    // Again changes nothing.
    expect(await world.me.mutation(api.syncSettings.bringKindsIn, { nodeId: world.rootOrgNodeId, kinds: ["pdf"], idempotencyKey: "media-2" })).toEqual({ changed: false });
    const other = await seed(t);
    await expect(other.me.mutation(api.syncSettings.bringKindsIn, { nodeId: world.rootOrgNodeId, kinds: ["video"], idempotencyKey: "x" })).rejects.toThrow(/SYNCED_FOLDER_NOT_FOUND/);
  });

  it("is nobody else's to read or change", async () => {
    const t = setupTest();
    const world = await seed(t);
    const other = await seed(t);
    expect(await other.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId })).toBeNull();
    await expect(other.me.mutation(api.syncSettings.change, { nodeId: world.rootOrgNodeId, setting: { key: "when", value: "only-sync-now" }, idempotencyKey: "x" })).rejects.toThrow(/NODE_NOT_FOUND/);
  });
});

describe("a Notion synced folder", () => {
  it("shows the same questions, the ones Notion decides fixed with why, and New pages changeable", async () => {
    const t = setupTest();
    const world = await seed(t);
    const begun = (await world.me.mutation(api.sourceMounts.begin, {
      connectionId: world.connectionId, provider: "notion", rootExternalId: "a".repeat(32), title: "Biology", followsNew: true,
    }))!;
    const settings = await world.me.query(api.syncSettings.forNode, { nodeId: begun.rootNodeId });
    expect(settings).toMatchObject({ kind: "notion", where: "Ana's Notion", connectionId: String(world.connectionId), rootExternalId: "a".repeat(32) });
    expect(settings?.settings.newFiles).toBe("add");
    expect(Object.keys(settings!.fixed).sort()).toEqual(["moves", "onDelete", "when"]);

    await world.me.mutation(api.syncSettings.change, { nodeId: begun.rootNodeId, setting: { key: "newFiles", value: "show-under-new" }, idempotencyKey: "n1" });
    expect((await world.me.query(api.syncSettings.forNode, { nodeId: begun.rootNodeId }))?.settings.newFiles).toBe("show-under-new");
    await expect(world.me.mutation(api.syncSettings.change, { nodeId: begun.rootNodeId, setting: { key: "when", value: "only-sync-now" }, idempotencyKey: "n2" }))
      .rejects.toThrow(/SYNC_SETTING_FIXED/);
  });
});

describe("first-time questions", () => {
  it("asks once per folder and kind, and the answer settles everything waiting and is remembered", async () => {
    const t = setupTest();
    const world = await seed(t);
    await world.waitFor(1, "delete");
    await world.waitFor(2, "delete");
    await world.waitFor(3, "move");
    // A day old: that one lives on the Devices page now.
    await world.waitFor(3, "delete", Date.now() - 25 * 60 * 60_000);

    const questions = await world.me.query(api.syncSettings.questions, {});
    expect(questions).toHaveLength(2);
    expect(questions.find((question) => question.operation === "delete")).toMatchObject({
      mountId: String(world.mountId), nodeId: String(world.rootOrgNodeId), folder: "School", where: "Ana's laptop", count: 2, first: "Essay 1.docx",
    });
    expect(questions.find((question) => question.operation === "move")).toMatchObject({ count: 1, first: "Essay 3.docx" });

    const { settled } = await world.me.mutation(api.syncSettings.answerQuestion, {
      mountId: world.mountId, question: { operation: "delete", answer: "spectra-only" }, idempotencyKey: "q1",
    });
    expect(settled).toBe(3);
    const after = await world.requests();
    expect(after.filter((row) => row.kind === "delete").every((row) => row.state === "ignored")).toBe(true);
    expect(after.find((row) => row.kind === "move")?.state).toBe("approval-required");
    expect((await world.me.query(api.syncSettings.questions, {})).map((question) => question.operation)).toEqual(["move"]);
    expect((await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId }))?.settings.onDelete).toBe("spectra-only");

    await world.me.mutation(api.syncSettings.answerQuestion, {
      mountId: world.mountId, question: { operation: "move", answer: "at-source-too" }, idempotencyKey: "q2",
    });
    expect((await world.requests()).find((row) => row.kind === "move")?.state).toBe("pending");
    expect((await world.me.query(api.syncSettings.forNode, { nodeId: world.rootOrgNodeId }))?.settings.moves).toBe("at-source-too");
    expect(await world.me.query(api.syncSettings.questions, {})).toEqual([]);
  });
});

describe("read budgets", () => {
  it("the questions read only waiting rows, each folder and computer once", async () => {
    const t = setupTest();
    const world = await seed(t);
    for (const n of [1, 2, 3]) await world.waitFor(n, "delete");
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const waiting = await observer.db.query("bridgeFsRequests")
        .withIndex("by_account_state", (q) => q.eq("accountId", world.accountId).eq("state", "approval-required")).take(200);
      await observer.db.get(world.mountId);
      await observer.db.get(world.deviceId);
      return { waiting: waiting.length, snapshot: observer.snapshot() };
    });
    expect(measured.waiting).toBe(3);
    expect(measured.snapshot.reads.every((row) => !row.postIndexFilter)).toBe(true);
    const rows = measured.snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0);
    expect(rows).toBeLessThanOrEqual(5);
  });
});
