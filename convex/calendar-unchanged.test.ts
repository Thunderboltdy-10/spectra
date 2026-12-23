/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { v } from "convex/values";
import schema from "./schema";
import { api } from "./_generated/api";
import type { TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { retireLessonRows } from "./lessons";
import { internalMutation as triggeredMutation } from "./orgNodeMutation";

const modules = import.meta.glob("./**/*.ts");
const identity = { subject: "calendar-unchanged", email: "calendar-unchanged@example.test", emailVerified: true };
const NOW = Date.UTC(2026, 9, 5, 9);
const DAY = 24 * 60 * 60_000;
const range = { from: Date.UTC(2026, 9, 5), to: Date.UTC(2026, 9, 12) };

/* Writes through the triggered db, as every sync mutation does. */
const write = triggeredMutation({
  args: { table: v.string(), id: v.string(), fields: v.optional(v.any()) },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId(args.table as TableNames, args.id)!;
    if (args.fields) await ctx.db.patch(id, args.fields);
    else await ctx.db.delete(id);
  },
}) as unknown as { _handler: (ctx: MutationCtx, args: { table: string; id: string; fields?: object }) => Promise<void> };

async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const stamps = { createdAt: NOW, updatedAt: NOW };
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "unchanged", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, ...stamps });
    const person = (subject: string) => ctx.db.insert("accounts", { clerkId: subject, email: `${subject}@example.test`, emailVerified: true, name: "Student", status: "active", ...stamps });
    const accountId = await person(identity.subject);
    const otherId = await person("calendar-unchanged-other");
    for (const id of [accountId, otherId])
      await ctx.db.insert("schoolMemberships", { accountId: id, schoolId, role: "school_admin", status: "active", joinedAt: NOW, ...stamps });
    const integrationId = await ctx.db.insert("schoolIntegrations", {
      schoolId, provider: "managebac", baseUrl: "https://example.test", authHeaderName: "auth-token", authScheme: "raw", status: "connected", tokenMode: "read_only", secretPurpose: "test",
      manifestVersion: 1, capabilityCoverage: { discovered: 0, verifiedReadable: 0, unverified: 0, failed: 0, quarantined: 0 },
      syncPolicy: { frequencyMinutes: 60, autoCreateClasses: true, autoImportTasks: true, autoApplySafeUpdates: true, conflictMode: "review" },
      freshnessSlaMinutes: 120, requestBudgetPerMinute: 60, bootstrapVersion: 1, lastSyncAt: NOW, createdByAccountId: accountId, updatedByAccountId: accountId, ...stamps,
    });
    const record = (recordType: string, normalized: object) => ctx.db.insert("externalRecords", {
      integrationId, schoolId, providerRecordId: recordType, providerRecordKey: recordType, recordType, classification: "personal", audienceScope: "mapped_user",
      mappedAccountId: accountId, providerClassId: "physics", normalized, payloadVersion: "1", sourceHash: "1", tombstone: false, fetchedAt: NOW, ...stamps,
    });
    const slotId = await record("timetable", { day: 1, period: "P1", academicYearStartsOn: "2026-09-01", academicYearEndsOn: "2027-06-30" });
    await record("class", { name: "Physics" });
    const taskId = await record("task", { title: "Lab report" });
    const choiceId = await ctx.db.insert("managebacClassSelections", {
      integrationId, schoolId, accountId, providerClassId: "physics", providerRecordKey: "class", selected: true, retention: "keep_in_spectra", selectionRevision: 1, ...stamps,
    });
    const periodId = await ctx.db.insert("calendarPeriodMaps", {
      schoolId, periodKey: "P1", label: "Period 1", startMinutes: 540, endMinutes: 600, timezone: "Europe/Madrid", weekdays: [1, 2, 3, 4, 5], verifiedByAccountId: accountId, verifiedAt: NOW, source: "school_admin", ...stamps,
    });
    return { schoolId, accountId, integrationId, slotId, taskId, choiceId, periodId };
  });
  const me = t.withIdentity(identity);
  const change = (table: TableNames, id: string, fields?: object) => t.run((ctx) => write._handler(ctx as unknown as MutationCtx, { table, id, fields }));
  let known: string | undefined;
  /** What a page that holds the last answer gets now. */
  const look = async () => {
    const answer = await me.query(api.calendar.overviewSince, { ...range, ...(known ? { known } : {}) });
    known = answer.tag;
    return answer.overview;
  };
  return { t, me, ids, change, look };
}

describe("Lessons once stored a row per date", () => {
  it("retires them, and stops at a slot whose rows are not of that kind", async () => {
    const { t, ids } = await setup();
    const row = (n: number) => ({
      ownerAccountId: ids.accountId, schoolId: ids.schoolId, kind: "official_event" as const, title: `Lesson ${n}`, allDay: false, timezone: "Europe/Madrid", timePrecision: "exact" as const,
      status: "active" as const, sourceLocked: true, sourceRecordId: ids.slotId, linkedArtifactIds: [], revision: 1, createdBy: "source" as const, createdAt: NOW, updatedAt: NOW,
    });
    await t.run(async (ctx) => {
      for (let n = 0; n < 200; n++) await ctx.db.insert("calendarItems", row(n));
    });
    // A full page of other rows used to say there was more for ever.
    expect(await t.run((ctx) => retireLessonRows(ctx as unknown as MutationCtx, ids.slotId))).toEqual({ removed: 0, more: false });
    await t.run(async (ctx) => {
      for (const item of await ctx.db.query("calendarItems").take(3)) await ctx.db.patch(item._id, { seriesId: `lessons:${ids.slotId}` });
    });
    expect(await t.run((ctx) => retireLessonRows(ctx as unknown as MutationCtx, ids.slotId))).toEqual({ removed: 3, more: true });
  });
});

describe("A calendar that has not changed is not sent again", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("answers the whole calendar first, as overview does, and nothing while it stays the same", async () => {
    const { me, look } = await setup();
    const first = await look();
    expect(first).toEqual(await me.query(api.calendar.overview, range));
    expect(first?.items.some((item) => item.title === "Physics")).toBe(true);
    expect(await look()).toBeNull();
    vi.setSystemTime(NOW + 60 * 60_000);
    expect(await look()).toBeNull();
  });

  it("gives the undated lists whatever dates are asked, so one address can keep them", async () => {
    const { me } = await setup();
    const add = (title: string) => me.mutation(api.calendar.createPersonalItem, { kind: "task", title, allDay: false, timezone: "Europe/Madrid" });
    await add("Read chapter 3");
    const lists = async (at: { from: number; to: number }) => {
      const { unscheduledTasks, partialTimeItems, migration, pagination } = await me.query(api.calendar.overview, { ...at, cursor: "__calendar_done__" });
      return { unscheduledTasks, partialTimeItems, migration, pagination };
    };
    const nowhere = await lists({ from: 0, to: 1 });
    expect(nowhere.unscheduledTasks.map((task) => task.title)).toEqual(["Read chapter 3"]);
    expect(nowhere).toEqual(await lists({ from: NOW - 1, to: NOW }));
    const { tag } = await me.query(api.calendar.overviewSince, { from: 0, to: 1 });
    await add("Read chapter 4");
    expect((await me.query(api.calendar.overviewSince, { from: 0, to: 1, known: tag })).overview).not.toBeNull();
  });

  it("answers again after an event is added, moved or removed", async () => {
    const { me, look } = await setup();
    await look();
    const event = await me.mutation(api.calendar.createPersonalItem, { kind: "personal_event", title: "Match", startAt: NOW + DAY, endAt: NOW + DAY + 60_000, allDay: false, timezone: "Europe/Madrid" });
    expect((await look())?.items.some((item) => item.title === "Match")).toBe(true);
    expect(await look()).toBeNull();
    await me.mutation(api.calendar.editPersonalItem, { itemId: event.id, title: "Final" });
    expect((await look())?.items.some((item) => item.title === "Final")).toBe(true);
    expect(await look()).toBeNull();
  });

  it("answers again when a lesson's record, class, period or attachment changes, and not for a sync that changed nothing", async () => {
    const { me, ids, change, look } = await setup();
    await look();
    await change("externalRecords", ids.slotId, { fetchedAt: NOW + 1, updatedAt: NOW + 1, sourceHash: "2" });
    await change("externalRecords", ids.taskId, { normalized: { title: "Lab report, second draft" } });
    await change("managebacClassSelections", ids.choiceId, { updatedAt: NOW + 1 });
    expect(await look()).toBeNull();

    await change("externalRecords", ids.slotId, { normalized: { day: 2, period: "P1", academicYearStartsOn: "2026-09-01", academicYearEndsOn: "2027-06-30" } });
    expect(await look()).not.toBeNull();
    const lesson = (await me.query(api.calendar.overview, range)).items.find((item) => item.title === "Physics")!;
    await me.mutation(api.calendarLayers.attach, { key: lesson.id, title: "Physics", note: "Bring the lab book" });
    expect(await look()).not.toBeNull();
    await change("calendarPeriodMaps", ids.periodId, { startMinutes: 550, updatedAt: NOW + 2 });
    expect(await look()).not.toBeNull();
    await change("managebacClassSelections", ids.choiceId, { selected: false });
    expect((await look())?.items.some((item) => item.title === "Physics")).toBe(false);
    expect(await look()).toBeNull();
  });

  it("answers again once the school's data goes stale, so the page still asks for a sync", async () => {
    const { look } = await setup();
    await look();
    vi.setSystemTime(NOW + 3 * 60 * 60_000);
    expect((await look())?.sourceState.kind).toBe("stale");
    expect(await look()).toBeNull();
  });

  it("never lets one person's copy answer for another", async () => {
    const { t, me } = await setup();
    const mine = await me.query(api.calendar.overviewSince, range);
    const other = t.withIdentity({ subject: "calendar-unchanged-other", email: "calendar-unchanged-other@example.test", emailVerified: true });
    expect((await other.query(api.calendar.overviewSince, { ...range, known: mine.tag })).overview).not.toBeNull();
  });
});
