/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../../../convex/schema";
import { api, internal } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { expandOccurrences, type OutsideEvent } from "../../../shared/outside-calendar";
import { googleStandIn, outlookStandIn, type StandIn } from "./testing/calendar-stand-ins";

/*
 * Google Calendar and Outlook, both ways, from a change there to what Spectra
 * shows and back (docs/workspace/04-calendar-tasks.md). Everything between is
 * the real code: the queue in Convex, the signed job to the app, the signed
 * exchange back. Only Google and Microsoft are stand-ins.
 */

const modules = import.meta.glob("../../../convex/**/*.ts");
let t: ReturnType<typeof convexTest>;
// Read once when the app's settings load, so they are there before anything is.
vi.hoisted(() => Object.assign(process.env, {
  SPECTRA_COLLAB_BRIDGE_KEY: "k".repeat(48), SPECTRA_MASTER_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), SPECTRA_APP_URL: "https://app.example.test",
  NEXT_PUBLIC_CONVEX_URL: "https://convex.example.test", SPECTRA_EVENTS_URL: "https://events.example.test", SPECTRA_EVENTS_KEY: "e".repeat(48),
}));
vi.mock("server-only", () => ({}));
vi.mock("./pace", async (original) => ({ ...(await original<object>()), pacer: () => ({ turn: async () => undefined, slowed: () => undefined, eased: () => undefined }) }));
vi.mock("convex/browser", () => ({ ConvexHttpClient: class { action = (_ref: unknown, args: never) => t.action(api.cloudGateway.exchange, args); } }));
const { sealTokens } = await import("./crypto");
const { runJob } = await import("./jobs");
const { addOutsideEvent, changeOutsideEvent, removeOutsideEvent } = await import("./calendar-write");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A Monday, well inside winter time. */
const NOW = Date.parse("2026-01-12T08:00:00Z");
let outside: StandIn;
let accountId: Id<"accounts">;
let connectionId: Id<"cloudConnections">;

const settle = async (rounds = 12) => {
  for (let round = 0; round < rounds; round += 1) {
    vi.advanceTimersByTime(500);
    await t.finishInProgressScheduledFunctions();
  }
};
const layer = () => t.run(async (ctx) => (await ctx.db.query("calendarLayers").collect())[0]!);
/** What the Calendar page draws. */
const shown = async () => {
  const rows = await t.run((ctx) => ctx.db.query("outsideItems").collect());
  return expandOccurrences(rows.map((row) => ({ ...row, endAt: row.endAt! }) as unknown as OutsideEvent), NOW - 30 * DAY, NOW + 60 * DAY).map(({ title, startAt, endAt, providerId }) => ({ title, startAt, endAt, providerId }));
};
const words = async () => (await shown()).map(({ title, startAt, endAt }) => ({ title, startAt, endAt }));
const push = async () => {
  const provider = outside.host.includes("google") ? "google" as const : "microsoft" as const;
  const channel = (await t.run((ctx) => ctx.db.query("providerChannels").collect()))[0]!;
  await t.mutation(internal.providerChannels.batch, {
    pings: 3, events: [{ provider, key: connectionId, connectionId, ability: "calendar", resource: provider === "google" ? "cal-1" : "Users/1/Events/9", channelId: channel.channelId }],
  });
  await settle();
};
/** A date on the page, as the person presses it. */
const at = async (startAt: number) => {
  const event = (await shown()).find((item) => item.startAt === startAt)!;
  return { layerId: (await layer())._id as string, providerId: event.providerId, date: startAt };
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  t = convexTest(schema, modules);
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const body = typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
    if (url.host === "app.example.test") {
      if (url.pathname !== "/api/spectra/connectors/sync") return Response.json({});
      return Response.json(await runJob(body as never).catch((error: Error) => ({ error: error.message })));
    }
    if (url.host !== outside.host) throw new Error(`Nothing answers at ${url.host}`);
    const { status, body: said } = outside.answer({ method: init.method ?? "GET", url, headers: new Headers(init.headers), ...(body ? { body } : {}) });
    return new Response(status === 204 ? null : JSON.stringify(said ?? {}), { status });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function connect(provider: "google" | "microsoft") {
  await t.run(async (ctx) => {
    accountId = await ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", lastSeenAt: NOW, createdAt: 1, updatedAt: NOW } as never);
    connectionId = await ctx.db.insert("cloudConnections", {
      accountId, provider, externalId: "x", label: "Ana", token: sealTokens({ accessToken: "a", refreshToken: "r", expiresAt: NOW + 365 * DAY }, accountId, provider),
      state: "active", abilities: { calendar: "on" }, lastUsedAt: NOW, createdAt: 1, updatedAt: 1,
    });
  });
  await t.action(internal.cloudSync.send, { job: { kind: "calendar", connectionId, provider } });
  await settle();
}

describe.each([["Google Calendar", "google", googleStandIn], ["Outlook", "microsoft", outlookStandIn]] as const)("%s, both ways", (_name, provider, standIn) => {
  const lesson = NOW + 2 * HOUR;
  beforeEach(() => void (outside = standIn()));

  it("brings in what is there, asks to be told when it moves, and shows a change as soon as it is told", async () => {
    const id = outside.there.add({ title: "Dentist", startAt: lesson, endAt: lesson + HOUR });
    await connect(provider);
    expect(await words()).toEqual(outside.there.list());
    expect((await layer()).watchedUntil).toBeGreaterThan(NOW + 5 * DAY);
    outside.there.change(id, { title: "Dentist, moved", startAt: lesson + DAY, endAt: lesson + DAY + HOUR });
    outside.there.add({ title: "Match", startAt: lesson + 3 * DAY, endAt: lesson + 3 * DAY + HOUR });
    expect(await words()).not.toEqual(outside.there.list());
    await push();
    expect(await words()).toEqual(outside.there.list());
    // It is news for the work ahead, and hearing the same thing again isn't.
    const look = await t.run((ctx) => ctx.db.query("backgroundWork").collect());
    expect(look).toMatchObject([{ kind: "look" }]);
    await push();
    expect((await t.run((ctx) => ctx.db.query("backgroundWork").collect()))[0]!.newsAt).toBe(look[0]!.newsAt);
  });

  it("puts what the person does there, keeps what changed on the other side, and never writes over it", async () => {
    const id = outside.there.add({ title: "Dentist", startAt: lesson, endAt: lesson + HOUR });
    await connect(provider);
    const dentist = await at(lesson);
    await changeOutsideEvent(accountId, dentist, { title: "Dentist with Leo" }, "Europe/Madrid");
    expect(outside.there.list()).toEqual([{ title: "Dentist with Leo", startAt: lesson, endAt: lesson + HOUR }]);
    // Moved there in the meantime, and renamed here: both hold.
    outside.there.change(id, { startAt: lesson + HOUR, endAt: lesson + 2 * HOUR });
    await changeOutsideEvent(accountId, dentist, { title: "Dentist" }, "Europe/Madrid");
    expect(outside.there.list()).toEqual([{ title: "Dentist", startAt: lesson + HOUR, endAt: lesson + 2 * HOUR }]);
    expect(await words()).toEqual(outside.there.list());
    // The same thing changed on both sides: theirs stays, and the person is told and shown it.
    outside.there.change(id, { title: "Orthodontist" });
    await expect(changeOutsideEvent(accountId, { ...dentist, date: lesson + HOUR }, { title: "Check-up" }, "Europe/Madrid")).rejects.toThrow("CALENDAR_ELSEWHERE_CONFLICT");
    expect(outside.there.list()[0]!.title).toBe("Orthodontist");
    expect((await words())[0]!.title).toBe("Orthodontist");
    await settle();
    expect(await words()).toEqual(outside.there.list());
  });

  it("adds an event once, however often the press is sent", async () => {
    await connect(provider);
    const event = { layerId: (await layer())._id as string, title: "Study group", startAt: lesson, endAt: lesson + HOUR, timeZone: "Europe/Madrid", requestId: "press-1" };
    await addOutsideEvent(accountId, event);
    if (provider === "google") await addOutsideEvent(accountId, event);
    else expect(outside.calls.at(-1)!.body?.transactionId ?? outside.calls.find(({ body }) => body?.transactionId)!.body!.transactionId).toBe("press-1");
    await settle();
    expect(outside.there.list()).toEqual([{ title: "Study group", startAt: lesson, endAt: lesson + HOUR }]);
    expect(await words()).toEqual(outside.there.list());
  });

  it("follows a deletion from either side", async () => {
    const one = outside.there.add({ title: "Dentist", startAt: lesson, endAt: lesson + HOUR });
    outside.there.add({ title: "Match", startAt: lesson + DAY, endAt: lesson + DAY + HOUR });
    await connect(provider);
    outside.there.remove(one);
    await push();
    expect((await words()).map(({ title }) => title)).toEqual(["Match"]);
    const match = await at(lesson + DAY);
    await removeOutsideEvent(accountId, match);
    expect(outside.there.list()).toEqual([]);
    expect(await words()).toEqual([]);
    await expect(changeOutsideEvent(accountId, match, { title: "Match" }, "Europe/Madrid")).rejects.toThrow("CALENDAR_EVENT_NOT_FOUND");
  });

  it("keeps a repeating event right: one date there, one date here, and every one of them", async () => {
    const id = outside.there.add({ title: "Club", startAt: lesson, endAt: lesson + HOUR, weeks: 5 });
    await connect(provider);
    expect(await words()).toEqual(outside.there.list());
    // Moved and taken off there.
    outside.there.change(id, { startAt: lesson + 7 * DAY + HOUR, endAt: lesson + 7 * DAY + 2 * HOUR }, lesson + 7 * DAY);
    outside.there.remove(id, lesson + 14 * DAY);
    await push();
    expect(await words()).toEqual(outside.there.list());
    expect(await words()).toHaveLength(4);
    // One date moved and one taken off here.
    await changeOutsideEvent(accountId, await at(lesson + 21 * DAY), { startAt: lesson + 21 * DAY - HOUR, endAt: lesson + 21 * DAY }, "Europe/Madrid");
    await removeOutsideEvent(accountId, await at(lesson + 28 * DAY));
    await settle();
    expect(await words()).toEqual(outside.there.list());
    expect((await words()).map(({ startAt }) => startAt)).toEqual([lesson, lesson + 7 * DAY + HOUR, lesson + 21 * DAY - HOUR]);
    // The name of every one, from one of its dates.
    await changeOutsideEvent(accountId, { ...(await at(lesson)), which: "all" }, { title: "Chess club" }, "Europe/Madrid");
    await settle();
    expect((await words())[0]!.title).toBe("Chess club");
    // Every date to another day is refused; every date an hour later isn't.
    const every = { ...(await at(lesson)), which: "all" as const };
    await expect(changeOutsideEvent(accountId, every, { startAt: lesson + DAY, endAt: lesson + DAY + HOUR }, "Europe/Madrid")).rejects.toThrow("CALENDAR_SERIES_LOCKED");
    await changeOutsideEvent(accountId, every, { startAt: lesson + HOUR, endAt: lesson + 2 * HOUR }, "Europe/Madrid");
    await settle();
    expect((await words())[0]).toEqual({ title: "Chess club", startAt: lesson + HOUR, endAt: lesson + 2 * HOUR });
    await removeOutsideEvent(accountId, { ...(await at(lesson + HOUR)), which: "all" });
    await settle();
    expect((await words()).some(({ title }) => title === "Chess club")).toBe(false);
  });

  it("finds a change whose push never came", async () => {
    const id = outside.there.add({ title: "Dentist", startAt: lesson + 2 * DAY, endAt: lesson + 2 * DAY + HOUR });
    await connect(provider);
    // Read once more in its first half hour, from before it was watched.
    vi.setSystemTime(NOW + HOUR);
    await t.mutation(internal.calendarWatch.check, {});
    await settle();
    outside.there.change(id, { title: "Dentist, moved" });
    // Nothing says so. The check underneath does, six hours on while it is watched.
    vi.setSystemTime(NOW + 6 * HOUR);
    await t.mutation(internal.calendarWatch.check, {});
    await settle();
    expect((await words())[0]!.title).toBe("Dentist");
    vi.setSystemTime(NOW + 7.5 * HOUR);
    await t.mutation(internal.calendarWatch.check, {});
    await settle();
    expect((await words())[0]!.title).toBe("Dentist, moved");
    // And opening Spectra doesn't wait for that.
    outside.there.change(id, { title: "Dentist again" });
    vi.setSystemTime(NOW + 8 * HOUR);
    await t.withIdentity({ subject: "ana", email: "ana@example.test", emailVerified: true }).mutation(api.backgroundWork.opened, { timeZone: "Europe/Madrid" });
    await settle();
    expect((await words())[0]!.title).toBe("Dentist again");
  });

  it("leaves an event with other people in it alone, and never emails anybody", async () => {
    outside.there.add({ title: "Group project", startAt: lesson, endAt: lesson + HOUR, guests: true });
    await connect(provider);
    const shared = await at(lesson);
    outside.calls.length = 0;
    await expect(changeOutsideEvent(accountId, shared, { title: "Mine now" }, "Europe/Madrid")).rejects.toThrow("CALENDAR_GUESTS_LOCKED");
    await expect(removeOutsideEvent(accountId, shared)).rejects.toThrow("CALENDAR_GUESTS_LOCKED");
    expect(outside.calls.filter(({ method }) => method !== "GET")).toEqual([]);
    await addOutsideEvent(accountId, { layerId: shared.layerId, title: "Quiet", startAt: lesson, endAt: lesson + HOUR, timeZone: "UTC", requestId: "q" });
    for (const { url, body, method } of outside.calls.filter((call) => call.method !== "GET")) {
      if (provider === "google" && method !== "GET") expect(url.searchParams.get("sendUpdates")).toBe("none");
      expect(body ?? {}).not.toHaveProperty("attendees");
    }
  });

  it("refuses somebody else's calendar", async () => {
    outside.there.add({ title: "Dentist", startAt: lesson, endAt: lesson + HOUR });
    await connect(provider);
    const theirs = await at(lesson);
    await expect(changeOutsideEvent("someone-else", theirs, { title: "x" }, "UTC")).rejects.toThrow("CALENDAR_LAYER_NOT_FOUND");
    await expect(removeOutsideEvent("someone-else", theirs)).rejects.toThrow("CALENDAR_LAYER_NOT_FOUND");
  });
});
