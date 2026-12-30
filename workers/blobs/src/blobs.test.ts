import { describe, expect, it } from "vitest";
import { handle, type Env } from "./index";
import { blobAddress, readBlobReceipt } from "../../../shared/blob-signing";

const SECRET = "test-signing-key";
const ORIGIN = "https://blobs.test";
const KEY = "p/account1/0f8e7d6c-5b4a-4321-9876-abcdefabcdef";
const now = Date.UTC(2026, 10, 29, 12);

function bucket() {
  const kept = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  const object = (key: string) => {
    const row = kept.get(key);
    return row ? { key, size: row.bytes.length, httpEtag: `"${key}"`, httpMetadata: { contentType: row.contentType } } : null;
  };
  const BLOBS = {
    async head(key: string) { return object(key); },
    async get(key: string) {
      const row = kept.get(key);
      return row ? { ...object(key)!, body: new Blob([row.bytes as Uint8Array<ArrayBuffer>]).stream() } : null;
    },
    async put(key: string, body: ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }) {
      kept.set(key, { bytes: new Uint8Array(body), contentType: options?.httpMetadata?.contentType });
      return object(key);
    },
    async delete(key: string) { kept.delete(key); },
  } as unknown as Env["BLOBS"];
  return { kept, env: { BLOBS, BLOB_SIGNING_KEY: SECRET } as Env };
}

const address = (method: "PUT" | "GET" | "DELETE", expires = now + 60_000, key = KEY) => blobAddress(ORIGIN, SECRET, method, key, expires);

describe("the blob Worker", () => {
  it("serves the spelling lists to anyone, only under their names", async () => {
    const { env } = bucket();
    await env.BLOBS.put("spelling/en-0123456789.txt", new TextEncoder().encode("apple0").buffer as ArrayBuffer);
    await env.BLOBS.put("spelling/secret.txt", new TextEncoder().encode("no").buffer as ArrayBuffer);
    const read = await handle(new Request(`${ORIGIN}/spelling/en-0123456789.txt`, { headers: { Origin: "https://elsewhere.test" } }), env, now);
    expect(read.status).toBe(200);
    expect(read.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(read.headers.get("Cache-Control")).toContain("immutable");
    expect(await read.text()).toBe("apple0");
    expect((await handle(new Request(`${ORIGIN}/spelling/secret.txt`), env, now)).status).toBe(404);
    expect((await handle(new Request(`${ORIGIN}/spelling/../p/x`), env, now)).status).toBe(404);
    expect((await handle(new Request(`${ORIGIN}/spelling/en-0123456789.txt`, { method: "PUT", body: "x" }), env, now)).status).toBe(404);
  });

  it("stores an upload once and signs what it measured", async () => {
    const { env, kept } = bucket();
    const put = await handle(new Request(await address("PUT"), { method: "POST", body: "hello", headers: { "Content-Type": "text/plain" } }), env, now);
    expect(put.status).toBe(200);
    const { receipt } = (await put.json()) as { receipt: string };
    expect(await readBlobReceipt(SECRET, receipt)).toEqual({
      key: KEY, bytes: 5, mediaType: "text/plain",
      sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    });
    expect(kept.size).toBe(1);
    const again = await handle(new Request(await address("PUT"), { method: "PUT", body: "other" }), env, now);
    expect(again.status).toBe(409);
  });

  it("sends nothing again to a browser that still has the bytes", async () => {
    const { env } = bucket();
    await env.BLOBS.put(KEY, new TextEncoder().encode("hello").buffer as ArrayBuffer);
    const first = await handle(new Request(await address("GET")), env, now);
    expect(await first.text()).toBe("hello");
    const etag = first.headers.get("ETag")!;
    const second = await handle(new Request(await address("GET"), { headers: { "If-None-Match": etag } }), env, now);
    expect(second.status).toBe(304);
    expect(await second.text()).toBe("");
    const other = await handle(new Request(await address("GET"), { headers: { "If-None-Match": '"old"' } }), env, now);
    expect(other.status).toBe(200);
    // Without the signature a known tag opens nothing.
    expect((await handle(new Request(`${ORIGIN}/b/${KEY}`, { headers: { "If-None-Match": etag } }), env, now)).status).not.toBe(304);
  });

  it("reads and deletes only with an address made for that", async () => {
    const { env } = bucket();
    await handle(new Request(await address("PUT"), { method: "PUT", body: "hello" }), env, now);
    const read = await handle(new Request(await address("GET")), env, now);
    expect(read.status).toBe(200);
    expect(await read.text()).toBe("hello");
    // An upload address does not read, and a delete address does not write.
    expect((await handle(new Request(await address("PUT")), env, now)).status).toBe(403);
    expect((await handle(new Request(await address("DELETE"), { method: "PUT", body: "x" }), env, now)).status).toBe(403);
    expect((await handle(new Request(await address("DELETE"), { method: "DELETE" }), env, now)).status).toBe(204);
    expect((await handle(new Request(await address("GET")), env, now)).status).toBe(404);
  });

  it("refuses an expired, altered or foreign address", async () => {
    const { env } = bucket();
    expect((await handle(new Request(await address("GET", now - 1)), env, now)).status).toBe(403);
    const other = (await address("GET")).replace(KEY, "p/account2/0f8e7d6c-5b4a-4321-9876-abcdefabcdef");
    expect((await handle(new Request(other), env, now)).status).toBe(403);
    const forged = await blobAddress(ORIGIN, "not-the-key", "GET", KEY, now + 60_000);
    expect((await handle(new Request(forged), env, now)).status).toBe(403);
    expect((await handle(new Request(`${ORIGIN}/b/..%2Fescape?e=1&s=x`), env, now)).status).toBe(404);
  });

  it("lets a Spectra page upload from the browser and read the receipt", async () => {
    const { env } = bucket();
    const page = { ...env, ALLOWED_ORIGINS: "https://spectra.ink" };
    const preflight = await handle(new Request(await address("PUT"), {
      method: "OPTIONS",
      headers: { Origin: "https://spectra.ink", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type" },
    }), page, now);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe("https://spectra.ink");
    expect(preflight.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(preflight.headers.get("Access-Control-Allow-Headers")).toContain("Content-Type");
    const put = await handle(new Request(await address("PUT"), {
      method: "POST", body: "backup", headers: { Origin: "https://spectra.ink", "Content-Type": "application/json" },
    }), page, now);
    expect(put.status).toBe(200);
    expect(put.headers.get("Access-Control-Allow-Origin")).toBe("https://spectra.ink");
    // Another site gets no CORS grant, so its page can't read the answer.
    const foreign = await handle(new Request(await address("GET"), { headers: { Origin: "https://elsewhere.test" } }), page, now);
    expect(foreign.headers.get("Access-Control-Allow-Origin")).toBeNull();
    // A copy kept from a plain picture must not answer a page that reads it.
    expect(foreign.headers.get("Vary")).toBe("Origin");
  });

  it("lets a page or a drawing somebody uploaded run nothing at its own address", async () => {
    const { env } = bucket();
    const policy = async (type: string) => {
      await env.BLOBS.put(KEY, new TextEncoder().encode("<script>1</script>").buffer as ArrayBuffer, { httpMetadata: { contentType: type } });
      const got = await handle(new Request(await address("GET")), env, now);
      expect(got.headers.get("X-Content-Type-Options")).toBe("nosniff");
      return got.headers.get("Content-Security-Policy");
    };
    for (const type of ["text/html; charset=utf-8", "image/svg+xml", "application/xhtml+xml"]) expect(await policy(type)).toContain("sandbox");
    for (const type of ["image/png", "application/pdf"]) expect(await policy(type)).toBeNull();
  });

  it("lets Spectra's view inside Claude and ChatGPT upload, and nothing that only looks like it", async () => {
    const { env } = bucket();
    const page = { ...env, ALLOWED_ORIGINS: "https://spectra.ink,https://*.claudemcpcontent.com,https://*.web-sandbox.oaiusercontent.com" };
    const allowed = async (origin: string) =>
      (await handle(new Request(await address("PUT"), { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST" } }), page, now)).headers.get("Access-Control-Allow-Origin");
    for (const origin of ["https://0a1b2c.claudemcpcontent.com", "https://mcp-endpoint-0a1b2c.web-sandbox.oaiusercontent.com"]) expect(await allowed(origin)).toBe(origin);
    for (const origin of ["https://claudemcpcontent.com", "http://0a1b.claudemcpcontent.com", "https://a.b.claudemcpcontent.com", "https://a.claudemcpcontent.com.evil.example", "https://evilclaudemcpcontent.com", "https://x.oaiusercontent.com", "null"])
      expect(await allowed(origin)).toBeNull();
  });
});

describe("spelling lists at the edge", () => {
  it("go out unpacked, with nothing said of packing", async () => {
    const { env } = bucket();
    const packed = await new Response(new Response("apple").body!.pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    const get = env.BLOBS.get.bind(env.BLOBS);
    await env.BLOBS.put("spelling/en-0123456789.txt", packed);
    env.BLOBS.get = (async (key: string) => {
      const found = await get(key);
      return found && { ...found, httpEtag: found.httpEtag, httpMetadata: { contentEncoding: "gzip" } };
    }) as typeof env.BLOBS.get;
    const read = await handle(new Request(`${ORIGIN}/spelling/en-0123456789.txt`), env, now);
    expect(read.headers.get("Content-Encoding")).toBeNull();
    expect(await read.text()).toBe("apple");
  });

  it("read R2 once and then answer from the data centre's cache", async () => {
    const { env } = bucket();
    await env.BLOBS.put("spelling/en-0123456789.txt", new TextEncoder().encode("apple").buffer as ArrayBuffer);
    let reads = 0;
    const get = env.BLOBS.get.bind(env.BLOBS);
    env.BLOBS.get = ((key: string) => ((reads += 1), get(key))) as typeof env.BLOBS.get;
    const kept = new Map<string, Response>();
    const cache = {
      async match(request: Request) { return kept.get(request.url)?.clone(); },
      async put(request: Request, response: Response) { kept.set(request.url, response); },
    };
    const holder = globalThis as { caches?: unknown };
    const before = holder.caches;
    holder.caches = { default: cache };
    try {
      const first = await handle(new Request(`${ORIGIN}/spelling/en-0123456789.txt`), env, now);
      const second = await handle(new Request(`${ORIGIN}/spelling/en-0123456789.txt`), env, now);
      expect(await first.text()).toBe("apple");
      expect(await second.text()).toBe("apple");
      expect(reads).toBe(1);
      expect((await handle(new Request(`${ORIGIN}/spelling/secret.txt`), env, now)).status).toBe(404);
    } finally {
      holder.caches = before;
    }
  });
});
