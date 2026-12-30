import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { MASTER_KEY, MASTER_KEY_BEFORE } from "@/lib/master-key";
import { ownPath } from "@/lib/own-path";

/*
 * The `state` of a connector's OAuth round trip: who started it, where to go
 * back to, and a nonce. Signed, ten minutes long. The nonce's hash is recorded
 * server-side when the sign-in starts and used once (sign-in.ts), so a state
 * can't be replayed. The browser that started also keeps the nonce in a
 * cookie, which says the answer may go back to the page it came from; the
 * desktop app's sign-ins end in the person's own browser, without it.
 */

const TTL_MS = 10 * 60_000;
export const STATE_COOKIE = "spectra_connector_state";

/** One for each master key, the current one first: a sign-in started just before the key was replaced still ends. */
function signatures(body: string) {
  const keys = [process.env[MASTER_KEY], process.env[MASTER_KEY_BEFORE]].filter(Boolean) as string[];
  if (!process.env[MASTER_KEY]) throw new Error(`CONNECTOR_UNCONFIGURED: Configure ${MASTER_KEY}.`);
  return keys.map((base) => createHmac("sha256", createHmac("sha256", base).update("spectra-connector-oauth:v1").digest()).update(body).digest());
}

export function safeReturn(value: string | null | undefined) {
  return value && ownPath(value) ? value.slice(0, 500) : "/";
}

export function createState(input: { accountId: string; provider: string; returnTo: string; abilities?: string[] }) {
  const nonce = randomBytes(18).toString("base64url");
  const body = Buffer.from(JSON.stringify({ ...input, nonce, expiresAt: Date.now() + TTL_MS })).toString("base64url");
  const signature = signatures(body)[0]!.toString("base64url");
  return { state: `${body}.${signature}`, nonce };
}

export function readState(state: string | null, cookieNonce: string | undefined, provider: string) {
  const [body, signature] = (state ?? "").split(".");
  if (!body || !signature) return null;
  const received = Buffer.from(signature, "base64url");
  if (!signatures(body).some((expected) => received.length === expected.length && timingSafeEqual(received, expected))) return null;
  try {
    const value = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      accountId: string; provider: string; returnTo: string; nonce: string; expiresAt: number; abilities?: unknown;
    };
    if (value.provider !== provider || value.expiresAt < Date.now() || typeof value.nonce !== "string") return null;
    const abilities = Array.isArray(value.abilities) ? value.abilities.filter((entry): entry is string => typeof entry === "string").slice(0, 4) : [];
    return {
      accountId: value.accountId, returnTo: safeReturn(value.returnTo), abilities,
      codeHash: codeHashOf(value.nonce),
      /** The browser that started the sign-in is the one it ended in. */
      sameBrowser: Boolean(cookieNonce) && cookieNonce === value.nonce,
    };
  } catch {
    return null;
  }
}

/** What the server keeps of a sign-in's nonce. */
export function codeHashOf(nonce: string) {
  return createHash("sha256").update(`spectra-connector-sign-in:${nonce}`).digest("base64url");
}
