/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { tallyOrgNodeChange, workspaceTypeCounts } from "./orgNodeTallies";

const modules = import.meta.glob("./**/*.ts");

async function seed(t: ReturnType<typeof convexTest>) {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const accountId = await ctx.db.insert("accounts", { clerkId: "clerk_tally", email: "tally@example.test", emailVerified: true,
      name: "Tally", status: "active", createdAt: now, updatedAt: now });
    const schoolId = await ctx.db.insert("schools", { name: "Tally", slug: `tally-${crypto.randomUUID()}`, verifiedDomains: [],
      status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const workspace = await ctx.db.insert("spectraWorkspaces", { ownerAccountId: accountId, schoolId, title: "Biology", status: "active",
      defaultView: "cards", createdAt: now, updatedAt: now, lastActivityAt: now });
    return { accountId, workspace: workspace as unknown as Id<"spectraWorkspaces">, now };
  });
}

type Fields = Partial<Doc<"orgNodes">> & Pick<Doc<"orgNodes">, "kind">;

describe("workspace tallies", () => {
  it("move only when a node starts or stops being a live card of a workspace and type", async () => {
    const t = convexTest(schema, modules);
    const { accountId, workspace, now } = await seed(t);
    const counts = await t.run(async (ctx) => {
      const put = async (fields: Fields) => {
        const id = await ctx.db.insert("orgNodes", { accountId, parentId: null, name: "n", orderKey: "a", createdAt: now, updatedAt: now, ...fields });
        await tallyOrgNodeChange(ctx.db, null, (await ctx.db.get(id))!);
        return id;
      };
      const change = async (id: Id<"orgNodes">, patch: Partial<Doc<"orgNodes">>) => {
        const before = (await ctx.db.get(id))!;
        await ctx.db.patch(id, patch);
        await tallyOrgNodeChange(ctx.db, before, (await ctx.db.get(id))!);
      };
      const essay = await put({ kind: "work", typeKey: "document", workspaceContextId: workspace });
      await put({ kind: "work", typeKey: "document", workspaceContextId: workspace });
      await put({ kind: "thread", workspaceContextId: workspace });
      await put({ kind: "folder", workspaceContextId: workspace });
      const loose = await put({ kind: "work", typeKey: "planner_task" });
      const reads: Array<Record<string, number>> = [];
      const read = async () => reads.push(Object.fromEntries(await workspaceTypeCounts(ctx.db, accountId, workspace)));
      await read();
      await change(essay, { activityAt: now + 5, name: "renamed" }); // nothing counted changes
      await read();
      await change(essay, { deletedAt: now + 10 }); // trashed
      await change(loose, { workspaceContextId: workspace }); // moved in
      await read();
      const before = (await ctx.db.get(loose))!;
      await ctx.db.delete(loose);
      await tallyOrgNodeChange(ctx.db, before, null);
      await read();
      const root = Object.fromEntries(await workspaceTypeCounts(ctx.db, accountId, "root"));
      return { reads, root, rows: (await ctx.db.query("orgNodeTallies").collect()).length };
    });
    expect(counts.reads[0]).toEqual({ document: 2, thread: 1 });
    expect(counts.reads[1]).toEqual({ document: 2, thread: 1 });
    expect(counts.reads[2]).toEqual({ document: 1, thread: 1, planner_task: 1 });
    expect(counts.reads[3]).toEqual({ document: 1, thread: 1 });
    // A count that falls to zero leaves no row behind.
    expect(counts.root).toEqual({});
    expect(counts.rows).toBe(2);
  });

  it("are rebuilt exactly from the Library, a workspace at a time", async () => {
    const t = convexTest(schema, modules);
    const { accountId, workspace, now } = await seed(t);
    await t.run(async (ctx) => {
      const put = (fields: Fields) => ctx.db.insert("orgNodes", { accountId, parentId: null, name: "n", orderKey: "a", createdAt: now, updatedAt: now, ...fields });
      for (let i = 0; i < 3; i += 1) await put({ kind: "work", typeKey: "document", workspaceContextId: workspace });
      await put({ kind: "work", typeKey: "document", workspaceContextId: workspace, deletedAt: now });
      await put({ kind: "link" });
      await put({ kind: "thread" });
      // A stale row the rebuild must correct.
      await ctx.db.insert("orgNodeTallies", { accountId, workspaceKey: workspace, typeKey: "document", count: 9 });
      await ctx.db.insert("orgNodeTallies", { accountId, workspaceKey: workspace, typeKey: "slides", count: 2 });
    });
    for (let i = 0; i < 20; i += 1) if ((await t.mutation(internal.orgNodeTallies.continueCountRebuild, {})).done) break;
    const after = await t.run(async (ctx) => ({
      workspace: Object.fromEntries(await workspaceTypeCounts(ctx.db, accountId, workspace)),
      root: Object.fromEntries(await workspaceTypeCounts(ctx.db, accountId, "root")),
    }));
    expect(after.workspace).toEqual({ document: 3 });
    expect(after.root).toEqual({ link: 1, thread: 1 });
    expect(await t.mutation(internal.orgNodeTallies.continueCountRebuild, {})).toEqual({ done: true });
  });
});
