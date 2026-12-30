import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/*
 * An address that starts a connection can be sent to anyone: what the person
 * who opens it allows must never land in the account that made it.
 */

const mocks = vi.hoisted(() => ({ account: vi.fn(), gateway: vi.fn(), google: vi.fn(), microsoft: vi.fn(), notion: vi.fn() }));
vi.mock("@/lib/auth-server", () => ({ requireAccount: mocks.account }));
vi.mock("@/lib/connectors/gateway", () => ({ connectorGateway: mocks.gateway }));
vi.mock("@/lib/connectors/google/api", async (original) => ({ ...(await original<object>()), exchangeGoogleCode: mocks.google }));
vi.mock("@/lib/connectors/microsoft/api", async (original) => ({ ...(await original<object>()), exchangeMicrosoftCode: mocks.microsoft }));
vi.mock("@/lib/connectors/notion/api", async (original) => ({ ...(await original<object>()), exchangeNotionCode: mocks.notion }));

process.env.GOOGLE_CLIENT_ID = process.env.MICROSOFT_CLIENT_ID = "made-up-client";
process.env.GOOGLE_CLIENT_SECRET = process.env.MICROSOFT_CLIENT_SECRET = "made-up-secret";
process.env.SPECTRA_MASTER_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const { createState, STATE_COOKIE } = await import("@/lib/connectors/oauth-state");
const { GET: google } = await import("@/app/api/spectra/connectors/google/callback/route");
const { GET: microsoft } = await import("@/app/api/spectra/connectors/microsoft/callback/route");
const { GET: notion } = await import("@/app/api/spectra/connectors/notion/callback/route");

const routes = [["google", google, mocks.google], ["microsoft", microsoft, mocks.microsoft], ["notion", notion, mocks.notion]] as const;

function answer(provider: string, cookie?: string) {
  const { state, nonce } = createState({ accountId: "account_started", provider, returnTo: "/connections", abilities: ["files"] });
  const url = `https://spectra.test/api/spectra/connectors/${provider}/callback?code=made-up-code&state=${encodeURIComponent(state)}`;
  return new NextRequest(url, cookie ? { headers: { cookie: `${STATE_COOKIE}=${nonce}` } } : undefined);
}
const finished = () => mocks.gateway.mock.calls.filter(([, payload]) => (payload as { action?: string }).action === "finish");

describe.each(routes)("a %s sign-in that comes back in a browser", (provider, route, exchange) => {
  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.gateway.mockResolvedValue("connection_1");
    mocks.google.mockResolvedValue({ access_token: "a", scope: "https://www.googleapis.com/auth/drive.file", id_token: `x.${Buffer.from(JSON.stringify({ sub: "1", aud: "made-up-client" })).toString("base64url")}.x` });
    mocks.microsoft.mockResolvedValue({ access_token: "a", scope: "Files.ReadWrite offline_access", id_token: `x.${Buffer.from(JSON.stringify({ oid: "1", tid: "2", sub: "1", aud: "made-up-client" })).toString("base64url")}.x` });
    mocks.notion.mockResolvedValue({ access_token: "a", workspace_id: "w", bot_id: "b" });
  });

  it("signed in as someone else keeps nothing and never spends the code", async () => {
    mocks.account.mockResolvedValue({ accountId: "account_victim" });
    const response = await route(answer(provider));
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("another Spectra account");
    expect(exchange).not.toHaveBeenCalled();
    expect(finished()).toEqual([]);
  });

  it("signed out signs in first and comes back to finish", async () => {
    mocks.account.mockRejectedValue(new Error("AUTH_NOT_SIGNED_IN"));
    const response = await route(answer(provider));
    const to = new URL(response.headers.get("location")!);
    expect(to.pathname).toBe("/sign-in");
    expect(to.searchParams.get("redirect_url")).toMatch(new RegExp(`^/api/spectra/connectors/${provider}/callback\\?code=`));
    expect(exchange).not.toHaveBeenCalled();
  });

  it("signed in as the person who started keeps it, in their own browser or the one that began", async () => {
    mocks.account.mockResolvedValue({ accountId: "account_started" });
    expect(await (await route(answer(provider))).text()).toContain("Connected to");
    expect(finished()[0]![1]).toMatchObject({ accountId: "account_started", sameBrowser: false });
    const back = await route(answer(provider, "own"));
    expect(back.headers.get("location")).toContain(`connector=${provider}-connected`);
  });
});
