/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { pumpTimers } from "../src/test/convex-timers";

/*
 * What is kept on a computer and lands in a shared place goes online by itself,
 * whoever put it there, and only what the place really shares.
 */

const modules = import.meta.glob("./**/*.ts");
const doc = (text: string) => ({ blocks: [{ id: "p", type: "paragraph", text }] });
const credential = "place-online-test-credential-0000000001";
const HOME = "store-home";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

async function setup() {
  const t = convexTest(schema, modules);
  const credentialHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential))), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const north = await ctx.db.insert("schools", { name: "north", slug: `north-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const person = async (name: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId: north, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const ana = await person("ana");
    await ctx.db.insert("bridgeDevices", { accountId: ana, name: "PC", platform: "windows", credentialHash, protocolVersion: "1.0", appVersion: "1", pairedAt: now, lastSeenAt: now, state: "active" });
    return { north, ana, ben: await person("ben") };
  });
  const as = (name: string) => t.withIdentity({ subject: name, email: `${name}@example.test`, emailVerified: true });
  const ana = as("ana"), ben = as("ben");
  type Person = typeof ana;
  const settle = () => t.finishAllScheduledFunctions(pumpTimers());
  /** Made on Ana's computer, its first words there. */
  const make = async (title: string, more: { parentNodeId?: Id<"orgNodes">; workspaceId?: Id<"spectraWorkspaces"> } = {}) => {
    const { artifactId, nodeId } = await ana.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title, content: doc(title), storageStoreId: HOME, ...more });
    const id = artifactId as Id<"spectraArtifacts">;
    if ((await t.run((ctx) => ctx.db.get(id)))!.storageHome) await ana.mutation(api.deviceWorks.touch, { artifactId: id, seeded: true });
    return { id, nodeId: nodeId as Id<"orgNodes"> };
  };
  const folder = (name: string, parentId: Id<"orgNodes"> | null = null) =>
    t.run((ctx) => ctx.db.insert("orgNodes", { accountId: ids.ana, schoolId: ids.north, parentId, kind: "folder", name, orderKey: name, createdAt: Date.now(), updatedAt: Date.now() }));
  const invite = (from: Person, resourceType: "folder" | "work" | "workspace", resourceId: string) => from.mutation(api.authority.invite, { resourceType, resourceId, inviteeAccountId: ids.ben, level: "modify" });
  const share = async (resourceType: "folder" | "work" | "workspace", resourceId: string) => {
    const { invitationId } = await invite(ana, resourceType, resourceId);
    await ben.mutation(api.authority.acceptShareInvitation, { invitationId });
    await settle();
  };
  /** What Ana's computer is told to send. */
  const toSend = async (storeId = HOME) => {
    await settle();
    return (await t.query(api.deviceMoves.sharedHere, { credential, storeId, skip: [] })).sort();
  };
  const signal = async () => (await t.query(api.bridgeSync.workSignal, { credential })).shared;
  /** The computer sends it, as work_keeper.rs does. */
  const send = (artifactId: string, storeId = HOME) =>
    t.mutation(internal.deviceMoves.broughtUp, { credential, storeId, key: "shared", artifactId, title: "Sent", tags: [], schemaVersion: 4, textIndex: "Sent", content: doc("Sent") });
  const move = (nodeId: Id<"orgNodes">, parentId: Id<"orgNodes">) => ana.mutation(api.orgTree.move, { nodeIds: [nodeId], parentId });
  return { t, ids, ana, ben, make, folder, invite, share, toSend, signal, send, move };
}

const sorted = (...ids: string[]) => [...ids].sort();

describe("what lands in a shared folder", () => {
  it("goes online with nobody opening the folder, and the others can read it", async () => {
    const w = await setup();
    const shared = await w.folder("Biology");
    await w.share("folder", shared);
    const essay = await w.make("Essay");
    expect(await w.signal()).toBeNull();
    await w.move(essay.nodeId, shared);
    expect(await w.toSend()).toEqual([essay.id]);
    expect(await w.signal()).not.toBeNull();
    expect(await w.send(essay.id)).toEqual({ result: "moved" });
    expect((await w.t.run((ctx) => ctx.db.get(essay.id)))?.storageHome).toBeUndefined();
    expect(await w.signal()).toBeNull();
    // Asked again because no answer arrived: the computer may let go of it.
    expect(await w.send(essay.id)).toEqual({ result: "moved" });
  });

  it("is noticed when a whole folder is moved in, however deep", async () => {
    const w = await setup();
    const shared = await w.folder("Biology");
    await w.share("folder", shared);
    const outer = await w.folder("Unit 1");
    const inner = await w.folder("Cells", outer);
    const one = await w.make("One"), two = await w.make("Two"), mine = await w.make("Mine");
    await w.move(one.nodeId, outer);
    await w.move(two.nodeId, inner);
    await w.move(mine.nodeId, inner);
    expect(await w.toSend()).toEqual([]);
    await w.move(outer, shared);
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [mine.nodeId], private: true });
    expect(await w.toSend()).toEqual(sorted(one.id, two.id));
  });

  it("is noticed when the folder is shared, and when it is no longer kept private", async () => {
    const w = await setup();
    const folder = await w.folder("Biology");
    const essay = await w.make("Essay"), diary = await w.make("Diary");
    await w.move(essay.nodeId, folder);
    await w.move(diary.nodeId, folder);
    expect(await w.toSend()).toEqual([]);
    await w.share("folder", folder);
    expect(await w.toSend()).toEqual(sorted(essay.id, diary.id));
    // Kept private before its computer came to it: it stays there.
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [diary.nodeId], private: true });
    expect(await w.send(diary.id)).toEqual({ result: "stays" });
    expect(await w.t.mutation(api.deviceMoves.stopShared, { credential, artifactId: diary.id })).toBe(true);
    expect(await w.toSend()).toEqual([essay.id]);
    expect((await w.t.run((ctx) => ctx.db.get(diary.id)))?.storageHome).toBe("device");
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [diary.nodeId], private: false });
    expect(await w.toSend()).toEqual(sorted(essay.id, diary.id));
  });

  it("starts online when it is made there, only while the folder is shared", async () => {
    const w = await setup();
    const folder = await w.folder("Biology");
    const before = await w.make("Before", { parentNodeId: folder });
    expect((await w.t.run((ctx) => ctx.db.get(before.id)))?.storageHome).toBe("device");
    await w.share("folder", folder);
    const inside = await w.folder("Cells", folder);
    const after = await w.make("After", { parentNodeId: inside });
    const made = await w.t.run((ctx) => ctx.db.get(after.id));
    expect(made?.storageHome).toBeUndefined();
    expect(made?.textIndex).toContain("After");
    await w.t.run((ctx) => ctx.db.patch(inside, { accessProjection: false }));
    const kept = await w.make("Kept", { parentNodeId: inside });
    expect((await w.t.run((ctx) => ctx.db.get(kept.id)))?.storageHome).toBe("device");
  });

  it("asks only the computer that holds it, and the new one once another took it over", async () => {
    const w = await setup();
    const shared = await w.folder("Biology");
    await w.share("folder", shared);
    const essay = await w.make("Essay");
    await w.move(essay.nodeId, shared);
    expect(await w.toSend("store-other")).toEqual([]);
    expect(await w.send(essay.id, "store-other")).toEqual({ result: "gone" });
    await w.ana.mutation(api.deviceWorks.adoptRestored, { artifactIds: [essay.id], storeId: "store-other" });
    expect(await w.toSend("store-other")).toEqual([essay.id]);
    expect(await w.toSend()).toEqual([]);
  });

  it("waits for the first words of one just made", async () => {
    const w = await setup();
    const shared = await w.folder("Biology");
    await w.share("folder", shared);
    const { artifactId, nodeId } = await w.ana.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "New", content: doc("New"), storageStoreId: HOME });
    await w.move(nodeId as Id<"orgNodes">, shared);
    const first = await w.signal();
    expect(await w.t.mutation(api.deviceMoves.stopShared, { credential, artifactId })).toBe(false);
    await w.ana.mutation(api.deviceWorks.touch, { artifactId: artifactId as Id<"spectraArtifacts">, seeded: true });
    expect(await w.toSend()).toEqual([artifactId]);
    expect(await w.signal()).not.toBe(first);
  });
});

describe("what lands in a shared work or space", () => {
  it("goes online when it is linked in a shared work, unless it is private there", async () => {
    const w = await setup();
    const plan = await w.make("Plan"), notes = await w.make("Notes");
    const unit = await w.ana.mutation(api.workUnits.start, { title: "Project", links: [{ artifactId: plan.id, role: "material" }], key: "k" });
    expect(await w.toSend()).toEqual([]);
    await w.share("work", unit.workUnitId);
    expect(await w.toSend()).toEqual([plan.id]);
    await w.ana.mutation(api.workUnits.update, { workUnitId: unit.workUnitId, edits: [{ kind: "add_links", links: [{ artifactId: notes.id, role: "material" }] }] });
    expect(await w.toSend()).toEqual(sorted(plan.id, notes.id));
  });

  it("goes online in a space once it is shared with it, never what is private there", async () => {
    const w = await setup();
    const workspaceId = await w.ana.mutation(api.spectraWorkspaces.create, { title: "Group" });
    const open = await w.make("Open", { workspaceId }), mine = await w.make("Mine", { workspaceId });
    await w.ana.mutation(api.workspaceSharing.setWorksShared, { nodeIds: [open.nodeId], shared: true });
    // Nobody else is in it yet.
    expect(await w.toSend()).toEqual([]);
    await w.share("workspace", workspaceId);
    expect(await w.toSend()).toEqual([open.id]);
    expect(await w.send(mine.id)).toEqual({ result: "stays" });
  });
});

describe("a page that sends one", () => {
  it("is told whether it may, and leaves what is being written elsewhere", async () => {
    const w = await setup();
    const shared = await w.folder("Biology");
    await w.share("folder", shared);
    const essay = await w.make("Essay"), diary = await w.make("Diary");
    await w.move(essay.nodeId, shared);
    await w.toSend();
    const may = (who: typeof w.ana, artifactId: Id<"spectraArtifacts">, open = false) => who.mutation(api.deviceWorks.mayGoOnline, { artifactId, open });
    await w.ana.mutation(api.deviceWorks.touch, { artifactId: essay.id, edited: true });
    expect(await may(w.ana, essay.id)).toBe("later");
    expect(await may(w.ana, essay.id, true)).toBe("yes");
    expect(await may(w.ana, diary.id, true)).toBe("no");
    expect(await may(w.ben, essay.id, true)).toBe("no");
    expect(await w.ben.query(api.deviceWorks.sharedHere, { storeId: HOME })).toEqual([]);
  });

  it("sends what was in a shared place already, when its owner looks at it", async () => {
    const w = await setup();
    const shared = await w.folder("Biology");
    await w.share("folder", shared);
    const essay = await w.make("Essay");
    await w.move(essay.nodeId, shared);
    await w.t.run(async (ctx) => { for (const row of await ctx.db.query("deviceWorksShared").collect()) await ctx.db.delete(row._id); });
    await w.ben.mutation(api.sharedPlaces.sendOnline, { type: "folder", id: shared });
    expect(await w.toSend()).toEqual([]);
    await w.ana.mutation(api.sharedPlaces.sendOnline, { type: "folder", id: shared });
    expect(await w.toSend()).toEqual([essay.id]);
  });
});
