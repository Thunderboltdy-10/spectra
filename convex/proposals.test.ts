/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { filingBySubject, proposedRef, sameEvidence } from "../shared/proposals";

const modules = import.meta.glob("./**/*.ts");
const person = (subject: string) => ({ subject, email: `${subject}@example.test`, emailVerified: true });

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const account = async (name: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const ana = await account("ana");
    await account("ben");
    let order = 0;
    const artifact = async (title: string) => {
      const artifactId = await ctx.db.insert("spectraArtifacts", { ownerAccountId: ana, schoolId, blueprintKey: "document", title, tags: [], content: { type: "doc", content: [] }, textIndex: title, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("spectraArtifactSummaries", { readModelVersion: 2, artifactId, ownerAccountId: ana, schoolId, blueprintKey: "document", status: "active", updatedAt: now, searchText: "", projection: { title } });
      const nodeId = await ctx.db.insert("orgNodes", { accountId: ana, schoolId, parentId: null, kind: "work", name: title, sourceId: artifactId, typeKey: "document", activityAt: now, orderKey: `a${order++}`, createdAt: now, updatedAt: now });
      return { artifactId, nodeId };
    };
    return { cells: await artifact("Cells"), enzymes: await artifact("Enzymes"), waves: await artifact("Waves") };
  });
  const ana = t.withIdentity(person("ana"));
  const parentOf = (nodeId: Id<"orgNodes">) => t.run(async (ctx) => (await ctx.db.get(nodeId))?.parentId ?? null);
  const nameOf = (nodeId: Id<"orgNodes"> | null) => t.run(async (ctx) => (nodeId ? ((await ctx.db.get(nodeId))?.name ?? null) : null));
  const shelf = () => t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).filter((node) => node.deletedAt === undefined && node.kind !== "work" && node.name !== "General").map((node) => node.name).sort());
  const biology = (into = "bio") => ({ why: "They are all Biology.", make: [{ key: "bio", kind: "workspace" as const, name: "Biology", color: "green" }], move: [{ ids: [ids.cells.artifactId, ids.enzymes.nodeId], into }], threadId: "thread" });
  return { t, ids, ana, ben: t.withIdentity(person("ben")), parentOf, nameOf, shelf, biology };
}

describe("a proposal", () => {
  it("changes nothing until accepted, then makes the place and files what was left in it", async () => {
    const { ids, ana, parentOf, nameOf, shelf, biology } = await setup();
    const { proposalId } = await ana.mutation(api.proposals.offer, biology());
    expect(await shelf()).toEqual([]);
    const [waiting] = await ana.query(api.proposals.pending, {});
    expect(waiting).toMatchObject({ title: "Biology", why: "They are all Biology.", at: [null] });
    expect(waiting!.places).toEqual([expect.objectContaining({ key: "bio", kind: "workspace", isNew: true, color: "var(--ink-green)", items: [expect.objectContaining({ title: "Cells" }), expect.objectContaining({ title: "Enzymes" })] })]);
    const answered = await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true, leaveOut: [ids.enzymes.nodeId], name: "Biology HL" });
    expect(answered).toMatchObject({ title: "Biology HL", status: "accepted", done: { moved: 1, kind: "workspace" } });
    expect(await nameOf(await parentOf(ids.cells.nodeId))).toBe("Biology HL");
    expect(await parentOf(ids.enzymes.nodeId)).toBeNull();
    expect(await ana.query(api.proposals.pending, {})).toEqual([]);
    expect(await ana.query(api.proposals.inThread, { threadId: "thread" })).toMatchObject([{ status: "accepted", title: "Biology HL" }]);
    // A second press changes nothing more.
    expect(await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true })).toMatchObject({ title: "Biology HL" });
  });

  it("undone, puts everything back and waits again", async () => {
    const { ids, ana, parentOf, shelf, biology } = await setup();
    const { proposalId } = await ana.mutation(api.proposals.offer, { ...biology(), rename: [{ id: ids.waves.nodeId, name: "Waves and sound" }] });
    await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true });
    expect(await shelf()).toEqual(["Biology"]);
    await ana.mutation(api.proposals.undo, { proposalIds: [proposalId!] });
    expect(await shelf()).toEqual([]);
    expect(await parentOf(ids.cells.nodeId)).toBeNull();
    expect((await ana.query(api.proposals.pending, {}))[0]).toMatchObject({ title: "Biology", renames: [{ from: "Waves", name: "Waves and sound" }] });
  });

  it("is the person's own, and declined does not come back", async () => {
    const { ids, ana, ben, biology } = await setup();
    const { proposalId } = await ana.mutation(api.proposals.offer, biology());
    await expect(ben.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true })).rejects.toThrow("PROPOSAL_NOT_FOUND");
    expect(await ben.query(api.proposals.get, { proposalId: proposalId! })).toBeNull();
    await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: false });
    expect(await ana.query(api.proposals.pending, {})).toEqual([]);
    expect(await ana.mutation(api.proposals.offer, { ...biology(), make: [{ key: "bio", kind: "folder", name: "Bio notes" }] })).toMatchObject({ proposalId: null, reason: "declined" });
    // A work about the same artifacts is another matter.
    expect((await ana.mutation(api.proposals.offer, { work: { title: "Test", artifactIds: [ids.cells.artifactId, ids.enzymes.artifactId] } })).proposalId).not.toBeNull();
    await ana.mutation(api.proposals.undo, { proposalIds: [proposalId!] });
    expect(await ana.query(api.proposals.pending, {})).toHaveLength(2);
  });

  it("uses a place that is there already", async () => {
    const { ids, ana, shelf, biology } = await setup();
    await ana.mutation(api.spectraWorkspaces.create, { title: "biology" });
    const { proposalId, places } = await ana.mutation(api.proposals.offer, biology());
    expect(places).toEqual([]);
    expect((await ana.query(api.proposals.pending, {}))[0]!.places).toMatchObject([{ name: "biology", isNew: false }]);
    // Afterwards it is named by where things went, and the Library's paths say so too.
    expect(await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true })).toMatchObject({ title: "biology", done: { moved: 2 } });
    expect(await ana.query(api.orgTree.pathsForWorks, { ids: [ids.cells.artifactId, ids.waves.artifactId, "nothing"] })).toEqual({ [ids.cells.artifactId]: "biology" });
    expect(await shelf()).toEqual(["biology"]);
    expect(await ana.mutation(api.proposals.offer, { make: [{ kind: "workspace", name: "Biology" }] })).toMatchObject({ reason: "exists" });
  });

  it("starts a work, once, unless one holds it all", async () => {
    const { ids, ana } = await setup();
    const { proposalId } = await ana.mutation(api.proposals.offer, { work: { title: "Bio test", goal: "Ready for the test", artifactIds: [ids.cells.artifactId, ids.enzymes.artifactId] } });
    expect(await ana.query(api.workUnits.list, {})).toHaveLength(0);
    const { done } = await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true, leaveOut: [ids.enzymes.artifactId] });
    expect((await ana.query(api.workUnits.open, { workUnitId: done!.workUnitId! }))?.links.map((link) => link.title)).toEqual(["Cells"]);
    expect(await ana.mutation(api.proposals.offer, { work: { title: "Bio test", artifactIds: [ids.cells.artifactId] } })).toMatchObject({ reason: "exists", workUnitId: done!.workUnitId });
  });
});

describe("everything on one card", () => {
  it("starts several works and files the rest in one press, but not what was left out, and Undo takes it all back", async () => {
    const { ids, ana, parentOf, nameOf, shelf } = await setup();
    const { proposalId } = await ana.mutation(api.proposals.offer, {
      make: [{ key: "bio", kind: "workspace", name: "Biology" }],
      move: [{ ids: [ids.cells.artifactId, ids.enzymes.artifactId], into: "bio" }],
      works: [
        { title: "Bio test", dueDay: "2027-01-14", artifactIds: [ids.cells.artifactId], next: { text: "Finish the notes on enzymes" } },
        { title: "Waves report", artifactIds: [ids.waves.artifactId] },
        { title: "Oral", artifactIds: [] },
      ],
      threadId: "thread",
    });
    const [waiting] = await ana.query(api.proposals.pending, {});
    expect(waiting).toMatchObject({ title: "What you're working on", works: [{ title: "Bio test", dueDay: "2027-01-14", next: "Finish the notes on enzymes" }, { title: "Waves report" }, { title: "Oral", artifacts: [] }] });
    expect(await ana.query(api.workUnits.list, {})).toHaveLength(0);
    const { done } = await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true, leaveOut: [waiting!.works[1]!.key!] });
    expect(done).toMatchObject({ works: 2, moved: 2 });
    expect((await ana.query(api.workUnits.list, {})).map((unit) => unit.title).sort()).toEqual(["Bio test", "Oral"]);
    expect(await nameOf(await parentOf(ids.cells.nodeId))).toBe("Biology");
    await ana.mutation(api.proposals.undo, { proposalIds: [proposalId!] });
    expect(await ana.query(api.workUnits.list, {})).toHaveLength(0);
    expect(await shelf()).toEqual([]);
  });
});

describe("several proposals", () => {
  const stacked = async () => {
    const world = await setup();
    const { ana, ids, biology } = world;
    const base = (await ana.mutation(api.proposals.offer, biology())).proposalId!;
    const top = (await ana.mutation(api.proposals.offer, { make: [{ key: "unit", kind: "folder", name: "Unit 2", into: proposedRef(base, "bio") }], move: [{ ids: [ids.waves.nodeId], into: "unit" }], threadId: "thread" })).proposalId!;
    return { ...world, base, top };
  };

  it("one that builds on another comes after it, and accepting it accepts both", async () => {
    const { ids, ana, base, top, parentOf, nameOf } = await stacked();
    const waiting = await ana.query(api.proposals.pending, {});
    expect(waiting.map((each) => each.proposalId)).toEqual([base, top]);
    expect(waiting[1]!.needs).toEqual([{ proposalId: base, title: "Biology" }]);
    expect(await ana.mutation(api.proposals.answer, { proposalId: top, accept: true })).toMatchObject({ also: [{ proposalId: base, title: "Biology" }] });
    const unit = await parentOf(ids.waves.nodeId);
    expect(await nameOf(unit)).toBe("Unit 2");
    expect(await nameOf(await parentOf(unit!))).toBe("Biology");
    expect(await nameOf(await parentOf(ids.cells.nodeId))).toBe("Biology");
    // Undone together, nothing is left of either.
    await ana.mutation(api.proposals.undo, { proposalIds: [top, base] });
    expect(await parentOf(ids.waves.nodeId)).toBeNull();
    expect(await ana.query(api.proposals.pending, {})).toHaveLength(2);
  });

  it("declining what it stands on takes it along, and Undo brings both back", async () => {
    const { ana, base } = await stacked();
    await ana.mutation(api.proposals.answer, { proposalId: base, accept: false });
    expect(await ana.query(api.proposals.pending, {})).toEqual([]);
    expect(await ana.query(api.proposals.inThread, { threadId: "thread" })).toEqual([]);
    await ana.mutation(api.proposals.undo, { proposalIds: [base] });
    expect(await ana.query(api.proposals.pending, {})).toHaveLength(2);
  });

  it("the base accepted first, the other goes into the real place, whatever it is called by then", async () => {
    const { ids, ana, base, top, parentOf, nameOf } = await stacked();
    await ana.mutation(api.proposals.answer, { proposalId: base, accept: true, name: "Biology HL" });
    expect((await ana.query(api.proposals.pending, {}))[0]).toMatchObject({ proposalId: top, needs: [] });
    await ana.mutation(api.proposals.answer, { proposalId: top, accept: true });
    expect(await nameOf(await parentOf((await parentOf(ids.waves.nodeId))!))).toBe("Biology HL");
  });

  it("leaves alone what the person moved meanwhile, and goes when nothing is left of it", async () => {
    const { ids, ana, parentOf, nameOf, biology } = await setup();
    const { proposalId } = await ana.mutation(api.proposals.offer, biology());
    const mine = await ana.mutation(api.orgTree.createFolder, { name: "Mine" });
    await ana.mutation(api.orgTree.move, { nodeIds: [ids.cells.nodeId], parentId: mine.nodeId });
    expect((await ana.query(api.proposals.pending, {}))[0]!.places[0]!.items.map((item) => item.title)).toEqual(["Enzymes"]);
    await ana.mutation(api.orgTree.move, { nodeIds: [ids.enzymes.nodeId], parentId: mine.nodeId });
    expect(await ana.query(api.proposals.pending, {})).toEqual([]);
    await ana.mutation(api.orgTree.move, { nodeIds: [ids.enzymes.nodeId], parentId: null });
    await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true });
    expect(await nameOf(await parentOf(ids.cells.nodeId))).toBe("Mine");
    expect(await nameOf(await parentOf(ids.enzymes.nodeId))).toBe("Biology");
  });

  it("a newer one about the same things takes the older one's place, with what was built on it", async () => {
    const { ana, base, top, biology } = await stacked();
    const newer = (await ana.mutation(api.proposals.offer, biology())).proposalId!;
    const waiting = await ana.query(api.proposals.pending, {});
    expect(waiting.map((each) => each.proposalId)).toEqual([newer, top]);
    expect(waiting[1]!.needs).toEqual([{ proposalId: newer, title: "Biology" }]);
    expect(await ana.query(api.proposals.get, { proposalId: base })).toMatchObject({ status: "replaced" });
  });

  it("keeps six at most, and what Spectra noticed itself waits its turn", async () => {
    const { ids, ana } = await setup();
    for (let each = 0; each < 8; each += 1) await ana.mutation(api.proposals.offer, { make: [{ kind: "folder", name: `Folder ${each}` }] });
    expect((await ana.query(api.proposals.pending, {})).map((each) => each.title)).toEqual([7, 6, 5, 4, 3, 2].map((each) => `Folder ${each}`));
    const guess = { move: [{ ids: [ids.cells.nodeId, ids.enzymes.nodeId], into: "s" }], make: [{ key: "s", kind: "workspace" as const, name: "Biology" }] };
    expect((await ana.mutation(internal.proposals.offerFromLook, guess)).proposalId).not.toBeNull();
    expect(await ana.mutation(internal.proposals.offerFromLook, { make: [{ kind: "workspace", name: "Another" }] })).toMatchObject({ reason: "waiting" });
  });

  it("refuses a place that isn't one", async () => {
    const { ids, ana } = await setup();
    await expect(ana.mutation(api.proposals.offer, { move: [{ ids: [ids.cells.nodeId], into: ids.waves.nodeId }] })).rejects.toThrow("PROPOSAL_INVALID");
    await expect(ana.mutation(api.proposals.offer, { move: [{ ids: [ids.cells.nodeId], into: "proposed:nothing:bio" }] })).rejects.toThrow("PROPOSAL_INVALID");
  });
});

describe("filing by subject", () => {
  const items = (...names: string[]) => names.map((name) => ({ nodeId: name, name }));
  it("goes to the one workspace of that subject, or a new one when three wait", () => {
    expect(filingBySubject(items("Physics lab", "Physics notes", "Shopping"), items("2527PhysHL1", "Biology"))).toEqual({ into: { node: "2527PhysHL1" }, nodeIds: ["Physics lab", "Physics notes"] });
    expect(filingBySubject(items("Physics lab", "Physics notes"), [])).toBeNull();
    expect(filingBySubject(items("Physics lab", "Physics notes", "Physics IA"), [])).toMatchObject({ into: { name: "Physics" } });
  });
  it("leaves it when it could be two, and never files one language as another", () => {
    expect(filingBySubject(items("Physics lab", "Physics notes"), items("Physics HL", "Physics olympiad"))).toBeNull();
    expect(filingBySubject(items("French essay", "French vocabulary"), items("English A"))).toBeNull();
    expect(filingBySubject(items("French essay", "French vocabulary"), items("English A", "French B"))).toMatchObject({ into: { node: "French B" } });
  });
});

it("counts half the same things as the same evidence", () => {
  expect(sameEvidence(["a", "b"], ["a"])).toBe(true);
  expect(sameEvidence(["a", "b", "c"], ["a"])).toBe(false);
  expect(sameEvidence([], [])).toBe(false);
});

describe("the first setup from ChatGPT or Claude", () => {
  const day = (text: string) => Date.parse(`${text}T00:00:00Z`);
  const known = {
    subjects: [{ name: "Biology HL" }, { name: "History" }, { name: "history " }],
    works: [{ title: "History IA", dueDay: "2027-02-01" }, { title: "Lab report" }],
    dates: [
      { title: "Biology test", startAt: day("2027-01-12"), allDay: true, timezone: "UTC", task: false },
      { title: "History IA", startAt: day("2027-02-01"), allDay: true, timezone: "UTC", task: true },
    ],
    facts: ["In the first year of the IB.", "Prefers worked examples."],
  };
  async function connected() {
    const base = await setup();
    const connect = async (assistantName = "ChatGPT") => {
      const grantId = await base.ana.mutation(api.assistantGrants.create, { clientName: assistantName, assistantName, scopes: ["work.read", "work.write"], codeId: crypto.randomUUID() });
      return { grantId, state: async () => (await base.ana.query(api.assistantGrants.current, { grantId })).setUp };
    };
    const added = () =>
      base.t.run(async (ctx) => ({
        works: (await ctx.db.query("workUnits").collect()).filter((unit) => !unit.removedAt).map((unit) => unit.title).sort(),
        dates: (await ctx.db.query("calendarItems").collect()).filter((item) => item.status === "active").map((item) => item.title).sort(),
        about: (await ctx.db.query("spectraMemoryHeads").collect())[0]?.about ?? "",
      }));
    return { ...base, connect, added };
  }

  it("adds what wasn't left out in one press, and undo takes it back", async () => {
    const { ana, connect, added, shelf } = await connected();
    const { grantId } = await connect();
    const { proposalId } = await ana.mutation(api.proposals.setUp, { grantId, ...known });
    const [card] = await ana.query(api.proposals.pending, {});
    // Each once, and a work with its due day isn't a date as well.
    expect(card!.setUp).toMatchObject({ assistantName: "ChatGPT", subjects: [{ name: "Biology HL" }, { name: "History" }], works: [{ title: "History IA" }, { title: "Lab report" }], dates: [{ title: "Biology test" }] });
    expect(await added()).toEqual({ works: [], dates: [], about: "" });
    const out = [card!.setUp!.subjects[1]!.key, card!.setUp!.works[1]!.key];
    const answered = await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: true, leaveOut: out });
    expect(answered).toMatchObject({ status: "accepted", setUp: true, done: { added: { subjects: 1, works: 1, dates: 1, facts: 2 } } });
    expect(await shelf()).toEqual(["Biology HL"]);
    expect(await added()).toEqual({ works: ["History IA"], dates: ["Biology test"], about: "In the first year of the IB.\nPrefers worked examples." });
    await ana.mutation(api.proposals.undo, { proposalIds: [proposalId!] });
    expect(await shelf()).toEqual([]);
    expect(await added()).toEqual({ works: [], dates: [], about: "" });
  });

  it("leaves out what is there already, and draws nothing when that is all", async () => {
    const { ana, connect } = await connected();
    const { grantId } = await connect();
    const first = await ana.mutation(api.proposals.setUp, { grantId, ...known });
    await ana.mutation(api.proposals.answer, { proposalId: first.proposalId!, accept: true });
    expect(await ana.mutation(api.proposals.setUp, { grantId, ...known })).toEqual({ proposalId: null });
    const more = await ana.mutation(api.proposals.setUp, { grantId, ...known, subjects: [...known.subjects, { name: "Physics" }] });
    expect((await ana.query(api.proposals.get, { proposalId: more.proposalId! }))!.setUp).toMatchObject({ subjects: [{ name: "Physics" }], works: [], dates: [], facts: [] });
  });

  it("is due once per assistant, whatever they answered, and connecting again doesn't bring it back", async () => {
    const { t, ana, connect } = await connected();
    const chatgpt = await connect();
    expect(await chatgpt.state()).toBe("due");
    // Offered on two visits and not taken up: only the person can ask for it now.
    for (let visit = 1; visit <= 2; visit += 1) {
      await ana.mutation(api.assistantGrants.remindedToSetUp, { grantId: chatgpt.grantId });
      await ana.mutation(api.assistantGrants.remindedToSetUp, { grantId: chatgpt.grantId });
      expect(await t.run(async (ctx) => (await ctx.db.get(chatgpt.grantId))!.setUpAsks)).toBe(visit);
      expect(await chatgpt.state()).toBe("due");
      await t.run((ctx) => ctx.db.patch(chatgpt.grantId, { setUpAskedAt: Date.now() - 60 * 60_000 }));
    }
    expect(await chatgpt.state()).toBe("open");
    const { proposalId } = await ana.mutation(api.proposals.setUp, { grantId: chatgpt.grantId, ...known });
    await ana.mutation(api.proposals.answer, { proposalId: proposalId!, accept: false });
    expect(await chatgpt.state()).toBe("over");
    // Nothing of it is kept, and there is nothing to bring back.
    expect((await t.run((ctx) => ctx.db.get(proposalId!)))!.steps).toEqual([]);
    await ana.mutation(api.proposals.undo, { proposalIds: [proposalId!] });
    expect(await ana.query(api.proposals.pending, {})).toEqual([]);
    // Asking for it still works after Not now.
    expect((await ana.mutation(api.proposals.setUp, { grantId: chatgpt.grantId, ...known })).proposalId).not.toBeNull();
    await ana.mutation(api.assistantGrants.revoke, { grantId: chatgpt.grantId });
    expect(await (await connect()).state()).toBe("over");
    expect(await (await connect("Claude")).state()).toBe("due");
  });
});

describe("sorting what is loose", () => {
  it("offers each thing its place in one card, and only again when something came in", async () => {
    const { t, ids, ana, parentOf } = await setup();
    await ana.mutation(api.spectraWorkspaces.create, { title: "Physics HL" });
    const physics = await t.run(async (ctx) => (await ctx.db.query("orgNodes").collect()).find((node) => node.name === "Physics HL")!._id);
    const { nodeId: french } = await ana.mutation(api.orgTree.createFolder, { name: "French B", parentId: null });
    const add = (title: string, createdAt = Date.now()) => t.run(async (ctx) => {
      const { _id: _node, _creationTime: _made, ...like } = (await ctx.db.get(ids.waves.nodeId))!;
      return ctx.db.insert("orgNodes", { ...like, name: title, sourceId: undefined, createdAt, orderKey: `b${title}` });
    });
    const lab = await add("Physics lab 3");
    const oral = await add("French oral");
    await ana.action(api.proposals.look, {});
    const [card] = await ana.query(api.proposals.pending, {});
    expect(card).toMatchObject({ title: "where they belong", why: "These are loose in your Library. Here is where each belongs." });
    expect(card!.places.map((place) => [place.name, place.items.map((item) => item.title)]).sort()).toEqual([["French B", ["French oral"]], ["Physics HL", ["Physics lab 3"]]]);
    expect(card!.at).toEqual(expect.arrayContaining([physics, french, null]));

    await ana.mutation(api.proposals.answer, { proposalId: card!.proposalId, accept: true });
    expect([await parentOf(lab), await parentOf(oral)]).toEqual([physics, french]);
    // Nothing came in since it was last asked: nothing is looked at.
    const since = Date.now();
    await t.run(async (ctx) => { for (const row of await ctx.db.query("proposals").collect()) await ctx.db.patch(row._id, { createdAt: row.createdAt - 4 * 3_600_000 }); });
    expect((await ana.query(internal.proposals.lookPrepare, { since }))?.loose).toEqual([]);
    await add("Physics IA", since + 1);
    expect((await ana.query(internal.proposals.lookPrepare, { since }))?.loose.map((item) => item.name)).toContain("Physics IA");
  });

  it("never fills a workspace that shows new things to others, and leaves one stray thing alone", async () => {
    const { t, ana } = await setup();
    await ana.mutation(api.spectraWorkspaces.create, { title: "Biology" });
    await t.run(async (ctx) => { for (const row of await ctx.db.query("spectraWorkspaces").collect()) if (row.title === "Biology") await ctx.db.patch(row._id, { shareNewWork: true }); });
    expect((await ana.query(internal.placement.shelves, {})).map((shelf) => shelf.name)).not.toContain("Biology");
    expect(await ana.action(api.proposals.look, {})).toEqual({ offered: false });
  });
});
