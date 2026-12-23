/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob("./**/*.ts");

async function setup() {
  const t = convexTest(schema, modules);
  const now = Date.now();
  const schoolId = await t.run((ctx) =>
    ctx.db.insert("schools", { name: "Folder School", slug: "folder-school", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now }),
  );
  const account = (name: string) =>
    t.run(async (ctx) => {
      const clerkId = `clerk_${name}_${crypto.randomUUID()}`;
      const email = `${name}@example.test`;
      const accountId = await ctx.db.insert("accounts", { clerkId, email, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return { accountId, as: { subject: clerkId, email, emailVerified: true } };
    });
  const ana = await account("ana");
  const ben = await account("ben");
  const asAna = t.withIdentity(ana.as);
  const place = async (name: string) => (await asAna.mutation(api.orgTree.createFolder, { name, parentId: null })).nodeId as Id<"orgNodes">;
  /** Nested folders stand in for works: the tree treats both the same way. */
  const item = async (name: string, parentId: Id<"orgNodes">) => (await asAna.mutation(api.orgTree.createFolder, { name, parentId })).nodeId as Id<"orgNodes">;
  const read = (id: Id<"orgNodes">) => t.run((ctx) => ctx.db.get(id));
  const inside = (id: Id<"orgNodes">) => t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).filter((node) => node.parentId === id && node.deletedAt === undefined));
  return { t, ana, ben, asAna, asBen: t.withIdentity(ben.as), place, item, read, inside };
}

describe("one card dropped on another", () => {
  it("makes a folder of the two where the one dropped on lives, and Undo takes it back", async () => {
    const { asAna, place, item, read, inside } = await setup();
    const economics = await place("Economics");
    const loose = await place("Loose");
    const essay = await item("Market failure essay", economics);
    const notes = await item("Notes on market failure", loose);
    const made = await asAna.mutation(api.orgTree.folderOf, { nodeIds: [essay, notes] });
    expect(made).toMatchObject({ name: "Market failure", parentId: economics });
    expect((await inside(made.nodeId)).map((node) => node._id).sort()).toEqual([essay, notes].sort());

    expect(await asAna.mutation(api.orgTree.undoFolderOf, { folderId: made.nodeId, previous: made.previous })).toEqual({ removed: true });
    expect((await read(essay))?.parentId).toBe(economics);
    expect((await read(notes))?.parentId).toBe(loose);
    expect(await read(made.nodeId)).toBeNull();
  });

  it("keeps the folder on Undo when something else is in it by then", async () => {
    const { asAna, place, item, inside } = await setup();
    const economics = await place("Economics");
    const [one, two, later] = [await item("One", economics), await item("Two", economics), await item("Later", economics)];
    const made = await asAna.mutation(api.orgTree.folderOf, { nodeIds: [one, two], name: "Mine" });
    await asAna.mutation(api.orgTree.move, { nodeIds: [later], parentId: made.nodeId });
    expect(await asAna.mutation(api.orgTree.undoFolderOf, { folderId: made.nodeId, previous: made.previous })).toEqual({ removed: false });
    expect((await inside(made.nodeId)).map((node) => node._id)).toEqual([later]);
  });

  it("refuses another person's things", async () => {
    const { asBen, place, item } = await setup();
    const mine = await item("Mine", await place("Economics"));
    await expect(asBen.mutation(api.orgTree.folderOf, { nodeIds: [mine] })).rejects.toThrow();
  });
});

describe("stacks turned into folders", () => {
  it("moves in what lives with the newest, refers to the rest, and only once", async () => {
    const { t, place, item, read, inside } = await setup();
    const [economics, biology] = [await place("Economics"), await place("Biology")];
    const newest = await item("Sugar tax slides", economics);
    const beside = await item("Sugar tax essay", economics);
    const elsewhere = await item("Enzymes", biology);
    const alone = await item("Alone", biology);
    await t.run(async (ctx) => {
      await ctx.db.patch(newest, { stackId: "s1", activityAt: 300 });
      await ctx.db.patch(beside, { stackId: "s1", activityAt: 200 });
      await ctx.db.patch(elsewhere, { stackId: "s1", activityAt: 100 });
      await ctx.db.patch(alone, { stackId: "s2" });
    });
    expect(await t.mutation(internal.orgTreeIntegrity.stacksToFolders, {})).toMatchObject({ made: 1, letGo: 1, done: true });
    const folder = await read((await read(newest))!.parentId!);
    expect(folder).toMatchObject({ kind: "folder", name: "Sugar tax", parentId: economics, activityAt: 300 });
    const held = await inside(folder!._id);
    expect(held.filter((node) => node.kind !== "link").map((node) => node._id).sort()).toEqual([newest, beside].sort());
    expect(held.filter((node) => node.kind === "link").map((node) => node.sourceId)).toEqual([elsewhere]);
    expect((await read(elsewhere))?.parentId).toBe(biology);
    expect(await t.mutation(internal.orgTreeIntegrity.stacksToFolders, {})).toMatchObject({ made: 0, letGo: 0 });
  });
});
