"use client";

import { requestSpectra } from "../data/request";

/*
 * Reading Outlook from the browser (docs/workspace/05-mail.md, "Reading
 * without storing"): Spectra's server hands out a short-lived token, and the
 * folders, lists, bodies, search and attachments come straight from Graph to
 * this page. Nothing is written anywhere but the page's memory.
 */

const GRAPH = "https://graph.microsoft.com/v1.0";
/** Graph's tokens live about an hour; one is used for a few minutes at most. */
const TOKEN_KEEP_MS = 4 * 60_000;
export const PAGE_SIZE = 40;

export type MailAddress = { address: string; name?: string };

export type MailFolder = {
  id: string;
  name: string;
  /** Inbox, Sent, Drafts, Archive, Junk, Trash; absent for the person's own. */
  well?: WellKnown;
  unread: number;
  total: number;
};

export type WellKnown = "inbox" | "sentitems" | "drafts" | "archive" | "junkemail" | "deleteditems";
export const WELL_KNOWN: readonly WellKnown[] = ["inbox", "sentitems", "drafts", "archive", "junkemail", "deleteditems"];
export const WELL_KNOWN_NAME: Record<WellKnown, string> = {
  inbox: "Inbox",
  sentitems: "Sent",
  drafts: "Drafts",
  archive: "Archive",
  junkemail: "Junk",
  deleteditems: "Trash",
};

export type MailSummary = {
  id: string;
  connectionId: string;
  subject: string;
  from: MailAddress | null;
  receivedAt: number;
  snippet: string;
  unread: boolean;
  attachments: boolean;
  /** Outlook's own sorting: Focused is mail from people. */
  focused: boolean;
  webLink?: string;
};

export type MailAttachment = { id: string; name: string; type: string; size: number; inline: boolean; contentId?: string };

export type MailMessage = MailSummary & {
  to: MailAddress[];
  cc: MailAddress[];
  html: string;
  /** Pictures sent inside the email, by content id, as data addresses. */
  inline: Record<string, string>;
  files: MailAttachment[];
};

export type MailPage = { items: MailSummary[]; next: string | null };

type GraphAddress = { emailAddress?: { address?: string; name?: string } };
type GraphMessage = {
  id: string;
  subject?: string;
  from?: GraphAddress;
  receivedDateTime?: string;
  bodyPreview?: string;
  isRead?: boolean;
  hasAttachments?: boolean;
  inferenceClassification?: string;
  webLink?: string;
  toRecipients?: GraphAddress[];
  ccRecipients?: GraphAddress[];
  body?: { contentType?: string; content?: string };
};

export class MailReadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const tokens = new Map<string, { token: string; until: number; pending?: Promise<string> }>();

async function tokenFor(connectionId: string, fresh = false): Promise<string> {
  const kept = tokens.get(connectionId);
  if (!fresh && kept && kept.until > Date.now()) return kept.token;
  if (!fresh && kept?.pending) return kept.pending;
  const pending = (async () => {
    const response = await requestSpectra(`/api/spectra/mail/token?connection=${encodeURIComponent(connectionId)}`, { cache: "no-store" });
    const body = (await response.json().catch(() => ({}))) as { accessToken?: string; error?: { message?: string } };
    if (!response.ok || !body.accessToken) {
      tokens.delete(connectionId);
      throw new MailReadError((body.error?.message ?? "Outlook didn't answer.").replace(/^[A-Z_]+:\s*/, ""), response.status);
    }
    tokens.set(connectionId, { token: body.accessToken, until: Date.now() + TOKEN_KEEP_MS });
    return body.accessToken;
  })();
  tokens.set(connectionId, { token: kept?.token ?? "", until: 0, pending });
  return pending;
}

/** Forgets every token this page holds, after a disconnect or sign-out. */
export function forgetMailTokens() {
  tokens.clear();
}

async function graph<T>(connectionId: string, path: string, init: RequestInit & { headers?: Record<string, string> } = {}, retried = false): Promise<T> {
  const token = await tokenFor(connectionId, retried);
  const url = path.startsWith(`${GRAPH}/`) ? path : `${GRAPH}${path}`;
  const response = await fetch(url, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
  });
  if (response.status === 401 && !retried) return graph<T>(connectionId, path, init, true);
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

const SUMMARY_FIELDS = "id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments,inferenceClassification,webLink";

function summary(connectionId: string, message: GraphMessage): MailSummary {
  return {
    id: message.id,
    connectionId,
    subject: message.subject?.trim() || "(no subject)",
    from: address(message.from),
    receivedAt: Date.parse(message.receivedDateTime ?? "") || 0,
    snippet: (message.bodyPreview ?? "").replace(/\s+/g, " ").trim().slice(0, 220),
    unread: message.isRead === false,
    attachments: message.hasAttachments === true,
    focused: message.inferenceClassification !== "other",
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
  return [...folders, ...own];
}

export type ListFilter = "unread" | "attachments" | null;

/** A page of one folder, newest first; Graph's own filter for unread and attachments. */
export async function listMessages(connectionId: string, folderId: string, filter: ListFilter, next?: string | null): Promise<MailPage> {
  if (next && !next.startsWith(`${GRAPH}/`)) throw new MailReadError("That page link isn't Outlook's.", 400);
  const where = filter === "unread" ? "isRead eq false" : filter === "attachments" ? "hasAttachments eq true" : null;
  // Graph wants the sorted field in the filter, first, whenever both are given.
  const query = new URLSearchParams({
    $top: String(PAGE_SIZE),
    $select: SUMMARY_FIELDS,
    $orderby: "receivedDateTime desc",
    ...(where ? { $filter: `receivedDateTime ge 1900-01-01T00:00:00Z and ${where}` } : {}),
  });
  const page = await graph<{ value: GraphMessage[]; "@odata.nextLink"?: string }>(
    connectionId,
    next ?? `/me/mailFolders/${encodeURIComponent(folderId)}/messages?${query}`,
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
    graph<GraphMessage>(connectionId, `${path}?$select=${SUMMARY_FIELDS},toRecipients,ccRecipients,body`, {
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
    to: (message.toRecipients ?? []).map(address).filter((entry): entry is MailAddress => entry !== null),
    cc: (message.ccRecipients ?? []).map(address).filter((entry): entry is MailAddress => entry !== null),
    html,
    inline,
    files: attachments.filter((file) => !file.inline),
  };
}

/** One file of an email, for saving. */
export async function attachmentFile(connectionId: string, messageId: string, attachmentId: string): Promise<Blob> {
  return graph<Blob>(connectionId, `/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}/$value`);
}

export async function setRead(connectionId: string, id: string, read: boolean) {
  await graph(connectionId, `/me/messages/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ isRead: read }) });
}

/** Archive or Delete (Delete moves it to the account's trash; nothing is lost at once). */
export async function moveMessage(connectionId: string, id: string, to: "archive" | "deleteditems" | "inbox") {
  const moved = await graph<{ id: string }>(connectionId, `/me/messages/${encodeURIComponent(id)}/move`, {
    method: "POST",
    body: JSON.stringify({ destinationId: to }),
  });
  return moved?.id ?? id;
}
