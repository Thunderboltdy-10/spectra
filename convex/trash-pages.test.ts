/// <reference types="vite/client" />
import { expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";

const modules = import.meta.glob("./**/*.ts");

it("reads the whole Trash page by page, and names all of it to nobody but its owner", async () => {
  const t = convexTest(schema, modules);
  const now = Date.now();
  await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    for (const name of ["ana", "ben"]) {
      const accountId = await ctx.db.insert("accounts", { clerkId: `clerk_${name}`, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    }
  });
  const signedIn = (name: string) => t.withIdentity({ subject: `clerk_${name}`, email: `${name}@example.test`, emailVerified: true });
  const ana = signedIn("ana");
  const ben = signedIn("ben");
  for (let at = 0; at < 120; at += 1) {
    const folder = await ana.mutation(api.orgTree.createFolder, { name: `Folder ${at}` });
    await ana.mutation(api.orgTree.trash, { nodeIds: [folder.nodeId] });
  }

  const names: string[] = [];
  let cursor: string | null = null;
  let first: string | null = null;
  for (;;) {
    const read: { page: { name: string }[]; isDone: boolean; continueCursor: string } = await ana.query(api.orgTree.trashPage, { paginationOpts: { numItems: 500, cursor } });
    expect(read.page.length).toBeLessThanOrEqual(50);
    names.push(...read.page.map((node) => node.name));
    if (read.isDone) break;
    cursor = read.continueCursor;
    first ??= cursor;
  }
  expect(new Set(names).size).toBe(120);

  const { nodeIds: all, until } = await ana.query(api.orgTree.trashIds, {});
  expect(all).toHaveLength(120);
  expect((await ben.query(api.orgTree.trashIds, { until })).nodeIds).toEqual([]);
  await expect(ben.query(api.orgTree.trashPage, { paginationOpts: { numItems: 50, cursor: first } })).rejects.toThrow();

  await ana.mutation(api.orgTree.restore, { nodeIds: all.slice(0, 20) });
  // Trashed after "Empty Trash" was pressed: it isn't part of it.
  await t.run((ctx) => ctx.db.patch(all[0]!, { deletedAt: until + 1, isTrashRoot: true }));
  expect((await ana.query(api.orgTree.trashIds, {})).nodeIds).toContain(all[0]);
  expect((await ana.query(api.orgTree.trashIds, { until })).nodeIds).not.toContain(all[0]);
  await ana.mutation(api.orgTree.purge, { nodeIds: all.slice(20) });
  expect((await ana.query(api.orgTree.trashIds, { until })).nodeIds).toEqual([]);
});
