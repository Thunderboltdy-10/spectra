/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { authorNew, authorEdit } from "../src/features/spectra/ai/harness/authoring";
import { suggestedChanges } from "../src/features/spectra/ai/harness/authoring/suggest";
import { readPrepared } from "../src/features/spectra/suggested/prepare";
import { stillFits, withSuggestion, type SuggestedChange } from "../shared/suggested-edits";

const modules = import.meta.glob("./**/*.ts");
const person = (subject: string) => ({ subject, email: `${subject}@example.test`, emailVerified: true });
const context = { timeZone: "UTC" };

async function setup() {
  const t = convexTest(schema, modules);
  const artifactId = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const account = async (name: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const ana = await account("ana");
    await account("ben");
    const id = await ctx.db.insert("spectraArtifacts", { ownerAccountId: ana, schoolId, blueprintKey: "document", title: "IA draft", tags: [], content: { type: "doc", content: [] }, textIndex: "", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("spectraArtifactSummaries", { readModelVersion: 2, artifactId: id, ownerAccountId: ana, schoolId, blueprintKey: "document", status: "active", updatedAt: now, searchText: "", projection: { title: "IA draft" } });
    return id;
  });
  return { t, artifactId, ana: t.withIdentity(person("ana")), ben: t.withIdentity(person("ben")) };
}
const change = (regionId: string, now = "New words"): SuggestedChange => ({ kind: "change", regionId, value: "{}", base: "1:a", was: "Old words", now });

describe("suggested edits", () => {
  it("wait for their person alone, one for each part, and a no is remembered", async () => {
    const { artifactId, ana, ben } = await setup();
    await expect(ben.mutation(api.suggestedEdits.offer, { artifactId, source: "asked", changes: [change("a")] })).rejects.toThrow();
    expect(await ana.mutation(api.suggestedEdits.offer, { artifactId, source: "asked", why: "Clearer", changes: [change("a"), change("b")] })).toEqual({ offered: 2, left: 0 });
    // A newer one for the same paragraph takes the old one's place.
    await ana.mutation(api.suggestedEdits.offer, { artifactId, source: "asked", changes: [change("a", "Better words")] });
    const waiting = (await ana.query(api.suggestedEdits.inArtifact, { artifactId }))!.changes;
    expect(waiting.map((each) => [each.regionId, each.now])).toEqual([["b", "New words"], ["a", "Better words"]]);
    expect(await ben.query(api.suggestedEdits.inArtifact, { artifactId })).toBeNull();
    await ben.mutation(api.suggestedEdits.settle, { ids: waiting.map((each) => each.id), answer: "accepted" });
    expect((await ana.query(api.suggestedEdits.inArtifact, { artifactId }))!.changes).toHaveLength(2);

    await ana.mutation(api.suggestedEdits.settle, { ids: [waiting[0]!.id], answer: "declined" });
    await ana.mutation(api.suggestedEdits.settle, { ids: [waiting[1]!.id], answer: "accepted" });
    expect(await ana.query(api.suggestedEdits.inArtifact, { artifactId })).toBeNull();
    expect(await ana.mutation(api.suggestedEdits.offer, { artifactId, source: "asked", changes: [change("b")] })).toEqual({ offered: 0, left: 1 });
  });

  it("show on the work, and Spectra works ahead only where something changed since", async () => {
    const { t, artifactId, ana } = await setup();
    const workUnitId = await t.run(async (ctx) => {
      const account = (await ctx.db.get(artifactId))!;
      return ctx.db.insert("workUnits", { ownerAccountId: account.ownerAccountId, schoolId: account.schoolId, title: "Physics IA", goal: "A lab report", cardMessage: "", criteria: [], decisions: [], openQuestions: [], links: [{ artifactId, role: "draft" }], revision: 1, status: "active", fixture: false, createdAt: Date.now(), updatedAt: Date.now() } as never);
    });
    expect(await ana.query(api.suggestedEdits.toPrepare, { now: Date.now() })).toMatchObject({ works: [{ artifactId, work: { title: "Physics IA" } }], more: false });
    await ana.mutation(api.suggestedEdits.offer, { artifactId, source: "prepared", why: "Two units put right", changes: [change("a")] });
    expect((await ana.query(api.workUnits.get, { workUnitId })).links[0]).toMatchObject({ suggested: { waiting: 1, why: "Two units put right", prepared: true } });
    const tomorrow = Date.now() + 25 * 3_600_000;
    expect(await ana.query(api.suggestedEdits.toPrepare, { now: tomorrow })).toEqual({ works: [], more: false });
    const [one] = (await ana.query(api.suggestedEdits.inArtifact, { artifactId }))!.changes;
    await ana.mutation(api.suggestedEdits.settle, { ids: [one!.id], answer: "declined" });
    // Nothing was written since: it is left alone.
    expect(await ana.query(api.suggestedEdits.toPrepare, { now: tomorrow })).toEqual({ works: [], more: false });
    await t.run((ctx) => ctx.db.patch(artifactId, { updatedAt: Date.now() + 1_000 }));
    expect(await ana.query(api.suggestedEdits.toPrepare, { now: tomorrow })).toMatchObject({ works: [{ artifactId, declined: ["New words"] }] });
  });

  it("are thought of with what the work's chat knows, also when nothing in it is called the draft", async () => {
    const { t, artifactId, ana } = await setup();
    const workUnitId = (await ana.mutation(api.workUnits.start, { title: "Biology IA", links: [{ artifactId }], key: "bio" })).workUnitId as Id<"workUnits">;
    const { threadId } = await ana.mutation(api.workChats.open, { workUnitId });
    await t.run(async (ctx) => {
      const thread = (await ctx.db.get(threadId))!;
      await ctx.db.insert("spectraMessages", { threadId, schoolId: thread.schoolId, role: "user", content: "Never write furthermore", createdAt: Date.now(), ordinal: 1 });
      await ctx.db.patch(threadId, { summaryLong: "The water bath is free on Tuesdays only.", messageCount: 1 });
    });
    const [found] = (await ana.query(api.suggestedEdits.toPrepare, { now: Date.now() })).works;
    expect(found).toMatchObject({ artifactId, workUnitId, wantsWays: true });
    expect(JSON.stringify(found?.heard)).toContain("Tuesdays only");
    expect(JSON.stringify(found?.heard)).toContain("Never write furthermore");
    // In a work other people read, what was heard in this person's chat is written nowhere.
    await t.run((ctx) => ctx.db.patch(workUnitId, { sharedAt: 1 }));
    expect((await ana.query(api.suggestedEdits.toPrepare, { now: Date.now() })).works[0]?.wantsWays).toBe(false);
    await ana.mutation(api.suggestedEdits.leaveWays, { workUnitId, ways: [{ text: "Plan the Tuesday trials" }] });
    expect((await t.run((ctx) => ctx.db.get(workUnitId)))?.options).toBeUndefined();
    await t.run((ctx) => ctx.db.patch(workUnitId, { sharedAt: undefined }));
    await ana.mutation(api.suggestedEdits.leaveWays, { workUnitId, ways: [{ text: "Plan the Tuesday trials" }] });
    await ana.mutation(api.suggestedEdits.leaveWays, { workUnitId, ways: [{ text: "Something else" }] });
    expect((await t.run((ctx) => ctx.db.get(workUnitId)))?.options).toEqual([{ text: "Plan the Tuesday trials" }]);
  });
});

describe("an edit cut into suggestions", () => {
  const essay = authorNew("document", { markdown: "# Method\n\nThe speed was 9.8 m/s.\n\nWe repeated it five times.\n\nThe end." }, context).content;
  it("takes one paragraph each, and leaves the rest alone", () => {
    const next = authorEdit("document", essay, [{ op: "replace", find: "9.8 m/s", replace: "9.8 m/s²" }, { op: "insert", after: "five times", markdown: "| Trial | Time |\n| --- | --- |\n| 1 | |" }, { op: "replace", find: "The end.", replace: "" }], context).content;
    const { changes, rest } = suggestedChanges("document", essay, next);
    expect(changes.map((each) => each.kind)).toEqual(["change", "add", "remove"]);
    expect(changes[0]).toMatchObject({ was: "The speed was 9.8 m/s.", now: "The speed was 9.8 m/s²." });
    expect(rest).toBe(false);
  });

  it("goes back into slides, cards, questions and cells, unless they changed since", () => {
    const deck = authorNew("flashcard_deck", { items: [{ front: "ATP?", back: "Energy" }, { front: "DNA?", back: "Genes" }] }, context).content;
    const better = authorEdit("flashcard_deck", deck, [{ op: "update", item: 2, back: "Carries genes" }, { op: "add", items: [{ front: "RNA?", back: "Copies" }] }], context).content;
    const { changes } = suggestedChanges("flashcard_deck", deck, better);
    expect(changes.map((each) => [each.kind, each.label])).toEqual([["change", "Card 2"], ["add", "New card"]]);
    const applied = changes.reduce<unknown>((content, each) => withSuggestion("flashcard_deck", content, each), deck) as { cards: Array<{ back: unknown }> };
    expect(applied.cards).toHaveLength(3);
    expect(suggestedChanges("flashcard_deck", applied, better).changes).toEqual([]);
    const edited = { ...deck, cards: (deck.cards as Array<Record<string, unknown>>).map((card, at) => (at === 1 ? { ...card, back: "Mine" } : card)) };
    expect(stillFits("flashcard_deck", edited, changes[0]!)).toBe(false);
    expect(withSuggestion("flashcard_deck", edited, changes[0]!)).toBe(edited);

    const book = authorNew("sheets", { sheets: [{ name: "Data", rows: [["t", "v"], [1, 2], [2, 5]] }] }, context).content;
    const fixed = authorEdit("sheets", book, [{ op: "set_range", range: "B3:B4", values: [[4], ["=SUM(B2:B3)"]] }], context).content;
    const cells = suggestedChanges("sheets", book, fixed).changes;
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({ label: "Data, 2 cells", was: "B3: 5\nB4: empty" });
    expect(suggestedChanges("sheets", withSuggestion("sheets", book, cells[0]!), fixed).changes).toEqual([]);

    const slides = authorNew("presentation", { slides: [{ title: "One", body: "- a" }, { title: "Two", body: "- b" }] }, context).content;
    const retitled = authorEdit("presentation", slides, [{ op: "update_slide", slide: 2, title: "Second" }], context).content;
    const [slide] = suggestedChanges("presentation", slides, retitled).changes;
    expect(slide).toMatchObject({ kind: "change", label: "Slide 2" });
    expect(suggestedChanges("presentation", withSuggestion("presentation", slides, slide!), retitled).changes).toEqual([]);
  });

  it("reads what Spectra prepared: what doesn't apply or goes too far is left out", () => {
    const answer = JSON.stringify({ why: "A unit and a gap.", operations: [
      { op: "replace", find: "9.8 m/s", replace: "9.8 m/s²", why: "It is an acceleration." },
      { op: "replace", find: "words that are not there", replace: "x" },
      { op: "rewrite", markdown: "All new" },
    ], notes: [{ at: "repeated it five times", say: "Say why five is enough." }, { at: "nowhere", say: "?" }] });
    const prepared = readPrepared("document", essay, answer, context);
    expect(prepared.why).toBe("A unit and a gap.");
    expect(prepared.changes.map(({ kind, why }) => [kind, why])).toEqual([["change", "It is an acceleration."], ["note", "Say why five is enough."]]);
  });
});
