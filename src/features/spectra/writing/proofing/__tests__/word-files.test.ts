import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readWordFile } from "../word-files";

const LIST = "apple1\ntax0\nthe0";
afterEach(() => vi.unstubAllGlobals());

describe("a word list", () => {
  it("reads the same whether it arrives plain or still packed", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(LIST)));
    expect(await readWordFile("en")).toBe(LIST);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(gzipSync(LIST)))));
    expect(await readWordFile("en")).toBe(LIST);
  });

  it("heals a packed one already kept on the device", async () => {
    vi.stubGlobal("caches", { open: async () => ({ match: async () => new Response(new Uint8Array(gzipSync(LIST))) }) });
    const fetching = vi.fn();
    vi.stubGlobal("fetch", fetching);
    expect(await readWordFile("en")).toBe(LIST);
    expect(fetching).not.toHaveBeenCalled();
  });
});
