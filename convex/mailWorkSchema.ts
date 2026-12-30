import { defineTable } from "convex/server";
import { v } from "convex/values";

export const mailWorkTables = {
  /**
   * An answer Spectra wrote to an email that clearly expects one (mailWork.ts).
   * It is kept here, in nobody's Drafts, until the person opens it; only then
   * is it an email being written, and only their Send sends it.
   */
  mailReplies: defineTable({
    accountId: v.id("accounts"),
    mailboxId: v.id("mailboxes"),
    /** The email it answers, by the provider's id. */
    messageId: v.string(),
    threadId: v.optional(v.string()),
    fromAddress: v.string(),
    fromName: v.optional(v.string()),
    subject: v.string(),
    receivedAt: v.number(),
    /** Plain words, a blank line between paragraphs. */
    text: v.string(),
    /** What it couldn't know, for the person to fill in. */
    missing: v.optional(v.string()),
    state: v.union(v.literal("ready"), v.literal("opened"), v.literal("dismissed")),
    emailId: v.optional(v.id("emailEnvelopes")),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_mailbox_message", ["mailboxId", "messageId"])
    .index("by_account_state", ["accountId", "state", "receivedAt"])
    .index("by_expires", ["expiresAt"]),
};
