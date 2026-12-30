import { beforeEach, describe, expect, it, vi } from "vitest";
import { sealToken } from "../tokens";

const convexQuery = vi.hoisted(() => vi.fn());
const liveDataToken = vi.hoisted(() => vi.fn(async (..._given: unknown[]) => "live"));
const issue = vi.hoisted(() => vi.fn(async (given: object) => given));
vi.mock("@/lib/convex-server", () => ({ convexMutation: vi.fn(async () => true), convexQuery }));
vi.mock("@/lib/scheduled-callback", () => ({ asConnected: (_who: string, task: () => unknown) => task(), appSessionToken: async () => "app", liveDataToken }));
vi.mock("@/lib/collaboration-session", () => ({ collaborationSessionInput: (body: object) => body, issueCollaborationSession: issue }));
vi.mock("../work", () => ({ readRecord: async () => ({}) }));

process.env.SPECTRA_COLLAB_TOKEN_SECRET ||= "test-secret-test-secret-test-secret-test";
process.env.SPECTRA_AGENT_HUB_URL ||= "wss://hub.example";
const { askSpectra, joinRoom, renewView } = await import("../view-session");

const ORIGIN = "https://one.example";
const sent = vi.fn(async (..._given: unknown[]) => new Response("ok"));
vi.stubGlobal("fetch", sent);

let scopes: string[] = [];
beforeEach(() => {
  scopes = ["work.read"];
  sent.mockClear();
  liveDataToken.mockClear();
  convexQuery.mockImplementation(async (name: string, args: { runId?: string }) =>
    name === "assistantGrants:current" ? { accountId: "a", displayName: "Ana", assistantName: "ChatGPT", scopes }
    : name === "assistantGrants:requestOf" ? (args.runId === "its-own" ? { grantId: "g" } : args.runId === "another" ? { grantId: "h" } : null)
    : { accountId: "a", schoolId: "s", name: "Ana" });
});

const session = () => sealToken("view", ORIGIN, { grantId: "g", clerkId: "ana" }, 60);
const ask = async (method: string, path: string, body?: object) =>
  askSpectra(ORIGIN, await session(), path, new Request(`${ORIGIN}/view/api/${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }));

describe("a view over a connection that only reads", () => {
  it("gets live data and rooms that only read", async () => {
    await renewView(ORIGIN, await session());
    expect(liveDataToken).toHaveBeenLastCalledWith("ana", expect.any(Number), { looking: true });
    expect(await joinRoom(ORIGIN, await session(), {})).toMatchObject({ looking: true });
    scopes = ["work.read", "work.write"];
    await renewView(ORIGIN, await session());
    expect(liveDataToken).toHaveBeenLastCalledWith("ana", expect.any(Number), { looking: false });
    expect(await joinRoom(ORIGIN, await session(), {})).toMatchObject({ looking: false });
  });

  it("looks at what its pages show and sends nothing", async () => {
    for (const path of ["", "calendar", "managebac", "assets/content", "lenses/office/media", "runtime/python/pyodide.mjs"]) await ask("GET", path);
    expect(sent).toHaveBeenCalledTimes(6);
    for (const [method, path] of [
      ["POST", ""], ["POST", "run"], ["POST", "calendar"], ["POST", "connectors/send"], ["POST", "imports"], ["PUT", "assets"], ["DELETE", "assets"], ["POST", "brief"],
      ["GET", "mail/token"], ["GET", "connectors/google/connect"], ["GET", "connectors/google/picker"], ["GET", "something/new"], ["POST", "collaboration/relay"],
    ] as const)
      await expect(ask(method, path, method === "GET" ? undefined : {}), `${method} ${path}`).rejects.toThrow(/ASSISTANT_(?:READ_ONLY|NOT_AVAILABLE)/);
    expect(sent).toHaveBeenCalledTimes(6);
  });

  it("answers only what the same connection asked", async () => {
    await ask("POST", "run", { action: "answer", runId: "its-own" });
    expect(sent).toHaveBeenCalledTimes(1);
    for (const body of [{ action: "answer", runId: "another" }, { action: "answer", runId: "unknown" }, { action: "run", runId: "its-own" }, { action: "answer" }])
      await expect(ask("POST", "run", body)).rejects.toThrow(/ASSISTANT_READ_ONLY/);
  });

  it("leaves a connection that may change things as it was", async () => {
    scopes = ["work.read", "work.write"];
    await ask("POST", "calendar", { a: 1 });
    await ask("GET", "mail/token");
    expect(sent).toHaveBeenCalledTimes(2);
    expect(new TextDecoder().decode((sent.mock.calls[0]![1] as { body: ArrayBuffer }).body)).toBe('{"a":1}');
  });
});
