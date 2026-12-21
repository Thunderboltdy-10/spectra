import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/assistants/[...path]/route";
import { sealToken } from "../tokens";

const convexQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/convex-server", () => ({ convexMutation: vi.fn(), convexQuery }));
vi.mock("@/lib/scheduled-callback", () => ({ asOwner: (_who: string, task: () => unknown) => task() }));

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
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    convexQuery.mockReset();
  });

  it("is shut when the trial is off, in production, and to anyone but the gateway", async () => {
    expect((await send("oauth/metadata")).status).toBe(200);
    expect((await send("oauth/metadata", { headers: { "x-spectra-gateway-key": "wrong" } })).status).toBe(404);
    vi.stubEnv("SPECTRA_MCP_ENABLED", "");
    for (const path of ["oauth/metadata", "mcp", "view/room"]) expect((await send(path)).status, path).toBe(404);
    vi.stubEnv("SPECTRA_MCP_ENABLED", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect((await send("oauth/metadata")).status).toBe(404);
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
});
