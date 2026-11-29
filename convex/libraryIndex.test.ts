/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { QueryCtx } from "./_generated/server";
import { changesSince, LIBRARY_INDEX_PAGE } from "./libraryIndex";
import { LIBRARY_REMOVAL_KEEP_MS } from "./libraryIndexShared";
import { nightKey } from "./sweeper";
import { observeDatabase } from "../scripts/perf-read-ledger";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "library-index", email: "index@example.test", emailVerified: true };
const handler = Reflect.get(changesSince, "_handler") as (ctx: QueryCtx, args: { since?: number; paginationOpts: { cursor: string | null; numItems: number } }) => Promise<unknown>;
const first = (since?: number) => ({ since, paginationOpts: { cursor: null, numItems: LIBRARY_INDEX_PAGE } });

async function fixture() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"]) aggregateTest.register(t, name);
  const accountId = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Index test", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const id = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Index", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId: id, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    return id;
  });
  return { t, accountId, reader: t.withIdentity(identity) };
}

describe("The Library index on the device", () => {
  it("starts over with every row when the device has no cursor", async () => {
    const { t, accountId, reader } = await fixture();
    await t.run(async (ctx) => {
      // Rows written before the stamp existed have no indexedAt and still come.
      await ctx.db.insert("orgNodes", { accountId, parentId: null, kind: "folder", name: "Old folder", orderKey: "a0", createdAt: 1, updatedAt: 1 });
    });
    await reader.mutation(api.orgTree.createFolder, { name: "Biology", parentId: "root" });
    const answer = await reader.query(api.libraryIndex.changesSince, first());
    expect(answer.reload).toBe(true);
    expect(answer.page.map((row) => row.name).sort()).toEqual(["Biology", "Old folder"]);
    expect(answer.isDone).toBe(true);
  });

  it("stamps every write, so a catch-up brings only what changed", async () => {
    const { reader } = await fixture();
    const biology = await reader.mutation(api.orgTree.createFolder, { name: "Biology", parentId: "root" });
    await reader.mutation(api.orgTree.createFolder, { name: "History", parentId: "root" });
    const before = await reader.query(api.libraryIndex.changesSince, first());
    await new Promise((resolve) => setTimeout(resolve, 5));
    await reader.mutation(api.orgTree.rename, { nodeId: biology.nodeId as never, name: "Biology HL" });
    const answer = await reader.query(api.libraryIndex.changesSince, first(before.at));
    expect(answer.reload).toBe(false);
    expect(answer.page.map((row) => row.name)).toEqual(["Biology HL"]);
  });

  it("tells the device what was removed for good", async () => {
    const { t, accountId, reader } = await fixture();
    const folder = await reader.mutation(api.orgTree.createFolder, { name: "Scratch", parentId: "root" });
    const at = Date.now() - 1;
    await reader.mutation(api.orgTree.trash, { nodeIds: [folder.nodeId as never] });
    await reader.mutation(api.orgTree.purge, { nodeIds: [folder.nodeId as never] });
    const answer = await reader.query(api.libraryIndex.changesSince, first(at));
    expect(answer.removed).toContain(String(folder.nodeId));
    const markers = await t.run((ctx) => ctx.db.query("libraryRemovals").withIndex("by_account_removed", (q) => q.eq("accountId", accountId)).collect());
    expect(markers).toHaveLength(1);
  });

  it("starts over when the cursor is older than the removal markers", async () => {
    const { reader } = await fixture();
    await reader.mutation(api.orgTree.createFolder, { name: "Biology", parentId: "root" });
    const answer = await reader.query(api.libraryIndex.changesSince, first(Date.now() - LIBRARY_REMOVAL_KEEP_MS - 60_000));
    expect(answer.reload).toBe(true);
    expect(answer.page.map((row) => row.name)).toContain("Biology");
  });

  it("refuses a cursor from another catch-up", async () => {
    const { reader } = await fixture();
    await reader.mutation(api.orgTree.createFolder, { name: "Biology", parentId: "root" });
    const page = await reader.query(api.libraryIndex.changesSince, { paginationOpts: { cursor: null, numItems: 1 } });
    await expect(
      reader.query(api.libraryIndex.changesSince, { since: Date.now() - 1_000, paginationOpts: { cursor: page.continueCursor, numItems: 1 } }),
    ).rejects.toThrow("listing changed");
  });

  it("reads one page of rows at most, whatever the Library holds", async () => {
    const { t, accountId } = await fixture();
    await t.run(async (ctx) => {
      for (let i = 0; i < LIBRARY_INDEX_PAGE + 40; i++)
        await ctx.db.insert("orgNodes", { accountId, parentId: null, kind: "folder", name: `Folder ${i}`, orderKey: String(i).padStart(4, "0"), createdAt: i, updatedAt: i, indexedAt: i + 1 });
    });
    const measured = await t.withIdentity(identity).run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const answer = (await handler({ ...ctx, db: observer.db }, first())) as { page: unknown[]; isDone: boolean };
      return { answer, reads: observer.snapshot().reads };
    });
    expect(measured.answer.page).toHaveLength(LIBRARY_INDEX_PAGE);
    expect(measured.answer.isDone).toBe(false);
    const nodes = measured.reads.filter((row) => row.table === "orgNodes").reduce((sum, row) => sum + row.documentsReturned, 0);
    expect(nodes).toBeLessThanOrEqual(LIBRARY_INDEX_PAGE);
  });

  it("forgets removal markers after 30 days", async () => {
    const { t, accountId } = await fixture();
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("libraryRemovals", { accountId, nodeId: "old", removedAt: now - LIBRARY_REMOVAL_KEEP_MS - 60_000 });
      await ctx.db.insert("libraryRemovals", { accountId, nodeId: "new", removedAt: now });
    });
    await t.mutation(internal.sweeper.pass, { task: "records", night: nightKey(now), pass: 0 });
    const left = await t.run((ctx) => ctx.db.query("libraryRemovals").collect());
    expect(left.map((row) => row.nodeId)).toEqual(["new"]);
  });
});
