/// <reference types="vite/client" />
import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { eraseCalendarLayers, readCapped, readLinkAddress } from "./calendarLayers";
import { observeDatabase } from "../scripts/perf-read-ledger";

/*
 * Calendar layers (docs/workspace/04): outside calendars and task lists as
 * layers, ticking an outside task off, the Tasks page's own list and what
 * leaves with an account. Each read is held to the rows it needs.
 */

const modules = import.meta.glob("./**/*.ts");
const TOKEN = { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 };
const DAY = 86_400_000;

function setup() {
  const t = convexTest(schema, modules);
  return t;
}
type T = ReturnType<typeof setup>;

async function seed(t: T, name = "Ana") {
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const schoolId = await ctx.db.insert("schools", { name: "Layer School", slug: `layers-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
    const clerkId = `clerk_layers_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: `${name.toLowerCase()}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
    await ctx.db.insert("schoolMemberships", { accountId, schoolId, role: "student", status: "active", joinedAt: now, createdAt: now, updatedAt: now });
    const connectionId = await ctx.db.insert("cloudConnections", {
      accountId, provider: "google", externalId: `ext-${clerkId}`, label: name, email: "ana@school.example", token: TOKEN, state: "active",
      nickname: "Google · school", colour: "blue", abilities: { calendar: "on", tasks: "on" }, lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    const layer = (kind: "calendar" | "tasks", extra: { shown?: boolean; writable?: boolean; providerId?: string } = {}) =>
      ctx.db.insert("calendarLayers", {
        accountId, connectionId, source: "google", kind, providerId: extra.providerId ?? `${kind}-${crypto.randomUUID()}`, name: kind === "tasks" ? "My Tasks" : "Ana",
        colour: "blue", writable: extra.writable ?? true, shown: extra.shown ?? true, state: "ready", itemCount: 0, createdAt: now, updatedAt: now,
      });
    const listId = await layer("tasks", { providerId: "list-1" });
    const hiddenListId = await layer("tasks", { shown: false });
    const readOnlyListId = await layer("tasks", { writable: false });
    const calendarId = await layer("calendar");
    return { schoolId, accountId, clerkId, connectionId, listId, hiddenListId, readOnlyListId, calendarId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: `${name.toLowerCase()}@example.test`, emailVerified: true });
  return { ...ids, me };
}

function outside(layerId: Id<"calendarLayers">, item: { title: string; kind?: "event" | "task"; startAt?: number; doneAt?: number; providerId?: string }) {
  const now = Date.now();
  return {
    layerId, kind: item.kind ?? "task", providerId: item.providerId ?? `p-${crypto.randomUUID()}`, title: item.title,
    ...(item.startAt !== undefined ? { startAt: item.startAt, endAt: item.startAt + 3_600_000 } : {}),
    allDay: false, repeats: false, ...(item.doneAt !== undefined ? { doneAt: item.doneAt } : {}), keepUntil: now + 200 * DAY, updatedAt: now,
  };
}

const returned = (snapshot: { reads: Array<{ documentsReturned: number }> }) => snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0);

describe("ticking an outside task", () => {
  it("marks it done here and asks the list to do the same", async () => {
    const t = setup();
    const world = await seed(t);
    const itemId = await t.run((ctx) => ctx.db.insert("outsideItems", outside(world.listId, { title: "Buy pens", providerId: "task-9" })));
    const result = await world.me.mutation(api.calendarLayers.setTaskDone, { itemId, done: true });
    expect(result.doneAt).toBeTypeOf("number");
    const { row, jobs } = await t.run(async (ctx) => ({
      row: await ctx.db.get(itemId),
      jobs: await ctx.db.system.query("_scheduled_functions").collect(),
    }));
    expect(row?.doneAt).toBe(result.doneAt);
    const sent = jobs.map((job) => job.args[0] as { job?: Record<string, unknown> }).find((args) => args.job?.kind === "taskDone");
    expect(sent?.job).toMatchObject({ kind: "taskDone", connectionId: world.connectionId, listId: "list-1", taskId: "task-9", done: true, provider: "google" });
    // Asking again changes nothing and sends nothing more.
    await world.me.mutation(api.calendarLayers.setTaskDone, { itemId, done: true });
    const again = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(again.length).toBe(jobs.length);
  });

  it("refuses a list that can only be read, and someone else's task", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t, "Ben");
    const readOnly = await t.run((ctx) => ctx.db.insert("outsideItems", outside(world.readOnlyListId, { title: "Read only" })));
    await expect(world.me.mutation(api.calendarLayers.setTaskDone, { itemId: readOnly, done: true })).rejects.toThrow(/CALENDAR_TASK_READ_ONLY/);
    const theirs = await t.run((ctx) => ctx.db.insert("outsideItems", outside(other.listId, { title: "Ben's" })));
    await expect(world.me.mutation(api.calendarLayers.setTaskDone, { itemId: theirs, done: true })).rejects.toThrow(/CALENDAR_TASK_NOT_FOUND/);
  });

  it("puts the task back and marks its list when the provider refuses", async () => {
    const t = setup();
    const world = await seed(t);
    const itemId = await t.run((ctx) => ctx.db.insert("outsideItems", outside(world.listId, { title: "Buy pens" })));
    await world.me.mutation(api.calendarLayers.setTaskDone, { itemId, done: true });
    await t.mutation(internal.calendarLayers.taskDoneFailed, { itemId, done: true, code: "GOOGLE_FORBIDDEN" });
    const { row, layer } = await t.run(async (ctx) => ({ row: await ctx.db.get(itemId), layer: await ctx.db.get(world.listId) }));
    expect(row?.doneAt).toBeUndefined();
    expect(layer).toMatchObject({ state: "no_access", error: "GOOGLE_FORBIDDEN" });
  });
});

describe("read budgets", () => {
  it("outside tasks come from shown lists only, open ones and those done in the last 30 days", async () => {
    const t = setup();
    const world = await seed(t);
    const now = Date.now();
    await t.run(async (ctx) => {
      await ctx.db.insert("outsideItems", outside(world.listId, { title: "Open" }));
      await ctx.db.insert("outsideItems", outside(world.listId, { title: "Done lately", doneAt: now - 2 * DAY }));
      await ctx.db.insert("outsideItems", outside(world.listId, { title: "Done long ago", doneAt: now - 90 * DAY }));
      await ctx.db.insert("outsideItems", outside(world.hiddenListId, { title: "Hidden" }));
    });
    const tasks = await world.me.query(api.calendarLayers.tasks, {});
    expect(tasks.map((task) => task.title).sort()).toEqual(["Done lately", "Open"]);
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const open = await observer.db.query("outsideItems").withIndex("by_layer_done", (q) => q.eq("layerId", world.listId).eq("doneAt", undefined)).take(500);
      const done = await observer.db.query("outsideItems").withIndex("by_layer_done", (q) => q.eq("layerId", world.listId).gte("doneAt", now - 30 * DAY)).take(200);
      return { rows: open.length + done.length, snapshot: observer.snapshot() };
    });
    expect(measured.rows).toBe(2);
    expect(returned(measured.snapshot)).toBe(2);
    expect(measured.snapshot.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });

  it("a range reads the shown calendars' events in it, not the rest of the window", async () => {
    const t = setup();
    const world = await seed(t);
    const from = Date.now() + 10 * DAY;
    await t.run(async (ctx) => {
      for (let n = 0; n < 5; n += 1) await ctx.db.insert("outsideItems", outside(world.calendarId, { title: `In ${n}`, kind: "event", startAt: from + n * DAY }));
      for (let n = 0; n < 8; n += 1) await ctx.db.insert("outsideItems", outside(world.calendarId, { title: `Later ${n}`, kind: "event", startAt: from + (40 + n) * DAY }));
    });
    const { items } = await world.me.query(api.calendarLayers.range, { from, to: from + 7 * DAY });
    expect(items.map((item) => item.title).sort()).toEqual(["In 0", "In 1", "In 2", "In 3", "In 4"]);
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await observer.db.query("outsideItems").withIndex("by_layer_start", (q) => q.eq("layerId", world.calendarId).gte("startAt", from - 14 * DAY).lt("startAt", from + 7 * DAY)).take(1500);
      return observer.snapshot();
    });
    expect(returned(measured)).toBe(5);
  });

  it("the Tasks page reads a person's tasks and, for school ones, their deadline and record", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t, "Ben");
    const now = Date.now();
    await t.run(async (ctx) => {
      const item = (accountId: Id<"accounts">, schoolId: Id<"schools">, extra: Record<string, unknown>) =>
        ctx.db.insert("calendarItems", {
          ownerAccountId: accountId, schoolId, kind: "task", title: "Task", allDay: false, timezone: "Europe/Madrid", timePrecision: "unknown",
          status: "active", sourceLocked: false, revision: 1, linkedArtifactIds: [], createdBy: "human", createdAt: now, updatedAt: now, ...extra,
        } as never);
      await item(world.accountId, world.schoolId, { title: "Mine", startAt: now + DAY, endAt: now + DAY });
      await item(world.accountId, world.schoolId, { title: "Done lately", status: "completed", completedAt: now - DAY });
      await item(world.accountId, world.schoolId, { title: "Done long ago", status: "completed", completedAt: now - 60 * DAY, updatedAt: now - 60 * DAY });
      await item(world.accountId, world.schoolId, { title: "Removed", status: "removed" });
      const deadline = await item(world.accountId, world.schoolId, { kind: "official_deadline", title: "Essay", startAt: now + 3 * DAY, endAt: now + 3 * DAY, sourceLocked: true });
      await item(world.accountId, world.schoolId, { title: "Essay", sourceProvider: "managebac", officialDeadlineItemId: deadline });
      await item(other.accountId, other.schoolId, { title: "Ben's" });
    });
    const list = await world.me.query(api.calendar.taskList, {});
    const byTitle = new Map(list.map((task) => [task.title, task]));
    expect([...byTitle.keys()].sort()).toEqual(["Done lately", "Essay", "Mine"]);
    expect(byTitle.get("Essay")?.dueAt).toBe(now + 3 * DAY);
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const rows = await observer.db.query("calendarItems").withIndex("by_account_kind", (q) => q.eq("ownerAccountId", world.accountId).eq("kind", "task")).take(600);
      return { rows: rows.length, snapshot: observer.snapshot() };
    });
    // Only this person's tasks, through the index; Ben's never come up.
    expect(measured.rows).toBe(5);
    expect(returned(measured.snapshot)).toBe(5);
    expect(await t.withIdentity({ subject: "nobody" }).query(api.calendar.taskList, {})).toEqual([]);
  });
});

describe("reading outside calendars", () => {
  it("writes nothing when a link's events say the same as before", async () => {
    const t = setup();
    const world = await seed(t);
    const at = Date.now() + DAY;
    const events = [
      { providerId: "a", title: "Match", startAt: at, endAt: at + 3_600_000, allDay: false },
      { providerId: "b", title: "Exam", startAt: at, endAt: at + 3_600_000, allDay: false },
    ];
    await t.mutation(internal.calendarLayers.replaceItems, { layerId: world.calendarId, events });
    const rows = () => t.run(async (ctx) => (await ctx.db.query("outsideItems").collect()).map(({ title, updatedAt, startAt }) => ({ title, updatedAt, startAt })));
    await t.run(async (ctx) => { for (const row of await ctx.db.query("outsideItems").collect()) await ctx.db.patch(row._id, { updatedAt: 1 }); });
    await t.mutation(internal.calendarLayers.replaceItems, { layerId: world.calendarId, events: [events[0]!, { ...events[1]!, startAt: at + 60_000 }] });
    const after = await rows();
    expect(after.find((row) => row.title === "Match")?.updatedAt).toBe(1);
    expect(after.find((row) => row.title === "Exam")).toMatchObject({ startAt: at + 60_000 });
    expect(after.find((row) => row.title === "Exam")?.updatedAt).toBeGreaterThan(1);
  });

  it("stops reading an answer that goes on past the limit", async () => {
    let sent = 0;
    const endless = new Response(new ReadableStream({ pull(controller) { sent += 1; controller.enqueue(new Uint8Array(1_000).fill(65)); } }));
    await expect(readCapped(endless, 10_000)).rejects.toThrow("TOO_BIG");
    expect(sent).toBeLessThan(20);
    expect(await readCapped(new Response("BEGIN:VCALENDAR é"), 10_000)).toBe("BEGIN:VCALENDAR é");
  });

  it("takes a link on the internet, never one inside a private network", () => {
    expect(readLinkAddress("webcal://calendar.example.org/a.ics")).toBe("https://calendar.example.org/a.ics");
    expect(readLinkAddress("https://100.20.1.1/a.ics")).toBe("https://100.20.1.1/a.ics");
    for (const host of ["localhost", "10.0.0.1", "169.254.169.254", "100.64.0.1", "100.127.9.9", "[::1]", "[::ffff:10.0.0.1]", "[fd00::1]", "[fe80::1]"])
      expect(() => readLinkAddress(`https://${host}/a.ics`), host).toThrow("isn't reachable");
  });

  it("keeps nothing from a link that sends it on into a private network", async () => {
    const t = setup();
    const world = await seed(t);
    await t.run((ctx) => ctx.db.patch(world.calendarId, { source: "link", url: "https://calendar.example.org/a.ics" }));
    const sentOn = new Response("BEGIN:VCALENDAR\nEND:VCALENDAR");
    Object.defineProperty(sentOn, "url", { value: "https://169.254.169.254/a.ics" });
    vi.stubGlobal("fetch", async () => sentOn);
    try {
      await t.action(internal.calendarLayers.fetchLink, { layerId: world.calendarId });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await t.run((ctx) => ctx.db.get(world.calendarId))).toMatchObject({ state: "failed", error: expect.stringContaining("CALENDAR_LINK_INVALID") });
  });

  it("reads a calendar again when its last read never came back", async () => {
    const t = setup();
    const world = await seed(t);
    const syncing = (ago: number) => t.run((ctx) => ctx.db.patch(world.calendarId, { state: "syncing", changedAt: Date.now() - ago, checkedAt: Date.now() - DAY }));
    await t.run(async (ctx) => { for (const id of [world.listId, world.hiddenListId, world.readOnlyListId]) await ctx.db.patch(id, { checkedAt: Date.now() }); });
    await syncing(60_000);
    expect(await world.me.mutation(api.calendarLayers.checkOnOpen, {})).toEqual({ checking: 0 });
    await syncing(20 * 60_000);
    expect(await world.me.mutation(api.calendarLayers.checkOnOpen, {})).toEqual({ checking: 1 });
  });
});

describe("erasure", () => {
  it("takes an account's layers, their cached items, attachments and feed", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t, "Ben");
    await t.run(async (ctx) => {
      const now = Date.now();
      await ctx.db.insert("outsideItems", outside(world.listId, { title: "Mine" }));
      await ctx.db.insert("outsideItems", outside(other.listId, { title: "Ben's" }));
      await ctx.db.insert("outsideItemLinks", { accountId: world.accountId, key: "google:x", title: "Event", workIds: [], createdAt: now, updatedAt: now });
      await ctx.db.insert("calendarFeeds", { accountId: world.accountId, token: "feed-token", createdAt: now } as never);
    });
    let more = true;
    for (let pass = 0; more && pass < 5; pass += 1) more = await t.run((ctx) => eraseCalendarLayers(ctx, world.accountId));
    const left = await t.run(async (ctx) => ({
      layers: (await ctx.db.query("calendarLayers").collect()).map((row) => row.accountId),
      items: (await ctx.db.query("outsideItems").collect()).map((row) => row.title),
      links: await ctx.db.query("outsideItemLinks").collect(),
      feeds: await ctx.db.query("calendarFeeds").collect(),
    }));
    expect(more).toBe(false);
    expect(left.layers.every((accountId) => accountId === other.accountId)).toBe(true);
    expect(left.items).toEqual(["Ben's"]);
    expect(left.links).toEqual([]);
    expect(left.feeds).toEqual([]);
  });
});
