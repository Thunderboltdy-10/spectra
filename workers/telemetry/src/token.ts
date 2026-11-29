/*
 * Short-lived read tokens (09, "Where the data lives"): Convex signs one for a
 * superadmin or a school's admin, the Worker checks it. Viewing a dashboard then costs no Convex
 * reads beyond the token. `payload.signature`, both base64url; the payload is
 * `{ scope, exp }` with `exp` in milliseconds.
 */

const encoder = new TextEncoder();

function base64url(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(text: string) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

async function key(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

/** A superadmin reads everything; a school's admins read only that school's meters. */
export type TokenScope = "superadmin" | `school:${string}`;

const SCOPE_PATTERN = /^(superadmin|school:[a-z0-9]{1,64})$/;

export async function signToken(secret: string, scope: TokenScope, exp: number) {
  const payload = base64url(encoder.encode(JSON.stringify({ scope, exp })));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), encoder.encode(payload)));
  return `${payload}.${base64url(signature)}`;
}

export async function verifyToken(secret: string, token: string, now: number): Promise<TokenScope | null> {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  let valid = false;
  try {
    valid = await crypto.subtle.verify("HMAC", await key(secret), fromBase64url(signature), encoder.encode(payload));
  } catch {
    return null;
  }
  if (!valid) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(fromBase64url(payload))) as { scope?: unknown; exp?: unknown };
    if (typeof body.scope !== "string" || !SCOPE_PATTERN.test(body.scope) || typeof body.exp !== "number" || body.exp <= now) return null;
    return body.scope as TokenScope;
  } catch {
    return null;
  }
}

/** Convex's log stream signs the raw body: `sha256=<hex HMAC-SHA256>`. */
export async function verifyStreamSignature(secret: string, body: string, header: string | null) {
  if (!header?.startsWith("sha256=")) return false;
  const hex = header.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const expected = Uint8Array.from(hex.match(/../g)!.map((pair) => parseInt(pair, 16)));
  return crypto.subtle.verify("HMAC", await key(secret), expected, encoder.encode(body));
}

/** Equal-time comparison for shared secrets sent as bearer tokens. */
export function sameSecret(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index++) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}
