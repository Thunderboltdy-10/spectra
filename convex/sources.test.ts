/// <reference types="vite/client" />
import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { attachComputerRoute, computerMayWrite, onlineMayWrite, sameFileOnline } from "./sourcesShared";
import { removeMountsForConnection } from "./sourceMountsShared";
import { saveConnectionFor } from "./cloudConnections";

/*
 * Sources and routes (02-sync.md, "Sources and routes"): what a person syncs
 * is one source whatever way it travels; the same file reached two ways is
 * one work; one route writes; switching account (and back) keeps every work.
 */

const modules = import.meta.glob("./**/*.ts");
const PLACE = "a".repeat(64);
const HASH = "b".repeat(64);
const OTHER_HASH = "c".repeat(64);
const token = { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 };
const CREDENTIAL = "sources-test-credential-0000000000001";
const DRIVE = "e".repeat(64);

async function seed() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Sources School", slug: `sources-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const clerkId = `clerk_sources_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "sources@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const connection = (externalId: string, email: string) => ctx.db.insert("cloudConnections", {
      accountId, provider: "microsoft", externalId, label: email, email, token, state: "active", lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    const first = await connection("ms-first", "ana@outlook.test");
    const second = await connection("ms-second", "ana@school.test");
    const credentialHash = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(CREDENTIAL))),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const deviceId = await ctx.db.insert("bridgeDevices", {
      accountId, name: "THUNDERBOLTDY10", platform: "windows", credentialHash, protocolVersion: "1", appVersion: "0.3.1",
      pairedAt: now, lastSeenAt: now, state: "active",
    });
    return { accountId, schoolId, clerkId, first, second, deviceId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: "sources@example.test", emailVerified: true });
  const folder = async (name: string, parentId: Id<"orgNodes"> | null = null) =>
    (await me.mutation(api.orgTree.createFolder, { name, parentId } as never) as { nodeId: Id<"orgNodes"> }).nodeId;
  const work = async (title: string, parentNodeId: Id<"orgNodes">, blueprintKey = "document") =>
    (await me.mutation(api.spectraArtifacts.create, { blueprintKey, title, parentNodeId: String(parentNodeId) } as never) as { artifactId: Id<"spectraArtifacts"> }).artifactId;
  /** IBDP1 synced from a computer, inside OneDrive. */
  const computerFolder = async (keys: { cloudKey?: string; driveKey?: string } = { cloudKey: PLACE }) => {
    const rootNodeId = await folder("IBDP1");
    const mountId = await t.run(async (ctx) => {
      const now = Date.now();
      return ctx.db.insert("bridgeMounts", {
        accountId: ids.accountId, deviceId: ids.deviceId, rootLabel: "IBDP1", grantId: "grant_1", rootKey: "d".repeat(64), rootOrgNodeId: rootNodeId,
        state: "active", fileCount: 0, doubleSyncRisk: false, ...keys, createdAt: now, updatedAt: now,
      });
    });
    const sourceId = await t.run(async (ctx) => attachComputerRoute(ctx, (await ctx.db.get(mountId))!));
    return { rootNodeId, mountId, sourceId: sourceId! };
  };
  const online = (connectionId: Id<"cloudConnections">, extra: { placeKey?: string; driveKey?: string; joinSourceId?: Id<"sources">; rootExternalId?: string } = {}) =>
    me.mutation(api.sourceMounts.begin, {
      connectionId, provider: "microsoft", rootExternalId: extra.rootExternalId ?? "ROOT1234!101", title: "IBDP1", followsNew: true,
      ...(extra.placeKey ? { placeKey: extra.placeKey } : {}), ...(extra.driveKey ? { driveKey: extra.driveKey } : {}), ...(extra.joinSourceId ? { joinSourceId: extra.joinSourceId } : {}),
    });
  const link = (workId: Id<"spectraArtifacts">, connectionId: Id<"cloudConnections">, sourceMountId: Id<"sourceMounts">, externalId: string, sha256?: string) =>
    me.mutation(api.cloudConnections.link, { workId, connectionId, kind: "onedrive_docx", externalId, externalTitle: "Essay.docx", sourceMountId, ...(sha256 ? { sha256 } : {}) });
  const localCopy = (workId: Id<"spectraArtifacts">, mountId: Id<"bridgeMounts">, relativePath: string, contentHash: string) =>
    t.run((ctx) => ctx.db.insert("workReplicas", {
      accountId: ids.accountId, workId, kind: "local", deviceId: ids.deviceId, mountId, localResourceId: `res-${relativePath}`, relativePath,
      nativeFormat: "docx", revision: contentHash, contentHash, state: "current", updatedAt: Date.now(),
    }));
  const get = <T extends "sources" | "sourceMounts" | "orgNodes" | "cloudConnections">(id: Id<T>) => t.run((ctx) => ctx.db.get(id)) as Promise<Doc<T> | null>;
  return { t, me, ...ids, folder, work, computerFolder, online, link, localCopy, get };
}

describe("one source, several routes", () => {
  it("joins the same OneDrive folder reached online to the computer's source, in the same Library folder", async () => {
    const w = await seed();
    const computer = await w.computerFolder();
    expect((await w.get(computer.sourceId))?.writer).toBe("computer");
    const physics = await w.folder("Physics", computer.rootNodeId);

    const begun = (await w.online(w.first, { placeKey: PLACE }))!;
    expect(begun.rootNodeId).toBe(computer.rootNodeId);
    expect(begun.sourceId).toBe(computer.sourceId);
    // Microsoft first: the online route writes once it is there.
    expect((await w.get(computer.sourceId))?.writer).toBe("online");
    // The computer's folders are the route's folders: nothing made twice.
    const sub = await w.me.mutation(api.sourceMounts.folderFor, { sourceMountId: begun.sourceMountId, externalId: "PHYS1234!7", title: "Physics", parentExternalId: "ROOT1234!101" });
    expect(sub.nodeId).toBe(physics);

    const listed = await w.me.query(api.sources.list, {});
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ writer: "online", canChooseWriter: true, title: "IBDP1" });
    expect(listed[0]!.computers[0]).toMatchObject({ device: "THUNDERBOLTDY10", live: true });
    expect(listed[0]!.online[0]).toMatchObject({ account: expect.any(String), live: true, writes: true });
  });

  it("tells two accounts' drives apart by their drive keys, and finds a work or school drive by its key alone", async () => {
    const DRIVE_A = "1".repeat(64);
    const DRIVE_B = "2".repeat(64);
    const w = await seed();
    const computer = await w.computerFolder({ cloudKey: PLACE, driveKey: DRIVE_A });
    expect(await w.get(computer.sourceId)).toMatchObject({ placeKey: PLACE, driveKey: DRIVE_A });
    // Another person's personal OneDrive: the same path, another drive.
    const other = (await w.online(w.first, { placeKey: PLACE, driveKey: DRIVE_B }))!;
    expect(other.sourceId).not.toBe(computer.sourceId);
    // The same drive through another account's connection (a work drive has no path-only key).
    const same = (await w.online(w.second, { driveKey: DRIVE_A }))!;
    expect(same.sourceId).toBe(computer.sourceId);
    expect(same.rootNodeId).toBe(computer.rootNodeId);

    // An older Bridge that sends no drive key still joins by the path, unless the source names another drive.
    const older = await w.t.run(async (ctx) => {
      const now = Date.now();
      const sourceId = await ctx.db.insert("sources", { accountId: w.accountId, title: "Old", placeKey: "9".repeat(64), writer: "online", createdAt: now, updatedAt: now });
      const mountId = await ctx.db.insert("bridgeMounts", {
        accountId: w.accountId, deviceId: w.deviceId, rootLabel: "Old", grantId: "grant_2", rootKey: "8".repeat(64),
        state: "active", fileCount: 0, doubleSyncRisk: false, cloudKey: "9".repeat(64), createdAt: now, updatedAt: now,
      });
      return { sourceId, attached: await attachComputerRoute(ctx, (await ctx.db.get(mountId))!) };
    });
    expect(older.attached).toBe(older.sourceId);
  });

  it("switches a computer's folder to an account in place: found by its names and place, the same works", async () => {
    const w = await seed();
    const computer = await w.computerFolder({ cloudKey: PLACE, driveKey: "1".repeat(64) });
    const place = await w.me.query(api.sources.placeOf, { sourceId: computer.sourceId });
    expect(place).toMatchObject({ title: "IBDP1", names: ["IBDP1"], placeKey: PLACE, driveKey: "1".repeat(64), connections: [] });
    const essay = await w.work("Essay", computer.rootNodeId);
    await w.localCopy(essay, computer.mountId, "Essay.docx", HASH);

    const begun = (await w.online(w.first, { joinSourceId: computer.sourceId, placeKey: PLACE, driveKey: "1".repeat(64) }))!;
    expect(begun.sourceId).toBe(computer.sourceId);
    expect(begun.rootNodeId).toBe(computer.rootNodeId);
    expect(await w.get(computer.sourceId)).toMatchObject({ writer: "online", writerNote: "switched" });
    // The file online with the same bytes is the work the computer brought: it links, nothing comes in twice.
    const same = await w.me.query(api.sources.sameFile, {
      provider: "microsoft", sourceMountId: begun.sourceMountId, parentNodeId: String(computer.rootNodeId), title: "Essay", sha256: HASH, want: "work", blueprint: "document",
    });
    expect(same).toMatchObject({ match: "link", workId: essay });
    const listed = await w.me.query(api.sources.list, {});
    expect(listed[0]!.computers[0]).toMatchObject({ device: "THUNDERBOLTDY10", live: true, writes: false });
  });

  it("a folder somewhere else in the drive is a source of its own", async () => {
    const w = await seed();
    const computer = await w.computerFolder();
    const begun = (await w.online(w.first, { placeKey: "e".repeat(64) }))!;
    expect(begun.sourceId).not.toBe(computer.sourceId);
    expect(begun.rootNodeId).not.toBe(computer.rootNodeId);
  });
});

describe("the same file is found, never brought in twice", () => {
  it("by its bytes or its name inside the source, and only reported elsewhere", async () => {
    const w = await seed();
    const computer = await w.computerFolder();
    const begun = (await w.online(w.first, { placeKey: PLACE }))!;
    // On the computer, by its bytes: the online route joins the same work.
    const fromComputer = await w.work("Lab report", computer.rootNodeId);
    await w.localCopy(fromComputer, computer.mountId, "Lab report.docx", HASH);
    expect(await w.me.query(api.sources.sameFile, { provider: "microsoft", sourceMountId: begun.sourceMountId, parentNodeId: computer.rootNodeId, title: "Lab report.docx", sha256: HASH, want: "work", blueprint: "document" }))
      .toEqual({ match: "link", workId: fromComputer });
    // A Spectra work of the same kind and name where the file lands: the file links to it.
    const essay = await w.work("Essay", computer.rootNodeId);
    expect(await w.me.query(api.sources.sameFile, { provider: "microsoft", sourceMountId: begun.sourceMountId, parentNodeId: computer.rootNodeId, title: "Essay", want: "work", blueprint: "document" }))
      .toEqual({ match: "link", workId: essay });
    // Not a spreadsheet of that name.
    expect(await w.me.query(api.sources.sameFile, { provider: "microsoft", sourceMountId: begun.sourceMountId, parentNodeId: computer.rootNodeId, title: "Essay", want: "work", blueprint: "sheets" }))
      .toBeNull();
    // Elsewhere in the Library, the same bytes: said, not linked.
    const history = await w.folder("History");
    const elsewhere = await w.work("Treaty notes", history);
    const other = (await w.online(w.second, { rootExternalId: "OTHER123!5" }))!;
    await w.link(elsewhere, w.second, other.sourceMountId, "TREATY12!9", OTHER_HASH);
    expect(await w.me.query(api.sources.sameFile, { provider: "microsoft", title: "Treaty notes", sha256: OTHER_HASH, want: "work", blueprint: "document" }))
      .toEqual({ match: "elsewhere", workId: elsewhere, title: "Treaty notes", placeName: "History" });
  });

  it("a computer's file already linked online stays with the online route", async () => {
    const w = await seed();
    const begun = (await w.online(w.first, { placeKey: PLACE }))!;
    const essay = await w.work("Essay", begun.rootNodeId);
    await w.link(essay, w.first, begun.sourceMountId, "ESSAY123!2", HASH);
    const mountId = await w.t.run(async (ctx) => {
      const now = Date.now();
      return ctx.db.insert("bridgeMounts", {
        accountId: w.accountId, deviceId: w.deviceId, rootLabel: "IBDP1", grantId: "grant_2", rootKey: "f".repeat(64), rootOrgNodeId: begun.rootNodeId,
        state: "active", fileCount: 0, doubleSyncRisk: false, cloudKey: PLACE, createdAt: now, updatedAt: now,
      });
    });
    const mount = await w.t.run(async (ctx) => {
      await attachComputerRoute(ctx, (await ctx.db.get(mountId))!);
      return (await ctx.db.get(mountId))!;
    });
    expect(mount.sourceId).toBe(begun.sourceId);
    // By its bytes, and by its path when the bytes moved on.
    expect(await w.t.run((ctx) => sameFileOnline(ctx, { accountId: w.accountId, mount, relativePath: "Essay.docx", title: "Essay", contentHash: HASH }))).toBe(essay);
    expect(await w.t.run((ctx) => sameFileOnline(ctx, { accountId: w.accountId, mount, relativePath: "Essay.docx", title: "Essay", contentHash: OTHER_HASH }))).toBe(essay);
    expect(await w.t.run((ctx) => sameFileOnline(ctx, { accountId: w.accountId, mount, relativePath: "Other.docx", title: "Other" }))).toBeNull();
  });
});

describe("one route writes", () => {
  it("leaves a file reached both ways to the writer, and moves writing when a route goes", async () => {
    const w = await seed();
    const computer = await w.computerFolder();
    const begun = (await w.online(w.first, { placeKey: PLACE }))!;
    const essay = await w.work("Essay", computer.rootNodeId);
    const bindingId = await w.link(essay, w.first, begun.sourceMountId, "ESSAY123!2");
    await w.localCopy(essay, computer.mountId, "Essay.docx", HASH);
    const check = () => w.t.run(async (ctx) => {
      const mount = await ctx.db.get(computer.mountId);
      const binding = (await ctx.db.get(bindingId))!;
      return { computer: await computerMayWrite(ctx, essay, mount), online: await onlineMayWrite(ctx, binding) };
    });
    expect(await check()).toEqual({ computer: false, online: true });
    await w.me.mutation(api.sources.chooseWriter, { sourceId: computer.sourceId, writer: "computer" });
    expect(await check()).toEqual({ computer: true, online: false });
    // The computer goes: online writes by itself.
    await w.t.run((ctx) => ctx.db.patch(computer.mountId, { state: "detached" }));
    expect(await check()).toEqual({ computer: false, online: true });
    await expect(w.me.mutation(api.sources.chooseWriter, { sourceId: computer.sourceId, writer: "computer" })).rejects.toThrow("ROUTE_UNAVAILABLE");
  });
});

describe("switching account", () => {
  it("cuts the old links, keeps the works, and switching back walks the old folder again", async () => {
    const w = await seed();
    const first = (await w.online(w.first))!;
    const essay = await w.work("Essay", first.rootNodeId);
    await w.link(essay, w.first, first.sourceMountId, "ESSAY123!2", HASH);

    const second = (await w.online(w.second, { joinSourceId: first.sourceId, rootExternalId: "NEWROOT1!3" }))!;
    expect(second.rootNodeId).toBe(first.rootNodeId);
    expect(second.sourceId).toBe(first.sourceId);
    expect((await w.get(first.sourceMountId))).toMatchObject({ state: "stopped", retiredAt: expect.any(Number) });
    const links = await w.t.run((ctx) => ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", essay)).collect());
    expect(links).toHaveLength(0);
    expect((await w.t.run((ctx) => ctx.db.get(essay)))?.status).toBe("active");
    // The new account's copy of the file finds the work by its bytes.
    expect(await w.me.query(api.sources.sameFile, { provider: "microsoft", sourceMountId: second.sourceMountId, parentNodeId: second.rootNodeId, title: "Essay", sha256: HASH, want: "work", blueprint: "document" }))
      .toEqual({ match: "link", workId: essay });

    const [view] = await w.me.query(api.sources.list, {});
    expect(view!.former).toEqual([expect.objectContaining({ sourceMountId: first.sourceMountId, canSwitchBack: true })]);

    await w.me.mutation(api.sources.switchBack, { sourceId: first.sourceId, sourceMountId: first.sourceMountId });
    const back = await w.get(first.sourceMountId);
    expect(back).toMatchObject({ state: "active", walk: expect.objectContaining({ failures: 0 }) });
    expect(back?.retiredAt).toBeUndefined();
    expect((await w.get(second.sourceMountId))?.retiredAt).toEqual(expect.any(Number));
  });

  it("keeps a disconnected account's folders and picks them up when it signs in again", async () => {
    const w = await seed();
    const first = (await w.online(w.first))!;
    await w.t.run(async (ctx) => {
      await removeMountsForConnection(ctx, w.first);
      await ctx.db.delete(w.first);
    });
    expect(await w.get(first.sourceMountId)).toMatchObject({
      state: "stopped", formerAccount: { provider: "microsoft", externalId: "ms-first", label: "ana@outlook.test" },
    });
    const again = await w.t.run((ctx) => saveConnectionFor(ctx, w.accountId, {
      provider: "microsoft", externalId: "ms-first", label: "ana@outlook.test", email: "ana@outlook.test", token,
    } as never));
    const back = await w.get(first.sourceMountId);
    expect(back).toMatchObject({ connectionId: again, state: "active", rootNodeId: first.rootNodeId, walk: expect.objectContaining({ failures: 0 }) });
    expect(back?.retiredAt).toBeUndefined();
  });
});

describe("a OneDrive folder synced online before place keys", () => {
  /** The computer adds IBDP1 from its OneDrive: the Bridge knows where it is in the drive. */
  const addOnComputer = (w: Awaited<ReturnType<typeof seed>>, grant = "grant_a1", rootKey = "7".repeat(64)) =>
    w.t.mutation(api.bridgeSync.registerMount, {
      credential: CREDENTIAL, rootLabel: "IBDP1", grantId: grant, rootKey, scanId: crypto.randomUUID(), fileCount: 1,
      doubleSyncRisk: false, ownerLockPaths: [], cloudKey: PLACE, driveKey: DRIVE,
    });
  const discover = (w: Awaited<ReturnType<typeof seed>>, mountId: Id<"bridgeMounts">) =>
    w.t.mutation(api.bridgeSync.discoverResourcesPage, {
      credential: CREDENTIAL, mountId,
      resources: [{ localResourceId: "lr_" + "a".repeat(16), relativePath: "Essay.docx", size: 12, contentHash: HASH, nativeFormat: "docx" }],
    }) as Promise<{ registrations: Array<{ skipped?: boolean; reason?: string }> }>;
  const mountOf = (w: Awaited<ReturnType<typeof seed>>, id: Id<"bridgeMounts">) => w.t.run((ctx) => ctx.db.get(id));

  it("waits for Microsoft's answer, then joins the online folder: one Library folder, nothing brought in twice", async () => {
    vi.useFakeTimers();
    try {
      const w = await seed();
      const begun = (await w.online(w.first))!;
      expect((await w.get(begun.sourceMountId))?.driveKey).toBeUndefined();

      const mountId = await addOnComputer(w);
      const held = (await mountOf(w, mountId))!;
      expect(held.placingUntil).toBeGreaterThan(Date.now());
      expect(held.rootOrgNodeId).not.toBe(begun.rootNodeId);
      expect((await w.get(begun.sourceMountId))?.placeAskedAt).toBe(Date.now());
      // Its files wait: the Bridge tries again.
      expect((await discover(w, mountId)).registrations[0]).toMatchObject({ skipped: true, reason: "placing" });
      // Its folders too: none is made, and the Bridge reports them again.
      expect(await w.t.mutation(api.bridgeFolders.report, { credential: CREDENTIAL, mountId, folders: [{ path: "Essays", folderId: "fs-essays" }], complete: true }))
        .toMatchObject({ again: true, made: 0 });
      // A folder an older server made meanwhile stands for one on the computer.
      const stray = await w.folder("Physics", held.rootOrgNodeId!);
      await w.t.run((ctx) => ctx.db.patch(stray, { bridgeFolder: { mountId, path: "Physics" } }));

      const answer = await w.t.mutation(internal.sourcePlaces.placed, { sourceMountId: begun.sourceMountId, placeKey: PLACE, driveKey: DRIVE });
      expect(answer).toEqual({ state: "placed", joined: 1 });
      const joined = (await mountOf(w, mountId))!;
      expect(joined).toMatchObject({ sourceId: begun.sourceId, rootOrgNodeId: begun.rootNodeId });
      expect(joined.placingUntil).toBeUndefined();
      // The folder and source made for it a moment ago are gone; the online one knows its place now.
      expect((await w.get(held.rootOrgNodeId!))?.deletedAt).toBeDefined();
      // Unhooked from the computer before it went: the Trash here deletes nothing there.
      expect((await w.get(stray))?.bridgeFolder).toBeUndefined();
      expect(await w.t.run((ctx) => ctx.db.get(held.sourceId!))).toBeNull();
      expect(await w.get(begun.sourceId)).toMatchObject({ placeKey: PLACE, driveKey: DRIVE, writer: "online" });
      expect(await w.get(begun.sourceMountId)).toMatchObject({ placeKey: PLACE, driveKey: DRIVE });
      expect((await discover(w, mountId)).registrations[0]?.reason).not.toBe("placing");
      // The online folder's own sub-folders now stand for the computer's: none is made twice,
      // not even in a class named like one, and a tool's folder never becomes one.
      const physics = await w.folder("Physics", begun.rootNodeId);
      const physicsClass = await w.folder("Physics HL");
      await w.t.run((ctx) => ctx.db.patch(physicsClass, { kind: "workspace" }));
      const folders = [
        { path: "Physics", folderId: "fs-physics" },
        { path: "Physics/node_modules", folderId: "fs-modules" },
        { path: "Physics/node_modules/pkg", folderId: "fs-pkg" },
        { path: "Physics/.git", folderId: "fs-git" },
      ];
      expect(await w.t.mutation(api.bridgeFolders.report, { credential: CREDENTIAL, mountId, folders, complete: true }))
        .toMatchObject({ made: 0 });
      expect((await w.get(physics))?.bridgeFolder).toEqual({ mountId, path: "Physics", fsId: "fs-physics" });
      const stamped = await w.t.run((ctx) => ctx.db.query("orgNodes").withIndex("by_bridge_folder", (q) => q.eq("bridgeFolder.mountId", mountId)).collect());
      expect(stamped.filter((node) => node.deletedAt === undefined).map((node) => node.bridgeFolder?.path)).toEqual(["Physics"]);
      expect(await w.t.run((ctx) => ctx.db.query("orgNodes").filter((q) => q.eq(q.field("parentId"), physicsClass)).collect())).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes on as a folder of its own when the answer is elsewhere, missing, or late, and asks once a day at most", async () => {
    vi.useFakeTimers();
    try {
      const w = await seed();
      const elsewhere = (await w.online(w.first))!;
      const first = await addOnComputer(w);
      // Another place: the computer folder stops waiting, where it was.
      expect(await w.t.mutation(internal.sourcePlaces.placed, { sourceMountId: elsewhere.sourceMountId, placeKey: OTHER_HASH, driveKey: "f".repeat(64) }))
        .toEqual({ state: "placed", joined: 0 });
      expect((await mountOf(w, first))?.placingUntil).toBeUndefined();

      const other = await seed();
      const silent = (await other.online(other.first))!;
      const second = await addOnComputer(other);
      // No answer (Microsoft failed): the same.
      expect(await other.t.mutation(internal.sourcePlaces.placed, { sourceMountId: silent.sourceMountId })).toEqual({ state: "unknown", joined: 0 });
      expect((await mountOf(other, second))?.placingUntil).toBeUndefined();

      const late = await seed();
      const quiet = (await late.online(late.first))!;
      const third = await addOnComputer(late);
      expect((await discover(late, third)).registrations[0]?.reason).toBe("placing");
      // No answer in time: its files come in anyway.
      vi.advanceTimersByTime(90_001);
      expect((await discover(late, third)).registrations[0]?.reason).not.toBe("placing");
      // A second computer folder the same day: not asked again, so it doesn't wait.
      const askedAt = (await late.get(quiet.sourceMountId))?.placeAskedAt;
      const fourth = await addOnComputer(late, "grant_a2", "8".repeat(64));
      expect((await mountOf(late, fourth))?.placingUntil).toBeUndefined();
      expect((await late.get(quiet.sourceMountId))?.placeAskedAt).toBe(askedAt);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a computer folder with no online folders to ask about never waits", async () => {
    const w = await seed();
    const mountId = await addOnComputer(w);
    expect((await mountOf(w, mountId))?.placingUntil).toBeUndefined();
  });
});

describe("backfill", () => {
  it("gives every synced folder a source and stops", async () => {
    vi.useFakeTimers();
    try {
      const w = await seed();
      const rootNodeId = await w.folder("Maths");
      const otherRoot = await w.folder("Notes");
      const { bridgeMountId, sourceMountId } = await w.t.run(async (ctx) => {
        const now = Date.now();
        const bridgeMountId = await ctx.db.insert("bridgeMounts", {
          accountId: w.accountId, deviceId: w.deviceId, rootLabel: "Maths", grantId: "grant_3", rootKey: "9".repeat(64), rootOrgNodeId: rootNodeId,
          state: "active", fileCount: 3, doubleSyncRisk: false, createdAt: now, updatedAt: now,
        });
        const sourceMountId = await ctx.db.insert("sourceMounts", {
          accountId: w.accountId, connectionId: w.first, provider: "microsoft", rootExternalId: "NOTES123!1", rootTitle: "Notes", rootNodeId: otherRoot,
          state: "active", followsNew: true, fileCount: 0, folderCount: 0, createdAt: now, updatedAt: now,
        });
        return { bridgeMountId, sourceMountId };
      });
      await w.t.mutation(internal.sources.backfill, {});
      await w.t.finishAllScheduledFunctions(vi.runAllTimers);
      const [bridge, cloud] = await w.t.run(async (ctx) => [await ctx.db.get(bridgeMountId), await ctx.db.get(sourceMountId)] as const);
      expect(bridge?.sourceId).toBeTruthy();
      expect(cloud?.sourceId).toBeTruthy();
      // The OneDrive folder from before place keys was asked about, once.
      expect(cloud?.placeAskedAt).toBeDefined();
      // Run again: nothing new is made.
      const before = await w.t.run((ctx) => ctx.db.query("sources").collect());
      await w.t.mutation(internal.sources.backfill, {});
      await w.t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await w.t.run((ctx) => ctx.db.query("sources").collect())).toHaveLength(before.length);
      expect((await w.t.run((ctx) => ctx.db.get(sourceMountId)))?.placeAskedAt).toBe(cloud?.placeAskedAt);
    } finally {
      vi.useRealTimers();
    }
  });
});
