/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { noteCalendarNews, noteNews, type News } from "./backgroundWork";
import type { WorkKind } from "../shared/background-work";

const modules = import.meta.glob("./**/*.ts");
const NOW = Date.parse("2026-12-01T10:00:00Z");
const MINUTE = 60_000;

/** What the app was asked to do. */
let asked: Array<{ kind: WorkKind; lease: string }> = [];
/** What the app does while it runs. */
let running: ((job: { kind: WorkKind; lease: string }) => Promise<unknown>) | null = null;

async function setup({ setupDone = true, seenAt = NOW } = {}) {
  const t = convexTest(schema, modules);
  const accountId = await t.run(async (ctx) => {
    const schoolId = await ctx.db.insert("schools", { name: "School", slug: "school", verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: NOW, updatedAt: NOW });
    const id = await ctx.db.insert("accounts", { clerkId: "ana", email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", lastSeenAt: seenAt, createdAt: NOW, updatedAt: seenAt });
    await ctx.db.insert("schoolMemberships", { accountId: id, schoolId, role: "student", status: "active", joinedAt: NOW, createdAt: NOW, updatedAt: NOW });
    if (setupDone) await ctx.db.insert("accountPreferences", { accountId: id, scope: "account", scopeKey: "account", values: { integrations: { setupStatus: "done" } }, schemaVersion: 1, updatedAt: NOW });
    return id;
  });
  return { t, accountId, ana: t.withIdentity({ subject: "ana", email: "ana@example.test", emailVerified: true }) };
}
type T = Awaited<ReturnType<typeof setup>>["t"];
const tell = (t: T, accountId: Id<"accounts">, kind: WorkKind, news: News = {}) => t.run((ctx) => noteNews(ctx as never, accountId, kind, news));
const row = (t: T, kind: WorkKind) => t.run(async (ctx) => (await ctx.db.query("backgroundWork").collect()).find((each) => each.kind === kind));
/** Time goes by, with everything it wakes. */
async function pass(t: T, ms: number) {
  for (let left = ms; left > 0; left -= 5_000) {
    vi.advanceTimersByTime(Math.min(left, 5_000));
    await t.finishInProgressScheduledFunctions();
  }
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("SPECTRA_APP_URL", "https://app.example.test");
  vi.stubEnv("SPECTRA_COLLAB_BRIDGE_KEY", "a-test-key-that-is-long-enough-to-sign-with");
  asked = [];
  running = null;
  vi.stubGlobal("fetch", async (url: URL | string, init: RequestInit) => {
    expect(String(url)).toContain("/api/spectra/background");
    const job = JSON.parse(String(init.body)) as { kind: WorkKind; lease: string };
    asked.push(job);
    await running?.(job);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("something changed", () => {
  it("runs once for a burst, twenty seconds after it ends, with no page open", async () => {
    const { t, accountId } = await setup();
    for (let file = 0; file < 40; file += 1) {
      await tell(t, accountId, "look");
      vi.advanceTimersByTime(500);
    }
    await pass(t, 10_000);
    expect(asked).toHaveLength(0);
    await pass(t, 20_000);
    expect(asked).toHaveLength(1);
    await pass(t, 10 * MINUTE);
    expect(asked).toHaveLength(1);
  });

  it("runs once more for news that came while it worked", async () => {
    const { t, accountId } = await setup();
    running = async () => {
      running = null;
      await tell(t, accountId, "look");
      await tell(t, accountId, "look");
    };
    await tell(t, accountId, "look");
    await pass(t, 5 * MINUTE);
    expect(asked).toHaveLength(2);
    expect((await row(t, "look"))!.state).toBe("idle");
  });

  it("is started once by two wake-ups at the same moment", async () => {
    const { t, accountId } = await setup();
    await tell(t, accountId, "look");
    const { _id: id } = (await row(t, "look"))!;
    vi.setSystemTime(NOW + 25_000);
    const started = await Promise.all([t.mutation(internal.backgroundWork.start, { id }), t.mutation(internal.backgroundWork.start, { id })]);
    expect(started.filter(Boolean)).toHaveLength(1);
  });

  it("waits for Setup to end, but not for someone who never finished it", async () => {
    const { t, accountId } = await setup({ setupDone: false });
    await tell(t, accountId, "look");
    await pass(t, MINUTE);
    expect(asked).toHaveLength(0);
    vi.setSystemTime(NOW + 49 * 60 * MINUTE);
    await t.mutation(internal.backgroundWork.sweep, {});
    await pass(t, MINUTE);
    expect(asked).toHaveLength(1);
  });

  it("tries again after a failure, then leaves it for the next news", async () => {
    const { t, accountId } = await setup();
    running = async () => {
      throw new Error("down");
    };
    await tell(t, accountId, "look");
    await pass(t, 60 * MINUTE);
    expect(asked).toHaveLength(4);
    expect(await row(t, "look")).toMatchObject({ state: "idle", lastError: "down" });
  });
});

describe("the app can't be reached", () => {
  it("waits longer each time, and runs once it is back", async () => {
    const { t, accountId } = await setup();
    let down = true;
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return down ? new Response("", { status: 402 }) : new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    });
    await tell(t, accountId, "look");
    await pass(t, 60 * MINUTE);
    expect(calls).toBeGreaterThan(2);
    expect(calls).toBeLessThan(12);
    expect((await row(t, "look"))?.state).toBe("waiting");
    down = false;
    await pass(t, 61 * MINUTE);
    const after = await row(t, "look");
    expect(after?.state).toBe("idle");
    expect(after?.refusedSince).toBeUndefined();
  });
});

describe("asking the AI", () => {
  it("asks nothing about what it read last time", async () => {
    const { t, accountId, ana } = await setup();
    const went: boolean[] = [];
    running = async ({ kind, lease }) => void went.push((await ana.mutation(api.backgroundWork.spend, { kind, lease, mark: "same" })).go);
    await tell(t, accountId, "look");
    await pass(t, MINUTE);
    // The app hands the mark back at the end of a run that worked.
    await t.run(async (ctx) => ctx.db.patch((await ctx.db.query("backgroundWork").first())!._id, { mark: "same" }));
    await tell(t, accountId, "look");
    await pass(t, MINUTE);
    expect(went).toEqual([true, false]);
  });

  it("is only for the run the queue started", async () => {
    const { t, accountId, ana } = await setup();
    await tell(t, accountId, "look");
    expect(await ana.mutation(api.backgroundWork.spend, { kind: "look", lease: "mine" })).toEqual({ go: false });
  });

  it("counts a run of many calls once, and stops at forty until the next day", async () => {
    const { t, accountId, ana } = await setup();
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let went = 0;
    running = async ({ kind, lease }) => {
      for (let call = 0; call < 3; call += 1) went += (await ana.mutation(api.backgroundWork.spend, { kind, lease })).go ? 1 : 0;
    };
    for (let run = 0; run < 45; run += 1) {
      await tell(t, accountId, "prepare");
      await pass(t, 30_000);
    }
    expect(went).toBe(120);
    expect(await row(t, "prepare")).toMatchObject({ runs: 40, stopped: true });
    expect(warned).toHaveBeenCalledWith("[spectra.background.stopped]", expect.any(String));
    vi.setSystemTime(Date.parse("2026-12-02T00:06:00Z"));
    await t.mutation(internal.backgroundWork.sweep, {});
    await pass(t, MINUTE);
    expect(went).toBe(123);
    warned.mockRestore();
  });
});

describe("mail and the calendar", () => {
  it("wait for them to open Spectra", async () => {
    const { t, accountId, ana } = await setup();
    await tell(t, accountId, "mail", { patient: true, unread: 3 });
    await pass(t, 30 * MINUTE);
    expect(asked).toHaveLength(0);
    await ana.mutation(api.backgroundWork.opened, { timeZone: "Europe/Madrid" });
    await pass(t, 15_000);
    expect(asked.map(({ kind }) => kind)).toEqual(["mail"]);
  });

  it("or for ten unread emails", async () => {
    const { t, accountId } = await setup();
    for (let email = 0; email < 9; email += 1) await tell(t, accountId, "mail", { patient: true, unread: 1 });
    await pass(t, 5 * MINUTE);
    expect(asked).toHaveLength(0);
    await tell(t, accountId, "mail", { patient: true, unread: 1 });
    await pass(t, MINUTE);
    expect(asked).toHaveLength(1);
    expect((await row(t, "mail"))!.unread).toBeUndefined();
  });

  it("or for shortly before they usually come", async () => {
    const { t, accountId } = await setup();
    await tell(t, accountId, "mail", { patient: true, unread: 1 });
    // Tuesday in Madrid; nothing is known yet, so it is the end of the school day less twenty minutes.
    expect(new Date((await row(t, "mail"))!.dueAt!).toISOString()).toBe("2026-12-01T09:10:00.000Z".replace("09:10", "15:10"));
  });

  it("don't wait for a change within the next day", async () => {
    const { t, accountId } = await setup();
    await t.run((ctx) => noteCalendarNews(ctx as never, accountId, [NOW + 72 * 60 * MINUTE]));
    await pass(t, 5 * MINUTE);
    expect(asked).toHaveLength(0);
    await t.run((ctx) => noteCalendarNews(ctx as never, accountId, [NOW + 20 * 60 * MINUTE]));
    await pass(t, MINUTE);
    expect(asked).toHaveLength(1);
  });

  it("say what was taken off the calendar until a run has gone through it", async () => {
    const { t, accountId } = await setup();
    await t.run((ctx) => noteCalendarNews(ctx as never, accountId, [NOW + 72 * 60 * MINUTE], ["Chemistry test"]));
    await t.run((ctx) => noteCalendarNews(ctx as never, accountId, [NOW + 20 * 60 * MINUTE], ["Chemistry test", "Trip"]));
    expect((await row(t, "look"))!.gone).toEqual(["Chemistry test", "Trip"]);
    await pass(t, 2 * MINUTE);
    expect(asked).toHaveLength(1);
    expect((await row(t, "look"))!).not.toHaveProperty("gone");
  });

  it("run nothing when nothing came", async () => {
    const { t, ana } = await setup();
    await ana.mutation(api.backgroundWork.opened, { timeZone: "Europe/Madrid" });
    await pass(t, 60 * MINUTE);
    expect(asked).toHaveLength(0);
  });
});

it("rests after three days away, and opening Spectra wakes it", async () => {
  const { t, accountId, ana } = await setup({ seenAt: NOW - 4 * 24 * 60 * MINUTE });
  await tell(t, accountId, "look");
  await pass(t, 10 * MINUTE);
  expect(asked).toHaveLength(0);
  expect((await row(t, "look"))!.state).toBe("resting");
  await ana.mutation(api.backgroundWork.opened, { timeZone: "Europe/Madrid" });
  await pass(t, 15_000);
  expect(asked).toHaveLength(1);
});
