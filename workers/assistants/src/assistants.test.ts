import { afterEach, describe, expect, it, vi } from "vitest";
import { buildsToKeep } from "../view.mjs";
import door, { type Env } from "./index";

const env: Env = { GATEWAY_KEY: "key", PUBLIC_ORIGIN: "https://mcp.example", APP_URL: "https://app.example", REALTIME_URL: "https://rooms.example" };
const upstream = vi.fn(async (_to: URL, _init?: RequestInit) => new Response("{}", { status: 200, headers: { "set-cookie": "a=b", "x-kept": "1" } }));
const ask = (path: string, init?: RequestInit, to = env) => door.fetch(new Request(`https://mcp.example${path}`, init), to);

afterEach(() => vi.unstubAllGlobals());

describe("the public door for ChatGPT and Claude", () => {
  const open = () => {
    upstream.mockClear();
    vi.stubGlobal("fetch", upstream);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  };

  it("passes a call on with its key, and leaves cookies and addresses behind", async () => {
    open();
    const answer = await ask("/mcp", { method: "POST", body: '{"method":"tools/call","params":{"name":"search"}}', headers: { authorization: "Bearer t", cookie: "s=1", "cf-connecting-ip": "1.2.3.4", "x-spectra-gateway-key": "forged", "x-spectra-public-origin": "https://evil.example" } });
    const [to, init] = upstream.mock.calls[0]!;
    expect(String(to)).toBe("https://app.example/api/assistants/mcp");
    expect(Object.fromEntries(init!.headers as Headers)).toMatchObject({ authorization: "Bearer t", "x-spectra-gateway-key": "key", "x-spectra-public-origin": "https://mcp.example" });
    for (const name of ["cookie", "cf-connecting-ip"]) expect((init!.headers as Headers).has(name)).toBe(false);
    expect(answer.headers.has("set-cookie")).toBe(false);
    expect(answer.headers.get("x-kept")).toBe("1");
  });

  it("answers 404 to the rest, on another address and without its key", async () => {
    open();
    for (const path of ["/", "/api/spectra/run", "/dashboard", "/view/assets/gone.js", "/_spectra/health", "/_spectra/convex/api/storage/abc"]) expect((await ask(path)).status, path).toBe(404);
    expect((await door.fetch(new Request("https://spectra-assistants.workers.dev/mcp", { method: "POST" }), env)).status).toBe(404);
    expect((await ask("/mcp", { method: "POST" }, { ...env, GATEWAY_KEY: "" })).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses a call that is too long, whatever length it claims", async () => {
    open();
    expect((await ask("/mcp", { method: "POST", body: "x".repeat(600 * 1024) })).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
    expect((await ask("/view/api/imports", { method: "POST", body: "x".repeat(600 * 1024) })).status).toBe(200);
  });

  it("joins rooms and computers on the realtime server, and no live data without a local Convex", async () => {
    open();
    const socket = { headers: { upgrade: "websocket", "sec-websocket-protocol": "p", origin: "https://host.example" } };
    await ask("/_spectra/realtime", socket);
    await ask("/_spectra/agent-hub/browser?ticket=1", socket);
    expect(upstream.mock.calls.map(([to]) => String(to))).toEqual(["https://rooms.example/", "https://rooms.example/_spectra/agent-hub/browser?ticket=1"]);
    expect(Object.fromEntries(upstream.mock.calls[0]![1]!.headers as Headers)).toEqual({ upgrade: "websocket", "sec-websocket-protocol": "p" });
    expect((await ask("/_spectra/convex/api/1.30.0/sync", socket)).status).toBe(404);
  });
});

it("keeps the files of the views that were live in the last month", () => {
  const day = 86_400_000;
  const now = 100 * day;
  const live = { builds: [{ files: ["b"], lastLive: 10 * day }, { files: ["a"], lastLive: 80 * day }, { files: ["old"], lastLive: 60 * day }] };
  expect(buildsToKeep(["c"], live, now)).toEqual([{ files: ["c"], lastLive: now }, { files: ["b"], lastLive: now }, { files: ["a"], lastLive: 80 * day }]);
  expect(buildsToKeep(["c"], null, now)).toEqual([{ files: ["c"], lastLive: now }]);
});
