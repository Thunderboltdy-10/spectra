/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { observeDatabase } from "../scripts/perf-read-ledger";

/*
 * Synced folders from cloud accounts (02-sync.md): a Notion page tree or a
 * Drive folder is one Library folder whose pages keep syncing by identity, so
 * the person can reorganise it freely in Spectra.
 */

const modules = import.meta.glob("./**/*.ts");

function setupTest() {
  const t = convexTest(schema, modules);
  aggregateTest.register(t, "orgNodeCountByType");
  aggregateTest.register(t, "orgNodeCountByWorkspace");
  aggregateTest.register(t, "orgNodeCountByParent");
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
    expect(new Set(known?.linked)).toEqual(new Set([page(1), page(2)]));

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
    expect(source?.folders).toEqual([expect.objectContaining({ nodeId: String(rootNodeId), name: "Biology", place: "General" })]);

    await world.me.mutation(api.cloudConnections.disconnect, { connectionId: world.connectionId });
    // The connection goes once its links have had their last read.
    await t.mutation(internal.cloudSync.finishDisconnect, { connectionId: world.connectionId, force: true });
    const left = await t.run(async (ctx) => ({
      mounts: await ctx.db.query("sourceMounts").collect(),
      folders: await ctx.db.query("syncedFolders").collect(),
      root: await ctx.db.get(rootNodeId),
    }));
    expect(left.mounts).toEqual([]);
    expect(left.folders).toEqual([]);
    // The Library folder and what's in it stay: only the syncing goes.
    expect(left.root?.deletedAt).toBeUndefined();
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
