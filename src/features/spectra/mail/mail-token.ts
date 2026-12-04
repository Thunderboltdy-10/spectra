"use client";

import { requestSpectra } from "../data/request";

/*
 * The short-lived token a page reads one inbox with (05-mail.md, "Reading
 * without storing"): asked of Spectra's server, kept in this page's memory
 * for a few minutes, never stored. Outlook and Gmail share it.
 */

/** Both providers' tokens live about an hour; one is used for a few minutes at most. */
const TOKEN_KEEP_MS = 4 * 60_000;

export class MailReadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

const tokens = new Map<string, { token: string; until: number; pending?: Promise<string> }>();

export async function tokenFor(connectionId: string, fresh = false): Promise<string> {
  const kept = tokens.get(connectionId);
  if (!fresh && kept && kept.until > Date.now()) return kept.token;
  if (!fresh && kept?.pending) return kept.pending;
  const pending = (async () => {
    const response = await requestSpectra(`/api/spectra/mail/token?connection=${encodeURIComponent(connectionId)}`, { cache: "no-store" });
    const body = (await response.json().catch(() => ({}))) as { accessToken?: string; error?: { message?: string; code?: string } };
    if (!response.ok || !body.accessToken) {
      tokens.delete(connectionId);
      const raw = body.error?.message ?? "The mail account didn't answer.";
      const code = body.error?.code ?? /^([A-Z_]+):/.exec(raw)?.[1];
      throw new MailReadError(raw.replace(/^[A-Z_]+:\s*/, ""), response.status, code);
    }
    tokens.set(connectionId, { token: body.accessToken, until: Date.now() + TOKEN_KEEP_MS });
    return body.accessToken;
  })();
  tokens.set(connectionId, { token: kept?.token ?? "", until: 0, pending });
  return pending;
}

/** Forgets every token this page holds, after a disconnect or sign-out. */
export function forgetMailTokens() {
  tokens.clear();
}
