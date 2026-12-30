import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

const it_ = vi.hoisted(() => ({ session: {} as Record<string, unknown>, claims: {} as { iat: number; fva?: [number, number] }, has: vi.fn(), confirm: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth-server", () => ({ requireAccount: async () => ({ accountId: "account-1" }) }));
vi.mock("@/features/spectra/code/github-server", () => ({ confirmComputer: it_.confirm }));
vi.mock("@clerk/nextjs/server", async (original) => ({
  ...(await original<object>()),
  auth: async () => ({ userId: "u", sessionId: "s", sessionClaims: it_.claims, has: it_.has }),
  clerkClient: async () => ({ sessions: { getSession: async () => it_.session } }),
}));

const { POST } = await import("./route");
const say = async () => {
  const answer = await POST(new NextRequest("http://localhost:3000/api/spectra/code/computers", { method: "POST", body: JSON.stringify({ computer: "pc" }) }));
  return { status: answer.status, said: await answer.json() };
};

beforeEach(() => {
  it_.session = { userId: "u", status: "active", actor: null, createdAt: 5_000 };
  it_.claims = { iat: 1_000_000, fva: [2, -1] };
  it_.has.mockReset().mockReturnValue(true);
  it_.confirm.mockReset().mockResolvedValue(true);
});

it("tells the store when the person was last seen in this session, and when it began", async () => {
  expect(await say()).toEqual({ status: 200, said: { confirmed: true } });
  expect(it_.has).toHaveBeenCalledWith({ reverification: "strict_mfa" });
  expect(it_.confirm).toHaveBeenCalledWith("account-1", "pc", { clerkId: "u", provedAt: 1_000_000_000 - 120_000, sessionAt: 5_000 });
  // With a second step, the older of the two counts.
  it_.claims = { iat: 1_000_000, fva: [1, 4] };
  await say();
  expect(it_.confirm).toHaveBeenLastCalledWith("account-1", "pc", { clerkId: "u", provedAt: 1_000_000_000 - 240_000, sessionAt: 5_000 });
});

it("asks for a proof, and tells the store nothing, when Clerk has no fresh one of this very session", async () => {
  const none = { status: 403, said: { clerk_error: { type: "forbidden", reason: "reverification-error", metadata: { reverification: "strict_mfa" } } } };
  it_.has.mockReturnValue(false);
  expect(await say()).toEqual(none);
  it_.has.mockReturnValue(true);
  for (const wrong of [{ status: "ended" }, { userId: "other" }, { actor: { sub: "admin" } }]) {
    it_.session = { userId: "u", status: "active", actor: null, createdAt: 5_000, ...wrong };
    expect(await say()).toEqual(none);
  }
  expect(it_.confirm).not.toHaveBeenCalled();
});

it("tells the store nothing when the token doesn't say when the person showed it", async () => {
  it_.claims = { iat: 1_000_000 };
  expect((await say()).status).toBe(403);
  expect(it_.confirm).not.toHaveBeenCalled();
});

it("asks for a newer proof when the store doesn't take this one", async () => {
  it_.confirm.mockResolvedValue(false);
  expect((await say()).status).toBe(403);
});
