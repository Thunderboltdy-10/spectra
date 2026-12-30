/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { upsertArtifactSummary } from "./orgTreeShared";
import schema from "./schema";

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
    const essay = await artifact(ana, "Essay");
    const other = await artifact(ben, "Ben's notes");
    await ctx.db.insert("collaborationRooms", { artifactId: essay, schoolId, typeKey: "document", provider: "self_hosted_yjs", partitionKey: "root", schemaVersion: 2, policyVersion: 0, status: "active", nextSequence: 1, snapshotSequence: 0, uncompactedBytes: 0, createdAt: now, updatedAt: now });
    return { ana, ben, essay, other };
  });
  return { t, ids, ana: t.withIdentity(person("ana")), ben: t.withIdentity(person("ben")) };
}

const grantFor = (as: Awaited<ReturnType<typeof setup>>["ana"], scopes = ["work.read", "work.write"]) =>
  as.mutation(api.assistantGrants.create, { clientName: "ChatGPT", assistantName: "ChatGPT", scopes, codeId: "code" });

const unit = (essay: Id<"spectraArtifacts">) => ({
  title: "Economics IA",
  goal: "Say who pays",
  cardMessage: "The diagram is drawn.",
  criteria: [],
  decisions: [],
  openQuestions: ["Is it worth it?"],
  next: { text: "Check the labels", artifactId: essay, anchor: "block-1" },
  links: [{ artifactId: essay, role: "draft" as const }],
  status: "active" as const,
  fixture: true,
});

describe("an assistant's permission", () => {
  it("belongs to one person and ends when they disconnect it", async () => {
    const { ana, ben } = await setup();
    const grantId = await grantFor(ana);
    expect(await ana.query(api.assistantGrants.current, { grantId })).toMatchObject({ assistantName: "ChatGPT", displayName: "ana" });
    await expect(ben.query(api.assistantGrants.current, { grantId })).rejects.toThrow("ASSISTANT_GRANT_ENDED");
    expect(await ben.mutation(api.assistantGrants.revoke, { grantId })).toBe(false);
    expect(await ana.mutation(api.assistantGrants.revoke, { grantId })).toBe(true);
    await expect(ana.query(api.assistantGrants.current, { grantId })).rejects.toThrow("ASSISTANT_GRANT_ENDED");
  });

  it("tells the time where the school is, until the person has a zone of their own", async () => {
    const { t, ids, ana } = await setup();
    const grantId = await grantFor(ana);
    expect(await ana.query(api.assistantGrants.current, { grantId })).toMatchObject({ timeZone: "Europe/Madrid" });
    await t.run((ctx) => ctx.db.insert("briefSchedules", { accountId: ids.ana, clerkId: "ana", wakeTime: "07:00", timeZone: "Europe/London", nextAt: Date.now(), updatedAt: Date.now() }));
    expect(await ana.query(api.assistantGrants.current, { grantId })).toMatchObject({ timeZone: "Europe/London" });
  });

  it("ends when a sign-in code or an old refresh token is used again", async () => {
    const { t, ana } = await setup();
    const first = await grantFor(ana);
    expect(await ana.mutation(api.assistantGrants.redeemCode, { grantId: first, codeId: "code" })).toMatchObject({ ok: true });
    expect(await ana.mutation(api.assistantGrants.redeemCode, { grantId: first, codeId: "code" })).toEqual({ ok: false });
    await expect(ana.query(api.assistantGrants.current, { grantId: first })).rejects.toThrow("ASSISTANT_GRANT_ENDED");

    const second = await grantFor(ana);
    expect(await ana.mutation(api.assistantGrants.refresh, { grantId: second, generation: 0 })).toMatchObject({ ok: true, generation: 1 });
    // The answer got lost: the same token once more, straight away, is the same client.
    expect(await ana.mutation(api.assistantGrants.refresh, { grantId: second, generation: 0 })).toMatchObject({ ok: true, generation: 1 });
    await t.run((ctx) => ctx.db.patch(second, { refreshedAt: Date.now() - 61_000 }));
    expect(await ana.mutation(api.assistantGrants.refresh, { grantId: second, generation: 0 })).toEqual({ ok: false });
    await expect(ana.query(api.assistantGrants.current, { grantId: second })).rejects.toThrow("ASSISTANT_GRANT_ENDED");
  });

  it("opens a view once per ticket", async () => {
    const { ana } = await setup();
    const ticket = { grantId: await grantFor(ana), ticketId: "t1", expiresAt: Date.now() + 60_000 };
    expect(await ana.mutation(api.assistantGrants.spendTicket, ticket)).toBe(true);
    expect(await ana.mutation(api.assistantGrants.spendTicket, ticket)).toBe(false);
    expect(await ana.mutation(api.assistantGrants.spendTicket, { ...ticket, ticketId: "t2", expiresAt: Date.now() - 1 })).toBe(false);
  });

  it("holds an open room only while it lasts, and only for its own person", async () => {
    const { t, ids, ana, ben } = await setup();
    const grantId = await grantFor(ana);
    const room = { accountId: ids.ana, artifactId: ids.essay, partitionKey: "root", policyVersion: 0 };
    const allowed = async (extra: object = {}) => (await t.query(internal.collaborationGatewayStore.authorize, { ...room, ...extra })).allowed;
    expect(await allowed({ grantId })).toBe(true);
    expect(await allowed({ grantId: await grantFor(ben) })).toBe(false);
    await t.run((ctx) => ctx.db.patch(grantId, { expiresAt: Date.now() - 1 }));
    expect(await allowed({ grantId })).toBe(false);
    await t.run((ctx) => ctx.db.patch(grantId, { expiresAt: Date.now() + 60_000 }));
    expect(await allowed({ grantId })).toBe(true);
    await ana.mutation(api.assistantGrants.revoke, { grantId });
    expect(await allowed({ grantId })).toBe(false);
    // The person's own editor in Spectra carries no grant and stays open.
    expect(await allowed()).toBe(true);
  });

  it("opens a room only to read when it may only read", async () => {
    const { t, ids, ana } = await setup();
    const room = { accountId: ids.ana, artifactId: ids.essay, partitionKey: "root", policyVersion: 0 };
    const opened = async (scopes: string[]) => t.query(internal.collaborationGatewayStore.authorize, { ...room, grantId: await grantFor(ana, scopes) });
    expect(await opened(["work.read"])).toMatchObject({ allowed: true, level: "read", canModify: false });
    expect(await opened(["work.read", "work.write"])).toMatchObject({ allowed: true, level: "modify", canModify: true });
  });

  it("starts an edit once, and only with permission to edit that document", async () => {
    const { ids, ana } = await setup();
    const edit = { artifactId: ids.essay, key: "k", digest: "d", instruction: "Rewrite" };
    await expect(ana.mutation(api.assistantGrants.beginEdit, { ...edit, grantId: await grantFor(ana, ["work.read"]) })).rejects.toThrow("ASSISTANT_SCOPE_MISSING");
    const grantId = await grantFor(ana);
    await expect(ana.mutation(api.assistantGrants.beginEdit, { ...edit, grantId, artifactId: ids.other })).rejects.toThrow();
    const began = await ana.mutation(api.assistantGrants.beginEdit, { ...edit, grantId });
    if (began.state !== "new") throw new Error("expected a new edit");
    expect(await ana.mutation(api.assistantGrants.beginEdit, { ...edit, grantId })).toEqual({ state: "running" });
    await ana.mutation(api.assistantGrants.settleEdit, { editId: began.editId, executionId: began.executionId, saved: true, receipt: "done" });
    expect(await ana.mutation(api.assistantGrants.beginEdit, { ...edit, grantId })).toEqual({ state: "saved", receipt: "done" });
    await expect(ana.mutation(api.assistantGrants.beginEdit, { ...edit, grantId, digest: "other" })).rejects.toThrow("ASSISTANT_KEY_REUSED");
  });

  it("answers an edit whose server stopped from what the save left behind", async () => {
    const { t, ids, ana } = await setup();
    const grantId = await grantFor(ana);
    const edit = { artifactId: ids.essay, instruction: "Rewrite", grantId };
    const interrupted = async (key: string, output?: object) => {
      const began = await ana.mutation(api.assistantGrants.beginEdit, { ...edit, key, digest: key });
      if (began.state !== "new") throw new Error("expected a new edit");
      await t.run(async (ctx) => {
        await ctx.db.insert("spectraOperations", {
          actorType: "ai", runId: began.runId, executionId: began.executionId,
          type: "artifact.update", input: {}, status: "executing", requiresConfirmation: false, affected: [], createdAt: Date.now(), ...(output ? { output } : {}),
        } as never);
      });
      return began;
    };
    const expire = (runId: Id<"spectraAiRuns">) => t.run((ctx) => ctx.db.patch(runId, { leaseExpiresAt: Date.now() - 1 }));
    const receipt = { artifactWriteReceipt: { scope: "s", result: {} } };

    const lost = await interrupted("lost");
    await expire(lost.runId);
    expect(await ana.mutation(api.assistantGrants.beginEdit, { ...edit, key: "lost", digest: "lost" })).toMatchObject({ state: "new" });
    // The old try is over, so nothing it still had on its way can be saved.
    expect((await t.run((ctx) => ctx.db.get(lost.runId)))?.status).toBe("failed");

    const landed = await interrupted("landed", receipt);
    expect(await ana.mutation(api.assistantGrants.settleEdit, { editId: landed.editId, executionId: landed.executionId, saved: false, receipt: "error" })).toEqual({ landed: true });
    await expire(landed.runId);
    expect(await ana.mutation(api.assistantGrants.beginEdit, { ...edit, key: "landed", digest: "landed" })).toMatchObject({ state: "saved" });
  });
});

describe("a step an assistant asks for", () => {
  const ask = (as: Awaited<ReturnType<typeof setup>>["ana"], grantId: Id<"assistantGrants">, key: string, more: { asks?: boolean } = {}) =>
    as.mutation(api.assistantGrants.beginEdit, { grantId, key, digest: key, instruction: "Moving it", repeatMs: 180_000, ...more });

  it("waits for the person and shows the same question again, to them alone", async () => {
    const { t, ana, ben } = await setup();
    const grantId = await grantFor(ana);
    const began = await ask(ana, grantId, "share");
    if (began.state !== "new") throw new Error("not new");
    await t.run((ctx) => ctx.db.patch(began.runId, { status: "awaiting_confirmation" }));
    await ana.mutation(api.assistantGrants.settleEdit, { editId: began.editId, executionId: began.executionId, saved: false, waiting: true, receipt: "the question" });
    expect(await ask(ana, grantId, "share")).toEqual({ state: "waiting", runId: began.runId, executionId: began.executionId, receipt: "the question" });
    expect(await ana.query(api.assistantGrants.requestOf, { runId: began.runId })).toMatchObject({ state: "waiting", assistantName: "ChatGPT" });
    expect(await ben.query(api.assistantGrants.requestOf, { runId: began.runId })).toBeNull();

    await t.run((ctx) => ctx.db.patch(began.runId, { status: "running" }));
    await ana.mutation(api.assistantGrants.settleEdit, { editId: began.editId, executionId: began.executionId, saved: true, receipt: "done" });
    expect(await ana.query(api.assistantGrants.requestOf, { runId: began.runId })).toMatchObject({ state: "saved" });
    expect(await t.run((ctx) => ctx.db.get(began.runId))).toMatchObject({ status: "completed" });
  });

  it("isn't done twice when its answer was lost, but is when it's wanted again", async () => {
    const { t, ana } = await setup();
    const grantId = await grantFor(ana);
    const done = async (key: string) => {
      const began = await ask(ana, grantId, key);
      if (began.state === "new") await ana.mutation(api.assistantGrants.settleEdit, { editId: began.editId, executionId: began.executionId, saved: true, receipt: key });
      return began.state;
    };
    expect([await done("move"), await done("move")]).toEqual(["new", "saved"]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    // Undone in between, so the same words are a new wish.
    expect([await done("undo"), await done("move")]).toEqual(["new", "new"]);
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query("assistantEdits").collect()) await ctx.db.patch(row._id, { settledAt: Date.now() - 200_000 });
    });
    expect(await done("move")).toBe("new");
  });

  it("undoes one step after another, each once", async () => {
    const { ana } = await setup();
    const grantId = await grantFor(ana);
    const step = async (key: string, during?: (began: { runId: Id<"spectraAiRuns">; executionId: string }) => Promise<void>) => {
      const began = await ask(ana, grantId, key);
      if (began.state !== "new") throw new Error(began.state);
      await new Promise((resolve) => setTimeout(resolve, 3));
      await during?.(began);
      await ana.mutation(api.assistantGrants.settleEdit, { editId: began.editId, executionId: began.executionId, saved: true, receipt: key });
      return began.runId;
    };
    const [first, second] = [await step("first"), await step("second")];
    const undone: Array<string | null> = [];
    const undo = (key: string) =>
      step(key, async ({ runId, executionId }) => {
        const previous = await ana.query(api.spectraRuns.previousForUndo, { runId, executionId });
        undone.push(previous?.runId ?? null);
        if (previous) await ana.mutation(api.spectraRunUndo.recordReversal, { runId, executionId, previousRunId: previous.runId, previousExecutionId: previous.executionId });
      });
    await undo("undo 1");
    await undo("undo 2");
    await undo("undo 3");
    expect(undone).toEqual([second, first, null]);
  });

  it("may ask a question without permission to change anything", async () => {
    const { ana } = await setup();
    const grantId = await grantFor(ana, ["work.read"]);
    await expect(ask(ana, grantId, "move")).rejects.toThrow("ASSISTANT_SCOPE_MISSING");
    expect(await ask(ana, grantId, "which", { asks: true })).toMatchObject({ state: "new" });
  });
});

describe("a work unit", () => {
  it("is its owner's alone and leaves out documents they can no longer open", async () => {
    const { t, ids, ana, ben } = await setup();
    const workUnitId = await ana.mutation(api.workUnits.create, unit(ids.essay));
    await expect(ben.query(api.workUnits.get, { workUnitId })).rejects.toThrow("WORK_UNIT_NOT_FOUND");
    expect(await ben.query(api.workUnits.list, {})).toEqual([]);
    await expect(ben.mutation(api.workUnits.create, unit(ids.essay))).rejects.toThrow();
    const open = await ana.query(api.workUnits.get, { workUnitId });
    await t.run(async (ctx) => {
      await ctx.db.patch(ids.essay, { status: "archived" });
      await upsertArtifactSummary(ctx, (await ctx.db.get(ids.essay))!);
    });
    const read = await ana.query(api.workUnits.get, { workUnitId });
    expect(open.links).toMatchObject([{ title: "Essay", canEdit: true }]);
    expect(read.links).toEqual([]);
    expect(read.next).toEqual({ text: "Check the labels" });
  });

  it("changes one thing at a time, once per request, and never over a newer version", async () => {
    const { ids, ana } = await setup();
    const workUnitId = await ana.mutation(api.workUnits.create, unit(ids.essay));
    const step = { workUnitId, expectedRevision: 1, edits: [{ kind: "set_next_step" as const, text: "Write the judgement" }], key: "a", digest: "a" };
    const saved = await ana.mutation(api.workUnits.update, step);
    expect(saved).toMatchObject({ status: "saved", revision: 2, changed: ["next"], unit: { next: { text: "Write the judgement", artifactId: ids.essay } } });
    expect(saved.unit.next).not.toHaveProperty("anchor", "block-1");
    expect(await ana.mutation(api.workUnits.update, step)).toMatchObject({ status: "saved", replayed: true, revision: 2 });
    expect(await ana.mutation(api.workUnits.update, { ...step, key: "b", digest: "b" })).toMatchObject({ status: "conflict", revision: 2 });
    await expect(
      ana.mutation(api.workUnits.update, { ...step, expectedRevision: 2, key: "c", digest: "c", edits: [{ kind: "set_next_step", text: "Elsewhere", artifactId: ids.other }] }),
    ).rejects.toThrow("WORK_UNIT_INVALID");
  });
});
