"use client";

import { MailReadError, tokenFor } from "./mail-token";
import {
  WELL_KNOWN,
  WELL_KNOWN_NAME,
  type ListFilter,
  type MailAddress,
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
 * Reading Outlook from the browser (docs/workspace/05-mail.md, "Reading
 * without storing"): Spectra's server hands out a short-lived token, and the
 * folders, lists, bodies, search and attachments come straight from Graph to
 * this page. Nothing is written anywhere but the page's memory.
 */

const GRAPH = "https://graph.microsoft.com/v1.0";
export const PAGE_SIZE = 40;

type GraphAddress = { emailAddress?: { address?: string; name?: string } };
type GraphMessage = {
  id: string;
  conversationId?: string;
  subject?: string;
  from?: GraphAddress;
  receivedDateTime?: string;
  bodyPreview?: string;
  isRead?: boolean;
  hasAttachments?: boolean;
  inferenceClassification?: string;
  webLink?: string;
  categories?: string[];
  flag?: { flagStatus?: string };
  toRecipients?: GraphAddress[];
  ccRecipients?: GraphAddress[];
  bccRecipients?: GraphAddress[];
  replyTo?: GraphAddress[];
  body?: { contentType?: string; content?: string };
};

async function graph<T>(connectionId: string, path: string, init: RequestInit & { headers?: Record<string, string> } = {}, retried = false, waited = false): Promise<T> {
  const token = await tokenFor(connectionId, retried);
  const url = path.startsWith(`${GRAPH}/`) ? path : `${GRAPH}${path}`;
  const response = await fetch(url, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
  });
  if (response.status === 401 && !retried) return graph<T>(connectionId, path, init, true);
  if (response.status === 429 && !waited) {
    await pause(slowDownWait(response));
    return graph<T>(connectionId, path, init, retried, true);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    const words =
      response.status === 403
        ? "Spectra can't read this mailbox. Reconnect Outlook with Mail ticked."
        : response.status === 404
          ? "That email isn't there any more."
          : response.status === 429
            ? "Outlook asked Spectra to slow down. Try again in a minute."
            : (body.error?.message ?? "Outlook didn't answer. Try again.");
    throw new MailReadError(words, response.status);
  }
  if (response.status === 202 || response.status === 204) return undefined as T;
  const type = response.headers.get("content-type") ?? "";
  return (type.includes("json") ? response.json() : response.blob()) as Promise<T>;
}

const address = (entry: GraphAddress | undefined): MailAddress | null => {
  const raw = entry?.emailAddress?.address?.trim();
  if (!raw) return null;
  const name = entry?.emailAddress?.name?.trim();
  return { address: raw, ...(name && name !== raw ? { name } : {}) };
};
const addresses = (list: GraphAddress[] | undefined) => (list ?? []).map(address).filter((entry): entry is MailAddress => entry !== null);

const SUMMARY_FIELDS = "id,conversationId,subject,from,toRecipients,receivedDateTime,bodyPreview,isRead,hasAttachments,inferenceClassification,webLink,categories,flag";

function summary(connectionId: string, message: GraphMessage): MailSummary {
  return {
    id: message.id,
    connectionId,
    ...(message.conversationId ? { threadId: message.conversationId } : {}),
    subject: message.subject?.trim() || "(no subject)",
    from: address(message.from),
    to: addresses(message.toRecipients),
    receivedAt: Date.parse(message.receivedDateTime ?? "") || 0,
    snippet: (message.bodyPreview ?? "").replace(/\s+/g, " ").trim().slice(0, 220),
    unread: message.isRead === false,
    attachments: message.hasAttachments === true,
    flagged: message.flag?.flagStatus === "flagged",
    focused: message.inferenceClassification !== "other",
    ...(message.categories?.length ? { labels: message.categories.slice(0, 6) } : {}),
    ...(message.webLink ? { webLink: message.webLink } : {}),
  };
}

/** The account's folders: the well-known ones first in their usual order, then the person's own. */
export async function listFolders(connectionId: string): Promise<MailFolder[]> {
  type Raw = { id: string; displayName?: string; unreadItemCount?: number; totalItemCount?: number };
  const batch = await graph<{ responses: { id: string; status: number; body?: Raw }[] }>(connectionId, "/$batch", {
    method: "POST",
    body: JSON.stringify({
      requests: WELL_KNOWN.map((well) => ({ id: well, method: "GET", url: `/me/mailFolders/${well}?$select=id,displayName,unreadItemCount,totalItemCount` })),
    }),
  });
  const all = await graph<{ value: Raw[] }>(connectionId, "/me/mailFolders?$top=100&$select=id,displayName,unreadItemCount,totalItemCount");
  const known = new Map<string, WellKnown>();
  const folders: MailFolder[] = [];
  for (const well of WELL_KNOWN) {
    const answer = batch.responses.find((entry) => entry.id === well);
    if (!answer?.body?.id || answer.status >= 300) continue;
    known.set(answer.body.id, well);
    folders.push({ id: answer.body.id, name: WELL_KNOWN_NAME[well], well, unread: answer.body.unreadItemCount ?? 0, total: answer.body.totalItemCount ?? 0 });
  }
  const own = (all.value ?? [])
    .filter((folder) => !known.has(folder.id) && folder.displayName && !/^(conversation history|outbox|sync issues|rss feeds|rss subscriptions)$/i.test(folder.displayName))
    .map((folder) => ({ id: folder.id, name: folder.displayName!, unread: folder.unreadItemCount ?? 0, total: folder.totalItemCount ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));
  // Flagged mail plays Gmail's Starred, so both accounts show the same folders.
  const starred: MailFolder = { id: "starred", name: WELL_KNOWN_NAME.starred, well: "starred", unread: 0, total: 0 };
  return [...folders.slice(0, 1), starred, ...folders.slice(1), ...own];
}

/** Graph's next page keeps the first page's size; a later page may ask for more. */
function sized(next: string, size: number) {
  const url = new URL(next);
  if (url.searchParams.has("$top")) url.searchParams.set("$top", String(Math.max(1, Math.min(PAGE_SIZE, size))));
  return url.toString();
}

/** A page of one folder, newest first; Graph's own filter for unread, files and flags. */
export async function listMessages(connectionId: string, folderId: string, filter: ListFilter, next?: string | null, size = PAGE_SIZE): Promise<MailPage> {
  if (next && !next.startsWith(`${GRAPH}/`)) throw new MailReadError("That page link isn't Outlook's.", 400);
  const starred = folderId === "starred";
  const filterWords =
    filter === "unread" ? "isRead eq false" : filter === "attachments" ? "hasAttachments eq true" : filter === "flagged" ? "flag/flagStatus eq 'flagged'" : null;
  const where = [starred && filter !== "flagged" ? "flag/flagStatus eq 'flagged'" : null, filterWords].filter(Boolean).join(" and ") || null;
  // Graph wants the sorted field in the filter, first, whenever both are given.
  const query = new URLSearchParams({
    $top: String(Math.max(1, Math.min(PAGE_SIZE, size))),
    $select: SUMMARY_FIELDS,
    $orderby: "receivedDateTime desc",
    ...(where ? { $filter: `receivedDateTime ge 1900-01-01T00:00:00Z and ${where}` } : {}),
  });
  const page = await graph<{ value: GraphMessage[]; "@odata.nextLink"?: string }>(
    connectionId,
    next ? sized(next, size) : starred ? `/me/messages?${query}` : `/me/mailFolders/${encodeURIComponent(folderId)}/messages?${query}`,
  );
  return { items: (page.value ?? []).map((message) => summary(connectionId, message)), next: page["@odata.nextLink"] ?? null };
}

/** Outlook's own search across the whole mailbox. */
export async function searchMessages(connectionId: string, words: string): Promise<MailSummary[]> {
  const clean = words.replace(/["\\]/g, " ").trim();
  if (!clean) return [];
  const query = new URLSearchParams({ $search: `"${clean}"`, $top: "25", $select: SUMMARY_FIELDS });
  const page = await graph<{ value: GraphMessage[] }>(connectionId, `/me/messages?${query}`);
  return (page.value ?? []).map((message) => summary(connectionId, message)).sort((a, b) => b.receivedAt - a.receivedAt);
}

/** One email, whole: its HTML, who it went to, its files, and the pictures sent inside it. */
export async function readMessage(connectionId: string, id: string): Promise<MailMessage> {
  const path = `/me/messages/${encodeURIComponent(id)}`;
  const [message, files] = await Promise.all([
    graph<GraphMessage>(connectionId, `${path}?$select=${SUMMARY_FIELDS},ccRecipients,bccRecipients,replyTo,body`, {
      headers: { prefer: 'outlook.body-content-type="html"' },
    }),
    graph<{ value: { id: string; name?: string; contentType?: string; size?: number; isInline?: boolean; contentId?: string }[] }>(
      connectionId,
      `${path}/attachments?$select=id,name,contentType,size,isInline`,
    ).catch(() => ({ value: [] })),
  ]);
  const attachments: MailAttachment[] = (files.value ?? []).map((file) => ({
    id: file.id,
    name: file.name || "Attachment",
    type: file.contentType || "application/octet-stream",
    size: file.size ?? 0,
    inline: file.isInline === true,
  }));
  const html = message.body?.contentType === "text"
    ? `<pre style="white-space:pre-wrap;font:inherit">${(message.body.content ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`
    : (message.body?.content ?? "");
  // Pictures sent inside the email arrive as attachments; only those the body names are read.
  const inline: Record<string, string> = {};
  const wanted = attachments.filter((file) => file.inline && file.type.startsWith("image/")).slice(0, 12);
  await Promise.all(
    wanted.map(async (file) => {
      const full = await graph<{ contentBytes?: string; contentId?: string }>(connectionId, `${path}/attachments/${encodeURIComponent(file.id)}`).catch(() => null);
      if (!full?.contentBytes) return;
      const key = (full.contentId ?? file.name).replace(/^<|>$/g, "");
      inline[key] = `data:${file.type};base64,${full.contentBytes}`;
    }),
  );
  return {
    ...summary(connectionId, message),
    cc: addresses(message.ccRecipients),
    bcc: addresses(message.bccRecipients),
    replyTo: addresses(message.replyTo),
    html,
    inline,
    files: attachments.filter((file) => !file.inline || !file.type.startsWith("image/")),
  };
}

/** The other emails of its conversation, oldest first. */
export async function conversation(connectionId: string, message: Pick<MailSummary, "id" | "threadId">): Promise<MailSummary[]> {
  if (!message.threadId) return [];
  const query = new URLSearchParams({ $filter: `conversationId eq '${message.threadId.replace(/'/g, "''")}'`, $top: "25", $select: SUMMARY_FIELDS });
  const page = await graph<{ value: GraphMessage[] }>(connectionId, `/me/messages?${query}`).catch(() => ({ value: [] as GraphMessage[] }));
  return (page.value ?? []).map((entry) => summary(connectionId, entry)).filter((entry) => entry.id !== message.id).sort((a, b) => a.receivedAt - b.receivedAt);
}

/** One file of an email, for saving. */
export async function attachmentFile(connectionId: string, messageId: string, file: MailAttachment): Promise<Blob> {
  return graph<Blob>(connectionId, `/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(file.id)}/$value`);
}

export async function setRead(connectionId: string, id: string, read: boolean) {
  await graph(connectionId, `/me/messages/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ isRead: read }) });
}

export async function setFlag(connectionId: string, id: string, flagged: boolean) {
  await graph(connectionId, `/me/messages/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ flag: { flagStatus: flagged ? "flagged" : "notFlagged" } }),
  });
}

/** Archive, Junk, Delete (to the account's trash; nothing is lost at once), back to the inbox, or into a folder. */
export async function moveMessage(connectionId: string, id: string, to: MoveTarget) {
  const destinationId = typeof to === "string" ? to : to.folderId;
  const moved = await graph<{ id: string }>(connectionId, `/me/messages/${encodeURIComponent(id)}/move`, {
    method: "POST",
    body: JSON.stringify({ destinationId }),
  });
  return moved?.id ?? id;
}
