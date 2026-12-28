/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { nest } from "./nestedSources";
import { computerMayWrite, onlineMayWrite, sameFileOnline } from "./sourcesShared";

/*
 * Whatever order things are synced in, and whichever way (a computer or
 * OneDrive), it comes out the same: one Library folder for what two synced
 * folders share, one work for each file, one side writing it, and the Add
 * sheet says so before anything is added (02-sync.md, "Before you add").
 */

const modules = import.meta.glob("./**/*.ts");
const token = { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 };
const CREDENTIAL = "nested-test-credential-00000000000001";
const DEVICE = "THUNDERBOLTDY10";
const key = (letter: string) => letter.repeat(64);
/** IBDP1 in OneDrive's Documents, and Physics inside it, as each side digests their places. */
const IBDP1 = { placeKey: key("a"), driveKey: key("1") };
const PHYSICS = { placeKey: key("b"), driveKey: key("2") };
const DOCUMENTS = { placeKey: key("c"), driveKey: key("3") };
const ABOVE_IBDP1 = [{ ...DOCUMENTS, rest: ["IBDP1"] }];
const ABOVE_PHYSICS = [{ ...IBDP1, rest: ["Physics"] }, { ...DOCUMENTS, rest: ["IBDP1", "Physics"] }];
const IBDP1_ID = "ROOT1234!101";
const PHYSICS_ID = "PHYS1234!102";
const HASH = key("d");

async function seed() {
  const t = convexTest(schema, modules);
  const clerkId = `clerk_nested_${crypto.randomUUID()}`;
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Nested", slug: `nested-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "nested@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const connectionId = await ctx.db.insert("cloudConnections", { accountId, provider: "microsoft", externalId: "ms", label: "ana@outlook.test", email: "ana@outlook.test", token, state: "active", lastUsedAt: now, createdAt: now, updatedAt: now });
    const credentialHash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(CREDENTIAL))), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const deviceId = await ctx.db.insert("bridgeDevices", { accountId, name: DEVICE, platform: "windows", credentialHash, protocolVersion: "1", appVersion: "0.3.1", pairedAt: now, lastSeenAt: now, state: "active" });
    return { accountId, schoolId, connectionId, deviceId };
  });
  const me = t.withIdentity({ subject: clerkId, email: "nested@example.test", emailVerified: true });
  const node = (id: Id<"orgNodes">) => t.run((ctx) => ctx.db.get(id));
  const folder = async (name: string, parentId: Id<"orgNodes"> | null = null) => (await me.mutation(api.orgTree.createFolder, { name, parentId } as never) as { nodeId: Id<"orgNodes"> }).nodeId;
  const work = async (title: string, parentNodeId: Id<"orgNodes">) =>
    (await me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title, parentNodeId: String(parentNodeId) } as never) as { artifactId: Id<"spectraArtifacts"> }).artifactId;
  /** A folder synced by the computer's Bridge, the way it registers one. */
  const fromComputer = async (label: string, place: { placeKey: string; driveKey: string }) => {
    const rootKey = key(label === "IBDP1" ? "8" : "9");
    const mountId = await t.mutation(api.bridgeSync.registerMount, {
      credential: CREDENTIAL, rootLabel: label, grantId: `grant_${rootKey.slice(0, 16)}`, rootKey, fileCount: 1, doubleSyncRisk: false, ownerLockPaths: [],
      cloudKey: place.placeKey, driveKey: place.driveKey, scanId: crypto.randomUUID(),
    });
    const mount = (await t.run((ctx) => ctx.db.get(mountId)))!;
    return { mountId, rootNodeId: mount.rootOrgNodeId!, sourceId: mount.sourceId! };
  };
  const fromOneDrive = async (rootExternalId: string, title: string, place: object, above: object[]) =>
    (await me.mutation(api.sourceMounts.begin, { connectionId: ids.connectionId, provider: "microsoft", rootExternalId, title, followsNew: true, ...place, above } as never))!;
  const walkInto = (sourceMountId: Id<"sourceMounts">, externalId: string, title: string, parentExternalId: string, place: object) =>
    me.mutation(api.sourceMounts.folderFor, { sourceMountId, externalId, title, parentExternalId, ...place });
  const localCopy = (workId: Id<"spectraArtifacts">, mountId: Id<"bridgeMounts">, relativePath: string) =>
    t.run((ctx) => ctx.db.insert("workReplicas", { accountId: ids.accountId, workId, kind: "local", deviceId: ids.deviceId, mountId, localResourceId: `res-${relativePath}`, relativePath, nativeFormat: "docx", revision: HASH, contentHash: HASH, state: "current", updatedAt: Date.now() }));
  const link = (workId: Id<"spectraArtifacts">, sourceMountId: Id<"sourceMounts">) =>
    me.mutation(api.cloudConnections.link, { workId, connectionId: ids.connectionId, kind: "onedrive_docx", externalId: "FILE1234!9", externalTitle: "Lab.docx", sourceMountId, sha256: HASH });
  const look = (item: object) => me.query(api.addPlan.look, { connectionId: ids.connectionId, items: [item] } as never).then((items) => items[0]!);
  return { t, me, ...ids, node, folder, work, fromComputer, fromOneDrive, walkInto, localCopy, link, look };
}

const ibdp1 = { externalId: IBDP1_ID, name: "IBDP1", folder: true, ...IBDP1, above: ABOVE_IBDP1 };
const physics = { externalId: PHYSICS_ID, name: "Physics", folder: true, ...PHYSICS, above: ABOVE_PHYSICS };

describe("a folder from a computer, then the folder around it from OneDrive", () => {
  it("says it first, then puts the one inside the other, with one work per file and one side writing", async () => {
    const w = await seed();
    const computer = await w.fromComputer("Physics", PHYSICS);
    const lab = await w.work("Lab", computer.rootNodeId);
    await w.localCopy(lab, computer.mountId, "Lab.docx");

    expect(await w.look({ ...ibdp1, holds: [PHYSICS] })).toMatchObject({ state: "new", holds: [{ name: "Physics", place: null, by: { kind: "computer", name: DEVICE } }] });
    expect(await w.look(physics)).toMatchObject({ state: "joins", by: { kind: "computer", name: DEVICE } });

    const outer = await w.fromOneDrive(IBDP1_ID, "IBDP1", IBDP1, ABOVE_IBDP1);
    const met = await w.walkInto(outer.sourceMountId, PHYSICS_ID, "Physics", IBDP1_ID, PHYSICS);
    // The computer's own Library folder, now in its place inside the bigger one.
    expect(met.nodeId).toBe(computer.rootNodeId);
    expect((await w.node(computer.rootNodeId))?.parentId).toBe(outer.rootNodeId);

    // The same file reached online is the work the computer brought in, by its bytes or by its name.
    const found = (sha256: string) => w.me.query(api.sources.sameFile, { provider: "microsoft", title: "Lab", sha256, want: "work", blueprint: "document", sourceMountId: outer.sourceMountId, parentNodeId: met.nodeId! });
    expect(await found(HASH)).toMatchObject({ match: "link", workId: lab });
    expect(await found(key("e"))).toMatchObject({ match: "link", workId: lab });
    const bindingId = await w.link(lab, outer.sourceMountId);
    const may = () => w.t.run(async (ctx) => ({
      computer: await computerMayWrite(ctx, lab, await ctx.db.get(computer.mountId)),
      online: await onlineMayWrite(ctx, (await ctx.db.get(bindingId))!),
    }));
    expect(await may()).toEqual({ computer: false, online: true });
    // The person chose the computer to write: then only it does.
    await w.t.run((ctx) => ctx.db.patch(computer.sourceId, { writer: "computer", writerChosenAt: 1 }));
    expect(await may()).toEqual({ computer: true, online: false });
  });

  it("leaves a folder the person put somewhere where it is", async () => {
    const w = await seed();
    const computer = await w.fromComputer("Physics", PHYSICS);
    const school = await w.folder("School");
    await w.me.mutation(api.orgTree.move, { nodeIds: [computer.rootNodeId], parentId: school } as never);
    expect(await w.look({ ...ibdp1, holds: [PHYSICS] })).toMatchObject({ holds: [{ name: "Physics", place: "School" }] });
    const outer = await w.fromOneDrive(IBDP1_ID, "IBDP1", IBDP1, ABOVE_IBDP1);
    expect((await w.walkInto(outer.sourceMountId, PHYSICS_ID, "Physics", IBDP1_ID, PHYSICS)).nodeId).toBe(computer.rootNodeId);
    expect((await w.node(computer.rootNodeId))?.parentId).toBe(school);
  });
});

describe("the other orders", () => {
  it("a folder from a computer, then one inside it from OneDrive: the folder it already is there", async () => {
    const w = await seed();
    const computer = await w.fromComputer("IBDP1", IBDP1);
    const sub = await w.folder("Physics", computer.rootNodeId);
    expect(await w.look(physics)).toMatchObject({ state: "inside", within: "IBDP1", at: { nodeId: sub }, by: { name: DEVICE } });
    const inner = await w.fromOneDrive(PHYSICS_ID, "Physics", PHYSICS, ABOVE_PHYSICS);
    expect(inner.rootNodeId).toBe(sub);
    expect((await w.t.run((ctx) => ctx.db.get(inner.sourceId)))?.partOf).toBe(computer.sourceId);
  });

  it("a OneDrive folder, then one inside it from a computer: the folder its walk made, and no file again", async () => {
    const w = await seed();
    const outer = await w.fromOneDrive(IBDP1_ID, "IBDP1", IBDP1, ABOVE_IBDP1);
    const made = await w.walkInto(outer.sourceMountId, PHYSICS_ID, "Physics", IBDP1_ID, PHYSICS);
    const lab = await w.work("Lab", made.nodeId!);
    await w.link(lab, outer.sourceMountId);
    const computer = await w.fromComputer("Physics", PHYSICS);
    expect(computer.rootNodeId).toBe(made.nodeId);
    const mount = (await w.t.run((ctx) => ctx.db.get(computer.mountId)))!;
    expect(await w.t.run((ctx) => sameFileOnline(ctx, { accountId: w.accountId, mount, relativePath: "Lab.docx", title: "Lab", contentHash: HASH }))).toBe(lab);
    expect(await w.t.run((ctx) => sameFileOnline(ctx, { accountId: w.accountId, mount, relativePath: "Lab.docx", title: "Lab", contentHash: key("f") }))).toBe(lab);
  });

  it("a OneDrive folder, then the one around it from a computer: it goes inside, and its files are known by their path", async () => {
    const w = await seed();
    const inner = await w.fromOneDrive(PHYSICS_ID, "Physics", PHYSICS, ABOVE_PHYSICS);
    const lab = await w.work("Lab", inner.rootNodeId);
    await w.link(lab, inner.sourceMountId);
    const computer = await w.fromComputer("IBDP1", IBDP1);
    expect((await w.node(inner.rootNodeId))?.parentId).toBe(computer.rootNodeId);
    const mount = (await w.t.run((ctx) => ctx.db.get(computer.mountId)))!;
    expect(await w.t.run((ctx) => sameFileOnline(ctx, { accountId: w.accountId, mount, relativePath: "Physics/Lab.docx", title: "Lab", contentHash: key("f") }))).toBe(lab);
    expect(await w.t.run((ctx) => sameFileOnline(ctx, { accountId: w.accountId, mount, relativePath: "Biology/Lab.docx", title: "Lab" }))).toBeNull();
  });

  it("a OneDrive folder and the one around it, both from the same account: said, and one folder", async () => {
    const w = await seed();
    const inner = await w.fromOneDrive(PHYSICS_ID, "Physics", PHYSICS, ABOVE_PHYSICS);
    expect(await w.look(physics)).toMatchObject({ state: "here", at: { name: "Physics" } });
    expect(await w.look(ibdp1)).toMatchObject({ state: "new", holds: [{ name: "Physics", by: null }] });
    const outer = await w.fromOneDrive(IBDP1_ID, "IBDP1", IBDP1, ABOVE_IBDP1);
    expect((await w.walkInto(outer.sourceMountId, PHYSICS_ID, "Physics", IBDP1_ID, PHYSICS)).nodeId).toBe(inner.rootNodeId);
    expect((await w.node(inner.rootNodeId))?.parentId).toBe(outer.rootNodeId);
    // From the other end: a folder inside one that syncs is already here, with what it came with.
    await w.t.run((ctx) => ctx.db.patch(inner.sourceMountId, { state: "stopped" }));
    expect(await w.look(physics)).toMatchObject({ state: "here", within: "IBDP1" });
  });

  it("nothing related: nothing to say", async () => {
    const w = await seed();
    await w.fromComputer("Physics", PHYSICS);
    expect(await w.look({ externalId: "OTHER123!1", name: "Recipes", folder: true, placeKey: key("7"), above: [{ ...DOCUMENTS, rest: ["Recipes"] }] })).toEqual({ externalId: "OTHER123!1", name: "Recipes", folder: true, state: "new" });
  });
});

it("a circle is never made, and an older folder learns what is above it", async () => {
  const w = await seed();
  const inner = await w.fromOneDrive(PHYSICS_ID, "Physics", PHYSICS, []);
  await w.t.mutation(internal.sourcePlaces.placed, { sourceMountId: inner.sourceMountId, ...PHYSICS, above: [IBDP1.placeKey, IBDP1.driveKey, "no"] });
  expect((await w.t.run((ctx) => ctx.db.get(inner.sourceMountId)))?.aboveKeys).toEqual([IBDP1.placeKey, IBDP1.driveKey]);
  const [a, b] = await w.t.run(async (ctx) => {
    const make = () => ctx.db.insert("sources", { accountId: w.accountId, title: "x", writer: "online", createdAt: 1, updatedAt: 1 });
    return [await make(), await make()] as const;
  });
  expect(await w.t.run((ctx) => nest(ctx, a, b))).toBe(true);
  expect(await w.t.run((ctx) => nest(ctx, b, a))).toBe(false);
  expect(await w.t.run((ctx) => nest(ctx, a, a))).toBe(false);
});
