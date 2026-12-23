import { afterEach, beforeEach, expect, it, vi } from "vitest";

const clerk = {
  sessions: { getSessionList: vi.fn(), getToken: vi.fn() },
  signInTokens: { createSignInToken: vi.fn() },
};
vi.mock("server-only", () => ({}));
vi.mock("@clerk/backend", () => ({ createClerkClient: () => clerk }));
vi.mock("@/lib/convex-worker-context", () => ({ withWorkerConvexToken: (token: string, task: () => unknown) => (task(), token) }));

const { asConnected, asOwner } = await import("../scheduled-callback");
const fetched = vi.fn();

beforeEach(() => {
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_x");
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", `pk_test_${btoa("clerk.example.test$")}`);
  vi.stubGlobal("fetch", fetched);
  clerk.sessions.getSessionList.mockReset().mockResolvedValue({ data: [] });
  clerk.sessions.getToken.mockReset().mockImplementation(async (id: string) => ({ jwt: `for ${id}` }));
  clerk.signInTokens.createSignInToken.mockReset().mockResolvedValue({ token: "once" });
  fetched.mockReset().mockResolvedValue(Response.json({ response: { status: "complete", created_session_id: "sess_new" } }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("keeps a connected assistant working when the person is signed in nowhere, with one sign-in", async () => {
  expect(await Promise.all([asConnected("a", async () => 1), asConnected("a", async () => 1)])).toEqual(["for sess_new", "for sess_new"]);
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(String(fetched.mock.calls[0]![0])).toBe("https://clerk.example.test/v1/client/sign_ins?_is_native=1");
});

it("uses the session they already have", async () => {
  clerk.sessions.getSessionList.mockResolvedValue({ data: [{ id: "sess_old", lastActiveAt: 1 }] });
  expect(await asConnected("b", async () => 1)).toBe("for sess_old");
  expect(fetched).not.toHaveBeenCalled();
});

it("never signs anyone in for scheduled work, nor past a second step", async () => {
  await expect(asOwner("c", async () => 1)).rejects.toThrow("no active session");
  expect(fetched).not.toHaveBeenCalled();
  fetched.mockResolvedValue(Response.json({ response: { status: "needs_second_factor" } }));
  await expect(asConnected("c", async () => 1)).rejects.toThrow("no active session");
});
