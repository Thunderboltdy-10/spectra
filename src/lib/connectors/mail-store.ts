import "server-only";

import { connectorGateway } from "./gateway";
import { GoogleError, googleClient, type GoogleConnection } from "./google/api";
import { GraphError, graphClient, type MicrosoftConnection } from "./microsoft/api";
import { mailErrorCode } from "./mail";
import { mailText } from "./mail-text";

/*
 * Keeping received email as plain text (convex/mailStore.ts, job "mailStore"):
 * one read of the inbox, at most state.page emails, handed to Convex in one
 * batch. A first read keeps only the newest page and notes where the inbox
 * stands; later reads go on from there (Graph's delta on the inbox, Gmail's
 * history). With `older`, the page received before that instant instead, for
 * Mail's list scrolled past what is kept.
 */

const AT_ONCE = 4;

type Connection = (GoogleConnection | MicrosoftConnection) & { provider: string; state: string; abilities?: { mail?: string } };
type KeepState = { mailboxId: string; provider: "google" | "microsoft"; cursor: string | null; page: number; textCap: number };
export type KeptMessage = {
  messageId: string;
  threadId?: string;
  fromAddress: string;
  fromName?: string;
  to: string;
  subject: string;
  text: string;
  receivedAt: number;
  unread: boolean;
  hasAttachments: boolean;
};
type Read = { messages: KeptMessage[]; removed: string[]; cursor?: string; more: boolean };

export async function keepMail(connectionId: string, round: number, older?: number): Promise<{ state: string }> {
  const state = await connectorGateway<KeepState | null>("mail", { action: "keepState", connectionId });
  if (!state) return { state: "off" };
  const connection = await connectorGateway<Connection | null>("connection", { connectionId });
  if (!connection || connection.state !== "active") throw new Error("CONNECTION_REVOKED");
  if (connection.abilities?.mail !== "on") throw new Error("NO_ACCESS");
  let read: Read;
  try {
    read = connection.provider === "microsoft"
      ? await readOutlook(connection as MicrosoftConnection & Connection, state, older)
      : await readGmail(connection as GoogleConnection & Connection, state, older);
  } catch (error) {
    if (error instanceof Error && error.message === "CURSOR_EXPIRED") throw error;
    throw new Error(mailErrorCode(error));
  }
  await connectorGateway("mail", {
    action: "keep",
    connectionId,
    messages: read.messages.map((message) => ({ ...message, text: message.text.slice(0, state.textCap) })),
    removed: read.removed,
    ...(read.cursor ? { cursor: read.cursor } : {}),
    ...(read.more ? { more: true } : {}),
    ...(older ? { older: true } : {}),
    round,
  });
  return { state: read.more ? "more" : "kept" };
}

/* ---------------------------------------------------------------- Outlook */

type GraphAddress = { emailAddress?: { name?: string; address?: string } };
export type GraphMessage = {
  id: string;
  conversationId?: string;
  subject?: string;
  from?: GraphAddress;
  toRecipients?: GraphAddress[];
  receivedDateTime?: string;
  isRead?: boolean;
  hasAttachments?: boolean;
  body?: { contentType?: string; content?: string };
  bodyPreview?: string;
  "@removed"?: unknown;
};
type GraphPage = { value?: GraphMessage[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };

export const OUTLOOK_FIELDS = "id,conversationId,subject,from,toRecipients,receivedDateTime,isRead,hasAttachments,body";
const INBOX = "/me/mailFolders('inbox')/messages";

export function outlookMessage(item: GraphMessage): KeptMessage {
  const from = item.from?.emailAddress;
  return {
    messageId: item.id,
    ...(item.conversationId ? { threadId: item.conversationId } : {}),
    fromAddress: from?.address ?? "",
    ...(from?.name && from.name !== from.address ? { fromName: from.name } : {}),
    to: (item.toRecipients ?? []).map((entry) => entry.emailAddress?.address).filter(Boolean).join(", "),
    subject: item.subject?.trim() ?? "",
    text: mailText(item.body?.content ?? "", item.body?.contentType === "html"),
    receivedAt: Date.parse(item.receivedDateTime ?? "") || Date.now(),
    unread: item.isRead === false,
    hasAttachments: Boolean(item.hasAttachments),
  };
}

async function readOutlook(connection: MicrosoftConnection, state: KeepState, older?: number): Promise<Read> {
  const client = graphClient(connection);
  const get = (path: string, page = state.page) =>
    client.request<GraphPage>("GET", path, undefined, {
      headers: { prefer: `odata.maxpagesize=${page}, outlook.body-content-type="text", IdType="ImmutableId"` },
    });
  // The newest page (or the page before `older`), newest first.
  const newest = async (before?: number) => {
    const filter = before ? `&$filter=receivedDateTime+lt+${new Date(before).toISOString()}` : "";
    const page = await get(`${INBOX}?$top=${state.page}&$orderby=receivedDateTime+desc&$select=${OUTLOOK_FIELDS}${filter}`);
    return (page.value ?? []).map(outlookMessage);
  };
  if (older) return { messages: await newest(older), removed: [], more: false };
  if (!state.cursor) {
    // A first read: the newest page, and a delta that starts now, so only what arrives after is read next.
    const messages = await newest();
    let link: string | undefined = `${INBOX}/delta?$select=${OUTLOOK_FIELDS}&$filter=receivedDateTime+ge+${new Date().toISOString()}`;
    let cursor: string | undefined;
    for (let hop = 0; link && hop < 5; hop += 1) {
      const page: GraphPage = await get(link);
      cursor = page["@odata.deltaLink"];
      link = cursor ? undefined : page["@odata.nextLink"];
    }
    return { messages, removed: [], ...(cursor ? { cursor } : {}), more: false };
  }
  let page: GraphPage;
  try {
    page = await get(state.cursor);
  } catch (error) {
    // Graph forgot the delta (a token too old): start again from the newest page.
    if (error instanceof GraphError && (error.status === 410 || /syncStateNotFound|resyncRequired/i.test(error.code ?? ""))) throw new Error("CURSOR_EXPIRED");
    throw error;
  }
  const messages: KeptMessage[] = [];
  const removed: string[] = [];
  for (const item of page.value ?? []) {
    if (item["@removed"]) removed.push(item.id);
    else messages.push(outlookMessage(item));
  }
  const next = page["@odata.nextLink"];
  return { messages, removed, cursor: next ?? page["@odata.deltaLink"], more: Boolean(next) };
}

/* ------------------------------------------------------------------ Gmail */

export const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

type Part = { mimeType?: string; filename?: string; headers?: { name?: string; value?: string }[]; body?: { data?: string; attachmentId?: string; size?: number }; parts?: Part[] };
export type GmailMessage = { id: string; threadId?: string; labelIds?: string[]; internalDate?: string; snippet?: string; payload?: Part };

/** A part that is a file, also one shown inside the email. */
export const isMailFile = (part: Part) => Boolean(part.filename) || Boolean(part.body?.attachmentId && !part.mimeType?.startsWith("text/"));

const header = (part: Part | undefined, name: string) => part?.headers?.find((entry) => entry.name?.toLowerCase() === name.toLowerCase())?.value ?? "";

export function leaves(part: Part | undefined): Part[] {
  if (!part) return [];
  return part.parts?.length ? part.parts.flatMap(leaves) : [part];
}

function fromHeader(whole: string) {
  // Whoever writes the email writes this too, and a name of nothing but spaces reads slowly.
  const value = whole.slice(0, 1_000);
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(value);
  return match ? { address: match[2]!.trim(), name: match[1]!.trim() || undefined } : { address: value.trim() };
}

export function gmailMessage(message: GmailMessage): KeptMessage {
  const all = leaves(message.payload);
  const words = (type: string) =>
    all.filter((part) => !isMailFile(part) && part.mimeType === type && part.body?.data).map((part) => Buffer.from(part.body!.data!, "base64url").toString("utf8"));
  const plain = words("text/plain");
  const text = plain.length ? mailText(plain.join("\n\n"), false) : mailText(words("text/html").join("\n\n"), true);
  const from = fromHeader(header(message.payload, "From"));
  const labels = new Set(message.labelIds ?? []);
  return {
    messageId: message.id,
    ...(message.threadId ? { threadId: message.threadId } : {}),
    fromAddress: from.address,
    ...(from.name ? { fromName: from.name } : {}),
    to: header(message.payload, "To"),
    subject: header(message.payload, "Subject").trim(),
    text,
    receivedAt: Number(message.internalDate) || Date.parse(header(message.payload, "Date")) || Date.now(),
    unread: labels.has("UNREAD"),
    hasAttachments: all.some(isMailFile),
  };
}

async function inTurn<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let index = 0; index < items.length; index += AT_ONCE) out.push(...(await Promise.all(items.slice(index, index + AT_ONCE).map(work))));
  return out;
}

async function readGmail(connection: GoogleConnection, state: KeepState, older?: number): Promise<Read> {
  const client = googleClient(connection);
  const full = async (id: string) => {
    try {
      return gmailMessage(await client.request<GmailMessage>("GET", `${GMAIL}/messages/${encodeURIComponent(id)}?format=full`));
    } catch (error) {
      // Gone between the list and the read.
      if (error instanceof GoogleError && error.status === 404) return null;
      throw error;
    }
  };
  const fullAll = async (ids: readonly string[]) => (await inTurn(ids, full)).filter((entry): entry is KeptMessage => entry !== null);
  // The newest page of the inbox (or the page before `older`).
  const newest = async (before?: number) => {
    const query = encodeURIComponent(`in:inbox${before ? ` before:${Math.floor(before / 1000)}` : ""}`);
    const list = await client.request<{ messages?: { id: string }[] }>("GET", `${GMAIL}/messages?q=${query}&maxResults=${state.page}`);
    return fullAll((list.messages ?? []).map((entry) => entry.id));
  };
  if (older) return { messages: await newest(older), removed: [], more: false };
  if (!state.cursor) {
    // A first read: where history stands now, then the newest page; what arrives after is read from that history.
    const historyId = (await client.request<{ historyId?: string }>("GET", `${GMAIL}/profile`)).historyId;
    return { messages: await newest(), removed: [], ...(historyId ? { cursor: historyId } : {}), more: false };
  }
  let history: {
    history?: { id?: string; messagesAdded?: { message: GmailMessage }[]; messagesDeleted?: { message: GmailMessage }[]; labelsAdded?: { message: GmailMessage }[]; labelsRemoved?: { message: GmailMessage }[] }[];
    historyId?: string;
    nextPageToken?: string;
  };
  try {
    history = await client.request("GET", `${GMAIL}/history?startHistoryId=${encodeURIComponent(state.cursor)}&labelId=INBOX&maxResults=${state.page}`);
  } catch (error) {
    // Gmail keeps history about a week: older than that, start again.
    if (error instanceof GoogleError && error.status === 404) throw new Error("CURSOR_EXPIRED");
    throw error;
  }
  const changed = new Set<string>();
  const removed = new Set<string>();
  for (const entry of history.history ?? []) {
    for (const added of [...(entry.messagesAdded ?? []), ...(entry.labelsAdded ?? []), ...(entry.labelsRemoved ?? [])]) changed.add(added.message.id);
    for (const gone of entry.messagesDeleted ?? []) removed.add(gone.message.id);
  }
  for (const id of removed) changed.delete(id);
  const messages = await fullAll([...changed].slice(0, state.page));
  // A page of history at a time: a long one goes on from its last entry, in the next round.
  const more = Boolean(history.nextPageToken) && Boolean(history.history?.at(-1)?.id);
  return { messages, removed: [...removed], cursor: more ? history.history!.at(-1)!.id : (history.historyId ?? state.cursor), more };
}
