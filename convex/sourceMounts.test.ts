/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { observeDatabase } from "../scripts/perf-read-ledger";
import { WALK_LEASE_MS, WALK_RETRY_MS } from "./sourceMountsShared";

/*
 * Synced folders from cloud accounts (02-sync.md): a Notion page tree or a
 * Drive folder is one Library folder whose pages keep syncing by identity, so
 * the person can reorganise it freely in Spectra.
 */

const modules = import.meta.glob("./**/*.ts");

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

const page = (n: number) => n.toString(16).padStart(32, "a");
const WORKSPACE = "notion-workspace";

async function seed(t: ReturnType<typeof setupTest>) {
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Mounts School", slug: `mounts-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const clerkId = `clerk_mounts_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "mounts@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const connectionId = await ctx.db.insert("cloudConnections", {
      accountId, provider: "notion", externalId: WORKSPACE, botId: "bot", label: "Ana's Notion", token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 },
      state: "active", lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    return { accountId, clerkId, connectionId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: "mounts@example.test", emailVerified: true });
  const begin = (rootPage = page(1)) =>
    me.mutation(api.sourceMounts.begin, { connectionId: ids.connectionId, provider: "notion", rootExternalId: rootPage, title: "Biology", followsNew: true });
  /** What the route does per page: a document in a folder, linked as part of the synced folder. */
  const bringIn = async (sourceMountId: Id<"sourceMounts">, externalId: string, title: string, parentNodeId: Id<"orgNodes">) => {
    const { artifactId } = await me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title, parentNodeId: String(parentNodeId) } as never) as { artifactId: Id<"spectraArtifacts"> };
    await me.mutation(api.cloudConnections.link, { workId: artifactId, connectionId: ids.connectionId, kind: "notion_page", externalId, externalTitle: title, sourceMountId });
    return artifactId;
  };
  const mount = (id: Id<"sourceMounts">) => t.run((ctx) => ctx.db.get(id));
  const node = (id: Id<"orgNodes">) => t.run((ctx) => ctx.db.get(id));
  return { ...ids, me, begin, bringIn, mount, node };
}

describe("a Notion page with subpages", () => {
  it("becomes one Library folder, and a second request reuses it", async () => {
    const t = setupTest();
    const world = await seed(t);
    const first = (await world.begin())!;
    expect(first.reused).toBe(false);
    expect(await world.node(first.rootNodeId)).toMatchObject({ kind: "folder", name: "Biology" });
    const again = await world.begin();
    expect(again).toMatchObject({ sourceMountId: first.sourceMountId, rootNodeId: first.rootNodeId, reused: true });
  });

  it("keeps each subfolder by identity, wherever the person moves it", async () => {
    const t = setupTest();
    const world = await seed(t);
    const { sourceMountId, rootNodeId } = (await world.begin())!;
    const cells = await world.me.mutation(api.sourceMounts.folderFor, { sourceMountId, externalId: page(2), title: "Cells", parentExternalId: page(1) });
    expect(cells.nodeId).toBeTruthy();
    expect((await world.node(cells.nodeId!))?.parentId).toBe(rootNodeId);
    const inner = await world.me.mutation(api.sourceMounts.folderFor, { sourceMountId, externalId: page(3), title: "Organelles", parentExternalId: page(2) });
    expect((await world.node(inner.nodeId!))?.parentId).toBe(cells.nodeId);

    // Moved and renamed in Spectra: the same folder still answers for that page.
    await world.me.mutation(api.orgTree.move, { nodeIds: [cells.nodeId!], parentId: null } as never);
    await world.me.mutation(api.orgTree.rename, { nodeId: cells.nodeId!, name: "Cell biology" });
    const again = await world.me.mutation(api.sourceMounts.folderFor, { sourceMountId, externalId: page(2), title: "Cells", parentExternalId: page(1) });
    expect(again.nodeId).toBe(cells.nodeId);
    expect((await world.mount(sourceMountId))?.folderCount).toBe(2);
    const row = await t.run((ctx) => ctx.db.query("syncedFolders").withIndex("by_node", (q) => q.eq("nodeId", inner.nodeId!)).unique());
    expect(row?.path).toBe("Biology/Cells/Organelles");
  });

  it("leaves a folder the person deleted deleted", async () => {
    const t = setupTest();
    const world = await seed(t);
    const { sourceMountId } = (await world.begin())!;
    const cells = await world.me.mutation(api.sourceMounts.folderFor, { sourceMountId, externalId: page(2), title: "Cells", parentExternalId: page(1) });
    await world.me.mutation(api.orgTree.trash, { nodeIds: [cells.nodeId!] } as never);
    const again = await world.me.mutation(api.sourceMounts.folderFor, { sourceMountId, externalId: page(2), title: "Cells", parentExternalId: page(1) });
    expect(again.nodeId).toBeNull();
  });

  it("counts its links, and a new subpage in Notion marks it for the next scan", async () => {
    const t = setupTest();
    const world = await seed(t);
    const { sourceMountId, rootNodeId } = (await world.begin())!;
    await world.bringIn(sourceMountId, page(1), "Biology", rootNodeId);
    await world.bringIn(sourceMountId, page(2), "Cells", rootNodeId);
    expect((await world.mount(sourceMountId))?.fileCount).toBe(2);
    const known = await world.me.query(api.sourceMounts.known, { sourceMountId });
    expect(new Set(known?.linkedText.split("\n"))).toEqual(new Set([page(1), page(2)]));

    // Marked from its start until its walk's last round, so a page that closes mid-walk leaves the rest to the next one.
    expect(await world.me.query(api.sourceMounts.waiting, {})).toEqual([expect.objectContaining({ sourceMountId, walking: false })]);
    await world.me.mutation(api.sourceMounts.finishScan, { sourceMountId, seenAt: Date.now() + 1 });
    expect(await world.me.query(api.sourceMounts.waiting, {})).toEqual([]);
    await t.mutation(internal.cloudSync.notionEvent, { type: "page.created", pageId: page(9), parentId: page(2), workspaceId: WORKSPACE, authors: [{ id: "person", type: "person" }] });
    const waiting = await world.me.query(api.sourceMounts.waiting, {});
    expect(waiting).toEqual([expect.objectContaining({ sourceMountId, rootExternalId: page(1) })]);

    await world.me.mutation(api.sourceMounts.finishScan, { sourceMountId, seenAt: Date.now() + 1 });
    expect(await world.me.query(api.sourceMounts.waiting, {})).toEqual([]);
  });

  it("doesn't follow a new subpage under a page synced on its own", async () => {
    const t = setupTest();
    const world = await seed(t);
    const { artifactId } = await world.me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Alone" } as never) as { artifactId: Id<"spectraArtifacts"> };
    await world.me.mutation(api.cloudConnections.link, { workId: artifactId, connectionId: world.connectionId, kind: "notion_page", externalId: page(5) });
    const result = await t.mutation(internal.cloudSync.notionEvent, { type: "page.created", pageId: page(9), parentId: page(5), workspaceId: WORKSPACE, authors: [] });
    expect(result.flagged).toBe(0);
  });

  it("stops following once the person deletes the synced folder", async () => {
    const t = setupTest();
    const world = await seed(t);
    const { sourceMountId, rootNodeId } = (await world.begin())!;
    await world.me.mutation(api.orgTree.trash, { nodeIds: [rootNodeId] } as never);
    const scan = await world.me.mutation(api.sourceMounts.begin, {
      connectionId: world.connectionId, provider: "notion", rootExternalId: page(1), title: "Biology", followsNew: true, onlyExisting: true,
    });
    expect(scan).toBeNull();
    expect((await world.mount(sourceMountId))?.state).toBe("stopped");
  });

  it("shows in the Library like a computer's synced folder, and goes with its connection", async () => {
    const t = setupTest();
    const world = await seed(t);
    const { sourceMountId, rootNodeId } = (await world.begin())!;
    await world.me.mutation(api.sourceMounts.folderFor, { sourceMountId, externalId: page(2), title: "Cells", parentExternalId: page(1) });
    await world.bringIn(sourceMountId, page(1), "Biology", rootNodeId);

    const list = await world.me.query(api.connections.list, {});
    expect(list.syncedRoots).toEqual([expect.objectContaining({ nodeId: String(rootNodeId), sourceKey: `cloud:${world.connectionId}` })]);
    expect(list.sources.find((source) => source.key === `cloud:${world.connectionId}`)).toMatchObject({ folders: 1, files: 1 });
    const folders = await world.me.query(api.connections.syncedFolders, {});
    expect(folders).toEqual([expect.objectContaining({ id: String(sourceMountId), kind: "notion", files: 1, folders: 1 })]);
    const source = await world.me.query(api.connections.source, { key: `cloud:${world.connectionId}` });
    expect(source?.folders).toEqual([expect.objectContaining({ nodeId: String(rootNodeId), name: "Biology", place: "Library" })]);

    await world.me.mutation(api.cloudConnections.disconnect, { connectionId: world.connectionId });
    // The connection goes once its links have had their last read.
    await t.mutation(internal.cloudSync.finishDisconnect, { connectionId: world.connectionId, force: true });
    const left = await t.run(async (ctx) => ({
      mounts: await ctx.db.query("sourceMounts").collect(),
      folders: await ctx.db.query("syncedFolders").collect(),
      root: await ctx.db.get(rootNodeId),
    }));
    // The route is kept, stopped, for 180 days: signing in to the same workspace picks it up again.
    expect(left.mounts).toEqual([expect.objectContaining({
      state: "stopped", retiredAt: expect.any(Number), formerAccount: expect.objectContaining({ provider: "notion", externalId: "notion-workspace" }),
    })]);
    expect(left.folders).toHaveLength(1);
    expect((await world.me.query(api.connections.list, {})).syncedRoots).toEqual([]);
    // The Library folder and what's in it stay: only the syncing goes.
    expect(left.root?.deletedAt).toBeUndefined();
  });
});

/** A OneDrive folder brought in whole: its walk is kept on its row (src/lib/connectors/folder-import.ts). */
async function oneDrive(t: ReturnType<typeof setupTest>) {
  const world = await seed(t);
  const connectionId = await t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("cloudConnections", {
      accountId: world.accountId, provider: "microsoft", externalId: "ms-ana", label: "ana@example.test",
      token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 }, state: "active", lastUsedAt: now, createdAt: now, updatedAt: now,
    });
  });
  const { sourceMountId, rootNodeId } = (await world.me.mutation(api.sourceMounts.begin, {
    connectionId, provider: "microsoft", rootExternalId: "ROOT!ITEM-1", title: "IBDP1", followsNew: true,
  }))!;
  await world.me.mutation(api.sourceMounts.saveWalk, { sourceMountId, state: "walk-1", startedAt: Date.now() });
  const claim = () => world.me.mutation(api.sourceMounts.claimWalk, { sourceMountId });
  const fail = () => world.me.mutation(api.sourceMounts.walkFailed, { sourceMountId, code: "REMOTE_UNAVAILABLE", state: "walk-later" });
  return { ...world, connectionId, sourceMountId, rootNodeId, claim, fail };
}

describe("a OneDrive or Drive folder's walk", () => {
  afterEach(() => vi.useRealTimers());

  it("is held by one page at a time, and lets go by itself", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
    const t = setupTest();
    const world = await oneDrive(t);
    expect(await world.me.query(api.sourceMounts.waiting, {})).toEqual([
      expect.objectContaining({ sourceMountId: world.sourceMountId, walking: true, retryAt: null, title: "IBDP1", rootNodeId: world.rootNodeId }),
    ]);
    expect(await world.claim()).toMatchObject({ state: "walk-1" });
    // Another page asks while the round runs: not its turn.
    expect(await world.claim()).toBeNull();
    // The page closed mid-round: a few minutes later the walk is free again.
    vi.setSystemTime(Date.now() + WALK_LEASE_MS + 1);
    expect(await world.claim()).toMatchObject({ state: "walk-1" });
  });

  it("waits longer after each failed round and stops at the sixth in a row", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
    const t = setupTest();
    const world = await oneDrive(t);
    for (const delay of WALK_RETRY_MS) {
      expect(await world.claim()).not.toBeNull();
      const failed = await world.fail();
      expect(failed).toEqual({ stopped: false, retryAt: Date.now() + delay });
      // Not before its time, whoever asks.
      expect(await world.claim()).toBeNull();
      vi.setSystemTime(failed.retryAt!);
    }
    // The round that failed kept where it got to.
    expect(await world.claim()).toMatchObject({ state: "walk-later" });
    expect(await world.fail()).toEqual({ stopped: true, retryAt: null });
    expect(await world.mount(world.sourceMountId)).toMatchObject({ walkError: "REMOTE_UNAVAILABLE" });
    expect((await world.mount(world.sourceMountId))?.walk).toBeUndefined();
    expect(await world.me.query(api.sourceMounts.waiting, {})).toEqual([]);
    expect(await world.claim()).toBeNull();
  });

  it("a round that goes through starts the count again, and the last one is a scan with what stayed out", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
    const t = setupTest();
    const world = await oneDrive(t);
    await world.fail();
    await world.fail();
    await world.me.mutation(api.sourceMounts.saveWalk, { sourceMountId: world.sourceMountId, state: "walk-2", startedAt: Date.now() });
    expect((await world.mount(world.sourceMountId))?.walk).toMatchObject({ state: "walk-2", failures: 0 });
    expect((await world.mount(world.sourceMountId))?.walk?.retryAt).toBeUndefined();
    await world.me.mutation(api.sourceMounts.saveWalk, { sourceMountId: world.sourceMountId, note: "1 file of other kinds stayed out.", startedAt: Date.now() });
    const done = await world.mount(world.sourceMountId);
    expect(done?.walk).toBeUndefined();
    expect(done).toMatchObject({ walkNote: "1 file of other kinds stayed out.", lastScanAt: Date.now() });
    // Done adding: what is left is the quiet look for new files.
    expect(await world.me.query(api.sourceMounts.waiting, {})).toEqual([expect.objectContaining({ walking: false, rescan: false, retryAt: null })]);
  });

  it("a PDF it brought in is counted once and passed over next time", async () => {
    const t = setupTest();
    const world = await oneDrive(t);
    const { artifactId } = await world.me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Cells.pdf", parentNodeId: String(world.rootNodeId) } as never) as { artifactId: Id<"spectraArtifacts"> };
    for (let i = 0; i < 2; i += 1)
      await world.me.mutation(api.sourceMounts.rememberResource, { sourceMountId: world.sourceMountId, externalId: "ROOT!PDF-1", workId: artifactId, version: "etag-1" });
    expect((await world.mount(world.sourceMountId))?.fileCount).toBe(1);
    const known = await world.me.query(api.sourceMounts.known, { sourceMountId: world.sourceMountId });
    expect(known?.linkedText).toBe("ROOT!PDF-1");
    expect(known?.marksText).toBe("ROOT!PDF-1\tetag-1");
  });

  it("still knows what it has when a folder holds more pictures than an answer has room for fields", async () => {
    const t = setupTest();
    const world = await oneDrive(t);
    const { artifactId } = await world.me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Cells.pdf", parentNodeId: String(world.rootNodeId) } as never) as { artifactId: Id<"spectraArtifacts"> };
    await t.run(async (ctx) => {
      const mount = (await ctx.db.get(world.sourceMountId))!;
      for (let i = 0; i < 1_200; i += 1)
        await ctx.db.insert("sourceResources", { accountId: mount.accountId, sourceMountId: mount._id, externalId: `ROOT!PIC-${i}`, workId: artifactId, version: `v${i}`, createdAt: 1 });
    });
    const known = await world.me.query(api.sourceMounts.known, { sourceMountId: world.sourceMountId });
    expect(known?.marksText.split("\n")).toHaveLength(1_200);
    // Nothing in the answer is an object with a field per file.
    expect(Object.keys(known ?? {}).length).toBeLessThan(20);
  });

  it("waits while its account is signed out", async () => {
    const t = setupTest();
    const world = await oneDrive(t);
    await t.run((ctx) => ctx.db.patch(world.connectionId, { state: "revoked" }));
    expect(await world.me.query(api.sourceMounts.waiting, {})).toEqual([]);
  });
});

describe("new files in a synced folder", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-07T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  const settled = async () => {
    const t = setupTest();
    const world = await oneDrive(t);
    await world.me.mutation(api.sourceMounts.saveWalk, { sourceMountId: world.sourceMountId, startedAt: Date.now(), taken: 0 });
    const tell = (changes: Array<{ fileId: string; version?: string; mark?: string; parentId?: string }>) =>
      t.mutation(internal.cloudSync.flagChanges, { connectionId: world.connectionId, pageToken: "next", changes });
    const queued = async () => {
      const state = (await world.mount(world.sourceMountId))?.walk?.state;
      return state ? (JSON.parse(state) as { queue: Array<{ id: string }> }).queue.map((folder) => folder.id) : null;
    };
    return { t, world, tell, queued };
  };

  it("a new file is looked for in its own folder, with no Spectra open; one elsewhere in the drive isn't", async () => {
    const { world, tell, queued } = await settled();
    await tell([{ fileId: "ROOT!ELSE", parentId: "ROOT!OTHER" }]);
    expect(await queued()).toBeNull();
    const sub = await world.me.mutation(api.sourceMounts.folderFor, { sourceMountId: world.sourceMountId, externalId: "ROOT!SUB", title: "Unit 1", parentExternalId: "ROOT!ITEM-1" });
    expect(sub.nodeId).toBeTruthy();
    // The folder itself, listed because something inside it moved, says nothing.
    await tell([{ fileId: "ROOT!SUB", parentId: "ROOT!ITEM-1" }]);
    expect(await queued()).toBeNull();
    await tell([{ fileId: "ROOT!NEW", version: "c1", parentId: "ROOT!SUB" }]);
    expect(await queued()).toEqual(["ROOT!SUB"]);
    expect((await world.mount(world.sourceMountId))?.walk).toMatchObject({ rescan: true, failures: 0 });
  });

  it("a PDF is fetched again only when its bytes changed", async () => {
    const { world, tell, queued } = await settled();
    const { artifactId } = await world.me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Cells.pdf", parentNodeId: String(world.rootNodeId) } as never) as { artifactId: Id<"spectraArtifacts"> };
    await world.me.mutation(api.sourceMounts.rememberResource, { sourceMountId: world.sourceMountId, externalId: "ROOT!PDF", workId: artifactId, version: "md5-1" });
    await tell([{ fileId: "ROOT!PDF", version: "8", mark: "md5-1", parentId: "ROOT!ITEM-1" }]);
    expect(await queued()).toBeNull();
    await tell([{ fileId: "ROOT!PDF", version: "9", mark: "md5-2", parentId: "ROOT!ITEM-1" }]);
    expect(await queued()).toEqual(["ROOT!ITEM-1"]);
  });

  it("something new while a walk goes on is looked for when it ends", async () => {
    const { world, tell, queued } = await settled();
    await tell([{ fileId: "ROOT!A", version: "1", parentId: "ROOT!ITEM-1" }]);
    const startedAt = Date.now();
    vi.setSystemTime(startedAt + 5_000);
    await tell([{ fileId: "ROOT!B", version: "1", parentId: "ROOT!ITEM-1" }]);
    await world.me.mutation(api.sourceMounts.saveWalk, { sourceMountId: world.sourceMountId, startedAt, taken: 1, round: true });
    expect(await queued()).toEqual(["ROOT!ITEM-1"]);
  });

  it("a pause the provider asks for is waited and never counts as a failure", async () => {
    const t = setupTest();
    const world = await oneDrive(t);
    for (let round = 0; round < 10; round += 1) {
      const paused = await world.me.mutation(api.sourceMounts.walkFailed, { sourceMountId: world.sourceMountId, code: "RATE_LIMITED:90", pauseMs: 90_000 });
      expect(paused).toEqual({ stopped: false, retryAt: Date.now() + 90_000 });
    }
    expect((await world.mount(world.sourceMountId))?.walk?.failures).toBe(0);
  });

  it("counts files as a round goes, and a folder let go of ends the round without coming back", async () => {
    const t = setupTest();
    const world = await oneDrive(t);
    await world.claim();
    const save = () => world.me.mutation(api.sourceMounts.saveWalk, {
      sourceMountId: world.sourceMountId, state: JSON.stringify({ taken: 12 }), startedAt: Date.now(), round: true, hold: true,
    });
    expect(await save()).toEqual({ going: true });
    expect((await world.mount(world.sourceMountId))?.fileCount).toBe(12);
    // Still held by this round.
    expect(await world.claim()).toBeNull();
    await t.run((ctx) => ctx.db.patch(world.sourceMountId, { walk: undefined }));
    expect(await save()).toEqual({ going: false });
    expect((await world.mount(world.sourceMountId))?.walk).toBeUndefined();
  });

  it("opening Spectra asks each drive what changed, not again within minutes", async () => {
    vi.stubEnv("SPECTRA_APP_URL", "https://spectra.example.test");
    try {
      const { world } = await settled();
      expect(await world.me.mutation(api.cloudConnections.catchUp, {})).toEqual({ asked: 1 });
      expect(await world.me.mutation(api.cloudConnections.catchUp, {})).toEqual({ asked: 0 });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("read budgets", () => {
  it("a scan's lookup reads only that synced folder's rows, through its indexes", async () => {
    const t = setupTest();
    const world = await seed(t);
    const { sourceMountId, rootNodeId } = (await world.begin())!;
    for (let n = 2; n < 6; n += 1) await world.bringIn(sourceMountId, page(n), `Page ${n}`, rootNodeId);
    await world.me.mutation(api.sourceMounts.folderFor, { sourceMountId, externalId: page(7), title: "Inner", parentExternalId: page(1) });
    // Another synced folder's rows are never read.
    const other = (await world.begin(page(40)))!;
    await world.bringIn(other.sourceMountId, page(41), "Elsewhere", other.rootNodeId);

    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const [links, folders] = await Promise.all([
        observer.db.query("cloudBindings").withIndex("by_source_mount", (q) => q.eq("sourceMountId", sourceMountId)).take(2_000),
        observer.db.query("syncedFolders").withIndex("by_mount_external", (q) => q.eq("sourceMountId", sourceMountId)).take(500),
      ]);
      return { links: links.length, folders: folders.length, snapshot: observer.snapshot() };
    });
    expect(measured).toMatchObject({ links: 4, folders: 1 });
    const rows = measured.snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0);
    expect(rows).toBe(5);
    expect(measured.snapshot.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });
});
