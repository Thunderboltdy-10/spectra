/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";

/*
 * An opened account (connectionDetails.ts): what syncs through it, grouped
 * the way the drive has it; what needs the person there; what a change would
 * do before it applies; and Files off resting every link until it is on again.
 */

const modules = import.meta.glob("./**/*.ts");
const token = { ciphertext: "x", nonce: "x", authTag: "x", keyVersion: 1 };

async function seed() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Details School", slug: `details-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now,
    });
    const clerkId = `clerk_details_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "details@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const connectionId = await ctx.db.insert("cloudConnections", {
      accountId, provider: "microsoft", externalId: "ms-details", label: "ana@outlook.test", email: "ana@outlook.test", token, state: "active",
      abilities: { files: "on", mail: "on" }, scopes: [], lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    return { accountId, clerkId, connectionId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: "details@example.test", emailVerified: true });
  const begin = (rootExternalId: string, title: string) =>
    me.mutation(api.sourceMounts.begin, { connectionId: ids.connectionId, provider: "microsoft", rootExternalId, title, followsNew: true });
  const work = async (title: string, parentNodeId: Id<"orgNodes">) =>
    (await me.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title, parentNodeId: String(parentNodeId) } as never) as { artifactId: Id<"spectraArtifacts"> }).artifactId;
  const link = (workId: Id<"spectraArtifacts">, sourceMountId: Id<"sourceMounts">, externalId: string) =>
    me.mutation(api.cloudConnections.link, { workId, connectionId: ids.connectionId, kind: "onedrive_docx", externalId, externalTitle: "Essay.docx", sourceMountId });
  const details = () => me.query(api.connectionDetails.forConnection, { connectionId: ids.connectionId });
  return { t, me, ...ids, begin, work, link, details };
}

describe("what syncs through an account", () => {
  it("groups a synced folder under the one that holds it in the drive", async () => {
    const w = await seed();
    const parent = (await w.begin("ROOT1234!101", "IBDP1"))!;
    const child = (await w.begin("HIST1234!202", "History"))!;
    // The parent's walk met the child's folder.
    await w.me.mutation(api.sourceMounts.folderFor, { sourceMountId: parent.sourceMountId, externalId: "HIST1234!202", title: "History", parentExternalId: "ROOT1234!101" });
    const seen = (await w.details())!;
    expect(seen.sources).toHaveLength(2);
    expect(seen.sources.find((row) => row.sourceMountId === child.sourceMountId)?.parentMountId).toBe(parent.sourceMountId);
    expect(seen.sources.find((row) => row.sourceMountId === parent.sourceMountId)).toMatchObject({ parentMountId: null, place: null, state: "synced" });
  });

  it("a parent synced after its child takes the child's folder in, where the person keeps it, with no second copy", async () => {
    const w = await seed();
    const child = (await w.begin("HIST1234!202", "History"))!;
    const unit = (await w.me.mutation(api.sourceMounts.folderFor, { sourceMountId: child.sourceMountId, externalId: "UNIT1234!303", title: "Unit 1", parentExternalId: "HIST1234!202" }))!;
    const parent = (await w.begin("ROOT1234!101", "IBDP1"))!;
    // The parent's walk meets History and History's own folder: both are the ones already there.
    const met = (await w.me.mutation(api.sourceMounts.folderFor, { sourceMountId: parent.sourceMountId, externalId: "HIST1234!202", title: "History", parentExternalId: "ROOT1234!101" }))!;
    expect(met.nodeId).toBe(child.rootNodeId);
    const deeper = (await w.me.mutation(api.sourceMounts.folderFor, { sourceMountId: parent.sourceMountId, externalId: "UNIT1234!303", title: "Unit 1", parentExternalId: "HIST1234!202" }))!;
    expect(deeper.nodeId).toBe(unit.nodeId);
    const historyNode = (await w.t.run((ctx) => ctx.db.get(child.rootNodeId as Id<"orgNodes">)))!;
    expect(historyNode.parentId).not.toBe(parent.rootNodeId);
    expect((await w.details())!.sources.find((row) => row.sourceMountId === child.sourceMountId)?.parentMountId).toBe(parent.sourceMountId);
  });

  it("a child synced after its parent is the folder the parent already brought in", async () => {
    const w = await seed();
    const parent = (await w.begin("ROOT1234!101", "IBDP1"))!;
    const history = (await w.me.mutation(api.sourceMounts.folderFor, { sourceMountId: parent.sourceMountId, externalId: "HIST1234!202", title: "History", parentExternalId: "ROOT1234!101" }))!;
    const child = (await w.begin("HIST1234!202", "History"))!;
    expect(child.rootNodeId).toBe(history.nodeId);
  });

  it("lists a stopped walk with its fix, and Try again starts it over", async () => {
    const w = await seed();
    const begun = (await w.begin("ROOT1234!101", "IBDP1"))!;
    await w.me.mutation(api.sourceMounts.saveWalk, { sourceMountId: begun.sourceMountId, state: "{}", startedAt: Date.now() });
    expect((await w.details())!.sources[0]?.state).toBe("adding");
    for (let tries = 0; tries < 6; tries++) {
      await w.t.run(async (ctx) => {
        const mount = await ctx.db.get(begun.sourceMountId as Id<"sourceMounts">);
        if (mount?.walk) await ctx.db.patch(mount._id, { walk: { ...mount.walk, retryAt: undefined, leaseUntil: undefined } });
      });
      await w.me.mutation(api.sourceMounts.walkFailed, { sourceMountId: begun.sourceMountId, code: "REMOTE_UNAVAILABLE" });
    }
    const stopped = (await w.details())!;
    expect(stopped.issues).toEqual([expect.objectContaining({ kind: "walk-stopped", sourceMountId: begun.sourceMountId })]);
    expect(stopped.sources[0]?.state).toBe("stopped");
    expect(await w.me.mutation(api.connectionDetails.retryWalk, { sourceMountId: begun.sourceMountId })).toEqual({ started: true });
    const again = (await w.details())!;
    expect(again.issues).toEqual([]);
    expect(again.sources[0]?.state).toBe("adding");
  });

  it("gathers files that lost access into one entry, and Keep in Spectra cuts only those", async () => {
    const w = await seed();
    const begun = (await w.begin("ROOT1234!101", "IBDP1"))!;
    const one = await w.work("Essay", begun.rootNodeId as Id<"orgNodes">);
    const two = await w.work("Lab", begun.rootNodeId as Id<"orgNodes">);
    const three = await w.work("Notes", begun.rootNodeId as Id<"orgNodes">);
    const [a, b] = [await w.link(one, begun.sourceMountId, "ESSAY123!1"), await w.link(two, begun.sourceMountId, "LABREP12!2")];
    await w.link(three, begun.sourceMountId, "NOTES123!3");
    await w.t.run(async (ctx) => {
      for (const id of [a, b]) await ctx.db.patch(id, { state: "parked", lastError: "REMOTE_FORBIDDEN" });
    });
    const seen = (await w.details())!;
    expect(seen.issues).toEqual([expect.objectContaining({ kind: "lost-access", count: 2, title: "2 files can't reach Microsoft" })]);
    expect(await w.me.mutation(api.connectionDetails.keepLostInSpectra, { connectionId: w.connectionId })).toEqual({ kept: 2 });
    expect((await w.details())!.issues).toEqual([]);
    expect((await w.details())!.linked).toBe(1);
  });
});

describe("a change shows what it does before it applies", () => {
  it("Files off rests every link without a Needs you, and on again resumes them with no sign-in", async () => {
    const w = await seed();
    const begun = (await w.begin("ROOT1234!101", "IBDP1"))!;
    const essay = await w.work("Essay", begun.rootNodeId as Id<"orgNodes">);
    const bindingId = await w.link(essay, begun.sourceMountId, "ESSAY123!1");

    const preview = (await w.me.query(api.connectionDetails.previewChange, { connectionId: w.connectionId, changes: [{ ability: "files", on: false }] }))!;
    expect(preview.lines[0]).toMatchObject({ tone: "stop" });
    expect(preview.lines[0]!.text).toMatch(/^1 file in 1 synced folder stop syncing with Microsoft\. They stay in Spectra/);

    await w.me.mutation(api.cloudConnections.setAbility, { connectionId: w.connectionId, ability: "files", on: false });
    await w.t.run(async (ctx) => ctx.db.patch(bindingId, { state: "waiting", push: true, dueAt: 0, changedAt: 0 }));
    await w.t.mutation((await import("./_generated/api")).internal.cloudSync.claim, { bindingId });
    const rested = await w.t.run((ctx) => ctx.db.get(bindingId));
    expect(rested).toMatchObject({ state: "parked", lastError: "FILES_OFF" });
    const needs = await w.me.query(api.needsYou.list, { limit: 10 });
    expect(needs.entries).toEqual([]);
    expect((await w.details())!.sources[0]?.state).toBe("off");

    const back = (await w.me.query(api.connectionDetails.previewChange, { connectionId: w.connectionId, changes: [{ ability: "files", on: true }] }))!;
    expect(back.lines).toEqual([expect.objectContaining({ tone: "go" })]);
    expect(await w.me.mutation(api.cloudConnections.setAbility, { connectionId: w.connectionId, ability: "files", on: true })).toEqual({ status: "on" });
    const resumed = await w.t.run((ctx) => ctx.db.get(bindingId));
    expect(resumed?.state).not.toBe("parked");
    expect((await w.t.run((ctx) => ctx.db.get(w.connectionId)))?.filesOffAt).toBeUndefined();
  });

  it("disconnecting says what stays and what goes, either way", async () => {
    const w = await seed();
    const begun = (await w.begin("ROOT1234!101", "IBDP1"))!;
    await w.link(await w.work("Essay", begun.rootNodeId as Id<"orgNodes">), begun.sourceMountId, "ESSAY123!1");
    const keep = (await w.me.query(api.connectionDetails.previewChange, { connectionId: w.connectionId, disconnect: { remove: false } }))!;
    expect(keep.lines.map((line) => line.text)).toEqual(expect.arrayContaining([
      "1 file and 1 synced folder stay in Spectra as copies and stop syncing.",
      expect.stringMatching(/within 180 days/),
      "Nothing changes in Microsoft.",
    ]));
    const trash = (await w.me.query(api.connectionDetails.previewChange, { connectionId: w.connectionId, disconnect: { remove: true } }))!;
    expect(trash.lines[0]).toEqual({ tone: "stop", text: "1 file and 1 synced folder go to Trash, restorable for 30 days." });
  });

  it("another person's account says nothing", async () => {
    const w = await seed();
    const stranger = w.t.withIdentity({ subject: "clerk_nobody", email: "nobody@example.test", emailVerified: true });
    expect(await stranger.query(api.connectionDetails.forConnection, { connectionId: w.connectionId })).toBeNull();
  });
});
