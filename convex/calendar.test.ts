/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { interpretCalendarMutationResult } from "../src/features/spectra/calendar/domain/command";
import { createTaskWork, syncTaskWorkProjection } from "./calendarTaskWork";

const modules = import.meta.glob("./**/*.ts");
const identity = {
  subject: "calendar-idempotency-test",
  email: "calendar-idempotency@example.test",
  emailVerified: true,
};

function setupTest() {
  const t = convexTest(schema, modules);
  return t;
}

async function seedCalendarTask(t: ReturnType<typeof setupTest>) {
  return t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", {
      name: "Calendar Idempotency School",
      slug: `calendar-idempotency-${crypto.randomUUID()}`,
      verifiedDomains: [],
      status: "active",
      timezone: "Europe/Madrid",
      policyVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    const accountId = await ctx.db.insert("accounts", {
      clerkId: identity.subject,
      email: identity.email,
      emailVerified: true,
      name: "Calendar Idempotency",
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("schoolMemberships", {
      accountId,
      schoolId,
      role: "school_admin",
      status: "active",
      joinedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const taskItemId = await ctx.db.insert("calendarItems", {
      ownerAccountId: accountId,
      schoolId,
      kind: "task",
      title: "Revise biology essay",
      allDay: false,
      timezone: "Europe/Madrid",
      timePrecision: "unknown",
      status: "active",
      sourceLocked: false,
      linkedArtifactIds: [],
      revision: 1,
      createdBy: "human",
      createdAt: now,
      updatedAt: now,
    });
    return { accountId, schoolId, taskItemId };
  });
}

async function seedPlanner(
  t: ReturnType<typeof setupTest>,
  accountId: Id<"accounts">,
  schoolId: Id<"schools">,
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("spectraArtifacts", {
      ownerAccountId: accountId,
      schoolId,
      blueprintKey: "planner_task",
      schemaVersion: 4,
      title: "Biology revision plan",
      summary: "A linked study plan.",
      content: {
        tasks: [{ id: "essay", title: "Revise biology essay", status: "todo" }],
      },
      textIndex: "Biology revision plan Revise biology essay",
      tags: [],
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
  });
}

describe("Calendar scheduled work blocks", () => {
  it("reconciles a lost personal-event acknowledgement without duplicate effects", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const input = { kind: "personal_event" as const, title: "Révision — energía", startAt: 1_790_330_400_000,
      endAt: 1_790_334_000_000, timezone: "Europe/Madrid", actorKind: "ai" as const, idempotencyKey: "ai:personal-operation-01" };
    const first = await user.mutation(api.calendar.createPersonalItem, input);
    const replay = await user.mutation(api.calendar.createPersonalItem, input);
    expect(replay.id).toBe(first.id);
    await expect(user.mutation(api.calendar.createPersonalItem, { ...input, title: "Changed scope" })).rejects.toThrow("CALENDAR_IDEMPOTENCY_CONFLICT");
    const separate = await user.mutation(api.calendar.createPersonalItem, { ...input, idempotencyKey: "ai:personal-operation-02" });
    expect(separate.id).not.toBe(first.id);
    const saved = await t.run((ctx) => ctx.db.query("calendarItems").withIndex("by_account_kind", (q) => q.eq("ownerAccountId", seeded.accountId).eq("kind", "personal_event")).collect());
    expect(saved).toHaveLength(2);
    await user.mutation(api.calendar.removePersonalItem, { itemId: first.id });
    await expect(user.mutation(api.calendar.createPersonalItem, input)).rejects.toThrow("CALENDAR_IDEMPOTENCY_REPLAY_REMOVED");
  });

  it("keeps one item for something copied from another app, and the words changed here since", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const item = { kind: "personal_event" as const, title: "Rehearsal", notes: "Hall B", startAt: 1_790_330_400_000, endAt: 1_790_334_000_000, timezone: "Europe/Madrid", actorKind: "ai" as const };
    const from = { app: "Google Calendar", id: "evt_1" };
    const first = await user.mutation(api.calendar.createPersonalItem, { ...item, copiedFrom: from, idempotencyKey: "ai:copied-item-01" });
    expect(first).toMatchObject({ copiedFrom: { app: "Google Calendar" } });
    expect(first).not.toHaveProperty("source.provider");
    // The calendar page reads its own list rows, and they say so too.
    const rows = await t.run((ctx) => ctx.db.query("calendarItemReadModels").withIndex("by_item", (q) => q.eq("itemId", first.id)).collect());
    expect(rows).toMatchObject([{ copiedFrom: { app: "Google Calendar", at: expect.any(Number) } }]);
    expect(rows[0]!.copiedFrom).not.toHaveProperty("title");
    await user.mutation(api.calendar.editPersonalItem, { itemId: first.id, notes: "Hall B, bring the score" });
    const before = await t.run((ctx) => ctx.db.get(first.id));
    const again = await user.mutation(api.calendar.createPersonalItem, { ...item, title: "Dress rehearsal", notes: "Hall C", startAt: item.startAt + 3_600_000, endAt: item.endAt + 3_600_000, copiedFrom: { app: "google", id: "evt_1" }, idempotencyKey: "ai:copied-item-02" });
    expect(again).toMatchObject({ id: first.id, title: "Dress rehearsal", notes: "Hall B, bring the score", startAt: item.startAt + 3_600_000 });
    await user.mutation(api.calendar.createPersonalItem, { ...item, copiedFrom: { app: "Google Calendar", id: "evt_2" }, idempotencyKey: "ai:copied-item-03" });
    const saved = () => t.run((ctx) => ctx.db.query("calendarItems").withIndex("by_account_kind", (q) => q.eq("ownerAccountId", seeded.accountId).eq("kind", "personal_event")).collect());
    expect(await saved()).toHaveLength(2);
    // Undoing the second copy brings back what was there.
    await user.mutation(api.spectraRunUndo.putBackCopiedItem, { itemId: first.id, before });
    expect(await t.run((ctx) => ctx.db.get(first.id))).toMatchObject({ title: "Rehearsal", startAt: item.startAt });
    // Taken off here and copied again because they asked: it is back, still once.
    await user.mutation(api.calendar.removePersonalItem, { itemId: first.id });
    expect(await user.mutation(api.calendar.createPersonalItem, { ...item, copiedFrom: from, idempotencyKey: "ai:copied-item-04" })).toMatchObject({ id: first.id, status: "active" });
  });

  it("reuses one scheduled block for a retried request and rejects key reuse with different data", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const input = {
      taskItemId: seeded.taskItemId,
      startAt: 1_000,
      endAt: 7_000,
      timezone: "Europe/Madrid",
      actorKind: "human" as const,
      idempotencyKey: "human:calendar-retry-01",
    };

    const first = await user.mutation(api.calendar.scheduleTask, input);
    const retry = await user.mutation(api.calendar.scheduleTask, input);
    expect(retry.id).toBe(first.id);

    await expect(
      user.mutation(api.calendar.scheduleTask, {
        ...input,
        endAt: 8_000,
      }),
    ).rejects.toThrow("CALENDAR_IDEMPOTENCY_CONFLICT");

    const secondIntent = await user.mutation(api.calendar.scheduleTask, {
      ...input,
      idempotencyKey: "human:calendar-retry-02",
    });
    expect(secondIntent.id).not.toBe(first.id);

    const blocks = await t.run(async (ctx) =>
      ctx.db
        .query("calendarItems")
        .withIndex("by_account_kind", (q) =>
          q.eq("ownerAccountId", seeded.accountId).eq("kind", "scheduled_work_block"),
        )
        .collect(),
    );
    expect(blocks).toHaveLength(2);
    expect(blocks.map((block) => block.idempotencyKey).sort()).toEqual([
      "human:calendar-retry-01",
      "human:calendar-retry-02",
    ]);
  });

  it("preserves stable planner and task identities through a retry", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const planArtifactId = await seedPlanner(t, seeded.accountId, seeded.schoolId);
    const user = t.withIdentity(identity);
    const input = {
      planArtifactId,
      planTaskId: "essay",
      startAt: 10_000,
      endAt: 20_000,
      timezone: "Europe/Madrid",
      actorKind: "ai" as const,
      idempotencyKey: "ai:calendar-plan-retry-01",
    };
    const first = await user.mutation(api.calendar.scheduleTask, input);
    const retry = await user.mutation(api.calendar.scheduleTask, input);
    expect(retry.id).toBe(first.id);
    expect(retry.planArtifactId).toBe(planArtifactId);
    expect(retry.planTaskId).toBe("essay");
    expect(retry.linkedWorkIds).toEqual([planArtifactId]);
  });
});

describe("Calendar overview range-bounded reads", () => {
  it("returns indexed in-range items, resolves a named off-range block, and preserves planner scheduling", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const planArtifactId = await seedPlanner(t, seeded.accountId, seeded.schoolId);
    const user = t.withIdentity(identity);
    const weekFrom = 1_700_000_000_000;
    const weekTo = weekFrom + 7 * 24 * 60 * 60_000;
    const farPast = weekFrom - 200 * 24 * 60 * 60_000;
    const farFutureBlockStart = weekTo + 30 * 24 * 60 * 60_000;

    await t.run(async (ctx) => {
      const now = Date.now();
      // Off-range personal history must not appear in visible items.
      await ctx.db.insert("calendarItems", {
        ownerAccountId: seeded.accountId,
        schoolId: seeded.schoolId,
        kind: "personal_event",
        title: "Ancient personal event",
        startAt: farPast,
        endAt: farPast + 3_600_000,
        allDay: false,
        timezone: "Europe/Madrid",
        timePrecision: "exact",
        status: "active",
        sourceLocked: false,
        linkedArtifactIds: [],
        revision: 1,
        createdBy: "human",
        createdAt: now,
        updatedAt: now,
      });
      // In-range event must appear.
      await ctx.db.insert("calendarItems", {
        ownerAccountId: seeded.accountId,
        schoolId: seeded.schoolId,
        kind: "personal_event",
        title: "This week meetup",
        startAt: weekFrom + 86_400_000,
        endAt: weekFrom + 86_400_000 + 3_600_000,
        allDay: false,
        timezone: "Europe/Madrid",
        timePrecision: "exact",
        status: "active",
        sourceLocked: false,
        linkedArtifactIds: [],
        revision: 1,
        createdBy: "human",
        createdAt: now,
        updatedAt: now,
      });
    });

    const scheduled = await user.mutation(api.calendar.scheduleTask, {
      planArtifactId,
      planTaskId: "essay",
      startAt: farFutureBlockStart,
      endAt: farFutureBlockStart + 3_600_000,
      timezone: "Europe/Madrid",
      actorKind: "ai" as const,
      idempotencyKey: "ai:overview-offrange-block",
    });

    await t.mutation(internal.calendar.backfillItemReadModels, { cursor: null });
    await t.mutation(internal.calendar.backfillArtifactReadModels, { cursor: null });
    const overview = await user.query(api.calendar.overview, {
      from: weekFrom,
      to: weekTo,
      targetItemId: scheduled.id,
    });

    const visibleTitles = overview.items.map((item: { title: string }) => item.title);
    expect(visibleTitles).toContain("This week meetup");
    expect(visibleTitles).not.toContain("Ancient personal event");

    // Explicit off-range lookup preserves the requested block identity.
    expect(
      overview.targetedItems.some(
        (item: { id: string }) => item.id === scheduled.id,
      ),
    ).toBe(true);

    // Unscheduled plan discovery still sees the linked plan task as scheduled.
    expect(
      overview.unscheduledTasks.some(
        (item: { planArtifactId?: string; planTaskId?: string }) =>
          item.planArtifactId === planArtifactId && item.planTaskId === "essay",
      ),
    ).toBe(false);
  });
});


/** A task work from before hand-added tasks became rows, with its calendar entry. */
async function taskWorkOnCalendar(
  t: ReturnType<typeof setupTest>,
  seeded: { accountId: Id<"accounts">; schoolId: Id<"schools"> },
  draft: { title: string; startAt: number; allDay: boolean },
) {
  const item = await t.run(async (ctx) => {
    const { artifactId } = await createTaskWork(ctx, seeded, { ...draft, timezone: "Europe/Madrid", createdBy: "human" });
    await syncTaskWorkProjection(ctx, (await ctx.db.get(artifactId))!);
    return ctx.db.query("calendarItems").filter((q) => q.eq(q.field("planArtifactId"), artifactId)).first();
  });
  return { ...item!, id: item!._id };
}

describe("Calendar personal events", () => {
  it("can be moved and resized like the owner's own work blocks", async () => {
    const t = setupTest();
    await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const created = await user.mutation(api.calendar.createPersonalItem, {
      kind: "personal_event", title: "Dentist", startAt: 1_790_330_400_000, endAt: 1_790_334_000_000,
      timezone: "Europe/Madrid", actorKind: "human", idempotencyKey: "human:dentist-01",
    });
    const itemId = created.id as Id<"calendarItems">;
    const moved = await user.mutation(api.calendar.moveWorkBlock, {
      itemId, startAt: 1_790_337_600_000, endAt: 1_790_341_200_000, expectedRevision: created.revision,
    });
    expect(moved).toMatchObject({ startAt: 1_790_337_600_000, endAt: 1_790_341_200_000 });
    expect(interpretCalendarMutationResult({
      type: "calendar.move_work_block", itemId, startAt: moved.startAt!, endAt: moved.endAt!, expectedRevision: created.revision,
    }, moved).postcondition).toMatchObject({ kind: "personal_event", linkedTask: false });
    const resized = await user.mutation(api.calendar.resizeWorkBlock, {
      itemId, endAt: 1_790_343_000_000, expectedRevision: moved.revision,
    });
    expect(resized.endAt).toBe(1_790_343_000_000);
    expect(interpretCalendarMutationResult({
      type: "calendar.resize_work_block", itemId, endAt: resized.endAt!, expectedRevision: moved.revision,
    }, resized).postcondition).toMatchObject({ kind: "personal_event", startAt: moved.startAt, endAt: resized.endAt });
  });

  it("keeps an older task work and its calendar entry moving together", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const day = 1_790_380_740_000;
    const created = await taskWorkOnCalendar(t, seeded, { title: "Hand in the essay", startAt: day, allDay: true });
    expect(created).toMatchObject({ kind: "task", allDay: true, startAt: day, endAt: day });
    const workId = created.planArtifactId as Id<"spectraArtifacts">;
    const work = () => t.run((ctx) => ctx.db.get(workId));
    expect(await work()).toMatchObject({ blueprintKey: "planner_task", content: { taskTitle: "Hand in the essay", dueAt: day, allDay: true } });
    const moved = await user.mutation(api.calendar.moveWorkBlock, {
      itemId: created.id as Id<"calendarItems">, startAt: day + 86_400_000, expectedRevision: created.revision,
    });
    expect(moved.startAt).toBe(day + 86_400_000);
    expect((await work())!.content).toMatchObject({ dueAt: day + 86_400_000 });
    // The task sheet keeps its one task in `tasks`; a start makes it fill hours.
    const span = await t.run(async (ctx) => {
      const current = (await ctx.db.get(workId))!;
      const content = { ...(current.content as Record<string, unknown>), startAt: day + 86_400_000 - 7_200_000, allDay: false, tasks: [{ id: "task-1", title: "Hand in the essay" }] };
      await ctx.db.patch(workId, { content });
      await syncTaskWorkProjection(ctx, (await ctx.db.get(workId))!);
      return ctx.db.get(created.id as Id<"calendarItems">);
    });
    expect(span).toMatchObject({ status: "active", startAt: day + 86_400_000 - 7_200_000, endAt: day + 86_400_000, allDay: false });
    await user.mutation(api.calendar.removePersonalItem, { itemId: created.id as Id<"calendarItems"> });
    expect((await work())!.content).toMatchObject({ dueAt: null });
    const item = await t.run((ctx) => ctx.db.get(created.id as Id<"calendarItems">));
    expect(item!.status).toBe("removed");
  });

  it("takes a task's calendar entry into the Trash with it and back", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const created = await taskWorkOnCalendar(t, seeded, { title: "Buy boots", startAt: 1_790_380_740_000, allDay: true });
    const node = await t.run((ctx) => ctx.db.query("orgNodes").withIndex("by_kind_source", (q) => q.eq("kind", "work").eq("sourceId", created.planArtifactId!)).first());
    const status = async () => (await t.run((ctx) => ctx.db.get(created.id as Id<"calendarItems">)))!.status;
    await user.mutation(api.orgTree.trash, { nodeIds: [node!._id] });
    expect(await status()).toBe("removed");
    await user.mutation(api.orgTree.restore, { nodeIds: [node!._id] });
    expect(await status()).toBe("active");
  });

  it("keeps a block's length when it is moved with no end given", async () => {
    const t = setupTest();
    await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const created = await user.mutation(api.calendar.createPersonalItem, {
      kind: "personal_event", title: "Dentist", startAt: 1_790_330_400_000, endAt: 1_790_334_000_000,
      timezone: "Europe/Madrid", actorKind: "human", idempotencyKey: "human:dentist-02",
    });
    const moved = await user.mutation(api.calendar.moveWorkBlock, {
      itemId: created.id as Id<"calendarItems">, startAt: 1_790_337_600_000, expectedRevision: created.revision,
    });
    expect(moved).toMatchObject({ startAt: 1_790_337_600_000, endAt: 1_790_341_200_000 });
  });

  it("keeps official source events where the school put them", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const itemId = await t.run((ctx) => ctx.db.insert("calendarItems", {
      ownerAccountId: seeded.accountId, schoolId: seeded.schoolId, kind: "official_event", title: "Assembly", startAt: 1_790_330_400_000,
      endAt: 1_790_334_000_000, allDay: false, timezone: "Europe/Madrid", timePrecision: "exact", status: "active",
      sourceLocked: true, linkedArtifactIds: [], revision: 1, createdBy: "human", createdAt: 1, updatedAt: 1,
    } as never));
    await expect(t.withIdentity(identity).mutation(api.calendar.moveWorkBlock, {
      itemId, startAt: 1_790_337_600_000, endAt: 1_790_341_200_000, expectedRevision: 1,
    })).rejects.toThrow();
  });
});

describe("What a person adds is a row", () => {
  it("keeps a dated task and an event as rows, edits them, and makes one plan for them on request", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const before = (await t.run((ctx) => ctx.db.query("spectraArtifacts").collect())).length;
    const task = await user.mutation(api.calendar.createPersonalItem, {
      kind: "task", title: "Bio essay", startAt: 1_790_294_400_000, allDay: true, timezone: "Europe/Madrid",
    });
    const event = await user.mutation(api.calendar.createPersonalItem, {
      kind: "personal_event", title: "Dentist", startAt: 1_790_330_400_000, endAt: 1_790_334_000_000, timezone: "Europe/Madrid",
    });
    for (const created of [task, event]) expect((await t.run((ctx) => ctx.db.get(created.id as Id<"calendarItems">)))?.planArtifactId).toBeUndefined();
    expect(await t.run((ctx) => ctx.db.query("spectraArtifacts").collect())).toHaveLength(before);
    expect(await t.run((ctx) => ctx.db.query("orgNodes").filter((q) => q.eq(q.field("accountId"), seeded.accountId)).collect()).then((nodes) => nodes.filter((node) => node.kind === "work" && node.name === "Bio essay"))).toHaveLength(0);

    const taskId = task.id as Id<"calendarItems">;
    await user.mutation(api.calendar.editPersonalItem, { itemId: taskId, title: "Bio essay draft", notes: "Two pages" });
    expect(await t.run((ctx) => ctx.db.get(taskId))).toMatchObject({ title: "Bio essay draft", notes: "Two pages", revision: 2 });

    const { artifactId } = await user.mutation(api.calendar.makePlanFor, { itemId: taskId });
    expect(await user.mutation(api.calendar.makePlanFor, { itemId: taskId })).toEqual({ artifactId });
    const plan = await t.run((ctx) => ctx.db.get(artifactId));
    expect(plan?.title).toBe("Your plan for Bio essay draft");
    expect((await t.run((ctx) => ctx.db.get(taskId)))?.linkedArtifactIds).toEqual([artifactId]);
    // The plan has no day of its own: the task stays the only thing on the calendar.
    const items = await t.run((ctx) => ctx.db.query("calendarItems").filter((q) => q.eq(q.field("planArtifactId"), artifactId)).collect());
    expect(items).toHaveLength(0);
  });
});

describe("Calendar entries that stay entries", () => {
  it("keeps imported events and several-day stretches as plain entries, never made into tasks", async () => {
    const t = setupTest();
    const seeded = await seedCalendarTask(t);
    const user = t.withIdentity(identity);
    const day = 86_400_000;
    const imported = await user.mutation(api.calendar.createPersonalItem, {
      kind: "personal_event", title: "Imported concert", startAt: 1_790_330_400_000, endAt: 1_790_334_000_000,
      timezone: "Europe/Madrid", plain: true,
    });
    const trip = await user.mutation(api.calendar.createPersonalItem, {
      kind: "personal_event", title: "Field trip", startAt: 1_790_294_400_000, endAt: 1_790_294_400_000 + 3 * day,
      allDay: true, timezone: "Europe/Madrid",
    });
    for (const created of [imported, trip]) {
      const item = await t.run((ctx) => ctx.db.get(created.id as Id<"calendarItems">));
      expect(item?.planArtifactId).toBeUndefined();
      expect(item?.status).toBe("active");
    }
    await expect(user.mutation(api.calendar.makePlanFor, { itemId: imported.id as Id<"calendarItems"> })).rejects.toThrow(/CALENDAR_SOURCE_LOCKED/);
    const trips = await t.run((ctx) => ctx.db.get(trip.id as Id<"calendarItems">));
    expect(trips?.endAt).toBe(1_790_294_400_000 + 3 * day);
    const tasks = await t.run((ctx) => ctx.db.query("spectraArtifacts").collect());
    expect(tasks.filter((artifact) => artifact.ownerAccountId === seeded.accountId && artifact.blueprintKey === "planner_task")).toHaveLength(0);
  });
});
