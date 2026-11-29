/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { ensurePlannerProjection, ensureTimetableProjection } from "./managebac";
import { contentWasUsed, settleTaskMoves, step, TASK_MOVE_PAGE, TASK_MOVE_UNDO_MS } from "./taskMoves";
import { observeDatabase } from "../scripts/perf-read-ledger";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "task-moves", email: "tasks@example.test", emailVerified: true as const };
const stepHandler = Reflect.get(step, "_handler") as (ctx: MutationCtx, args: { moveId: Id<"taskMoves">; cursor: string | null }) => Promise<null>;

async function fixture() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"]) aggregateTest.register(t, name);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Move test", slug: crypto.randomUUID(), verifiedDomains: [], status: "active", timezone: "UTC", policyVersion: 1, createdAt: now, updatedAt: now });
    const accountId = await ctx.db.insert("accounts", { clerkId: identity.subject, email: identity.email, emailVerified: true, name: "Mover", status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const integrationId = await ctx.db.insert("schoolIntegrations", {
      schoolId,
      provider: "managebac",
      baseUrl: "https://moves.example.test",
      authHeaderName: "X-API-Key",
      authScheme: "raw",
      status: "connected",
      tokenMode: "read_only",
      secretPurpose: "managebac-moves",
      manifestVersion: 1,
      capabilityCoverage: { discovered: 1, verifiedReadable: 1, unverified: 0, failed: 0, quarantined: 0 },
      syncPolicy: { frequencyMinutes: 60, autoCreateClasses: false, autoImportTasks: true, autoApplySafeUpdates: true, conflictMode: "review" },
      freshnessSlaMinutes: 60,
      requestBudgetPerMinute: 30,
      bootstrapVersion: 1,
      createdByAccountId: accountId,
      updatedByAccountId: accountId,
      createdAt: now,
      updatedAt: now,
    });
    return { schoolId, accountId, integrationId };
  });
  return { t, ...ids, student: t.withIdentity(identity) };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

/** A ManageBac task as the old sync left it: its deadline, its layer, and a task work in the Library. */
async function oldTask(f: Fixture, key: string, title: string) {
  return f.t.run(async (ctx) => {
    const now = Date.now();
    const recordId = await ctx.db.insert("externalRecords", {
      integrationId: f.integrationId,
      schoolId: f.schoolId,
      providerRecordId: key,
      providerRecordKey: `assignment:${key}`,
      recordType: "assignment",
      classification: "personal",
      audienceScope: "mapped_user",
      mappedAccountId: f.accountId,
      normalized: { title, description: "Answer the questions.", dueAt: now + 3 * 86_400_000 },
      payloadVersion: "v2p2",
      sourceHash: `${key}-hash`,
      tombstone: false,
      fetchedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const integration = (await ctx.db.get(f.integrationId))!;
    const record = (await ctx.db.get(recordId))!;
    await ensureTimetableProjection(ctx, integration, f.accountId, record);
    const { projection } = await ensurePlannerProjection(ctx, integration, f.accountId, record);
    return { recordId, artifactId: projection.projectionId as Id<"spectraArtifacts"> };
  });
}

async function runMove(f: Fixture) {
  await f.student.mutation(api.taskMoves.begin, {});
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  return f.t.run(async (ctx) => ctx.db.query("taskMoves").withIndex("by_account", (q) => q.eq("accountId", f.accountId)).first());
}

const nodesOf = (f: Fixture, artifactId: Id<"spectraArtifacts">) =>
  f.t.run((ctx) => ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", artifactId)).collect());

const layerOf = (f: Fixture, recordId: Id<"externalRecords">) =>
  f.t.run(async (ctx) => (await ctx.db.query("calendarItems").withIndex("by_source_record", (q) => q.eq("sourceRecordId", recordId)).collect()).find((row) => row.kind === "task"));

describe("School tasks moving out of the Library", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes a task work nobody touched out of the Library and archives it", async () => {
    const f = await fixture();
    const { artifactId } = await oldTask(f, "a1", "Lab report");
    expect(await nodesOf(f, artifactId)).toHaveLength(1);
    const move = await runMove(f);
    expect(move).toMatchObject({ state: "done", removed: 1, plans: 0 });
    expect(move!.undoUntil! - move!.finishedAt!).toBe(TASK_MOVE_UNDO_MS);
    expect(await nodesOf(f, artifactId)).toHaveLength(0);
    const artifact = await f.t.run((ctx) => ctx.db.get(artifactId));
    expect(artifact?.status).toBe("archived");
    const projections = await f.t.run((ctx) => ctx.db.query("externalProjections").withIndex("by_projection", (q) => q.eq("projectionType", "planner_task").eq("projectionId", artifactId)).collect());
    expect(projections).toHaveLength(0);
  });

  it("keeps a task work the person used as their plan, linked from the task", async () => {
    const f = await fixture();
    const { artifactId, recordId } = await oldTask(f, "a2", "Essay draft");
    await f.t.run(async (ctx) => {
      const artifact = (await ctx.db.get(artifactId))!;
      await ctx.db.patch(artifactId, { content: { ...(artifact.content as object), subtasks: [{ id: "s1", title: "Outline", done: true }] } });
    });
    const move = await runMove(f);
    expect(move).toMatchObject({ removed: 0, plans: 1 });
    const artifact = await f.t.run((ctx) => ctx.db.get(artifactId));
    expect(artifact).toMatchObject({ status: "active", title: "Your plan for Essay draft" });
    const nodes = await nodesOf(f, artifactId);
    expect(nodes.map((node) => node.name)).toEqual(["Your plan for Essay draft"]);
    expect((await layerOf(f, recordId))?.linkedArtifactIds).toContain(artifactId);
  });

  it("counts what the person added, or a link from another work, as use", async () => {
    expect(contentWasUsed({ status: "todo", subtasks: [], attachments: [], personalOverlay: {} })).toBe(false);
    expect(contentWasUsed({ status: "done" })).toBe(true);
    expect(contentWasUsed({ progressNote: "Halfway" })).toBe(true);
    const f = await fixture();
    const { artifactId } = await oldTask(f, "a3", "Poster");
    await f.t.run(async (ctx) => {
      const essay = await ctx.db.insert("spectraArtifacts", { ownerAccountId: f.accountId, schoolId: f.schoolId, blueprintKey: "document", schemaVersion: 1, title: "Essay", content: {}, tags: [], status: "active", createdFrom: { source: "manual" }, createdAt: 1, updatedAt: 1 } as never);
      await ctx.db.insert("spectraArtifactLinks", { ownerAccountId: f.accountId, sourceArtifactId: essay, targetArtifactId: artifactId, relationType: "related", provenance: { source: "user" }, createdBy: "user", createdAt: 1, updatedAt: 1 });
    });
    expect(await runMove(f)).toMatchObject({ removed: 0, plans: 1 });
  });

  it("runs once per person", async () => {
    const f = await fixture();
    await oldTask(f, "a4", "Quiz");
    await runMove(f);
    await oldTask(f, "a5", "A plan made later");
    const again = await f.student.mutation(api.taskMoves.begin, {});
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(again).toMatchObject({ state: "done", removed: 1 });
    expect(await f.t.run((ctx) => ctx.db.query("taskMoves").collect())).toHaveLength(1);
  });

  it("puts everything back as it was within 30 days", async () => {
    const f = await fixture();
    const untouched = await oldTask(f, "a6", "Map work");
    const used = await oldTask(f, "a7", "Research");
    await f.t.run(async (ctx) => {
      const artifact = (await ctx.db.get(used.artifactId))!;
      await ctx.db.patch(used.artifactId, { content: { ...(artifact.content as object), status: "in_progress" } });
    });
    await runMove(f);
    expect(await f.student.query(api.taskMoves.mine, {})).toMatchObject({ canUndo: true, removed: 1, plans: 1 });
    await f.student.mutation(api.taskMoves.undo, {});
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await f.t.run((ctx) => ctx.db.get(untouched.artifactId))).toMatchObject({ status: "active", title: "Map work" });
    expect((await nodesOf(f, untouched.artifactId)).filter((node) => node.deletedAt === undefined)).toHaveLength(1);
    expect(await f.t.run((ctx) => ctx.db.get(used.artifactId))).toMatchObject({ title: "Research" });
    expect((await nodesOf(f, used.artifactId))[0]?.name).toBe("Research");
    expect((await layerOf(f, used.recordId))?.linkedArtifactIds).not.toContain(used.artifactId);
    expect(await f.t.run((ctx) => ctx.db.query("taskMoveChanges").collect())).toHaveLength(0);
    expect(await f.student.query(api.taskMoves.mine, {})).toMatchObject({ state: "undone", canUndo: false });
    await expect(f.student.mutation(api.taskMoves.undo, {})).rejects.toThrow(/no longer/);
  });

  it("deletes what it archived once the 30 days are over, and forgets the list", async () => {
    const f = await fixture();
    const { artifactId } = await oldTask(f, "a8", "Worksheet");
    const move = await runMove(f);
    const later = move!.undoUntil! + 60_000;
    const result = await f.t.run((ctx) => settleTaskMoves(ctx, later));
    expect(result.removed).toEqual({ taskMoveChanges: 1 });
    expect((await f.t.run((ctx) => ctx.db.get(artifactId)))?.status).toBe("deleted");
    expect((await f.t.run((ctx) => ctx.db.get(move!._id)))?.state).toBe("settled");
    // Nothing left to settle: a second night reads no moves.
    expect(await f.t.run((ctx) => settleTaskMoves(ctx, later))).toMatchObject({ removed: {}, more: false });
  });

  it("is wired into the nightly sweeper", async () => {
    const f = await fixture();
    await f.t.mutation(internal.sweeper.pass, { task: "taskMoves", night: "2026-11-29", pass: 1 });
    const nights = await f.t.run((ctx) => ctx.db.query("sweeperNights").collect());
    expect(nights.map((row) => row.task)).toContain("taskMoves");
  });

  it("reads one page of projections per batch, whatever the person has", async () => {
    const f = await fixture();
    await oldTask(f, "b1", "Only task");
    const moveId = await f.t.run(async (ctx) => {
      const now = Date.now();
      const record = await ctx.db.query("externalRecords").first();
      // A year of lessons and resources: projections the move passes over.
      for (let i = 0; i < TASK_MOVE_PAGE * 2; i++)
        await ctx.db.insert("externalProjections", { integrationId: f.integrationId, schoolId: f.schoolId, recordId: record!._id, accountId: f.accountId, projectionType: "timetable_event", projectionId: `lesson-${i}`, providerKey: `lesson-${i}`, sourceHash: "h", state: "active", bootstrapVersion: 1, createdAt: now, updatedAt: now + i });
      return ctx.db.insert("taskMoves", { accountId: f.accountId, state: "running", startedAt: now, removed: 0, plans: 0 });
    });
    const reads = await f.t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await stepHandler({ ...ctx, db: observer.db } as MutationCtx, { moveId, cursor: null });
      return observer.snapshot().reads;
    });
    const projections = reads.filter((row) => row.table === "externalProjections").reduce((sum, row) => sum + row.documentsReturned, 0);
    // A page, and the one row past it that says whether there is more.
    expect(projections).toBeLessThanOrEqual(TASK_MOVE_PAGE + 1);
  });
});
