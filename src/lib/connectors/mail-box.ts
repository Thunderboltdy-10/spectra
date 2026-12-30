import "server-only";

import { connectorGateway } from "./gateway";
import { GMAIL_READ_SCOPE, googleClient, type GoogleConnection } from "./google/api";
import { mailErrorCode } from "./mail";
import { gmailMessage, GMAIL, isMailFile, leaves, outlookMessage, OUTLOOK_FIELDS, type GmailMessage, type GraphMessage, type KeptMessage } from "./mail-store";
import { graphClient, type MicrosoftConnection } from "./microsoft/api";
import type { MailChange } from "../../../shared/mail-changes";

/*
 * Putting an inbox in order for the person (docs/workspace/05-mail.md, "What
 * Spectra may do"), the same for Outlook and Gmail: search it, archive, label,
 * move, mark read, star. There is no way here to send an email or to delete
 * one: Trash, Junk and what is inside them are never a place to move to, and
 * no call this file makes can do either.
 */

export type Found = Omit<KeptMessage, "text"> & { snippet: string };

export type MailFile = { name: string; size: number; read(): Promise<Uint8Array> };

type Connection = (GoogleConnection | MicrosoftConnection) & { provider: string; state: string; accountId: string; abilities?: { mail?: string }; scopes?: string[] };
type Inbox = {
  search(words: string, most: number): Promise<Found[]>;
  read(messageId: string): Promise<KeptMessage>;
  /** The files of an email, pictures inside its text among them. */
  files(messageId: string): Promise<MailFile[]>;
  /** Folders or labels of their own, by name. */
  places(): Promise<string[]>;
  change(messageIds: readonly string[], change: MailChange, name?: string): Promise<{ done: string[]; failed: string[] }>;
};

const AT_ONCE = 4;
const IMMUTABLE = { headers: { prefer: 'IdType="ImmutableId"' } };
const same = (a: string, b: string) => a.trim().localeCompare(b.trim(), undefined, { sensitivity: "base" }) === 0;
const NEVER = "MAIL_NOT_ALLOWED: Deleting an email, or putting it in Trash or Junk, is only ever done by the person, in Mail.";

/** One of the signed-in person's own inboxes, or a refusal. */
export async function ownInbox(connectionId: string, accountId: string): Promise<Inbox> {
  const connection = await connectorGateway<Connection | null>("connection", { connectionId });
  if (!connection || connection.accountId !== accountId) throw new Error("CONNECTION_NOT_FOUND: That inbox isn't connected any more.");
  if (connection.state !== "active") throw new Error("CONNECTION_REVOKED: That account has to be connected again.");
  if (connection.abilities?.mail !== "on") throw new Error("NO_ACCESS: Mail is off for that account.");
  if (connection.provider === "microsoft") return outlook(connection as MicrosoftConnection);
  if (connection.provider === "google" && connection.scopes?.includes(GMAIL_READ_SCOPE)) return gmail(connection as GoogleConnection);
  throw new Error("MAIL_SEND_ONLY: Spectra can write emails from that Gmail but not read or sort it.");
}

/** Each one on its own: one that is gone doesn't stop the others. A lost permission does. */
async function each(messageIds: readonly string[], work: (id: string) => Promise<unknown>) {
  const done: string[] = [];
  const failed: string[] = [];
  let last: unknown;
  for (let index = 0; index < messageIds.length; index += AT_ONCE)
    await Promise.all(
      messageIds.slice(index, index + AT_ONCE).map(async (id) => {
        try {
          await work(id);
          done.push(id);
        } catch (error) {
          last = error;
          failed.push(id);
        }
      }),
    );
  if (!done.length && last) throw new Error(mailErrorCode(last));
  return { done, failed };
}

/* ---------------------------------------------------------------- Outlook */

type GraphFolder = { id: string; displayName?: string; childFolderCount?: number };

function outlook(connection: MicrosoftConnection): Inbox {
  const client = graphClient(connection);
  const message = (id: string) => `/me/messages/${encodeURIComponent(id)}`;
  const folders = async () => {
    // Told by what they are, not by name: Outlook translates its own.
    const own = await Promise.all(["deleteditems", "junkemail", "outbox", "drafts", "sentitems", "recoverableitemsdeletions"].map((name) => client.request<GraphFolder>("GET", `/me/mailFolders/${name}?$select=id,displayName`).catch(() => null)));
    const shut = own.filter((folder): folder is GraphFolder => Boolean(folder?.id));
    const closed = new Set(shut.map(({ id }) => id));
    const top = (await client.request<{ value?: GraphFolder[] }>("GET", "/me/mailFolders?$top=100&$select=id,displayName,childFolderCount")).value ?? [];
    const open = top.filter(({ id }) => !closed.has(id));
    const inside = await Promise.all(open.filter((folder) => folder.childFolderCount).slice(0, 20).map((folder) => client.request<{ value?: GraphFolder[] }>("GET", `/me/mailFolders/${encodeURIComponent(folder.id)}/childFolders?$top=100&$select=id,displayName`).then((page) => page.value ?? []).catch(() => [])));
    return { open: [...open, ...inside.flat()], shut };
  };
  const folderNamed = async (name: string) => {
    const { open, shut } = await folders();
    if (shut.some((folder) => same(folder.displayName ?? "", name)) || /^(deleteditems|junkemail|trash|junk|spam|deleted items|bin)$/i.test(name.trim())) throw new Error(NEVER);
    const found = open.find((folder) => same(folder.displayName ?? "", name));
    return found?.id ?? (await client.request<GraphFolder>("POST", "/me/mailFolders", { displayName: name.trim() })).id;
  };
  const move = (id: string, destinationId: string) => client.request("POST", `${message(id)}/move`, { destinationId }, IMMUTABLE);
  const patch = (id: string, fields: object) => client.request("PATCH", message(id), fields, IMMUTABLE);
  return {
    search: async (words, most) => {
      const quoted = words.replace(/["\\]/g, " ").trim();
      const page = await client.request<{ value?: GraphMessage[] }>("GET", `/me/messages?$search=${encodeURIComponent(`"${quoted}"`)}&$top=${most}&$select=${OUTLOOK_FIELDS.replace(",body", ",bodyPreview")}`, undefined, IMMUTABLE);
      return (page.value ?? []).map((item) => ({ ...outlookMessage(item), snippet: (item.bodyPreview ?? "").replace(/\s+/g, " ").trim().slice(0, 240) }));
    },
    read: async (id) => outlookMessage(await client.request<GraphMessage>("GET", `${message(id)}?$select=${OUTLOOK_FIELDS}`, undefined, { headers: { prefer: 'outlook.body-content-type="text", IdType="ImmutableId"' } })),
    files: async (id) =>
      ((await client.request<{ value?: { id: string; name?: string; size?: number; "@odata.type"?: string }[] }>("GET", `${message(id)}/attachments?$select=id,name,size`, undefined, IMMUTABLE)).value ?? [])
        // An email or a calendar entry inside the email, or a link to a file, has no bytes of its own.
        .filter((file) => !file["@odata.type"] || file["@odata.type"].endsWith("fileAttachment"))
        .map((file) => ({ name: file.name ?? "file", size: file.size ?? 0, read: async () => new Uint8Array(await (await client.request<Response>("GET", `${message(id)}/attachments/${encodeURIComponent(file.id)}/$value`, undefined, { raw: true })).arrayBuffer()) })),
    places: async () => (await folders()).open.flatMap(({ displayName }) => (displayName ? [displayName] : [])),
    change: async (ids, change, name = "") => {
      switch (change) {
        case "archive":
        case "inbox":
          return each(ids, (id) => move(id, change));
        case "move": {
          const folder = await folderNamed(name);
          return each(ids, (id) => move(id, folder));
        }
        case "label":
        case "unlabel":
          return each(ids, async (id) => {
            const had = (await client.request<{ categories?: string[] }>("GET", `${message(id)}?$select=categories`, undefined, IMMUTABLE)).categories ?? [];
            const rest = had.filter((category) => !same(category, name));
            await patch(id, { categories: change === "label" ? [...rest, name.trim()] : rest });
          });
        case "read":
        case "unread":
          return each(ids, (id) => patch(id, { isRead: change === "read" }));
        case "star":
        case "unstar":
          return each(ids, (id) => patch(id, { flag: { flagStatus: change === "star" ? "flagged" : "notFlagged" } }));
      }
    },
  };
}

/* ------------------------------------------------------------------ Gmail */

type Label = { id: string; name?: string; type?: string };

function gmail(connection: GoogleConnection): Inbox {
  const client = googleClient(connection);
  const message = (id: string) => `${GMAIL}/messages/${encodeURIComponent(id)}`;
  const labels = async () => ((await client.request<{ labels?: Label[] }>("GET", `${GMAIL}/labels`)).labels ?? []).filter((label) => label.type === "user" && label.name);
  const labelNamed = async (name: string, make: boolean) => {
    if (/^(trash|spam|bin|junk)$/i.test(name.trim())) throw new Error(NEVER);
    const found = (await labels()).find((label) => same(label.name!, name));
    if (found) return found.id;
    return make ? (await client.request<Label>("POST", `${GMAIL}/labels`, { name: name.trim(), labelListVisibility: "labelShow", messageListVisibility: "show" })).id : undefined;
  };
  const modify = (id: string, add: string[], remove: string[]) => client.request("POST", `${message(id)}/modify`, { addLabelIds: add, removeLabelIds: remove });
  return {
    search: async (words, most) => {
      const page = await client.request<{ messages?: { id: string }[] }>("GET", `${GMAIL}/messages?q=${encodeURIComponent(words)}&maxResults=${most}`);
      const out: Found[] = [];
      const ids = (page.messages ?? []).map(({ id }) => id);
      for (let index = 0; index < ids.length; index += AT_ONCE)
        out.push(
          ...(await Promise.all(
            ids.slice(index, index + AT_ONCE).map(async (id) => {
              const read = await client.request<GmailMessage>("GET", `${message(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`);
              const { text: _text, ...head } = gmailMessage(read);
              return { ...head, snippet: (read.snippet ?? "").replace(/\s+/g, " ").trim().slice(0, 240) };
            }),
          )),
        );
      return out;
    },
    read: async (id) => gmailMessage(await client.request<GmailMessage>("GET", `${message(id)}?format=full`)),
    files: async (id) =>
      leaves((await client.request<GmailMessage>("GET", `${message(id)}?format=full`)).payload).filter(isMailFile).map((part, index) => ({
        name: part.filename || `picture ${index + 1}`,
        size: part.body?.size ?? 0,
        read: async () => {
          const data = part.body?.data ?? (await client.request<{ data?: string }>("GET", `${message(id)}/attachments/${encodeURIComponent(part.body?.attachmentId ?? "")}`)).data;
          return new Uint8Array(Buffer.from(data ?? "", "base64url"));
        },
      })),
    places: async () => (await labels()).map((label) => label.name!),
    change: async (ids, change, name = "") => {
      switch (change) {
        case "archive":
          return each(ids, (id) => modify(id, [], ["INBOX"]));
        case "inbox":
          return each(ids, (id) => modify(id, ["INBOX"], []));
        case "label":
        case "move": {
          const label = (await labelNamed(name, true))!;
          return each(ids, (id) => modify(id, [label], change === "move" ? ["INBOX"] : []));
        }
        case "unlabel": {
          const label = await labelNamed(name, false);
          return label ? each(ids, (id) => modify(id, [], [label])) : { done: [...ids], failed: [] };
        }
        case "read":
        case "unread":
          return each(ids, (id) => modify(id, change === "unread" ? ["UNREAD"] : [], change === "read" ? ["UNREAD"] : []));
        case "star":
        case "unstar":
          return each(ids, (id) => modify(id, change === "star" ? ["STARRED"] : [], change === "unstar" ? ["STARRED"] : []));
      }
    },
  };
}

