/// <reference types="vite/client" />
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import aggregateTest from "@convex-dev/aggregate/test";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { ASK_ABOVE, QUIET_MS, SENT_KEEP_MS, UNDO_MS, sweepMail } from "./mail";
import { observeDatabase } from "../scripts/perf-read-ledger";

/*
 * Mail (docs/workspace/05): a mailbox per account with mail on, emails
 * written in Spectra and how they leave: the ten seconds to undo, a schedule,
 * waiting while they're written, retries, and Needs you when they can't go.
 * Nothing here reaches a provider: the app's send job is never run.
 */

const modules = import.meta.glob("./**/*.ts");
const TOKEN = { ciphertext: "c", nonce: "n", authTag: "a", keyVersion: 1 };
const DAY = 86_400_000;
const to = [{ address: "ms.ortiz@school.example", name: "Ms Ortiz" }];

function setup() {
  const t = convexTest(schema, modules);
  for (const name of ["orgNodeCountByType", "orgNodeCountByWorkspace", "orgNodeCountByParent"]) aggregateTest.register(t, name);
  return t;
}
type T = ReturnType<typeof setup>;

async function seed(t: T, name = "Ana") {
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const clerkId = `clerk_mail_${crypto.randomUUID()}`;
    const accountId = await ctx.db.insert("accounts", { clerkId, email: `${name.toLowerCase()}@example.test`, emailVerified: true, name, status: "active", createdAt: now, updatedAt: now });
    const connection = (provider: "microsoft" | "google", email: string) =>
      ctx.db.insert("cloudConnections", {
        accountId, provider, externalId: `ext-${provider}-${clerkId}`, label: name, email, token: TOKEN, state: "active",
        nickname: provider === "microsoft" ? "School" : "Personal", colour: provider === "microsoft" ? "blue" : "green",
        abilities: { files: "on", mail: "on" }, lastUsedAt: now, createdAt: now, updatedAt: now,
      });
    const outlookId = await connection("microsoft", `${name.toLowerCase()}@school.example`);
    const gmailId = await connection("google", `${name.toLowerCase()}@gmail.example`);
    return { accountId, clerkId, outlookId, gmailId };
  });
  const me = t.withIdentity({ subject: ids.clerkId, email: `${name.toLowerCase()}@example.test`, emailVerified: true });
  return { ...ids, me };
}

const envelope = (t: T, id: Id<"emailEnvelopes">) => t.run((ctx) => ctx.db.get(id));
const needsYouOf = (t: T, accountId: Id<"accounts">) =>
  t.run((ctx) => ctx.db.query("needsYou").withIndex("by_account_updated", (q) => q.eq("accountId", accountId)).collect());

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("mailboxes", () => {
  it("opening Mail makes one mailbox per account with mail on: Outlook reads, Gmail only sends, and one sends by default", async () => {
    const t = setup();
    const world = await seed(t);
    expect(await world.me.mutation(api.mail.checkOnOpen, {})).toEqual({ created: 2, removed: 0 });
    // Again: nothing to write.
    expect(await world.me.mutation(api.mail.checkOnOpen, {})).toEqual({ created: 0, removed: 0 });
    const boxes = await world.me.query(api.mail.boxes, {});
    expect(boxes.map((box) => [box.provider, box.state]).sort()).toEqual([["google", "send_only"], ["microsoft", "active"]]);
    expect(boxes.filter((box) => box.isDefault)).toHaveLength(1);
  });

  it("switching mail off drops the mailbox, and its scheduled email waits as a draft for another account", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const id = await world.me.mutation(api.mail.createEmail, { connectionId: world.gmailId, to, subject: "Trip form" });
    await world.me.mutation(api.mail.send, { id, sendAt: Date.now() + DAY });
    expect((await envelope(t, id))?.state).toBe("scheduled");

    await t.run((ctx) => ctx.db.patch(world.gmailId, { abilities: { files: "on" } }));
    expect(await world.me.mutation(api.mail.checkOnOpen, {})).toEqual({ created: 0, removed: 1 });
    const row = await envelope(t, id);
    expect(row).toMatchObject({ state: "draft" });
    expect(row?.connectionId).toBeUndefined();
    expect(row?.sendAt).toBeUndefined();
  });

  it("a new default replaces the old one, and the rail counts unread only where Spectra reads", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const boxes = await world.me.query(api.mail.boxes, {});
    const other = boxes.find((box) => !box.isDefault)!;
    await world.me.mutation(api.mail.setMailbox, { mailboxId: other.id, isDefault: true, signature: "Ana, 11B" });
    const after = await world.me.query(api.mail.boxes, {});
    expect(after.filter((box) => box.isDefault).map((box) => box.id)).toEqual([other.id]);
    expect(after.find((box) => box.id === other.id)?.signature).toBe("Ana, 11B");

    for (const box of after) await world.me.mutation(api.mail.noteUnread, { mailboxId: box.id, unread: 7 });
    // The Gmail box only sends; its number isn't the inbox's.
    expect((await world.me.query(api.mail.unread, {})).unread).toBe(7);
  });
});

describe("writing and sending", () => {
  it("a new email goes from the default account and keeps only real addresses and the person's own artifacts", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t, "Ben");
    await world.me.mutation(api.mail.checkOnOpen, {});
    const [mine, theirs] = await t.run(async (ctx) => {
      const now = Date.now();
      const schoolId = await ctx.db.insert("schools", { name: "Mail School", slug: `mail-${crypto.randomUUID()}`, verifiedDomains: [], status: "active", timezone: "Europe/Madrid", policyVersion: 1, createdAt: now, updatedAt: now });
      const make = (ownerAccountId: Id<"accounts">, title: string) =>
        ctx.db.insert("spectraArtifacts", { schoolId, ownerAccountId, blueprintKey: "document", title, content: {}, textIndex: "", tags: [], status: "active", createdAt: now, updatedAt: now });
      return [await make(world.accountId, "Essay draft"), await make(other.accountId, "Ben's notes")];
    });
    const id = await world.me.mutation(api.mail.createEmail, {
      to: [...to, { address: "not an address" }, { address: "MS.ORTIZ@school.example" }],
      subject: "Essay",
      attachments: [{ workId: mine, title: "x" }, { workId: theirs, title: "y" }],
    });
    const row = await envelope(t, id);
    const boxes = await world.me.query(api.mail.boxes, {});
    expect(row?.connectionId).toBe(boxes.find((box) => box.isDefault)?.connectionId);
    expect(row?.to.map((entry) => entry.address)).toEqual(["ms.ortiz@school.example"]);
    expect(row?.attachments).toEqual([{ workId: mine, title: "Essay draft" }]);
    expect(row?.origin).toBe("person");
  });

  it("Send waits ten seconds for Undo; Undo makes it a draft again", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const id = await world.me.mutation(api.mail.createEmail, { to, subject: "Hi" });
    const now = Date.now();
    const sent = await world.me.mutation(api.mail.send, { id });
    expect(sent).toMatchObject({ status: "sending", undoUntil: now + UNDO_MS });
    expect(await world.me.query(api.mail.folderCounts, {})).toEqual({ drafts: 0, scheduled: 1, failed: 0 });

    expect(await world.me.mutation(api.mail.unsend, { id })).toEqual({ status: "draft" });
    expect((await envelope(t, id))?.state).toBe("draft");
  });

  it("an email with no one to go to, or no account to send from, doesn't leave", async () => {
    const t = setup();
    const world = await seed(t);
    const blank = await world.me.mutation(api.mail.createEmail, { subject: "Nobody" });
    await expect(world.me.mutation(api.mail.send, { id: blank })).rejects.toThrow(/EMAIL_NO_RECIPIENTS/);
    // No mailbox yet, so no default account.
    const noAccount = await world.me.mutation(api.mail.createEmail, { to });
    await expect(world.me.mutation(api.mail.send, { id: noAccount })).rejects.toThrow(/MAIL_ACCOUNT_NEEDED/);
  });

  it(`above ${ASK_ABOVE} people it asks first`, async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const many = Array.from({ length: ASK_ABOVE + 1 }, (_, index) => ({ address: `parent${index}@school.example` }));
    const id = await world.me.mutation(api.mail.createEmail, { to: many, subject: "Trip" });
    expect(await world.me.mutation(api.mail.send, { id })).toEqual({ status: "confirm", count: ASK_ABOVE + 1 });
    expect((await envelope(t, id))?.state).toBe("draft");
    expect((await world.me.mutation(api.mail.send, { id, confirmMany: true })).status).toBe("sending");
  });

  it("a scheduled email waits while it's being written, then goes", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const id = await world.me.mutation(api.mail.createEmail, { to, subject: "Later" });
    const at = Date.now() + DAY;
    expect((await world.me.mutation(api.mail.send, { id, sendAt: at })).status).toBe("scheduled");

    vi.setSystemTime(at - 5_000);
    await world.me.mutation(api.mail.saveDraft, { id, subject: "Later, changed" });
    vi.setSystemTime(at);
    expect(await t.mutation(internal.mail.dispatch, { id })).toEqual({ status: "waiting" });
    expect((await envelope(t, id))?.state).toBe("scheduled");

    vi.setSystemTime(at + QUIET_MS);
    expect(await t.mutation(internal.mail.dispatch, { id })).toEqual({ status: "sending" });
    expect(await envelope(t, id)).toMatchObject({ state: "sending", attempts: 1, subject: "Later, changed" });
    await t.mutation(internal.mail.sendDone, { id, providerMessageId: "m-1" });
    expect(await envelope(t, id)).toMatchObject({ state: "sent", providerMessageId: "m-1" });
    await expect(world.me.mutation(api.mail.saveDraft, { id, subject: "Too late" })).rejects.toThrow(/EMAIL_ALREADY_SENT/);
  });

  it("the AI's send writes and queues in one step, marked as written by Spectra", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const result = await world.me.mutation(api.mail.sendNew, { to, subject: "Extension", bodyHtml: "<p>Could I have until Friday?</p>" });
    expect(result.status).toBe("sending");
    expect(await envelope(t, result.id as Id<"emailEnvelopes">)).toMatchObject({ origin: "ai", state: "sending" });
  });

  it("someone else's email can't be read, changed or sent", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t, "Ben");
    const id = await world.me.mutation(api.mail.createEmail, { to, subject: "Mine" });
    expect(await other.me.query(api.mail.envelope, { id })).toBeNull();
    await expect(other.me.mutation(api.mail.saveDraft, { id, subject: "Theirs" })).rejects.toThrow();
    await expect(other.me.mutation(api.mail.send, { id })).rejects.toThrow();
    await expect(other.me.mutation(api.mail.remove, { id })).rejects.toThrow();
  });
});

describe("when it can't be sent", () => {
  async function sending(t: T) {
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const id = await world.me.mutation(api.mail.createEmail, { to, subject: "Report" });
    await world.me.mutation(api.mail.send, { id });
    vi.setSystemTime(Date.now() + UNDO_MS);
    await t.mutation(internal.mail.dispatch, { id });
    return { world, id };
  }

  it("tries again after a passing error, then asks the person under Needs you", async () => {
    const t = setup();
    const { world, id } = await sending(t);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await t.mutation(internal.mail.sendFailed, { id, code: "PROVIDER_BUSY" });
      expect((await envelope(t, id))?.state).toBe("sending");
      await t.mutation(internal.mail.dispatch, { id });
      expect((await envelope(t, id))?.attempts).toBe(attempt + 1);
    }
    await t.mutation(internal.mail.sendFailed, { id, code: "PROVIDER_BUSY" });
    expect((await envelope(t, id))?.state).toBe("failed");
    const [entry] = await needsYouOf(t, world.accountId);
    expect(entry).toMatchObject({ kind: "send_failed", emailId: id, title: 'Couldn\'t send "Report"' });
    expect(entry?.actions.map((action) => action.to)).toEqual(["settle", "mail"]);
    expect(await world.me.query(api.mail.folderCounts, {})).toMatchObject({ drafts: 1, failed: 1 });

    // Try again, from Needs you: on its way, and the entry goes.
    await world.me.mutation(api.sourceDeletes.settleHeld, { needsYouId: entry!._id, choice: "retry" });
    expect(await envelope(t, id)).toMatchObject({ state: "sending", attempts: 0 });
    expect(await needsYouOf(t, world.accountId)).toHaveLength(0);
  });

  it("a lost permission fails at once and offers Reconnect, not Try again", async () => {
    const t = setup();
    const { world, id } = await sending(t);
    await t.mutation(internal.mail.sendFailed, { id, code: "CONNECTION_REVOKED" });
    expect((await envelope(t, id))?.state).toBe("failed");
    const [entry] = await needsYouOf(t, world.accountId);
    expect(entry?.actions.map((action) => action.label)).toEqual(["Reconnect", "Edit"]);

    // Editing it makes it a draft again and settles the entry.
    await world.me.mutation(api.mail.saveDraft, { id, subject: "Report, again" });
    expect(await envelope(t, id)).toMatchObject({ state: "draft", attempts: 0 });
    expect(await needsYouOf(t, world.accountId)).toHaveLength(0);
  });
});

describe("keeping", () => {
  it("sent emails go 30 days after sending; drafts stay", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const draft = await world.me.mutation(api.mail.createEmail, { to, subject: "Unfinished" });
    const id = await world.me.mutation(api.mail.createEmail, { to, subject: "Done" });
    await world.me.mutation(api.mail.send, { id });
    vi.setSystemTime(Date.now() + UNDO_MS);
    await t.mutation(internal.mail.dispatch, { id });
    await t.mutation(internal.mail.sendDone, { id });

    const swept = await t.run((ctx) => sweepMail(ctx, Date.now() + SENT_KEEP_MS + 1, 100));
    expect(swept.removed).toEqual({ emailEnvelopes: 1 });
    expect(await envelope(t, id)).toBeNull();
    expect(await envelope(t, draft)).not.toBeNull();
  });

  it("switching sorting off forgets what it kept", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const box = (await world.me.query(api.mail.boxes, {})).find((row) => row.provider === "microsoft")!;
    const row = { messageId: "m1", from: "Ms Ortiz", subject: "Form", snippet: "Please sign", lane: "needs_you" as const, receivedAt: Date.now() };
    expect(await world.me.mutation(api.mail.keepDigest, { mailboxId: box.id, rows: [row] })).toEqual({ kept: 0 });
    await world.me.mutation(api.mail.setSorting, { on: true });
    expect(await world.me.mutation(api.mail.keepDigest, { mailboxId: box.id, rows: [row, row] })).toEqual({ kept: 1 });
    expect(await world.me.query(api.mail.lanes, {})).toEqual(["m1"]);
    await world.me.mutation(api.mail.setSorting, { on: false });
    expect(await world.me.query(api.mail.lanes, {})).toEqual([]);
  });
});

describe("sorting what was already there", () => {
  it("sorts only the newest ten of the old inbox, then whatever arrives", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.checkOnOpen, {});
    const box = (await world.me.query(api.mail.boxes, {})).find((row) => row.provider === "microsoft")!;
    await world.me.mutation(api.mail.setSorting, { on: true });
    const since = (await world.me.query(api.mail.boxes, {})).find((row) => row.id === box.id)!.sortingSince!;
    const email = (n: number, receivedAt: number) => ({ messageId: `m${n}`, from: "School", subject: `Email ${n}`, snippet: "", lane: "other" as const, receivedAt });
    const old = Array.from({ length: 14 }, (_, n) => email(n, since - (n + 1) * 60_000));
    expect(await world.me.mutation(api.mail.keepDigest, { mailboxId: box.id, rows: old })).toEqual({ kept: 10 });
    expect(await world.me.query(api.mail.sortingWindow, { mailboxId: box.id })).toEqual({ on: true, since, backlogLeft: 0 });
    // Older pages loaded later are refused; new mail still goes in.
    expect(await world.me.mutation(api.mail.keepDigest, { mailboxId: box.id, rows: [email(20, since - 3_600_000), email(21, since + 1)] })).toEqual({ kept: 1 });
    await world.me.mutation(api.mail.setSorting, { on: false });
    expect(await world.me.query(api.mail.sortingWindow, { mailboxId: box.id })).toMatchObject({ on: false, backlogLeft: 10 });
  });
});

describe("read budget", () => {
  const returned = (snapshot: { reads: Array<{ documentsReturned: number }> }) => snapshot.reads.reduce((sum, row) => sum + row.documentsReturned, 0);

  it("a Spectra folder reads the person's emails in its states, not anyone else's", async () => {
    const t = setup();
    const world = await seed(t);
    const other = await seed(t, "Ben");
    for (const who of [world, other]) {
      await who.me.mutation(api.mail.createEmail, { to, subject: "One" });
      await who.me.mutation(api.mail.createEmail, { to, subject: "Two" });
    }
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      const rows = await Promise.all((["draft", "failed"] as const).map((state) =>
        observer.db.query("emailEnvelopes").withIndex("by_account_state_updated", (q) => q.eq("accountId", world.accountId).eq("state", state)).order("desc").take(60)));
      return { rows: rows.flat().length, snapshot: observer.snapshot() };
    });
    expect(measured.rows).toBe(2);
    expect(returned(measured.snapshot)).toBe(2);
    expect(measured.snapshot.reads.every((row) => !row.postIndexFilter)).toBe(true);
  });

  it("the sweeper reads only sent emails past their time", async () => {
    const t = setup();
    const world = await seed(t);
    await world.me.mutation(api.mail.createEmail, { to, subject: "Draft" });
    const measured = await t.run(async (ctx) => {
      const observer = observeDatabase(ctx.db);
      await observer.db.query("emailEnvelopes").withIndex("by_state_sent", (q) => q.eq("state", "sent").lt("sentAt", Date.now())).take(100);
      await observer.db.query("mailDigest").withIndex("by_expires", (q) => q.lt("expiresAt", Date.now())).take(100);
      return observer.snapshot();
    });
    expect(returned(measured)).toBe(0);
  });
});
