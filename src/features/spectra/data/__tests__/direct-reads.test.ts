import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDirectReads } from "../direct-reads";
import { requestSpectra } from "../request";

const convex = "https://spectra-test.convex.cloud";
const network = vi.fn<typeof fetch>();
const answer = (value: unknown) => new Response(JSON.stringify({ status: "success", value }), { status: 200 });
const asked = () => network.mock.calls.map(([url]) => String(url));

beforeEach(() => {
  vi.stubGlobal("fetch", network);
  setDirectReads({ url: convex, token: async () => "token" });
});
afterEach(() => {
  setDirectReads(null);
  network.mockReset();
  vi.unstubAllGlobals();
});

describe("reads the browser asks Convex for", () => {
  it("answers in the route's own shape without calling the web server", async () => {
    network.mockResolvedValue(answer([{ _id: "a1" }]));
    const response = await requestSpectra("/api/spectra?action=artifacts&placement=all&limit=5", { cache: "no-store" });
    expect(await response.json()).toEqual({ artifacts: [{ _id: "a1" }] });
    expect(asked()).toEqual([`${convex}/api/query`]);
    expect(JSON.parse(String(network.mock.calls[0]![1]!.body))).toMatchObject({ path: "spectraArtifacts:list", args: [{ placement: "all", limit: 5 }] });
  });

  it.each([
    ["Convex refuses it", () => void network.mockResolvedValueOnce(new Response("no", { status: 503 }))],
    ["the body is kept in storage", () => void network.mockResolvedValueOnce(answer({ content: { spectraContentRef: { version: 1 } } }))],
    ["there is no session token yet", () => setDirectReads({ url: convex, token: async () => null })],
    ["nobody is signed in", () => setDirectReads(null)],
  ])("asks the web server when %s", async (_why, arrange) => {
    arrange();
    network.mockResolvedValueOnce(new Response("{}"));
    await requestSpectra("/api/spectra?action=artifact&artifactId=a1");
    expect(asked().at(-1)).toBe("/api/spectra?action=artifact&artifactId=a1");
  });

  it("leaves changes, and reads only the server can answer, to the web server", async () => {
    network.mockImplementation(async () => new Response("{}"));
    await requestSpectra("/api/spectra?action=artifacts", { method: "POST", body: "{}" });
    await requestSpectra("/api/spectra?action=operationConflict&operationId=o1");
    await requestSpectra("/api/spectra?action=constructor");
    await requestSpectra("/api/spectra/calendar?from=1");
    expect(asked()).toHaveLength(4);
    expect(asked().every((url) => url.startsWith("/api/spectra"))).toBe(true);
  });

  it("stops with the caller, and asks nobody else", async () => {
    network.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init!.signal!.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")));
    }));
    const stop = new AbortController();
    const read = requestSpectra("/api/spectra?action=runTabs", { signal: stop.signal });
    await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(1));
    stop.abort();
    await expect(read).rejects.toMatchObject({ name: "AbortError" });
    expect(network).toHaveBeenCalledTimes(1);
  });
});
