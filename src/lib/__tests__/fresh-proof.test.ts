import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Who gets a sign-in ticket for the app, and who gets an assistant connected: only a session with a proof of its own. */

const it_ = vi.hoisted(() => ({ session: {} as Record<string, unknown> | Error, claims: {} as object, has: true, shown: vi.fn(), account: vi.fn(), ticket: vi.fn(), approve: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/clerk-config", () => ({ hasClerkServerConfig: () => true }));
vi.mock("@/lib/auth-server", () => ({ requireActor: async () => ({ clerkId: "u", email: "ana@example.test" }), requireAccount: it_.account }));
vi.mock("@/lib/connectors/gateway", () => ({ connectorGateway: it_.shown }));
vi.mock("@/features/spectra/assistants/oauth", () => ({ approve: it_.approve, declineAddress: () => "https://chat/no", readConnectRequest: async () => ({ assistantName: "ChatGPT" }) }));
vi.mock("@/features/spectra/assistants/open-to", () => ({ assistantsOn: () => true, assistantsOpenTo: () => true, assistantsAddress: () => null }));
vi.mock("@clerk/nextjs/server", async (original) => ({
  ...(await original<object>()),
  auth: async () => ({ userId: "u", sessionId: "s", sessionClaims: it_.claims, has: () => it_.has }),
  clerkClient: async () => ({ sessions: { getSession: async () => { if (it_.session instanceof Error) throw it_.session; return it_.session; } }, signInTokens: { createSignInToken: it_.ticket } }),
}));

const app = await import("@/app/api/spectra/desktop/sign-in/route");
const assistant = await import("@/app/api/spectra/assistants/route");
const ORIGIN = "http://localhost:3000";
const post = async (route: { POST: (request: NextRequest) => Promise<Response> }, body: object = {}, origin = ORIGIN) => {
  const answer = await route.POST(new NextRequest(`${ORIGIN}/x`, { method: "POST", headers: { origin }, body: JSON.stringify(body) }));
  return { status: answer.status, said: (await answer.json()) as Record<string, unknown> };
};
const ASKED = { status: 403, said: { clerk_error: { type: "forbidden", reason: "reverification-error", metadata: { reverification: "strict_mfa" } } } };

beforeEach(() => {
  it_.session = { userId: "u", status: "active", actor: null, createdAt: 1_000 };
  it_.claims = { iat: 1_000_000, fva: [3, -1] };
  it_.has = true;
  it_.shown.mockReset().mockResolvedValue(true);
  it_.account.mockReset().mockResolvedValue({ accountId: "a" });
  it_.ticket.mockReset().mockResolvedValue({ token: "a-ticket" });
  it_.approve.mockReset().mockResolvedValue("https://chat/yes");
});

describe("signing the app in", () => {
  it("gives somebody who has just signed in their ticket, noted before it is made", async () => {
    expect(await post(app)).toEqual({ status: 200, said: { ticket: "a-ticket" } });
    expect(it_.shown).toHaveBeenCalledWith("github", { do: "shown", clerkId: "u", provedAt: 1_000_000_000 - 180_000, sessionAt: 1_000, ticketUntil: expect.any(Number) });
    expect(it_.shown.mock.invocationCallOrder[0]!).toBeLessThan(it_.ticket.mock.invocationCallOrder[0]!);
  });

  it("asks an older session, an ended one and one that began with a ticket, and makes no ticket", async () => {
    it_.has = false;
    expect(await post(app)).toEqual(ASKED);
    it_.has = true;
    it_.session = { ...(it_.session as object), status: "ended" };
    expect(await post(app)).toEqual(ASKED);
    expect(it_.shown).not.toHaveBeenCalled();
    it_.session = { ...(it_.session as object), status: "active" };
    it_.shown.mockResolvedValue(false);
    expect(await post(app)).toEqual(ASKED);
    // Nothing the page sends changes it.
    expect(await post(app, { provedAt: Date.now(), confirmed: true })).toEqual(ASKED);
    expect(it_.ticket).not.toHaveBeenCalled();
  });

  it("makes none, and connects nothing, when Clerk doesn't answer or its token doesn't say when they showed it", async () => {
    it_.session = new Error("Clerk is away");
    expect((await post(app)).status).toBeGreaterThanOrEqual(400);
    expect((await post(assistant, { request: "r", allow: true })).status).toBeGreaterThanOrEqual(400);
    it_.session = { userId: "u", status: "active", actor: null, createdAt: 1_000 };
    it_.claims = { iat: 1_000_000 };
    expect(await post(app)).toEqual(ASKED);
    expect(await post(assistant, { request: "r", allow: true })).toEqual(ASKED);
    expect(it_.shown).not.toHaveBeenCalled();
    expect(it_.ticket).not.toHaveBeenCalled();
    expect(it_.approve).not.toHaveBeenCalled();
  });

  it("gives somebody new their account first, and no ticket to one that is closed", async () => {
    await post(app);
    expect(it_.account.mock.invocationCallOrder[0]!).toBeLessThan(it_.shown.mock.invocationCallOrder[0]!);
    it_.ticket.mockClear();
    it_.account.mockRejectedValue(new Error("AUTH_ACCOUNT_REQUIRED: An active verified account is required."));
    expect((await post(app)).status).toBeGreaterThanOrEqual(400);
    expect(it_.ticket).not.toHaveBeenCalled();
  });

  it("makes none when it can't be noted", async () => {
    it_.shown.mockRejectedValue(new Error("away"));
    expect((await post(app)).status).toBeGreaterThanOrEqual(400);
    expect(it_.ticket).not.toHaveBeenCalled();
  });

  it("is still for this site's own page alone", async () => {
    expect((await post(app, {}, "https://evil.example")).status).toBe(403);
    expect(it_.shown).not.toHaveBeenCalled();
  });
});

describe("connecting ChatGPT or Claude", () => {
  it("needs the proof for a yes, and nothing for a no", async () => {
    expect(await post(assistant, { request: "r", allow: true })).toEqual({ status: 200, said: { address: "https://chat/yes" } });
    it_.has = false;
    expect(await post(assistant, { request: "r", allow: true })).toEqual(ASKED);
    expect(it_.approve).toHaveBeenCalledTimes(1);
    expect(await post(assistant, { request: "r", allow: false })).toEqual({ status: 200, said: { address: "https://chat/no" } });
  });
});
