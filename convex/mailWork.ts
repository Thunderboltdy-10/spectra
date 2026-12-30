import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { mutation } from "./orgNodeMutation";
import { noteNews } from "./backgroundWork";
import { getAuthenticatedAccount } from "./identityShared";
import { createDraft, DIGEST_KEEP_MS, setBoxSorting, sortingLeft } from "./mail";
import { dropReplies, dropReply, replyTo, worksAlone } from "./mailRepliesShared";
import { sortable, SORT_BATCH } from "../src/features/spectra/mail/sorting";

/*
 * Mail while nobody is looking (docs/workspace/05-mail.md, "Mail in the
 * background"): what came in is sorted, and an email that clearly expects an
 * answer gets one written, ready to be read. The queue runs it
 * (backgroundWork.ts, kind "mail"); it works from the copies kept in Spectra
 * and changes nothing at the provider. Nothing here can send or delete.
 */

type Ctx = QueryCtx | MutationCtx;
type Box = Doc<"mailboxes">;

const BOXES = 20;
/** Emails looked through for unsorted ones, newest first. */
const LOOKED_AT = 60;
/** Answers written in one go; what is left is written on the next news. */
export const REPLIES_AT_ONCE = 5;
/** An email older than this no longer gets an answer written by itself. */
const ANSWERED_WITHIN_MS = 3 * 86_400_000;
const REPLY_CHARS = 6_000;

async function me(ctx: Ctx) {
  const account = await getAuthenticatedAccount(ctx);
  if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return account._id;
}

const boxesOf = (ctx: Ctx, accountId: Id<"accounts">) => ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(BOXES);

const digestOf = (ctx: Ctx, box: Box, messageId: string) =>
  ctx.db.query("mailDigest").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", box._id).eq("messageId", messageId)).first();

/** The emails no run has gone through yet, for each inbox that may be worked on. */
export const toSort = query({
  args: {},
  handler: async (ctx) => {
    const accountId = await me(ctx);
    const out: Array<{ mailboxId: Id<"mailboxes">; replies: boolean; emails: Array<{ id: Id<"mailMessages">; messageId: string; from: string; subject: string; snippet: string; receivedAt: number }> }> = [];
    let room = SORT_BATCH;
    for (const box of (await boxesOf(ctx, accountId)).filter(worksAlone)) {
      if (room <= 0) break;
      const kept = await ctx.db.query("mailMessages").withIndex("by_mailbox_received", (q) => q.eq("mailboxId", box._id)).order("desc").take(LOOKED_AT);
      const fresh = (await Promise.all(kept.map(async (row) => ((await digestOf(ctx, box, row.messageId)) ? null : row)))).filter((row) => row !== null);
      const { since, left } = await sortingLeft(ctx, box);
      const emails = sortable(fresh, since, left)
        .sort((a, b) => b.receivedAt - a.receivedAt)
        .slice(0, room)
        .map((row) => ({ id: row._id, messageId: row.messageId, from: row.fromName ? `${row.fromName} <${row.fromAddress}>` : row.fromAddress, subject: row.subject, snippet: row.text.replace(/\s+/g, " ").trim().slice(0, 200), receivedAt: row.receivedAt }));
      room -= emails.length;
      if (emails.length) out.push({ mailboxId: box._id, replies: box.replies === true, emails });
    }
    return out;
  },
});

/** Emails that expect an answer and have none yet, whole, with what was said before in the same conversation. */
export const toAnswer = query({
  args: {},
  handler: async (ctx) => {
    const accountId = await me(ctx);
    const now = Date.now();
    const out: Array<{ mailboxId: Id<"mailboxes">; messageId: string; owner: string; from: string; subject: string; text: string; receivedAt: number; before: Array<{ from: string; text: string }> }> = [];
    for (const box of (await boxesOf(ctx, accountId)).filter((each) => worksAlone(each) && each.replies)) {
      const asked = await ctx.db.query("mailDigest").withIndex("by_account_lane_received", (q) => q.eq("accountId", accountId).eq("lane", "needs_you").gte("receivedAt", now - ANSWERED_WITHIN_MS)).order("desc").take(60);
      for (const row of asked) {
        if (out.length >= REPLIES_AT_ONCE) return out;
        if (row.mailboxId !== box._id || !row.answer || (await replyTo(ctx, box._id, row.messageId))) continue;
        const email = await ctx.db.query("mailMessages").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", box._id).eq("messageId", row.messageId)).first();
        if (!email) continue;
        const thread = email.threadId
          ? (await ctx.db.query("mailMessages").withIndex("by_mailbox_received", (q) => q.eq("mailboxId", box._id).lt("receivedAt", email.receivedAt)).order("desc").take(LOOKED_AT)).filter((each) => each.threadId === email.threadId).slice(0, 3)
          : [];
        out.push({
          mailboxId: box._id, messageId: email.messageId, owner: box.address, from: row.from, subject: email.subject, text: email.text.slice(0, REPLY_CHARS), receivedAt: email.receivedAt,
          before: thread.reverse().map((each) => ({ from: each.fromName ?? each.fromAddress, text: each.text.slice(0, 1_200) })),
        });
      }
    }
    return out;
  },
});

/** Keeps an answer that was written. Nobody sees it as sent, drafted or anything but ready. */
export const keepReply = mutation({
  args: { mailboxId: v.id("mailboxes"), messageId: v.string(), text: v.string(), missing: v.optional(v.string()) },
  handler: async (ctx, { mailboxId, messageId, text, missing }) => {
    const accountId = await me(ctx);
    const box = await ctx.db.get(mailboxId);
    if (!box || box.accountId !== accountId || !worksAlone(box) || !box.replies || (await replyTo(ctx, mailboxId, messageId))) return false;
    const email = await ctx.db.query("mailMessages").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", mailboxId).eq("messageId", messageId)).first();
    const words = text.trim().slice(0, REPLY_CHARS);
    if (!email) return false;
    const now = Date.now();
    await ctx.db.insert("mailReplies", {
      accountId, mailboxId, messageId, ...(email.threadId ? { threadId: email.threadId } : {}), fromAddress: email.fromAddress, ...(email.fromName ? { fromName: email.fromName } : {}),
      subject: email.subject, receivedAt: email.receivedAt, text: words, ...(missing?.trim() ? { missing: missing.trim().slice(0, 240) } : {}),
      // Nothing worth writing: remembered, so it isn't tried again.
      state: words ? "ready" : "dismissed", createdAt: now, expiresAt: now + DIGEST_KEEP_MS,
    });
    return Boolean(words);
  },
});

/** The emails with an answer ready, for the "Reply ready" on each. */
export const readyReplies = query({
  args: {},
  handler: async (ctx) => {
    const account = await getAuthenticatedAccount(ctx).catch(() => null);
    if (!account) return [];
    const rows = await ctx.db.query("mailReplies").withIndex("by_account_state", (q) => q.eq("accountId", account._id).eq("state", "ready")).order("desc").take(100);
    return rows.map((row) => ({ id: row._id, messageId: row.messageId, text: row.text, missing: row.missing }));
  },
});

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const replyHtml = (text: string) =>
  text.trim().split(/\n{2,}/).map((paragraph) => `<p>${escapeHtml(paragraph.trim()).replace(/\n/g, "<br>")}</p>`).join("");

/** Where kept emails are at their provider, for the AI to put them in order there. Ids it doesn't know are left out. */
export const whereabouts = query({
  args: { ids: v.array(v.string()) },
  handler: async (ctx, { ids }) => {
    const accountId = await me(ctx);
    const boxes = new Map((await boxesOf(ctx, accountId)).map((box) => [box._id, box]));
    return (await Promise.all(ids.slice(0, 100).map(async (id) => {
      const mailId = ctx.db.normalizeId("mailMessages", id);
      const row = mailId ? await ctx.db.get(mailId) : null;
      const box = row?.accountId === accountId ? boxes.get(row.mailboxId) : undefined;
      return row && box?.state === "active" ? [{ id, connectionId: box.connectionId, messageId: row.messageId }] : [];
    }))).flat();
  },
});

/** The inboxes Spectra can read, for a search of the accounts themselves. */
export const inboxes = query({
  args: {},
  handler: async (ctx) => (await boxesOf(ctx, await me(ctx))).filter((box) => box.state === "active").map((box) => ({ connectionId: box.connectionId, address: box.address })),
});

/** Emails were put in order at the provider: the kept copies say the same, and an open Mail page reads its list again. */
export const putInOrder = mutation({
  args: { connectionId: v.id("cloudConnections"), messageIds: v.array(v.string()), unread: v.optional(v.boolean()), left: v.optional(v.boolean()) },
  handler: async (ctx, { connectionId, messageIds, unread, left }) => {
    const accountId = await me(ctx);
    const box = (await boxesOf(ctx, accountId)).find((each) => each.connectionId === connectionId);
    if (!box) return null;
    for (const messageId of messageIds.slice(0, 100)) {
      const row = await ctx.db.query("mailMessages").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", box._id).eq("messageId", messageId)).first();
      if (row && unread !== undefined && row.unread !== unread) await ctx.db.patch(row._id, { unread });
      if (left) await dropReply(ctx, box._id, messageId);
    }
    await ctx.db.patch(box._id, { version: box.version + 1, updatedAt: Date.now() });
    return null;
  },
});

/** The person opened it: from now on it is an email they are writing, in Drafts, theirs to change and send. */
export const openReply = mutation({
  args: { id: v.id("mailReplies"), /** The original as the page has it, quoted under the answer. */ quoteHtml: v.optional(v.string()) },
  handler: async (ctx, { id, quoteHtml }) => {
    const accountId = await me(ctx);
    const row = await ctx.db.get(id);
    if (!row || row.accountId !== accountId) throw new Error("EMAIL_NOT_FOUND: That answer isn't there any more.");
    if (row.emailId && (await ctx.db.get(row.emailId))) return { emailId: row.emailId };
    const box = await ctx.db.get(row.mailboxId);
    const from = row.fromName ? `${row.fromName} <${row.fromAddress}>` : row.fromAddress;
    const emailId = await createDraft(ctx, accountId, {
      ...(box ? { connectionId: box.connectionId } : {}),
      to: [{ address: row.fromAddress, ...(row.fromName ? { name: row.fromName } : {}) }],
      subject: /^re:/i.test(row.subject) ? row.subject : `Re: ${row.subject}`,
      bodyHtml: `${replyHtml(row.text)}${box?.signature?.trim() ? `<p></p>${replyHtml(box.signature)}` : ""}`,
      replyTo: { messageId: row.messageId, mode: "reply", subject: row.subject, from, ...(quoteHtml ? { quoteHtml } : {}) },
      origin: "ai",
    });
    await ctx.db.patch(id, { state: "opened", emailId });
    return { emailId };
  },
});

export const dismissReply = mutation({
  args: { id: v.id("mailReplies") },
  handler: async (ctx, { id }) => {
    const accountId = await me(ctx);
    const row = await ctx.db.get(id);
    if (row?.accountId === accountId && row.state === "ready") await ctx.db.patch(id, { state: "dismissed" });
    return null;
  },
});

/**
 * What Spectra may do with their email by itself, as they said when they
 * connected it or in Mail's settings. Sending and deleting are not here: there
 * is nothing to switch on for those, each one is always their own press.
 */
export const setAlone = mutation({
  args: { /** One inbox, or every one. */ mailboxId: v.optional(v.id("mailboxes")), on: v.optional(v.boolean()), sorting: v.optional(v.boolean()), replies: v.optional(v.boolean()) },
  handler: async (ctx, { mailboxId, on, sorting, replies }) => {
    const accountId = await me(ctx);
    const now = Date.now();
    for (const box of await boxesOf(ctx, accountId)) {
      if (mailboxId && box._id !== mailboxId) continue;
      if (sorting !== undefined) await setBoxSorting(ctx, box, sorting, now);
      const next = { ...(on === undefined ? {} : { alone: on }), ...(replies === undefined ? {} : { replies }), askedAt: box.askedAt ?? now, updatedAt: now };
      await ctx.db.patch(box._id, next);
      const after = (await ctx.db.get(box._id))!;
      if (!worksAlone(after) || !after.replies) await dropReplies(ctx, box._id);
      if (worksAlone(after) && !worksAlone(box)) await noteNews(ctx, accountId, "mail");
    }
    return null;
  },
});
