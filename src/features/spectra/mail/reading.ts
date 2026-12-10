"use client";

import * as gmail from "./gmail";
import * as outlook from "./outlook";
import type { ListFilter, MailAttachment, MailFolder, MailMessage, MailPage, MailSummary, MoveTarget } from "./mail-types";

/*
 * One way to read every inbox: the page names the account, and this sends
 * the call to Outlook's reader or Gmail's. Which is which comes from the
 * mailboxes the page already holds (knowMailboxes).
 */

export * from "./mail-types";
export { MailReadError, forgetMailTokens } from "./mail-token";

type Provider = "google" | "microsoft";
const providers = new Map<string, Provider>();

export function knowMailboxes(boxes: readonly { connectionId: string; provider: Provider; address: string }[]) {
  for (const box of boxes) {
    providers.set(box.connectionId, box.provider);
    if (box.provider === "google") gmail.knowGmailAddress(box.connectionId, box.address);
  }
}

const reader = (connectionId: string) => (providers.get(connectionId) === "google" ? gmail : outlook);

export const listFolders = (connectionId: string): Promise<MailFolder[]> => reader(connectionId).listFolders(connectionId);
/** A page of a folder, newest first: `size` emails (the provider's own page when left out). */
export const listMessages = (connectionId: string, folderId: string, filter: ListFilter, next?: string | null, size?: number): Promise<MailPage> =>
  reader(connectionId).listMessages(connectionId, folderId, filter, next, size);
export const searchMessages = (connectionId: string, words: string): Promise<MailSummary[]> => reader(connectionId).searchMessages(connectionId, words);
export const readMessage = (connectionId: string, id: string): Promise<MailMessage> => reader(connectionId).readMessage(connectionId, id);
export const conversation = (connectionId: string, message: Pick<MailSummary, "id" | "threadId">): Promise<MailSummary[]> =>
  reader(connectionId).conversation(connectionId, message);
export const attachmentFile = (connectionId: string, messageId: string, file: MailAttachment): Promise<Blob> =>
  reader(connectionId).attachmentFile(connectionId, messageId, file);
export const setRead = (connectionId: string, id: string, read: boolean) => reader(connectionId).setRead(connectionId, id, read);
export const setFlag = (connectionId: string, id: string, flagged: boolean) => reader(connectionId).setFlag(connectionId, id, flagged);
export const moveMessage = (connectionId: string, id: string, to: MoveTarget) => reader(connectionId).moveMessage(connectionId, id, to);
/** The id a well-known folder goes by in this account, for "back to the inbox" and the like. */
export const inboxId = (connectionId: string) => (providers.get(connectionId) === "google" ? "INBOX" : "inbox");
export const providerOf = (connectionId: string) => providers.get(connectionId);
