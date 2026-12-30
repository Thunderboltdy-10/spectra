/*
 * How an email written in Spectra leaves it (docs/workspace/05-mail.md,
 * "Sending and scheduling"): the editor's HTML made into an email's HTML with
 * a plain-text copy, links into Spectra made whole, the artifacts it carries
 * as links, and for Gmail the whole message as MIME. Pure, so it is tested
 * without a provider.
 */

import { replaceElements, withoutElements, withoutLineEnds, withoutTags } from "../../../shared/markup";

export type MailRecipient = { address: string; name?: string };

export type OutgoingEmail = {
  from?: string;
  to: MailRecipient[];
  cc: MailRecipient[];
  bcc: MailRecipient[];
  subject: string;
  bodyHtml: string;
  attachments: { workId: string; title: string }[];
  replyTo?: { messageId: string; mode: "reply" | "replyAll" | "forward"; subject: string; from?: string; quoteHtml?: string };
};

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The words of an email's HTML, for the plain-text copy. Links keep their address. */
export function plainText(html: string) {
  const linked = replaceElements(withoutElements(html, ["style", "script", "head"]), ["a"], (attributes, inner) => {
    const href = /\bhref="([^"]+)"/i.exec(attributes)?.[1];
    const words = withoutTags(inner).trim();
    return !href ? inner : words && words !== href ? `${words} (${href})` : href;
  });
  return withoutLineEnds(withoutTags(linked
    .replace(/<br\s{0,9}\/?>/gi, "\n")
    .replace(/<li(?![\w-])[^<>]*>/gi, "• ")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, "\n"))
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&"))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The editor's HTML as an email's: no scripts or editor-only attributes,
 * Spectra's own links made whole (an embedded artifact becomes its link),
 * and the artifacts it carries listed under the words.
 */
export function emailHtml(email: Pick<OutgoingEmail, "bodyHtml" | "attachments">, appUrl: string) {
  const base = appUrl.replace(/\/+$/, "");
  let body = withoutElements(email.bodyHtml, ["script", "style", "iframe", "object", "embed", "form"])
    .replace(/<(script|iframe|object|embed|input|button)(?![\w-])[^<>]*>/gi, "")
    .replace(/\son[a-z]+="[^"]*"/gi, "")
    .replace(/\s(data-[a-z0-9-]+|contenteditable|spellcheck|draggable)="[^"]*"/gi, "")
    .replace(/href="\/(?!\/)/gi, `href="${base}/`)
    .replace(/src="\/(?!\/)/gi, `src="${base}/`);
  if (!body.trim()) body = "<p></p>";
  const links = email.attachments.map(
    (entry) => `<li><a href="${base}/library/${encodeURIComponent(entry.workId)}">${escapeHtml(entry.title || "Untitled")}</a></li>`,
  );
  const carried = links.length
    ? `<p style="margin:16px 0 4px;color:#555">Sent from Spectra:</p><ul style="margin:0;padding-left:20px">${links.join("")}</ul>`
    : "";
  return `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111">${body}${carried}</div>`;
}

/** A reply or forward Spectra sends as a new email (Gmail, or the original is gone): the quote under the words. */
export function withQuote(html: string, replyTo: OutgoingEmail["replyTo"]) {
  if (!replyTo?.quoteHtml) return html;
  const intro = replyTo.mode === "forward" ? "Forwarded message" : `${escapeHtml(replyTo.from ?? "They")} wrote:`;
  return `${html}<p style="margin-top:16px;color:#555">${intro}</p><blockquote style="margin:0 0 0 8px;padding-left:12px;border-left:2px solid #ccc;color:#444">${replyTo.quoteHtml}</blockquote>`;
}

/** "Re: Lab report", never "Re: Re: Lab report". */
export function replySubject(subject: string, mode: "reply" | "replyAll" | "forward") {
  const bare = subject.replace(/^((re|fw|fwd|aw|sv)\s*:\s*)+/i, "").trim();
  return `${mode === "forward" ? "Fwd" : "Re"}: ${bare}`;
}

/* ------------------------------------------------------------------- MIME */

/** A header word outside plain ASCII, as RFC 2047 says. */
function headerWord(text: string) {
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`;
}

function address(entry: MailRecipient) {
  const bare = entry.address.replace(/[\r\n<>]/g, "");
  if (!entry.name) return bare;
  const name = entry.name.replace(/[\r\n"]/g, "");
  return /^[\x20-\x7e]*$/.test(name) ? `"${name}" <${bare}>` : `${headerWord(name)} <${bare}>`;
}

const wrap76 = (text: string) => text.replace(/.{1,76}/g, "$&\r\n").trimEnd();
const base64Body = (text: string) => wrap76(Buffer.from(text, "utf8").toString("base64"));

/** The whole message, for Gmail's send (base64url of this). */
export function mimeMessage(email: OutgoingEmail, html: string, boundary = `spectra-${Math.random().toString(36).slice(2)}`) {
  const lines = [
    ...(email.from ? [`From: ${address({ address: email.from })}`] : []),
    ...(email.to.length ? [`To: ${email.to.map(address).join(", ")}`] : []),
    ...(email.cc.length ? [`Cc: ${email.cc.map(address).join(", ")}`] : []),
    ...(email.bcc.length ? [`Bcc: ${email.bcc.map(address).join(", ")}`] : []),
    `Subject: ${headerWord(email.subject.replace(/[\r\n]+/g, " "))}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(plainText(html)),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(`<!doctype html><html><body>${html}</body></html>`),
    `--${boundary}--`,
    "",
  ];
  return lines.join("\r\n");
}

export const base64Url = (text: string) => Buffer.from(text, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Graph's recipients. */
export const graphRecipients = (list: MailRecipient[]) =>
  list.map((entry) => ({ emailAddress: { address: entry.address, ...(entry.name ? { name: entry.name } : {}) } }));
