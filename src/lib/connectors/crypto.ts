import "server-only";

import { lock, MASTER_KEY_INVALID, tokenOwner, unlock, type Sealed } from "@/lib/master-key";

/*
 * Connector tokens (docs/connectors/README.md): encrypted here with
 * SPECTRA_MASTER_ENCRYPTION_KEY, so Convex only ever stores the envelope. The
 * account and provider are the associated data, so an envelope copied onto
 * another account or provider fails to open.
 */

export type TokenEnvelope = Sealed;

export type ConnectorTokens = {
  accessToken: string;
  refreshToken?: string;
  /** When the access token stops working (ms). Notion's don't expire. */
  expiresAt?: number;
  scope?: string;
};

const KEY_VERSION = 1;

function configured<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(MASTER_KEY_INVALID)) throw new Error(error.message.replace(MASTER_KEY_INVALID, "CONNECTOR_UNCONFIGURED"));
    throw error;
  }
}

export const sealTokens = (tokens: ConnectorTokens, accountId: string, provider: string): TokenEnvelope =>
  configured(() => lock(JSON.stringify(tokens), tokenOwner(accountId, provider), KEY_VERSION));

export function openTokens(envelope: TokenEnvelope, accountId: string, provider: string): ConnectorTokens {
  const opened = configured(() => unlock(envelope, tokenOwner(accountId, provider)));
  const tokens = opened ? (JSON.parse(opened.value) as ConnectorTokens) : null;
  // An envelope that won't open is a connection to make again, not a retry.
  if (typeof tokens?.accessToken !== "string" || !tokens.accessToken) throw new Error("CONNECTION_REVOKED: The saved sign-in can't be read. Connect again.");
  return tokens;
}
