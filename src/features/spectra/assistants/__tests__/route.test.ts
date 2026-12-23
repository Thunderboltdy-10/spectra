import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/assistants/[...path]/route";
import { sealToken } from "../tokens";

const { convexQuery, convexMutation } = vi.hoisted(() => ({ convexQuery: vi.fn(), convexMutation: vi.fn() }));
vi.mock("@/lib/convex-server", () => ({ convexMutation, convexQuery }));
vi.mock("@/lib/scheduled-callback", () => ({ asConnected: (_who: string, task: () => unknown) => task() }));

const SECRET = "test-secret-test-secret-test-secret-test";
const ORIGIN = "https://one.example";
const key = createHmac("sha256", SECRET).update("spectra-assistants:gateway:v1").digest("base64url");

const send = (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  (init.method === "POST" ? POST : GET)(
    new Request(`http://localhost:3000/api/assistants/${path}`, { ...init, headers: { "x-spectra-gateway-key": key, "x-spectra-public-origin": ORIGIN, ...init.headers } }),
    { params: Promise.resolve({ path: path.split("/") }) },
  );

describe("the assistants' door into the app", () => {
  beforeEach(() => {
    vi.stubEnv("SPECTRA_COLLAB_TOKEN_SECRET", SECRET);
    vi.stubEnv("SPECTRA_MCP_ENABLED", "1");
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "http://127.0.0.1:3002");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    convexQuery.mockReset();
    convexMutation.mockReset();
  });

  it("is shut when it is off, to anyone but the door in front, and in production on any address but its own", async () => {
    expect((await send("oauth/metadata")).status).toBe(200);
    expect((await send("oauth/metadata", { headers: { "x-spectra-gateway-key": "wrong" } })).status).toBe(404);
    vi.stubEnv("SPECTRA_MCP_ENABLED", "");
    for (const path of ["oauth/metadata", "mcp", "view/room"]) expect((await send(path)).status, path).toBe(404);
    vi.stubEnv("SPECTRA_MCP_ENABLED", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect((await send("oauth/metadata")).status).toBe(404);
    vi.stubEnv("SPECTRA_MCP_ADDRESS", "https://other.example/mcp");
    expect((await send("oauth/metadata")).status).toBe(404);
    vi.stubEnv("SPECTRA_MCP_ADDRESS", `${ORIGIN}/mcp`);
    expect((await send("oauth/metadata")).status).toBe(200);
  });

  it("asks for sign-in without a token, and again once the permission has ended", async () => {
    const bare = await send("mcp", { method: "POST", body: "{}" });
    expect(bare.status).toBe(401);
    expect(bare.headers.get("www-authenticate")).toContain(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
    convexQuery.mockRejectedValue(new Error("[Request ID: 1] Server Error\nUncaught ConvexError: ASSISTANT_GRANT_ENDED: This assistant no longer has access to Spectra.\n"));
    const access = await sealToken("access", `${ORIGIN}/mcp`, { grantId: "g", clerkId: "ana" }, 60);
    expect((await send("mcp", { method: "POST", body: "{}", headers: { authorization: `Bearer ${access}` } })).status).toBe(401);
    // An open view is told it has ended, so it closes instead of trying for ever.
    const view = await sealToken("view", ORIGIN, { grantId: "g", clerkId: "ana", artifactId: "a" }, 60);
    const room = await send("view/room", {
      method: "POST",
      headers: { authorization: `Bearer ${view}` },
      body: JSON.stringify({ artifactId: "a", partitionKey: "root", clientId: "c", schemaVersion: 2 }),
    });
    expect(room.status).toBe(403);
    expect(await room.json()).toEqual({ error: "ASSISTANT_GRANT_ENDED: This assistant no longer has access to Spectra." });
  });

  describe("the first time", () => {
    const call = async (setUp: string, name: string, args: object = {}) => {
      convexQuery.mockImplementation(async (path: string) => (path === "assistantGrants:current" ? { assistantName: "ChatGPT", scopes: ["work.read", "work.write"], timeZone: "UTC", setUp } : null));
      const access = await sealToken("access", `${ORIGIN}/mcp`, { grantId: "g", clerkId: "ana" }, 60);
      const answer = await send("mcp", {
        method: "POST",
        headers: { authorization: `Bearer ${access}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      // Answered as one event or as plain JSON, whichever the server chose.
      const { result } = JSON.parse((await answer.text()).replace(/^[\s\S]*?data: /, "")) as { result: { content: { text: string }[]; isError?: boolean; structuredContent?: unknown } };
      return { ...result, text: result.content.map(({ text }) => text).join("\n") };
    };
    const reminders = () => convexMutation.mock.calls.filter(([path]) => path === "assistantGrants:remindedToSetUp").length;

    it("goes with an answer while the setup is due, and never after", async () => {
      convexMutation.mockResolvedValue(null);
      expect((await call("due", "open_spectra", { page: "library" })).text).toMatch(/one line offering to add it.*If they say yes, set_up/);
      expect(reminders()).toBe(1);
      for (const state of ["open", "over"]) expect((await call(state, "open_spectra", { page: "library" })).text).not.toContain("set_up");
      expect(reminders()).toBe(1);
    });

    it("draws what is known in their own time zone, without dates that are past or don't exist", async () => {
      convexMutation.mockResolvedValue({ proposalId: "p" });
      const year = new Date().getUTCFullYear() + 1;
      const drawn = await call("due", "set_up", {
        subjects: [{ name: "Physics" }],
        dates: [{ title: "Physics test", day: `${year}-03-04`, time: "09:30" }, { title: "Old", day: "2020-01-01" }, { title: "Never", day: `${year}-02-31` }],
      });
      expect(drawn.isError).toBeFalsy();
      expect(drawn.structuredContent).toMatchObject({ view: "proposal", proposalId: "p" });
      expect(drawn.text).not.toContain("offering to add it");
      expect(convexMutation).toHaveBeenCalledWith("proposals:setUp", {
        grantId: "g",
        subjects: [{ name: "Physics" }],
        works: [],
        dates: [{ title: "Physics test", startAt: Date.UTC(year, 2, 4, 9, 30), allDay: false, timezone: "UTC", task: false }],
        facts: [],
      });
      convexMutation.mockResolvedValue({ proposalId: null });
      const nothing = await call("open", "set_up", { subjects: [{ name: "Physics" }] });
      expect(nothing.text).toContain("has all of that already");
    });
  });
});
