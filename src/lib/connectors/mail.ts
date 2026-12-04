import "server-only";

import { connectorGateway } from "./gateway";
import { GoogleError, googleClient, type GoogleConnection } from "./google/api";
import { GraphError, graphClient, type MicrosoftConnection } from "./microsoft/api";
import { base64Url, emailHtml, graphRecipients, mimeMessage, replySubject, withQuote, type OutgoingEmail } from "./mail-format";

/*
 * Sending one email written in Spectra (docs/workspace/05-mail.md, "Sending
 * and scheduling"), for the scheduler's "mailSend" job. Outlook sends through
 * Graph (a reply through Graph's own reply call, so it stays in its thread);
 * Gmail through its send call with the whole message as MIME. Errors come back
 * as codes convex/mail.ts understands: RATE_LIMITED and the provider being
 * down are tried again; a lost permission or a refusal is not.
 */

type Envelope = OutgoingEmail & { id: string; state: string; connectionId?: string };
type Connection = (GoogleConnection | MicrosoftConnection) & { provider: string; state: string; abilities?: { mail?: string }; email?: string };

const appUrl = () => process.env.SPECTRA_APP_URL?.trim() || "https://spectra.ink";
const IMMUTABLE = { prefer: 'IdType="ImmutableId"' };

export async function sendQueuedEmail(envelopeId: string): Promise<{ state: string; messageId?: string }> {
  const email = await connectorGateway<Envelope | null>("mail", { action: "envelope", envelopeId });
  // Undone, deleted or already sent meanwhile: nothing to do.
  if (!email || email.state !== "sending") return { state: "skipped" };
  if (!email.connectionId) throw new Error("NO_ACCOUNT");
  const connection = await connectorGateway<Connection | null>("connection", { connectionId: email.connectionId });
  if (!connection || connection.state !== "active") throw new Error("CONNECTION_REVOKED");
  if (connection.abilities?.mail !== "on") throw new Error("NO_ACCESS");
  const html = emailHtml(email, appUrl());
  try {
    const messageId = connection.provider === "microsoft"
      ? await sendThroughOutlook(connection as MicrosoftConnection & Connection, email, html)
      : await sendThroughGmail(connection as GoogleConnection & Connection, email, html);
    return { state: "sent", ...(messageId ? { messageId } : {}) };
  } catch (error) {
    throw new Error(mailErrorCode(error));
  }
}

/** A provider's answer, as a code: tried again, or told to the person with the provider's own reason. */
export function mailErrorCode(error: unknown): string {
  if (error instanceof GraphError || error instanceof GoogleError) {
    const reason = error.message.replace(/^[A-Z_]+_\d+:\s*/, "").slice(0, 200);
    const why = error instanceof GoogleError ? error.reason : error.code;
    // The provider's own reason code, never the message (it can carry addresses).
    console.warn(`[mail] send refused: ${error instanceof GoogleError ? "google" : "microsoft"} ${error.status} ${why}`);
    if (error.status === 401 || error.status === 403) {
      if (/limit|quota|exceeded/i.test(reason)) return `MAIL_REFUSED: The account's sending limit was reached. Try again later.`;
      // The Gmail API isn't switched on for this Spectra's Google project: reconnecting can't fix that.
      if (/accessNotConfigured|SERVICE_DISABLED/i.test(why) || /has not been used in project|is disabled/i.test(reason))
        return "MAIL_SETUP: Sending through Gmail isn't switched on for this Spectra yet. Try again once it is.";
      if (/MailboxNotEnabledForRESTAPI/i.test(why)) return "MAIL_REFUSED: This Microsoft account has no Outlook mailbox Spectra can send from.";
      return "NO_ACCESS";
    }
    if (error.status === 429) return "RATE_LIMITED:60";
    if (error.status >= 500) return `MAIL_PROVIDER_DOWN: ${reason}`;
    return `MAIL_REFUSED: ${reason || "The mail provider refused it."}`;
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/^(RATE_LIMITED|CONNECTION_REVOKED|NO_ACCESS|NO_ACCOUNT)/.test(message)) return message.slice(0, 300);
  return `MAIL_PROVIDER_DOWN: ${message.slice(0, 200)}`;
}

async function sendThroughOutlook(connection: MicrosoftConnection, email: Envelope, html: string) {
  const client = graphClient(connection);
  const recipients = {
    toRecipients: graphRecipients(email.to),
    ccRecipients: graphRecipients(email.cc),
    bccRecipients: graphRecipients(email.bcc),
  };
  if (email.replyTo) {
    const call = email.replyTo.mode === "forward" ? "createForward" : email.replyTo.mode === "replyAll" ? "createReplyAll" : "createReply";
    let draft: { id: string; body?: { content?: string } } | null = null;
    try {
      draft = await client.request("POST", `/me/messages/${encodeURIComponent(email.replyTo.messageId)}/${call}`, {}, { headers: IMMUTABLE });
    } catch (error) {
      // The original is gone: it goes as a new email with the quote (05, "Edge cases").
      if (!(error instanceof GraphError && error.status === 404)) throw error;
    }
    if (draft?.id) {
      await client.request("PATCH", `/me/messages/${encodeURIComponent(draft.id)}`, {
        subject: email.subject || replySubject(email.replyTo.subject, email.replyTo.mode),
        body: { contentType: "HTML", content: `${html}${draft.body?.content ?? ""}` },
        ...recipients,
      }, { headers: IMMUTABLE });
      await client.request("POST", `/me/messages/${encodeURIComponent(draft.id)}/send`, {});
      return draft.id;
    }
  }
  const draft = await client.request<{ id: string }>("POST", "/me/messages", {
    subject: email.subject,
    body: { contentType: "HTML", content: withQuote(html, email.replyTo) },
    ...recipients,
  }, { headers: IMMUTABLE });
  await client.request("POST", `/me/messages/${encodeURIComponent(draft.id)}/send`, {});
  return draft.id;
}

async function sendThroughGmail(connection: GoogleConnection & Connection, email: Envelope, html: string) {
  const client = googleClient(connection);
  // Send-only until Stage B: a reply goes as a new email with the quote.
  const raw = mimeMessage({ ...email, from: email.from ?? connection.email }, withQuote(html, email.replyTo));
  const sent = await client.request<{ id?: string }>("POST", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { raw: base64Url(raw) });
  return sent.id;
}

/* ------------------------------------------------------------- The inbox */

/** Graph keeps a subscription on messages for at most about three days. */
const MAIL_SUBSCRIPTION_MS = 2.9 * 86_400_000;

/**
 * Keeps Outlook telling Spectra when the inbox moves: renewed, or made again.
 * Each ping only bumps the mailbox's version; the open page reads the rest.
 */
export async function renewOutlookInbox(connection: MicrosoftConnection & { abilities?: { mail?: string } }, notificationUrl: string, clientState: string) {
  if (connection.abilities?.mail !== "on") return { state: "off" };
  const box = await connectorGateway<{ channelId?: string; channelExpiresAt?: number } | null>("mail", { action: "box", connectionId: connection._id });
  if (!box) return { state: "no-mailbox" };
  const client = graphClient(connection);
  const expiresAt = Date.now() + MAIL_SUBSCRIPTION_MS;
  let subscription: { id: string; expirationDateTime: string } | null = null;
  if (box.channelId) subscription = await client.renewSubscription(box.channelId, expiresAt).catch(() => null);
  if (!subscription)
    subscription = await client.subscribe({
      resource: "me/mailFolders('inbox')/messages", notificationUrl, expiresAt, clientState, changeType: "created,updated,deleted",
    });
  await connectorGateway("mail", {
    action: "channel", connectionId: connection._id, channelId: subscription.id,
    expiresAt: Date.parse(subscription.expirationDateTime) || expiresAt,
  });
  return { state: "watching" };
}
