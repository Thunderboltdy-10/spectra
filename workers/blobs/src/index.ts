import {
  BLOB_MAX_BYTES,
  blobKeyIsValid,
  signBlobReceipt,
  verifyBlobAddress,
  type BlobMethod,
} from "../../../shared/blob-signing";
import { SPELLING_NAME } from "../../../shared/spelling-files";

/*
 * Spectra's file bytes in R2 (docs/workspace/06-data.md, "Bytes go to R2").
 * Every request carries an address Convex signed for one key, one method and
 * a short time. An upload is measured here and answered with a signed
 * receipt, which is the only thing Convex accepts as proof of what arrived.
 */

/** The part of an R2 bucket this Worker uses, so it can be tested without one. */
type Stored = { size: number; httpEtag: string; httpMetadata?: { contentType?: string; contentEncoding?: string }; range?: unknown };
export type Bucket = {
  head(key: string): Promise<Stored | null>;
  get(key: string, options?: { range?: Headers }): Promise<(Stored & { body: ReadableStream }) | null>;
  put(key: string, body: ArrayBuffer, options?: { httpMetadata?: { contentType?: string }; sha256?: string }): Promise<unknown>;
  delete(key: string): Promise<void>;
};

export interface Env {
  BLOBS: Bucket;
  BLOB_SIGNING_KEY: string;
  /** Pages that may read bytes straight from the browser, comma separated. `https://*.host` stands for any one name before that host. */
  ALLOWED_ORIGINS?: string;
}

const METHODS: Record<string, BlobMethod> = { PUT: "PUT", POST: "PUT", GET: "GET", HEAD: "GET", DELETE: "DELETE" };

/** An address on the list, or one name in front of a host listed with `*.`: ChatGPT and Claude give Spectra's view an address of its own there. */
function mayRead(origin: string, allowed: string[]) {
  const host = /^https:\/\/[a-z0-9-]+\.([a-z0-9.-]+)$/.exec(origin)?.[1];
  return allowed.includes(origin) || (host !== undefined && allowed.includes(`https://*.${host}`));
}

function cors(request: Request, env: Env) {
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  // Always, or a picture shown on a page (which sends no origin) is kept by the
  // browser without the leave to read it, and reading it later is refused.
  const headers = new Headers({ Vary: "Origin" });
  if (origin && (mayRead(origin, allowed) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
    headers.set("Access-Control-Allow-Origin", origin);
    // Browsers read bytes, and upload desktop backups (a signed PUT/POST address).
    headers.set("Access-Control-Allow-Methods", "GET, HEAD, PUT, POST");
    headers.set("Access-Control-Allow-Headers", "Range, Content-Type");
    headers.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, ETag, X-Blob-Size");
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

/*
 * The spelling word lists (shared/spelling-files.ts): public, the same for
 * everyone, and never changed under a name. They are kept gzipped in R2 and
 * unpacked here: Cloudflare's cache drops the note that a body is already
 * packed, so packed ones went out twice packed. Cloudflare packs each answer
 * for the browser on its way out.
 */
type Waiter = { waitUntil(promise: Promise<unknown>): void };
/** Cloudflare's cache in this data centre; absent where the Worker runs outside Cloudflare (tests). */
const edgeCache = () => (globalThis as { caches?: { default?: Cache } }).caches?.default;

async function spelling(request: Request, env: Env, name: string, waiter?: Waiter): Promise<Response> {
  /* A Worker's answer is not cached by Cloudflare on its own, so every new
     browser read the list from R2. Kept in the data centre's cache, a list is
     read from R2 about once per data centre instead. */
  const cache = request.method === "GET" && SPELLING_NAME.test(name) ? edgeCache() : undefined;
  const cacheKey = cache ? new Request(new URL(request.url).origin + "/spelling/" + name + "?plain", { method: "GET" }) : undefined;
  if (cache && cacheKey) {
    const kept = await cache.match(cacheKey);
    if (kept) return kept;
  }
  const answer = await spellingFromStore(request, env, name);
  if (cache && cacheKey && answer.status === 200) {
    const putting = cache.put(cacheKey, answer.clone()).catch(() => undefined);
    if (waiter) waiter.waitUntil(putting);
    else await putting;
  }
  return answer;
}

async function spellingFromStore(request: Request, env: Env, name: string): Promise<Response> {
  const headers = new Headers({ "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" });
  if (request.method === "OPTIONS") {
    headers.set("Access-Control-Allow-Methods", "GET, HEAD");
    return new Response(null, { status: 204, headers });
  }
  if ((request.method !== "GET" && request.method !== "HEAD") || !SPELLING_NAME.test(name)) return reply(404, { error: "not-found" }, headers);
  const object = request.method === "HEAD" ? await env.BLOBS.head(`spelling/${name}`) : await env.BLOBS.get(`spelling/${name}`);
  if (!object) return reply(404, { error: "not-found" }, headers);
  headers.set("Content-Type", "text/plain; charset=utf-8");
  headers.set("ETag", object.httpEtag);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  const body = "body" in object ? (object as { body: ReadableStream }).body : null;
  const plain = body && object.httpMetadata?.contentEncoding === "gzip" ? body.pipeThrough(new DecompressionStream("gzip") as unknown as ReadableWritablePair) : body;
  return new Response(plain, { status: 200, headers });
}

export async function handle(request: Request, env: Env, now = Date.now(), waiter?: Waiter): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/health") return reply(200, { ok: true });
  if (url.pathname.startsWith("/spelling/")) return spelling(request, env, url.pathname.slice("/spelling/".length), waiter);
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

  // The bytes under a key never change, so a copy the browser kept is still right.
  const kept = request.headers.get("If-None-Match");
  if (kept && request.method === "GET") {
    const known = await env.BLOBS.head(key);
    if (known && kept.split(",").some((tag) => tag.trim().replace(/^W\//, "") === known.httpEtag)) {
      headers.set("ETag", known.httpEtag);
      headers.set("Cache-Control", "private, max-age=3600, immutable");
      return new Response(null, { status: 304, headers });
    }
  }

  const range = request.headers.get("Range");
  const object = request.method === "HEAD"
    ? await env.BLOBS.head(key)
    : await env.BLOBS.get(key, range ? { range: request.headers } : {});
  if (!object) return reply(404, { error: "not-found" }, headers);
  const type = object.httpMetadata?.contentType ?? "application/octet-stream";
  headers.set("Content-Type", type);
  headers.set("X-Content-Type-Options", "nosniff");
  // Whoever put it here chose what it is. Opened by itself, a page or a drawing runs nothing at this address.
  if (/html|xml|svg/i.test(type)) headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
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
  fetch: (request: Request, env: Env, context: Waiter) => handle(request, env, Date.now(), context),
};
