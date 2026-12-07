/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

/*
 * Emptied synced folders (syncedRootTuck.ts): moving everything out of a
 * synced folder's top leaves no empty shell in the Library, and the folder is
 * back as soon as something lands at its top again.
 */

const modules = import.meta.glob("./**/*.ts");
const token = { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 };

async function seed() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Tuck School", slug: `tuck-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const clerkId = `clerk_tuck_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "tuck@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const connectionId = await ctx.db.insert("cloudConnections", {
      accountId, provider: "microsoft", externalId: "ms-tuck", label: "ana@outlook.test", email: "ana@outlook.test", token, state: "active",
      abilities: { files: "on" }, scopes: [], lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    return { connectionId, clerkId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: "tuck@example.test", emailVerified: true });
  const begun = (await me.mutation(api.sourceMounts.begin, { connectionId: ids.connectionId, provider: "microsoft", rootExternalId: "ROOT1234!101", title: "IBDP1", followsNew: true }))!;
  const rootId = begun.rootNodeId as Id<"orgNodes">;
  const root = () => t.run((ctx) => ctx.db.get(rootId));
  const work = async (title: string, parentNodeId: string) =>
    (await me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title, parentNodeId } as never)) as { artifactId: Id<"spectraArtifacts"> };
  const nodeOf = (artifactId: Id<"spectraArtifacts">) =>
    t.run(async (ctx) => (await ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", String(artifactId))).first())!._id);
  const listed = async (parentId: string | null) =>
    (await me.query(api.orgTree.listChildren, { parentId: parentId ?? "root", paginationOpts: { numItems: 50, cursor: null } })).page.map((row) => String(row.nodeId));
  return { t, me, begun, rootId, root, work, nodeOf, listed };
}

describe("a synced folder emptied by moving", () => {
  it("leaves the Library once its last item moves out, and is back when something new lands in it", async () => {
    const w = await seed();
    const history = (await w.me.mutation(api.sourceMounts.folderFor, { sourceMountId: w.begun.sourceMountId, externalId: "HIST1234!202", title: "History", parentExternalId: "ROOT1234!101" }))!;
    const essay = await w.nodeOf((await w.work("Essay", String(w.rootId))).artifactId);
    const home = (await w.root())!.parentId;
    expect(await w.listed(home ? String(home) : null)).toContain(String(w.rootId));

    // One item out: the folder still holds something, so it stays.
    await w.me.mutation(api.orgTree.move, { nodeIds: [essay], parentId: null });
    expect((await w.root())!.tuckedAt).toBeUndefined();

    // The last one out: no empty shell.
    await w.me.mutation(api.orgTree.move, { nodeIds: [history.nodeId as Id<"orgNodes">], parentId: null });
    expect((await w.root())!.tuckedAt).toBeTypeOf("number");
    expect(await w.listed(home ? String(home) : null)).not.toContain(String(w.rootId));
    // Still the same synced folder: its link opens it.
    expect((await w.me.query(api.orgTree.path, { nodeId: String(w.rootId) }))?.node.nodeId).toBe(w.rootId);

    // A new file from the source lands at its top: it is back.
    await w.work("New notes", String(w.rootId));
    expect((await w.root())!.tuckedAt).toBeUndefined();
    expect(await w.listed(home ? String(home) : null)).toContain(String(w.rootId));
  });

  it("stays when its contents go to the Trash, and an ordinary folder is never tucked", async () => {
    const w = await seed();
    const essay = await w.nodeOf((await w.work("Essay", String(w.rootId))).artifactId);
    await w.me.mutation(api.orgTree.trash, { nodeIds: [essay] } as never);
    expect((await w.root())!.tuckedAt).toBeUndefined();

    const plain = (await w.me.mutation(api.orgTree.createFolder, { name: "Plain", parentId: null } as never)) as { nodeId: Id<"orgNodes"> } | Id<"orgNodes">;
    const plainId = (typeof plain === "string" ? plain : plain.nodeId) as Id<"orgNodes">;
    const lab = await w.nodeOf((await w.work("Lab", String(plainId))).artifactId);
    await w.me.mutation(api.orgTree.move, { nodeIds: [lab], parentId: null });
    expect((await w.t.run((ctx) => ctx.db.get(plainId)))!.tuckedAt).toBeUndefined();
  });

  it("isn't counted in its parent while tucked, and comes back marked when a new file brings it", async () => {
    const w = await seed();
    const made = (await w.me.mutation(api.orgTree.createFolder, { name: "Imports", parentId: null } as never)) as { nodeId: Id<"orgNodes"> } | Id<"orgNodes">;
    const imports = (typeof made === "string" ? made : made.nodeId) as Id<"orgNodes">;
    await w.me.mutation(api.orgTree.move, { nodeIds: [w.rootId], parentId: String(imports) } as never);
    const count = async () => (await w.t.run((ctx) => ctx.db.get(imports)))!.childCount;
    expect(await count()).toBe(1);

    const essay = await w.nodeOf((await w.work("Essay", String(w.rootId))).artifactId);
    await w.me.mutation(api.orgTree.move, { nodeIds: [essay], parentId: null });
    expect((await w.root())!.tuckedAt).toBeTypeOf("number");
    expect(await count()).toBe(0);

    // A new file from its source: back, counted, and marked until opened.
    await w.work("New notes", String(w.rootId));
    expect((await w.root())!.tuckedAt).toBeUndefined();
    expect((await w.root())!.returnedAt).toBeTypeOf("number");
    expect(await count()).toBe(1);
    await w.me.mutation(api.orgTree.seenReturned, { nodeId: w.rootId });
    expect((await w.root())!.returnedAt).toBeUndefined();

    // Tucked again, then moved somewhere else by hand: neither place counts it twice.
    const children = await w.t.run((ctx) => ctx.db.query("orgNodes").filter((q) => q.eq(q.field("parentId"), w.rootId)).collect());
    await w.me.mutation(api.orgTree.move, { nodeIds: children.filter((child) => child.deletedAt === undefined).map((child) => child._id), parentId: null });
    expect(await count()).toBe(0);
    await w.me.mutation(api.orgTree.move, { nodeIds: [w.rootId], parentId: null });
    expect(await count()).toBe(0);
  });
});
