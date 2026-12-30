/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { bumpMailbox } from "./mail";
import { KEEP_MS, MAIL_TEXT_CAP, PAGE, STALE_MS } from "./mailStore";

/*
 * Kept email (docs/workspace/05-mail.md, "Kept email"): what a read keeps,
 * how a failed read waits longer each time and then stops until the next
 * ping, and switching it off deletes every copy. No provider is reached: the
 * app's read job is never run, only counted.
 */

const modules = import.meta.glob("./**/*.ts");
const TOKEN = { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 };
const DAY = 86_400_000;

async function seed() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const clerkId = `clerk_keep_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: "ana@example.test", emailVerified: true, name: "Ana", status: "active", createdAt: now, updatedAt: now });
    const outlookId = await ctx.db.insert("cloudConnections", {
      accountId, provider: "microsoft", externalId: `ext-${clerkId}`, label: "Ana", email: "ana@school.example", token: TOKEN, state: "active",
      nickname: "School", colour: "blue", abilities: { files: "on", mail: "on" }, lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    return { accountId, clerkId, outlookId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: "ana@example.test", emailVerified: true });
  await me.mutation(api.mail.checkOnOpen, {});
  return { t, me, ...ids };
}

const reads = (t: Awaited<ReturnType<typeof seed>>["t"]) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(
      (row) => row.state.kind === "pending" && (row.args[0] as { job?: { kind?: string } })?.job?.kind === "mailStore",
    ),
  );

const email = (messageId: string, at: number, extra: Partial<{ unread: boolean; text: string }> = {}) => ({
  messageId,
  fromAddress: "ms.ortiz@school.example",
  fromName: "Ms Ortiz",
  to: "ana@school.example",
  subject: "IA draft",
  text: "Please send your IA draft by Friday.",
  receivedAt: at,
  unread: true,
  hasAttachments: false,
  ...extra,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("kept email", () => {
  it("opening Mail queues one read, and a second open within the gap rides on it", async () => {
    const { t, me } = await seed();
    expect(await reads(t)).toHaveLength(1);
    await me.mutation(api.mail.checkOnOpen, {});
    expect(await reads(t)).toHaveLength(1);
  });

  it("keeps new emails, updates changed ones, drops removed ones and skips those past a year", async () => {
    const { t, me, outlookId } = await seed();
    const now = Date.now();
    await t.mutation(internal.mailStore.keepBatch, {
      connectionId: outlookId,
      messages: [email("a", now - DAY), email("b", now - 2 * DAY, { text: "x".repeat(MAIL_TEXT_CAP + 50) }), email("old", now - KEEP_MS - DAY)],
      removed: [],
      cursor: "delta-1",
    });
    let mine = await me.query(api.mailStore.recent, {});
    expect(mine.map((mail) => mail.subject)).toEqual(["IA draft", "IA draft"]);
    await t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages: [email("a", now - DAY, { unread: false })], removed: ["b"], cursor: "delta-2" });
    mine = await me.query(api.mailStore.recent, {});
    expect(mine).toHaveLength(1);
    expect(mine[0]?.unread).toBe(false);
    const stored = await t.run((ctx) => ctx.db.query("mailMessages").collect());
    expect(stored.every((row) => row.text.length <= MAIL_TEXT_CAP)).toBe(true);
    expect((await t.run((ctx) => ctx.db.query("mailboxes").collect())).find((box) => box.provider === "microsoft")?.keepCursor).toBe("delta-2");
  });

  it("a failed read waits longer each time, then stops until the inbox is pinged again", async () => {
    const { t, outlookId } = await seed();
    await t.run(async (ctx) => {
      for (const row of await ctx.db.system.query("_scheduled_functions").collect()) await ctx.scheduler.cancel(row._id);
    });
    const waits: number[] = [];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const before = new Set((await reads(t)).map((row) => row._id));
      await t.mutation(internal.mailStore.keepFailed, { connectionId: outlookId, code: "PROVIDER_UNAVAILABLE" });
      const added = (await reads(t)).filter((row) => !before.has(row._id));
      waits.push(added.length ? added[0]!.scheduledTime - Date.now() : 0);
    }
    expect(waits.slice(0, 4).every((wait, index, all) => wait > 0 && (index === 0 || wait > all[index - 1]!))).toBe(true);
    expect(waits.slice(4)).toEqual([0, 0]);
  });

  it("pings during an outage don't start the retries over, and one that comes later is heard", async () => {
    const { t, outlookId } = await seed();
    const ping = () => t.run((ctx) => bumpMailbox(ctx as never, outlookId, Date.now()));
    const started = (await reads(t)).length;
    for (let minute = 0; minute < 60; minute += 1) {
      await t.mutation(internal.mailStore.keepFailed, { connectionId: outlookId, code: "APP_UNAVAILABLE" });
      await ping();
      vi.setSystemTime(Date.now() + 60_000);
    }
    expect((await reads(t)).length - started).toBe(4);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    await ping();
    expect((await reads(t)).length - started).toBe(5);
  });

  it("opening Mail keeps a mail-only account's live updates: used today, and its lapsed watch asked for again", async () => {
    const { t, me, outlookId } = await seed();
    const watches = () => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect())
      .filter((row) => (row.args[0] as { job?: { kind?: string } })?.job?.kind === "channel").length);
    const before = await watches();
    await me.mutation(api.mail.checkOnOpen, {});
    expect(await watches()).toBe(before);
    vi.setSystemTime(Date.now() + 8 * DAY);
    await me.mutation(api.mail.checkOnOpen, {});
    expect(await watches()).toBe(before + 1);
    expect((await t.run((ctx) => ctx.db.get(outlookId)))!.lastUsedAt).toBe(Date.now());
    await me.mutation(api.mail.checkOnOpen, {});
    expect(await watches()).toBe(before + 1);
  });

  it("reads the newest page first, goes on from its cursor, and starts again from the newest after a week away", async () => {
    const { t, outlookId } = await seed();
    expect(await t.query(internal.mailStore.keepState, { connectionId: outlookId })).toMatchObject({ cursor: null, page: PAGE });
    await t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages: [email("a", Date.now())], removed: [], cursor: "delta-1" });
    expect(await t.query(internal.mailStore.keepState, { connectionId: outlookId })).toMatchObject({ cursor: "delta-1" });
    vi.advanceTimersByTime(STALE_MS + 1_000);
    expect(await t.query(internal.mailStore.keepState, { connectionId: outlookId })).toMatchObject({ cursor: null });
  });

  it("scrolling Mail past what is kept asks for the page before the oldest, without moving the cursor", async () => {
    const { t, me, outlookId } = await seed();
    const oldest = Date.now() - 3 * DAY;
    await t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages: [email("a", Date.now() - DAY), email("b", oldest)], removed: [], cursor: "delta-1" });
    vi.advanceTimersByTime(30_000);
    expect(await me.mutation(api.mailStore.keepOlder, { connectionId: outlookId })).toBe(true);
    const older = (await reads(t)).map((row) => (row.args[0] as { job: { older?: number } }).job.older).filter(Boolean);
    expect(older).toEqual([oldest]);
    // A fast scroll asks once.
    expect(await me.mutation(api.mailStore.keepOlder, { connectionId: outlookId })).toBe(false);
    await t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages: [email("c", oldest - DAY)], removed: [], cursor: "ignored", older: true });
    expect(await t.query(internal.mailStore.keepState, { connectionId: outlookId })).toMatchObject({ cursor: "delta-1" });
  });

  it("a lost permission is not retried", async () => {
    const { t, me, outlookId } = await seed();
    const before = (await reads(t)).length;
    await t.mutation(internal.mailStore.keepFailed, { connectionId: outlookId, code: "CONNECTION_REVOKED" });
    expect((await reads(t)).length).toBe(before);
    expect(await me.query(api.mailStore.status, {})).toMatchObject({ failed: [{ address: "ana@school.example", why: "access" }] });
    await t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages: [], removed: [] });
    expect(await me.query(api.mailStore.status, {})).toMatchObject({ failed: [] });
  });

  it("switching one inbox off leaves the others as they are", async () => {
    const { t, me, outlookId } = await seed();
    const box = await t.run(async (ctx) => (await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", outlookId)).first())!);
    await t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages: [email("a", Date.now() - DAY)], removed: [] });
    const other = await t.run(async (ctx) => {
      const { _id, _creationTime, ...rest } = box;
      return ctx.db.insert("mailboxes", { ...rest, address: "other@school.example" });
    });
    await me.mutation(api.mailStore.setKeep, { on: false, mailboxId: other });
    expect(await t.run((ctx) => ctx.db.query("mailMessages").collect())).toHaveLength(1);
    expect(await t.run(async (ctx) => [(await ctx.db.get(box._id))!.keep !== false, (await ctx.db.get(other))!.keep])).toEqual([true, false]);
  });

  it("switching it off deletes every kept email and stops reading", async () => {
    const { t, me, outlookId } = await seed();
    await t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages: [email("a", Date.now() - DAY)], removed: [] });
    await me.mutation(api.mailStore.setKeep, { on: false });
    expect(await t.run((ctx) => ctx.db.query("mailMessages").collect())).toHaveLength(0);
    expect(await me.query(api.mailStore.status, {})).toMatchObject({ on: false });
    expect(await t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages: [email("b", Date.now())], removed: [] })).toEqual({ kept: 0 });
  });
});
