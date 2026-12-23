/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { sharedWithMe, sweepSentCopies } from "./sentCopies";
import { REMIND_EVERY_MS } from "./assignments";
import { observeDatabase } from "../scripts/perf-read-ledger";

/*
 * Sharing (docs/workspace/11): copies sent to people or a class, frozen as
 * they were sent, and assignments: a copy per member made on first open, a
 * frozen hand-in, and a leader who sees only Handed in or Not handed in yet.
 */

const modules = import.meta.glob("./**/*.ts");
const DAY = 86_400_000;
const doc = (text: string) => ({ blocks: [{ id: "p", type: "paragraph", text }] });

const slug = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");

function setup() {
  const t = convexTest(schema, modules);
  return t;
}
type T = ReturnType<typeof setup>;

async function seed(t: T) {
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const school = (slug: string) =>
      ctx.db.insert("schools", { name: slug, slug: `${slug}-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const schoolId = await school("north");
    const otherSchoolId = await school("south");
    const person = async (name: string, role: "teacher" | "student", at = schoolId) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: `clerk-${slug(name)}`, email: `${slug(name)}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId: at, role, status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const teacher = await person("Ms Ortiz", "teacher");
    const ana = await person("Ana", "student");
    const ben = await person("Ben", "student");
    const outsider = await person("Cleo", "student");
    const stranger = await person("Dev", "student", otherSchoolId);
    const workspaceId = await ctx.db.insert("spectraWorkspaces", { ownerAccountId: teacher, schoolId, title: "Physics", status: "active", defaultView: "cards", createdAt: now, updatedAt: now, lastActivityAt: now });
    await ctx.db.insert("orgNodes", { accountId: teacher, parentId: null, kind: "workspace", sourceId: workspaceId, name: "Physics", orderKey: "a", createdAt: now, updatedAt: now });
    for (const member of [ana, ben])
      await ctx.db.insert("accessGrants", {
        schoolId, resourceType: "workspace", resourceId: workspaceId, principalType: "account", principalId: member,
        level: "read", capabilities: ["read"], source: "direct", createdByAccountId: teacher, createdAt: now, updatedAt: now,
      });
    return { schoolId, teacher, ana, ben, outsider, stranger, workspaceId };
  });
  const as = (name: string) => t.withIdentity({ subject: `clerk-${slug(name)}`, email: `${slug(name)}@example.test`, emailVerified: true });
  const teacher = as("Ms Ortiz");
  const original = await teacher.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Forces", content: doc("Push and pull."), workspaceId: ids.workspaceId });
  return { ...ids, artifactId: original.artifactId as Id<"spectraArtifacts">, as, teacherAs: teacher, anaAs: as("Ana"), benAs: as("Ben"), cleoAs: as("Cleo") };
}

const snapshotObject = (t: T, schoolId: Id<"schools">, hash: string) =>
  t.run((ctx) => ctx.db.query("artifactSnapshotObjects").withIndex("by_school_hash", (q) => q.eq("schoolId", schoolId).eq("hash", hash)).unique());

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sending a copy", () => {
  it("reaches the people named, frozen as sent, and a newer version shows as newer", async () => {
    const t = setup();
    const w = await seed(t);
    const { sentCopyIds } = await w.teacherAs.mutation(api.sentCopies.send, { artifactId: w.artifactId, people: [w.ana], workspaceIds: [], message: "For Monday" });
    const [sentCopyId] = sentCopyIds;

    const shared = await w.anaAs.query(api.sentCopies.sharedWithMe, {});
    expect(shared).toEqual([expect.objectContaining({ kind: "copy", title: "Forces", opened: false, newer: false })]);
    expect(await w.cleoAs.query(api.sentCopies.sharedWithMe, {})).toEqual([]);
    await expect(w.cleoAs.query(api.sentCopies.open, { sentCopyId })).resolves.toBeNull();

    // The original changes; the copy keeps what was sent.
    await t.run((ctx) => ctx.db.patch(w.artifactId, { content: doc("Changed after sending.") }));
    const opened = await w.anaAs.query(api.sentCopies.open, { sentCopyId });
    expect(opened).toMatchObject({ title: "Forces", message: "For Monday", version: 1, mine: false });
    expect(JSON.stringify(opened?.content)).toContain("Push and pull.");
    await w.anaAs.mutation(api.sentCopies.markOpened, { sentCopyId });

    await w.teacherAs.mutation(api.sentCopies.sendNewVersion, { sentCopyId });
    const after = await w.anaAs.query(api.sentCopies.sharedWithMe, {});
    expect(after[0]).toMatchObject({ opened: true, newer: true });
    expect(JSON.stringify((await w.anaAs.query(api.sentCopies.open, { sentCopyId }))?.content)).toContain("Changed after sending.");
  });

  it("lists what was shared without reading any work's body", async () => {
    const t = setup();
    const w = await seed(t);
    await w.teacherAs.mutation(api.sentCopies.send, { artifactId: w.artifactId, people: [w.ana], workspaceIds: [] });
    const reads = await w.anaAs.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const shared = await (Reflect.get(sharedWithMe, "_handler") as (ctx: QueryCtx, args: object) => Promise<{ title: string }[]>)({ ...ctx, db: observer.db } as unknown as QueryCtx, {});
      expect(shared).toMatchObject([{ title: "Forces" }]);
      return observer.snapshot().reads;
    });
    expect(reads.filter((read) => read.table === "spectraArtifacts")).toEqual([]);
  });

  it("keeps the old snapshot only while a row holds it", async () => {
    const t = setup();
    const w = await seed(t);
    const { sentCopyIds } = await w.teacherAs.mutation(api.sentCopies.send, { artifactId: w.artifactId, people: [w.ana], workspaceIds: [] });
    const first = (await t.run((ctx) => ctx.db.get(sentCopyIds[0])))!.snapshotRef;
    expect((await snapshotObject(t, w.schoolId, first))?.state).toBe("hot");
    await t.run((ctx) => ctx.db.patch(w.artifactId, { content: doc("Second draft.") }));
    await w.teacherAs.mutation(api.sentCopies.sendNewVersion, { sentCopyId: sentCopyIds[0] });
    expect((await snapshotObject(t, w.schoolId, first))).toMatchObject({ state: "cold", refCount: 0 });

    const second = (await t.run((ctx) => ctx.db.get(sentCopyIds[0])))!.snapshotRef;
    await w.teacherAs.mutation(api.sentCopies.unsend, { sentCopyId: sentCopyIds[0] });
    expect(await w.anaAs.query(api.sentCopies.sharedWithMe, {})).toEqual([]);
    // Thirty days after unsending, the sweeper lets the row and its snapshot go.
    vi.setSystemTime(Date.now() + 31 * DAY);
    const swept = await t.run((ctx) => sweepSentCopies(ctx, Date.now(), 50));
    expect(swept.removed).toEqual({ sentCopies: 1, sentCopyRecipients: 1 });
    expect((await snapshotObject(t, w.schoolId, second))?.state).toBe("cold");
  });

  it("to a class reaches its members only, and Make it mine gives them their own copy", async () => {
    const t = setup();
    const w = await seed(t);
    const { sentCopyIds } = await w.teacherAs.mutation(api.sentCopies.send, { artifactId: w.artifactId, people: [], workspaceIds: [w.workspaceId] });
    expect(await w.benAs.query(api.sentCopies.inPlace, { workspaceId: w.workspaceId })).toEqual([expect.objectContaining({ title: "Forces" })]);
    expect(await w.cleoAs.query(api.sentCopies.inPlace, { workspaceId: w.workspaceId })).toEqual([]);
    const kept = await w.benAs.mutation(api.sentCopies.keep, { sentCopyId: sentCopyIds[0] });
    const copy = await t.run((ctx) => ctx.db.get(kept.artifactId));
    expect(copy).toMatchObject({ ownerAccountId: w.ben, title: "Forces" });
    // Keeping again opens the same copy.
    expect((await w.benAs.mutation(api.sentCopies.keep, { sentCopyId: sentCopyIds[0] })).artifactId).toBe(kept.artifactId);
  });

  it("stays inside the school and the places the sender is in", async () => {
    const t = setup();
    const w = await seed(t);
    await expect(w.teacherAs.mutation(api.sentCopies.send, { artifactId: w.artifactId, people: [w.stranger], workspaceIds: [] })).rejects.toThrow("SHARING_SCHOOL_BOUNDARY");
    const own = await w.cleoAs.mutation(api.spectraArtifacts.create, { blueprintKey: "document", title: "Mine", content: doc("x") });
    await expect(w.cleoAs.mutation(api.sentCopies.send, { artifactId: own.artifactId as Id<"spectraArtifacts">, people: [], workspaceIds: [w.workspaceId] })).rejects.toThrow("SENT_COPY_PLACE");
  });
});

describe("assignments", () => {
  async function assigned(t: T) {
    const w = await seed(t);
    const due = Date.now() + 2 * DAY;
    const { assignmentIds } = await w.teacherAs.mutation(api.assignments.create, { artifactId: w.artifactId, workspaceIds: [w.workspaceId], title: "Forces worksheet", instructions: "Answer every question.", dueAt: due });
    return { ...w, assignmentId: assignmentIds[0], due };
  }

  it("gives each member their own copy on first open, and the leader sees only who handed in", async () => {
    const t = setup();
    const w = await assigned(t);
    expect(await w.anaAs.query(api.assignments.mine, {})).toEqual([expect.objectContaining({ title: "Forces worksheet", state: "not_started" })]);

    const opened = await w.anaAs.mutation(api.assignments.open, { assignmentId: w.assignmentId });
    expect(opened.made).toBe(true);
    expect(await w.anaAs.mutation(api.assignments.open, { assignmentId: w.assignmentId })).toEqual({ artifactId: opened.artifactId, made: false });
    expect(await t.run((ctx) => ctx.db.get(opened.artifactId))).toMatchObject({ ownerAccountId: w.ana, title: "Forces worksheet" });

    // Started is the member's own business: the leader sees Not handed in yet.
    let page = await w.teacherAs.query(api.assignments.page, { assignmentId: w.assignmentId });
    expect(page?.roster?.map((row) => [row.person.name, row.state])).toEqual([["Ana", "not_handed_in"], ["Ben", "not_handed_in"]]);
    expect(page).toMatchObject({ members: 2, handedIn: 0 });

    await t.run((ctx) => ctx.db.patch(opened.artifactId, { content: doc("Forces push or pull.") }));
    await w.anaAs.mutation(api.assignments.handIn, { assignmentId: w.assignmentId });
    page = await w.teacherAs.query(api.assignments.page, { assignmentId: w.assignmentId });
    expect(page?.roster?.[0]).toMatchObject({ state: "handed_in", late: false });
    const center = await w.teacherAs.query(api.notificationCenter.listMine, {});
    expect(center.sharing).toEqual([expect.objectContaining({ kind: "assignment", title: "1 person handed in", detail: "Forces worksheet" })]);
    await w.teacherAs.mutation(api.assignments.markSeen, { assignmentId: w.assignmentId });
    expect((await w.teacherAs.query(api.notificationCenter.listMine, {})).sharing).toEqual([]);

    // Changes after handing in don't reach the hand-in.
    await t.run((ctx) => ctx.db.patch(opened.artifactId, { content: doc("Edited later.") }));
    const handInId = page!.roster![0]!.handInId!;
    const view = await w.teacherAs.query(api.assignments.handInView, { handInId });
    expect(JSON.stringify(view?.content)).toContain("Forces push or pull.");
    await expect(w.benAs.query(api.assignments.handInView, { handInId })).resolves.toBeNull();
  });

  it("can be taken back until it is returned, and returns with a score and feedback", async () => {
    const t = setup();
    const w = await assigned(t);
    await w.anaAs.mutation(api.assignments.open, { assignmentId: w.assignmentId });
    await w.anaAs.mutation(api.assignments.handIn, { assignmentId: w.assignmentId });
    const ref = (await t.run((ctx) => ctx.db.query("handIns").collect()))[0]!.snapshotRef!;
    await w.anaAs.mutation(api.assignments.takeBack, { assignmentId: w.assignmentId });
    expect((await snapshotObject(t, w.schoolId, ref))?.refCount).toBe(0);
    expect((await w.teacherAs.query(api.assignments.page, { assignmentId: w.assignmentId }))?.roster?.[0]?.state).toBe("not_handed_in");

    // Handed in after the due time: Late shows, nothing stops it.
    vi.setSystemTime(w.due + 60_000);
    expect(await w.anaAs.mutation(api.assignments.handIn, { assignmentId: w.assignmentId })).toMatchObject({ state: "handed_in", late: true });
    const handInId = (await w.teacherAs.query(api.assignments.page, { assignmentId: w.assignmentId }))!.roster![0]!.handInId!;
    await expect(w.benAs.mutation(api.assignments.giveBack, { handInId, score: 9 })).rejects.toThrow("ASSIGNMENT_NOT_FOUND");
    await w.teacherAs.mutation(api.assignments.giveBack, { handInId, score: 8, maxScore: 10, feedback: "Good use of examples." });
    await expect(w.anaAs.mutation(api.assignments.takeBack, { assignmentId: w.assignmentId })).rejects.toThrow("ASSIGNMENT_NOT_HANDED_IN");

    const mine = await w.anaAs.query(api.assignments.mine, {});
    expect(mine[0]).toMatchObject({ state: "returned", score: 8, maxScore: 10, feedback: "Good use of examples." });
    expect((await w.anaAs.query(api.notificationCenter.listMine, {})).sharing).toEqual([expect.objectContaining({ title: "Returned to you" })]);
    await w.anaAs.mutation(api.assignments.markReturnSeen, { assignmentId: w.assignmentId });
    expect((await w.anaAs.query(api.notificationCenter.listMine, {})).sharing).toEqual([]);

    // Returned again with the score fields emptied: the old score goes, a left-out one stays.
    await w.teacherAs.mutation(api.assignments.giveBack, { handInId, maxScore: 10, feedback: "Kept." });
    expect((await w.anaAs.query(api.assignments.mine, {}))[0]).toMatchObject({ score: 8 });
    await w.teacherAs.mutation(api.assignments.giveBack, { handInId, score: null, maxScore: null, feedback: "See me." });
    const again = (await w.anaAs.query(api.assignments.mine, {}))[0];
    expect(again?.score).toBeUndefined();
    expect(again?.maxScore).toBeUndefined();
  });

  it("is for the leader to set and the members to open", async () => {
    const t = setup();
    const w = await assigned(t);
    await expect(w.anaAs.mutation(api.assignments.create, { artifactId: w.artifactId, workspaceIds: [w.workspaceId], title: "x" })).rejects.toThrow();
    await expect(w.cleoAs.mutation(api.assignments.open, { assignmentId: w.assignmentId })).rejects.toThrow("ASSIGNMENT_NOT_FOUND");
    expect(await w.cleoAs.query(api.assignments.page, { assignmentId: w.assignmentId })).toBeNull();
    // A new assignment reaches members through the bell until they open it.
    expect((await w.benAs.query(api.notificationCenter.listMine, {})).sharing).toEqual([expect.objectContaining({ title: "New assignment in Physics" })]);
  });

  it("reminds once an hour at most, and edits reach the whole batch", async () => {
    const t = setup();
    const w = await assigned(t);
    expect(await w.teacherAs.mutation(api.assignments.remind, { assignmentId: w.assignmentId })).toMatchObject({ reminded: true });
    expect(await w.teacherAs.mutation(api.assignments.remind, { assignmentId: w.assignmentId })).toMatchObject({ reminded: false });
    vi.setSystemTime(Date.now() + REMIND_EVERY_MS + 1);
    expect(await w.teacherAs.mutation(api.assignments.remind, { assignmentId: w.assignmentId })).toMatchObject({ reminded: true });
    await w.teacherAs.mutation(api.assignments.update, { assignmentId: w.assignmentId, title: "Forces, part 1", dueAt: null });
    const edited = await w.anaAs.query(api.assignments.mine, {});
    expect(edited).toEqual([expect.objectContaining({ title: "Forces, part 1" })]);
    expect(edited[0]?.dueAt).toBeUndefined();
    await w.teacherAs.mutation(api.assignments.remove, { assignmentId: w.assignmentId });
    expect(await w.anaAs.query(api.assignments.mine, {})).toEqual([]);
  });
});

describe("read budgets", () => {
  const returned = (snapshot: { reads: Array<{ documentsReturned: number }> }) => snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0);

  it("each new table is read by index, with nothing filtered after", async () => {
    const t = setup();
    const w = await seed(t);
    await w.teacherAs.mutation(api.sentCopies.send, { artifactId: w.artifactId, people: [w.ana], workspaceIds: [w.workspaceId] });
    const { assignmentIds } = await w.teacherAs.mutation(api.assignments.create, { artifactId: w.artifactId, workspaceIds: [w.workspaceId], title: "Worksheet" });
    await w.anaAs.mutation(api.assignments.open, { assignmentId: assignmentIds[0] });
    await w.anaAs.mutation(api.assignments.handIn, { assignmentId: assignmentIds[0] });
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await observer.db.query("sentCopyRecipients").withIndex("by_account_sent", (q) => q.eq("accountId", w.ana)).order("desc").take(40);
      await observer.db.query("sentCopies").withIndex("by_workspace_sent", (q) => q.eq("workspaceId", w.workspaceId).eq("unsentAt", undefined)).order("desc").take(40);
      await observer.db.query("sentCopies").withIndex("by_unsent", (q) => q.gt("unsentAt", 0).lt("unsentAt", Date.now())).take(50);
      await observer.db.query("assignments").withIndex("by_workspace_created", (q) => q.eq("workspaceId", w.workspaceId).eq("deletedAt", undefined)).order("desc").take(40);
      await observer.db.query("handIns").withIndex("by_assignment_state", (q) => q.eq("assignmentId", assignmentIds[0]).eq("state", "handed_in")).take(201);
      return observer.snapshot();
    });
    expect(returned(measured)).toBe(4);
    expect(measured.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });
});
