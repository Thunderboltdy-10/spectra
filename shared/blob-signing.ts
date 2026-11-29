/*
 * File bytes live in R2 (docs/workspace/06-data.md, "Bytes go to R2"). Convex
 * never talks to R2 itself. It signs short-lived addresses for the blob
 * Worker, and the Worker signs back what it stored: a receipt that lets Convex
 * trust the size and hash of an upload it never saw. Both sides share one
 * secret and this file, so a change to the format lands in both at once.
 */

export type BlobMethod = "PUT" | "GET" | "DELETE";

/** An upload address is good for this long after it is made. */
export const BLOB_UPLOAD_TTL_MS = 15 * 60_000;
/** A read address stays good at least this long. */
export const BLOB_READ_TTL_MS = 60 * 60_000;
/** Read addresses end on these steps, so a cached query hands out a working one. */
const READ_STEP_MS = 10 * 60_000;
/** The Worker refuses a body over this; anything larger stays where it is. */
export const BLOB_MAX_BYTES = 95 * 1024 * 1024;

export type BlobReceipt = { key: string; bytes: number; sha256: string; mediaType: string };

const KEY = /^[a-z][a-z0-9]*\/[a-z0-9_-]{1,64}\/[a-z0-9-]{8,64}$/i;

/** A key Spectra made: `<kind>/<owner>/<random>`, nothing a path could escape from. */
export function blobKeyIsValid(key: string) {
  return KEY.test(key);
}

/** When a read address made now should end: a whole step past the hour. */
export function blobReadExpiry(now: number) {
  return Math.ceil((now + BLOB_READ_TTL_MS) / READ_STEP_MS) * READ_STEP_MS;
}

const encoder = new TextEncoder();

async function sign(secret: string, text: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
  return [...mac].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index++) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

function toBase64Url(text: string) {
  let binary = "";
  for (const byte of encoder.encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string) {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

export function signBlobAddress(secret: string, method: BlobMethod, key: string, expires: number) {
  return sign(secret, `address\n${method}\n${key}\n${expires}`);
}

/** The full address for one key and one method. */
export async function blobAddress(origin: string, secret: string, method: BlobMethod, key: string, expires: number) {
  const signature = await signBlobAddress(secret, method, key, expires);
  return `${origin.replace(/\/+$/, "")}/b/${key}?e=${expires}&s=${signature}`;
}

export async function verifyBlobAddress(secret: string, method: BlobMethod, key: string, expires: number, signature: string, now: number) {
  if (!blobKeyIsValid(key) || !Number.isSafeInteger(expires) || expires < now) return false;
  return same(await signBlobAddress(secret, method, key, expires), signature);
}

export async function signBlobReceipt(secret: string, receipt: BlobReceipt) {
  const body = toBase64Url(JSON.stringify(receipt));
  return `${body}.${await sign(secret, `receipt\n${body}`)}`;
}

/** What the Worker says it stored, or null when the receipt is not its own. */
export async function readBlobReceipt(secret: string, token: string): Promise<BlobReceipt | null> {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined) return null;
  if (!same(await sign(secret, `receipt\n${body}`), signature)) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(body)) as Partial<BlobReceipt>;
    if (typeof parsed.key !== "string" || !blobKeyIsValid(parsed.key)) return null;
    if (!Number.isSafeInteger(parsed.bytes) || (parsed.bytes as number) < 0) return null;
    if (typeof parsed.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(parsed.sha256)) return null;
    return { key: parsed.key, bytes: parsed.bytes as number, sha256: parsed.sha256, mediaType: String(parsed.mediaType ?? "application/octet-stream").slice(0, 120) };
  } catch {
    return null;
  }
}
