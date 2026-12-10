"use client";

import { MailReadError, tokenFor } from "./mail-token";
import {
  WELL_KNOWN_NAME,
  parseAddressList,
  type ListFilter,
  type MailAttachment,
  type MailFolder,
  type MailMessage,
  type MailPage,
  type MailSummary,
  type MoveTarget,
  type WellKnown,
} from "./mail-types";
import { pause, slowDownWait } from "./slow-down";

/*
 * Reading Gmail from the browser (05-mail.md, "Stage B"), as Outlook is read:
 * a short-lived token from Spectra's server, then labels, lists, bodies and
 * attachments straight from Google to this page, kept in its memory only.
 * Gmail's labels play Outlook's folders: Inbox, Starred, Sent, Drafts, All
 * mail (as Archive), Spam (as Junk), Trash, then the person's own labels.
 */

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const PAGE_SIZE = 40;
/** Messages read at once when a page of the list is filled in; Gmail counts each read against a per-second quota. */
const AT_ONCE = 8;

const SYSTEM: { label: string; well: WellKnown; name?: string }[] = [
  { label: "INBOX", well: "inbox" },
  { label: "STARRED", well: "starred" },
  { label: "SENT", well: "sentitems" },
  { label: "DRAFT", well: "drafts" },
  { label: "ALL", well: "archive", name: "All mail" },
  { label: "SPAM", well: "junkemail" },
  { label: "TRASH", well: "deleteditems" },
];

type Header = { name?: string; value?: string };
type Part = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: Header[];
  body?: { attachmentId?: string; size?: number; data?: string };
  parts?: Part[];
};
type GmailMessage = { id: string; threadId?: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: Part };
type GmailLabel = { id: string; name?: string; type?: string; labelListVisibility?: string; messagesUnread?: number; messagesTotal?: number; threadsUnread?: number };

/** Each account's address (for "Open in Gmail") and its labels' names. */
const accounts = new Map<string, { address?: string; labels: Map<string, string> }>();
const accountOf = (connectionId: string) => {
  let entry = accounts.get(connectionId);
  if (!entry) accounts.set(connectionId, (entry = { labels: new Map() }));
  return entry;
};
export function knowGmailAddress(connectionId: string, address: string) {
  accountOf(connectionId).address = address;
}

async function gmail<T>(connectionId: string, path: string, init: RequestInit = {}, retried = false, waited = false): Promise<T> {
  const token = await tokenFor(connectionId, retried);
  const response = await fetch(`${GMAIL}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) },
  });
  if (response.status === 401 && !retried) return gmail<T>(connectionId, path, init, true);
  if (response.status === 429 && !waited) {
    await pause(slowDownWait(response));
    return gmail<T>(connectionId, path, init, retried, true);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    const words =
      response.status === 403
        ? "Spectra can't read this Gmail. Reconnect it with Mail ticked."
        : response.status === 404
          ? "That email isn't there any more."
          : response.status === 429
            ? "Gmail asked Spectra to slow down. Try again in a minute."
            : (body.error?.message ?? "Gmail didn't answer. Try again.");
    throw new MailReadError(words, response.status);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json().catch(() => undefined)) as T;
}

/** Runs the work a few at a time, keeping the order. */
async function inTurn<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        out[index] = await work(items[index]!);
      }
    }),
  );
  return out;
}

const standardBase64 = (data: string) => {
  const plain = data.replace(/-/g, "+").replace(/_/g, "/");
  return plain + "===".slice((plain.length + 3) % 4);
};

function bytesOf(data: string) {
  const binary = atob(standardBase64(data));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function textOf(data: string, charset: string | undefined) {
  const bytes = bytesOf(data);
  try {
    return new TextDecoder(charset || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** Gmail's snippets arrive with HTML entities. */
export const decodeEntities = (text: string) =>
  text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const value = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) ? String.fromCodePoint(value) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });

const header = (part: Part | undefined, name: string) => part?.headers?.find((entry) => entry.name?.toLowerCase() === name.toLowerCase())?.value;

const CATEGORY_NOT_PEOPLE = new Set(["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_UPDATES", "CATEGORY_FORUMS"]);

function summary(connectionId: string, message: GmailMessage): MailSummary {
  const labels = new Set(message.labelIds ?? []);
  const names = accountOf(connectionId).labels;
  const own = [...labels].map((id) => names.get(id)).filter((name): name is string => Boolean(name));
  const address = accountOf(connectionId).address;
  const from = parseAddressList(header(message.payload, "From"))[0] ?? null;
  return {
    id: message.id,
    connectionId,
    ...(message.threadId ? { threadId: message.threadId } : {}),
    subject: decodeEntities(header(message.payload, "Subject")?.trim() ?? "") || "(no subject)",
    from,
    to: parseAddressList(header(message.payload, "To")),
    receivedAt: Number(message.internalDate) || Date.parse(header(message.payload, "Date") ?? "") || 0,
    snippet: decodeEntities(message.snippet ?? "").replace(/\s+/g, " ").trim().slice(0, 220),
    unread: labels.has("UNREAD"),
    // A list reads headers only; a "mixed" email is one that carries files.
    attachments: message.payload?.mimeType === "multipart/mixed" || Boolean(message.payload?.parts?.some((part) => part.filename)),
    flagged: labels.has("STARRED"),
    focused: ![...labels].some((label) => CATEGORY_NOT_PEOPLE.has(label)),
    ...(own.length ? { labels: own.slice(0, 6) } : {}),
    webLink: `https://mail.google.com/mail/${address ? `?authuser=${encodeURIComponent(address)}` : "u/0/"}#all/${message.threadId ?? message.id}`,
  };
}

const METADATA = "format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date";

async function summaries(connectionId: string, ids: { id: string }[]) {
  const read = await inTurn(ids, (entry) => gmail<GmailMessage>(connectionId, `/messages/${encodeURIComponent(entry.id)}?${METADATA}`).catch(() => null));
  return read.filter((entry): entry is GmailMessage => entry !== null).map((entry) => summary(connectionId, entry));
}

/** The account's labels as folders: Gmail's own first, in Outlook's order, then the person's. */
export async function listFolders(connectionId: string): Promise<MailFolder[]> {
  const all = await gmail<{ labels?: GmailLabel[] }>(connectionId, "/labels");
  const names = accountOf(connectionId).labels;
  const userLabels = (all.labels ?? []).filter((label) => label.type === "user" && label.name && label.labelListVisibility !== "labelHide");
  for (const label of userLabels) names.set(label.id, label.name!);
  const counted = await inTurn([...SYSTEM.filter((entry) => entry.label !== "ALL").map((entry) => entry.label), ...userLabels.slice(0, 40).map((label) => label.id)], (id) =>
    gmail<GmailLabel>(connectionId, `/labels/${encodeURIComponent(id)}`).catch(() => null),
  );
  const count = new Map(counted.filter((label): label is GmailLabel => label !== null).map((label) => [label.id, label]));
  const system: MailFolder[] = SYSTEM.map((entry) => {
    const label = count.get(entry.label);
    // The inbox counts conversations, as Gmail itself shows it.
    const unread = entry.label === "INBOX" ? (label?.threadsUnread ?? label?.messagesUnread ?? 0) : (label?.messagesUnread ?? 0);
    return { id: entry.label, name: entry.name ?? WELL_KNOWN_NAME[entry.well], well: entry.well, unread, total: label?.messagesTotal ?? 0 };
  });
  const own = userLabels
    .map((label) => ({ id: label.id, name: label.name!, unread: count.get(label.id)?.messagesUnread ?? 0, total: count.get(label.id)?.messagesTotal ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...system, ...own];
}

const FILTER_WORDS: Record<Exclude<ListFilter, null>, string> = { unread: "is:unread", attachments: "has:attachment", flagged: "is:starred" };

/** A page of one label, newest first. */
export async function listMessages(connectionId: string, folderId: string, filter: ListFilter, next?: string | null, size = PAGE_SIZE): Promise<MailPage> {
  // Each email listed is one more read of its headers: a page is only as big as asked.
  const query = new URLSearchParams({ maxResults: String(Math.max(1, Math.min(PAGE_SIZE, size))) });
  if (folderId !== "ALL") query.append("labelIds", folderId);
  if (filter) query.set("q", FILTER_WORDS[filter]);
  if (next) query.set("pageToken", next);
  // Trash and Spam list only when asked for by name.
  if (folderId === "TRASH" || folderId === "SPAM") query.set("includeSpamTrash", "true");
  const page = await gmail<{ messages?: { id: string }[]; nextPageToken?: string }>(connectionId, `/messages?${query}`);
  return { items: await summaries(connectionId, page.messages ?? []), next: page.nextPageToken ?? null };
}

/** Gmail's own search across the whole mailbox, in its own words ("from:ana has:attachment" works too). */
export async function searchMessages(connectionId: string, words: string): Promise<MailSummary[]> {
  const clean = words.trim();
  if (!clean) return [];
  const page = await gmail<{ messages?: { id: string }[] }>(connectionId, `/messages?${new URLSearchParams({ q: clean, maxResults: "25" })}`);
  return (await summaries(connectionId, page.messages ?? [])).sort((a, b) => b.receivedAt - a.receivedAt);
}

function leaves(part: Part | undefined, out: Part[] = []) {
  if (!part) return out;
  if (part.parts?.length) for (const child of part.parts) leaves(child, out);
  else out.push(part);
  return out;
}

const charsetOf = (part: Part) => /charset="?([^";\s]+)"?/i.exec(header(part, "Content-Type") ?? "")?.[1];
const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One email, whole: its HTML, who it went to, its files, and the pictures sent inside it. */
export async function readMessage(connectionId: string, id: string): Promise<MailMessage> {
  const message = await gmail<GmailMessage>(connectionId, `/messages/${encodeURIComponent(id)}?format=full`);
  const all = leaves(message.payload);
  const isFile = (part: Part) => Boolean(part.filename) || /^attachment/i.test(header(part, "Content-Disposition") ?? "");
  const bodies = all.filter((part) => !isFile(part) && part.body?.data);
  const htmlParts = bodies.filter((part) => part.mimeType === "text/html");
  const textParts = bodies.filter((part) => part.mimeType === "text/plain");
  const html = htmlParts.length
    ? htmlParts.map((part) => textOf(part.body!.data!, charsetOf(part))).join("<hr>")
    : textParts.length
      ? `<pre style="white-space:pre-wrap;font:inherit">${escapeText(textParts.map((part) => textOf(part.body!.data!, charsetOf(part))).join("\n\n"))}</pre>`
      : "";
  const files: MailAttachment[] = [];
  const inline: Record<string, string> = {};
  const pictures: { part: Part; key: string }[] = [];
  for (const part of all) {
    const contentId = header(part, "Content-ID")?.replace(/^<|>$/g, "");
    const type = part.mimeType || "application/octet-stream";
    const isPicture = Boolean(contentId) && type.startsWith("image/") && !/^attachment/i.test(header(part, "Content-Disposition") ?? "");
    if (isPicture && contentId) {
      pictures.push({ part, key: contentId });
      continue;
    }
    if (!isFile(part) || (!part.body?.attachmentId && !part.body?.data)) continue;
    files.push({
      id: part.body.attachmentId ?? `part:${part.partId ?? files.length}`,
      name: part.filename || "Attachment",
      type,
      size: part.body.size ?? 0,
      inline: false,
      ...(contentId ? { contentId } : {}),
    });
  }
  // Pictures sent inside the email: only those the body names, a dozen at most.
  await inTurn(
    pictures.filter((entry) => html.includes(entry.key)).slice(0, 12),
    async ({ part, key }) => {
      const data = part.body?.data ?? (part.body?.attachmentId
        ? (await gmail<{ data?: string }>(connectionId, `/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(part.body.attachmentId)}`).catch(() => null))?.data
        : undefined);
      if (data) inline[key] = `data:${part.mimeType};base64,${standardBase64(data)}`;
    },
  );
  const base = summary(connectionId, message);
  return {
    ...base,
    attachments: files.length > 0,
    cc: parseAddressList(header(message.payload, "Cc")),
    bcc: parseAddressList(header(message.payload, "Bcc")),
    replyTo: parseAddressList(header(message.payload, "Reply-To")),
    html,
    inline,
    files,
  };
}

/** The other emails of its thread, oldest first. */
export async function conversation(connectionId: string, message: Pick<MailSummary, "id" | "threadId">): Promise<MailSummary[]> {
  if (!message.threadId) return [];
  const thread = await gmail<{ messages?: GmailMessage[] }>(connectionId, `/threads/${encodeURIComponent(message.threadId)}?${METADATA}`).catch(() => null);
  return (thread?.messages ?? [])
    .filter((entry) => entry.id !== message.id && !entry.labelIds?.includes("DRAFT"))
    .map((entry) => summary(connectionId, entry))
    .sort((a, b) => a.receivedAt - b.receivedAt);
}

/** One file of an email, for saving or opening in Spectra. */
export async function attachmentFile(connectionId: string, messageId: string, file: MailAttachment): Promise<Blob> {
  let data: string | undefined;
  if (file.id.startsWith("part:")) {
    const message = await gmail<GmailMessage>(connectionId, `/messages/${encodeURIComponent(messageId)}?format=full`);
    data = leaves(message.payload).find((part) => `part:${part.partId}` === file.id)?.body?.data;
  } else {
    data = (await gmail<{ data?: string }>(connectionId, `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(file.id)}`))?.data;
  }
  if (!data) throw new MailReadError("That file is empty.", 404);
  return new Blob([bytesOf(data)], { type: file.type });
}

const modify = (connectionId: string, id: string, add: string[], remove: string[]) =>
  gmail(connectionId, `/messages/${encodeURIComponent(id)}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: add, removeLabelIds: remove }) });

export async function setRead(connectionId: string, id: string, read: boolean) {
  await modify(connectionId, id, read ? [] : ["UNREAD"], read ? ["UNREAD"] : []);
}

export async function setFlag(connectionId: string, id: string, flagged: boolean) {
  await modify(connectionId, id, flagged ? ["STARRED"] : [], flagged ? [] : ["STARRED"]);
}

/** Archive takes it out of the inbox; Delete moves it to Trash; back to the inbox brings it out of Trash or Spam. */
export async function moveMessage(connectionId: string, id: string, to: MoveTarget) {
  const path = `/messages/${encodeURIComponent(id)}`;
  if (to === "deleteditems") await gmail(connectionId, `${path}/trash`, { method: "POST" });
  else if (to === "archive") await modify(connectionId, id, [], ["INBOX"]);
  else if (to === "junkemail") await modify(connectionId, id, ["SPAM"], ["INBOX"]);
  else if (to === "inbox") {
    await gmail(connectionId, `${path}/untrash`, { method: "POST" }).catch(() => undefined);
    await modify(connectionId, id, ["INBOX"], ["SPAM"]);
  } else if (typeof to === "object") await modify(connectionId, id, [to.folderId], ["INBOX"]);
  // Back to Sent, Drafts or Starred: those are labels it still carries; out of Trash is enough.
  else await gmail(connectionId, `${path}/untrash`, { method: "POST" }).catch(() => undefined);
  return id;
}
