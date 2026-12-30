/*
 * What Spectra may do to an email in someone's own inbox
 * (docs/workspace/05-mail.md, "What Spectra may do"). Each can be put back.
 * Sending and deleting are left out on purpose: those are only ever the
 * person's own press.
 */
export const MAIL_CHANGES = ["archive", "inbox", "label", "unlabel", "move", "read", "unread", "star", "unstar"] as const;
export type MailChange = (typeof MAIL_CHANGES)[number];
/** Changes that need the name of a label or a folder. */
export const NAMED_MAIL_CHANGES: ReadonlySet<string> = new Set<MailChange>(["label", "unlabel", "move"]);

/** What was done, in the words a step and a notice use. */
export function mailChangeWords(change: string, count: number, name?: string): string {
  const emails = count === 1 ? "an email" : `${count} emails`;
  switch (change) {
    case "archive": return `Archived ${emails}`;
    case "inbox": return `Moved ${emails} back to the inbox`;
    case "label": return `Labelled ${emails} ${name ?? ""}`.trim();
    case "unlabel": return `Took the label ${name ?? ""} off ${emails}`;
    case "move": return `Moved ${emails} to ${name ?? "a folder"}`;
    case "read": return `Marked ${emails} as read`;
    case "unread": return `Marked ${emails} as unread`;
    case "star": return `Starred ${emails}`;
    default: return `Took the star off ${emails}`;
  }
}
