import {
  BLOB_MAX_BYTES,
  blobKeyIsValid,
  signBlobReceipt,
  verifyBlobAddress,
  type BlobMethod,
} from "../../../shared/blob-signing";

/*
 * Spectra's file bytes in R2 (docs/workspace/06-data.md, "Bytes go to R2").
 * Every request carries an address Convex signed for one key, one method and
 * a short time. An upload is measured here and answered with a signed
 * receipt, which is the only thing Convex accepts as proof of what arrived.
 */

/** The part of an R2 bucket this Worker uses, so it can be tested without one. */
type Stored = { size: number; httpEtag: string; httpMetadata?: { contentType?: string }; range?: unknown };
export type Bucket = {
  head(key: string): Promise<Stored | null>;
  get(key: string, options?: { range?: Headers }): Promise<(Stored & { body: ReadableStream }) | null>;
  put(key: string, body: ArrayBuffer, options?: { httpMetadata?: { contentType?: string }; sha256?: string }): Promise<unknown>;
  delete(key: string): Promise<void>;
};

export interface Env {
  BLOBS: Bucket;
  BLOB_SIGNING_KEY: string;
  /** Pages that may read bytes straight from the browser, comma separated. */
  ALLOWED_ORIGINS?: string;
}

const METHODS: Record<string, BlobMethod> = { PUT: "PUT", POST: "PUT", GET: "GET", HEAD: "GET", DELETE: "DELETE" };

function cors(request: Request, env: Env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  const headers = new Headers();
  if (origin && (allowed.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
    headers.set("Access-Control-Allow-Origin", origin);
    // Browsers read bytes, and upload desktop backups (a signed PUT/POST address).
    headers.set("Access-Control-Allow-Methods", "GET, HEAD, PUT, POST");
    headers.set("Access-Control-Allow-Headers", "Range, Content-Type");
    headers.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, ETag, X-Blob-Size");
    headers.set("Vary", "Origin");
  }
  return headers;
}

function reply(status: number, body: unknown, headers = new Headers()) {
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(body), { status, headers });
}

async function sha256Hex(bytes: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function handle(request: Request, env: Env, now = Date.now()): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health") return reply(200, { ok: true });
  const headers = cors(request, env);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const method = METHODS[request.method];
  const key = url.pathname.startsWith("/b/") ? decodeURIComponent(url.pathname.slice(3)) : "";
  if (!method || !blobKeyIsValid(key)) return reply(404, { error: "not-found" }, headers);
  const expires = Number(url.searchParams.get("e"));
  const signature = url.searchParams.get("s") ?? "";
  if (!env.BLOB_SIGNING_KEY || !(await verifyBlobAddress(env.BLOB_SIGNING_KEY, method, key, expires, signature, now)))
    return reply(403, { error: "address-expired" }, headers);

  if (method === "PUT") {
    const declared = Number(request.headers.get("Content-Length") ?? "0");
    if (declared > BLOB_MAX_BYTES) return reply(413, { error: "too-large" }, headers);
    // A key is written once. A second upload to it could change bytes Convex already trusts.
    if (await env.BLOBS.head(key)) return reply(409, { error: "exists" }, headers);
    const body = await request.arrayBuffer();
    if (body.byteLength > BLOB_MAX_BYTES) return reply(413, { error: "too-large" }, headers);
    const sha256 = await sha256Hex(body);
    const mediaType = (request.headers.get("Content-Type") ?? "application/octet-stream").slice(0, 120);
    await env.BLOBS.put(key, body, { httpMetadata: { contentType: mediaType }, sha256 });
    const receipt = await signBlobReceipt(env.BLOB_SIGNING_KEY, { key, bytes: body.byteLength, sha256, mediaType });
    return reply(200, { receipt, bytes: body.byteLength, sha256 }, headers);
  }

  if (method === "DELETE") {
    await env.BLOBS.delete(key);
    return new Response(null, { status: 204 });
  }

  const range = request.headers.get("Range");
  const object = request.method === "HEAD"
    ? await env.BLOBS.head(key)
    : await env.BLOBS.get(key, range ? { range: request.headers } : {});
  if (!object) return reply(404, { error: "not-found" }, headers);
  headers.set("Content-Type", object.httpMetadata?.contentType ?? "application/octet-stream");
  headers.set("ETag", object.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  // Cloudflare drops Content-Length from some HEAD answers; this one it keeps.
  headers.set("X-Blob-Size", String(object.size));
  // The address itself expires; the bytes under a key never change.
  headers.set("Cache-Control", "private, max-age=3600, immutable");
  const body = "body" in object ? (object as { body: ReadableStream }).body : null;
  const part = object.range as { offset?: number; length?: number } | undefined;
  if (range && part && body) {
    const offset = part.offset ?? 0;
    const length = part.length ?? object.size - offset;
    headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(body, { status: 206, headers });
  }
  headers.set("Content-Length", String(object.size));
  return new Response(body, { status: 200, headers });
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
};
