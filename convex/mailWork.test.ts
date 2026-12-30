/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { api, internal } from "./_generated/api";

/*
 * Mail while nobody is looking (docs/workspace/05-mail.md, "Mail in the
 * background"). No provider and no model is reached here.
 */

const modules = import.meta.glob("./**/*.ts");
const TOKEN = { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 };
const HOUR = 3_600_000;

async function seed(clerkId = "ana") {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const accountId = await ctx.db.insert("accounts", { clerkId, email: `${clerkId}@example.test`, emailVerified: true, name: "Ana", status: "active", lastSeenAt: now, createdAt: now, updatedAt: now });
    const outlookId = await ctx.db.insert("cloudConnections", {
      accountId, provider: "microsoft", externalId: "ext", label: "Ana", email: "ana@school.example", token: TOKEN, state: "active",
      nickname: "School", colour: "blue", abilities: { files: "on", mail: "on" }, lastUsedAt: now, createdAt: now, updatedAt: now,
    });
    return { accountId, outlookId };
  });
  const ana = t.withIdentity({ subject: clerkId, email: `${clerkId}@example.test`, emailVerified: true });
  await ana.mutation(api.mail.checkOnOpen, {});
  return { t, ana, ...ids };
}
type Seeded = Awaited<ReturnType<typeof seed>>;
const email = (messageId: string, extra: object = {}) => ({ messageId, threadId: `t-${messageId}`, fromAddress: "ms.ortiz@school.example", fromName: "Ms Ortiz", to: "ana@school.example", subject: "IA draft", text: "Could you send your IA draft by Friday?", receivedAt: Date.now(), unread: true, hasAttachments: false, ...extra });
const arrives = ({ t, outlookId }: Seeded, messages: ReturnType<typeof email>[], removed: string[] = []) =>
  t.mutation(internal.mailStore.keepBatch, { connectionId: outlookId, messages, removed, cursor: `d-${Date.now()}`, round: 0 });
const queued = ({ t }: Seeded) => t.run(async (ctx) => (await ctx.db.query("backgroundWork").collect()).find((row) => row.kind === "mail"));
const box = async ({ ana }: Seeded) => (await ana.query(api.mail.boxes, {}))[0]!;
/** Sorted, with the ones that expect an answer. */
async function sorted(seeded: Seeded, answers: string[]) {
  for (const { mailboxId, emails } of await seeded.ana.query(api.mailWork.toSort, {}))
    await seeded.ana.mutation(api.mail.keepDigest, { mailboxId, rows: emails.map(({ messageId, from, subject, snippet, receivedAt }) => ({ messageId, from, subject, snippet, receivedAt, lane: "needs_you" as const, ...(answers.includes(messageId) ? { answer: true } : {}) })) });
}

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2026-12-01T10:00:00Z") }));
afterEach(() => vi.useRealTimers());

describe("working on mail by itself", () => {
  it("does nothing until they said it may", async () => {
    const seeded = await seed();
    await arrives(seeded, [email("a")]);
    expect(await queued(seeded)).toBeNull();
    expect(await seeded.ana.query(api.mailWork.toSort, {})).toEqual([]);
    expect(await box(seeded)).toMatchObject({ asked: false });
  });

  it("counts new unread emails, once each, and not the read ones", async () => {
    const seeded = await seed();
    await seeded.ana.mutation(api.mailWork.setAlone, { on: true, sorting: true, replies: true });
    await seeded.t.run(async (ctx) => { for (const row of await ctx.db.query("backgroundWork").collect()) await ctx.db.delete(row._id); });
    await arrives(seeded, [email("a"), email("b"), email("c", { unread: false })]);
    await arrives(seeded, [email("a")]);
    expect(await queued(seeded)).toMatchObject({ state: "waiting", patient: true, unread: 2 });
  });

  it("one switch stops all of it and takes away what waits", async () => {
    const seeded = await seed();
    const { ana } = seeded;
    await ana.mutation(api.mailWork.setAlone, { on: true, sorting: true, replies: true });
    await arrives(seeded, [email("a")]);
    await sorted(seeded, ["a"]);
    await ana.mutation(api.mailWork.keepReply, { mailboxId: (await box(seeded)).id, messageId: "a", text: "Hi Ms Ortiz,\n\nHere it is." });
    expect(await ana.query(api.mailWork.readyReplies, {})).toHaveLength(1);
    await ana.mutation(api.mailWork.setAlone, { on: false });
    expect(await ana.query(api.mailWork.readyReplies, {})).toEqual([]);
    expect(await ana.query(api.mailWork.toSort, {})).toEqual([]);
    expect(await ana.query(api.mailWork.toAnswer, {})).toEqual([]);
    expect(await ana.mutation(api.mailWork.keepReply, { mailboxId: (await box(seeded)).id, messageId: "a", text: "Again" })).toBe(false);
  });
});

describe("a reply that is ready", () => {
  async function ready() {
    const seeded = await seed();
    await seeded.ana.mutation(api.mailWork.setAlone, { on: true, sorting: true, replies: true });
    await arrives(seeded, [email("a"), email("b")]);
    await sorted(seeded, ["a"]);
    return seeded;
  }
  const envelopes = ({ t }: Seeded) => t.run((ctx) => ctx.db.query("emailEnvelopes").collect());
  const sending = ({ t }: Seeded) => t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => /mail:dispatch/.test(job.name) || (job.args[0] as { job?: { kind?: string } })?.job?.kind === "mailSend"));

  it("is written once, only for the email that expects one, and is no draft yet", async () => {
    const seeded = await ready();
    const { ana } = seeded;
    const [asked, ...more] = await ana.query(api.mailWork.toAnswer, {});
    expect(asked).toMatchObject({ messageId: "a", subject: "IA draft" });
    expect(more).toEqual([]);
    const mailboxId = (await box(seeded)).id;
    expect(await ana.mutation(api.mailWork.keepReply, { mailboxId, messageId: "a", text: "Hi Ms Ortiz,\n\nYou'll have it by [day].", missing: "Which day" })).toBe(true);
    expect(await ana.query(api.mailWork.toAnswer, {})).toEqual([]);
    expect(await ana.query(api.mailWork.readyReplies, {})).toMatchObject([{ messageId: "a", missing: "Which day" }]);
    expect(await envelopes(seeded)).toEqual([]);
    expect(await sending(seeded)).toEqual([]);
  });

  it("becomes their own draft when they open it, once, and still nothing is sent", async () => {
    const seeded = await ready();
    const { ana } = seeded;
    await ana.mutation(api.mailWork.keepReply, { mailboxId: (await box(seeded)).id, messageId: "a", text: "Hi <Ms Ortiz>,\n\nYes." });
    const [reply] = await ana.query(api.mailWork.readyReplies, {});
    const first = await ana.mutation(api.mailWork.openReply, { id: reply!.id });
    expect(await ana.mutation(api.mailWork.openReply, { id: reply!.id })).toEqual(first);
    const [draft, ...others] = await envelopes(seeded);
    expect(others).toEqual([]);
    expect(draft).toMatchObject({ state: "draft", subject: "Re: IA draft", to: [{ address: "ms.ortiz@school.example" }], replyTo: { messageId: "a", mode: "reply" } });
    expect(draft!.bodyHtml).toContain("Hi &lt;Ms Ortiz&gt;,");
    expect(await sending(seeded)).toEqual([]);
    expect(await ana.query(api.mailWork.readyReplies, {})).toEqual([]);
  });

  it("goes when its email leaves the inbox or is put in order elsewhere", async () => {
    const seeded = await ready();
    const { ana, outlookId } = seeded;
    const keep = async () => ana.mutation(api.mailWork.keepReply, { mailboxId: (await box(seeded)).id, messageId: "a", text: "Yes." });
    await keep();
    await ana.mutation(api.mailWork.putInOrder, { connectionId: outlookId, messageIds: ["a"], left: true });
    expect(await ana.query(api.mailWork.readyReplies, {})).toEqual([]);
    await keep();
    await arrives(seeded, [], ["a"]);
    expect(await ana.query(api.mailWork.readyReplies, {})).toEqual([]);
  });

  it("isn't written days later, and nothing worth writing isn't tried again", async () => {
    const seeded = await ready();
    const { ana } = seeded;
    expect(await ana.mutation(api.mailWork.keepReply, { mailboxId: (await box(seeded)).id, messageId: "a", text: "" })).toBe(false);
    expect(await ana.query(api.mailWork.toAnswer, {})).toEqual([]);
    expect(await ana.query(api.mailWork.readyReplies, {})).toEqual([]);
    await arrives(seeded, [email("late")]);
    await sorted(seeded, ["late"]);
    expect(await ana.query(api.mailWork.toAnswer, {})).toHaveLength(1);
    vi.setSystemTime(Date.now() + 73 * HOUR);
    expect(await ana.query(api.mailWork.toAnswer, {})).toEqual([]);
  });
});

it("one person's mail is never another's", async () => {
  const seeded = await seed();
  await seeded.ana.mutation(api.mailWork.setAlone, { on: true, sorting: true, replies: true });
  await arrives(seeded, [email("a")]);
  await sorted(seeded, ["a"]);
  const mailboxId = (await box(seeded)).id;
  await seeded.ana.mutation(api.mailWork.keepReply, { mailboxId, messageId: "a", text: "Yes." });
  const [reply] = await seeded.ana.query(api.mailWork.readyReplies, {});
  await seeded.t.run(async (ctx) => { const now = Date.now(); await ctx.db.insert("accounts", { clerkId: "ben", email: "ben@example.test", emailVerified: true, name: "Ben", status: "active", createdAt: now, updatedAt: now }); });
  const ben = seeded.t.withIdentity({ subject: "ben", email: "ben@example.test", emailVerified: true });
  const kept = await seeded.t.run((ctx) => ctx.db.query("mailMessages").first());
  expect(await ben.query(api.mailWork.readyReplies, {})).toEqual([]);
  expect(await ben.query(api.mailWork.whereabouts, { ids: [kept!._id] })).toEqual([]);
  expect(await ben.mutation(api.mailWork.keepReply, { mailboxId, messageId: "b", text: "Hi" })).toBe(false);
  await expect(ben.mutation(api.mailWork.openReply, { id: reply!.id })).rejects.toThrow("EMAIL_NOT_FOUND");
});
