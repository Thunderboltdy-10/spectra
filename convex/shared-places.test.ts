/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { whyStaysOnline } from "./deviceMovesShared";
import schema from "./schema";
import { sweepEndedWorks } from "./workChats";
import { pumpTimers } from "../src/test/convex-timers";

/*
 * Folders and works shared with people (docs/workspace/11, "Folders and
 * works"): who may open what is worked out from where a thing is, so moving
 * it, keeping it private or taking someone off works at once, and nobody is
 * ever shown another person's chat.
 */

const modules = import.meta.glob("./**/*.ts");
const doc = (text: string) => ({ blocks: [{ id: "p", type: "paragraph", text }] });

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const school = (name: string) => ctx.db.insert("schools", { name, slug: `${name}-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const north = await school("north");
    const south = await school("south");
    const person = async (name: string, schoolId: Id<"schools">) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    return { north, ana: await person("ana", north), ben: await person("ben", north), cleo: await person("cleo", north), dev: await person("dev", south) };
  });
  const as = (name: string) => t.withIdentity({ subject: name, email: `${name}@example.test`, emailVerified: true });
  const people = { ana: as("ana"), ben: as("ben"), cleo: as("cleo"), dev: as("dev") };
  type Person = (typeof people)["ana"];
  const make = async (who: Person, title: string, blueprintKey: "document" | "quiz" | "whiteboard" | "timetable" | "planner_task" = "document") => {
    const { artifactId } = await who.mutation(api.spectraArtifacts.create, { blueprintKey, title, content: doc(title) });
    return artifactId as Id<"spectraArtifacts">;
  };
  const place = (accountId: Id<"accounts">, artifactId: Id<"spectraArtifacts">) =>
    t.run(async (ctx) => (await ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", accountId).eq("kind", "work").eq("sourceId", artifactId)).first())!);
  const folderFor = (accountId: Id<"accounts">, name: string, parentId: Id<"orgNodes"> | null = null) =>
    t.run((ctx) => ctx.db.insert("orgNodes", { accountId, schoolId: ids.north, parentId, kind: "folder", name, orderKey: name, createdAt: Date.now(), updatedAt: Date.now() }));
  const share = async (from: Person, resourceType: "folder" | "work" | "workspace", resourceId: string, invitee: "ben" | "cleo", level: "read" | "modify" = "read") => {
    const { invitationId } = await from.mutation(api.authority.invite, { resourceType, resourceId, inviteeAccountId: ids[invitee], level });
    return await people[invitee].mutation(api.authority.acceptShareInvitation, { invitationId });
  };
  const may = async (who: Person, artifactId: Id<"spectraArtifacts">) => (await who.query(api.authority.access, { resourceType: "artifact", resourceId: artifactId })).level;
  return { t, ids, ...people, make, place, folderFor, share, may };
}
type World = Awaited<ReturnType<typeof setup>>;

async function essayInFolder(w: World, level: "read" | "modify" = "read") {
  const folderId = await w.folderFor(w.ids.ana, "Biology");
  const essay = await w.make(w.ana, "Essay");
  const node = await w.place(w.ids.ana, essay);
  await w.ana.mutation(api.orgTree.move, { nodeIds: [node._id], parentId: folderId });
  const accepted = await w.share(w.ana, "folder", folderId, "ben", level);
  return { folderId, essay, nodeId: node._id, grantId: accepted.grantId };
}

describe("a space", () => {
  it("takes what a member puts in it: its owner and the others can open it, until it is taken out or they are taken off", async () => {
    const w = await setup();
    const workspaceId = await w.ana.mutation(api.spectraWorkspaces.create, { title: "Group" });
    const { grantId } = await w.share(w.ana, "workspace", workspaceId, "ben", "modify");
    await w.share(w.ana, "workspace", workspaceId, "cleo");
    const { artifactId } = await w.ben.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Ben's part", content: doc("x"), workspaceId });
    const bens = artifactId as Id<"spectraArtifacts">;
    expect(await w.may(w.ana, bens)).toBeNull();
    const putIt = () => w.ben.mutation(api.sharedPlaces.put, { type: "space", id: workspaceId, artifactIds: [bens] });
    await putIt();
    expect(await w.may(w.ana, bens)).toBe("modify");
    expect(await w.may(w.cleo, bens)).toBe("read");
    expect(await w.may(w.dev, bens)).toBeNull();
    expect(await w.ana.query(api.workspaceSharing.sharedWorks, { workspaceId })).toMatchObject([{ title: "Group", works: [{ name: "Ben's part", author: "ben", mine: false }] }]);
    await w.ana.mutation(api.sharedPlaces.takeOut, { type: "space", id: workspaceId, artifactId: bens });
    expect(await w.may(w.cleo, bens)).toBeNull();
    await putIt();
    await w.ana.mutation(api.authority.revoke, { resourceType: "workspace", resourceId: workspaceId, grantId });
    expect(await w.may(w.ana, bens)).toBeNull();
  });

  it("shares what a member makes in it at once, when it shares new work", async () => {
    const w = await setup();
    const workspaceId = await w.ana.mutation(api.spectraWorkspaces.create, { title: "Group" });
    await w.ana.mutation(api.workspaceSharing.setShareNewWork, { workspaceId, shareNewWork: true });
    await w.share(w.ana, "workspace", workspaceId, "ben", "modify");
    const { artifactId } = await w.ben.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Ben's part", content: doc("x"), workspaceId });
    expect(await w.may(w.ana, artifactId as Id<"spectraArtifacts">)).toBe("modify");
  });
});

describe("a shared folder", () => {
  it("shares what is in it, now and later, with the people in it alone", async () => {
    const w = await setup();
    const { folderId, essay } = await essayInFolder(w);
    expect(await w.may(w.ben, essay)).toBe("read");
    expect(await w.may(w.cleo, essay)).toBeNull();
    expect(await w.may(w.dev, essay)).toBeNull();

    const later = await w.make(w.ana, "Later");
    expect(await w.may(w.ben, later)).toBeNull();
    const inside = await w.folderFor(w.ids.ana, "Cells", folderId);
    await w.ana.mutation(api.orgTree.move, { nodeIds: [(await w.place(w.ids.ana, later))._id], parentId: inside });
    expect(await w.may(w.ben, later)).toBe("read");

    const seen = await w.ben.query(api.sharedPlaces.folder, { folderId });
    expect(seen).toMatchObject({ name: "Biology", mine: false, level: "read", folders: [{ name: "Cells" }], works: [{ name: "Essay", author: "ana", mine: false, accessLevel: "read" }] });
    expect((await w.ben.query(api.sharedPlaces.folder, { folderId: inside }))?.crumbs.map((crumb) => crumb.name)).toEqual(["Biology", "Cells"]);
    expect(await w.cleo.query(api.sharedPlaces.folder, { folderId })).toBeNull();
    expect(await w.ben.query(api.sharedPlaces.foldersWithMe, {})).toMatchObject([{ name: "Biology", owner: { name: "ana" } }]);
  });

  it("lets go at once of what is moved out, kept private or put in Trash", async () => {
    const w = await setup();
    const { folderId, essay, nodeId } = await essayInFolder(w, "modify");
    expect(await w.may(w.ben, essay)).toBe("modify");
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [nodeId], private: true });
    expect(await w.may(w.ben, essay)).toBeNull();
    expect((await w.ben.query(api.sharedPlaces.folder, { folderId }))?.works).toEqual([]);
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [nodeId], private: false });
    expect(await w.may(w.ben, essay)).toBe("modify");

    const elsewhere = await w.folderFor(w.ids.ana, "Mine");
    await w.ana.mutation(api.orgTree.move, { nodeIds: [nodeId], parentId: elsewhere });
    expect(await w.may(w.ben, essay)).toBeNull();
    await w.ana.mutation(api.orgTree.move, { nodeIds: [nodeId], parentId: folderId });
    await w.ana.mutation(api.orgTree.trash, { nodeIds: [folderId] });
    expect(await w.may(w.ben, essay)).toBeNull();
    expect(await w.ben.query(api.sharedPlaces.foldersWithMe, {})).toEqual([]);
  });

  it("shares nothing an assistant moves into it until its person does, and leaves alone what was shared there already", async () => {
    const w = await setup();
    const { folderId, essay, nodeId } = await essayInFolder(w);
    const inside = await w.folderFor(w.ids.ana, "Cells", folderId);
    const diary = await w.make(w.ana, "Diary");
    const diaryNode = (await w.place(w.ids.ana, diary))._id;
    const box = await w.folderFor(w.ids.ana, "Box");
    const letter = await w.make(w.ana, "Letter");
    await w.ana.mutation(api.orgTree.move, { nodeIds: [(await w.place(w.ids.ana, letter))._id], parentId: box });
    expect((await w.ana.mutation(api.orgTree.move, { nodeIds: [diaryNode, box, nodeId], parentId: inside, byAi: true })).keptPrivate).toEqual([diaryNode, box]);
    expect([await w.may(w.ben, diary), await w.may(w.ben, letter), await w.may(w.ben, essay)]).toEqual([null, null, "read"]);
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [diaryNode], private: false });
    expect(await w.may(w.ben, diary)).toBe("read");

    // A space that shares new work is the same.
    const workspaceId = await w.ana.mutation(api.spectraWorkspaces.create, { title: "Group" });
    await w.ana.mutation(api.workspaceSharing.setShareNewWork, { workspaceId, shareNewWork: true });
    await w.share(w.ana, "workspace", workspaceId, "cleo");
    const spaceNode = await w.t.run(async (ctx) => (await ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", w.ids.ana).eq("kind", "workspace").eq("sourceId", workspaceId)).first())!._id);
    const byAi = await w.make(w.ana, "Moved by AI");
    const byHand = await w.make(w.ana, "Moved by hand");
    await w.ana.mutation(api.orgTree.move, { nodeIds: [(await w.place(w.ids.ana, byAi))._id], parentId: spaceNode, byAi: true });
    await w.ana.mutation(api.orgTree.move, { nodeIds: [(await w.place(w.ids.ana, byHand))._id], parentId: spaceNode });
    expect([await w.may(w.cleo, byAi), await w.may(w.cleo, byHand)]).toEqual([null, "read"]);
  });

  it("closes what is in a folder in Trash, also while a big one is still going there", async () => {
    const w = await setup();
    const { folderId } = await essayInFolder(w);
    const inside = await w.folderFor(w.ids.ana, "Cells", folderId);
    const page = await w.make(w.ana, "Page");
    await w.ana.mutation(api.orgTree.move, { nodeIds: [(await w.place(w.ids.ana, page))._id], parentId: inside });
    await w.share(w.ana, "folder", inside, "cleo");
    expect(await w.may(w.cleo, page)).toBe("read");
    await w.t.run((ctx) => ctx.db.patch(folderId, { deletedAt: 1 }));
    expect([await w.may(w.cleo, page), await w.may(w.ben, page)]).toEqual([null, null]);
  });

  it("tells what it is called to nobody who isn't in it", async () => {
    const w = await setup();
    const { essay } = await essayInFolder(w);
    const { invitationId } = await w.ana.mutation(api.authority.invite, { resourceType: "artifact", resourceId: essay, inviteeAccountId: w.ids.cleo, level: "read" });
    await w.cleo.mutation(api.authority.acceptShareInvitation, { invitationId });
    const through = async (who: World["ana"]) => (await who.query(api.sharingPeople.forArtifact, { artifactId: essay }))?.people.find((person) => person.name === "ben");
    expect((await through(w.ana))?.through).toBe("Biology");
    expect((await through(w.ben))?.through).toBe("Biology");
    expect(await through(w.cleo)).toMatchObject({ name: "ben" });
    expect((await through(w.cleo))?.through).toBeUndefined();
  });

  it("keeps a whole folder inside it private", async () => {
    const w = await setup();
    const { folderId } = await essayInFolder(w);
    const inside = await w.folderFor(w.ids.ana, "Diary", folderId);
    const page = await w.make(w.ana, "Page");
    await w.ana.mutation(api.orgTree.move, { nodeIds: [(await w.place(w.ids.ana, page))._id], parentId: inside });
    expect(await w.may(w.ben, page)).toBe("read");
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [inside], private: true });
    expect(await w.may(w.ben, page)).toBeNull();
    expect(await w.ben.query(api.sharedPlaces.folder, { folderId: inside })).toBeNull();
    expect((await w.ben.query(api.sharedPlaces.folder, { folderId }))?.folders).toEqual([]);
  });

  it("never shares on what was only shared with its owner, nor a calendar", async () => {
    const w = await setup();
    const { folderId } = await essayInFolder(w);
    const cleos = await w.make(w.cleo, "Cleo's");
    const { invitationId } = await w.cleo.mutation(api.authority.invite, { resourceType: "artifact", resourceId: cleos, inviteeAccountId: w.ids.ana, level: "modify" });
    await w.ana.mutation(api.authority.acceptShareInvitation, { invitationId });
    await w.ana.mutation(api.orgTree.move, { nodeIds: [(await w.place(w.ids.ana, cleos))._id], parentId: folderId });
    expect(await w.may(w.ana, cleos)).toBe("modify");
    expect(await w.may(w.ben, cleos)).toBeNull();
    const timetable = await w.make(w.ana, "Timetable");
    await w.t.run(async (ctx) => {
      await ctx.db.patch(timetable, { blueprintKey: "timetable" });
      const summary = await ctx.db.query("spectraArtifactSummaries").withIndex("by_artifact", (q) => q.eq("artifactId", timetable)).unique();
      await ctx.db.patch(summary!._id, { blueprintKey: "timetable" });
    });
    await w.t.run(async (ctx) => ctx.db.patch((await ctx.db.query("orgNodes").withIndex("by_account_kind_source", (q) => q.eq("accountId", w.ids.ana).eq("kind", "work").eq("sourceId", timetable)).first())!._id, { parentId: folderId }));
    expect(await w.may(w.ben, timetable)).toBeNull();
  });

  it("takes what someone puts in it, for everybody in it, until they leave", async () => {
    const w = await setup();
    const { folderId, essay } = await essayInFolder(w, "modify");
    await w.share(w.ana, "folder", folderId, "cleo");
    const bens = await w.make(w.ben, "Ben's");
    expect((await w.ben.mutation(api.sharedPlaces.put, { type: "folder", id: folderId, artifactIds: [bens, essay] })).added).toEqual([bens]);
    expect(await w.may(w.ana, bens)).toBe("modify");
    expect(await w.may(w.cleo, bens)).toBe("read");
    expect((await w.ana.query(api.sharedPlaces.folder, { folderId }))?.works).toMatchObject([{ name: "Ben's", author: "ben", put: true, mine: false }]);
    // Someone who may only look can't add.
    await expect(w.cleo.mutation(api.sharedPlaces.put, { type: "folder", id: folderId, artifactIds: [await w.make(w.cleo, "C")] })).rejects.toThrow("SHARED_PLACE_LOOK_ONLY");
    await w.ben.mutation(api.sharedPlaces.leave, { type: "folder", id: folderId });
    expect(await w.may(w.ana, bens)).toBeNull();
    expect(await w.may(w.cleo, bens)).toBeNull();
    expect(await w.may(w.ben, essay)).toBeNull();
    expect(await w.may(w.cleo, essay)).toBe("read");
  });

  it("is only its owner's to share, only within the school, and gone for whoever is taken off", async () => {
    const w = await setup();
    const { folderId, essay, grantId } = await essayInFolder(w, "modify");
    await expect(w.ben.mutation(api.authority.invite, { resourceType: "folder", resourceId: folderId, inviteeAccountId: w.ids.cleo, level: "read" })).rejects.toThrow("AUTH_RESOURCE_FORBIDDEN");
    await expect(w.ana.mutation(api.authority.invite, { resourceType: "folder", resourceId: folderId, inviteeAccountId: w.ids.dev, level: "read" })).rejects.toThrow("SHARING_SCHOOL_BOUNDARY");
    await expect(w.ben.query(api.authority.shareState, { resourceType: "folder", resourceId: folderId })).rejects.toThrow("AUTH_RESOURCE_FORBIDDEN");
    await w.ana.mutation(api.authority.revoke, { resourceType: "folder", resourceId: folderId, grantId });
    expect(await w.may(w.ben, essay)).toBeNull();
    expect((await w.t.run((ctx) => ctx.db.get(folderId)))?.sharedAt).toBeUndefined();
  });
});

describe("a shared work", () => {
  async function shared(w: World, level: "read" | "modify" = "modify") {
    const essay = await w.make(w.ana, "Essay");
    const { workUnitId } = await w.ana.mutation(api.workUnits.start, { title: "History IA", links: [{ artifactId: essay }], cardMessage: "You said you were worried about Q3", key: "k" });
    const accepted = await w.share(w.ana, "work", workUnitId, "ben", level);
    return { essay, workUnitId, grantId: accepted.grantId };
  }

  it("shares its page and its artifacts, never what its owner's Spectra wrote for them", async () => {
    const w = await setup();
    const { essay, workUnitId } = await shared(w);
    expect(await w.may(w.ben, essay)).toBe("modify");
    const seen = await w.ben.query(api.workUnits.open, { workUnitId });
    expect(seen).toMatchObject({ title: "History IA", links: [{ title: "Essay" }], told: false, notFor: [], shared: { mine: false, level: "modify", owner: "ana", people: [{ name: "ana", owner: true }, { name: "ben", owner: false }] } });
    expect(JSON.stringify(seen)).not.toContain("worried");
    expect((await w.ben.query(api.workUnits.list, {})).map((unit) => unit.title)).toEqual(["History IA"]);
    expect(await w.cleo.query(api.workUnits.open, { workUnitId })).toBeNull();
  });

  it("gives each person their own chat, which nobody else is handed", async () => {
    const w = await setup();
    const { workUnitId } = await shared(w);
    const anas = await w.ana.mutation(api.workChats.open, { workUnitId });
    const bens = await w.ben.mutation(api.workChats.open, { workUnitId });
    expect(bens.threadId).not.toBe(anas.threadId);
    expect((await w.ben.mutation(api.workChats.open, { workUnitId })).threadId).toBe(bens.threadId);
    expect((await w.ana.query(api.workChats.about, { workUnitId }))?.main?.threadId).toBe(anas.threadId);
    expect((await w.ben.query(api.workChats.about, { workUnitId }))?.main?.threadId).toBe(bens.threadId);
    expect((await w.ben.query(api.workUnits.open, { workUnitId }))?.mainThreadId).toBe(bens.threadId);
    expect((await w.ana.query(api.workUnits.open, { workUnitId }))?.mainThreadId).toBe(anas.threadId);
    // Ana's helper and earlier chat are not in Ben's page either.
    await w.t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("spectraThreads", { ownerAccountId: w.ids.ana, schoolId: w.ids.north, title: "Before", origin: "chat", workUnitId, workRole: "earlier", status: "active", messageCount: 3, createdAt: now, updatedAt: now });
    });
    expect((await w.ana.query(api.workChats.about, { workUnitId }))?.earlier).toHaveLength(1);
    expect((await w.ben.query(api.workChats.about, { workUnitId }))?.earlier).toEqual([]);
  });

  it("is changed by whoever may, with who did what, and finished by its owner alone", async () => {
    const w = await setup();
    const { workUnitId } = await shared(w);
    await w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "record_decision", text: "Use the census" }, { kind: "set_card_message", text: "Ben's words" }] });
    const seen = await w.ana.query(api.workUnits.open, { workUnitId });
    expect(seen?.decisions).toEqual([{ choice: "Use the census", by: "ben" }]);
    expect(seen?.cardMessage).toContain("worried");
    expect(await w.ana.query(api.sharedPlaces.others, { workUnitId })).toMatchObject({ fresh: 1, changes: [{ kind: "record_decision", text: "Use the census", who: { name: "ben" }, mine: false }] });
    await w.ana.mutation(api.sharedPlaces.seen, { workUnitId });
    expect((await w.ana.query(api.sharedPlaces.others, { workUnitId }))?.fresh).toBe(0);
    await expect(w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "set_status", status: "completed" }] })).rejects.toThrow("WORK_UNIT_NOT_YOURS");
    await expect(w.ben.mutation(api.workUnits.remove, { workUnitId })).rejects.toThrow("WORK_UNIT_NOT_YOURS");
  });

  it("can only be read by somebody who may only look", async () => {
    const w = await setup();
    const { essay, workUnitId } = await shared(w, "read");
    expect(await w.may(w.ben, essay)).toBe("read");
    await expect(w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "set_title", text: "Mine" }] })).rejects.toThrow("WORK_UNIT_LOOK_ONLY");
  });

  it("shares what someone adds, but what an assistant adds only once its person says so", async () => {
    const w = await setup();
    const { workUnitId } = await shared(w);
    const data = await w.make(w.ben, "Data");
    const drafted = await w.make(w.ben, "Drafted");
    await w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "add_links", links: [{ artifactId: data, role: "evidence" }] }] });
    expect(await w.may(w.ana, data)).toBe("modify");
    await w.ben.mutation(api.workUnits.update, { workUnitId, byAi: true, edits: [{ kind: "add_links", links: [{ artifactId: drafted, role: "draft" }] }] });
    expect(await w.may(w.ana, drafted)).toBeNull();
    const titles = async (who: World["ana"]) => (await who.query(api.workUnits.open, { workUnitId }))?.links.map((link) => link.title);
    expect(await titles(w.ana)).toEqual(["Essay", "Data"]);
    expect(await titles(w.ben)).toEqual(["Essay", "Data", "Drafted"]);
    expect(JSON.stringify(await w.ana.query(api.sharedPlaces.others, { workUnitId }))).not.toContain("Drafted");
    await expect(w.ana.mutation(api.workUnits.setLinkPrivate, { workUnitId, artifactId: drafted, private: false })).rejects.toThrow("WORK_UNIT_NOT_YOURS");
    await w.ben.mutation(api.workUnits.setLinkPrivate, { workUnitId, artifactId: drafted, private: false });
    expect(await w.may(w.ana, drafted)).toBe("modify");
    // Kept private and shared again: told once.
    for (const kept of [true, false]) await w.ben.mutation(api.workUnits.setLinkPrivate, { workUnitId, artifactId: drafted, private: kept });
    expect((await w.ana.query(api.sharedPlaces.others, { workUnitId }))?.changes.filter((change) => change.title === "Drafted")).toHaveLength(1);
    await w.ana.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "remove_links", artifactIds: [data] }] });
    expect(await w.may(w.ana, data)).toBeNull();
  });

  it("does not undo over what somebody else did since", async () => {
    const w = await setup();
    const { workUnitId } = await shared(w);
    const before = (await w.t.run((ctx) => ctx.db.get(workUnitId)))!;
    const { revision } = await w.ana.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "set_goal", text: "Ana's goal" }] });
    await w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "record_decision", text: "Ben's decision" }] });
    const fields = { title: before.title, goal: before.goal, cardMessage: before.cardMessage, decisions: before.decisions, openQuestions: before.openQuestions, status: before.status, links: before.links };
    await expect(w.ana.mutation(api.workUnits.putBack, { workUnitId, revision, fields })).rejects.toThrow("WORK_UNIT_CHANGED");
    expect((await w.ana.query(api.workUnits.open, { workUnitId }))?.decisions).toHaveLength(1);
  });

  it("never shares what somebody else owns, whoever its links say put it there", async () => {
    const w = await setup();
    const essay = await w.make(w.ana, "Ana's essay");
    const { invitationId } = await w.ana.mutation(api.authority.invite, { resourceType: "artifact", resourceId: essay, inviteeAccountId: w.ids.ben, level: "read" });
    await w.ben.mutation(api.authority.acceptShareInvitation, { invitationId });
    expect(await w.may(w.ben, essay)).toBe("read");
    const claimed = [{ artifactId: essay, role: "draft" as const, by: w.ids.ana }];
    const record = { title: "Mine", goal: "g", cardMessage: "c", criteria: [], decisions: [], openQuestions: [], status: "active" as const };
    const workUnitId = await w.ben.mutation(api.workUnits.create, { ...record, links: claimed, fixture: false });
    expect((await w.t.run((ctx) => ctx.db.get(workUnitId)))?.links).toEqual([{ artifactId: essay, role: "draft" }]);
    await w.share(w.ben, "work", workUnitId, "cleo", "modify");
    expect(await w.may(w.cleo, essay)).toBeNull();
    await w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "remove_links", artifactIds: [essay] }] });
    await w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "add_links", links: claimed }] });
    expect(await w.may(w.cleo, essay)).toBeNull();
    // Even a record that says so already is not believed.
    await w.t.run((ctx) => ctx.db.patch(workUnitId, { links: claimed }));
    expect(await w.may(w.cleo, essay)).toBeNull();
    expect(await w.may(w.ben, essay)).toBe("read");
  });

  it("undoes without taking what another keeps private in it, and what it takes out is closed again", async () => {
    const w = await setup();
    const { workUnitId } = await shared(w);
    const before = (await w.ana.query(api.workUnits.open, { workUnitId }))!;
    const data = await w.make(w.ben, "Data");
    const own = await w.make(w.ben, "Ben's own");
    await w.ben.mutation(api.workUnits.update, { workUnitId, byAi: true, edits: [{ kind: "add_links", links: [{ artifactId: own, role: "material" }] }] });
    const { revision } = await w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "add_links", links: [{ artifactId: data, role: "evidence" }] }] });
    expect(await w.may(w.ana, data)).toBe("modify");
    const fields = { title: before.title, goal: before.goal, cardMessage: before.cardMessage, decisions: [], openQuestions: [], status: before.status, links: before.links.map(({ artifactId, role }) => ({ artifactId, role })) };
    await w.ana.mutation(api.workUnits.putBack, { workUnitId, revision, fields });
    expect(await w.may(w.ana, data)).toBeNull();
    expect((await w.ben.query(api.workUnits.open, { workUnitId }))?.links.map((link) => link.title)).toEqual(["Essay", "Ben's own"]);
    expect((await w.ana.query(api.workUnits.open, { workUnitId }))?.links.map((link) => link.title)).toEqual(["Essay"]);
  });

  it("leaves whoever is taken off with their own chat, and nothing of the work", async () => {
    const w = await setup();
    const { essay, workUnitId, grantId } = await shared(w);
    const bens = await w.ben.mutation(api.workChats.open, { workUnitId });
    await w.t.run((ctx) => ctx.db.patch(bens.threadId, { messageCount: 4 }));
    const data = await w.make(w.ben, "Data");
    await w.ben.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "add_links", links: [{ artifactId: data, role: "evidence" }] }] });
    await w.ana.mutation(api.authority.revoke, { resourceType: "work", resourceId: workUnitId, grantId });
    expect(await w.may(w.ben, essay)).toBeNull();
    expect(await w.may(w.ana, data)).toBeNull();
    expect(await w.ben.query(api.workUnits.open, { workUnitId })).toBeNull();
    expect((await w.ana.query(api.workUnits.open, { workUnitId }))?.links.map((link) => link.title)).toEqual(["Essay"]);
    const thread = await w.t.run((ctx) => ctx.db.get(bens.threadId));
    expect(thread).toMatchObject({ status: "active", ownerAccountId: w.ids.ben });
    expect(thread?.workUnitId).toBeUndefined();
  });
});

describe("an account that is deleted", () => {
  it("hands its shared work to someone who can change it, and what others opened stays with them", async () => {
    const w = await setup();
    const page = await w.make(w.ana, "Page");
    const own = await w.make(w.ana, "Only mine");
    const inFolder = await w.make(w.ana, "In the folder");
    const { workUnitId } = await w.ana.mutation(api.workUnits.start, { title: "Bio IA", links: [{ artifactId: page }, { artifactId: own }], key: "k" });
    await w.ana.mutation(api.workUnits.setLinkPrivate, { workUnitId, artifactId: own, private: true });
    await w.share(w.ana, "work", workUnitId, "cleo", "read");
    await w.share(w.ana, "work", workUnitId, "ben", "modify");
    const folderId = await w.folderFor(w.ids.ana, "Biology");
    const { _id: placeId } = await w.place(w.ids.ana, inFolder);
    await w.t.run((ctx) => ctx.db.patch(placeId, { parentId: folderId }));
    await w.share(w.ana, "folder", folderId, "cleo", "read");

    vi.useFakeTimers();
    await w.t.mutation(internal.accountErasure.requestForDeletedIdentity, { clerkId: "ana" });
    const finish = w.t.finishAllScheduledFunctions as (advanceTimers: () => void, maxIterations: number) => Promise<void>;
    await finish(pumpTimers(), 1000);
    vi.useRealTimers();

    const left = await w.t.run(async (ctx) => ({
      unit: await ctx.db.get(workUnitId),
      own: await ctx.db.get(own),
      members: await ctx.db.query("workMembers").collect(),
      folderGrants: (await ctx.db.query("accessGrants").collect()).filter((grant) => grant.resourceType === "folder"),
      folder: await ctx.db.get(folderId),
    }));
    expect(left.unit).toMatchObject({ ownerAccountId: w.ids.ben });
    expect(left.unit?.links.map((item) => item.artifactId)).toEqual([page]);
    expect(left.own).toBeNull();
    expect(left.members.map((member) => member.accountId)).toEqual([w.ids.cleo]);
    expect([left.folder, left.folderGrants]).toEqual([null, []]);
    expect((await w.cleo.query(api.spectraArtifacts.get, { artifactId: inFolder }))?.title).toBe("In the folder");
    expect((await w.ben.query(api.spectraArtifacts.get, { artifactId: page }))?.title).toBe("Page");
  });
});

describe("who may be seen in the Library", () => {
  const room = (who: World["ana"], type: "folder" | "work" | "space", id: string) => who.query(api.placeRooms.room, { type, id });

  it("is the people in a shared folder, in it and in what it holds, and nobody in a private Library", async () => {
    const w = await setup();
    const mine = await w.folderFor(w.ids.ana, "Mine");
    expect(await room(w.ana, "folder", mine)).toBeNull();
    const { folderId, grantId } = await essayInFolder(w);
    const inside = await w.folderFor(w.ids.ana, "Cells", folderId);
    for (const who of [w.ana, w.ben]) {
      expect(await room(who, "folder", folderId)).toEqual([`folder:${folderId}`]);
      expect(await room(who, "folder", inside)).toEqual([`folder:${inside}`, `folder:${folderId}`]);
    }
    expect(await room(w.cleo, "folder", folderId)).toBeNull();
    expect(await room(w.dev, "folder", folderId)).toBeNull();
    // Kept private, even its owner is alone in it.
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [inside], private: true });
    expect(await room(w.ana, "folder", inside)).toBeNull();
    expect(await room(w.ben, "folder", inside)).toBeNull();
    await w.ana.mutation(api.authority.revoke, { resourceType: "folder", resourceId: folderId, grantId });
    expect(await room(w.ben, "folder", folderId)).toBeNull();
  });

  it("is the people in a space by name, and never a class", async () => {
    const w = await setup();
    const workspaceId = await w.ana.mutation(api.spectraWorkspaces.create, { title: "Group" });
    expect(await room(w.ana, "space", workspaceId)).toBeNull();
    await w.share(w.ana, "workspace", workspaceId, "ben");
    expect(await room(w.ana, "space", workspaceId)).toEqual([`space:${workspaceId}`]);
    expect(await room(w.ben, "space", workspaceId)).toEqual([`space:${workspaceId}`]);
    expect(await room(w.cleo, "space", workspaceId)).toBeNull();
    await w.t.run((ctx) => ctx.db.patch(workspaceId as Id<"spectraWorkspaces">, { isClass: true }));
    expect(await room(w.ana, "space", workspaceId)).toBeNull();
    expect(await room(w.ben, "space", workspaceId)).toBeNull();
  });

  it("shows someone's AI at their own things in a shared place, and says nothing of the rest", async () => {
    const w = await setup();
    const { folderId, essay, nodeId } = await essayInFolder(w);
    const alone = await w.make(w.ana, "Diary");
    expect(await w.ana.query(api.placeRooms.near, { ids: [nodeId, essay, alone] })).toEqual([
      { id: nodeId, room: `folder:${folderId}` },
      { id: essay, room: `folder:${folderId}` },
    ]);
    expect(await w.ben.query(api.placeRooms.near, { ids: [nodeId, essay] })).toEqual([]);
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [nodeId], private: true });
    expect(await w.ana.query(api.placeRooms.near, { ids: [nodeId, essay] })).toEqual([]);
  });
});

describe("what is kept on a computer", () => {
  it("is named to its owner alone, so it can go online, and stays there while the place is shared", async () => {
    const w = await setup();
    const { folderId, essay, nodeId, grantId } = await essayInFolder(w);
    const kept = (who: World["ana"]) => who.query(api.sharedPlaces.keptOnComputer, { type: "folder", id: folderId });
    expect(await kept(w.ana)).toEqual({ shared: true, held: [] });
    const home = (storageHome: "device" | undefined) => w.t.run(async (ctx) => {
      const summary = (await ctx.db.query("spectraArtifactSummaries").withIndex("by_artifact", (q) => q.eq("artifactId", essay)).unique())!;
      await ctx.db.patch(summary._id, { projection: { ...(summary.projection as object), storageHome } });
    });
    await home("device");
    expect((await kept(w.ana))?.held).toEqual([{ artifactId: essay, title: "Essay", storeId: null }]);
    expect((await kept(w.ben))?.held).toEqual([]);
    expect(await kept(w.cleo)).toBeNull();
    const stays = () => w.t.run(async (ctx) => whyStaysOnline(ctx, (await ctx.db.get(essay))!));
    expect(await stays()).toMatch(/shared with other people/);
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [nodeId], private: true });
    expect((await kept(w.ana))?.held).toEqual([]);
    expect(await stays()).toBeNull();
    await w.ana.mutation(api.sharedPlaces.setPrivate, { nodeIds: [nodeId], private: false });
    await w.ana.mutation(api.authority.revoke, { resourceType: "folder", resourceId: folderId, grantId });
    expect(await kept(w.ana)).toMatchObject({ shared: false, held: [{ title: "Essay" }] });
    expect(await stays()).toBeNull();
  });
});

describe("the chats around a shared work", () => {
  async function sharedWork() {
    const w = await setup();
    const essay = await w.make(w.ana, "Essay");
    const workUnitId = (await w.ana.mutation(api.workUnits.start, { title: "Group", links: [{ artifactId: essay }], key: "k" })).workUnitId as Id<"workUnits">;
    await w.share(w.ana, "work", workUnitId, "ben", "modify");
    const chat = async (who: (typeof w)["ana"], key: string) => {
      const { threadId } = await who.mutation(api.workChats.open, { workUnitId });
      const { runId, executionId } = await who.mutation(api.spectraRuns.beginRun, { sourceSurface: "chat", userPrompt: "Hi", submissionKey: key, threadId, modelUsed: "m", goAhead: "f", letIn: "chat" });
      await w.t.run((ctx) => ctx.db.patch(runId, { status: "running" }));
      return { threadId, runId, ask: (name: string, task: string) => who.mutation(api.helpers.ask, { runId, executionId, name, task }), helping: async () => (await who.query(api.helpers.helping, { threadId })).map((each) => each.name), stop: () => who.mutation(api.spectraRuns.stopRun, { runId, executionId }) };
    };
    return { ...w, workUnitId, anas: await chat(w.ana, "a"), bens: await chat(w.ben, "b") };
  }

  it("each have helpers of their own, also under the same name", async () => {
    vi.useFakeTimers();
    try {
      const w = await sharedWork();
      const hers = await w.anas.ask("Sources", "Ana's task");
      const his = await w.bens.ask("Sources", "Ben's task");
      expect(his).toMatchObject({ came: "started" });
      expect(his.threadId).not.toBe(hers.threadId);
      expect(await w.t.run(async (ctx) => (await ctx.db.get(hers.threadId))?.helper?.task)).toBe("Ana's task");
      expect(await w.t.run(async (ctx) => (await ctx.db.get(his.threadId))?.ownerAccountId)).toBe(w.ids.ben);
      await w.bens.ask("Cards", "More");
      expect((await w.bens.helping()).sort()).toEqual(["Cards", "Sources"]);
      expect(await w.anas.helping()).toEqual(["Sources"]);
      await w.bens.stop();
      expect(await w.anas.helping()).toEqual(["Sources"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keep what stands aside for 30 days after the work is finished, for everybody in it", async () => {
    const w = await sharedWork();
    const aside = await w.t.run((ctx) => Promise.all([w.ids.ana, w.ids.ben].map((ownerAccountId) => ctx.db.insert("spectraThreads", { ownerAccountId, schoolId: w.ids.north, title: "Before", origin: "chat", status: "active", messageCount: 0, workUnitId: w.workUnitId, workRole: "earlier", createdAt: Date.now(), updatedAt: Date.now() }))));
    await w.t.run((ctx) => ctx.db.patch(w.workUnitId, { threadsEndAt: Date.now() - 1 }));
    await w.t.run((ctx) => sweepEndedWorks(ctx, Date.now(), 400));
    expect(await w.t.run((ctx) => Promise.all([...aside, w.anas.threadId, w.bens.threadId].map(async (id) => Boolean(await ctx.db.get(id)))))).toEqual([false, false, true, true]);
  });

  it("answer a member's change sent twice the same way", async () => {
    const w = await sharedWork();
    const change = () => w.ben.mutation(api.workUnits.update, { workUnitId: w.workUnitId, edits: [{ kind: "record_decision", text: "Inflation" }], key: "once", digest: "d" });
    expect(await change()).toMatchObject({ status: "saved", replayed: false });
    expect(await change()).toMatchObject({ status: "saved", replayed: true });
    expect(await w.t.run(async (ctx) => (await ctx.db.get(w.workUnitId))?.receipts)).toBeNull();
  });
});
