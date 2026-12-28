/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

/* Dragging something onto "New workspace", or "Make it a workspace" (organization/make-workspace.ts), and its Undo. */

const modules = import.meta.glob("./**/*.ts");

async function seed() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Places School", slug: `places-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const clerkId = `clerk_places_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "places@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    return { clerkId, accountId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: "places@example.test", emailVerified: true });
  const node = (id: Id<"orgNodes">) => t.run((ctx) => ctx.db.get(id));
  const folder = async (name: string, parentId: Id<"orgNodes"> | null = null) =>
    (await me.mutation(api.orgTree.createFolder, { name, parentId } as never) as { nodeId: Id<"orgNodes"> }).nodeId;
  const artifact = async (title: string, parentNodeId?: Id<"orgNodes">) => {
    const { artifactId } = await me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title, ...(parentNodeId ? { parentNodeId: String(parentNodeId) } : {}) } as never) as { artifactId: Id<"spectraArtifacts"> };
    return (await t.run((ctx) => ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", String(artifactId))).first()))!._id;
  };
  const workspaces = () => t.run((ctx) => ctx.db.query("spectraWorkspaces").collect());
  return { t, me, ...ids, node, folder, artifact, workspaces };
}

describe("making a workspace of what is there", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("turns one folder into a workspace where it is, and back with Undo", async () => {
    const world = await seed();
    const biology = await world.folder("Biology");
    const essay = await world.artifact("Cells essay", biology);
    const made = await world.me.mutation(api.spectraWorkspaces.fromNodes, { nodeIds: [biology] });
    expect(made).toMatchObject({ nodeId: biology, name: "Biology", converted: true });
    expect(await world.node(biology)).toMatchObject({ kind: "workspace", sourceId: made.workspaceId });
    expect((await world.node(essay))?.workspaceContextId).toBe(made.workspaceId);

    await world.me.mutation(api.spectraWorkspaces.undoFromNodes, { workspaceId: made.workspaceId, nodeId: made.nodeId, converted: made.converted, previous: made.previous });
    expect(await world.node(biology)).toMatchObject({ kind: "folder", name: "Biology" });
    expect((await world.node(essay))?.parentId).toBe(biology);
    expect((await world.node(essay))?.workspaceContextId).toBeUndefined();
    expect((await world.workspaces()).some((row) => row._id === made.workspaceId)).toBe(false);
  });

  it("puts several artifacts in a new workspace named after them, and back with Undo", async () => {
    const world = await seed();
    const home = await world.folder("Economics");
    const nodeIds = [await world.artifact("Market failure essay", home), await world.artifact("Notes on market failure", home)];
    const made = await world.me.mutation(api.spectraWorkspaces.fromNodes, { nodeIds });
    expect(made).toMatchObject({ name: "Market failure", converted: false });
    for (const id of nodeIds) expect(await world.node(id)).toMatchObject({ parentId: made.nodeId, workspaceContextId: made.workspaceId });

    await world.me.mutation(api.spectraWorkspaces.undoFromNodes, { workspaceId: made.workspaceId, nodeId: made.nodeId, converted: made.converted, previous: made.previous });
    for (const id of nodeIds) expect((await world.node(id))?.parentId).toBe(home);
    expect(await world.node(made.nodeId)).toBeNull();
    expect((await world.workspaces()).some((row) => row._id === made.workspaceId)).toBe(false);
  });

  it("puts a synced folder inside a new workspace, still syncing", async () => {
    const world = await seed();
    const connectionId = await world.t.run((ctx) => ctx.db.insert("cloudConnections", {
      accountId: world.accountId, provider: "microsoft", externalId: "ms-places", label: "ana@example.test",
      token: { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 }, state: "active", lastUsedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
    }));
    const mount = (await world.me.mutation(api.sourceMounts.begin, { connectionId, provider: "microsoft", rootExternalId: "ROOT!ITEM-1", title: "IBDP1", followsNew: true }))!;
    const made = await world.me.mutation(api.spectraWorkspaces.fromNodes, { nodeIds: [mount.rootNodeId] });
    expect(made).toMatchObject({ name: "IBDP1", converted: false });
    expect(await world.node(mount.rootNodeId)).toMatchObject({ kind: "folder", parentId: made.nodeId });
    expect(await world.t.run((ctx) => ctx.db.get(mount.sourceMountId))).toMatchObject({ rootNodeId: mount.rootNodeId, state: "active" });
  });

  it("refuses a workspace, and an Undo that comes too late", async () => {
    const world = await seed();
    const made = await world.me.mutation(api.spectraWorkspaces.fromNodes, { nodeIds: [await world.folder("Physics")] });
    await expect(world.me.mutation(api.spectraWorkspaces.fromNodes, { nodeIds: [made.nodeId] })).rejects.toThrow(/already a workspace/);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await expect(world.me.mutation(api.spectraWorkspaces.undoFromNodes, { workspaceId: made.workspaceId, nodeId: made.nodeId, converted: true, previous: [] })).rejects.toThrow(/already in use/);
  });
});
