// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const wire = vi.hoisted(() => ({ asked: [] as Array<{ host: string; headers: Record<string, string>; address: string }>, answers: {} as Record<string, { status: number; headers: Record<string, string>; body?: string }> }));
/* The connection itself: asks the lookup it was given, as node does, then answers from the list. */
vi.mock("node:https", async () => {
  const { EventEmitter } = await import("node:events");
  const { Readable } = await import("node:stream");
  return {
    request: (url: URL, options: { lookup: (host: string, options: object, done: (error: Error | null, address: string) => void) => void; headers: Record<string, string> }, done: (answer: unknown) => void) => {
      const request = Object.assign(new EventEmitter(), {
        end: () =>
          options.lookup(url.hostname, {}, (error, address) => {
            if (error) return void request.emit("error", error);
            wire.asked.push({ host: url.host, headers: options.headers, address });
            const answer = wire.answers[url.toString()]!;
            done(Object.assign(Readable.from([Buffer.from(answer.body ?? "")]), { statusCode: answer.status, headers: answer.headers }));
          }),
      });
      return request;
    },
  };
});

import { publicFetch } from "@/lib/public-fetch";

const names: Record<string, string[]> = { "page.test": ["93.184.216.34"], "next.test": ["93.184.216.35"], "inside.test": ["10.0.0.7"], "half.test": ["93.184.216.34", "169.254.169.254"] };
const resolve = (host: string, done: (error: Error | null, found: Array<{ address: string; family: number }>) => void) => done(null, (names[host] ?? []).map((address) => ({ address, family: 4 })));
const ask = (url: string, more: object = {}) => publicFetch(url, { signal: AbortSignal.timeout(2_000), resolve, ...more });

describe("a request to an address somebody else chose", () => {
  it("connects to the address it judged, and answers with the page", async () => {
    wire.asked.length = 0;
    wire.answers["https://page.test/a"] = { status: 200, headers: { "content-type": "text/html" }, body: "hello" };
    const { response, url } = await ask("https://page.test/a");
    expect(await response.text()).toBe("hello");
    expect(url.toString()).toBe("https://page.test/a");
    expect(wire.asked[0]!.address).toBe("93.184.216.34");
  });

  it("reaches nothing private: by name, by number, or by one address among several", async () => {
    wire.asked.length = 0;
    for (const url of ["https://inside.test/", "https://half.test/", "https://127.0.0.1/", "https://169.254.169.254/latest", "https://[::1]/", "https://[::ffff:10.0.0.1]/", "https://0x7f000001/", "http://page.test/", "https://me:key@page.test/", "file:///etc/hosts"])
      await expect(ask(url), url).rejects.toThrow("EGRESS_BLOCKED");
    expect(wire.asked).toEqual([]);
  });

  it("judges every redirect too, and tells the next address no key", async () => {
    wire.asked.length = 0;
    wire.answers["https://page.test/on"] = { status: 302, headers: { location: "https://next.test/b" } };
    wire.answers["https://next.test/b"] = { status: 200, headers: {}, body: "there" };
    const { response, url } = await ask("https://page.test/on", { redirects: 2, headers: { accept: "text/html", "auth-token": "made-up" } });
    expect(await response.text()).toBe("there");
    expect(url.host).toBe("next.test");
    expect(wire.asked.map((one) => one.headers["auth-token"])).toEqual(["made-up", undefined]);
    for (const location of ["https://inside.test/", "https://169.254.169.254/", "http://next.test/b", "file:///etc/hosts"]) {
      wire.answers["https://page.test/off"] = { status: 302, headers: { location } };
      await expect(ask("https://page.test/off", { redirects: 2 }), location).rejects.toThrow("EGRESS_BLOCKED");
    }
  });

  it("follows no more redirects than it was given", async () => {
    wire.answers["https://page.test/round"] = { status: 302, headers: { location: "https://page.test/round" } };
    wire.asked.length = 0;
    expect((await ask("https://page.test/round", { redirects: 3 })).response.status).toBe(302);
    expect(wire.asked).toHaveLength(4);
    expect((await ask("https://page.test/round")).response.headers.get("location")).toBe("https://page.test/round");
  });
});
