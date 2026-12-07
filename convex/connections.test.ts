/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { QueryCtx } from "./_generated/server";
import { CONNECTIONS_READ, list, source } from "./connections";
import { observeDatabase } from "../scripts/perf-read-ledger";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "connections-fixture", email: "connections@example.test", emailVerified: true };
const listHandler = Reflect.get(list, "_handler") as (ctx: QueryCtx, args: object) => Promise<unknown>;
const sourceHandler = Reflect.get(source, "_handler") as (ctx: QueryCtx, args: { key: string }) => Promise<unknown>;
const TOKEN = { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 };

async function setup(options: { mounts?: number; offline?: boolean } = {}) {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const accountId = await ctx.db.insert("accounts", {
      clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Fixture",
      status: "active", createdAt: now, updatedAt: now,
    });
    const deviceId = await ctx.db.insert("bridgeDevices", {
      accountId, name: "Ana's laptop", platform: "win32", credentialHash: "hash", protocolVersion: "1", appVersion: "1",
      pairedAt: now, lastSeenAt: options.offline ? now - 60 * 60_000 : now, state: "active",
    });
    const folderId = await ctx.db.insert("orgNodes", {
      accountId, parentId: null, kind: "folder", name: "Biology", orderKey: "a0", createdAt: now, updatedAt: now,
    });
    const mountIds = [];
    for (let index = 0; index < (options.mounts ?? 1); index++) {
      mountIds.push(await ctx.db.insert("bridgeMounts", {
        accountId, deviceId, rootLabel: `Folder ${index}`, grantId: `grant_${index}`, rootOrgNodeId: folderId,
        state: "active", fileCount: 3, doubleSyncRisk: false, createdAt: now, updatedAt: now,
      }));
    }
    const notionId = await ctx.db.insert("cloudConnections", {
      accountId, provider: "notion", externalId: "ws", label: "School notes", token: TOKEN, state: "active",
      lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    return { accountId, deviceId, folderId, notionId, mountIds };
  });
  return { t, ...ids };
}

describe("Connections in one shape", () => {
  it("lists computers and accounts the same way, with synced roots", async () => {
    const { t, deviceId, folderId, notionId } = await setup();
    const result = await t.withIdentity(identity).query(api.connections.list, {});
    expect(result.sources).toEqual([
      expect.objectContaining({ key: `computer:${deviceId}`, kind: "computer", glyph: "computer", name: "Ana's laptop", state: "synced", folders: 1, files: 3 }),
      expect.objectContaining({ key: `cloud:${notionId}`, kind: "notion", glyph: "notion", name: "School notes", state: "synced" }),
    ]);
    expect(result.syncedRoots).toEqual([expect.objectContaining({ nodeId: String(folderId), state: "synced" })]);
  });

  it("a computer with a folder waiting for its next try is waiting, not in step", async () => {
    const { t, deviceId } = await setup();
    await t.run((ctx) => ctx.db.patch(deviceId, { health: { paused: false, folders: 1, problem: "folder-waiting", problemFolder: "Folder 0", reportedAt: Date.now() } }));
    const result = await t.withIdentity(identity).query(api.connections.list, {});
    expect(result.sources[0]).toMatchObject({ state: "waiting", why: "Folder 0 waits for its next try on Ana's laptop." });
  });

  it("says a computer that's off is waiting, with why", async () => {
    const { t } = await setup({ offline: true });
    const result = await t.withIdentity(identity).query(api.connections.list, {});
    expect(result.sources[0]).toMatchObject({ state: "waiting", why: expect.stringMatching(/^Ana's laptop has been off.*Its folders catch up when it's back\.$/) });
  });

  it("is someone's own", async () => {
    const { t, deviceId } = await setup();
    const other = t.withIdentity({ subject: "someone-else", email: "else@example.test", emailVerified: true });
    expect((await other.query(api.connections.list, {})).sources).toEqual([]);
    expect(await other.query(api.connections.source, { key: `computer:${deviceId}` })).toBeNull();
  });

  it("shows a computer's synced folders and where they sit", async () => {
    const { t, deviceId } = await setup();
    const view = await t.withIdentity(identity).query(api.connections.source, { key: `computer:${deviceId}` });
    expect(view).toMatchObject({ name: "Ana's laptop", manage: "/connections/computers", folders: [{ name: "Biology", place: "Library", files: 3 }] });
  });

  it("reads within its budget however many folders there are", async () => {
    const { t } = await setup({ mounts: CONNECTIONS_READ.mounts + 10 });
    const measured = await t.withIdentity(identity).run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await listHandler({ ...ctx, db: observer.db }, {});
      return observer.snapshot();
    });
    const rows = (table: string) => measured.reads.filter((row) => row.table === table).reduce((sum, row) => sum + row.documentsReturned, 0);
    expect(rows("bridgeMounts")).toBeLessThanOrEqual(CONNECTIONS_READ.mounts);
    expect(rows("bridgeDevices")).toBeLessThanOrEqual(CONNECTIONS_READ.devices);
    expect(rows("cloudConnections")).toBeLessThanOrEqual(CONNECTIONS_READ.accounts);
    expect(measured.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });

  it("an account's view says what already syncs, so the Add sheet never adds it twice", async () => {
    const { t, accountId, notionId } = await setup();
    await t.run(async (ctx) => {
      const now = Date.now();
      const workId = await ctx.db.insert("spectraArtifacts", {
        ownerAccountId: accountId, blueprintKey: "document", title: "Essay", content: {}, textIndex: "", tags: [], status: "active", createdAt: now, updatedAt: now,
      } as never);
      await ctx.db.insert("cloudBindings", {
        workId, accountId, connectionId: notionId, provider: "notion", kind: "notion_page", externalId: "a".repeat(32),
        pull: false, push: false, state: "settled", generation: 1, changedAt: now, dueAt: now, attempts: 0, createdAt: now, updatedAt: now,
      });
    });
    const view = (await t.withIdentity(identity).query(api.connections.source, { key: `cloud:${notionId}` })) as { linked: { externalId: string }[] };
    expect(view.linked.map((link) => link.externalId)).toEqual(["a".repeat(32)]);
  });

  it("a source's view stays bounded", async () => {
    const { t, deviceId } = await setup({ mounts: 5 });
    const measured = await t.withIdentity(identity).run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await sourceHandler({ ...ctx, db: observer.db }, { key: `computer:${deviceId}` });
      return observer.snapshot();
    });
    const total = measured.reads.reduce((sum, row) => sum + row.documentsReturned, 0);
    expect(total).toBeLessThan(5 * 3 + 200);
  });
});
