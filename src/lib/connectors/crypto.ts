import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/*
 * Connector tokens (docs/connectors/README.md): encrypted here with
 * SPECTRA_MASTER_ENCRYPTION_KEY, so Convex only ever stores the envelope. The
 * account and provider are the associated data, so an envelope copied onto
 * another account or provider fails to open.
 */

export type TokenEnvelope = { ciphertext: string; nonce: string; authTag: string; keyVersion: number };

export type ConnectorTokens = {
  accessToken: string;
  refreshToken?: string;
  /** When the access token stops working (ms). Notion's don't expire. */
  expiresAt?: number;
  scope?: string;
};

const KEY_VERSION = 1;

function key() {
  const encoded = process.env.SPECTRA_MASTER_ENCRYPTION_KEY;
  if (!encoded) throw new Error("CONNECTOR_UNCONFIGURED: Configure SPECTRA_MASTER_ENCRYPTION_KEY.");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length !== 32) throw new Error("CONNECTOR_UNCONFIGURED: The master key must be 32 base64-encoded bytes.");
  return bytes;
}

const aad = (accountId: string, provider: string, keyVersion: number) =>
  Buffer.from(`spectra-connector-token:v${keyVersion}\n${accountId}\n${provider}`);

export function sealTokens(tokens: ConnectorTokens, accountId: string, provider: string): TokenEnvelope {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(aad(accountId, provider, KEY_VERSION));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    nonce: nonce.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    keyVersion: KEY_VERSION,
  };
}

export function openTokens(envelope: TokenEnvelope, accountId: string, provider: string): ConnectorTokens {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(envelope.nonce, "base64"));
    decipher.setAAD(aad(accountId, provider, envelope.keyVersion));
    decipher.setAuthTag(Buffer.from(envelope.authTag, "base64"));
    const plain = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "base64")), decipher.final()]);
    const value = JSON.parse(plain.toString("utf8")) as ConnectorTokens;
    if (typeof value.accessToken !== "string" || !value.accessToken) throw new Error("empty");
    return value;
  } catch (error) {
    if (String(error).includes("CONNECTOR_UNCONFIGURED")) throw error;
    // An envelope that won't open is a connection to make again, not a retry.
    throw new Error("CONNECTION_REVOKED: The saved sign-in can't be read. Connect again.");
  }
}
