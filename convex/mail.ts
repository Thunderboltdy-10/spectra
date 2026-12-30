import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery, query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { noteLooking } from "./backgroundWork";
import { getAuthenticatedAccount } from "./identityShared";
import { abilityStates, CONNECTION_PALETTE } from "./connectionsShared";
import { raiseNeedsYou, settleNeedsYou } from "./needsYou";
import { connectionUsed, storeChannelRow } from "./providerChannelsShared";
import { withoutElements, withoutTags } from "../shared/markup";
import { SORT_BACKLOG } from "../src/features/spectra/mail/sorting";
import { dropKept, queueKeep } from "./mailStore";
import { dropReplies } from "./mailRepliesShared";

/*
 * Mail (docs/workspace/05-mail.md). Spectra is not a mail server: received
 * mail is read by the browser straight from the provider and never stored.
 * What lives here is small: one mailbox row per account with mail on (its
 * unread count and a version the provider's pings bump), the emails written
 * in Spectra with their sending state, and, only while inbox sorting is on,
 * a 30-day digest of the emails it sorted.
 *
 * Sending: Send waits ten seconds (the Undo in the toast), Schedule waits for
 * its time; either way Convex's scheduler runs `dispatch`, which hands the
 * email to the app (cloudSync.send, job "mailSend") to send through Outlook
 * or Gmail. A provider's refusal is tried again after 1, 4 and 10 minutes,
 * then the email is Couldn't send with a Needs you row. A lost permission
 * fails at once.
 */

const DAY = 86_400_000;
/** The Undo window after Send. */
export const UNDO_MS = 10_000;
/** An email being edited at its time waits for this much quiet… */
export const QUIET_MS = 60_000;
/** …but no longer than this past its time. */
export const WAIT_AT_MOST_MS = 10 * 60_000;
/** Tries after the first, and how long after each failure. */
export const RETRY_AFTER_MS = [60_000, 4 * 60_000, 10 * 60_000] as const;
export const SENT_KEEP_MS = 30 * DAY;
export const DIGEST_KEEP_MS = 30 * DAY;
/** Above this many recipients, Send asks once. */
export const ASK_ABOVE = 50;
/** Attachments over this in total are offered as links instead (05). */
export const ATTACHMENT_LIMIT_BYTES = 20 * 1024 * 1024;
const BOXES_PER_ACCOUNT = 20;
const LIST_PAGE = 60;
const MAX_RECIPIENTS = 1_000;
const MAX_BODY = 400_000;
const MAX_ATTACHMENTS = 20;
const DIGEST_PAGE = 300;

/** Failures that trying again can't fix: the person has to reconnect or change something. */
const FINAL = ["CONNECTION_REVOKED", "NO_ACCESS", "RECONNECT", "MAIL_REFUSED", "MAIL_SETUP", "SEND_UNCERTAIN", "NO_ACCOUNT"];

const recipient = v.object({ address: v.string(), name: v.optional(v.string()) });
const replyTo = v.object({
  messageId: v.string(),
  mode: v.union(v.literal("reply"), v.literal("replyAll"), v.literal("forward")),
  subject: v.string(),
  from: v.optional(v.string()),
  quoteHtml: v.optional(v.string()),
});

type Ctx = QueryCtx | MutationCtx;
type Recipient = { address: string; name?: string };

async function me(ctx: Ctx) {
  const account = await getAuthenticatedAccount(ctx);
  if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return account._id;
}

async function maybeMe(ctx: Ctx) {
  if (!(await ctx.auth.getUserIdentity())) return null;
  return (await getAuthenticatedAccount(ctx).catch(() => null))?._id ?? null;
}

async function ownEnvelope(ctx: Ctx, id: Id<"emailEnvelopes">) {
  const accountId = await me(ctx);
  const row = await ctx.db.get(id);
  if (!row || row.accountId !== accountId) throw new Error("EMAIL_NOT_FOUND: This email isn't in Spectra any more.");
  return row;
}

async function ownBox(ctx: Ctx, id: Id<"mailboxes">) {
  const accountId = await me(ctx);
  const row = await ctx.db.get(id);
  if (!row || row.accountId !== accountId) throw new Error("MAILBOX_NOT_FOUND");
  return row;
}

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

/** Addresses as typed, cleaned: trimmed, lower-cased domain, no repeats, only real-looking addresses. */
export function cleanRecipients(list: readonly Recipient[]): Recipient[] {
  const seen = new Set<string>();
  const out: Recipient[] = [];
  for (const entry of list.slice(0, MAX_RECIPIENTS)) {
    const address = entry.address.trim();
    if (!ADDRESS.test(address)) continue;
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const name = entry.name?.trim().slice(0, 120);
    out.push(name ? { address, name } : { address });
  }
  return out;
}

/** The words of an email body, for previews and the plain-text copy. */
export function plainOfHtml(html: string) {
  return withoutTags(withoutElements(html, ["style", "script"])
    .replace(/<br\s{0,9}\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, "\n"))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const recipientCount = (row: Pick<Doc<"emailEnvelopes">, "to" | "cc" | "bcc">) => row.to.length + row.cc.length + row.bcc.length;

/** Google's reading permission (src/lib/connectors/google/api.ts, GMAIL_READ_SCOPE). */
const GMAIL_READ = "https://www.googleapis.com/auth/gmail.modify";

/** Can this connection send mail? Gmail sends with its send-only permission; Outlook reads too. */
function canSend(connection: Doc<"cloudConnections"> | null): connection is Doc<"cloudConnections"> {
  return Boolean(connection && connection.state === "active" && connection.provider !== "notion" && abilityStates(connection).mail === "on");
}

/* ------------------------------------------------------------- Mailboxes */

/** When sorting started for a box; one switched on before this was kept counts from the box's start. */
const sortingSince = (box: Doc<"mailboxes">) => box.sortingSince ?? box.createdAt;

function boxWire(box: Doc<"mailboxes">, connection: Doc<"cloudConnections"> | null) {
  return {
    id: box._id,
    connectionId: box.connectionId,
    provider: box.provider,
    address: box.address,
    nickname: connection?.nickname ?? connection?.label ?? box.address,
    colour: connection?.colour ?? CONNECTION_PALETTE[0],
    state: box.state,
    unread: box.unread,
    version: box.version,
    signature: box.signature ?? "",
    isDefault: box.isDefault === true,
    sorting: box.sorting === true,
    sortingSince: box.sorting === true ? sortingSince(box) : null,
    replies: box.replies === true,
    alone: box.alone !== false,
    /** They have said what Spectra may do with it. An inbox sorted before this was asked has answered. */
    asked: box.askedAt !== undefined || box.sorting === true,
    kept: box.keep !== false,
  };
}

export type MailboxWire = ReturnType<typeof boxWire>;

/** Every mailbox the person has, the default first. */
export const boxes = query({
  args: {},
  handler: async (ctx) => {
    const accountId = await maybeMe(ctx);
    if (!accountId) return [];
    const rows = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(BOXES_PER_ACCOUNT);
    const wired = await Promise.all(rows.map(async (row) => boxWire(row, await ctx.db.get(row.connectionId))));
    return wired.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.nickname.localeCompare(b.nickname));
  },
});

/** The rail's number: unread in every inbox Spectra can read. */
export const unread = query({
  args: {},
  handler: async (ctx) => {
    const accountId = await maybeMe(ctx);
    if (!accountId) return { unread: 0, boxes: 0 };
    const rows = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(BOXES_PER_ACCOUNT);
    return { unread: rows.reduce((sum, row) => sum + (row.state === "active" ? row.unread : 0), 0), boxes: rows.length };
  },
});

/**
 * The Mail page opening: a mailbox for every account with mail on, none for
 * the rest. Writes only what changed, so opening Mail again costs nothing.
 */
export const checkOnOpen = mutation({
  args: {},
  handler: async (ctx) => {
    const accountId = await me(ctx);
    const at = Date.now();
    const connections = await ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(40);
    const rows = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(BOXES_PER_ACCOUNT);
    const byConnection = new Map(rows.map((row) => [row.connectionId, row]));
    let created = 0;
    let removed = 0;
    for (const connection of connections) {
      if (connection.provider === "notion") continue;
      const mail = abilityStates(connection).mail;
      const row = byConnection.get(connection._id);
      byConnection.delete(connection._id);
      if (connection.state !== "active" || mail !== "on") {
        if (row) {
          await dropMailbox(ctx, row);
          removed += 1;
        }
        continue;
      }
      // Gmail reads once Google granted it (05, "Stage B"); before that it sends only.
      const state = connection.provider === "google" && !connection.scopes?.includes(GMAIL_READ) ? "send_only" as const : "active" as const;
      const address = connection.email ?? connection.label;
      if (!row) {
        await ctx.db.insert("mailboxes", {
          accountId, connectionId: connection._id, provider: connection.provider, address, state,
          unread: 0, version: 0, isDefault: rows.length + created === 0, createdAt: at, updatedAt: at,
        });
        created += 1;
        // Outlook tells Spectra when its inbox moves; the watch is made with the drive's.
        if (connection.provider === "microsoft")
          await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: { kind: "channel", connectionId: connection._id, provider: "microsoft" } });
      } else {
        if (row.state !== state || row.address !== address) await ctx.db.patch(row._id, { state, address, updatedAt: at });
        await connectionUsed(ctx, connection, at);
      }
    }
    // A mailbox whose connection is gone.
    for (const row of byConnection.values()) {
      await dropMailbox(ctx, row);
      removed += 1;
    }
    // Exactly one default while any is left.
    const left = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(BOXES_PER_ACCOUNT);
    if (left.length && !left.some((row) => row.isDefault)) await ctx.db.patch(left[0]!._id, { isDefault: true, updatedAt: at });
    await noteLooking(ctx, accountId);
    // Opening Mail catches the kept copy up, where no ping came (local, or a lapsed watch).
    for (const row of left) await queueKeep(ctx, row, at);
    return { created, removed };
  },
});

/** What the provider says is unread in the inbox, kept for the rail. Writes only when it moved. */
export const noteUnread = mutation({
  args: { mailboxId: v.id("mailboxes"), unread: v.number() },
  handler: async (ctx, { mailboxId, unread }) => {
    const box = await ownBox(ctx, mailboxId);
    const count = Math.max(0, Math.min(999_999, Math.round(unread)));
    if (box.unread !== count) await ctx.db.patch(box._id, { unread: count, updatedAt: Date.now() });
  },
});

/** Mail settings: an account's signature, which account sends by default, and inbox sorting. */
export const setMailbox = mutation({
  args: { mailboxId: v.id("mailboxes"), signature: v.optional(v.string()), isDefault: v.optional(v.literal(true)) },
  handler: async (ctx, { mailboxId, signature, isDefault }) => {
    const box = await ownBox(ctx, mailboxId);
    const at = Date.now();
    if (signature !== undefined) await ctx.db.patch(box._id, { signature: signature.slice(0, 2_000), updatedAt: at });
    if (isDefault) {
      const rows = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", box.accountId)).take(BOXES_PER_ACCOUNT);
      for (const row of rows) if (Boolean(row.isDefault) !== (row._id === box._id)) await ctx.db.patch(row._id, { isDefault: row._id === box._id, updatedAt: at });
    }
  },
});

export const setSorting = mutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }) => {
    const accountId = await me(ctx);
    const rows = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(BOXES_PER_ACCOUNT);
    const at = Date.now();
    for (const row of rows) await setBoxSorting(ctx, row, on, at);
  },
});

/** From now on only what arrives is sorted, with the newest few already there (SORT_BACKLOG). Without sorting there is no digest. */
export async function setBoxSorting(ctx: MutationCtx, box: Doc<"mailboxes">, on: boolean, at: number) {
  if (Boolean(box.sorting) !== on) await ctx.db.patch(box._id, { sorting: on, sortingSince: on ? at : undefined, updatedAt: at });
  if (!on) await dropDigests(ctx, box._id);
}

async function dropDigests(ctx: MutationCtx, mailboxId: Id<"mailboxes">) {
  const rows = await ctx.db.query("mailDigest").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", mailboxId)).take(DIGEST_PAGE);
  for (const row of rows) await ctx.db.delete(row._id);
  if (rows.length === DIGEST_PAGE) await ctx.scheduler.runAfter(0, internal.mail.dropDigestPage, { mailboxId });
}

export const dropDigestPage = internalMutation({
  args: { mailboxId: v.id("mailboxes") },
  handler: async (ctx, { mailboxId }) => dropDigests(ctx, mailboxId),
});

/**
 * An account switched off for mail (or gone): its mailbox and digest go; its
 * drafts and scheduled emails stay as drafts, waiting for another account.
 */
async function dropMailbox(ctx: MutationCtx, box: Doc<"mailboxes">) {
  await dropDigests(ctx, box._id);
  await dropReplies(ctx, box._id);
  await dropKept(ctx, box._id);
  await ctx.db.delete(box._id);
  for (const state of ["draft", "scheduled", "failed"] as const) {
    const rows = await ctx.db.query("emailEnvelopes")
      .withIndex("by_account_state_updated", (q) => q.eq("accountId", box.accountId).eq("state", state))
      .take(200);
    for (const row of rows) {
      if (row.connectionId !== box.connectionId) continue;
      if (row.jobId) await ctx.scheduler.cancel(row.jobId).catch(() => undefined);
      await ctx.db.patch(row._id, { connectionId: undefined, state: "draft", jobId: undefined, sendAt: undefined, updatedAt: Date.now() });
    }
  }
}

/** Mail switched off on a connection (cloudConnections.setAbility). */
export async function dropMailboxesOf(ctx: MutationCtx, connectionId: Id<"cloudConnections">) {
  const rows = await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(4);
  for (const row of rows) await dropMailbox(ctx, row);
}

/** A gathered batch of the provider's pings for one account's inbox: one write, however many emails came. */
export async function bumpMailbox(ctx: MutationCtx, connectionId: Id<"cloudConnections">, at: number) {
  const row = await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first();
  if (!row) return false;
  // A ping is news: a read that had given up tries again.
  await ctx.db.patch(row._id, { version: row.version + 1, lastPingAt: at, updatedAt: at });
  await queueKeep(ctx, row, at);
  return true;
}

/* ---------------------------------------------------------------- Emails */

function envelopeWire(row: Doc<"emailEnvelopes">) {
  return {
    id: row._id,
    connectionId: row.connectionId,
    to: row.to,
    cc: row.cc,
    bcc: row.bcc,
    subject: row.subject,
    preview: plainOfHtml(row.bodyHtml).slice(0, 160),
    attachments: row.attachments,
    replyTo: row.replyTo ? { messageId: row.replyTo.messageId, mode: row.replyTo.mode, subject: row.replyTo.subject, from: row.replyTo.from } : undefined,
    state: row.state,
    sendAt: row.sendAt,
    sentAt: row.sentAt,
    attempts: row.attempts,
    lastError: row.lastError,
    editingAt: row.editingAt,
    origin: row.origin ?? "person",
    updatedAt: row.updatedAt,
  };
}

export type EnvelopeWire = ReturnType<typeof envelopeWire>;

const FOLDER_STATES = {
  drafts: ["draft", "failed"],
  scheduled: ["scheduled", "sending"],
  sent: ["sent"],
} as const;

/** Spectra's own folders: Drafts (with what couldn't be sent), Scheduled (and sending), Sent from Spectra. */
export const envelopes = query({
  args: { folder: v.union(v.literal("drafts"), v.literal("scheduled"), v.literal("sent")) },
  handler: async (ctx, { folder }) => {
    const accountId = await maybeMe(ctx);
    if (!accountId) return [];
    const lists = await Promise.all(FOLDER_STATES[folder].map((state) =>
      ctx.db.query("emailEnvelopes")
        .withIndex("by_account_state_updated", (q) => q.eq("accountId", accountId).eq("state", state))
        .order("desc")
        .take(LIST_PAGE)));
    const rows = lists.flat();
    const at = (row: Doc<"emailEnvelopes">) => folder === "scheduled" ? -(row.sendAt ?? row.updatedAt) : folder === "sent" ? row.sentAt ?? row.updatedAt : row.updatedAt;
    return rows.sort((a, b) => at(b) - at(a)).slice(0, LIST_PAGE).map(envelopeWire);
  },
});

/** How many are in Drafts and Scheduled, for the sidebar. */
export const folderCounts = query({
  args: {},
  handler: async (ctx) => {
    const accountId = await maybeMe(ctx);
    if (!accountId) return { drafts: 0, scheduled: 0, failed: 0 };
    const count = async (state: Doc<"emailEnvelopes">["state"]) =>
      (await ctx.db.query("emailEnvelopes").withIndex("by_account_state_updated", (q) => q.eq("accountId", accountId).eq("state", state)).take(100)).length;
    const [draft, failed, scheduled, sending] = await Promise.all([count("draft"), count("failed"), count("scheduled"), count("sending")]);
    return { drafts: draft + failed, scheduled: scheduled + sending, failed };
  },
});

/** One email, whole, for the compose pane. */
export const envelope = query({
  args: { id: v.id("emailEnvelopes") },
  handler: async (ctx, { id }) => {
    const accountId = await maybeMe(ctx);
    const row = accountId ? await ctx.db.get(id) : null;
    if (!row || row.accountId !== accountId) return null;
    return { ...envelopeWire(row), bodyHtml: row.bodyHtml, quoteHtml: row.replyTo?.quoteHtml };
  },
});

const draftFields = {
  connectionId: v.optional(v.id("cloudConnections")),
  to: v.optional(v.array(recipient)),
  cc: v.optional(v.array(recipient)),
  bcc: v.optional(v.array(recipient)),
  subject: v.optional(v.string()),
  bodyHtml: v.optional(v.string()),
  attachments: v.optional(v.array(v.object({ workId: v.id("spectraArtifacts"), title: v.string() }))),
};

async function checkAttachments(ctx: MutationCtx, accountId: Id<"accounts">, list: { workId: Id<"spectraArtifacts">; title: string }[]) {
  const out: { workId: Id<"spectraArtifacts">; title: string }[] = [];
  for (const entry of list.slice(0, MAX_ATTACHMENTS)) {
    const work = await ctx.db.get(entry.workId);
    if (!work || work.ownerAccountId !== accountId) continue;
    if (out.some((kept) => kept.workId === entry.workId)) continue;
    out.push({ workId: entry.workId, title: (work.title?.trim() || entry.title).slice(0, 200) });
  }
  return out;
}

async function checkConnection(ctx: MutationCtx, accountId: Id<"accounts">, connectionId: Id<"cloudConnections"> | undefined) {
  if (!connectionId) return undefined;
  const connection = await ctx.db.get(connectionId);
  if (!connection || connection.accountId !== accountId) throw new Error("MAIL_ACCOUNT_NOT_FOUND: That account isn't connected any more.");
  return connectionId;
}

/** The account a new email is sent from: the default mailbox, else any. */
async function defaultConnection(ctx: MutationCtx, accountId: Id<"accounts">) {
  const rows = await ctx.db.query("mailboxes").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(BOXES_PER_ACCOUNT);
  return (rows.find((row) => row.isDefault) ?? rows[0])?.connectionId;
}

/** Writes a new email, as the person or for the AI. */
export async function createDraft(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  input: {
    connectionId?: Id<"cloudConnections">; to?: Recipient[]; cc?: Recipient[]; bcc?: Recipient[]; subject?: string; bodyHtml?: string;
    attachments?: { workId: Id<"spectraArtifacts">; title: string }[]; replyTo?: Doc<"emailEnvelopes">["replyTo"]; origin?: "person" | "ai";
  },
) {
  const at = Date.now();
  const connectionId = (await checkConnection(ctx, accountId, input.connectionId)) ?? (await defaultConnection(ctx, accountId));
  return ctx.db.insert("emailEnvelopes", {
    accountId,
    ...(connectionId ? { connectionId } : {}),
    to: cleanRecipients(input.to ?? []),
    cc: cleanRecipients(input.cc ?? []),
    bcc: cleanRecipients(input.bcc ?? []),
    subject: (input.subject ?? "").slice(0, 500),
    bodyHtml: (input.bodyHtml ?? "").slice(0, MAX_BODY),
    attachments: await checkAttachments(ctx, accountId, input.attachments ?? []),
    ...(input.replyTo ? { replyTo: { ...input.replyTo, quoteHtml: input.replyTo.quoteHtml?.slice(0, MAX_BODY) } } : {}),
    state: "draft",
    attempts: 0,
    origin: input.origin ?? "person",
    createdAt: at,
    updatedAt: at,
  });
}

/** A new email, empty or started: Compose, Reply, Forward, "Email it" on an artifact. */
export const createEmail = mutation({
  args: { ...draftFields, replyTo: v.optional(replyTo), origin: v.optional(v.literal("ai")) },
  handler: async (ctx, args) => {
    const accountId = await me(ctx);
    return createDraft(ctx, accountId, args);
  },
});

/** An email the AI made ready again, before the person touched it: the same draft, with the new words. */
export async function rewriteDraft(ctx: MutationCtx, row: Doc<"emailEnvelopes">, input: Parameters<typeof createDraft>[2]) {
  const to = [input.to, input.cc, input.bcc].map((list) => cleanRecipients(list ?? []));
  const said = (lists: Recipient[][]) => JSON.stringify(lists.map((list) => list.map((one) => one.address.toLowerCase()).sort()));
  if (row.state !== "draft" || row.editingAt || said(to) !== said([row.to, row.cc, row.bcc])) return false;
  await ctx.db.patch(row._id, {
    subject: (input.subject ?? "").slice(0, 500),
    bodyHtml: (input.bodyHtml ?? "").slice(0, MAX_BODY),
    attachments: await checkAttachments(ctx, row.accountId, input.attachments ?? []),
    updatedAt: Date.now(),
  });
  return true;
}

/**
 * The AI's Send, once the person pressed it on the card that showed who it
 * goes to and what it says, with the same ten seconds to undo, or at the time
 * asked. `draft` is the email as it waited in Drafts: what it says now goes,
 * so words the person changed there are kept, and one they sent or deleted
 * themselves is left as it is.
 */
export const sendNew = mutation({
  args: { ...draftFields, sendAt: v.optional(v.number()), draft: v.optional(v.id("emailEnvelopes")) },
  handler: async (ctx, { sendAt, draft, ...input }) => {
    const accountId = await me(ctx);
    const held = draft ? await ctx.db.get(draft) : null;
    if (draft && held?.accountId !== accountId) throw new Error("EMAIL_DRAFT_GONE: The draft was deleted, so nothing was sent.");
    if (held && held.state !== "draft") return { id: held._id, status: held.state };
    const id = held?._id ?? (await createDraft(ctx, accountId, { ...input, origin: "ai" }));
    const row = await ctx.db.get(id);
    if (!row) throw new Error("EMAIL_NOT_FOUND");
    // The approval card already showed every recipient.
    const queued = await queue(ctx, row, sendAt, true);
    return { id, ...queued };
  },
});

/**
 * The compose pane saving as the person writes. A scheduled email stays
 * scheduled (and its send waits while it is being written); one that
 * couldn't be sent becomes a draft again.
 */
export const saveDraft = mutation({
  args: { id: v.id("emailEnvelopes"), ...draftFields },
  handler: async (ctx, { id, ...input }) => {
    const row = await ownEnvelope(ctx, id);
    if (row.state === "sent") throw new Error("EMAIL_ALREADY_SENT: This email has been sent.");
    if (row.state === "sending" && row.attempts > 0) throw new Error("EMAIL_SENDING: This email is on its way.");
    const at = Date.now();
    const patch: Partial<Doc<"emailEnvelopes">> = { editingAt: at, updatedAt: at };
    if (input.connectionId !== undefined) patch.connectionId = await checkConnection(ctx, row.accountId, input.connectionId);
    if (input.to) patch.to = cleanRecipients(input.to);
    if (input.cc) patch.cc = cleanRecipients(input.cc);
    if (input.bcc) patch.bcc = cleanRecipients(input.bcc);
    if (input.subject !== undefined) patch.subject = input.subject.slice(0, 500);
    if (input.bodyHtml !== undefined) patch.bodyHtml = input.bodyHtml.slice(0, MAX_BODY);
    if (input.attachments) patch.attachments = await checkAttachments(ctx, row.accountId, input.attachments);
    if (row.state === "failed") {
      patch.state = "draft";
      patch.lastError = undefined;
      patch.attempts = 0;
      await settleNeedsYou(ctx, row.accountId, `email:${row._id}`);
    }
    await ctx.db.patch(row._id, patch);
  },
});

/** Puts an email on its way: now (after the Undo window) or at a time. */
async function queue(ctx: MutationCtx, row: Doc<"emailEnvelopes">, sendAt: number | undefined, confirmMany: boolean) {
  const at = Date.now();
  if (!row.to.length && !row.cc.length && !row.bcc.length) throw new Error("EMAIL_NO_RECIPIENTS: Add who it's to.");
  const connection = row.connectionId ? await ctx.db.get(row.connectionId) : null;
  if (!canSend(connection)) throw new Error("MAIL_ACCOUNT_NEEDED: Choose an account to send from.");
  const count = recipientCount(row);
  if (count > ASK_ABOVE && !confirmMany) return { status: "confirm" as const, count };
  if (row.jobId) await ctx.scheduler.cancel(row.jobId).catch(() => undefined);
  const scheduled = sendAt !== undefined && sendAt > at + 30_000;
  const when = scheduled ? sendAt : at + UNDO_MS;
  const jobId = await ctx.scheduler.runAt(when, internal.mail.dispatch, { id: row._id });
  await ctx.db.patch(row._id, {
    state: scheduled ? "scheduled" : "sending",
    sendAt: when,
    jobId,
    attempts: 0,
    lastError: undefined,
    editingAt: undefined,
    updatedAt: at,
  });
  await settleNeedsYou(ctx, row.accountId, `email:${row._id}`);
  return { status: scheduled ? "scheduled" as const : "sending" as const, sendAt: when, undoUntil: scheduled ? undefined : when };
}

/** Send (with the ten-second Undo) or Schedule. Above 50 recipients it answers "confirm" first. */
export const send = mutation({
  args: { id: v.id("emailEnvelopes"), sendAt: v.optional(v.number()), confirmMany: v.optional(v.boolean()) },
  handler: async (ctx, { id, sendAt, confirmMany }) => {
    const row = await ownEnvelope(ctx, id);
    if (row.state === "sent") throw new Error("EMAIL_ALREADY_SENT: This email has been sent.");
    if (row.state === "sending" && row.attempts > 0) throw new Error("EMAIL_SENDING: This email is on its way.");
    return queue(ctx, row, sendAt, confirmMany === true);
  },
});

/** Undo after Send, or Unschedule: back to a draft, if it hasn't gone yet. */
export const unsend = mutation({
  args: { id: v.id("emailEnvelopes") },
  handler: async (ctx, { id }) => {
    const row = await ownEnvelope(ctx, id);
    if (row.state !== "scheduled" && row.state !== "sending") return { status: row.state };
    if (row.attempts > 0) throw new Error("EMAIL_SENDING: Too late to undo: it's on its way.");
    if (row.jobId) await ctx.scheduler.cancel(row.jobId).catch(() => undefined);
    await ctx.db.patch(row._id, { state: "draft", jobId: undefined, sendAt: undefined, updatedAt: Date.now() });
    return { status: "draft" as const };
  },
});

/** Deletes an email written in Spectra (never one in the account's own folders). */
export const remove = mutation({
  args: { id: v.id("emailEnvelopes") },
  handler: async (ctx, { id }) => {
    const row = await ownEnvelope(ctx, id);
    if (row.state === "sending" && row.attempts > 0) throw new Error("EMAIL_SENDING: This email is on its way.");
    if (row.jobId) await ctx.scheduler.cancel(row.jobId).catch(() => undefined);
    await settleNeedsYou(ctx, row.accountId, `email:${row._id}`);
    await ctx.db.delete(row._id);
  },
});

/** Try again, from Mail or Needs you: sends now, with the Undo window. */
export async function retryEmail(ctx: MutationCtx, accountId: Id<"accounts">, causeKey: string) {
  const id = ctx.db.normalizeId("emailEnvelopes", causeKey.slice("email:".length));
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.accountId !== accountId || row.state !== "failed") return false;
  await queue(ctx, row, undefined, true);
  return true;
}

export const retry = mutation({
  args: { id: v.id("emailEnvelopes") },
  handler: async (ctx, { id }) => {
    const row = await ownEnvelope(ctx, id);
    if (row.state !== "failed") return { status: row.state };
    return queue(ctx, row, undefined, true);
  },
});

/* --------------------------------------------------------------- Sending */

/**
 * The email's time has come. It waits while it is being written, then goes
 * to the app to be sent through its account. A lost permission fails now.
 */
export const dispatch = internalMutation({
  args: { id: v.id("emailEnvelopes") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row || (row.state !== "scheduled" && row.state !== "sending")) return { status: "skipped" as const };
    const at = Date.now();
    const due = row.sendAt ?? at;
    if (row.editingAt && at - row.editingAt < QUIET_MS && at - due < WAIT_AT_MOST_MS) {
      const jobId = await ctx.scheduler.runAt(row.editingAt + QUIET_MS, internal.mail.dispatch, { id });
      await ctx.db.patch(id, { jobId, updatedAt: at });
      return { status: "waiting" as const };
    }
    const connection = row.connectionId ? await ctx.db.get(row.connectionId) : null;
    if (!canSend(connection)) {
      await fail(ctx, row, connection ? "RECONNECT" : "NO_ACCOUNT");
      return { status: "failed" as const };
    }
    await ctx.db.patch(id, { state: "sending", attempts: row.attempts + 1, jobId: undefined, updatedAt: at });
    await ctx.scheduler.runAfter(0, internal.cloudSync.send, {
      job: { kind: "mailSend", envelopeId: id, connectionId: connection._id, provider: connection.provider },
    });
    return { status: "sending" as const };
  },
});

const FAIL_WORDS: Record<string, string> = {
  RECONNECT: "The account lost its permission to send. Reconnect it, then try again.",
  CONNECTION_REVOKED: "The account lost its permission to send. Reconnect it, then try again.",
  NO_ACCESS: "The account lost its permission to send. Reconnect it, then try again.",
  NO_ACCOUNT: "The account it was sent from isn't connected any more. Choose another account.",
  SEND_UNCERTAIN: "Spectra couldn't tell whether it went. Check the account's Sent folder before trying again.",
};

async function fail(ctx: MutationCtx, row: Doc<"emailEnvelopes">, code: string, reason?: string) {
  const at = Date.now();
  const words = FAIL_WORDS[code] ?? reason ?? "The mail provider refused it.";
  // The code only: what went wrong, for whoever runs Spectra, without the email's contents.
  console.warn(`[mail] ${row._id} failed: ${code}`);
  await ctx.db.patch(row._id, { state: "failed", lastError: `${code}: ${words}`.slice(0, 400), jobId: undefined, updatedAt: at });
  const subject = row.subject.trim() || "(no subject)";
  const lost = code === "RECONNECT" || code === "CONNECTION_REVOKED" || code === "NO_ACCESS";
  await raiseNeedsYou(ctx, row.accountId, `email:${row._id}`, {
    kind: "send_failed",
    title: `Couldn't send "${subject.slice(0, 80)}"`,
    detail: words,
    emailId: row._id,
    actions: lost
      ? [{ label: "Reconnect", to: "connections" }, { label: "Edit", to: "mail" }]
      : code === "NO_ACCOUNT" || code === "SEND_UNCERTAIN"
        ? [{ label: "Edit", to: "mail" }]
        : [{ label: "Try again", to: "settle", settle: "retry" }, { label: "Edit", to: "mail" }],
  });
}

/** What the app needs to send one email. */
export const forSending = internalQuery({
  args: { id: v.id("emailEnvelopes") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row) return null;
    const box = row.connectionId
      ? await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", row.connectionId!)).first()
      : null;
    const connection = row.connectionId ? await ctx.db.get(row.connectionId) : null;
    return {
      id: row._id,
      state: row.state,
      connectionId: row.connectionId,
      from: box?.address ?? connection?.email,
      to: row.to,
      cc: row.cc,
      bcc: row.bcc,
      subject: row.subject,
      bodyHtml: row.bodyHtml,
      attachments: row.attachments,
      replyTo: row.replyTo,
    };
  },
});

/** The provider took it. */
export const sendDone = internalMutation({
  args: { id: v.id("emailEnvelopes"), providerMessageId: v.optional(v.string()) },
  handler: async (ctx, { id, providerMessageId }) => {
    const row = await ctx.db.get(id);
    if (!row || row.state !== "sending") return;
    const at = Date.now();
    await ctx.db.patch(id, {
      state: "sent", sentAt: at, lastError: undefined, jobId: undefined, editingAt: undefined, updatedAt: at,
      ...(providerMessageId ? { providerMessageId: providerMessageId.slice(0, 400) } : {}),
      // The quote was only needed to send it; the account's Sent folder has the whole thread.
      ...(row.replyTo ? { replyTo: { ...row.replyTo, quoteHtml: undefined } } : {}),
    });
    await settleNeedsYou(ctx, row.accountId, `email:${row._id}`);
  },
});

/** The app couldn't send it: tried again after 1, 4 and 10 minutes, unless it can't help. */
export const sendFailed = internalMutation({
  args: { id: v.id("emailEnvelopes"), code: v.string() },
  handler: async (ctx, { id, code: raw }) => {
    const row = await ctx.db.get(id);
    if (!row || row.state !== "sending") return;
    const code = raw.split(":")[0]!.trim().slice(0, 60) || "FAILED";
    const reason = raw.includes(":") ? raw.slice(raw.indexOf(":") + 1).trim().slice(0, 300) : undefined;
    const wait = RETRY_AFTER_MS[row.attempts - 1];
    if (FINAL.includes(code) || wait === undefined) {
      await fail(ctx, row, code, reason);
      return;
    }
    const delay = code === "RATE_LIMITED" ? Math.max(wait, Number(reason) * 1000 || 0) : wait;
    const jobId = await ctx.scheduler.runAfter(delay, internal.mail.dispatch, { id });
    await ctx.db.patch(id, { jobId, lastError: raw.slice(0, 400), updatedAt: Date.now() });
  },
});

/* --------------------------------------------------- The gateway and pings */

/** The app's mailbox questions and answers (cloudGateway "mail"). */
export const channelBox = internalQuery({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const box = await ctx.db.query("mailboxes").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).first();
    if (!box) return null;
    const channels = await ctx.db.query("providerChannels").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(20);
    const channel = channels.find((row) => row.ability === "mail" && row.state === "active");
    return { id: box._id, state: box.state, channelId: channel?.channelId, channelExpiresAt: channel?.expiresAt };
  },
});

export const storeMailChannel = internalMutation({
  args: { connectionId: v.id("cloudConnections"), channelId: v.string(), expiresAt: v.number() },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return { status: "missing" as const };
    await storeChannelRow(ctx, { connection, ability: "mail", resource: "inbox", channelId: args.channelId, expiresAt: args.expiresAt });
    return { status: "stored" as const };
  },
});

/* ---------------------------------------------------------------- Sorting */

/** The lanes sorting put emails in, for the Needs you chip. */
export const lanes = query({
  args: {},
  handler: async (ctx) => {
    const accountId = await maybeMe(ctx);
    if (!accountId) return [];
    const rows = await ctx.db.query("mailDigest")
      .withIndex("by_account_lane_received", (q) => q.eq("accountId", accountId).eq("lane", "needs_you"))
      .order("desc")
      .take(DIGEST_PAGE);
    return rows.map((row) => row.messageId);
  },
});

/** Which of these emails sorting has already seen, so only new ones go to the model. */
export const sortedAlready = query({
  args: { mailboxId: v.id("mailboxes"), messageIds: v.array(v.string()) },
  handler: async (ctx, { mailboxId, messageIds }) => {
    const box = await ownBox(ctx, mailboxId);
    const seen: string[] = [];
    for (const messageId of messageIds.slice(0, 60)) {
      const row = await ctx.db.query("mailDigest").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", box._id).eq("messageId", messageId)).first();
      if (row) seen.push(messageId);
    }
    return seen;
  },
});

/** How many of the emails already there when sorting started may still be sorted. */
async function backlogLeft(ctx: Ctx, box: Doc<"mailboxes">) {
  const since = sortingSince(box);
  const taken = await ctx.db.query("mailDigest")
    .withIndex("by_mailbox_received", (q) => q.eq("mailboxId", box._id).lt("receivedAt", since))
    .take(SORT_BACKLOG);
  return Math.max(0, SORT_BACKLOG - taken.length);
}

/** The same for the background's sorting (mailWork.ts). */
export const sortingLeft = async (ctx: Ctx, box: Doc<"mailboxes">) => ({ since: sortingSince(box), left: await backlogLeft(ctx, box) });

/** What sorting may still take for this box: what arrives from `since`, and `backlogLeft` older ones. */
export const sortingWindow = query({
  args: { mailboxId: v.id("mailboxes") },
  handler: async (ctx, { mailboxId }) => {
    const box = await ownBox(ctx, mailboxId);
    return { on: box.sorting === true, since: sortingSince(box), backlogLeft: await backlogLeft(ctx, box) };
  },
});

/** Keeps what sorting decided, for 30 days; only while sorting is on. */
export const keepDigest = mutation({
  args: {
    mailboxId: v.id("mailboxes"),
    rows: v.array(v.object({
      messageId: v.string(), from: v.string(), subject: v.string(), snippet: v.string(),
      lane: v.union(v.literal("needs_you"), v.literal("other")), answer: v.optional(v.boolean()), receivedAt: v.number(),
    })),
  },
  handler: async (ctx, { mailboxId, rows }) => {
    const box = await ownBox(ctx, mailboxId);
    if (!box.sorting && !box.replies) return { kept: 0 };
    const at = Date.now();
    const since = sortingSince(box);
    let older = await backlogLeft(ctx, box);
    let kept = 0;
    for (const entry of rows.slice(0, 60)) {
      const existing = await ctx.db.query("mailDigest").withIndex("by_mailbox_message", (q) => q.eq("mailboxId", box._id).eq("messageId", entry.messageId)).first();
      if (existing) continue;
      // The inbox from before sorting started is not sorted past its newest few.
      if (entry.receivedAt < since) {
        if (older <= 0) continue;
        older -= 1;
      }
      await ctx.db.insert("mailDigest", {
        accountId: box.accountId, mailboxId: box._id, messageId: entry.messageId.slice(0, 400), from: entry.from.slice(0, 200),
        subject: entry.subject.slice(0, 300), snippet: entry.snippet.slice(0, 200), lane: entry.lane, ...(entry.answer ? { answer: true } : {}), receivedAt: entry.receivedAt,
        expiresAt: at + DIGEST_KEEP_MS,
      });
      kept += 1;
    }
    return { kept };
  },
});

/** How many emails the person sent from Spectra between two instants: for Your week. */
export const sentBetween = query({
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, { from, to }) => {
    const accountId = await maybeMe(ctx);
    if (!accountId) return 0;
    const rows = await ctx.db.query("emailEnvelopes")
      .withIndex("by_account_state_updated", (q) => q.eq("accountId", accountId).eq("state", "sent").gte("updatedAt", from))
      .take(500);
    return rows.filter((row) => (row.sentAt ?? row.updatedAt) >= from && (row.sentAt ?? row.updatedAt) < to).length;
  },
});

/* ---------------------------------------------------------------- Sweeping */

/** The nightly sweeper: sent emails 30 days after sending, and digests past their time. */
export async function sweepMail(ctx: MutationCtx, now: number, limit: number) {
  const sent = await ctx.db.query("emailEnvelopes")
    .withIndex("by_state_sent", (q) => q.eq("state", "sent").lt("sentAt", now - SENT_KEEP_MS))
    .take(limit);
  for (const row of sent) await ctx.db.delete(row._id);
  const digests = await ctx.db.query("mailDigest").withIndex("by_expires", (q) => q.lt("expiresAt", now)).take(limit);
  for (const row of digests) await ctx.db.delete(row._id);
  const kept = await ctx.db.query("mailMessages").withIndex("by_expires", (q) => q.lt("expiresAt", now)).take(limit);
  for (const row of kept) await ctx.db.delete(row._id);
  const replies = await ctx.db.query("mailReplies").withIndex("by_expires", (q) => q.lt("expiresAt", now)).take(limit);
  for (const row of replies) await ctx.db.delete(row._id);
  const removed: Record<string, number> = {};
  if (sent.length) removed.emailEnvelopes = sent.length;
  if (digests.length) removed.mailDigest = digests.length;
  if (kept.length) removed.mailMessages = kept.length;
  if (replies.length) removed.mailReplies = replies.length;
  return { removed, more: sent.length === limit || digests.length === limit || kept.length === limit || replies.length === limit };
}
