/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api } from "./_generated/api";
import { observeDatabase } from "../scripts/perf-read-ledger";

/*
 * First run (docs/workspace/08): what `firstRun.status` answers, in a few
 * indexed reads, and the passport draft a person reads before Memory writes
 * it: lines changed or taken out, saved at once, and taken back with Undo.
 */

const modules = import.meta.glob("./**/*.ts");

function setup() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"]) aggregateTest.register(t, name);
  return t;
}
type T = ReturnType<typeof setup>;

async function seed(t: T) {
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "North", slug: `north-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const person = async (name: string, role: "teacher" | "student") => {
      const accountId = await ctx.db.insert("accounts", { clerkId: `clerk-${name}`, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role, status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const teacher = await person("ortiz", "teacher");
    const ana = await person("ana", "student");
    const workspaceId = await ctx.db.insert("spectraWorkspaces", { ownerAccountId: teacher, schoolId, title: "Physics", status: "active", defaultView: "cards", createdAt: now, updatedAt: now, lastActivityAt: now });
    await ctx.db.insert("accessGrants", {
      schoolId, resourceType: "workspace", resourceId: workspaceId, principalType: "account", principalId: ana,
      level: "read", capabilities: ["read"], source: "direct", createdByAccountId: teacher, createdAt: now, updatedAt: now,
    });
    return { teacher, ana, workspaceId };
  });
  const as = (name: string) => t.withIdentity({ subject: `clerk-${name}`, email: `${name}@example.test`, emailVerified: true });
  return { ...ids, teacherAs: as("ortiz"), anaAs: as("ana") };
}

describe("first run status", () => {
  it("says what the person has, and that a teacher leads the class others are in", async () => {
    const t = setup();
    const w = await seed(t);
    const teacher = await w.teacherAs.query(api.firstRun.status, {});
    expect(teacher).toMatchObject({ desktop: null, providers: {}, shared: false, leads: { workspaceId: w.workspaceId, title: "Physics", sent: false, assigned: false } });
    const ana = await w.anaAs.query(api.firstRun.status, {});
    expect(ana?.leads).toBeNull();
  });

  it("reads a handful of rows by index, with nothing filtered after", async () => {
    const t = setup();
    const w = await seed(t);
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await observer.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", w.teacher).eq("state", "active")).first();
      await observer.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", w.teacher)).take(12);
      await observer.db.query("sentCopyRecipients").withIndex("by_account_sent", (q) => q.eq("accountId", w.teacher)).first();
      await observer.db.query("spectraWorkspaces").withIndex("by_account_status", (q) => q.eq("ownerAccountId", w.teacher).eq("status", "active")).take(12);
      await observer.db.query("accessGrants").withIndex("by_resource", (q) => q.eq("resourceType", "workspace").eq("resourceId", w.workspaceId)).take(2);
      await observer.db.query("sentCopies").withIndex("by_sender_sent", (q) => q.eq("senderAccountId", w.teacher)).order("desc").take(8);
      await observer.db.query("assignments").withIndex("by_creator_created", (q) => q.eq("creatorAccountId", w.teacher)).first();
      return observer.snapshot();
    });
    expect(measured.reads.reduce((sum, row) => sum + row.documentsReturned, 0)).toBeLessThanOrEqual(4);
    expect(measured.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });
});

describe("passport draft", () => {
  it("waits for the person, keeps their edits, saves at once and undoes as a whole", async () => {
    const t = setup();
    const w = await seed(t);
    const run = { runId: "passport-run", draft: { app: "ChatGPT" } };
    await w.anaAs.mutation(api.spectraMemory.update, { ...run, file: "about", add: "Ana is in Year 11." });
    await w.anaAs.mutation(api.spectraMemory.update, { ...run, file: "preferences", add: "Short answers." });
    await w.anaAs.mutation(api.spectraMemory.update, { ...run, file: "about", add: "Ana plays the cello." });

    // Nothing is written until it is saved.
    expect((await w.anaAs.query(api.spectraMemory.head, {})).about).toBe("");
    const draft = await w.anaAs.query(api.spectraMemory.draft, {});
    expect(draft?.app).toBe("ChatGPT");
    expect(draft?.changes).toHaveLength(3);

    await w.anaAs.mutation(api.spectraMemory.editDraft, { draftId: draft!.draftId, index: 0, text: "Ana is in Year 12." });
    await w.anaAs.mutation(api.spectraMemory.editDraft, { draftId: draft!.draftId, index: 2, remove: true });
    expect(await w.anaAs.query(api.spectraMemory.draft, {})).toMatchObject({ changes: [{ add: "Ana is in Year 12." }, { add: "Short answers." }] });

    // Another person can't touch it.
    await expect(w.teacherAs.mutation(api.spectraMemory.saveDraft, { draftId: draft!.draftId })).rejects.toThrow("PASSPORT_DRAFT_GONE");

    expect(await w.anaAs.mutation(api.spectraMemory.saveDraft, { draftId: draft!.draftId })).toEqual({ saved: 2, failed: 0 });
    const saved = await w.anaAs.query(api.spectraMemory.head, {});
    expect(saved.about).toContain("Year 12");
    expect(saved.about).not.toContain("cello");
    expect(saved.preferences).toContain("Short answers.");
    expect(await w.anaAs.query(api.spectraMemory.draft, {})).toBeNull();

    await w.anaAs.mutation(api.spectraMemory.undoDraft, { draftId: draft!.draftId });
    const undone = await w.anaAs.query(api.spectraMemory.head, {});
    expect(undone.about).not.toContain("Year 12");
    expect(undone.preferences).not.toContain("Short answers.");
  });

  it("put away, nothing is written", async () => {
    const t = setup();
    const w = await seed(t);
    await w.anaAs.mutation(api.spectraMemory.update, { runId: "passport-two", draft: { app: "Claude" }, file: "about", add: "Likes maths." });
    const draft = await w.anaAs.query(api.spectraMemory.draft, {});
    await w.anaAs.mutation(api.spectraMemory.discardDraft, { draftId: draft!.draftId });
    expect(await w.anaAs.query(api.spectraMemory.draft, {})).toBeNull();
    expect((await w.anaAs.query(api.spectraMemory.head, {})).about).toBe("");
  });
});
