/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import schema from "./schema";
import { list } from "./workUnits";
import { observeDatabase } from "../scripts/perf-read-ledger";

const modules = import.meta.glob("./**/*.ts");
const person = (subject: string) => ({ subject, email: `${subject}@example.test`, emailVerified: true });

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Work", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const account = async (name: string) => {
      const accountId = await ctx.db.insert("accounts", { clerkId: name, email: `${name}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
      return accountId;
    };
    const ana = await account("ana");
    const ben = await account("ben");
    const artifact = async (ownerAccountId: Id<"accounts">, title: string) => {
      const artifactId = await ctx.db.insert("spectraArtifacts", { ownerAccountId, schoolId, blueprintKey: "document", title, tags: [], content: { type: "doc", content: [] }, textIndex: title, status: "active", createdAt: now, updatedAt: now });
      await ctx.db.insert("spectraArtifactSummaries", { readModelVersion: 2, artifactId, ownerAccountId, schoolId, blueprintKey: "document", status: "active", updatedAt: now, searchText: "", projection: { title } });
      return artifactId;
    };
    return { essay: await artifact(ana, "Essay"), data: await artifact(ana, "Data"), rubric: await artifact(ana, "Rubric"), bens: await artifact(ben, "Ben's notes") };
  });
  return { t, ids, ana: t.withIdentity(person("ana")), ben: t.withIdentity(person("ben")) };
}

describe("a work", () => {
  it("starts from a goal alone, and the same press twice is one work", async () => {
    const { ana } = await setup();
    const first = await ana.mutation(api.workUnits.start, { title: "Economics IA", links: [], key: "one" });
    const again = await ana.mutation(api.workUnits.start, { title: "Economics IA", links: [], key: "one" });
    expect(again.workUnitId).toBe(first.workUnitId);
    expect(first).toMatchObject({ title: "Economics IA", goal: "Economics IA", links: [], status: "active", fixture: false });
    expect(await ana.query(api.workUnits.list, {})).toHaveLength(1);
  });

  it("holds only what the person can open, and nobody else sees it", async () => {
    const { ids, ana, ben } = await setup();
    expect((await ana.mutation(api.workUnits.start, { title: "Mine", links: [{ artifactId: ids.bens }], key: "x" })).links).toEqual([]);
    const unit = await ana.mutation(api.workUnits.start, { title: "Mine", links: [{ artifactId: ids.essay }], key: "y" });
    expect(await ben.query(api.workUnits.open, { workUnitId: unit.workUnitId })).toBeNull();
    await expect(ben.mutation(api.workUnits.update, { workUnitId: unit.workUnitId, edits: [{ kind: "set_title", text: "Ben's" }] })).rejects.toThrow("WORK_UNIT_NOT_FOUND");
    await expect(ben.mutation(api.workUnits.remove, { workUnitId: unit.workUnitId })).rejects.toThrow("WORK_UNIT_NOT_FOUND");
  });

  it("grows, takes a role, lets go of one, and remembers what does not belong", async () => {
    const { ids, ana } = await setup();
    const { workUnitId } = await ana.mutation(api.workUnits.start, { title: "IA", links: [{ artifactId: ids.essay }], key: "k" });
    const edit = (edits: Parameters<typeof ana.mutation<typeof api.workUnits.update>>[1]["edits"]) => ana.mutation(api.workUnits.update, { workUnitId, edits });
    const grown = await edit([
      { kind: "add_links", links: [{ artifactId: ids.data, role: "evidence" }, { artifactId: ids.essay, role: "material" }] },
      { kind: "set_role", artifactId: ids.essay, role: "draft" },
      { kind: "set_next_step", text: "Label the axes", artifactId: ids.data },
    ]);
    expect(grown.unit.links.map((link) => [link.title, link.role])).toEqual([["Essay", "draft"], ["Data", "evidence"]]);
    const less = await edit([{ kind: "remove_links", artifactIds: [ids.data] }, { kind: "not_for", artifactIds: [ids.rubric] }]);
    expect(less.unit.links).toHaveLength(1);
    expect(less.unit.links[0]).not.toHaveProperty("nativeFormat");
    expect(less.unit.notFor).toEqual([ids.rubric]);
    // The next step stays in words; it no longer points at what was let go.
    expect(less.unit.next?.artifactId).toBeUndefined();
  });

  it("says what kind of file each thing is, for a title that doesn't", async () => {
    const { t, ids, ana } = await setup();
    await t.run(async (ctx) => {
      const summary = (await ctx.db.query("spectraArtifactSummaries").collect()).find((row) => row.artifactId === ids.data)!;
      await ctx.db.patch(summary._id, { blueprintKey: "resource", projection: { title: "Data", nativeFormat: "png" } });
    });
    const unit = await ana.mutation(api.workUnits.start, { title: "IA", links: [{ artifactId: ids.data }], key: "k" });
    expect(unit.links[0]).toMatchObject({ title: "Data", type: "resource", nativeFormat: "png" });
  });

  it("forgets a decision and settles a question", async () => {
    const { ana } = await setup();
    const { workUnitId } = await ana.mutation(api.workUnits.start, { title: "IA", links: [], key: "k" });
    const decided = await ana.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "record_decision", text: "Use the sugar tax" }] });
    expect(decided.unit.decisions).toHaveLength(1);
    const forgot = await ana.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "forget_decision", text: "Use the sugar tax" }] });
    expect(forgot.unit.decisions).toHaveLength(0);
  });

  it("keeps the step set aside when another is chosen, and lets go of links in every step", async () => {
    const { ids, ana } = await setup();
    const { workUnitId } = await ana.mutation(api.workUnits.start, { title: "IA", links: [{ artifactId: ids.essay }, { artifactId: ids.data }], key: "k" });
    const edit = async (edits: Parameters<typeof ana.mutation<typeof api.workUnits.update>>[1]["edits"]) => (await ana.mutation(api.workUnits.update, { workUnitId, edits })).unit;
    const offered = await edit([
      { kind: "set_next_step", text: "Finish the draft", artifactId: ids.essay },
      { kind: "set_options", options: [{ text: "Finish the draft" }, { text: "Label the axes", artifactId: ids.data }, { text: "Check the rubric" }] },
    ]);
    // The step already next is not offered a second time.
    expect(offered.options.map((option) => option.text)).toEqual(["Label the axes", "Check the rubric"]);
    const chosen = await edit([{ kind: "choose_option", text: "Label the axes" }]);
    expect(chosen.next).toMatchObject({ text: "Label the axes", artifactId: ids.data });
    expect(chosen.options.map((option) => option.text)).toEqual(["Finish the draft", "Check the rubric"]);
    await expect(edit([{ kind: "choose_option", text: "Something else" }])).rejects.toThrow("isn't one of the steps");
    const less = await edit([{ kind: "remove_links", artifactIds: [ids.essay, ids.data] }]);
    expect([less.next?.artifactId, less.options[0]?.artifactId]).toEqual([undefined, undefined]);
    expect(less.options[0]?.text).toBe("Finish the draft");
  });

  it("is completed, removed and brought back without touching its artifacts", async () => {
    const { t, ids, ana } = await setup();
    const { workUnitId } = await ana.mutation(api.workUnits.start, { title: "IA", links: [{ artifactId: ids.essay }], key: "k" });
    await ana.mutation(api.workUnits.update, { workUnitId, edits: [{ kind: "set_status", status: "completed" }] });
    expect(await ana.query(api.workUnits.list, { status: "active" })).toHaveLength(0);
    await ana.mutation(api.workUnits.remove, { workUnitId });
    expect(await ana.query(api.workUnits.open, { workUnitId })).toBeNull();
    expect(await ana.query(api.workUnits.list, {})).toHaveLength(0);
    await ana.mutation(api.workUnits.restore, { workUnitId });
    expect((await ana.query(api.workUnits.open, { workUnitId }))?.status).toBe("completed");
    expect((await t.run((ctx) => ctx.db.get(ids.essay)))?.status).toBe("active");
  });

  it("keeps how it was left without counting that as a change to it", async () => {
    const { ids, ana } = await setup();
    const unit = await ana.mutation(api.workUnits.start, { title: "IA", links: [{ artifactId: ids.essay }], key: "k" });
    await ana.mutation(api.workUnits.saveArrangement, { workUnitId: unit.workUnitId, arrangement: { open: [ids.essay], side: [] } });
    const after = await ana.query(api.workUnits.open, { workUnitId: unit.workUnitId });
    expect(after?.arrangement?.open).toEqual([ids.essay]);
    expect(after?.revision).toBe(unit.revision);
  });

  it("reads a document's row once however many works hold it, and never its body", async () => {
    const { ids, ana } = await setup();
    for (const key of ["one", "two", "three"])
      await ana.mutation(api.workUnits.start, { title: `Work ${key}`, links: [{ artifactId: ids.essay }, { artifactId: ids.data }], key });
    const reads = await ana.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const works = await (Reflect.get(list, "_handler") as (ctx: QueryCtx, args: object) => Promise<{ links: unknown[] }[]>)({ ...ctx, db: observer.db } as unknown as QueryCtx, {});
      expect(works.map((work) => work.links.length)).toEqual([2, 2, 2]);
      return observer.snapshot().reads;
    });
    const rowsOf = (table: string) => reads.filter((read) => read.table === table).reduce((sum, read) => sum + read.documentsReturned, 0);
    expect(rowsOf("spectraArtifactSummaries")).toBe(2);
    expect(rowsOf("schoolMemberships")).toBe(1);
    expect(rowsOf("spectraArtifacts")).toBe(0);
  });
});
