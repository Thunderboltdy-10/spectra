import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery, query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { getAuthenticatedAccount } from "./identityShared";
import { dropReplies, dropReply, noteMail } from "./mailRepliesShared";
import { accountAway } from "./awayShared";
import { AWAY_AFTER_MS } from "../shared/away";

/*
 * Kept email (docs/workspace/05-mail.md, "Kept email"). Received email is kept
 * in Spectra as plain text, so the AI can search and read it, the morning
 * brief can weigh what waits for an answer, and Your week can count what was
 * answered, all without asking Outlook or Gmail at that moment. Only headers
 * and words: never the HTML, pictures or files, which the Mail page still
 * reads straight from the provider.
 *
 * The app reads the provider (src/lib/connectors/mail-store.ts, job
 * "mailStore") whenever the inbox is pinged and when Mail opens, from where it
 * last stopped (Graph's delta link, Gmail's history id), PAGE emails a round.
 * The first read keeps only the newest PAGE; older ones are kept PAGE at a
 * time as Mail's list is scrolled to them (keepOlder). A mailbox not read for
 * STALE_MS starts again from its newest PAGE, so coming back after a year
 * never pulls the year in. A failed read waits longer each time and stops
 * after the last wait; the next ping starts again.
 */

const DAY = 86_400_000;
/** How long a kept email stays. */
export const KEEP_MS = 365 * DAY;
/** Emails a read keeps at most: the newest on a first read, the next older ones per scroll. */
export const PAGE = 10;
/** Not read for this long: start again from the newest PAGE rather than catch up. */
export const STALE_MS = AWAY_AFTER_MS;
/** An email's words beyond this are cut: enough for any real message, not a newsletter's archive. */
export const MAIL_TEXT_CAP = 12_000;
/** Pings within this of a queued read ride on it. */
const QUEUE_GAP_MS = 20_000;
/** A ping, or Mail opening, after a failed read waits this long before asking again. */
const FAILED_GAP_MS = 5 * 60_000;
/** After each failed read in a row; then it waits for the next ping. */
const RETRY_AFTER_MS = [60_000, 5 * 60_000, 30 * 60_000, 3 * 60 * 60_000] as const;
/** Reads in a row when much arrived at once, each picking up where the last stopped. */
export const KEEP_ROUNDS = 3;
const BATCH = 60;
/** An inbox whose provider tells Spectra nothing is looked at this often. */
const QUIET_CHECK_MS = 30 * 60_000;
/** One that is told about, this often: for the push that never came. */
const TOLD_CHECK_MS = 6 * 60 * 60_000;
const CHECKED_AT_ONCE = 100;
/** Opening Spectra reads an inbox not read for this long. */
export const CAME_BACK_MS = 5 * 60_000;
const DROP_PAGE = 200;

type Ctx = QueryCtx | MutationCtx;

async function me(ctx: Ctx) {
  const account = await getAuthenticatedAccount(ctx);
  if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return account._id;
}

const keeping = (box: Doc<"mailboxes">) => box.keep !== false && box.state === "active";

/** Queues one read of the provider for a mailbox, unless one is already on its way. */
export async function queueKeep(ctx: MutationCtx, box: Doc<"mailboxes">, at: number, delayMs = 2_000, older?: number) {
  if (!keeping(box)) return false;
  if (box.keepQueuedAt && at - box.keepQueuedAt < QUEUE_GAP_MS) return false;
  // Reads that fail are asked for again only now and then: the count stays until one works, so pings can't start the retries over.
  if (box.keepFailures && box.keepFailedAt && at - box.keepFailedAt < FAILED_GAP_MS) return false;
  await ctx.db.patch(box._id, { keepQueuedAt: at });
  await ctx.scheduler.runAfter(delayMs, internal.cloudSync.send, {
    job: { kind: "mailStore", connectionId: box.connectionId, provider: box.provider, ...(older ? { older } : {}) },
  });
  return true;
}

/** The oldest email kept for a mailbox: where a scroll's read of older ones starts. */
async function oldestKept(ctx: Ctx, box: Doc<"mailboxes">) {
  const oldest = await ctx.db.query("mailMessages")
    .withIndex("by_account_received", (q) => q.eq("accountId", box.accountId))
    .filter((q) => q.eq(q.field("mailboxId"), box._id))
    .first();
  return oldest?.receivedAt;
}

/** Every kept email of a mailbox goes, a page at a time. */
export async function dropKept(ctx: MutationCtx, mailboxId: Id<"mailboxes">) {
  const rows = await ctx.db.query("mailMessages").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", mailboxId)).take(DROP_PAGE);
  for (const row of rows) await ctx.db.delete(row._id);
  if (rows.length === DROP_PAGE) await ctx.scheduler.runAfter(0, internal.mailStore.dropKeptPage, { mailboxId });
}

export const dropKeptPage = internalMutation({
  args: { mailboxId: v.id("mailboxes") },
  handler: async (ctx, { mailboxId }) => dropKept(ctx, mailboxId),
});

/* ------------------------------------------------------ The app's side */

/** What the app needs to read a mailbox: where it stopped, and whether to read at all. */
export const keepState = internalQuery({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const box = await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first();
    if (!box || !keeping(box)) return null;
    // Away a long while: the newest PAGE again, not everything since.
    const stale = !box.keptAt || Date.now() - box.keptAt > STALE_MS;
    return { mailboxId: box._id, provider: box.provider, cursor: stale ? null : (box.keepCursor ?? null), page: PAGE, textCap: MAIL_TEXT_CAP };
  },
});

const kept = v.object({
  messageId: v.string(),
  threadId: v.optional(v.string()),
  fromAddress: v.string(),
  fromName: v.optional(v.string()),
  to: v.string(),
  subject: v.string(),
  text: v.string(),
  receivedAt: v.number(),
  unread: v.boolean(),
  hasAttachments: v.boolean(),
});

/** One page the app read: new and changed emails, removed ones, and where to start next time. */
export const keepBatch = internalMutation({
  args: {
    connectionId: v.id("cloudConnections"),
    messages: v.array(kept),
    removed: v.array(v.string()),
    cursor: v.optional(v.string()),
    /** The backlog goes on: the next round is queued. */
    more: v.optional(v.boolean()),
    round: v.optional(v.number()),
    /** Older emails kept for a scroll: where new mail is read from stays as it was. */
    older: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const box = await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", args.connectionId)).first();
    if (!box || !keeping(box)) return { kept: 0 };
    const at = Date.now();
    let count = 0;
    let unread = 0;
    for (const message of args.messages.slice(0, BATCH)) {
      const row = {
        accountId: box.accountId,
        mailboxId: box._id,
        messageId: message.messageId.slice(0, 400),
        ...(message.threadId ? { threadId: message.threadId.slice(0, 400) } : {}),
        fromAddress: message.fromAddress.slice(0, 320),
        ...(message.fromName ? { fromName: message.fromName.slice(0, 200) } : {}),
        to: message.to.slice(0, 600),
        subject: message.subject.slice(0, 400),
        text: message.text.slice(0, MAIL_TEXT_CAP),
        receivedAt: message.receivedAt,
        unread: message.unread,
        hasAttachments: message.hasAttachments,
        expiresAt: message.receivedAt + KEEP_MS,
      };
      // Older than a year already: nothing to keep.
      if (row.expiresAt <= at) continue;
      const existing = await ctx.db.query("mailMessages")
        .withIndex("by_mailbox_message", (q) => q.eq("mailboxId", box._id).eq("messageId", row.messageId))
        .first();
      if (!existing) {
        await ctx.db.insert("mailMessages", row);
        if (row.unread && !args.older) unread += 1;
      }
      // A read flag or a moved word: write only what changed.
      else if (existing.unread !== row.unread || existing.subject !== row.subject || existing.text !== row.text) await ctx.db.patch(existing._id, row);
      count += 1;
    }
    for (const messageId of args.removed.slice(0, BATCH * 4)) {
      const existing = await ctx.db.query("mailMessages")
        .withIndex("by_mailbox_message", (q) => q.eq("mailboxId", box._id).eq("messageId", messageId))
        .first();
      if (existing) await ctx.db.delete(existing._id);
      await dropReply(ctx, box._id, messageId);
    }
    await noteMail(ctx, box, unread);
    await ctx.db.patch(box._id, {
      ...(args.cursor && !args.older ? { keepCursor: args.cursor.slice(0, 4_000) } : {}),
      ...(args.older ? {} : { keptAt: at, checkAt: at + ((await toldOf(ctx, box, at)) ? TOLD_CHECK_MS : QUIET_CHECK_MS) }),
      keepFailures: undefined,
      keepFailedWhy: undefined,
      keepQueuedAt: undefined,
    });
    const round = (args.round ?? 0) + 1;
    if (args.more && !args.older && round < KEEP_ROUNDS)
      await ctx.scheduler.runAfter(1_000, internal.cloudSync.send, {
        job: { kind: "mailStore", connectionId: box.connectionId, provider: box.provider, round },
      });
    return { kept: count };
  },
});

/** Whether the provider says when this inbox moves (Outlook's subscription). */
async function toldOf(ctx: Ctx, box: Doc<"mailboxes">, at: number) {
  const channels = await ctx.db.query("providerChannels").withIndex("by_connection", (q) => q.eq("connectionId", box.connectionId)).take(20);
  return channels.some((row) => row.ability === "mail" && row.state === "active" && row.expiresAt > at);
}

/** Whether an inbox is to be looked at (heartbeat.ts); never narrower than what `checkInboxes` reads. */
export async function inboxesDue(ctx: Pick<QueryCtx, "db">, now: number) {
  return Boolean(await ctx.db.query("mailboxes").withIndex("by_check", (q) => q.gt("checkAt", 0).lte("checkAt", now)).first());
}

/** The heartbeat job: reads the inboxes nobody told Spectra about for a while. Someone who is away waits until they are back. */
export const checkInboxes = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const at = Date.now();
    const due = await ctx.db.query("mailboxes").withIndex("by_check", (q) => q.gt("checkAt", 0).lte("checkAt", at)).take(CHECKED_AT_ONCE);
    let asked = 0;
    for (const box of due) {
      const away = await accountAway(ctx, box.accountId, at);
      await ctx.db.patch(box._id, { checkAt: away || !keeping(box) ? undefined : at + QUIET_CHECK_MS });
      const fresh = away ? null : await ctx.db.get(box._id);
      if (fresh && (await queueKeep(ctx, fresh, at, asked * 200))) asked += 1;
    }
    return asked;
  },
});

/** They opened Spectra: what came in since is brought in at once, whether or not Mail is opened. */
export const cameBack = internalMutation({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }): Promise<null> => {
    const at = Date.now();
    for (const box of await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(20))
      if (at - (box.keptAt ?? 0) > CAME_BACK_MS) await queueKeep(ctx, box, at, 0);
    return null;
  },
});

/** A read that failed: tried again later, each time later, then left for the next ping. */
export const keepFailed = internalMutation({
  args: { connectionId: v.id("cloudConnections"), code: v.string() },
  handler: async (ctx, { connectionId, code }) => {
    const box = await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first();
    if (!box) return;
    const failures = (box.keepFailures ?? 0) + 1;
    // The provider forgot where Spectra stopped: start again from the newest PAGE.
    const restart = /CURSOR_EXPIRED/.test(code);
    // A lost permission is for the person to fix; trying again can't.
    const access = /CONNECTION_REVOKED|NO_ACCESS|RECONNECT/.test(code);
    await ctx.db.patch(box._id, {
      keepFailures: failures, keepFailedAt: Date.now(), keepFailedWhy: access ? "access" : "provider", keepQueuedAt: undefined,
      ...(restart ? { keepCursor: undefined } : {}),
    });
    if (access) return;
    const wait = RETRY_AFTER_MS[failures - 1];
    if (wait !== undefined)
      await ctx.scheduler.runAfter(wait, internal.cloudSync.send, {
        job: { kind: "mailStore", connectionId: box.connectionId, provider: box.provider },
      });
  },
});

/* ----------------------------------------------------- The person's side */

/**
 * Mail's list was scrolled past what is kept: keep the next PAGE older emails
 * of that inbox. Rides the same queue as every read, so a fast scroll asks once.
 */
export const keepOlder = mutation({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const accountId = await me(ctx);
    const box = await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first();
    if (!box || box.accountId !== accountId) return false;
    const before = await oldestKept(ctx, box);
    if (before === undefined) return false;
    return queueKeep(ctx, box, Date.now(), 0, before);
  },
});

/** "Keep my email in Spectra", for one mailbox or for every one of the account. Off deletes the kept copies. */
export const setKeep = mutation({
  args: { on: v.boolean(), /** One inbox, or every one. */ mailboxId: v.optional(v.id("mailboxes")) },
  handler: async (ctx, { on, mailboxId }) => {
    const accountId = await me(ctx);
    const boxes = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(20);
    const at = Date.now();
    for (const box of boxes) {
      if ((mailboxId && box._id !== mailboxId) || (box.keep !== false) === on) continue;
      await ctx.db.patch(box._id, { keep: on, keepCursor: undefined, keptAt: undefined, keepFailures: undefined, keepQueuedAt: undefined, updatedAt: at });
      if (on) await queueKeep(ctx, { ...box, keep: true, keepQueuedAt: undefined, keepFailures: undefined }, at, 0);
      else {
        await dropKept(ctx, box._id);
        await dropReplies(ctx, box._id);
      }
    }
  },
});

export type KeptEmail = {
  id: Id<"mailMessages">;
  messageId: string;
  connectionId: Id<"cloudConnections">;
  from: string;
  fromAddress: string;
  to: string;
  subject: string;
  receivedAt: number;
  unread: boolean;
  hasAttachments: boolean;
};

const wire = (row: Doc<"mailMessages">, connectionId: Id<"cloudConnections">): KeptEmail => ({
  id: row._id,
  messageId: row.messageId,
  connectionId,
  from: row.fromName ? `${row.fromName} <${row.fromAddress}>` : row.fromAddress,
  fromAddress: row.fromAddress,
  to: row.to,
  subject: row.subject || "(no subject)",
  receivedAt: row.receivedAt,
  unread: row.unread,
  hasAttachments: row.hasAttachments,
});

async function connectionsOf(ctx: QueryCtx, accountId: Id<"accounts">) {
  const boxes = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(20);
  return new Map(boxes.map((box) => [box._id, box.connectionId]));
}

const snippetOf = (text: string, length = 240) => text.replace(/\s+/g, " ").trim().slice(0, length);

/** What kept email there is: whether keeping is on, how many, the newest read, and why a mailbox can't be read. */
export const status = query({
  args: {},
  handler: async (ctx) => {
    const account = await getAuthenticatedAccount(ctx).catch(() => null);
    if (!account) return null;
    const boxes = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", account._id)).take(20);
    const readable = boxes.filter((box) => box.state === "active");
    return {
      on: readable.length > 0 && readable.every((box) => box.keep !== false),
      readable: readable.length,
      keptAt: Math.max(0, ...readable.map((box) => box.keptAt ?? 0)) || null,
      failed: readable.flatMap((box) => (box.keepFailures ? [{ address: box.address, why: box.keepFailedWhy ?? "provider" as const }] : [])),
    };
  },
});

/** The newest kept emails, with a snippet each: for the AI's "what came in", the brief and Your week. */
export const recent = query({
  args: { since: v.optional(v.number()), limit: v.optional(v.number()), unreadOnly: v.optional(v.boolean()) },
  handler: async (ctx, { since, limit, unreadOnly }) => {
    const accountId = await me(ctx);
    const boxes = await connectionsOf(ctx, accountId);
    const take = Math.max(1, Math.min(limit ?? 20, 60));
    const rows = await ctx.db.query("mailMessages")
      .withIndex("by_account_received", (q) => (since ? q.eq("accountId", accountId).gte("receivedAt", since) : q.eq("accountId", accountId)))
      .order("desc")
      .take(unreadOnly ? take * 4 : take);
    return rows
      .filter((row) => !unreadOnly || row.unread)
      .slice(0, take)
      .flatMap((row) => {
        const connectionId = boxes.get(row.mailboxId);
        return connectionId ? [{ ...wire(row, connectionId), snippet: snippetOf(row.text) }] : [];
      });
  },
});

/** Kept emails matching words, in their subject or their text, best first. */
export const search = query({
  args: { words: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { words, limit }) => {
    const accountId = await me(ctx);
    const term = words.trim().slice(0, 200);
    if (!term) return [];
    const boxes = await connectionsOf(ctx, accountId);
    const take = Math.max(1, Math.min(limit ?? 10, 30));
    const [bySubject, byText] = await Promise.all([
      ctx.db.query("mailMessages").withSearchIndex("search_subject", (q) => q.search("subject", term).eq("accountId", accountId)).take(take),
      ctx.db.query("mailMessages").withSearchIndex("search_text", (q) => q.search("text", term).eq("accountId", accountId)).take(take),
    ]);
    const seen = new Set<string>();
    return [...bySubject, ...byText]
      .filter((row) => (seen.has(row._id) ? false : (seen.add(row._id), true)))
      .slice(0, take)
      .flatMap((row) => {
        const connectionId = boxes.get(row.mailboxId);
        return connectionId ? [{ ...wire(row, connectionId), snippet: snippetOf(row.text) }] : [];
      });
  },
});

/** One kept email, whole. */
export const read = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const accountId = await me(ctx);
    const mailId = ctx.db.normalizeId("mailMessages", id);
    const row = mailId ? await ctx.db.get(mailId) : null;
    if (!row || row.accountId !== accountId) return null;
    const connectionId = (await connectionsOf(ctx, accountId)).get(row.mailboxId);
    if (!connectionId) return null;
    return { ...wire(row, connectionId), text: row.text };
  },
});
