/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import schema from "./schema";
import { FINISHED_WORKS_SLUG } from "../shared/memory-files";
import { trashGoesAt } from "../shared/trash";

/* What was done in finished works: written once, shown on Passport and remembered. */

const modules = import.meta.glob("./**/*.ts");
const person = (subject: string) => ({ subject, email: `${subject}@example.test`, emailVerified: true });
const DAY = 86_400_000;

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Works", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const account = async (name: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const ana = await account("ana");
    await account("ben");
    const work = (title: string, more: object = {}) =>
      ctx.db.insert("workUnits", { ownerAccountId: ana, schoolId, title, goal: "Hand it in", cardMessage: "", criteria: [], decisions: [], openQuestions: [], links: [], status: "active", revision: 1, fixture: false, createdAt: now, updatedAt: now, ...more });
    return { ana, schoolId, essay: await work("Sugar tax commentary"), old: await work("Trip to Rome", { status: "completed", threadsEndAt: trashGoesAt(now - 3 * DAY) }), going: await work("Biology test"), now };
  });
  return { t, ...ids, me: t.withIdentity(person("ana")), other: t.withIdentity(person("ben")) };
}

const finish = { edits: [{ kind: "set_status" as const, status: "completed" as const }] };

describe("finished works", () => {
  it("knows when each was finished, also those from before this was kept", async () => {
    const { me, essay, old, now } = await setup();
    await me.mutation(api.workUnits.update, { workUnitId: essay, ...finish });
    const { works, untold } = await me.query(api.finishedWorks.list, {});
    expect(untold).toBe(true);
    expect(works.map((work) => work.workUnitId).sort()).toEqual([essay, old].sort());
    expect(works.find((work) => work.workUnitId === old)!.finishedAt).toBeCloseTo(now - 3 * DAY, -4);
  });

  it("has what was done written soon after, by itself", async () => {
    const { t, me, ana, essay } = await setup();
    const queued = () => t.run((ctx) => ctx.db.query("backgroundWork").withIndex("by_account_kind", (q) => q.eq("accountId", ana).eq("kind", "finished")).unique());
    expect(await queued()).toBeNull();
    await me.mutation(api.workUnits.update, { workUnitId: essay, ...finish });
    expect(await queued()).toMatchObject({ kind: "finished" });
  });

  it("gives each to one writer at a time, latest first, and keeps the first words", async () => {
    const { me, other, essay, old } = await setup();
    await me.mutation(api.workUnits.update, { workUnitId: essay, ...finish });
    const [first] = await me.mutation(api.finishedWorks.claim, { most: 1 });
    expect(first).toMatchObject({ id: essay, title: "Sugar tax commentary", goal: "Hand it in" });
    expect((await me.mutation(api.finishedWorks.claim, { most: 4 })).map((work) => work.id)).toEqual([old]);
    expect(await me.mutation(api.finishedWorks.claim, { most: 4 })).toEqual([]);
    expect(await other.mutation(api.finishedWorks.claim, { most: 4 })).toEqual([]);
    const told = (words: string) => ({ works: [{ workUnitId: essay as string, words }] });
    expect(await other.mutation(api.finishedWorks.tell, told("Not theirs."))).toEqual({ kept: 0 });
    expect(await me.mutation(api.finishedWorks.tell, told("You wrote it."))).toEqual({ kept: 1 });
    expect(await me.mutation(api.finishedWorks.tell, told("You wrote it twice."))).toEqual({ kept: 0 });
    expect((await me.query(api.finishedWorks.list, {})).works.find((work) => work.workUnitId === essay)?.words).toBe("You wrote it.");
  });

  it("is remembered as a note nobody writes to, while the work is finished", async () => {
    const { me, essay } = await setup();
    expect((await me.query(api.spectraMemory.head, {})).topics).toEqual([]);
    await me.mutation(api.workUnits.update, { workUnitId: essay, ...finish });
    await me.mutation(api.finishedWorks.claim, { most: 1 });
    await me.mutation(api.finishedWorks.tell, { works: [{ workUnitId: essay, words: "You argued that buyers pay most of it." }] });
    expect((await me.query(api.spectraMemory.head, {})).topics).toMatchObject([{ slug: FINISHED_WORKS_SLUG, load: "ask" }]);
    expect((await me.query(api.spectraMemory.readTopic, { slug: FINISHED_WORKS_SLUG }))?.content).toMatch(/^\d{4}-\d\d-\d\d, Sugar tax commentary: You argued/);
    expect(await me.mutation(api.spectraMemory.update, { file: "topic", slug: FINISHED_WORKS_SLUG, add: "Mine" })).toMatchObject({ ok: false });
    // Taken up again it is no longer something done, and finished again it is told anew.
    await me.mutation(api.workUnits.update, { workUnitId: essay, edits: [{ kind: "set_status", status: "active" }] });
    expect((await me.query(api.spectraMemory.head, {})).topics).toEqual([]);
    await me.mutation(api.workUnits.update, { workUnitId: essay, ...finish });
    expect((await me.mutation(api.finishedWorks.claim, { most: 1 })).map((work) => work.id)).toEqual([essay]);
  });

  it("writes nothing while memory is off, and gives up on one that keeps failing", async () => {
    const { t, me, ana, schoolId, old } = await setup();
    const off = await t.run((ctx) => ctx.db.insert("memoryPreferences", { accountId: ana, schoolId, enabled: false, capturePaused: false, categoryControls: { declaredFacts: true, preferences: true, decisions: true, workflows: true, commitments: true, learningSignals: true, relationships: true, workspaceConventions: true }, capsuleTargetTokens: 1, createdAt: Date.now(), updatedAt: Date.now() }));
    expect(await me.mutation(api.finishedWorks.claim, { most: 4 })).toEqual([]);
    expect((await me.query(api.finishedWorks.list, {})).untold).toBe(false);
    await t.run((ctx) => ctx.db.delete(off));
    for (let go = 0; go < 3; go += 1) {
      expect((await me.mutation(api.finishedWorks.claim, { most: 4 })).map((work) => work.id)).toEqual([old]);
      await t.run(async (ctx) => {
        const row = await ctx.db.query("finishedWorks").withIndex("by_work", (q) => q.eq("workUnitId", old)).unique();
        await ctx.db.patch(row!._id, { askedAt: 0 });
      });
    }
    expect(await me.mutation(api.finishedWorks.claim, { most: 4 })).toEqual([]);
    expect((await me.query(api.finishedWorks.list, {})).untold).toBe(false);
  });
});
