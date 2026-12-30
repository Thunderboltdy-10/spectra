import { ownInbox } from "@/lib/connectors/mail-box";
import type { KeptMessage } from "@/lib/connectors/mail-store";
import { NAMED_MAIL_CHANGES, type MailChange } from "../../../../../../shared/mail-changes";
import { mutate, query } from "./io";

/*
 * The AI's hands in someone's inbox (docs/workspace/05-mail.md, "What Spectra
 * may do"): finding emails Spectra keeps no copy of, and putting emails in
 * order at the provider. There is no sending and no deleting here.
 */

type Where = { id: string; connectionId: string; messageId: string };

/** Also right in a scheduled run, which has no signed-in browser behind it. */
async function owner() {
  const account = await query<object, { accountId: string } | null>("identity:account", {});
  if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return account;
}

/** An email found in the account itself is named by where it is. */
const liveId = (connectionId: string, messageId: string) => `${connectionId}/${messageId}`;
const readLiveId = (id: string): Where | null => {
  const at = id.indexOf("/");
  return at > 0 ? { id, connectionId: id.slice(0, at), messageId: id.slice(at + 1) } : null;
};

export type InboxEmail = { id: string; from: string; to: string; subject: string; receivedAt: number; unread: boolean; hasAttachments: boolean; snippet?: string; text?: string };
const wire = (connectionId: string, mail: Omit<KeptMessage, "text">): InboxEmail => ({
  id: liveId(connectionId, mail.messageId),
  from: mail.fromName ? `${mail.fromName} <${mail.fromAddress}>` : mail.fromAddress,
  to: mail.to, subject: mail.subject || "(no subject)", receivedAt: mail.receivedAt, unread: mail.unread, hasAttachments: mail.hasAttachments,
});

/** Outlook's or Gmail's own search, over everything in each account. One that can't answer says so and doesn't stop the others. */
export async function searchInboxes(words: string, most: number): Promise<{ found: InboxEmail[]; trouble: string[] }> {
  const [{ accountId }, inboxes] = await Promise.all([owner(), query<object, Array<{ connectionId: string; address: string }>>("mailWork:inboxes", {})]);
  const trouble: string[] = [];
  const found = await Promise.all(
    inboxes.map(async ({ connectionId, address }) => {
      try {
        return (await (await ownInbox(connectionId, accountId)).search(words, most)).map(({ snippet, ...mail }) => ({ ...wire(connectionId, mail), snippet }));
      } catch {
        trouble.push(address);
        return [];
      }
    }),
  );
  return { found: found.flat().sort((a, b) => b.receivedAt - a.receivedAt).slice(0, most), trouble };
}

export async function readInboxEmail(id: string): Promise<InboxEmail | null> {
  const where = readLiveId(id);
  if (!where) return null;
  const { accountId } = await owner();
  const { text, ...mail } = await (await ownInbox(where.connectionId, accountId)).read(where.messageId);
  return { ...wire(where.connectionId, mail), text };
}

/** Where an email is, by the id read_mail gave: the kept copy's or the account's own. */
async function whereIs(id: string): Promise<Where | null> {
  return readLiveId(id) ?? (await query<object, Where[]>("mailWork:whereabouts", { ids: [id] }).catch(() => []))[0] ?? null;
}

async function filesOf(where: Where) {
  const { accountId } = await owner();
  return (await ownInbox(where.connectionId, accountId)).files(where.messageId);
}

/** The names of an email's files; none when the account can't be asked now. */
export async function inboxFileNames(id: string): Promise<string[]> {
  const where = await whereIs(id);
  return where ? (await filesOf(where).catch(() => [])).map(({ name }) => name) : [];
}

const MOST_MAIL_FILE = 25 * 1024 * 1024;

/** One file of an email, by its name. Null when the id is no email. */
export async function readInboxFile(id: string, name: string | undefined): Promise<{ bytes: Uint8Array; name: string } | null> {
  const where = await whereIs(id);
  if (!where) return null;
  const files = await filesOf(where);
  if (!files.length) throw new Error("That email has no files.");
  const wanted = name?.trim().toLowerCase();
  const found = wanted ? files.find((file) => file.name.toLowerCase() === wanted) ?? files.find((file) => file.name.toLowerCase().includes(wanted)) : files.length === 1 ? files[0] : undefined;
  if (!found) throw new Error(`${wanted ? `That email has no file "${name}".` : "That email has several files: say which with picture."} It has: ${files.slice(0, 20).map((file) => `"${file.name}"`).join(", ")}.`);
  if (found.size > MOST_MAIL_FILE) throw new Error(`"${found.name}" is too large.`);
  return { bytes: await found.read(), name: found.name };
}

/** The folders and labels each inbox has, so the AI uses theirs instead of making new ones. */
export async function inboxPlaces(): Promise<string[]> {
  const [{ accountId }, inboxes] = await Promise.all([owner(), query<object, Array<{ connectionId: string }>>("mailWork:inboxes", {})]);
  const names = await Promise.all(inboxes.map(({ connectionId }) => ownInbox(connectionId, accountId).then((inbox) => inbox.places()).catch(() => [])));
  return [...new Set(names.flat())].slice(0, 60);
}

export async function organizeMail(input: { ids: string[]; change: MailChange; name?: string }): Promise<{ changed: number; missed: number }> {
  if (NAMED_MAIL_CHANGES.has(input.change) && !input.name) throw new Error("MAIL_NAME_REQUIRED: Say which label or folder.");
  const { accountId } = await owner();
  const live = input.ids.flatMap((id) => readLiveId(id) ?? []);
  const kept = input.ids.filter((id) => !id.includes("/"));
  const known = kept.length ? await query<object, Where[]>("mailWork:whereabouts", { ids: kept }) : [];
  const byInbox = new Map<string, string[]>();
  for (const { connectionId, messageId } of [...known, ...live]) byInbox.set(connectionId, [...new Set([...(byInbox.get(connectionId) ?? []), messageId])]);
  if (!byInbox.size) throw new Error("EMAIL_NOT_FOUND: None of those emails are there any more. Look again with read_mail.");
  let changed = 0;
  let refused: unknown;
  for (const [connectionId, messageIds] of byInbox) {
    try {
      const { done } = await (await ownInbox(connectionId, accountId)).change(messageIds, input.change, input.name);
      changed += done.length;
      const reading = input.change === "read" || input.change === "unread" ? { unread: input.change === "unread" } : {};
      if (done.length) await mutate("mailWork:putInOrder", { connectionId, messageIds: done, ...reading, ...(input.change === "archive" || input.change === "move" ? { left: true } : {}) });
    } catch (error) {
      refused = error;
    }
  }
  if (!changed && refused) throw refused;
  return { changed, missed: input.ids.length - changed };
}
