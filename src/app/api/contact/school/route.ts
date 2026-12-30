import { createHmac } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { convexPublicMutation } from "@/lib/convex-server";
import { landingKey } from "../../../../../shared/landing-key";
import { EMAIL_INK, EMAIL_SANS, emailAction, emailPage, emailParagraph, escapeHtml } from "@/lib/email-layout";
import { LETTER_LIMITS, LETTER_SUBJECT, letterParagraphs, looksLikeEmail, nameProblem, type SchoolLetter } from "@/lib/school-letter";

/*
 * Sends the landing pages' letter to someone at the visitor's school. Nobody
 * signs in for it, so it can say nothing of its own: the words are fixed, the
 * three names in them hold no links, an address gets one letter, a visitor
 * sends a few an hour and the site so many a day (convex/landingRequests.ts).
 * What looks like a bot is answered as if it went through.
 */

const HOUR = 60 * 60_000;
const PER_SENDER = 4;
/** Faster than this, nobody typed the form. */
const MIN_ELAPSED_MS = 2500;
const senders = new Map<string, { count: number; resetAt: number }>();

function mayAsk(ip: string) {
  const now = Date.now();
  const entry = senders.get(ip);
  if (!entry || now > entry.resetAt) {
    if (senders.size > 5000) for (const [stale, window] of senders) if (now > window.resetAt) senders.delete(stale);
    senders.set(ip, { count: 1, resetAt: now + HOUR });
    return true;
  }
  entry.count += 1;
  return entry.count <= PER_SENDER;
}

const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
const sent = () => NextResponse.json({ status: "sent" });
const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return refuse(400, "Invalid request body.");
  }
  if (text(body.website) || (typeof body.elapsedMs === "number" && body.elapsedMs < MIN_ELAPSED_MS)) return sent();

  const letter: SchoolLetter = { to: text(body.to), school: text(body.school), from: text(body.from) };
  const email = text(body.email).toLowerCase();
  for (const [field, words] of [["school", "your school's name"], ["to", "their name"], ["from", "your name"]] as const) {
    const problem = nameProblem(letter[field], LETTER_LIMITS[field]);
    if (problem) return refuse(400, problem === "missing" ? `Write ${words}.` : `Check ${words}: letters and numbers only.`);
  }
  if (!looksLikeEmail(email)) return refuse(400, "That email address doesn't look right.");
  if (!mayAsk(request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown")) return refuse(429, "That's a lot of letters for now. Try again in an hour.");

  const serverKey = process.env.SPECTRA_SECRET_BRIDGE_KEY;
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.INVITE_FROM_EMAIL;
  if (!serverKey || !apiKey || !from) return refuse(503, "We can't send it from here right now. You can copy it and send it yourself.");

  const address = createHmac("sha256", serverKey).update(`landing-invite:${email}`).digest("hex");
  const key = await landingKey(serverKey);
  try {
    const place = await convexPublicMutation<Record<string, unknown>, { status: "send" | "already" | "full" }>("landingRequests:takeInvite", { key, address });
    if (place.status === "already") return refuse(409, "They already have a letter about Spectra.");
    if (place.status === "full") return refuse(429, "We've sent a lot of letters today. Try again tomorrow, or copy it and send it yourself.");
  } catch {
    console.error("[contact/school] Could not take a place for the letter.");
    return refuse(500, "That didn't send. Try again.");
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [email], subject: LETTER_SUBJECT, ...letterEmail(letter) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (response.ok) return sent();
    // The status only: Resend's words can repeat the address.
    console.error("[contact/school] Resend refused the letter:", response.status);
  } catch {
    console.error("[contact/school] The letter did not reach Resend.");
  }
  await convexPublicMutation("landingRequests:giveBackInvite", { key, address }).catch(() => undefined);
  return refuse(502, "That didn't send. Try again, or copy it and send it yourself.");
}

function letterEmail(letter: SchoolLetter) {
  const [hello, ...rest] = letterParagraphs(letter);
  const site = "https://spectra.ink";
  const why = `Someone who gave the name ${letter.from} asked for this to be sent from spectra.ink. If you don't know them, you can ignore it.`;
  return {
    html: emailPage({
      preheader: `${letter.from} would like to use Spectra at ${letter.school}.`,
      title: hello!,
      body: [
        ...rest.slice(0, -1).map((paragraph) => emailParagraph(escapeHtml(paragraph))),
        `<p style="margin:0 0 24px;font-family:${EMAIL_SANS};font-size:16px;font-weight:600;line-height:1.6;color:${EMAIL_INK.ink};">${escapeHtml(letter.from)}</p>`,
        emailAction("See what it does", site),
      ].join("\n"),
      footer: escapeHtml(why),
    }),
    text: [hello, ...rest, `See what it does: ${site}`, why].join("\n\n"),
  };
}
