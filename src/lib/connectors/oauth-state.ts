import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/*
 * The `state` of a connector's OAuth round trip: who started it, where to go
 * back to, and a nonce that must also be in this browser's cookie, so a
 * callback can't be replayed into someone else's session. Signed, ten
 * minutes long.
 */

const TTL_MS = 10 * 60_000;
export const STATE_COOKIE = "spectra_connector_state";

function key() {
  const base = process.env.SPECTRA_MASTER_ENCRYPTION_KEY;
  if (!base) throw new Error("CONNECTOR_UNCONFIGURED: Configure SPECTRA_MASTER_ENCRYPTION_KEY.");
  return createHmac("sha256", base).update("spectra-connector-oauth:v1").digest();
}

/** Only a path on this site: an open redirect is a phishing tool. */
export function safeReturn(value: string | null | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || /[\\\t\r\n]/.test(value)) return "/";
  return value.slice(0, 500);
}

export function createState(input: { accountId: string; provider: string; returnTo: string; abilities?: string[] }) {
  const nonce = randomBytes(18).toString("base64url");
  const body = Buffer.from(JSON.stringify({ ...input, nonce, expiresAt: Date.now() + TTL_MS })).toString("base64url");
  const signature = createHmac("sha256", key()).update(body).digest("base64url");
  return { state: `${body}.${signature}`, nonce };
}

export function readState(state: string | null, cookieNonce: string | undefined, provider: string) {
  const [body, signature] = (state ?? "").split(".");
  if (!body || !signature || !cookieNonce) return null;
  const expected = createHmac("sha256", key()).update(body).digest();
  const received = Buffer.from(signature, "base64url");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const value = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      accountId: string; provider: string; returnTo: string; nonce: string; expiresAt: number; abilities?: unknown;
    };
    if (value.provider !== provider || value.expiresAt < Date.now() || value.nonce !== cookieNonce) return null;
    const abilities = Array.isArray(value.abilities) ? value.abilities.filter((entry): entry is string => typeof entry === "string").slice(0, 4) : [];
    return { accountId: value.accountId, returnTo: safeReturn(value.returnTo), abilities };
  } catch {
    return null;
  }
}
