import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { EncryptJWT, jwtDecrypt, type JWTPayload } from "jose";

/*
 * Every token the MCP side hands out: encrypted, short-lived and good for one
 * purpose. They carry who and which grant, never rights: the grant row
 * (convex/assistantGrants.ts) is read on every use, so ending it ends them.
 */

export type TokenKind = "client" | "request" | "code" | "access" | "refresh" | "ticket" | "view";

function secret(purpose: string) {
  const base = process.env.SPECTRA_COLLAB_TOKEN_SECRET?.trim();
  if (!base || base.length < 32) throw new Error("ASSISTANT_CONFIG_MISSING: Configure SPECTRA_COLLAB_TOKEN_SECRET.");
  return createHmac("sha256", base).update(purpose).digest();
}

/** `audience` is the public address the token was made for; it is refused anywhere else. */
export async function sealToken(kind: TokenKind, audience: string, claims: JWTPayload, seconds: number) {
  return new EncryptJWT(claims)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuer("spectra-assistants")
    .setAudience(`${kind}:${audience}`)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1_000) + seconds)
    .encrypt(secret("spectra-assistants:tokens:v1"));
}

/** The claims, or null for a token that is expired, altered, or made for something else. */
export async function openToken<T extends object>(kind: TokenKind, audience: string, token: unknown): Promise<T | null> {
  if (typeof token !== "string" || !token || token.length > 6_000) return null;
  try {
    const { payload } = await jwtDecrypt(token, secret("spectra-assistants:tokens:v1"), {
      issuer: "spectra-assistants",
      audience: `${kind}:${audience}`,
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    return payload as T;
  } catch {
    return null;
  }
}

export const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url");

/** What the door in front (workers/assistants, or scripts/local/mcp-gateway.mjs) proves itself with. */
export function gatewayKeyMatches(sent: string | null) {
  const expected = secret("spectra-assistants:gateway:v1");
  const received = Buffer.from(sent ?? "", "base64url");
  return received.length === expected.length && timingSafeEqual(received, expected);
}
