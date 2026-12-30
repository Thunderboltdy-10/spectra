import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/*
 * What SPECTRA_MASTER_ENCRYPTION_KEY locks: people's connector tokens, the
 * schools' secrets and the talks the AI keeps (they last 30 days at most and are
 * begun anew when they don't open, so the job leaves them). Anything else kept
 * under it has to be added to scripts/ops/reseal.ts. While that key is being replaced (docs/RUNBOOK.md,
 * "Replacing keys"), SPECTRA_MASTER_ENCRYPTION_KEY_BEFORE holds the one before
 * it: values open with either, and are only ever locked with the current one.
 * Only the server and scripts/ops/reseal.ts use this.
 */

export type Sealed = { ciphertext: string; nonce: string; authTag: string; keyVersion: number };
type Env = Record<string, string | undefined>;

export const MASTER_KEY = "SPECTRA_MASTER_ENCRYPTION_KEY";
export const MASTER_KEY_BEFORE = "SPECTRA_MASTER_ENCRYPTION_KEY_BEFORE";
export const MASTER_KEY_INVALID = "MASTER_KEY_INVALID";

function bytesOf(env: Env, name: string) {
  const value = env[name]?.trim();
  if (!value) return null;
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error(`${MASTER_KEY_INVALID}: ${name} must be 32 base64-encoded bytes.`);
  return key;
}

/** The current key first, then the one before it while it is being replaced. */
export function masterKeys(env: Env = process.env): [Buffer, ...Buffer[]] {
  const current = bytesOf(env, MASTER_KEY);
  if (!current) throw new Error(`${MASTER_KEY_INVALID}: Configure ${MASTER_KEY}.`);
  const before = bytesOf(env, MASTER_KEY_BEFORE);
  return before ? [current, before] : [current];
}

/** Who a value belongs to is locked in with it: copied onto somebody else, it doesn't open. */
export const tokenOwner = (accountId: string, provider: string) => (keyVersion: number) =>
  `spectra-connector-token:v${keyVersion}\n${accountId}\n${provider}`;
export const schoolSecretOwner = (schoolId: string, purpose: string) => (keyVersion: number) =>
  `spectra-secret|${schoolId}|${purpose}|${keyVersion}`;
export const talkOwner = (threadId: string, seq: number) => `spectra-talk|${threadId}|${seq}`;
export type Owner = (keyVersion: number) => string;

export function lock(value: string, owner: Owner, keyVersion: number, key = masterKeys()[0]): Sealed {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(owner(keyVersion)));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { ciphertext: ciphertext.toString("base64"), nonce: nonce.toString("base64"), authTag: cipher.getAuthTag().toString("base64"), keyVersion };
}

/** The same for bytes: the nonce, the tag and what is locked, one after the other. */
export function lockBytes(value: Uint8Array, owner: string, key = masterKeys()[0]): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(owner));
  const locked = Buffer.concat([cipher.update(value), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), locked]);
}

export function unlockBytes(sealed: Uint8Array, owner: string, keys: Buffer[] = masterKeys()): Buffer | null {
  for (const key of keys) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(owner));
      decipher.setAuthTag(sealed.subarray(12, 28));
      return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]);
    } catch {
      // Not this key.
    }
  }
  return null;
}

/** The value and which key opened it (0 is the current one), or null when none does. */
export function unlock(sealed: Sealed, owner: Owner, keys: Buffer[] = masterKeys()): { value: string; key: number } | null {
  for (const [index, key] of keys.entries()) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.nonce, "base64"), { authTagLength: 16 });
      decipher.setAAD(Buffer.from(owner(sealed.keyVersion)));
      decipher.setAuthTag(Buffer.from(sealed.authTag, "base64"));
      return { value: Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]).toString("utf8"), key: index };
    } catch {
      // Not this key.
    }
  }
  return null;
}
