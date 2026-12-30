import { beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => vi.fn());
vi.mock("../../bridge/client", () => ({ authorizedBridgeRequest: bridge, BRIDGE_OUTDATED: "older" }));
vi.mock("../subscription-usage", () => ({ dropUsage: vi.fn() }));
vi.mock("../use-agent-runtime", () => ({ recheckAgentRuntime: vi.fn(async () => undefined) }));

import { readSignInAsk } from "../harness/subscription-runtime";
import { beginSignIn, cancelSignIn, giveCode, readStep } from "../provider-sign-in";

const answers = (...said: unknown[]) => {
  for (const one of said) bridge.mockImplementationOnce(async () => ({ json: async () => one }));
};
const asked = () => bridge.mock.calls.map((call) => JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>);
const waiting = { id: "s1", is: "waiting", url: "https://claude.ai/oauth", show: null, paste: true };

beforeEach(() => {
  bridge.mockReset();
  // What nobody answered is a look that is still waiting.
  bridge.mockImplementation(() => new Promise(() => undefined));
  vi.stubGlobal("fetch", vi.fn());
});

describe("a step of signing in", () => {
  it("is read only in the words the desktop app uses, with a link that is https", () => {
    expect(readStep(waiting)).toEqual(waiting);
    expect(readStep({ ...waiting, url: "http://claude.ai" })).toBeNull();
    expect(readStep({ ...waiting, url: "javascript:alert(1)" })).toBeNull();
    expect(readStep({ is: "done" })).toBe("done");
    expect(readStep({ is: "failed", id: "a" })).toMatchObject({ is: "failed", message: expect.stringContaining("Start it again") });
    for (const other of [null, "done", {}, { is: "secret" }]) expect(readStep(other)).toBeNull();
  });
});

describe("the code a page gives", () => {
  it("goes to the computer's own program once, and never to Spectra's servers", async () => {
    answers(waiting);
    expect(await beginSignIn("claude")).toBe("going");
    answers({ is: "checking", id: "s1" });
    expect(await giveCode("claude", "  the-code \n")).toBeNull();
    expect(asked().filter((ask) => ask.do === "code")).toEqual([{ do: "code", id: "s1", code: "the-code" }]);
    expect(bridge.mock.calls.every((call) => call[0] === "/v1/agent/sign-in")).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    await cancelSignIn("claude");
  });

  it("is refused before it is sent when it can't be one", async () => {
    answers(waiting);
    await beginSignIn("claude");
    expect(await giveCode("claude", " ")).toContain("That isn't the code");
    expect(await giveCode("claude", "x".repeat(4_097))).toContain("That isn't the code");
    expect(asked().some((ask) => ask.do === "code")).toBe(false);
    await cancelSignIn("claude");
  });
});

describe("from another device", () => {
  it("only Codex can sign in, with a code to type there; a key or Claude never leaves this page", async () => {
    bridge.mockImplementation(async () => null);
    expect(await beginSignIn("claude")).toBe("away");
    expect(await beginSignIn("codex", { apiKey: "sk-not-a-key" })).toBe("away");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("the server passes on nothing that holds a secret", () => {
    expect(readSignInAsk({ do: "begin", provider: "codex", apiKey: "sk-1" })).toEqual({ do: "begin", provider: "codex", device: true });
    expect(readSignInAsk({ do: "begin", provider: "claude" })).toBeNull();
    expect(readSignInAsk({ do: "code", id: "s1", code: "secret" })).toBeNull();
    expect(readSignInAsk({ do: "look", id: "s1", seen: "waiting", code: "secret" })).toEqual({ do: "look", id: "s1", seen: "waiting" });
    expect(readSignInAsk({ do: "look", id: "../s1" })).toBeNull();
    expect(readSignInAsk({ do: "sign-out", provider: "codex" })).toBeNull();
  });
});
