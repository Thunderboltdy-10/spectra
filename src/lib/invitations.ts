import { EMAIL_INK, emailAction, emailPage, emailParagraph, escapeHtml } from "./email-layout";

type InviteEmailParams = {
  to: string;
  role: string;
  joinUrl: string;
  orgName?: string;
  /** When the link stops working; the email says how long that leaves. */
  expiresAt?: number;
  /** Logged instead of the recipient when delivery fails. */
  invitationId?: string;
};

export type InviteEmailResult =
  | { status: "sent"; providerId?: string; envelopeFrom?: string; accepted?: string[]; rejected?: string[]; response?: string }
  | { status: "skipped"; reason: string }
  | { status: "failed"; reason: string };

type Invitee = "student" | "teacher" | "admin";

function inviteeOf(role: string): Invitee {
  const value = role.trim().toLowerCase().replace(/[_-]+/g, " ");
  if (value === "teacher") return "teacher";
  if (value === "school admin" || value === "admin") return "admin";
  return "student";
}

/** One line on what is waiting, in the words the person would use. */
const LEAD: Record<Invitee, (school: string) => string> = {
  student: (school) => `${school} set up Spectra for your classes, deadlines and notes.`,
  teacher: (school) => `${school} set up Spectra for its classes. Yours are waiting.`,
  admin: (school) => `You're setting up Spectra for ${school}.`,
};

function daysLeft(expiresAt?: number) {
  if (!expiresAt) return null;
  const days = Math.round((expiresAt - Date.now()) / 86_400_000);
  return days >= 1 ? days : null;
}

/** The invitation: who it's from, one line, one button. */
export function invitationEmail(params: InviteEmailParams) {
  const school = params.orgName?.trim() || "Your school";
  const who = inviteeOf(params.role);
  const lead = LEAD[who](school);
  const days = daysLeft(params.expiresAt);
  const lasts = days ? ` The link works for ${days === 1 ? "one more day" : `${days} more days`}.` : "";
  const title = who === "admin" ? `Set up Spectra for ${school}` : `Join ${school} on Spectra`;
  const subject = who === "admin" ? `Set up Spectra for ${school}` : `${school} invited you to Spectra`;
  const action = who === "admin" ? "Set up your school" : "Open Spectra";
  const link = escapeHtml(params.joinUrl);
  const body = [
    emailParagraph(escapeHtml(lead)),
    emailAction(action, params.joinUrl),
    emailParagraph(`Sign in with ${escapeHtml(params.to)}.${escapeHtml(lasts)}`, "quiet"),
  ].join("\n");
  const footer = `Button not working? <a href="${link}" style="color:${EMAIL_INK.violet};word-break:break-all;">${link}</a><br>Not expecting this? Ignore it: nothing happens until you sign in.`;
  const text = [
    title,
    "",
    lead,
    "",
    `${action}: ${params.joinUrl}`,
    "",
    `Sign in with ${params.to}.${lasts}`,
    "",
    "Not expecting this? Ignore it: nothing happens until you sign in.",
  ].join("\n");
  return {
    subject,
    html: emailPage({ preheader: lead, title, body, footer, origin: new URL(params.joinUrl).origin }),
    text,
  };
}

export async function sendInvitationEmail(params: InviteEmailParams): Promise<InviteEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail = process.env.INVITE_FROM_EMAIL?.trim();

  if (!apiKey || !fromEmail) {
    return {
      status: "skipped",
      reason: "Resend email environment is not configured.",
    };
  }

  try {
    const message = invitationEmail(params);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [params.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const info = await response.json() as { id?: string; message?: string };
    if (!response.ok)
      throw new Error(`Resend delivery not accepted (HTTP ${response.status}): ${info.message || "Unknown error"}`);
    if (!info.id) throw new Error("Resend did not return an email id.");

    return {
      status: "sent",
      providerId: "resend",
      envelopeFrom: fromEmail,
      accepted: [params.to],
      rejected: [],
      response: info.id,
    };
  } catch (error) {
    const reason = (error instanceof Error ? error.message : "Unknown email transport failure")
      .replace(/[^\s<>@"']+@[^\s<>@"']+/g, "[address]");
    // Invitees are often minors: the log names the invitation, never the
    // address, and provider errors that echo the address are redacted.
    console.warn("[invite-email] resend delivery threw", {
      invitationId: params.invitationId ?? "unknown",
      reason,
    });
    return {
      status: "failed",
      reason,
    };
  }
}
