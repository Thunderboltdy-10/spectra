/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { observeDatabase } from "../scripts/perf-read-ledger";
import { moveNode } from "./orgTreeShared";
import { recordAnswer } from "./syncDecisions";
import { policyForChoice, SOURCE_RETRY_MS } from "../shared/sync-protocol";
import { report } from "./bridgeFolders";
import { UNANSWERED_CLAIMS_LIMIT } from "./bridgeStructure";

const modules = import.meta.glob("./**/*.ts");
const credential = "bridge-folder-test-credential-000000001";

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

type T = ReturnType<typeof setupTest>;

async function seed(t: T, choice: "sync-folder" | null = "sync-folder") {
  const fixture = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Folder School", slug: `folder-${crypto.randomUUID()}`, verifiedDomains: [], status: "active",
      timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: `clerk_folder_${crypto.randomUUID()}`, email: "folders@example.test", emailVerified: true,
      name: "Folders", status: "active", createdAt: now, updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const credentialHash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential))),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const deviceId = await ctx.db.insert("bridgeDevices", {
      accountId, name: "Ana's laptop", platform: "windows", credentialHash, protocolVersion: "1", appVersion: "1",
      pairedAt: now, lastSeenAt: now, state: "active",
    });
    return { accountId, schoolId, deviceId };
  });
  const mountId = await t.mutation(api.bridgeSync.registerMount, {
    credential, rootLabel: "School", grantId: "grant_5c001", rootKey: "5".repeat(64),
    scanId: crypto.randomUUID(), fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [],
  });
  if (choice)
    await t.run((ctx) => ctx.db.insert("syncPolicies", {
      accountId: fixture.accountId, scopeKind: "mount", scopeId: String(mountId), ...policyForChoice(choice), createdAt: Date.now(), updatedAt: Date.now(),
    }));
  const account = await t.run((ctx) => ctx.db.get(fixture.accountId));
  const asUser = t.withIdentity({ subject: account!.clerkId, email: account!.email, emailVerified: true });
  const rootId = (await t.run((ctx) => ctx.db.get(mountId)))!.rootOrgNodeId!;
  return { ...fixture, mountId, asUser, rootId };
}

const file = (path: string, key: string) => ({ localResourceId: "lr_" + key.repeat(16), relativePath: path, size: 12, contentHash: key.repeat(64), nativeFormat: "docx" });

async function stampedAt(t: T, mountId: Id<"bridgeMounts">, path: string) {
  return t.run(async (ctx) => (await ctx.db.query("orgNodes").withIndex("by_bridge_folder", (q) => q.eq("bridgeFolder.mountId", mountId).eq("bridgeFolder.path", path)).collect())
    .filter((node) => node.deletedAt === undefined));
}

describe("a folder renamed or moved on the computer", () => {
  it("is the same Library folder, with its files and its place", async () => {
    const t = setupTest();
    const { mountId } = await seed(t);
    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file("Labs/Titration.docx", "a")] });
    await t.mutation(api.bridgeFolders.report, { credential, mountId, folders: [{ path: "Labs", folderId: "dir_1" }], complete: true });
    const [labs] = await stampedAt(t, mountId, "Labs");
    expect(labs?.bridgeFolder?.fsId).toBe("dir_1");

    const renamed = await t.mutation(api.bridgeFolders.report, { credential, mountId, folders: [{ path: "Lab work", folderId: "dir_1" }], complete: true });
    expect(renamed).toMatchObject({ renamed: 1, made: 0, trashed: 0 });
    const after = await t.run((ctx) => ctx.db.get(labs!._id));
    expect(after).toMatchObject({ name: "Lab work", bridgeFolder: { path: "Lab work", fsId: "dir_1" } });
    expect(after?.deletedAt).toBeUndefined();
    // The file's path follows at once, and its next report changes nothing.
    const replica = await t.run(async (ctx) => (await ctx.db.query("workReplicas").withIndex("by_mount", (q) => q.eq("mountId", mountId)).collect())[0]!);
    expect(replica.relativePath).toBe("Lab work/Titration.docx");
    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file("Lab work/Titration.docx", "a")] });
    expect(await stampedAt(t, mountId, "Lab work")).toHaveLength(1);
    const folders = await t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).filter((node) => node.kind === "folder" && node.deletedAt === undefined && node.name.startsWith("Lab")));
    expect(folders.map((node) => node._id)).toEqual([labs!._id]);
  });

  it("moves into a new parent unless the person put it somewhere else", async () => {
    const t = setupTest();
    const { mountId, accountId, schoolId } = await seed(t);
    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file("Labs/A.docx", "a"), file("Notes/B.docx", "b")] });
    await t.mutation(api.bridgeFolders.report, { credential, mountId, folders: [{ path: "Labs", folderId: "dir_1" }, { path: "Notes", folderId: "dir_2" }], complete: true });
    const [labs] = await stampedAt(t, mountId, "Labs");
    const [notes] = await stampedAt(t, mountId, "Notes");
    // Notes was reorganised in Spectra: into a folder of the person's own.
    const own = await t.run(async (ctx: MutationCtx) => {
      const id = await ctx.db.insert("orgNodes", { accountId, schoolId, parentId: null, kind: "folder", name: "Mine", orderKey: "z", createdAt: Date.now(), updatedAt: Date.now() });
      await moveNode(ctx, (await ctx.db.get(notes!._id))!, { parentId: id });
      return id;
    });
    await t.mutation(api.bridgeFolders.report, {
      credential, mountId, complete: true,
      folders: [{ path: "Year 2", folderId: "dir_3" }, { path: "Year 2/Labs", folderId: "dir_1" }, { path: "Year 2/Notes", folderId: "dir_2" }],
    });
    const [year2] = await stampedAt(t, mountId, "Year 2");
    expect((await t.run((ctx) => ctx.db.get(labs!._id)))?.parentId).toBe(year2!._id);
    const notesNow = await t.run((ctx) => ctx.db.get(notes!._id));
    expect(notesNow).toMatchObject({ parentId: own, bridgeFolder: { path: "Year 2/Notes" } });
  });

  it("goes to Spectra's Trash only once it is gone and empty", async () => {
    const t = setupTest();
    const { mountId } = await seed(t);
    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file("Full/A.docx", "a")] });
    await t.mutation(api.bridgeFolders.report, { credential, mountId, folders: [{ path: "Full", folderId: "dir_1" }, { path: "Empty", folderId: "dir_2" }], complete: true });
    const [empty] = await stampedAt(t, mountId, "Empty");
    expect(empty?.bridgeFolder?.fsId).toBe("dir_2");
    // An incomplete walk says nothing about what it didn't see.
    expect(await t.mutation(api.bridgeFolders.report, { credential, mountId, folders: [], complete: false })).toMatchObject({ trashed: 0 });
    const gone = await t.mutation(api.bridgeFolders.report, { credential, mountId, folders: [], complete: true });
    expect(gone).toMatchObject({ trashed: 1, again: true });
    expect((await t.run((ctx) => ctx.db.get(empty!._id)))?.deletedAt).toBeDefined();
    expect(await stampedAt(t, mountId, "Full")).toHaveLength(1);
  });

  it("reads only the synced folder's own folders", async () => {
    const t = setupTest();
    const { mountId } = await seed(t);
    const folders = Array.from({ length: 40 }, (_, index) => ({ path: `F${index}`, folderId: `dir_${index}` }));
    await t.mutation(api.bridgeFolders.report, { credential, mountId, folders, complete: true });
    const reads = await t.run(async (ctx) => {
      const observed = observeDatabase(ctx.db);
      const handler = Reflect.get(report, "_handler") as (ctx: MutationCtx, args: unknown) => Promise<unknown>;
      await handler({ ...ctx, db: observed.db }, { credential, mountId, folders, complete: true });
      return observed.snapshot().reads;
    });
    const orgReads = reads.filter((read) => read.table === "orgNodes");
    expect(new Set(orgReads.map((read) => read.index))).toEqual(new Set(["by_bridge_folder"]));
    expect(reads.length).toBeLessThan(30);
  });
});

describe("a folder changed in the Library", () => {
  it("makes a name the computer refuses safe on disk, and keeps Spectra's own", async () => {
    const t = setupTest();
    const { mountId, asUser, rootId } = await seed(t);
    const { nodeId } = await asUser.mutation(api.orgTree.createFolder, { name: "Plans draft.", parentId: rootId });
    const claimed = await t.mutation(api.bridgeFolders.claim, { credential });
    expect(claimed.op).toMatchObject({ kind: "create", path: "Plans draft" });
    await t.mutation(api.bridgeFolders.complete, { credential, opId: claimed.op!.opId, claimToken: claimed.op!.claimToken, outcome: "done", actualPath: "Plans draft", folderId: "dir_7" });
    await t.mutation(api.bridgeFolders.report, { credential, mountId, folders: [{ path: "Plans draft", folderId: "dir_7" }], complete: false });
    expect((await t.run((ctx) => ctx.db.get(nodeId)))?.name).toBe("Plans draft.");
  });

  it("is made, renamed and moved on the computer, and keeps its identity there", async () => {
    const t = setupTest();
    const { mountId, asUser, rootId } = await seed(t);
    const { nodeId } = await asUser.mutation(api.orgTree.createFolder, { name: "Physics", parentId: rootId });
    const claimed = await t.mutation(api.bridgeFolders.claim, { credential });
    expect(claimed.op).toMatchObject({ kind: "create", path: "Physics", grantId: "grant_5c001" });
    await t.mutation(api.bridgeFolders.complete, { credential, opId: claimed.op!.opId, claimToken: claimed.op!.claimToken, outcome: "done", actualPath: "Physics", folderId: "dir_9" });
    expect((await t.run((ctx) => ctx.db.get(nodeId)))?.bridgeFolder).toMatchObject({ path: "Physics", fsId: "dir_9" });

    const { nodeId: unitId } = await asUser.mutation(api.orgTree.createFolder, { name: "Unit 1", parentId: rootId });
    await asUser.mutation(api.orgTree.rename, { nodeId, name: "Physics HL" });
    await asUser.mutation(api.orgTree.move, { nodeIds: [nodeId], parentId: unitId });
    const ops = await t.run((ctx) => ctx.db.query("bridgeFolderOps").collect());
    expect(ops.filter((op) => op.nodeId === nodeId).map((op) => [op.kind, op.path, op.targetPath, op.state])).toEqual([
      ["create", "Physics", undefined, "done"],
      ["rename", "Physics", "Physics HL", "pending"],
      ["move", "Physics", "Unit 1/Physics", "pending"],
    ]);
    // The computer renamed it; its own report says so before the answer does.
    await t.mutation(api.bridgeFolders.report, { credential, mountId, folders: [{ path: "Physics HL", folderId: "dir_9" }], complete: false });
    const node = await t.run((ctx) => ctx.db.get(nodeId));
    expect(node).toMatchObject({ name: "Physics HL", parentId: unitId, bridgeFolder: { path: "Physics HL", fsId: "dir_9" } });
  });

  it("asks before the first folder delete, then follows the answer; restoring brings it back", async () => {
    const t = setupTest();
    const { mountId, asUser, rootId, accountId } = await seed(t);
    await t.mutation(api.bridgeSync.discoverResourcesPage, { credential, mountId, resources: [file("Old/A.docx", "a"), file("Older/B.docx", "b")] });
    const [old] = await stampedAt(t, mountId, "Old");
    const [older] = await stampedAt(t, mountId, "Older");
    await asUser.mutation(api.orgTree.trash, { nodeIds: [old!._id] });
    const asked = await asUser.query(api.syncSettings.questions, {});
    expect(asked).toMatchObject([{ operation: "delete", first: "Old", where: "Ana's laptop" }]);
    await asUser.mutation(api.syncSettings.answerQuestion, { mountId, question: { operation: "delete", answer: "both" }, idempotencyKey: "q1" });
    expect((await t.run((ctx) => ctx.db.query("bridgeFolderOps").collect())).map((op) => [op.kind, op.state])).toEqual([["trash", "pending"]]);

    await asUser.mutation(api.orgTree.trash, { nodeIds: [older!._id] });
    const trash = (await t.run((ctx) => ctx.db.query("bridgeFolderOps").collect())).find((op) => op.nodeId === older!._id)!;
    expect(trash.state).toBe("pending");
    const claimed = await t.mutation(api.bridgeFolders.claim, { credential });
    const next = await t.mutation(api.bridgeFolders.claim, { credential });
    for (const op of [claimed.op!, next.op!]) await t.mutation(api.bridgeFolders.complete, { credential, opId: op.opId, claimToken: op.claimToken, outcome: "done" });
    await asUser.mutation(api.orgTree.restore, { nodeIds: [older!._id] });
    const back = (await t.run((ctx) => ctx.db.query("bridgeFolderOps").collect())).filter((op) => op.nodeId === older!._id).map((op) => [op.kind, op.state]);
    expect(back).toEqual([["trash", "done"], ["create", "pending"]]);
    // "Only remove it from Spectra" leaves the folder on the computer.
    await t.run((ctx) => recordAnswer(ctx, accountId, { kind: "mount", id: String(mountId) }, "delete", "spectra-only"));
    const { nodeId } = await asUser.mutation(api.orgTree.createFolder, { name: "Kept", parentId: rootId });
    await t.run(async (ctx) => {
      for (const op of await ctx.db.query("bridgeFolderOps").withIndex("by_node_state", (q) => q.eq("nodeId", nodeId).eq("state", "pending")).collect()) await ctx.db.patch(op._id, { state: "done" });
    });
    await asUser.mutation(api.orgTree.trash, { nodeIds: [nodeId] });
    expect((await t.run((ctx) => ctx.db.query("bridgeFolderOps").withIndex("by_node_state", (q) => q.eq("nodeId", nodeId)).collect())).map((op) => op.kind)).toEqual(["create"]);
  });

  it("tries again on the schedule, then waits in Needs you with a button that works", async () => {
    const t = setupTest();
    const { asUser, rootId, accountId } = await seed(t);
    await asUser.mutation(api.orgTree.createFolder, { name: "Locked", parentId: rootId });
    for (let attempt = 0; attempt <= SOURCE_RETRY_MS.length; attempt++) {
      await t.run(async (ctx) => {
        for (const op of await ctx.db.query("bridgeFolderOps").collect()) if (op.state === "pending") await ctx.db.patch(op._id, { retryAt: 0 });
      });
      const { op } = await t.mutation(api.bridgeFolders.claim, { credential });
      await t.mutation(api.bridgeFolders.complete, { credential, opId: op!.opId, claimToken: op!.claimToken, outcome: "waiting", error: "The folder is open in another app." });
    }
    const [op] = await t.run((ctx) => ctx.db.query("bridgeFolderOps").collect());
    expect(op).toMatchObject({ state: "failed", attempts: SOURCE_RETRY_MS.length + 1 });
    const needs = await asUser.query(api.needsYou.list, { limit: 5 });
    expect(needs.entries).toMatchObject([{ kind: "failed_write", title: `Couldn't make the folder "Locked" on Ana's laptop`, actions: [{ label: "Try again", settle: "retry" }, { label: "Open Connections" }] }]);
    await asUser.mutation(api.sourceDeletes.settleHeld, { needsYouId: needs.entries[0]!.id, choice: "retry" });
    expect((await t.run((ctx) => ctx.db.get(op!._id)))).toMatchObject({ state: "pending", attempts: 0 });
    expect((await asUser.query(api.needsYou.list, { limit: 5 })).entries).toEqual([]);
    expect(accountId).toBeDefined();
  });

  it("stops handing out a change the computer never answers", async () => {
    const t = setupTest();
    const { asUser, rootId } = await seed(t);
    await asUser.mutation(api.orgTree.createFolder, { name: "Breaks it", parentId: rootId });
    let taken = 0;
    for (let attempt = 0; attempt < 30; attempt++) {
      if ((await t.mutation(api.bridgeFolders.claim, { credential })).op) taken += 1;
      await t.run(async (ctx) => {
        for (const op of await ctx.db.query("bridgeFolderOps").collect()) if (op.state === "claimed") await ctx.db.patch(op._id, { claimedAt: 0 });
      });
    }
    expect(taken).toBe(UNANSWERED_CLAIMS_LIMIT);
    const needs = await asUser.query(api.needsYou.list, { limit: 5 });
    expect(needs.entries).toMatchObject([{ kind: "failed_write", actions: [{ label: "Try again", settle: "retry" }, { label: "Open Connections" }] }]);
    await asUser.mutation(api.sourceDeletes.settleHeld, { needsYouId: needs.entries[0]!.id, choice: "retry" });
    expect((await t.mutation(api.bridgeFolders.claim, { credential })).op).toMatchObject({ path: "Breaks it" });
  });

  it("leaves the computer alone when moves stay in Spectra", async () => {
    const t = setupTest();
    const { asUser, rootId, mountId, accountId } = await seed(t, null);
    await t.run((ctx) => ctx.db.insert("syncPolicies", {
      accountId, scopeKind: "mount", scopeId: String(mountId), ...policyForChoice("sync-folder"), structure: "independent", createdAt: Date.now(), updatedAt: Date.now(),
    }));
    await asUser.mutation(api.orgTree.createFolder, { name: "Loose", parentId: rootId });
    expect(await t.run((ctx) => ctx.db.query("bridgeFolderOps").collect())).toEqual([]);
  });
});

describe("a work made in or moved into a synced folder", () => {
  const make = (asUser: Awaited<ReturnType<typeof seed>>["asUser"], title: string, parentNodeId?: Id<"orgNodes">, blueprintKey: "document" | "quiz" = "document") =>
    asUser.mutation(api.spectraArtifacts.create, { blueprintKey, title, source: "manual", ...(parentNodeId ? { parentNodeId } : {}) });

  it("gets its file on the computer, in the folder it sits in, until the file is on its way", async () => {
    const t = setupTest();
    const { asUser, rootId, deviceId, mountId, accountId } = await seed(t, null);
    const { nodeId: labs } = await asUser.mutation(api.orgTree.createFolder, { name: "Labs", parentId: rootId });
    // Named otherwise in Spectra: the file still goes to the folder it stands for.
    await t.run((ctx) => ctx.db.patch(labs as Id<"orgNodes">, { name: "Lab work" }));
    const made = await make(asUser, "Titration", labs as Id<"orgNodes">);
    const loose = await make(asUser, "Field notes");
    const waiting = () => asUser.query(api.bridgeSync.waitingForDisk, { deviceId: String(deviceId) });
    expect(await waiting()).toMatchObject([{ artifactId: made.artifactId, mountId, folderPath: ["Labs"] }]);

    const node = await t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).find((row) => row.sourceId === String(loose.artifactId))!);
    await asUser.mutation(api.orgTree.move, { nodeIds: [node._id], parentId: rootId });
    expect((await waiting()).map((work) => work.artifactId)).toContain(loose.artifactId);
    // Moved out again before it was written: it stays only in Spectra.
    await asUser.mutation(api.orgTree.move, { nodeIds: [node._id], parentId: null });
    expect((await waiting()).map((work) => work.artifactId)).toEqual([made.artifactId]);

    const payloadRef = await t.run(async (ctx) => ctx.db.insert("payloadObjects", {
      accountId, storageId: await ctx.storage.store(new Blob(["Titration"])), hash: "c".repeat(64), bytes: 9, mediaType: "application/octet-stream", refCount: 1, state: "active", createdAt: Date.now(), verifiedAt: Date.now(),
    }));
    await asUser.mutation(api.replicas.createLocalReplica, {
      workId: made.artifactId as Id<"spectraArtifacts">, mountId, relativePath: "Labs/Titration.docx", payloadRef: String(payloadRef), contentHash: "c".repeat(64), nativeFormat: "docx", fidelityMap: {},
    });
    expect(await waiting()).toEqual([]);
    // Another work of the same name there gets a file of its own.
    expect(await asUser.mutation(api.replicas.createLocalReplica, {
      workId: loose.artifactId as Id<"spectraArtifacts">, mountId, relativePath: "Labs/Titration.docx", payloadRef: String(payloadRef), contentHash: "c".repeat(64), nativeFormat: "docx", fidelityMap: {},
    })).toMatchObject({ state: "pending", relativePath: "Labs/Titration (2).docx" });
    // The computer takes it, and it is still wanted when it asks again just before writing.
    const { request: claimed } = await t.mutation(api.bridgeSync.claimWrite, { credential });
    expect(claimed).toMatchObject({ relativePath: "Labs/Titration.docx" });
    expect(await t.mutation(api.bridgeSync.refreshWriteClaim, {
      credential, requestId: claimed!.requestId, claimGeneration: claimed!.claimGeneration, claimToken: claimed!.claimToken,
    })).toEqual({ valid: true });
    expect(await t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).filter((row) => row.toDiskAt !== undefined))).toEqual([]);
  });

  it("is asked for again when the computer could not write it the first time", async () => {
    const t = setupTest();
    const { asUser, rootId, deviceId, mountId, accountId } = await seed(t, null);
    const made = await make(asUser, "Osmosis", rootId);
    const workId = made.artifactId as Id<"spectraArtifacts">;
    const hash = "d".repeat(64);
    const payloadRef = await t.run(async (ctx) => {
      const id = await ctx.db.insert("payloadObjects", { accountId, storageId: await ctx.storage.store(new Blob(["Osmosis"])), hash, bytes: 7, mediaType: "application/octet-stream", refCount: 1, state: "active", createdAt: Date.now(), verifiedAt: Date.now() });
      await ctx.db.insert("workReplicas", { accountId, workId, kind: "cloud", nativeFormat: "docx", revision: hash, contentHash: hash, payloadRef: String(id), state: "current", updatedAt: Date.now() });
      return String(id);
    });
    await asUser.mutation(api.replicas.createLocalReplica, { workId, mountId, relativePath: "Osmosis.docx", payloadRef, contentHash: hash, nativeFormat: "docx", fidelityMap: {} });
    const local = () => t.run(async (ctx) => (await ctx.db.query("workReplicas").collect()).find((row) => row.kind === "local")!);
    const { request: first } = await t.mutation(api.bridgeSync.claimWrite, { credential });
    await t.mutation(api.bridgeSync.completeWrite, {
      credential, requestId: first!.requestId, claimGeneration: first!.claimGeneration, claimToken: first!.claimToken,
      outcome: "failed", errorCode: "target-unavailable", errorMessage: "grant not found",
    });
    expect(await local()).toMatchObject({ state: "error", errorCode: "target-unavailable" });

    expect(await t.mutation(internal.fileCatchUp.run, { deviceId })).toBe(1);
    expect(await local()).toMatchObject({ state: "pending", relativePath: "Osmosis.docx" });
    // Asking twice does not make two.
    expect(await t.mutation(internal.fileCatchUp.run, { deviceId })).toBe(0);
    const { request: again } = await t.mutation(api.bridgeSync.claimWrite, { credential });
    expect(again).toMatchObject({ relativePath: "Osmosis.docx", contentHash: hash });
    expect(again!.requestId).not.toBe(first!.requestId);
  });

  it("stays in Spectra when it has no file other apps open, or moves stay in Spectra", async () => {
    const t = setupTest();
    const { asUser, rootId, deviceId, mountId, accountId } = await seed(t, null);
    await make(asUser, "Unit 9", rootId, "quiz");
    await t.run((ctx) => ctx.db.insert("syncPolicies", {
      accountId, scopeKind: "mount", scopeId: String(mountId), ...policyForChoice("sync-folder"), structure: "independent", createdAt: Date.now(), updatedAt: Date.now(),
    }));
    await make(asUser, "Essay", rootId);
    expect(await asUser.query(api.bridgeSync.waitingForDisk, { deviceId: String(deviceId) })).toEqual([]);
  });
});
