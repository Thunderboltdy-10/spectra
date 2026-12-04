/*
 * What Mail reads from an account, the same for Outlook and Gmail
 * (05-mail.md, "Reading without storing"). Each provider's reader turns its
 * own answers into these; the page never asks which one it is talking to.
 */

export type MailAddress = { address: string; name?: string };

/** Inbox, Sent, Drafts, Archive (Gmail: All mail), Junk, Trash, and Gmail's Starred. */
export type WellKnown = "inbox" | "sentitems" | "drafts" | "archive" | "junkemail" | "deleteditems" | "starred";
export const WELL_KNOWN: readonly WellKnown[] = ["inbox", "sentitems", "drafts", "archive", "junkemail", "deleteditems"];
export const WELL_KNOWN_NAME: Record<WellKnown, string> = {
  inbox: "Inbox",
  starred: "Starred",
  sentitems: "Sent",
  drafts: "Drafts",
  archive: "Archive",
  junkemail: "Junk",
  deleteditems: "Trash",
};

export type MailFolder = {
  id: string;
  name: string;
  /** Absent for the person's own folders and labels. */
  well?: WellKnown;
  unread: number;
  total: number;
};

export type MailSummary = {
  id: string;
  connectionId: string;
  /** The conversation it belongs to (Outlook's conversation, Gmail's thread). */
  threadId?: string;
  subject: string;
  from: MailAddress | null;
  to: MailAddress[];
  receivedAt: number;
  snippet: string;
  unread: boolean;
  attachments: boolean;
  /** Outlook's flag, Gmail's star. */
  flagged: boolean;
  /** Mail from people: Outlook's Focused, Gmail's Primary. */
  focused: boolean;
  /** Gmail's labels or Outlook's categories, as the person named them. */
  labels?: string[];
  webLink?: string;
};

export type MailAttachment = { id: string; name: string; type: string; size: number; inline: boolean; contentId?: string };

export type MailMessage = MailSummary & {
  cc: MailAddress[];
  bcc: MailAddress[];
  replyTo: MailAddress[];
  html: string;
  /** Pictures sent inside the email, by content id, as data addresses. */
  inline: Record<string, string>;
  files: MailAttachment[];
};

export type MailPage = { items: MailSummary[]; next: string | null };

export type ListFilter = "unread" | "attachments" | "flagged" | null;

/** Where an email can go: a well-known folder, or one of the person's own by id. */
export type MoveTarget = WellKnown | { folderId: string };

/** "Ana Ruiz <ana@x.org>, \"Doe, J\" <j@d.com>, b@c.com" as addresses. */
export function parseAddressList(header: string | undefined): MailAddress[] {
  if (!header) return [];
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = 0;
  for (const char of header) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "<") angle += 1;
    else if (!quoted && char === ">") angle = Math.max(0, angle - 1);
    if (char === "," && !quoted && angle === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  parts.push(current);
  const out: MailAddress[] = [];
  for (const part of parts) {
    const text = part.trim();
    if (!text) continue;
    const match = /^(.*?)<([^>]+)>\s*$/.exec(text);
    const address = (match ? match[2] : text).trim().replace(/^mailto:/i, "");
    if (!/@/.test(address)) continue;
    const name = match?.[1]?.trim().replace(/^"|"$/g, "").replace(/\\"/g, '"').trim();
    out.push({ address, ...(name && name !== address ? { name } : {}) });
  }
  return out;
}
