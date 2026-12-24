/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { loadSourceDeleteNotices, SOURCE_DELETE_NOTICES } from "./sourceDeletes";
import { observeDatabase } from "../scripts/perf-read-ledger";
import { MASS_HOLD_OVER } from "../shared/sync-protocol";
import { pumpTimers } from "../src/test/convex-timers";

/*
 * A delete at the source never takes the content (02-sync.md): what a
 * computer, Drive or Notion deletes goes to Spectra's Trash with a notice,
 * and a batch that looks like an accident waits for the person.
 */

const modules = import.meta.glob("./**/*.ts");
const credential = "source-deletes-test-credential-0001";

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

const key = (n: number) => `lr_${n.toString(16).padStart(16, "0")}`;
const hash = (n: number) => n.toString(16).padStart(64, "0");

async function seed(t: ReturnType<typeof setupTest>, files: number, syncDeletes = true) {
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Deletes School", slug: `deletes-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const clerkId = `clerk_deletes_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "deletes@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const credentialHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential))), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const deviceId = await ctx.db.insert("bridgeDevices", {
      accountId, name: "Ana's laptop", platform: "windows", credentialHash, protocolVersion: "1", appVersion: "1", pairedAt: now, lastSeenAt: now, state: "active",
    });
    const rootOrgNodeId = await ctx.db.insert("orgNodes", { accountId, schoolId, parentId: null, kind: "folder", name: "School", orderKey: "a", createdAt: now, updatedAt: now });
    const mountId = await ctx.db.insert("bridgeMounts", {
      accountId, deviceId, rootLabel: "School", grantId: "grant_deletes", rootKey: "d".repeat(64), rootOrgNodeId, state: "active", fileCount: files,
      doubleSyncRisk: false, lastScanId: crypto.randomUUID(), lastScanAt: now, createdAt: now, updatedAt: now, syncDeletes: syncDeletes || undefined,
    });
    return { accountId, clerkId, mountId };
  });
  const resources = Array.from({ length: files }, (_, n) => ({ localResourceId: key(n + 1), relativePath: `File ${n + 1}.docx`, size: 10, contentHash: hash(n + 1), nativeFormat: "docx" }));
  const works: Id<"spectraArtifacts">[] = [];
  for (let start = 0; start < resources.length; start += 50) {
    const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: ids.mountId, resources: resources.slice(start, start + 50) });
    for (const registration of registrations) works.push(registration.workId as Id<"spectraArtifacts">);
  }
  const me = t.withIdentity({ subject: ids.clerkId, email: "deletes@example.test", emailVerified: true });
  const deleteOnLaptop = (from: number, count: number) =>
    t.mutation(api.bridgeSync.reportMissingResources, { credential, mountId: ids.mountId, localResourceIds: Array.from({ length: count }, (_, n) => key(from + n)) });
  const live = (workId: Id<"spectraArtifacts">) =>
    t.run(async (ctx) => {
      const nodes = await ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", String(workId))).collect();
      return nodes.some((node) => node.deletedAt === undefined);
    });
  const rows = () => t.run((ctx) => ctx.db.query("sourceDeletes").collect());
  const needsYou = () => t.run((ctx) => ctx.db.query("needsYou").collect());
  const settle = () => t.mutation(internal.sourceDeletes.settleBatch, { sourceKey: `mount:${ids.mountId}` });
  return { ...ids, works, me, deleteOnLaptop, live, rows, needsYou, settle };
}

afterEach(() => vi.useRealTimers());

describe("a delete on the computer", () => {
  it("counts the moment it happens too, not only in the next full look at the folder", async () => {
    const t = setupTest();
    const world = await seed(t, 30);
    const seen = (n: number) => t.mutation(api.bridgeSync.reportChanges, {
      credential, mountId: world.mountId,
      changes: [{ journalId: `op_${n.toString(16).padStart(32, "0")}`, resourceId: key(n), op: "unavailable", relativePath: `File ${n}.docx` }],
    });
    await seen(1);
    await seen(1);
    expect((await world.rows()).map((row) => [row.workId, row.state])).toEqual([[world.works[0], "pending"]]);
    await world.settle();
    expect(await world.live(world.works[0]!)).toBe(false);
    expect(await world.live(world.works[1]!)).toBe(true);
  });

  it("goes to Spectra's Trash with a notice, and Restore brings it back on both sides", async () => {
    const t = setupTest();
    const world = await seed(t, 30);
    await world.deleteOnLaptop(1, 1);
    // Gathered first: nothing moves inside the guard's window.
    expect(await world.live(world.works[0]!)).toBe(true);
    expect((await world.rows()).map((row) => row.state)).toEqual(["pending"]);

    await world.settle();
    expect(await world.live(world.works[0]!)).toBe(false);
    const notices = await t.run((ctx) => loadSourceDeleteNotices(ctx, world.accountId, {}));
    expect(notices).toEqual([expect.objectContaining({ title: "File 1.docx", place: "on Ana's laptop" })]);
    const replica = await t.run(async (ctx) => (await ctx.db.query("workReplicas").collect()).find((row) => row.workId === world.works[0] && row.kind === "local"));
    expect(replica).toMatchObject({ state: "unavailable", unavailableReason: "deleted-at-source" });

    await world.me.mutation(api.sourceDeletes.restore, { id: notices[0]!._id });
    expect(await world.live(world.works[0]!)).toBe(true);
    expect((await world.rows())[0]?.state).toBe("restored");
    expect(await t.run((ctx) => loadSourceDeleteNotices(ctx, world.accountId, {}))).toEqual([]);
  });

  it("leaves a folder that never turned it on exactly as before", async () => {
    const t = setupTest();
    const world = await seed(t, 3, false);
    await world.deleteOnLaptop(1, 1);
    expect(await world.rows()).toEqual([]);
    expect(await world.live(world.works[0]!)).toBe(true);
  });

  it("holds a batch that looks like an accident until the person decides", async () => {
    const t = setupTest();
    const world = await seed(t, MASS_HOLD_OVER + 10);
    await world.deleteOnLaptop(1, MASS_HOLD_OVER + 1);
    await world.settle();
    expect((await world.rows()).every((row) => row.state === "held")).toBe(true);
    expect(await world.live(world.works[0]!)).toBe(true);
    const [entry] = await world.needsYou();
    expect(entry).toMatchObject({
      kind: "held_batch",
      title: `Ana's laptop removed ${MASS_HOLD_OVER + 1} files from School`,
      actions: [
        { label: "Delete them in Spectra too", to: "settle", settle: "trash-held" },
        { label: "Keep them", to: "settle", settle: "keep-held" },
        { label: "Show me", to: "show" },
      ],
    });
    const shown = await world.me.query(api.sourceDeletes.held, { needsYouId: entry!._id });
    expect(shown).toHaveLength(MASS_HOLD_OVER + 1);
    expect(shown[0]).toMatchObject({ canPutBack: true });

    // A delete after the hold joins it rather than slipping past.
    await world.deleteOnLaptop(MASS_HOLD_OVER + 2, 1);
    await world.settle();
    expect((await world.rows()).filter((row) => row.state === "held")).toHaveLength(MASS_HOLD_OVER + 2);

    vi.useFakeTimers();
    await world.me.mutation(api.sourceDeletes.settleHeld, { needsYouId: entry!._id, choice: "keep-held" });
    await t.finishAllScheduledFunctions(pumpTimers());
    expect(await world.needsYou()).toEqual([]);
    expect((await world.rows()).every((row) => row.state === "kept")).toBe(true);
    expect(await world.live(world.works[0]!)).toBe(true);
  });

  it("trashes a held batch when the person says so", async () => {
    const t = setupTest();
    const world = await seed(t, MASS_HOLD_OVER + 5);
    await world.deleteOnLaptop(1, MASS_HOLD_OVER + 1);
    await world.settle();
    const [entry] = await world.needsYou();
    vi.useFakeTimers();
    await world.me.mutation(api.sourceDeletes.settleHeld, { needsYouId: entry!._id, choice: "trash-held" });
    await t.finishAllScheduledFunctions(pumpTimers());
    expect(await world.live(world.works[0]!)).toBe(false);
    expect((await world.rows()).every((row) => row.state === "trashed")).toBe(true);
  });

  it("comes back as the same artifact when the file is restored on the computer", async () => {
    const t = setupTest();
    const world = await seed(t, 30);
    await world.deleteOnLaptop(1, 1);
    await world.settle();
    expect(await world.live(world.works[0]!)).toBe(false);
    const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential, mountId: world.mountId, resources: [{ localResourceId: key(1), relativePath: "File 1.docx", size: 10, contentHash: hash(1), nativeFormat: "docx" }],
    });
    expect(registrations[0]?.workId).toBe(world.works[0]);
    expect(await world.live(world.works[0]!)).toBe(true);
    expect((await world.rows())[0]?.state).toBe("restored");
  });

  it("settles its notice when the work is restored from the Trash some other way", async () => {
    const t = setupTest();
    const world = await seed(t, 30);
    await world.deleteOnLaptop(1, 1);
    await world.settle();
    const node = await t.run(async (ctx) => (await ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", String(world.works[0]))).collect())[0]!);
    await world.me.mutation(api.orgTree.restore, { nodeIds: [node._id] });
    expect((await world.rows())[0]?.state).toBe("restored");
  });

  it("reads within its budget however many notices there are", async () => {
    const t = setupTest();
    const world = await seed(t, 1);
    await t.run(async (ctx) => {
      const now = Date.now();
      for (let n = 0; n < SOURCE_DELETE_NOTICES + 20; n += 1)
        await ctx.db.insert("sourceDeletes", {
          accountId: world.accountId, sourceKey: `mount:${world.mountId}`, workId: world.works[0]!, where: "Ana's laptop", title: `File ${n}`, state: "trashed", createdAt: now, updatedAt: now + n,
        });
    });
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const notices = await loadSourceDeleteNotices({ ...ctx, db: observer.db }, world.accountId, {});
      return { notices, snapshot: observer.snapshot() };
    });
    expect(measured.notices).toHaveLength(SOURCE_DELETE_NOTICES);
    expect(measured.notices[0]?.title).toBe(`File ${SOURCE_DELETE_NOTICES + 19}`);
    const rows = measured.snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0);
    expect(rows).toBeLessThanOrEqual(SOURCE_DELETE_NOTICES);
    expect(measured.snapshot.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });
});

describe("a delete in Drive or Notion", () => {
  async function seedCloud(t: ReturnType<typeof setupTest>) {
    return t.run(async (ctx) => {
      const now = Date.now();
      const accountId = await ctx.db.insert("accounts", { clerkId: `clerk_cloud_${crypto.randomUUID()}`, email: "cloud@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
      const connectionId = await ctx.db.insert("cloudConnections", {
        accountId, provider: "google", externalId: "drive-account", label: "School Drive", token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 },
        state: "active", lastUsedAt: now, createdAt: now, updatedAt: now,
      });
      const workId = await ctx.db.insert("spectraArtifacts", {
        ownerAccountId: accountId, blueprintKey: "document", title: "Essay", content: {}, textIndex: "", tags: [], status: "active", createdAt: now, updatedAt: now,
      } as never);
      await ctx.db.insert("orgNodes", { accountId, parentId: null, kind: "work", sourceId: String(workId), name: "Essay", orderKey: "a", createdAt: now, updatedAt: now });
      const bindingId = await ctx.db.insert("cloudBindings", {
        workId, accountId, connectionId, provider: "google", kind: "google_doc", externalId: "file-1",
        pull: false, push: false, state: "settled", generation: 1, changedAt: now, dueAt: now, attempts: 0, createdAt: now, updatedAt: now,
      });
      return { accountId, connectionId, workId, bindingId };
    });
  }

  it("rests the link, sends the artifact to the Trash, and brings it back when Drive restores it", async () => {
    const t = setupTest();
    const cloud = await seedCloud(t);
    await t.mutation(internal.cloudSync.flagChanges, { connectionId: cloud.connectionId, pageToken: "p2", changes: [{ fileId: "file-1", trashed: true }] });
    const binding = await t.run((ctx) => ctx.db.get(cloud.bindingId));
    expect(binding).toMatchObject({ state: "parked", lastError: "REMOTE_TRASHED" });
    // Deleted at the source is not "can't reach it": no reconnect question.
    expect(await t.run((ctx) => ctx.db.query("needsYou").collect())).toEqual([]);

    await t.mutation(internal.sourceDeletes.settleBatch, { sourceKey: `connection:${cloud.connectionId}` });
    const notices = await t.run((ctx) => loadSourceDeleteNotices(ctx, cloud.accountId, {}));
    expect(notices).toEqual([expect.objectContaining({ title: "Essay", place: "in Drive" })]);
    const trashed = await t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).find((node) => node.sourceId === String(cloud.workId)));
    expect(trashed?.deletedAt).toBeDefined();

    await t.mutation(internal.cloudSync.flagChanges, { connectionId: cloud.connectionId, pageToken: "p3", changes: [{ fileId: "file-1", version: "9" }] });
    const back = await t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).find((node) => node.sourceId === String(cloud.workId)));
    expect(back?.deletedAt).toBeUndefined();
    const woken = await t.run((ctx) => ctx.db.get(cloud.bindingId));
    expect(woken?.lastError).toBeUndefined();
    expect(woken).toMatchObject({ state: "waiting", pull: true });
  });

  it("keeps a removed file (gone for good, or no longer shared) apart from a trashed one", async () => {
    const t = setupTest();
    const cloud = await seedCloud(t);
    await t.mutation(internal.cloudSync.flagChanges, { connectionId: cloud.connectionId, pageToken: "p2", changes: [{ fileId: "file-1", removed: true }] });
    expect(await t.run((ctx) => ctx.db.get(cloud.bindingId))).toMatchObject({ state: "parked", lastError: "REMOTE_GONE" });
    expect(await t.run((ctx) => ctx.db.query("sourceDeletes").collect())).toEqual([]);
  });
});

describe("files that can't be opened any more, and deletes from a while ago", () => {
  it("keeps Spectra's version of a broken file, and holds many at once with a plain warning", async () => {
    const t = setupTest();
    const world = await seed(t, 40);
    const replicas = await t.run(async (ctx) => {
      const rows = await ctx.db.query("workReplicas").collect();
      const local = rows.filter((row) => row.kind === "local");
      for (const row of local) await ctx.db.patch(row._id, { payloadRef: "kept-copy" });
      return local;
    });
    const broken = (count: number) => Promise.all(replicas.slice(0, count).map((replica) =>
      t.mutation(api.bridgeSync.noteUnreadable, { credential, replicaId: replica._id, hash: hash(999) })));

    await broken(1);
    await world.settle();
    // One broken file: nothing goes to the Trash, nothing to answer.
    expect(await world.live(replicas[0]!.workId)).toBe(true);
    expect((await world.rows())[0]).toMatchObject({ state: "kept", reason: "unreadable" });
    expect(await world.needsYou()).toEqual([]);
    // Seen again: already counted.
    await broken(1);
    expect((await world.rows()).length).toBe(1);

    await broken(MASS_HOLD_OVER + 5);
    await world.settle();
    const [entry] = await world.needsYou();
    expect(entry?.title).toBe(`Ana's laptop changed ${MASS_HOLD_OVER + 4} files in School so they can't be opened`);
    expect(entry?.actions.map((action) => action.label)).toEqual(["Keep Spectra's versions", "Show me"]);
    const items = await world.me.query(api.sourceDeletes.held, { needsYouId: entry!._id });
    expect(items.every((item) => !item.canPutBack)).toBe(true);
    for (const replica of replicas.slice(0, MASS_HOLD_OVER + 5)) expect(await world.live(replica.workId)).toBe(true);
  });

  it("holds many deletes from Spectra that waited for a computer that was off, until the person answers", async () => {
    vi.useFakeTimers();
    const t = setupTest();
    const world = await seed(t, 40);
    const { deviceId } = await t.run(async (ctx) => ctx.db.get(world.mountId).then((mount) => ({ deviceId: mount!.deviceId })));
    await t.run(async (ctx) => {
      const local = (await ctx.db.query("workReplicas").collect()).filter((row) => row.kind === "local");
      for (const replica of local.slice(0, MASS_HOLD_OVER + 3)) {
        await ctx.db.insert("bridgeFsRequests", {
          accountId: world.accountId, workId: replica.workId, replicaId: replica._id, deviceId, mountId: world.mountId,
          localResourceId: replica.localResourceId!, direction: "spectra-to-disk", kind: "delete", sourceRelativePath: replica.relativePath!,
          idempotencyKey: `delete:${replica._id}`, baseRevision: replica.revision, state: "pending", explanation: "Going to the Recycle Bin.",
          createdAt: Date.now(), updatedAt: Date.now(),
        });
      }
    });
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    expect(await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true })).toEqual({ request: null });
    const states = async () => (await t.run((ctx) => ctx.db.query("bridgeFsRequests").collect())).map((row) => row.state);
    expect(new Set(await states())).toEqual(new Set(["held"]));
    const [entry] = await world.needsYou();
    expect(entry?.title).toBe(`${MASS_HOLD_OVER + 3} files deleted in Spectra a while ago are waiting to leave Ana's laptop`);

    await world.me.mutation(api.sourceDeletes.settleHeld, { needsYouId: entry!._id, choice: "trash-held" });
    expect(new Set(await states())).toEqual(new Set(["pending"]));
    expect(await world.needsYou()).toEqual([]);
    // Released now: the next claim sends them on.
    const next = await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true });
    expect(next.request).toBeTruthy();
  });
});
