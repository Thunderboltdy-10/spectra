/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { BRIDGE_CLAIM_REDRIVE_MS, deriveSyncIdempotencyKey } from "../shared/replica-truth";
import { syncRetryAt } from "../shared/sync-retry-policy";
import { LOCKED_REST_MS, LOCKED_RETRY_MS, LOCKED_TRIES_PER_FILE, UNLOCKED_WRITE_WITHIN_MS } from "../shared/sync-protocol";
import { nativeOperationId, type NativeSaveReceipt } from "../shared/native-office-contract";
import { observeDatabase } from "../scripts/perf-read-ledger";
import { enqueueStructureRequest, UNANSWERED_CLAIMS_LIMIT } from "./bridgeStructure";
import { detachGrant } from "./bridgeSync";
import { createFolderNode, findPrimaryNode } from "./orgTreeShared";
import { readProjectionBase } from "./replicaProjectionBase";
import { recordAnswer } from "./syncDecisions";
import { policyForChoice } from "../shared/sync-protocol";
import { pumpTimers } from "../src/test/convex-timers";

/** A physical artifact delete as production makes it: the trigger drops the authority row too. */
async function deleteArtifactRow(ctx: MutationCtx, artifactId: Id<"spectraArtifacts">) {
  const summary = await ctx.db.query("spectraArtifactSummaries").withIndex("by_artifact", (q) => q.eq("artifactId", artifactId)).unique();
  if (summary) await ctx.db.delete(summary._id);
  await ctx.db.delete(artifactId);
}

/** A replica as stored, with its projection base from the sidecar. */
async function replicaWithBase(ctx: { db: import("./_generated/server").DatabaseReader }, id: import("./_generated/dataModel").Id<"workReplicas">) {
  const replica = await ctx.db.get(id);
  return replica ? { ...replica, ...(await readProjectionBase(ctx.db, replica)) } : null;
}

const modules = import.meta.glob("./**/*.ts");
const credential = "bridge-batch-test-credential-00000001";

describe("a folder that goes away and comes back", () => {
  it("has each file stand where it stood, and says truly what still has to move", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Unit 1", grantId: "grant_c1", rootKey: "2".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 2, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const file = (name: string, key: string) => ({ localResourceId: "lr_" + key.repeat(16), relativePath: name, size: 12, contentHash: key.repeat(64), nativeFormat: "docx" });
    const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file("A.docx", "a"), file("B.docx", "b")] });
    const [a, b] = registrations.map((registration) => ("replicaId" in registration ? registration.replicaId! : undefined)!);
    await t.run(async (ctx) => {
      await ctx.db.patch(a, { state: "current" });
      await ctx.db.patch(b, { state: "ahead" });
    });
    const states = () => t.run(async (ctx) => [(await ctx.db.get(a))!, (await ctx.db.get(b))!].map((replica) => replica.state));
    await t.mutation(api.bridgeSync.setMountAvailability, { credential, grantId: "grant_c1", available: false });
    expect(await states()).toEqual(["unavailable", "unavailable"]);
    await t.mutation(api.bridgeSync.setMountAvailability, { credential, grantId: "grant_c1", available: true });
    expect(await states()).toEqual(["current", "ahead"]);

    const account = await t.run((ctx) => ctx.db.get(fixture.accountId));
    const asUser = t.withIdentity({ subject: account!.clerkId, email: account!.email, emailVerified: true });
    // Its bytes never arrived: it is on its way up, and nothing is said of the other.
    const backlog = await asUser.query(api.bridge.syncBacklog, {});
    expect(backlog?.files).toMatchObject([{ grantId: "grant_c1", path: "B.docx", direction: "toSpectra", stage: "moving", why: "upload" }]);
  });

  it("keeps each file its own when the disk gave one's old id to another", async () => {
    const t = setupTest();
    await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Biology", grantId: "grant_c2", rootKey: "3".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 2, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const file = (name: string, id: string, bytes: string) => ({ localResourceId: "lr_" + id.repeat(16), relativePath: name, size: 12, contentHash: bytes.repeat(64), nativeFormat: "docx" });
    const page = async (...resources: ReturnType<typeof file>[]) => {
      const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources });
      return registrations.map((registration) => ("workId" in registration ? registration.workId : undefined));
    };
    const [spacing] = await page(file("IA spacing.docx", "a", "1"));
    const [graphs] = await page(file("IA graphs.docx", "b", "2"));
    // Both were saved anew since. The folder comes back, and "a" is now the graphs' id.
    expect(await page(file("IA graphs.docx", "a", "2"), file("IA spacing.docx", "c", "1"))).toEqual([graphs, spacing]);
    const names = await t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).filter((node) => node.kind === "work").map((node) => node.name).sort());
    expect(names).toEqual(["IA graphs.docx", "IA spacing.docx"]);
  });

  it("survives two folders of one name where it files things", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Unit 2", grantId: "grant_c2", rootKey: "3".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const resource = (name: string, key: string) => ({ localResourceId: "lr_" + key.repeat(16), relativePath: name, size: 12, contentHash: key.repeat(64), nativeFormat: "docx" });
    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [resource("labs/A.docx", "a")] });
    await t.run(async (ctx) => {
      const mount = await ctx.db.get(mountId);
      const labs = (await ctx.db.query("orgNodes").withIndex("by_account_parent_live_name", (q) => q.eq("accountId", fixture.accountId).eq("parentId", mount!.rootOrgNodeId!)).collect()).find((node) => node.name === "labs")!;
      const { _id, _creationTime, ...twin } = labs;
      await ctx.db.insert("orgNodes", twin);
    });
    const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [resource("labs/B.docx", "b")] });
    expect(registrations[0]).toHaveProperty("replicaId");
  });
});

describe("a drive that comes and goes", () => {
  async function driveOf(files: number) {
    const t = setupTest();
    await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "USB", grantId: "grant_c9", rootKey: "9".repeat(64),
      scanId: crypto.randomUUID(), fileCount: files, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const name = (index: number) => index.toString(16).padStart(4, "0");
    for (let start = 0; start < files; start += 40)
      await t.mutation(api.bridgeSync.discoverResourcesPage, {
        credential, mountId,
        resources: Array.from({ length: Math.min(40, files - start) }, (_, offset) => start + offset).map((index) => ({
          localResourceId: "lr_" + name(index).repeat(4), relativePath: `File ${index}.docx`, size: 12, contentHash: name(index).repeat(16), nativeFormat: "docx",
        })),
      });
    const say = (available: boolean) => t.mutation(api.bridgeSync.setMountAvailability, { credential, grantId: "grant_c9", available });
    const away = () => t.run(async (ctx) => (await ctx.db.query("workReplicas").withIndex("by_mount_state", (q) => q.eq("mountId", mountId).eq("state", "unavailable")).collect()).length);
    return { t, mountId, say, away };
  }

  it("told the same again, writes nothing and starts nothing", async () => {
    const { t, mountId, say, away } = await driveOf(3);
    await say(false);
    expect(await away()).toBe(3);
    const first = await t.run((ctx) => ctx.db.get(mountId));
    await say(false);
    expect(await t.run((ctx) => ctx.db.get(mountId))).toEqual(first);
    await say(true);
    expect(await away()).toBe(0);
    const back = await t.run((ctx) => ctx.db.get(mountId));
    await say(true);
    expect(await t.run((ctx) => ctx.db.get(mountId))).toEqual(back);
  });

  it("brings its files back after a rescan brought the folder back first", async () => {
    const { t, say, away } = await driveOf(2);
    await say(false);
    await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "USB", grantId: "grant_c9", rootKey: "9".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 2, doubleSyncRisk: false, ownerLockPaths: [],
    });
    expect(await away()).toBe(2);
    await say(true);
    expect(await away()).toBe(0);
  });

  it("flapping, leaves one pass over the files going, and the last word wins", async () => {
    vi.useFakeTimers();
    try {
      const { t, say, away } = await driveOf(90);
      for (let flap = 0; flap < 5; flap++) {
        await say(false);
        await say(true);
      }
      await say(false);
      await t.finishAllScheduledFunctions(pumpTimers());
      expect(await away()).toBe(90);
      const pages = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
      // Every flap's own chain ends at its next page: 11 flaps, plus the last pass's two more pages.
      expect(pages.filter((page) => page.name.includes("markMountFilesPage")).length).toBeLessThanOrEqual(13);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("PDFs and pictures in a computer's folder", () => {
  it("come in as they are, beside the Office files, and other kinds stay out", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Biology", grantId: "grant_d1", rootKey: "3".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 4, doubleSyncRisk: false, ownerLockPaths: [],
    });
    // A folder added now takes PDFs and pictures; one from before keeps them out until its settings say so.
    await t.run((ctx) => ctx.db.insert("syncPolicies", {
      accountId: fixture.accountId, scopeKind: "mount", scopeId: String(mountId), ...policyForChoice("sync-folder"), hasNewExclusionDefaults: true,
      createdAt: Date.now(), updatedAt: Date.now(),
    }));
    const file = (name: string, key: string, nativeFormat: string) =>
      ({ localResourceId: "lr_" + key.repeat(16), relativePath: name, size: 12, contentHash: key.repeat(64), nativeFormat });
    const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential, mountId,
      resources: [file("Essay.docx", "a", "docx"), file("Cells.pdf", "b", "pdf"), file("graph.PNG", "c", "png"), file("old.zip", "d", "zip")],
    });
    const [essay, cells, graph, zip] = registrations;
    expect(cells).toMatchObject({ workId: expect.anything(), needsPayload: essay!.needsPayload });
    expect(graph).toMatchObject({ workId: expect.anything(), needsPayload: essay!.needsPayload });
    expect(zip).toEqual({ skipped: true, reason: "filtered" });
    const work = await t.run((ctx) => ctx.db.get(cells!.workId!));
    expect(work).toMatchObject({ blueprintKey: "resource", resourceClass: "resource", nativeFormat: "pdf" });
  });
});

describe("part of a OneNote notebook", () => {
  it("lets go of pages no longer chosen, and takes them back where they were", async () => {
    const t = setupTest();
    await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Notes", grantId: "grant_d1", rootKey: "4".repeat(64), provider: "onenote",
      scanId: crypto.randomUUID(), fileCount: 2, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const page = (name: string, key: string) => ({ localResourceId: "lr_" + key.repeat(16), relativePath: `Unit 1/${name}.onepage`, size: 0, nativeFormat: "onepage" });
    const both = [page("Cells", "a"), page("Enzymes", "b")];
    const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: both });
    const works = registrations.map((registration) => String(registration.workId));
    const tree = () => t.run(async (ctx) => {
      const rows = await ctx.db.query("orgNodes").collect();
      const unit = rows.find((node) => node.kind === "folder" && node.name === "Unit 1")!;
      const nodes = works.map((id) => rows.find((node) => node.sourceId === id)!);
      return { unit, pages: nodes.map((node) => ({ live: node.deletedAt === undefined, inUnit: node.parentId === unit._id })) };
    });
    const leave = (ids: string[]) => t.mutation(api.bridgeSync.reportMissingResources, { credential, mountId, localResourceIds: ids, leftOut: true });

    await leave([both[0].localResourceId]);
    expect((await tree()).pages.map((node) => node.live)).toEqual([false, true]);
    expect((await tree()).unit.deletedAt).toBeUndefined();
    // Nobody is asked what to do with a page they chose to leave out.
    const left = await t.run(async (ctx) => (await ctx.db.query("workReplicas").collect()).find((replica) => String(replica.workId) === works[0]));
    expect(left).toMatchObject({ state: "unavailable", unavailableReason: "left-out" });

    await leave([both[1].localResourceId]);
    expect((await tree()).unit.deletedAt).toBeDefined();

    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: both });
    const back = await tree();
    expect(back.unit.deletedAt).toBeUndefined();
    expect(back.pages).toEqual([{ live: true, inUnit: true }, { live: true, inUnit: true }]);
  });
});

describe("individual file mounts", () => {
  const selection = (overrides = {}) => ({
    credential, rootLabel: "Chosen.docx", selectedFile: "Chosen.docx", grantId: "grant_f1", rootKey: "f".repeat(64),
    scanId: crypto.randomUUID(), fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [], ...overrides,
  });
  it("puts each file in General and removing one preserves General and other mounts", async () => {
    const t = setupTest();
    await seedBridge(t);
    const args = selection();
    const a = await t.mutation(api.bridgeSync.registerMount, args);
    const b = await t.mutation(api.bridgeSync.registerMount, selection({ rootLabel: "Other.docx", selectedFile: "Other.docx", grantId: "grant_f2", rootKey: "e".repeat(64) }));
    expect(await t.mutation(api.bridgeSync.registerMount, { ...args, scanId: crypto.randomUUID() })).toBe(a);
    const first = await t.run(ctx => ctx.db.get(a));
    const second = await t.run(ctx => ctx.db.get(b));
    expect(first?.selectedFile).toBe("Chosen.docx");
    expect(first?.rootOrgNodeId).toBe(second?.rootOrgNodeId);
    const general = await t.run(ctx => ctx.db.get(first!.rootOrgNodeId!));
    expect(general?.name).toBe("General");
    const reads = await t.run(async ctx => {
      const observed = observeDatabase(ctx.db);
      const detach = Reflect.get(detachGrant, "_handler") as (ctx: MutationCtx, args: { credential: string; grantId: string }) => Promise<boolean>;
      await detach({ ...ctx, db: observed.db }, { credential, grantId: "grant_f1" });
      return observed.snapshot().reads;
    });
    expect(reads.filter(read => read.table === "workReplicas").map(read => read.index)).toEqual(["by_mount"]);
    expect((await t.run(ctx => ctx.db.get(general!._id)))?.deletedAt).toBeUndefined();
    expect((await t.run(ctx => ctx.db.get(b)))?.state).toBe("active");
    expect((await t.run(ctx => ctx.db.get(a)))?.state).toBe("detached");
  });
  it("sends what could not be saved as soon as a folder is shared again, not on every look at it", async () => {
    const t = setupTest();
    await seedBridge(t);
    const folder = { credential, rootLabel: "Biology", grantId: "grant_c1", rootKey: "c".repeat(64), fileCount: 0, doubleSyncRisk: false, ownerLockPaths: [] };
    const catchUps = () => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.name.startsWith("fileCatchUp")).length);
    const mountId = await t.mutation(api.bridgeSync.registerMount, { ...folder, scanId: crypto.randomUUID() });
    await t.mutation(api.bridgeSync.registerMount, { ...folder, scanId: crypto.randomUUID(), fileCount: 3 });
    expect(await catchUps()).toBe(0);
    expect(await t.mutation(api.bridgeSync.registerMount, { ...folder, scanId: crypto.randomUUID(), grantId: "grant_c2" })).toBe(mountId);
    expect(await catchUps()).toBe(1);
    await t.mutation(api.bridgeSync.detachGrant, { credential, grantId: "grant_c2" });
    await t.mutation(api.bridgeSync.registerMount, { ...folder, scanId: crypto.randomUUID(), grantId: "grant_c2" });
    expect(await catchUps()).toBe(2);
  });
  it("keeps a folder's Library folder when the computer stops syncing it", async () => {
    const t = setupTest();
    await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Biology", grantId: "grant_c1", rootKey: "c".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 0, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const root = (await t.run((ctx) => ctx.db.get(mountId)))!.rootOrgNodeId!;
    await t.mutation(api.bridgeSync.detachGrant, { credential, grantId: "grant_c1" });
    expect((await t.run((ctx) => ctx.db.get(mountId)))?.state).toBe("detached");
    expect((await t.run((ctx) => ctx.db.get(root)))?.deletedAt).toBeUndefined();
  });
  it("takes up a mount from before root keys by its label, reading only such mounts", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const legacy = await t.run(async (ctx) => {
      const now = Date.now();
      // Another folder with the same label but a root key of its own is no twin.
      await ctx.db.insert("bridgeMounts", {
        accountId: fixture.accountId, deviceId: fixture.deviceId, rootLabel: "Biology", grantId: "grant_other", rootKey: "d".repeat(64),
        state: "active", fileCount: 0, doubleSyncRisk: false, createdAt: now, updatedAt: now,
      });
      await ctx.db.insert("bridgeMounts", {
        accountId: fixture.accountId, deviceId: fixture.deviceId, rootLabel: "Biology", grantId: "grant_revoked",
        state: "revoked", fileCount: 0, doubleSyncRisk: false, createdAt: now, updatedAt: now,
      });
      return ctx.db.insert("bridgeMounts", {
        accountId: fixture.accountId, deviceId: fixture.deviceId, rootLabel: "Biology", grantId: "grant_legacy",
        state: "detached", fileCount: 3, doubleSyncRisk: false, createdAt: now, updatedAt: now,
      });
    });
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Biology", grantId: "grant_c1", rootKey: "c".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 3, doubleSyncRisk: false, ownerLockPaths: [],
    });
    expect(mountId).toBe(legacy);
    expect(await t.run((ctx) => ctx.db.get(legacy))).toMatchObject({ rootKey: "c".repeat(64), grantId: "grant_c1", state: "active" });
  });
  it("rejects sibling discovery, invalid basenames and attempts to widen a persisted grant", async () => {
    const t = setupTest();
    await seedBridge(t);
    const args = selection();
    const mountId = await t.mutation(api.bridgeSync.registerMount, args);
    const resource = { localResourceId: "lr_" + "f".repeat(16), relativePath: "Private.docx", size: 12, contentHash: "a".repeat(64), nativeFormat: "docx" as const };
    await expect(t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [resource] })).rejects.toThrow("BRIDGE_FILE_SELECTION_PATH_NOT_ALLOWED");
    const good = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [{ ...resource, relativePath: "Chosen.docx" }] });
    expect(good.registrations).toHaveLength(1);
    expect(good.registrations[0]).toHaveProperty("replicaId");
    const reported = await t.mutation(api.bridgeSync.reportChanges, { credential, mountId, changes: [{ journalId: "op_" + "c".repeat(32), resourceId: resource.localResourceId, op: "locked", relativePath: "Private.docx" }] });
    expect(reported.results[0]).toMatchObject({ state: "rejected", errorCode: "file-selection-path-not-allowed" });
    await expect(t.mutation(api.bridgeSync.registerMount, { ...args, selectedFile: undefined })).rejects.toThrow("BRIDGE_SELECTION_SCOPE_CHANGED");
    for (const selectedFile of ["../private.docx", "sub/private.docx", "C:\\private.docx", "~$Chosen.docx"]) {
      await expect(t.mutation(api.bridgeSync.registerMount, selection({ selectedFile, rootLabel: selectedFile }))).rejects.toThrow();
    }
    await expect(t.mutation(api.bridgeSync.registerMount, selection({ fileCount: 2 }))).rejects.toThrow("BRIDGE_FILE_SELECTION_INVALID");
  });
  it("carries a file chosen alone into a folder that later covers it, as one artifact", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const fileMount = await t.mutation(api.bridgeSync.registerMount, selection());
    const resource = { localResourceId: "lr_" + "f".repeat(16), relativePath: "Chosen.docx", size: 12, contentHash: "a".repeat(64), nativeFormat: "docx" };
    const original = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: fileMount, resources: [resource] })).registrations[0];
    if (!("workId" in original) || !original.workId) throw new Error("Expected selected file artifact");
    const folderMount = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Unit 1", grantId: "grant_b1", rootKey: "1".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const again = (await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential, mountId: folderMount, resources: [{ ...resource, relativePath: "essays/Chosen.docx" }],
    })).registrations[0];
    expect(again).toHaveProperty("workId", original.workId);

    const state = await t.run(async (ctx) => {
      const replica = await ctx.db.get(original.replicaId!);
      const folder = await ctx.db.get(folderMount);
      const node = await ctx.db.query("orgNodes").withIndex("by_account_parent_live_name", (q) => q.eq("accountId", fixture.accountId).eq("parentId", folder!.rootOrgNodeId!)).collect();
      const account = await ctx.db.get(fixture.accountId);
      return { replica, retired: await ctx.db.get(fileMount), children: node.map((row) => row.name), account };
    });
    expect(state.replica).toMatchObject({ mountId: folderMount, relativePath: "essays/Chosen.docx" });
    expect(state.retired?.state).toBe("revoked");
    expect(state.children).toContain("essays");

    const asUser = t.withIdentity({ subject: state.account!.clerkId, email: state.account!.email, emailVerified: true });
    const [found, missing] = await asUser.query(api.bridge.syncedNodes, {
      items: [
        { grantId: "grant_b1", relativePath: "essays/Chosen.docx" },
        { grantId: "grant_b1", relativePath: "essays/Later.docx" },
      ],
    });
    expect(found).toMatchObject({ name: "Chosen.docx" });
    expect(missing).toBeNull();
    const [root] = await asUser.query(api.bridge.syncedNodes, { items: [{ grantId: "grant_b1", relativePath: "" }] });
    expect(root).toMatchObject({ name: "Unit 1" });

    // Placing it where it already is, or twice, simply holds.
    const parentOfWork = await t.run(async (ctx) => (await ctx.db.get(found!.nodeId as Id<"orgNodes">))!.parentId);
    const same = await asUser.mutation(api.orgTree.createReference, { targetNodeId: found!.nodeId as Id<"orgNodes">, parentId: parentOfWork });
    expect(same.nodeId).toBe(found!.nodeId);
    const first = await asUser.mutation(api.orgTree.createReference, { targetNodeId: found!.nodeId as Id<"orgNodes">, parentId: root!.nodeId });
    const second = await asUser.mutation(api.orgTree.createReference, { targetNodeId: found!.nodeId as Id<"orgNodes">, parentId: root!.nodeId });
    expect(second.nodeId).toBe(first.nodeId);
  });
  it("leaves artifact filed elsewhere where its owner put it when a folder takes it over", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const fileMount = await t.mutation(api.bridgeSync.registerMount, selection());
    const resource = { localResourceId: "lr_" + "e".repeat(16), relativePath: "Chosen.docx", size: 12, contentHash: "b".repeat(64), nativeFormat: "docx" };
    const original = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: fileMount, resources: [resource] })).registrations[0];
    if (!("workId" in original) || !original.workId) throw new Error("Expected selected file artifact");
    // Filed by its owner in a folder of their own (the top of the Library is where it first landed).
    const { filed, place } = await t.run(async (ctx) => {
      const node = await findPrimaryNode(ctx, fixture.accountId, "work", String(original.workId));
      const place = await createFolderNode(ctx, { accountId: fixture.accountId, name: "My essays", parentId: null });
      await ctx.db.patch(node!._id, { parentId: place._id });
      return { filed: node!._id, place: place._id };
    });
    const folderMount = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Unit 2", grantId: "grant_b2", rootKey: "2".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [],
    });
    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: folderMount, resources: [{ ...resource, relativePath: "Chosen.docx" }] });
    expect((await t.run((ctx) => ctx.db.get(filed)))?.parentId).toBe(place);
  });
  it("keeps Library renames independent and preserves the artifact after re-pairing a retired device", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const args = selection();
    const mountId = await t.mutation(api.bridgeSync.registerMount, args);
    const resource = { localResourceId: "lr_" + "f".repeat(16), relativePath: "Chosen.docx", size: 12, contentHash: "a".repeat(64), nativeFormat: "docx" };
    const original = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [resource] })).registrations[0];
    if (!("workId" in original) || !original.workId) throw new Error("Expected selected file artifact");
    const workId = original.workId;
    const requestId = await t.run(ctx => enqueueStructureRequest(ctx, fixture.accountId, workId, "rename", "Chosen.docx", "Renamed.docx"));
    expect(await t.run(ctx => ctx.db.get(requestId!))).toMatchObject({ state: "ignored", explanation: "This file was selected on its own. Its name and location on disk stay the same." });
    const newDeviceId = await t.run(async ctx => {
      const { _id, _creationTime, ...old } = (await ctx.db.get(fixture.deviceId))!;
      await ctx.db.patch(_id, { state: "revoked", credentialHash: "b".repeat(64) });
      return ctx.db.insert("bridgeDevices", { ...old, name: "Re-paired Bridge" });
    });
    const newMountId = await t.mutation(api.bridgeSync.registerMount, { ...args, grantId: "grant_f3", scanId: crypto.randomUUID() });
    const again = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: newMountId, resources: [resource] })).registrations[0];
    expect(again).toHaveProperty("workId", workId);
    expect(await t.run(ctx => ctx.db.get(original.replicaId!))).toMatchObject({ mountId: newMountId, deviceId: newDeviceId });
  });

  it("asks before the first delete reaches the computer, then follows the folder's answer", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "School", grantId: "grant_d1", rootKey: "4".repeat(64),
      scanId: crypto.randomUUID(), fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const resource = { localResourceId: "lr_" + "c".repeat(16), relativePath: "Essay.docx", size: 12, contentHash: "a".repeat(64), nativeFormat: "docx" };
    const found = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [resource] })).registrations[0];
    if (!("workId" in found) || !found.workId) throw new Error("Expected an artifact");
    const workId = found.workId;
    await t.run((ctx) => ctx.db.insert("syncPolicies", {
      accountId: fixture.accountId, scopeKind: "mount", scopeId: String(mountId), ...policyForChoice("sync-folder"), createdAt: Date.now(), updatedAt: Date.now(),
    }));
    const stateFor = async (path: string) => {
      const id = await t.run((ctx) => enqueueStructureRequest(ctx, fixture.accountId, workId, "delete", path));
      return (await t.run((ctx) => ctx.db.get(id!)))?.state;
    };
    expect(await stateFor("Essay.docx")).toBe("approval-required");
    await t.run((ctx) => recordAnswer(ctx, fixture.accountId, { kind: "mount", id: String(mountId) }, "delete", "both"));
    expect(await stateFor("a/Essay.docx")).toBe("pending");
    await t.run((ctx) => recordAnswer(ctx, fixture.accountId, { kind: "mount", id: String(mountId) }, "delete", "spectra-only"));
    expect(await stateFor("b/Essay.docx")).toBe("ignored");
    await t.run((ctx) => recordAnswer(ctx, fixture.accountId, { kind: "mount", id: String(mountId) }, "delete", "ask"));
    expect(await stateFor("c/Essay.docx")).toBe("approval-required");
    const rows = await t.run((ctx) => ctx.db.query("syncStructureDecisions").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ operation: "delete", answer: "ask", ask: true });
  });
});

async function seedUploadCandidates(
  t: ReturnType<typeof convexTest>, fixture: Awaited<ReturnType<typeof seedBridge>>, count: number,
) {
  return t.run(async (ctx) => {
    const workId = await ctx.db.insert("spectraArtifacts", {
      ownerAccountId: fixture.accountId, schoolId: fixture.schoolId, blueprintKey: "resource", title: "Upload candidate",
      content: {}, tags: [], status: "active", createdAt: Date.now(), updatedAt: Date.now(),
    });
    const replicaIds = [];
    for (let i = 0; i < count; i++) replicaIds.push(await ctx.db.insert("workReplicas", {
      accountId: fixture.accountId, workId, kind: "local", deviceId: fixture.deviceId,
      mountId: fixture.mountId, localResourceId: `lr_${i.toString(16).padStart(16, "0")}`,
      relativePath: `candidate-${i}.docx`, nativeFormat: "docx", revision: "a".repeat(64),
      contentHash: "a".repeat(64), state: "current", updatedAt: Date.now(),
    }));
    return { workId, replicaIds };
  });
}

describe("Bridge pending upload discovery pages", () => {
  it("keeps an idle device unchanged even with a large current replica set", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    await seedUploadCandidates(t, fixture, 75);
    const before = await t.run(ctx => ctx.db.get(fixture.deviceId));
    expect(await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential }))
      .toEqual({ request: null, hasMore: false });
    expect(await t.run(ctx => ctx.db.get(fixture.deviceId))).toEqual(before);
  });

  it("finds a requested source beyond the old first twenty current replicas", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const { workId, replicaIds } = await seedUploadCandidates(t, fixture, 75);
    await t.run(ctx => ctx.db.insert("storageStrategyTransitions", {
      accountId: fixture.accountId, workId, idempotencyKey: "upload-last", fromPreset: "device",
      toPreset: "spectra", state: "pending", before: { localReplicaIds: [replicaIds[74]] },
      createdAt: Date.now(), updatedAt: Date.now(),
    }));
    const result = await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential });
    expect(result.request).toMatchObject({ replicaId: replicaIds[74], relativePath: "candidate-74.docx" });
  });

  it("resumes cursorless clients past more than one page of irrelevant transitions", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const { workId, replicaIds } = await seedUploadCandidates(t, fixture, 1);
    await t.run(async ctx => {
      for (let i = 0; i < 26; i++) await ctx.db.insert("storageStrategyTransitions", {
        accountId: fixture.accountId, workId, idempotencyKey: `transition-${i}`, fromPreset: "device",
        toPreset: i === 25 ? "spectra" : "device", state: "pending", before: { localReplicaIds: replicaIds },
        createdAt: Date.now(), updatedAt: Date.now(),
      });
    });
    for (let i = 0; i < 25; i++) {
      const page = await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential });
      expect(page).toEqual({ request: null, hasMore: true });
    }
    expect((await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential })).request)
      .toMatchObject({ replicaId: replicaIds[0] });
    expect((await t.run(ctx => ctx.db.get(fixture.deviceId)))?.payloadUploadCursor).toBeUndefined();
  });

  it("pages legacy transitions without a source snapshot and rechecks replica state", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const { workId, replicaIds } = await seedUploadCandidates(t, fixture, 26);
    await t.run(async ctx => {
      for (const replicaId of replicaIds.slice(0, 25)) await ctx.db.patch(replicaId, { state: "unavailable" });
      await ctx.db.insert("storageStrategyTransitions", {
        accountId: fixture.accountId, workId, idempotencyKey: "legacy-upload", fromPreset: "device",
        toPreset: "spectra", state: "pending", before: {}, createdAt: Date.now(), updatedAt: Date.now(),
      });
    });
    expect(await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential })).toEqual({ request: null, hasMore: true });
    expect(await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential })).toEqual({ request: null, hasMore: true });
    expect((await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential })).request)
      .toMatchObject({ replicaId: replicaIds[25] });
  });

  it("does not treat a cached transition ID as current authorization or pending work", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const { workId, replicaIds } = await seedUploadCandidates(t, fixture, 1);
    const transitionId = await t.run(async ctx => {
      await ctx.db.insert("storageStrategyTransitions", {
        accountId: fixture.accountId, workId, idempotencyKey: "skip-first", fromPreset: "device",
        toPreset: "device", state: "pending", before: {}, createdAt: Date.now(), updatedAt: Date.now(),
      });
      return ctx.db.insert("storageStrategyTransitions", {
        accountId: fixture.accountId, workId, idempotencyKey: "cached-target", fromPreset: "device",
        toPreset: "spectra", state: "pending", before: { localReplicaIds: replicaIds },
        createdAt: Date.now(), updatedAt: Date.now(),
      });
    });
    expect((await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential })).hasMore).toBe(true);
    await t.run(ctx => ctx.db.patch(transitionId, { state: "cancelled" }));
    expect(await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential })).toEqual({ request: null, hasMore: false });
  });

  it("resets a malformed saved cursor without blocking a valid pending upload", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const { workId, replicaIds } = await seedUploadCandidates(t, fixture, 1);
    await t.run(async ctx => {
      await ctx.db.patch(fixture.deviceId, { payloadUploadCursor: "old-unsupported-cursor" });
      await ctx.db.insert("storageStrategyTransitions", {
        accountId: fixture.accountId, workId, idempotencyKey: "new-upload", fromPreset: "device",
        toPreset: "spectra", state: "pending", before: { localReplicaIds: replicaIds },
        createdAt: Date.now(), updatedAt: Date.now(),
      });
    });
    expect((await t.mutation(api.bridgeSync.claimPendingPayloadUpload, { credential })).request)
      .toMatchObject({ replicaId: replicaIds[0] });
  });
});

describe("Bridge structure receipts", () => {
  afterEach(() => vi.restoreAllMocks());

  async function seedStructure(t: ReturnType<typeof convexTest>) {
    const fixture = await seedBridge(t);
    const { workId, replicaIds } = await seedUploadCandidates(t, fixture, 1);
    const requestId = await t.run(ctx => ctx.db.insert("bridgeFsRequests", {
      accountId: fixture.accountId, deviceId: fixture.deviceId, mountId: fixture.mountId,
      workId, replicaId: replicaIds[0], localResourceId: "lr_0000000000000000",
      direction: "spectra-to-disk", kind: "rename", sourceRelativePath: "candidate-0.docx",
      targetRelativePath: "renamed.docx", idempotencyKey: "rename-receipt", state: "pending", baseRevision: "a".repeat(64),
      explanation: "Disposable rename", createdAt: Date.now(), updatedAt: Date.now(),
    }));
    return { ...fixture, workId, replicaId: replicaIds[0], requestId };
  }

  async function claimStructure(t: ReturnType<typeof convexTest>) {
    const { request } = await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true });
    if (!request) throw new Error("Expected a fenced structure claim");
    return { credential, requestId: request.requestId, claimGeneration: request.claimGeneration, claimToken: request.claimToken };
  }

  it("spaces its tries up to an hour apart while a file stays open, and closing the file wakes it", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const t = setupTest();
    const fixture = await seedStructure(t);
    let tries = 0;
    const end = Date.now() + 24 * 60 * 60_000;
    while (Date.now() < end) {
      const claim = await claimStructure(t);
      tries += 1;
      const { retryAt } = await t.mutation(api.bridgeStructure.complete, { ...claim, outcome: "waiting", errorCode: "office-locked" }) as { retryAt: number };
      clock.mockReturnValue(retryAt);
    }
    // Once a minute was 1,440 tries a day.
    expect(tries).toBeLessThan(45);
    const claim = await claimStructure(t);
    await t.mutation(api.bridgeStructure.complete, { ...claim, outcome: "waiting", errorCode: "office-locked" });
    expect((await t.query(api.bridgeSync.workSignal, { credential }))!.retryAt).toBeGreaterThan(Date.now() + 30 * 60_000);
    await t.mutation(api.bridgeSync.reportChanges, {
      credential, mountId: fixture.mountId, changes: [{ journalId: "op_" + "d".repeat(32), op: "unlocked", resourceId: "lr_0000000000000000", relativePath: "candidate-0.docx" }],
    });
    const woken = await t.run(ctx => ctx.db.get(fixture.requestId));
    expect(woken!.retryAt).toBeLessThan(Date.now() + 5_000);
  });

  it("stops handing out a move the computer never answers", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const t = setupTest();
    const fixture = await seedStructure(t);
    let taken = 0;
    for (let attempt = 0; attempt < 30; attempt++) {
      if ((await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true })).request) taken += 1;
      clock.mockReturnValue(Date.now() + BRIDGE_CLAIM_REDRIVE_MS + 1);
    }
    expect(taken).toBe(UNANSWERED_CLAIMS_LIMIT);
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toMatchObject({ state: "failed", errorCode: "claim-unanswered" });
  });

  it("withholds structural mutations from workers without fencing support", async () => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    const before = await t.run(ctx => ctx.db.get(fixture.requestId));
    expect(await t.mutation(api.bridgeStructure.claim, { credential })).toEqual({ request: null, upgradeRequired: true });
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toEqual(before);
    expect((await claimStructure(t)).claimGeneration).toBe(1);
  });

  it("parks Office locks until retry time and rotates the lease on retry", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const t = setupTest();
    const fixture = await seedStructure(t);
    const first = await claimStructure(t);
    const waiting = await t.mutation(api.bridgeStructure.complete, {
      ...first, outcome: "waiting", errorCode: "office-locked", errorMessage: "Close the file to retry.",
    });
    const retryAt = syncRetryAt(Date.now(), 1, "rename-receipt");
    expect(waiting).toEqual({ state: "pending", retryAt });
    expect(retryAt).toBeGreaterThan(Date.now());
    const parked = await t.run(ctx => ctx.db.get(fixture.requestId));
    expect(parked).toMatchObject({ state: "pending", retryAt, attemptCount: 1, errorCode: "office-locked" });
    expect(parked?.claimedAt).toBeUndefined();
    expect(await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true })).toEqual({ request: null });
    // A delayed duplicate cannot clear backoff or change the queued outcome.
    expect(await t.mutation(api.bridgeStructure.complete, { ...first, outcome: "verified" }))
      .toMatchObject({ state: "pending", ignored: true });
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toEqual(parked);
    clock.mockReturnValue(retryAt);
    const next = await claimStructure(t);
    expect(next.claimGeneration).toBe(first.claimGeneration + 1);
    expect(next.claimToken).not.toBe(first.claimToken);
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toMatchObject({ state: "claimed", attemptCount: 2 });
  });

  it.each(["claim", "sweeper"] as const)("ignores every old receipt and refresh after %s redrive", async (redrive) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const t = setupTest();
    const fixture = await seedStructure(t);
    const first = await claimStructure(t);
    clock.mockReturnValue(Date.now() + BRIDGE_CLAIM_REDRIVE_MS + 1);
    if (redrive === "sweeper") {
      expect(await t.mutation(internal.bridgeSync.sweepStaleBridgeWork, {})).toEqual({ redriven: 1 });
      expect(await t.mutation(api.bridgeStructure.refreshClaim, first)).toEqual({ valid: false });
    }
    const current = await claimStructure(t);
    expect(current.claimGeneration).toBe(first.claimGeneration + 1);
    expect(current.claimToken).not.toBe(first.claimToken);
    const before = await t.run(ctx => ctx.db.get(fixture.requestId));
    for (const outcome of ["waiting", "failed", "conflicted", "verified"] as const) {
      expect(await t.mutation(api.bridgeStructure.complete, { ...first, outcome, actualRelativePath: "stale.docx" }))
        .toEqual({ state: "claimed", ignored: true, reason: "stale-claim" });
    }
    expect(await t.mutation(api.bridgeStructure.refreshClaim, first)).toEqual({ valid: false });
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toEqual(before);
    expect(await t.mutation(api.bridgeStructure.refreshClaim, current)).toEqual({ valid: true });
    expect(await t.mutation(api.bridgeStructure.complete, { ...current, outcome: "verified", actualRelativePath: "renamed.docx" }))
      .toEqual({ state: "verified" });
    expect((await t.run(ctx => ctx.db.get(fixture.replicaId)))?.relativePath).toBe("renamed.docx");
  });

  it("refreshes the active lease so the sweeper leaves a delayed worker alone", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const t = setupTest();
    await seedStructure(t);
    const claim = await claimStructure(t);
    clock.mockReturnValue(Date.now() + BRIDGE_CLAIM_REDRIVE_MS - 1);
    expect(await t.mutation(api.bridgeStructure.refreshClaim, claim)).toEqual({ valid: true });
    clock.mockReturnValue(Date.now() + 2);
    expect(await t.mutation(internal.bridgeSync.sweepStaleBridgeWork, {})).toEqual({ redriven: 0 });
    expect(await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true })).toEqual({ request: null });
  });

  it.each(["missing base", "changed base", "reassigned resource", "unavailable replica"])("rejects a queued structure request with %s", async (change) => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    await t.run(async ctx => {
      if (change === "missing base") await ctx.db.patch(fixture.requestId, { baseRevision: undefined });
      if (change === "changed base") await ctx.db.patch(fixture.replicaId, { revision: "b".repeat(64) });
      if (change === "reassigned resource") await ctx.db.patch(fixture.replicaId, { localResourceId: "lr_1111111111111111" });
      if (change === "unavailable replica") await ctx.db.patch(fixture.replicaId, { state: "unavailable" });
    });
    expect(await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true })).toEqual({ request: null });
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toMatchObject({
      state: "conflicted", errorCode: change === "missing base" ? "structure-base-unavailable" : "stale-revision",
    });
  });

  it.each(["deleted artifact", "revoked permission", "detached mount", "changed base", "reassigned resource"])("rejects refresh and completion after %s", async (change) => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    const claim = await claimStructure(t);
    await t.run(async ctx => {
      if (change === "deleted artifact") await ctx.db.patch(fixture.workId, { status: "deleted" });
      if (change === "revoked permission") {
        const ownerAccountId = await ctx.db.insert("accounts", {
          clerkId: "new-structure-owner", email: "other@example.test", emailVerified: true,
          name: "Other", status: "active", createdAt: Date.now(), updatedAt: Date.now(),
        });
        await ctx.db.patch(fixture.workId, { ownerAccountId });
      }
      if (change === "detached mount") await ctx.db.patch(fixture.mountId, { state: "detached" });
      if (change === "changed base") await ctx.db.patch(fixture.replicaId, { revision: "b".repeat(64) });
      if (change === "reassigned resource") await ctx.db.patch(fixture.replicaId, { localResourceId: "lr_1111111111111111" });
    });
    const before = await t.run(ctx => ctx.db.get(fixture.requestId));
    expect(await t.mutation(api.bridgeStructure.refreshClaim, claim)).toEqual({ valid: false });
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toEqual(before);
    expect(await t.mutation(api.bridgeStructure.complete, { ...claim, outcome: "verified", actualRelativePath: "renamed.docx" }))
      .toEqual({ state: ["deleted artifact", "revoked permission"].includes(change) ? "failed" : "conflicted" });
    expect((await t.run(ctx => ctx.db.get(fixture.replicaId)))?.relativePath).toBe("candidate-0.docx");
  });

  it("allows an already claimed legacy operation to report its terminal result", async () => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    await t.run(ctx => ctx.db.patch(fixture.requestId, { state: "claimed", baseRevision: undefined, claimedAt: Date.now() }));
    expect(await t.mutation(api.bridgeStructure.complete, { credential, requestId: fixture.requestId, outcome: "verified", actualRelativePath: "renamed.docx" }))
      .toEqual({ state: "verified" });
  });

  it.each(["pending", "ahead", "diverged"] as const)("preserves %s content state when a rename is verified", async (state) => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    await t.run(ctx => ctx.db.patch(fixture.replicaId, { state, pendingContentHash: "b".repeat(64), pendingPayloadRef: "newer-payload" }));
    const claim = await claimStructure(t);
    await t.mutation(api.bridgeStructure.complete, { ...claim, outcome: "verified", actualRelativePath: "renamed.docx" });
    expect(await t.run(ctx => ctx.db.get(fixture.replicaId))).toMatchObject({
      relativePath: "renamed.docx", state, revision: "a".repeat(64), pendingContentHash: "b".repeat(64), pendingPayloadRef: "newer-payload",
    });
  });

  it("rejects an escaping actual path without consuming the current claim", async () => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    const claim = await claimStructure(t);
    await expect(t.mutation(api.bridgeStructure.complete, { ...claim, outcome: "verified", actualRelativePath: "../outside.docx" })).rejects.toThrow();
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toMatchObject({ state: "claimed" });
    expect((await t.run(ctx => ctx.db.get(fixture.replicaId)))?.relativePath).toBe("candidate-0.docx");
  });

  it("keeps a terminal receipt immutable after a newer replica move", async () => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    const { request: claim } = await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true });
    expect(claim?.requestId).toBe(fixture.requestId);
    await t.mutation(api.bridgeStructure.complete, {
      credential, requestId: fixture.requestId, outcome: "verified", actualRelativePath: "renamed.docx",
      claimGeneration: claim!.claimGeneration, claimToken: claim!.claimToken,
    });
    await t.run(ctx => ctx.db.patch(fixture.replicaId, { relativePath: "newer-move.docx" }));
    const before = await t.run(ctx => ctx.db.get(fixture.replicaId));
    expect(await t.mutation(api.bridgeStructure.complete, {
      credential, requestId: fixture.requestId, outcome: "failed", errorCode: "old-failure",
    })).toEqual({ state: "verified" });
    expect(await t.run(ctx => ctx.db.get(fixture.replicaId))).toEqual(before);
  });

  it("does not let a delayed first receipt roll back a newer move of the same bytes", async () => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    const claim = await claimStructure(t);
    await t.run(ctx => ctx.db.patch(fixture.replicaId, { relativePath: "newer-move.docx" }));
    const before = await t.run(ctx => ctx.db.get(fixture.replicaId));
    expect(await t.mutation(api.bridgeStructure.complete, { ...claim, outcome: "verified", actualRelativePath: "renamed.docx" }))
      .toEqual({ state: "conflicted" });
    expect(await t.run(ctx => ctx.db.get(fixture.replicaId))).toEqual(before);
  });

  it("accepts a lost move receipt after discovery already observed its collision destination", async () => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    const claim = await claimStructure(t);
    await t.run(ctx => ctx.db.patch(fixture.replicaId, { relativePath: "renamed (2).docx" }));
    expect(await t.mutation(api.bridgeStructure.complete, { ...claim, outcome: "verified", actualRelativePath: "renamed (2).docx" }))
      .toEqual({ state: "verified" });
  });

  it("captures the queued base and rejects a replica belonging to another artifact", async () => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    const account = await t.run(ctx => ctx.db.get(fixture.accountId));
    const asUser = t.withIdentity({ subject: account!.clerkId, email: account!.email, emailVerified: true });
    const request = await asUser.mutation(api.bridgeStructure.request, {
      workId: fixture.workId, replicaId: fixture.replicaId, kind: "rename",
      sourceRelativePath: "candidate-0.docx", targetRelativePath: "new.docx", idempotencyKey: "new-intent",
    });
    expect(request?.baseRevision).toBe("a".repeat(64));
    const other = await seedUploadCandidates(t, fixture, 1);
    await expect(asUser.mutation(api.bridgeStructure.request, {
      workId: fixture.workId, replicaId: other.replicaIds[0], kind: "rename",
      sourceRelativePath: "candidate-0.docx", targetRelativePath: "new.docx", idempotencyKey: "wrong-replica",
    })).rejects.toThrow("LOCAL_REPLICA_REQUIRED");
  });

  it.each(["before claim", "before completion"])("rechecks artifact permission %s", async (phase) => {
    const t = setupTest();
    const fixture = await seedStructure(t);
    const claim = phase === "before completion"
      ? (await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true })).request
      : null;
    await t.run(async ctx => {
      const ownerAccountId = await ctx.db.insert("accounts", {
        clerkId: "other-structure-owner", email: "other@example.test", emailVerified: true,
        name: "Other", status: "active", createdAt: Date.now(), updatedAt: Date.now(),
      });
      await ctx.db.patch(fixture.workId, { ownerAccountId });
    });
    if (phase === "before claim") {
      expect((await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true })).request).toBeNull();
    } else {
      expect(await t.mutation(api.bridgeStructure.complete, {
        credential, requestId: fixture.requestId, outcome: "verified", actualRelativePath: "renamed.docx",
        claimGeneration: claim!.claimGeneration, claimToken: claim!.claimToken,
      })).toEqual({ state: "failed" });
    }
    expect(await t.run(ctx => ctx.db.get(fixture.requestId))).toMatchObject({ state: "failed", errorCode: "permission-revoked" });
    expect((await t.run(ctx => ctx.db.get(fixture.replicaId)))?.relativePath).toBe("candidate-0.docx");
  });
});

describe("OneNote notebooks under an account rule", () => {
  it("queues the next visible refresh despite a short difference in request arrival times", async () => {
    const t = setupTest();
    const { accountId } = await seedBridge(t);
    const account = (await t.run(ctx => ctx.db.get(accountId)))!;
    const asUser = t.withIdentity({ subject: account.clerkId, email: account.email, emailVerified: true });
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Notebook", grantId: "grant_0e", rootKey: "e".repeat(64), scanId: crypto.randomUUID(),
      fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [], provider: "onenote",
    });
    const [registration] = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [
      { localResourceId: "lr_" + "e".repeat(32), relativePath: "Page.onepage", size: 0, nativeFormat: "onepage" },
    ] })).registrations;
    if (!("replicaId" in registration) || !registration.replicaId || !registration.workId) throw new Error("Expected a page");
    const { replicaId, workId } = registration;
    await t.run(ctx => ctx.db.patch(replicaId, { payloadRef: "existing-payload" }));
    const refresh = () => asUser.mutation(api.bridgeSync.requestExport, { workId, refresh: true });
    const claim = () => t.mutation(api.bridgeSync.claimExports, { credential });
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    try {
      expect(await refresh()).toEqual({ requested: true });
      expect((await claim()).exports).toEqual([expect.objectContaining({ replicaId })]);
      clock.mockReturnValue(start + 60_000);
      expect(await refresh()).toEqual({ requested: false });
      clock.mockReturnValue(start + 118_000);
      expect(await refresh()).toEqual({ requested: true });
      expect((await claim()).exports).toEqual([expect.objectContaining({ replicaId })]);
    } finally {
      clock.mockRestore();
    }
  });

  it("syncs every page of a chosen notebook when the account takes only chosen files, and a folder still waits", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    await t.run(async ctx => {
      const now = Date.now();
      await ctx.db.insert("syncPolicies", { accountId: fixture.accountId, scopeKind: "account", scopeId: String(fixture.accountId),
        preset: "both", contentDirection: "bidirectional", discovery: "explicit", structure: "independent", cloudContent: "full",
        includeGlobs: [], excludeGlobs: [], timing: "continuous", protectedOriginal: false, createdAt: now, updatedAt: now });
    });
    const notebook = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Maths", grantId: "grant_0b", rootKey: "b".repeat(64), scanId: crypto.randomUUID(),
      fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [], provider: "onenote",
    });
    const page = { localResourceId: "lr_" + "a".repeat(32), relativePath: "Algebra/Quadratics.onepage", size: 0, nativeFormat: "onepage" };
    const [registration] = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: notebook, resources: [page] })).registrations;
    expect(registration).toHaveProperty("replicaId");
    const work = await t.run(ctx => ctx.db.get(registration.workId!));
    expect(work?.title).toBe("Quadratics");
    const file = { localResourceId: "lr_" + "c".repeat(16), relativePath: "Essay.docx", size: 12, contentHash: "a".repeat(64), nativeFormat: "docx" };
    const [skipped] = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: fixture.mountId, resources: [file] })).registrations;
    expect(skipped).toMatchObject({ skipped: true, reason: "explicit-only" });
  });

  it("keeps a page on the computer until someone opens it, and between visits", async () => {
    const t = setupTest();
    const { accountId } = await seedBridge(t);
    const account = (await t.run(ctx => ctx.db.get(accountId)))!;
    const asUser = t.withIdentity({ subject: account.clerkId, email: account.email, emailVerified: true });
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Notebook", grantId: "grant_0f", rootKey: "f".repeat(64), scanId: crypto.randomUUID(),
      fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [], provider: "onenote",
    });
    const report = async (contentHash: string) => (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [
      { localResourceId: "lr_" + "f".repeat(32), relativePath: "Page.onepage", size: 10, contentHash, nativeFormat: "onepage" },
    ] })).registrations[0];
    const first = await report("a".repeat(64));
    expect(first).toMatchObject({ needsPayload: false });
    if (!first.workId || !first.replicaId) throw new Error("Expected a page");
    expect((await t.run(ctx => ctx.db.get(first.replicaId!)))?.contentHash).toBeUndefined();
    await asUser.mutation(api.bridgeSync.requestExport, { workId: first.workId });
    expect(await report("a".repeat(64))).toMatchObject({ needsPayload: true });
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60 * 60_000);
    try {
      expect(await report("b".repeat(64))).toMatchObject({ needsPayload: false });
    } finally {
      clock.mockRestore();
    }
  });

  it("takes in one readback per OneNote write, attributed to that write", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const notebook = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Maths", grantId: "grant_0c", rootKey: "c".repeat(64), scanId: crypto.randomUUID(),
      fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [], provider: "onenote",
    });
    const page = { localResourceId: "lr_" + "d".repeat(32), relativePath: "Algebra/Quadratics.onepage", size: 0, nativeFormat: "onepage" };
    const [registration] = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: notebook, resources: [page] })).registrations;
    if (!("replicaId" in registration) || !registration.replicaId || !registration.workId) throw new Error("Expected a page");
    const { replicaId, workId } = registration;
    const sha = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const bodies = { base: "{\"page\":1}", changes: "{\"changes\":1}", readback: "{\"page\":2}" };
    const [base, changes, readback] = await Promise.all([sha(bodies.base), sha(bodies.changes), sha(bodies.readback)]);
    const requestId = await t.run(async ctx => {
      const now = Date.now();
      const payload = async (hash: string, body: string) => ctx.db.insert("payloadObjects", {
        accountId: fixture.accountId, hash, storageId: await ctx.storage.store(new Blob([body])), bytes: body.length,
        mediaType: "application/json", refCount: 1, state: "active", createdAt: now, verifiedAt: now,
      });
      const basePayload = await payload(base, bodies.base);
      const changesPayload = await payload(changes, bodies.changes);
      await payload(readback, bodies.readback);
      await ctx.db.insert("workReplicas", {
        accountId: fixture.accountId, workId, kind: "cloud", nativeFormat: "onepage",
        payloadRef: String(basePayload), revision: base, contentHash: base, baseRevision: base, state: "current", updatedAt: now,
      });
      await ctx.db.patch(replicaId, { revision: base, contentHash: base, baseRevision: base, state: "pending" });
      // The page held the readback's exact content once before: a line added, then deleted again.
      await ctx.db.insert("syncOperations", {
        accountId: fixture.accountId, workId, replicaId, idempotencyKey: "earlier-onenote-edit", direction: "external",
        revisionBefore: "0".repeat(64), revisionAfter: readback, state: "verified", actorKind: "external-edit", createdAt: now - 60_000, updatedAt: now - 60_000,
      });
      // The same pair once before, already taken in.
      await ctx.db.insert("syncOperations", {
        accountId: fixture.accountId, workId, replicaId, direction: "external", state: "verified", actorKind: "external-edit",
        idempotencyKey: await deriveSyncIdempotencyKey({ workId: String(workId), target: String(fixture.deviceId), baseRevision: base, targetRevision: readback, direction: "external" }),
        revisionBefore: base, revisionAfter: readback,
        createdAt: now - 30_000, updatedAt: now - 30_000,
      });
      return ctx.db.insert("bridgeWriteRequests", {
        accountId: fixture.accountId, deviceId: fixture.deviceId, mountId: notebook, workId, replicaId,
        localResourceId: page.localResourceId, relativePath: page.relativePath, payloadRef: String(changesPayload),
        baseRevision: base, targetRevision: changes, contentHash: changes, idempotencyKey: "onenote-change-set",
        writeMode: "changeset", regionIds: [], partNames: [], state: "pending", expiresAt: now + 86_400_000, createdAt: now, updatedAt: now,
      });
    });
    const { request } = await t.mutation(api.bridgeSync.claimWrite, { credential });
    expect(request?.requestId).toBe(requestId);
    const complete = () => t.mutation(api.bridgeSync.completeWrite, {
      credential, requestId, claimGeneration: request!.claimGeneration, claimToken: request!.claimToken,
      outcome: "verified", actualRevision: readback, readback: { hash: readback, bytes: bodies.readback.length, mediaType: "application/json" },
    });
    expect(await complete()).toMatchObject({ state: "verified", revision: readback });
    await complete();
    const edits = await t.run(ctx => ctx.db.query("syncOperations").withIndex("by_work_created", q => q.eq("workId", workId)).collect());
    expect(edits.filter(edit => edit.direction === "external")).toEqual([
      expect.objectContaining({ idempotencyKey: "earlier-onenote-edit", state: "verified" }),
      expect.objectContaining({ revisionBefore: base, revisionAfter: readback, state: "verified" }),
      expect.objectContaining({ replicaId, revisionBefore: base, revisionAfter: readback, state: "applied", actorKind: "external-edit", readbackOf: requestId }),
    ]);
    expect((await t.run(ctx => ctx.db.get(replicaId)))).toMatchObject({ revision: readback, state: "ahead", nativeObservationId: edits.at(-1)?._id });
  });

  it("distinguishes repeated visits to a OneNote revision from upload retries", async () => {
    const t = setupTest();
    await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "Notebook", grantId: "grant_0d", rootKey: "d".repeat(64), scanId: crypto.randomUUID(),
      fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [], provider: "onenote",
    });
    const [registration] = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [
      { localResourceId: "lr_" + "e".repeat(32), relativePath: "Page.onepage", size: 0, nativeFormat: "onepage" },
    ] })).registrations;
    if (!("replicaId" in registration) || !registration.replicaId) throw new Error("Expected a page");
    const { replicaId } = registration;
    const upload = async (body: string) => {
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body))),
        byte => byte.toString(16).padStart(2, "0")).join("");
      const storageId = await t.run(ctx => ctx.storage.store(new Blob([body])));
      await t.mutation(api.bridgeSync.commitPayloadUpload, { credential, replicaId, hash, bytes: body.length, mediaType: "application/json", storageId });
      return (await t.run(ctx => ctx.db.get(replicaId)))!.nativeObservationId;
    };
    const firstA = await upload("A");
    const firstB = await upload("B");
    expect(await upload("B")).toBe(firstB);
    expect(await upload("A")).not.toBe(firstA);
    const secondB = await upload("B");
    expect(secondB).toBeDefined();
    expect(secondB).not.toBe(firstB);
    expect(await upload("B")).toBe(secondB);
  });
});

describe("Bridge write acknowledgement after native observation", () => {
  afterEach(() => vi.restoreAllMocks());

  async function seedWrite(observation: "upload" | "metadata", withReceipt = true) {
    const t = setupTest();
    const fixture = await seedBridge(t);
    if (observation === "upload" && withReceipt) await t.run(async ctx => {
      const now = Date.now();
      await ctx.db.insert("syncPolicies", { accountId: fixture.accountId, scopeKind: "account", scopeId: String(fixture.accountId),
        preset: "both", contentDirection: "bidirectional", discovery: "auto", structure: "independent", cloudContent: "full",
        includeGlobs: [], excludeGlobs: [], timing: "continuous", protectedOriginal: false, createdAt: now, updatedAt: now });
    });
    const hash = async (bytes: string) => Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bytes))),
      byte => byte.toString(16).padStart(2, "0"),
    ).join("");
    const baseHash = await hash("native base");
    const targetBytes = "native result";
    const targetHash = await hash(targetBytes);
    const resource = {
      localResourceId: "lr_eeeeeeeeeeeeeeee", relativePath: "Essay.docm",
      nativeFormat: "docm", size: targetBytes.length, contentHash: baseHash,
    };
    const { registrations } = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential, mountId: fixture.mountId, resources: [resource],
    });
    const registration = registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId || !registration.workId)
      throw new Error("Expected a discovered replica");
    const { replicaId, workId } = registration;
    const projection = { type: "doc", content: [{ type: "paragraph", content: [] }] };
    const projectionHash = await hash(JSON.stringify(projection));
    const seeded = await t.run(async ctx => {
      const now = Date.now();
      const payloadId = await ctx.db.insert("payloadObjects", {
        accountId: fixture.accountId, hash: targetHash,
        storageId: await ctx.storage.store(new Blob([targetBytes])), bytes: targetBytes.length,
        mediaType: "application/octet-stream", refCount: 1, state: "active", createdAt: now, verifiedAt: now,
      });
      const basePayloadId = await ctx.db.insert("payloadObjects", {
        accountId: fixture.accountId, hash: baseHash,
        storageId: await ctx.storage.store(new Blob(["native base"])), bytes: 11,
        mediaType: "application/octet-stream", refCount: 2, state: "active", createdAt: now, verifiedAt: now,
      });
      const cloudId = await ctx.db.insert("workReplicas", {
        accountId: fixture.accountId, workId, kind: "cloud", nativeFormat: "docm",
        payloadRef: String(basePayloadId), revision: baseHash, contentHash: baseHash,
        baseRevision: baseHash, state: "current", updatedAt: now,
      });
      await ctx.db.patch(replicaId, { revision: baseHash, contentHash: baseHash, baseRevision: baseHash, state: "pending" });
      if (observation === "metadata") await ctx.db.insert("syncPolicies", {
        accountId: fixture.accountId, scopeKind: "item", scopeId: String(workId),
        preset: "device", contentDirection: "local-to-spectra", discovery: "auto", structure: "independent",
        cloudContent: "metadata-only", includeGlobs: [], excludeGlobs: [], timing: "continuous",
        protectedOriginal: false, createdAt: now, updatedAt: now,
      });
      const nativeReceipt: NativeSaveReceipt = {
        kind: "native-office-save", format: "docx", artifactId: String(workId),
        operationId: nativeOperationId(String(workId), baseHash, targetHash),
        basePayloadHash: baseHash, resultPayloadHash: targetHash, baseRevision: baseHash, resultRevision: targetHash,
        targets: { regionIds: [], partNames: [] }, semantic: { resultDigest: projectionHash, readbackDigest: projectionHash },
        preservedPartNames: ["word/vbaProject.bin"], state: "pending",
      };
      const requestId = await ctx.db.insert("bridgeWriteRequests", {
        accountId: fixture.accountId, deviceId: fixture.deviceId, mountId: fixture.mountId,
        workId, replicaId, localResourceId: resource.localResourceId, relativePath: resource.relativePath,
        payloadRef: String(payloadId), baseRevision: baseHash, targetRevision: targetHash, contentHash: targetHash,
        projectionBaseContent: projection, projectionBaseContentHash: projectionHash, projectionBaseTextIndex: "result",
        idempotencyKey: "observed-native-write", nativeReceipt: withReceipt ? nativeReceipt : undefined,
        regionIds: [], partNames: [], state: "pending", expiresAt: now + 86_400_000,
        createdAt: now, updatedAt: now,
      });
      const operationId = await ctx.db.insert("syncOperations", {
        accountId: fixture.accountId, workId, replicaId, idempotencyKey: "observed-native-write",
        direction: "cloud-to-local", revisionBefore: baseHash, revisionAfter: targetHash,
        state: "pending", actorKind: "user", createdAt: now, updatedAt: now,
      });
      return { payloadId, cloudId, requestId, operationId };
    });
    const claim = async () => {
      const { request } = await t.mutation(api.bridgeSync.claimWrite, { credential });
      if (!request) throw new Error("Expected write claim");
      return { credential, requestId: request.requestId, claimGeneration: request.claimGeneration, claimToken: request.claimToken };
    };
    const firstClaim = await claim();
    const observe = async () => {
      await t.mutation(api.bridgeSync.discoverResourcesPage, {
        credential, mountId: fixture.mountId, resources: [{ ...resource, contentHash: targetHash }],
      });
      if (observation === "upload") await t.mutation(api.bridgeSync.commitPayloadUpload, {
        credential, replicaId, hash: targetHash, bytes: targetBytes.length,
        mediaType: "application/octet-stream", payloadRef: String(seeded.payloadId),
      });
    };
    return { t, ...fixture, ...seeded, replicaId, workId, projection, projectionHash, baseHash, targetHash, firstClaim, claim, observe };
  }

  it.each(["upload", "metadata"] as const)("accepts a lost receipt after %s observed its exact native result", async observation => {
    const f = await seedWrite(observation);
    await f.observe();
    expect((await f.t.run(ctx => ctx.db.get(f.replicaId)))?.revision).toBe(f.targetHash);
    expect(await f.t.mutation(api.bridgeSync.completeWrite, {
      ...f.firstClaim, outcome: "verified", actualRevision: f.targetHash,
    })).toEqual({ state: "verified" });
    const after = await f.t.run(async ctx => ({
      local: await replicaWithBase(ctx, f.replicaId), request: await ctx.db.get(f.requestId), operation: await ctx.db.get(f.operationId),
    }));
    expect(after.local).toMatchObject({
      revision: f.targetHash, projectionBaseRevision: f.targetHash, projectionBaseContent: f.projection,
      projectionBaseContentHash: f.projectionHash,
      relativePath: "Essay.docm", nativeFormat: "docm", state: "current",
    });
    expect(after.request?.nativeReceipt).toMatchObject({ basePayloadHash: f.baseHash, state: "applied", preservedPartNames: ["word/vbaProject.bin"] });
    expect(after.operation?.state).toBe("verified");
    await f.t.mutation(api.bridgeSync.completeWrite, { ...f.firstClaim, outcome: "waiting", errorCode: "office-locked" });
    expect(await f.t.run(ctx => replicaWithBase(ctx, f.replicaId))).toEqual(after.local);
  });

  it("recovers a legacy write without an Office receipt after its upload echo", async () => {
    const f = await seedWrite("upload", false);
    await f.observe();
    expect(await f.t.mutation(api.bridgeSync.completeWrite, {
      ...f.firstClaim, outcome: "verified", actualRevision: f.targetHash,
    })).toEqual({ state: "verified" });
  });

  it("stops a save that keeps failing after three tries, keeps it in Needs you, and tries again from there", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const f = await seedWrite("upload");
    let claim = f.firstClaim;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const result = await f.t.mutation(api.bridgeSync.completeWrite, { ...claim, outcome: "waiting", errorCode: "access-denied", errorMessage: "Access is denied" });
      if (attempt < 3) {
        expect(result).toMatchObject({ state: "pending" });
        clock.mockReturnValue(Date.now() + 7 * 60 * 60_000);
        claim = await f.claim();
      } else expect(result).toEqual({ state: "failed", errorCode: "writer-stopped" });
    }
    const entry = await f.t.run(ctx => ctx.db.query("needsYou").filter(q => q.eq(q.field("causeKey"), `write:${f.replicaId}`)).first());
    expect(entry).toMatchObject({ kind: "failed_write", detail: expect.stringContaining("Access is denied") });
    const account = await f.t.run(ctx => ctx.db.get(f.accountId));
    const asUser = f.t.withIdentity({ subject: account!.clerkId, email: account!.email, emailVerified: true });
    expect(await asUser.mutation(api.sourceDeletes.settleHeld, { needsYouId: entry!._id, choice: "retry" })).toEqual({ settled: true });
    expect(await f.t.run(ctx => ctx.db.get(f.requestId))).toMatchObject({ state: "pending", attemptCount: 0 });
    expect(await f.t.run(ctx => ctx.db.query("needsYou").filter(q => q.eq(q.field("causeKey"), `write:${f.replicaId}`)).first())).toBeNull();
  });

  it("doesn't count tries while the file was open in Office as failures", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const f = await seedWrite("upload");
    let claim = f.firstClaim;
    for (let attempt = 0; attempt < 6; attempt++) {
      await f.t.mutation(api.bridgeSync.completeWrite, { ...claim, outcome: "waiting", errorCode: "office-locked" });
      clock.mockReturnValue(Date.now() + 7 * 60 * 60_000);
      await f.t.run(ctx => ctx.db.patch(f.requestId, { expiresAt: Date.now() + 86_400_000 }));
      claim = await f.claim();
    }
    expect(await f.t.mutation(api.bridgeSync.completeWrite, { ...claim, outcome: "waiting", errorCode: "access-denied" })).toMatchObject({ state: "pending" });
  });

  it("stops handing out a save the computer never answers, and Try again starts afresh", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const f = await seedWrite("upload");
    let taken = 1;
    for (let attempt = 0; attempt < 30; attempt++) {
      clock.mockReturnValue(Date.now() + BRIDGE_CLAIM_REDRIVE_MS + 1);
      if ((await f.t.mutation(api.bridgeSync.claimWrite, { credential })).request) taken += 1;
    }
    expect(taken).toBe(UNANSWERED_CLAIMS_LIMIT);
    expect(await f.t.run(ctx => ctx.db.get(f.requestId))).toMatchObject({ state: "failed", errorCode: "writer-stopped" });
    const entry = await f.t.run(ctx => ctx.db.query("needsYou").filter(q => q.eq(q.field("causeKey"), `write:${f.replicaId}`)).first());
    const account = await f.t.run(ctx => ctx.db.get(f.accountId));
    const asUser = f.t.withIdentity({ subject: account!.clerkId, email: account!.email, emailVerified: true });
    await asUser.mutation(api.sourceDeletes.settleHeld, { needsYouId: entry!._id, choice: "retry" });
    expect((await f.t.mutation(api.bridgeSync.claimWrite, { credential })).request).toMatchObject({ requestId: f.requestId });
  });

  it("answers one question for everything there is to do, one thing at a time", async () => {
    const f = await seedWrite("upload");
    const everything = ["structure", "folder", "payload", "write"];
    // The save is taken already: nothing else waits.
    expect(await f.t.mutation(api.bridgeSync.claimWork, { credential, want: everything })).toEqual({ kind: null });
    await f.t.run(async ctx => {
      const replica = await ctx.db.get(f.replicaId);
      await ctx.db.patch(f.requestId, { state: "pending", claimedAt: undefined, retryAt: undefined });
      await ctx.db.insert("bridgeFsRequests", {
        accountId: f.accountId, deviceId: f.deviceId, mountId: f.mountId, workId: f.workId, replicaId: f.replicaId,
        localResourceId: replica!.localResourceId!, direction: "spectra-to-disk", kind: "rename", sourceRelativePath: replica!.relativePath!,
        targetRelativePath: "Renamed.docm", idempotencyKey: "together", state: "pending", baseRevision: replica!.contentHash!,
        explanation: "Rename", createdAt: Date.now(), updatedAt: Date.now(),
      });
    });
    // What it can't do yet, it doesn't ask for; a kind it never heard of changes nothing.
    expect(await f.t.mutation(api.bridgeSync.claimWork, { credential, want: ["folder", "something-new"] })).toEqual({ kind: null });
    const first = await f.t.mutation(api.bridgeSync.claimWork, { credential, want: everything });
    const second = await f.t.mutation(api.bridgeSync.claimWork, { credential, want: everything });
    expect(first).toMatchObject({ kind: "structure", request: { kind: "rename", claimToken: expect.any(String) } });
    expect(second).toMatchObject({ kind: "write", request: { requestId: f.requestId, claimToken: expect.any(String) } });
    expect(await f.t.mutation(api.bridgeSync.claimWork, { credential, want: everything })).toEqual({ kind: null });
  });

  it("redrives a lost native receipt after observation while rejecting the expired claim", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const f = await seedWrite("upload");
    await f.observe();
    clock.mockReturnValue(Date.now() + BRIDGE_CLAIM_REDRIVE_MS + 1);
    const recovered = await f.claim();
    expect(recovered.claimGeneration).toBe(f.firstClaim.claimGeneration + 1);
    expect(await f.t.mutation(api.bridgeSync.refreshWriteClaim, recovered)).toEqual({ valid: true });
    expect(await f.t.mutation(api.bridgeSync.refreshWriteClaim, f.firstClaim)).toEqual({ valid: false });
    for (const outcome of ["verified", "waiting", "failed", "conflicted"] as const) {
      expect(await f.t.mutation(api.bridgeSync.completeWrite, { ...f.firstClaim, outcome, actualRevision: f.targetHash }))
        .toMatchObject({ ignored: true, reason: "stale-claim" });
    }
    expect(await f.t.mutation(api.bridgeSync.completeWrite, { ...recovered, outcome: "verified", actualRevision: f.targetHash }))
      .toEqual({ state: "verified" });
  });

  it("keeps explicit non-materializer writes eligible under their existing authorization", async () => {
    const f = await seedWrite("upload", false);
    expect(await f.t.mutation(api.bridgeSync.refreshWriteClaim, f.firstClaim)).toEqual({ valid: true });
  });

  it("refuses an Office materializer claim after desktop writes are disabled", async () => {
    const f = await seedWrite("upload");
    await f.t.run(async ctx => {
      const request = (await ctx.db.get(f.requestId))!;
      const policy = await ctx.db.query("syncPolicies").withIndex("by_account_scope", q =>
        q.eq("accountId", request.accountId).eq("scopeKind", "account").eq("scopeId", String(request.accountId))).unique();
      await ctx.db.patch(policy!._id, { contentDirection: "manual" });
    });
    expect(await f.t.mutation(api.bridgeSync.refreshWriteClaim, f.firstClaim)).toEqual({ valid: false });
  });

  it.each(["newer-native", "wrong-hash", "unavailable-payload", "wrong-payload"] as const)(
    "does not treat %s as a recoverable native result", async reason => {
      const f = await seedWrite("upload");
      await f.observe();
      await f.t.run(async ctx => {
        if (reason === "newer-native") await ctx.db.patch(f.replicaId, { revision: "c".repeat(64), contentHash: "c".repeat(64) });
        if (reason === "wrong-hash") await ctx.db.patch(f.replicaId, { contentHash: "c".repeat(64) });
        if (reason === "unavailable-payload") await ctx.db.patch(f.payloadId, { state: "quarantined" });
        if (reason === "wrong-payload") await ctx.db.patch(f.payloadId, { hash: "c".repeat(64) });
      });
      const before = await f.t.run(async ctx => ({ local: await ctx.db.get(f.replicaId), cloud: await ctx.db.get(f.cloudId) }));
      expect(await f.t.mutation(api.bridgeSync.refreshWriteClaim, f.firstClaim)).toEqual({ valid: false });
      expect(await f.t.mutation(api.bridgeSync.completeWrite, {
        ...f.firstClaim, outcome: "verified", actualRevision: f.targetHash,
      })).toMatchObject({ state: "failed", ignored: true, reason: "superseded-by-newer-write" });
      expect(await f.t.run(async ctx => ({ local: await ctx.db.get(f.replicaId), cloud: await ctx.db.get(f.cloudId) }))).toEqual(before);
    },
  );

  it("rejects a receipt rebased to the observed result instead of its queued base", async () => {
    const f = await seedWrite("upload");
    await f.observe();
    await f.t.run(async ctx => {
      const request = await ctx.db.get(f.requestId);
      await ctx.db.patch(f.requestId, { nativeReceipt: { ...(request!.nativeReceipt as NativeSaveReceipt), basePayloadHash: f.targetHash } });
    });
    const before = await f.t.run(ctx => ctx.db.get(f.replicaId));
    expect(await f.t.mutation(api.bridgeSync.completeWrite, {
      ...f.firstClaim, outcome: "verified", actualRevision: f.targetHash,
    })).toMatchObject({ state: "failed", errorCode: "NATIVE_RECEIPT_BASE_MISMATCH" });
    expect(await f.t.run(ctx => ctx.db.get(f.replicaId))).toEqual(before);
  });

  it("preserves a different cloud head when an old native acknowledgement arrives", async () => {
    const f = await seedWrite("upload");
    await f.observe();
    await f.t.run(ctx => ctx.db.patch(f.cloudId, {
      revision: "c".repeat(64), contentHash: "c".repeat(64), state: "ahead",
      projectionBaseContent: { newer: "cloud edit" },
    }));
    const before = await f.t.run(async ctx => ({ local: await ctx.db.get(f.replicaId), cloud: await ctx.db.get(f.cloudId) }));
    expect(await f.t.mutation(api.bridgeSync.completeWrite, {
      ...f.firstClaim, outcome: "verified", actualRevision: f.targetHash,
    })).toMatchObject({ state: "failed", ignored: true, reason: "superseded-by-newer-write" });
    expect(await f.t.run(async ctx => ({ local: await ctx.db.get(f.replicaId), cloud: await ctx.db.get(f.cloudId) }))).toEqual(before);
  });

  it("rechecks permission after the native result was observed", async () => {
    const f = await seedWrite("upload");
    await f.observe();
    await f.t.run(async ctx => {
      const accountId = await ctx.db.insert("accounts", {
        clerkId: "reassigned-native-owner", email: "reassigned@example.test", emailVerified: true,
        name: "Reassigned", status: "active", createdAt: Date.now(), updatedAt: Date.now(),
      });
      await ctx.db.patch(f.workId, { ownerAccountId: accountId });
      // The production trigger keeps the authority row in step; raw test writes do it by hand.
      const summary = await ctx.db.query("spectraArtifactSummaries").withIndex("by_artifact", (q) => q.eq("artifactId", f.workId)).unique();
      if (summary) await ctx.db.patch(summary._id, { ownerAccountId: accountId });
    });
    expect(await f.t.mutation(api.bridgeSync.refreshWriteClaim, f.firstClaim)).toEqual({ valid: false });
    expect(await f.t.mutation(api.bridgeSync.completeWrite, {
      ...f.firstClaim, outcome: "verified", actualRevision: f.targetHash,
    })).toEqual({ state: "failed" });
    expect(await f.t.run(ctx => ctx.db.get(f.requestId))).toMatchObject({ errorCode: "permission-revoked" });
  });
});

describe("the same cloud-drive folder on two computers", () => {
  it("brings each file in once, with a copy on each computer", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const folder = { rootLabel: "School", grantId: "grant_a1", rootKey: "c".repeat(64), scanId: crypto.randomUUID(), fileCount: 1, doubleSyncRisk: true, ownerLockPaths: [] };
    const firstMount = await t.mutation(api.bridgeSync.registerMount, { credential, ...folder });
    const resource = { localResourceId: "lr_" + "1".repeat(16), relativePath: "Essay.docx", size: 12, contentHash: "d".repeat(64), nativeFormat: "docx" };
    const first = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: firstMount, resources: [resource] })).registrations[0];
    if (!("workId" in first) || !first.workId) throw new Error("Expected the first computer's file");

    const secondCredential = "bridge-batch-test-credential-00000002";
    const secondDevice = await t.run(async (ctx) => {
      const credentialHash = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secondCredential))),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
      const { _id, _creationTime, ...old } = (await ctx.db.get(fixture.deviceId))!;
      return ctx.db.insert("bridgeDevices", { ...old, name: "Second computer", credentialHash });
    });
    const secondMount = await t.mutation(api.bridgeSync.registerMount, { credential: secondCredential, ...folder, grantId: "grant_b2", scanId: crypto.randomUUID() });
    const [one, two] = await t.run((ctx) => Promise.all([ctx.db.get(firstMount), ctx.db.get(secondMount)]));
    expect(two?.rootOrgNodeId).toBe(one?.rootOrgNodeId);

    const second = (await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential: secondCredential,
      mountId: secondMount,
      resources: [{ ...resource, localResourceId: "lr_" + "2".repeat(16) }],
    })).registrations[0];
    expect(second).toHaveProperty("workId", first.workId);
    const locals = await t.run((ctx) =>
      ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", first.workId!).eq("kind", "local")).collect(),
    );
    expect(locals.map((replica) => replica.deviceId).sort()).toEqual([fixture.deviceId, secondDevice].sort());
    const works = await t.run((ctx) => ctx.db.query("spectraArtifacts").collect());
    expect(works.filter((work) => work.title === "Essay.docx" && work.status !== "deleted")).toHaveLength(1);
  });

  async function twoComputers() {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const secondCredential = "bridge-batch-test-credential-00000003";
    await t.run(async (ctx) => {
      const credentialHash = Array.from(
        new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secondCredential))),
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
      const { _id, _creationTime, ...old } = (await ctx.db.get(fixture.deviceId))!;
      await ctx.db.insert("bridgeDevices", { ...old, name: "Second computer", credentialHash });
    });
    const add = async (which: 1 | 2, over: Record<string, unknown>) => {
      const key = which === 1 ? credential : secondCredential;
      const mountId = await t.mutation(api.bridgeSync.registerMount, {
        credential: key, rootLabel: "School", grantId: `grant_c${which}`, rootKey: String(which).repeat(64), scanId: crypto.randomUUID(),
        fileCount: 1, doubleSyncRisk: true, ownerLockPaths: [], ...over,
      });
      const found = (await t.mutation(api.bridgeSync.discoverResourcesPage, {
        credential: key, mountId,
        resources: [{ localResourceId: "lr_" + String(which).repeat(16), relativePath: "Essay.docx", size: 12, contentHash: "d".repeat(64), nativeFormat: "docx" }],
      })).registrations[0];
      if (!("workId" in found) || !found.workId) throw new Error("Expected the file");
      return { mountId, workId: found.workId };
    };
    return { t, add };
  }
  const place = { cloudKey: "7".repeat(64) };

  it("knows the folder by its place in the drive, whatever the user name", async () => {
    const { add } = await twoComputers();
    const first = await add(1, { ...place, cloudAccount: "a".repeat(64) });
    expect((await add(2, { ...place, cloudAccount: "a".repeat(64) })).workId).toBe(first.workId);
  });

  it("keeps apart two accounts' drives, and one path two computers happen to share", async () => {
    const accounts = await twoComputers();
    const first = await accounts.add(1, { ...place, cloudAccount: "a".repeat(64) });
    expect((await accounts.add(2, { ...place, cloudAccount: "b".repeat(64) })).workId).not.toBe(first.workId);
    const paths = await twoComputers();
    const here = await paths.add(1, { rootKey: "e".repeat(64), doubleSyncRisk: false });
    expect((await paths.add(2, { rootKey: "e".repeat(64), doubleSyncRisk: false })).workId).not.toBe(here.workId);
  });

  it("makes one of two folders brought in before their Bridges could tell", async () => {
    vi.useFakeTimers();
    try {
      const { t, add } = await twoComputers();
      const first = await add(1, {});
      const second = await add(2, {});
      expect(second.workId).not.toBe(first.workId);
      await add(1, place);
      await add(2, place);
      await t.finishAllScheduledFunctions(pumpTimers());
      const [one, two] = await t.run((ctx) => Promise.all([ctx.db.get(first.mountId), ctx.db.get(second.mountId)]));
      expect(two?.rootOrgNodeId).toBe(one?.rootOrgNodeId);
      const locals = await t.run((ctx) => ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", first.workId).eq("kind", "local")).collect());
      expect(locals).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a synced folder's rule for new files", () => {
  it("keeps new files out when off, still takes a file picked inside, and follows the account again", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential, rootLabel: "School", grantId: "grant_ab12", rootKey: "9".repeat(64), scanId: crypto.randomUUID(), fileCount: 2, doubleSyncRisk: false, ownerLockPaths: [],
    });
    const clerkId = await t.run(async (ctx) => (await ctx.db.get(fixture.accountId))!.clerkId);
    const me = t.withIdentity({ subject: clerkId, email: "bridge-batch@example.test", emailVerified: true });
    const file = (n: number, relativePath: string) => ({ localResourceId: "lr_" + String(n).repeat(16), relativePath, size: 12, contentHash: String(n).repeat(64), nativeFormat: "docx" });

    // With no choice made anywhere, a new file comes in by itself.
    const auto = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file(1, "Essay.docx")] });
    expect(auto.registrations[0]).toHaveProperty("workId");

    await me.mutation(api.syncPolicy.setFolderNewFiles, { mountId, newFiles: "off", idempotencyKey: "rule-off" });
    expect(await me.query(api.syncPolicy.effective, { mountId })).toMatchObject({ discovery: "explicit", source: { kind: "mount" } });
    const held = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file(2, "Notes.docx")] });
    expect(held.registrations[0]).not.toHaveProperty("workId");

    // Picking the file inside the folder brings it in without changing the folder.
    const picked = await me.mutation(api.bridgeSync.pickWithinFolders, { items: [{ grantId: "grant_ab12", relativePath: "Notes.docx" }] });
    expect(picked.results[0]).toMatchObject({ state: "approved" });
    const taken = await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file(2, "Notes.docx")] });
    expect(taken.registrations[0]).toHaveProperty("workId");
    expect(await me.query(api.syncPolicy.effective, { mountId })).toMatchObject({ discovery: "explicit" });
    expect(await t.run((ctx) => ctx.db.query("syncDiscoveryRequests").collect())).toHaveLength(0);

    await me.mutation(api.syncPolicy.setFolderNewFiles, { mountId, newFiles: "follow", idempotencyKey: "rule-follow" });
    expect((await me.query(api.syncPolicy.effective, { mountId }))?.source.kind).toBe("default");
    // Replaying a change does nothing twice.
    expect(await me.mutation(api.syncPolicy.setFolderNewFiles, { mountId, newFiles: "follow", idempotencyKey: "rule-follow" })).toMatchObject({ changed: false });
  });
});

describe("folders inside a synced folder", () => {
  const file = (n: number, relativePath: string) => ({ localResourceId: "lr_" + String(n).repeat(16), relativePath, size: 12, contentHash: String(n).repeat(64), nativeFormat: "docx" });
  const folder = (rootLabel: string, grantId: string, rootKey: string) => ({
    credential, rootLabel, grantId, rootKey: rootKey.repeat(64), scanId: crypto.randomUUID(), fileCount: 2, doubleSyncRisk: false, ownerLockPaths: [],
  });
  const asOwner = async (t: ReturnType<typeof setupTest>, accountId: Id<"accounts">) => {
    const clerkId = await t.run(async (ctx) => (await ctx.db.get(accountId))!.clerkId);
    return t.withIdentity({ subject: clerkId, email: "bridge-batch@example.test", emailVerified: true });
  };
  const nodeOf = (t: ReturnType<typeof setupTest>, accountId: Id<"accounts">, workId: Id<"spectraArtifacts">) =>
    t.run((ctx) => ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", accountId).eq("kind", "work").eq("sourceId", String(workId))).collect());

  it("shows in a workspace as that same folder, and new files follow it when it is moved or renamed", async () => {
    const t = setupTest();
    const { accountId } = await seedBridge(t);
    const me = await asOwner(t, accountId);
    const mountId = await t.mutation(api.bridgeSync.registerMount, folder("School", "grant_ab12", "9"));
    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file(1, "Labs/Unit 1/Essay.docx")] });

    const [labs] = await me.query(api.bridge.syncedNodes, { items: [{ grantId: "grant_ab12", relativePath: "Labs" }] });
    expect(labs).toMatchObject({ name: "Labs" });
    const place = await me.mutation(api.orgTree.createFolder, { name: "Project", parentId: null });
    const placeId = place.nodeId;
    await me.mutation(api.orgTree.createReference, { targetNodeId: labs!.nodeId, parentId: placeId });
    await me.mutation(api.orgTree.createReference, { targetNodeId: labs!.nodeId, parentId: placeId });
    const links = await t.run((ctx) => ctx.db.query("orgNodes").filter((q) => q.eq(q.field("kind"), "link")).collect());
    expect(links.map((link) => link.sourceId)).toEqual([labs!.nodeId]);

    await me.mutation(api.orgTree.move, { nodeIds: [labs!.nodeId], parentId: placeId });
    await me.mutation(api.orgTree.rename, { nodeId: labs!.nodeId, name: "Experiments" });
    const next = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file(2, "Labs/Notes.docx"), file(3, "Labs/Unit 1/More.docx")] })).registrations;
    const [notes] = await nodeOf(t, accountId, next[0]!.workId!);
    expect(notes!.parentId).toBe(labs!.nodeId);
    const folders = await t.run((ctx) => ctx.db.query("orgNodes").filter((q) => q.eq(q.field("kind"), "folder")).collect());
    expect(folders.map((node) => node.name).sort()).toEqual(["Experiments", "Mounted", "Project", "School", "Unit 1"]);
    expect((await me.query(api.bridge.syncedNodes, { items: [{ grantId: "grant_ab12", relativePath: "Labs/Unit 1" }] }))[0]).toMatchObject({ name: "Unit 1" });
  });

  it("keeps one folder and one artifact per file when a larger folder takes a smaller one over", async () => {
    const t = setupTest();
    const { accountId } = await seedBridge(t);
    const small = await t.mutation(api.bridgeSync.registerMount, folder("Labs", "grant_aa11", "8"));
    const first = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: small, resources: [file(1, "Essay.docx"), file(2, "Unit 1/Plan.docx")] })).registrations;
    const root = await t.run(async (ctx) => (await ctx.db.get(small))!.rootOrgNodeId!);

    const large = await t.mutation(api.bridgeSync.registerMount, folder("School", "grant_bb22", "7"));
    const again = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId: large, resources: [file(1, "Labs/Essay.docx"), file(2, "Labs/Unit 1/Plan.docx"), file(3, "Labs/Unit 1/New.docx")] })).registrations;
    expect(again.slice(0, 2).map((row) => row.workId)).toEqual(first.map((row) => row.workId));
    const largeRoot = await t.run(async (ctx) => (await ctx.db.get(large))!.rootOrgNodeId!);
    const rootNow = await t.run((ctx) => ctx.db.get(root));
    expect(rootNow).toMatchObject({ parentId: largeRoot, bridgeFolder: { mountId: large, path: "Labs" } });
    const folders = await t.run((ctx) => ctx.db.query("orgNodes").filter((q) => q.eq(q.field("kind"), "folder")).collect());
    expect(folders.map((node) => node.name).sort()).toEqual(["Labs", "Mounted", "School", "Unit 1"]);
    for (const row of again) expect(await nodeOf(t, accountId, row.workId!)).toHaveLength(1);
    expect((await t.run((ctx) => ctx.db.get(small)))!.state).toBe("revoked");
  });

  it("brings in a folder chosen inside one that leaves new files out", async () => {
    const t = setupTest();
    const { accountId } = await seedBridge(t);
    const me = await asOwner(t, accountId);
    const mountId = await t.mutation(api.bridgeSync.registerMount, folder("School", "grant_ab12", "9"));
    await me.mutation(api.syncPolicy.setFolderNewFiles, { mountId, newFiles: "off", idempotencyKey: "rule-off" });
    const picked = await me.mutation(api.bridgeSync.pickWithinFolders, { items: [{ grantId: "grant_ab12", relativePath: "Labs", folder: true }] });
    expect(picked.rescan).toEqual(["grant_ab12"]);
    const page = (await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file(1, "Labs/Unit 1/Essay.docx"), file(2, "Other/Essay.docx")] })).registrations;
    expect(page[0]).toHaveProperty("workId");
    expect(page[1]).toMatchObject({ skipped: true, reason: "explicit-only" });
  });
});

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

async function seedBridge(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Bridge Batch School",
      slug: `bridge-batch-${crypto.randomUUID()}`,
      verifiedDomains: [],
      status: "active",
      timezone: "Europe/Madrid",
      policyVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: `clerk_bridge_batch_${crypto.randomUUID()}`,
      email: "bridge-batch@example.test",
      emailVerified: true,
      name: "Bridge Batch",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", {
      accountId,
      schoolId,
      role: "student",
      status: "active",
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const credentialHash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential))),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const deviceId = await ctx.db.insert("bridgeDevices", {
      accountId,
      name: "Batch Bridge",
      platform: "windows",
      credentialHash,
      protocolVersion: "1",
      appVersion: "1",
      pairedAt: now,
      lastSeenAt: now,
      state: "active",
    });
    const rootOrgNodeId = await ctx.db.insert("orgNodes", {
      accountId,
      schoolId,
      parentId: null,
      kind: "folder",
      name: "Mounted",
      orderKey: "a",
      createdAt: now,
      updatedAt: now,
    });
    const mountId = await ctx.db.insert("bridgeMounts", {
      accountId,
      deviceId,
      rootLabel: "Mounted",
      grantId: "grant_deadbeef",
      rootKey: "a".repeat(64),
      rootOrgNodeId,
      state: "active",
      fileCount: 2,
      doubleSyncRisk: false,
      lastScanId: crypto.randomUUID(),
      lastScanAt: now,
      createdAt: now,
      updatedAt: now,
    });
    return { accountId, schoolId, deviceId, mountId };
  });
}

async function seedDeletedWrite(t: ReturnType<typeof convexTest>, state: "pending" | "claimed") {
  const fixture = await seedBridge(t);
  const discovery = await t.mutation(api.bridgeSync.discoverResourcesPage, {
    credential,
    mountId: fixture.mountId,
    resources: [{
      localResourceId: `lr_${state === "pending" ? "f".repeat(16) : "e".repeat(16)}`,
      relativePath: "Deleted/Essay.docx",
      size: 42,
      contentHash: "a".repeat(64),
      nativeFormat: "docx",
    }],
  });
  const registration = discovery.registrations[0];
  if (!("replicaId" in registration) || !registration.replicaId) throw new Error("Expected a discovered replica");
  const replicaId: Id<"workReplicas"> = registration.replicaId;
  const seeded = await t.run(async (ctx) => {
    const replica = await ctx.db.get(replicaId);
    if (!replica) throw new Error("Expected replica row");
    const now = Date.now();
    const idempotencyKey = `deleted-work-${state}-${crypto.randomUUID()}`;
    await ctx.db.patch(replica._id, {
      state: "pending",
      payloadRef: "payload-orphan",
      pendingPayloadRef: "payload-pending",
      projectionBasePayloadRef: "payload-base",
      updatedAt: now,
    });
    const operationId = await ctx.db.insert("syncOperations", {
      accountId: fixture.accountId,
      workId: replica.workId,
      replicaId: replica._id,
      idempotencyKey,
      direction: "cloud-to-local",
      actorKind: "reconciliation",
      state: "pending",
      createdAt: now,
      updatedAt: now,
    });
    const requestId = await ctx.db.insert("bridgeWriteRequests", {
      accountId: fixture.accountId,
      workId: replica.workId,
      replicaId: replica._id,
      deviceId: fixture.deviceId,
      mountId: fixture.mountId,
      localResourceId: replica.localResourceId ?? "lr_deleted-work",
      relativePath: replica.relativePath ?? "Deleted/Essay.docx",
      payloadRef: "payload-orphan",
      baseRevision: "a".repeat(64),
      targetRevision: "b".repeat(64),
      contentHash: "b".repeat(64),
      idempotencyKey,
      regionIds: [],
      partNames: [],
      state,
      ...(state === "claimed" ? { claimedAt: now, attemptCount: 1 } : { retryAt: now - 1 }),
      expiresAt: now + 60_000,
      createdAt: now,
      updatedAt: now,
    });
    await deleteArtifactRow(ctx, replica.workId);
    return { operationId, requestId, replicaId: replica._id };
  });
  return { fixture, ...seeded };
}

async function seedOfficeLockedWrite(
  t: ReturnType<typeof convexTest>,
  fixture: Awaited<ReturnType<typeof seedBridge>>,
  workId: Id<"spectraArtifacts">,
  replicaId: Id<"workReplicas">,
  state: "pending" | "claimed" = "pending",
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const retryAt = now + 60_000;
    const idempotencyKey = `office-locked-${state}-${crypto.randomUUID()}`;
    const baseRevision = "a".repeat(64);
    const targetRevision = "b".repeat(64);
    await ctx.db.patch(replicaId, {
      state: "pending",
      retryAt: state === "pending" ? retryAt : undefined,
      errorCode: "office-locked",
      errorMessage: "Waiting for Office to finish saving",
      errorAt: now,
      updatedAt: now,
    });
    const operationId = await ctx.db.insert("syncOperations", {
      accountId: fixture.accountId,
      workId,
      replicaId,
      idempotencyKey,
      direction: "cloud-to-local",
      revisionBefore: baseRevision,
      revisionAfter: targetRevision,
      state: "pending",
      actorKind: "user",
      errorCode: "office-locked",
      createdAt: now,
      updatedAt: now,
    });
    const requestId = await ctx.db.insert("bridgeWriteRequests", {
      accountId: fixture.accountId,
      workId,
      replicaId,
      deviceId: fixture.deviceId,
      mountId: fixture.mountId,
      localResourceId: "lr_eeeeeeeeeeeeeeee",
      relativePath: "Essay.docx",
      payloadRef: "office-locked-payload",
      baseRevision,
      targetRevision,
      contentHash: targetRevision,
      idempotencyKey,
      regionIds: [],
      partNames: [],
      state,
      ...(state === "pending"
        ? { retryAt, attemptCount: 7, errorCode: "office-locked" }
        : { claimedAt: now - 1_000, attemptCount: 7, claimGeneration: 1, claimToken: "office-locked-claim" }),
      expiresAt: now + 60_000,
      createdAt: now,
      updatedAt: now,
    });
    return { requestId, operationId, claimedAt: state === "claimed" ? now - 1_000 : undefined };
  });
}

describe("Bridge incremental cloud seam", () => {
  it("fails pending native writes after the artifact is deleted and releases replica payload refs", async () => {
    const t = setupTest();
    const seeded = await seedDeletedWrite(t, "pending");

    const result = await t.mutation(api.bridgeSync.claimWrite, { credential });
    expect(result).toEqual({ request: null });
    const state = await t.run(async (ctx) => ({
      request: await ctx.db.get(seeded.requestId),
      operation: await ctx.db.get(seeded.operationId),
      replica: await ctx.db.get(seeded.replicaId),
    }));
    const replica = state.replica as Doc<"workReplicas"> | null;
    expect(state.request).toMatchObject({ state: "failed", errorCode: "work-no-longer-exists" });
    expect(state.operation).toMatchObject({ state: "failed", errorCode: "work-no-longer-exists" });
    expect(state.replica).toMatchObject({
      state: "unavailable",
      unavailableReason: "work-no-longer-exists",
      errorCode: "work-no-longer-exists",
    });
    expect(replica?.payloadRef).toBeUndefined();
    expect(replica?.pendingPayloadRef).toBeUndefined();
    expect(replica?.projectionBasePayloadRef).toBeUndefined();
  });

  it("fails an in-flight native write completion after the artifact is deleted", async () => {
    const t = setupTest();
    const seeded = await seedDeletedWrite(t, "claimed");

    const result = await t.mutation(api.bridgeSync.completeWrite, {
      credential,
      requestId: seeded.requestId,
      outcome: "waiting",
    });
    expect(result).toEqual({ state: "failed" });
    const state = await t.run(async (ctx) => ({
      request: await ctx.db.get(seeded.requestId),
      operation: await ctx.db.get(seeded.operationId),
      replica: await ctx.db.get(seeded.replicaId),
    }));
    const replica = state.replica as Doc<"workReplicas"> | null;
    expect(state.request).toMatchObject({ state: "failed", errorCode: "work-no-longer-exists" });
    expect(state.operation).toMatchObject({ state: "failed", errorCode: "work-no-longer-exists" });
    expect(state.replica).toMatchObject({ state: "unavailable", unavailableReason: "work-no-longer-exists" });
    expect(replica?.payloadRef).toBeUndefined();
  });

  it("does not claim a pending native structure operation after the artifact is deleted", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const discovery = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: `lr_${"d".repeat(16)}`,
        relativePath: "Deleted/Essay.docx",
        size: 42,
        contentHash: "a".repeat(64),
        nativeFormat: "docx",
      }],
    });
    const registration = discovery.registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId) throw new Error("Expected a discovered replica");
    const replicaId: Id<"workReplicas"> = registration.replicaId;
    const seeded = await t.run(async (ctx) => {
      const replica = await ctx.db.get(replicaId);
      if (!replica) throw new Error("Expected replica row");
      const now = Date.now();
      const requestId = await ctx.db.insert("bridgeFsRequests", {
        accountId: fixture.accountId,
        workId: replica.workId,
        replicaId: replica._id,
        deviceId: fixture.deviceId,
        mountId: fixture.mountId,
        localResourceId: replica.localResourceId ?? `lr_${"d".repeat(16)}`,
        direction: "spectra-to-disk",
        kind: "delete",
        sourceRelativePath: "Deleted/Essay.docx",
        idempotencyKey: `structure-deleted-${crypto.randomUUID()}`,
        state: "pending",
        explanation: "Delete the file after deleting the artifact.",
        createdAt: now,
        updatedAt: now,
      });
      await deleteArtifactRow(ctx, replica.workId);
      return { requestId, replicaId: replica._id };
    });

    const result = await t.mutation(api.bridgeStructure.claim, { credential, supportsFencing: true });
    expect(result).toEqual({ request: null });
    const state = await t.run(async (ctx) => ({
      request: await ctx.db.get(seeded.requestId),
      replica: await ctx.db.get(seeded.replicaId),
    }));
    expect(state.request).toMatchObject({ state: "failed", errorCode: "work-no-longer-exists" });
    expect(state.replica).toMatchObject({ state: "unavailable", unavailableReason: "work-no-longer-exists" });
  });

  it("isolates a malformed discovery entry while registering the rest of the page", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const result = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [
        {
          localResourceId: "lr_aaaaaaaaaaaaaaaa",
          relativePath: "Reports/Essay.docx",
          size: 42,
          contentHash: "a".repeat(64),
          nativeFormat: "docx",
        },
        {
          localResourceId: "not-a-stable-id",
          relativePath: "Reports/Broken.docx",
          size: 1,
          contentHash: "b".repeat(64),
          nativeFormat: "docx",
        },
      ],
    });

    expect(result.registrations).toHaveLength(2);
    expect(result.registrations[0]).toMatchObject({ needsPayload: true });
    expect(result.registrations[1]).toMatchObject({ skipped: true });
    const truth = await t.run(async (ctx) => ({
      works: await ctx.db.query("spectraArtifacts").collect(),
      replicas: await ctx.db.query("workReplicas").collect(),
    }));
    expect(truth.works).toHaveLength(1);
    expect(truth.replicas).toHaveLength(1);
  });

  it("preserves one artifact identity through rename and reports disappearance as unavailable", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const discovery = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: "lr_bbbbbbbbbbbbbbbb",
        relativePath: "Before/Essay.docx",
        size: 42,
        contentHash: "a".repeat(64),
        nativeFormat: "docx",
      }],
    });
    const originalRegistration = discovery.registrations[0];
    if (!("replicaId" in originalRegistration)) {
      throw new Error(`Expected resource registration, got ${originalRegistration.reason}`);
    }
    const originalReplicaId = originalRegistration.replicaId;

    const renameChange = {
      journalId: `op_${"1".repeat(32)}`,
      resourceId: "lr_bbbbbbbbbbbbbbbb",
      op: "upsert" as const,
      relativePath: "After/Essay.docx",
      previousRelativePath: "Before/Essay.docx",
      hash: "b".repeat(64),
      revisionBefore: "a".repeat(64),
      size: 43,
      nativeFormat: "docx",
    };
    const renamed = await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [renameChange],
    });
    expect(renamed.results[0]).toMatchObject({
      state: "payload-required",
      replicaId: String(originalReplicaId),
      needsPayload: true,
    });
    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [renameChange],
    });

    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"2".repeat(32)}`,
        resourceId: "lr_bbbbbbbbbbbbbbbb",
        op: "unavailable",
        relativePath: "After/Essay.docx",
      }],
    });
    const truth = await t.run(async (ctx) => ({
      works: await ctx.db.query("spectraArtifacts").collect(),
      replicas: await ctx.db.query("workReplicas").collect(),
    }));
    expect(truth.works).toHaveLength(1);
    expect(truth.works[0].status).toBe("active");
    expect(truth.replicas).toHaveLength(1);
    expect(truth.replicas[0]).toMatchObject({
      _id: originalReplicaId,
      relativePath: "After/Essay.docx",
      state: "unavailable",
      unavailableReason: "missing-on-disk",
    });

    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"3".repeat(32)}`,
        resourceId: "lr_cccccccccccccccc",
        op: "upsert",
        relativePath: "After/Essay.docx",
        hash: "c".repeat(64),
        size: 44,
        nativeFormat: "docx",
      }],
    });
    const recreated = await t.run(async (ctx) => ({
      works: await ctx.db.query("spectraArtifacts").collect(),
      replicas: await ctx.db.query("workReplicas").collect(),
    }));
    expect(recreated.works).toHaveLength(2);
    expect(recreated.replicas).toHaveLength(2);
    expect(recreated.replicas).toEqual(expect.arrayContaining([
      expect.objectContaining({
        _id: originalReplicaId,
        localResourceId: "lr_bbbbbbbbbbbbbbbb",
        state: "unavailable",
      }),
      expect.objectContaining({
        localResourceId: "lr_cccccccccccccccc",
        relativePath: "After/Essay.docx",
      }),
    ]));
  });

  it("records a writer lock without claiming the file is up to date", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const discovered = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: "lr_dddddddddddddddd",
        relativePath: "Essay.docx",
        size: 42,
        contentHash: "a".repeat(64),
        nativeFormat: "docx",
      }],
    });
    const registration = discovered.registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId) {
      throw new Error(`Expected resource registration, got ${"reason" in registration ? registration.reason : "unknown"}`);
    }
    const replicaId = registration.replicaId;
    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"4".repeat(32)}`,
        resourceId: "lr_dddddddddddddddd",
        op: "locked",
      }],
    });
    const locked = await t.run(async (ctx) => ctx.db.get(replicaId));
    expect(locked).toMatchObject({ errorCode: "office-locked" });
    expect(locked?.state).not.toBe("error");
    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"5".repeat(32)}`,
        resourceId: "lr_dddddddddddddddd",
        op: "upsert",
        relativePath: "Essay.docx",
        hash: "b".repeat(64),
        size: 44,
        nativeFormat: "docx",
      }],
    });
    const verified = await t.run(async (ctx) => ctx.db.get(replicaId));
    expect(verified?.errorCode).toBeUndefined();
  });

  it("clears a writer lock when Word finishes without a new revision", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const discovered = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: "lr_eeeeeeeeeeeeeeee",
        relativePath: "Essay.docx",
        size: 42,
        contentHash: "a".repeat(64),
        nativeFormat: "docx",
      }],
    });
    const registration = discovered.registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId || !registration.workId) {
      throw new Error(`Expected resource registration, got ${"reason" in registration ? registration.reason : "unknown"}`);
    }
    const replicaId = registration.replicaId;
    const write = await seedOfficeLockedWrite(t, fixture, registration.workId, replicaId);
    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"6".repeat(32)}`,
        resourceId: "lr_eeeeeeeeeeeeeeee",
        op: "locked",
      }],
    });
    const unlockObservedAt = Date.now();
    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"7".repeat(32)}`,
        resourceId: "lr_eeeeeeeeeeeeeeee",
        op: "unlocked",
      }],
    });
    const released = await t.run(async (ctx) => ctx.db.get(replicaId));
    expect(released?.errorCode).toBeUndefined();
    expect(released?.state).not.toBe("error");
    const requeued = await t.run(async (ctx) => ({
      request: await ctx.db.get(write.requestId),
      operation: await ctx.db.get(write.operationId),
    }));
    const measuredAt = Date.now();
    expect(requeued.request?.state).toBe("pending");
    expect(requeued.request?.errorCode).toBeUndefined();
    expect(requeued.request?.errorMessage).toBeUndefined();
    expect(requeued.request?.retryAt).toBeGreaterThanOrEqual(unlockObservedAt + 800);
    expect(requeued.request?.retryAt).toBeLessThanOrEqual(measuredAt + 1_200);
    expect(requeued.operation?.state).toBe("pending");
    expect(requeued.operation?.errorCode).toBeUndefined();
    const firstRetryAt = requeued.request?.retryAt;
    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"8".repeat(32)}`,
        resourceId: "lr_eeeeeeeeeeeeeeee",
        op: "unlocked",
      }],
    });
    const duplicateUnlock = await t.run(async (ctx) => ctx.db.get(write.requestId));
    expect(duplicateUnlock?.retryAt).toBe(firstRetryAt);
  });

  it("uses the short retry window when Office unlock races with a claimed write acknowledgement", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const discovered = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: "lr_ffffffffffffffff",
        relativePath: "Essay.docx",
        size: 42,
        contentHash: "a".repeat(64),
        nativeFormat: "docx",
      }],
    });
    const registration = discovered.registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId || !registration.workId)
      throw new Error("Expected a discovered replica");
    const write = await seedOfficeLockedWrite(t, fixture, registration.workId, registration.replicaId, "claimed");
    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"9".repeat(32)}`,
        resourceId: "lr_ffffffffffffffff",
        op: "unlocked",
      }],
    });
    const unlockedClaim = await t.run(async (ctx) => ctx.db.get(write.requestId));
    expect(unlockedClaim?.officeUnlockedAt).toBeGreaterThan(write.claimedAt ?? 0);

    await t.mutation(api.bridgeSync.completeWrite, {
      credential,
      requestId: write.requestId,
      outcome: "waiting",
      claimGeneration: 1,
      claimToken: "office-locked-claim",
      errorCode: "office-locked",
    });
    const state = await t.run(async (ctx) => ({
      request: await ctx.db.get(write.requestId),
      operation: await ctx.db.get(write.operationId),
      replica: await ctx.db.get(registration.replicaId!),
    }));
    const measuredAt = Date.now();
    expect(state.request?.state).toBe("pending");
    expect(state.request?.errorCode).toBeUndefined();
    expect(state.request?.officeUnlockedAt).toBeUndefined();
    expect(state.request?.retryAt).toBeGreaterThanOrEqual(measuredAt - 100);
    expect(state.request?.retryAt).toBeLessThanOrEqual(measuredAt + 1_200);
    expect(state.operation?.state).toBe("pending");
    expect(state.operation?.errorCode).toBeUndefined();
    expect(state.replica?.state).toBe("pending");
    expect(state.replica?.errorCode).toBeUndefined();
    expect(state.replica?.errorMessage).toBeUndefined();
  });

  it("backs a locked write off, keeps it bounded per file, and lets the unlock wake it", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const discovered = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{ localResourceId: "lr_ffffffffffffffff", relativePath: "Essay.docx", size: 42, contentHash: "a".repeat(64), nativeFormat: "docx" }],
    });
    const registration = discovered.registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId || !registration.workId) throw new Error("Expected a discovered replica");
    const write = await seedOfficeLockedWrite(t, fixture, registration.workId, registration.replicaId, "claimed");
    const locked = { credential, requestId: write.requestId, outcome: "waiting" as const, claimGeneration: 1, claimToken: "office-locked-claim", errorCode: "office-locked" };
    await t.mutation(api.bridgeSync.completeWrite, locked);
    const first = await t.run((ctx) => ctx.db.get(write.requestId));
    expect(first?.lockedTries).toBe(1);
    expect(first!.retryAt! - Date.now()).toBeGreaterThan(LOCKED_RETRY_MS[0] - 1_000);
    // A file locked all day: past the bound it only looks every six hours.
    await t.run((ctx) => ctx.db.patch(write.requestId, { state: "claimed", claimedAt: Date.now(), lockedTries: LOCKED_TRIES_PER_FILE }));
    await t.mutation(api.bridgeSync.completeWrite, locked);
    const resting = await t.run((ctx) => ctx.db.get(write.requestId));
    expect(resting!.retryAt! - Date.now()).toBeGreaterThan(LOCKED_REST_MS - 1_000);
    // Word closes: the computer reports the unlock and the write goes within a minute.
    await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{ journalId: `op_${"8".repeat(32)}`, resourceId: "lr_ffffffffffffffff", op: "unlocked" }],
    });
    const woken = await t.run((ctx) => ctx.db.get(write.requestId));
    expect(woken?.lockedTries).toBeUndefined();
    expect(woken!.retryAt! - Date.now()).toBeLessThan(UNLOCKED_WRITE_WITHIN_MS);
  });

  it("clears a stale Office lock from the operation when the native write verifies", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const discovered = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: "lr_aaaaaaaaaaaaaaaa",
        relativePath: "Essay.docx",
        size: 42,
        contentHash: "a".repeat(64),
        nativeFormat: "docx",
      }],
    });
    const registration = discovered.registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId || !registration.workId)
      throw new Error("Expected a discovered replica");
    const write = await seedOfficeLockedWrite(t, fixture, registration.workId, registration.replicaId, "claimed");

    const result = await t.mutation(api.bridgeSync.completeWrite, {
      credential,
      requestId: write.requestId,
      outcome: "verified",
      actualRevision: "b".repeat(64),
      claimGeneration: 1,
      claimToken: "office-locked-claim",
    });

    expect(result).toEqual({ state: "verified" });
    const operation = await t.run(async (ctx) => ctx.db.get(write.operationId));
    expect(operation?.state).toBe("verified");
    expect(operation?.errorCode).toBeUndefined();
  });

  it("verifies a watcher echo when the native write already converged cloud and disk", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const hash = "a".repeat(64);
    const discovered = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: "lr_eeeeeeeeeeeeeeee",
        relativePath: "Essay.docx",
        size: 42,
        contentHash: hash,
        nativeFormat: "docx",
      }],
    });
    const registration = discovered.registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId || !registration.workId)
      throw new Error("Expected a discovered replica");

    await t.run(async (ctx) => {
      const now = Date.now();
      const local = await ctx.db.get(registration.replicaId!);
      if (!local) throw new Error("Expected local replica");
      await ctx.db.patch(local._id, {
        payloadRef: "local-payload",
        state: "current",
        revision: hash,
        contentHash: hash,
        lastVerifiedAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("workReplicas", {
        accountId: fixture.accountId,
        workId: registration.workId!,
        kind: "cloud",
        nativeFormat: "docx",
        payloadRef: "cloud-payload",
        revision: hash,
        baseRevision: hash,
        contentHash: hash,
        state: "current",
        lastVerifiedAt: now,
        updatedAt: now,
      });
    });

    const result = await t.mutation(api.bridgeSync.reportChanges, {
      credential,
      mountId: fixture.mountId,
      changes: [{
        journalId: `op_${"8".repeat(32)}`,
        resourceId: "lr_eeeeeeeeeeeeeeee",
        op: "upsert",
        relativePath: "Essay.docx",
        hash,
        revisionBefore: "b".repeat(64),
        size: 42,
        nativeFormat: "docx",
      }],
    });
    expect(result.results[0]).toMatchObject({ state: "applied", needsPayload: false });

    const operations = await t.run(async (ctx) =>
      ctx.db.query("syncOperations").collect(),
    );
    expect(operations).toEqual(expect.arrayContaining([
      expect.objectContaining({
        direction: "external",
        revisionBefore: "b".repeat(64),
        revisionAfter: hash,
        actorKind: "external-edit",
        state: "verified",
      }),
    ]));

    const lateOperationId = await t.run(async (ctx) => {
      const now = Date.now();
      return ctx.db.insert("syncOperations", {
        accountId: fixture.accountId,
        workId: registration.workId!,
        replicaId: registration.replicaId!,
        idempotencyKey: `late-watcher-echo-${crypto.randomUUID()}`,
        direction: "external",
        revisionBefore: "c".repeat(64),
        revisionAfter: hash,
        state: "applied",
        actorKind: "external-edit",
        createdAt: now,
        updatedAt: now,
      });
    });

    await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: "lr_eeeeeeeeeeeeeeee",
        relativePath: "Essay.docx",
        size: 42,
        contentHash: hash,
        nativeFormat: "docx",
      }],
    });
    expect(await t.run(async (ctx) => ctx.db.get(lateOperationId))).toMatchObject({
      state: "verified",
    });

    // That pass wrote, so it was not kept; the next identical one is, and a
    // repeat is answered from it.
    const page = {
      credential,
      mountId: fixture.mountId,
      resources: [{
        localResourceId: "lr_eeeeeeeeeeeeeeee",
        relativePath: "Essay.docx",
        size: 42,
        contentHash: hash,
        nativeFormat: "docx",
      }],
    };
    const first = await t.mutation(api.bridgeSync.discoverResourcesPage, page);
    expect(await t.run(async (ctx) => ctx.db.query("bridgeDiscoveryDigests").collect())).toHaveLength(1);
    expect(await t.mutation(api.bridgeSync.discoverResourcesPage, page)).toEqual(first);
    // A changed file is a different page and is worked out afresh.
    const changed = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      ...page,
      resources: [{ ...page.resources[0], contentHash: "d".repeat(64), size: 43 }],
    });
    expect(changed.registrations[0]).toMatchObject({ workId: registration.workId, needsPayload: true });
  });
});

describe("a file deleted outside Spectra", () => {
  it("is never recreated on its own, and Put it back writes it again from Spectra's copy", async () => {
    const t = setupTest();
    const fixture = await seedBridge(t);
    const discovery = await t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential,
      mountId: fixture.mountId,
      resources: [{ localResourceId: `lr_${"c".repeat(16)}`, relativePath: "Biology/Essay.docx", size: 42, contentHash: "a".repeat(64), nativeFormat: "docx" }],
    });
    const registration = discovery.registrations[0];
    if (!("replicaId" in registration) || !registration.replicaId) throw new Error("Expected a discovered replica");
    const replicaId: Id<"workReplicas"> = registration.replicaId;
    const { workId, clerkId } = await t.run(async (ctx) => {
      const replica = (await ctx.db.get(replicaId))!;
      const now = Date.now();
      await ctx.db.patch(replica._id, { state: "current", revision: "a".repeat(64), contentHash: "a".repeat(64) });
      const cloud = await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud")).unique();
      const cloudFields = { state: "current" as const, payloadRef: "payload-cloud", contentHash: "a".repeat(64), revision: "a".repeat(64), updatedAt: now };
      if (cloud) await ctx.db.patch(cloud._id, cloudFields);
      else await ctx.db.insert("workReplicas", { accountId: fixture.accountId, workId: replica.workId, kind: "cloud", nativeFormat: "docx", ...cloudFields });
      const account = (await ctx.db.get(fixture.accountId))!;
      return { workId: replica.workId, clerkId: account.clerkId };
    });
    await t.mutation(api.bridgeSync.reportMissingResources, { credential, mountId: fixture.mountId, localResourceIds: [`lr_${"c".repeat(16)}`] });
    const writesFor = () => t.run((ctx) => ctx.db.query("bridgeWriteRequests").collect());
    expect(await t.run((ctx) => ctx.db.get(replicaId))).toMatchObject({ state: "unavailable", unavailableReason: "missing-on-disk" });
    expect(await writesFor()).toHaveLength(0);

    const me = t.withIdentity({ subject: clerkId, email: "bridge-batch@example.test", emailVerified: true });
    expect(await me.mutation(api.bridgeSync.putBackFile, { workId })).toEqual({ putBack: 1 });
    expect(await t.run((ctx) => ctx.db.get(replicaId))).toMatchObject({ state: "pending", unavailableReason: "restoring-from-cloud" });
    const writes = await writesFor();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ relativePath: "Biology/Essay.docx", payloadRef: "payload-cloud", state: "pending" });
    // Bridge creates a missing file only for a `new:` base; the old bytes' hash would be refused (F22).
    expect(writes[0]!.baseRevision).toMatch(/^new:restore:/);
    expect((await t.run((ctx) => ctx.db.get(replicaId)))?.revision).toBe(writes[0]!.baseRevision);
    // Asking twice queues nothing more.
    await expect(me.mutation(api.bridgeSync.putBackFile, { workId })).rejects.toThrow("FILE_NOT_MISSING");
    expect(await writesFor()).toHaveLength(1);
    // Written back, then deleted again: putting it back is a fresh write, not the first one's receipt.
    await t.run(async (ctx) => {
      await ctx.db.patch(writes[0]!._id, { state: "verified" });
      await ctx.db.patch(replicaId, { state: "unavailable", unavailableReason: "missing-on-disk", revision: "a".repeat(64), updatedAt: Date.now() + 1000 });
    });
    expect(await me.mutation(api.bridgeSync.putBackFile, { workId })).toEqual({ putBack: 1 });
    const again = await writesFor();
    expect(again).toHaveLength(2);
    expect(again[1]!.baseRevision).not.toBe(writes[0]!.baseRevision);
  });
});
