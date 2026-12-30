import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ convex: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/convex-server", () => ({ convexPublicMutation: mocks.convex }));

const LETTER = { to: "Ms García", school: "St. Mary's School", from: "Leo", email: "Garcia@School.test", elapsedMs: 9000 };

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv("SPECTRA_SECRET_BRIDGE_KEY", "bridge_fixture");
  vi.stubEnv("RESEND_API_KEY", "re_fixture");
  vi.stubEnv("INVITE_FROM_EMAIL", "Spectra <hello@example.test>");
  vi.stubGlobal("fetch", mocks.send);
  mocks.convex.mockResolvedValue({ status: "send" });
  mocks.send.mockResolvedValue(Response.json({ id: "email_123" }));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function post(changes: Record<string, unknown> = {}) {
  const { POST } = await import("./route");
  return POST(new NextRequest("https://spectra.example/api/contact/school", { method: "POST", headers: { "x-forwarded-for": "192.0.2.1" }, body: JSON.stringify({ ...LETTER, ...changes }) }));
}

it("sends the letter with the three names in it, and keeps only a hash of the address", async () => {
  expect((await post()).status).toBe(200);
  const email = JSON.parse(mocks.send.mock.calls[0]![1].body);
  expect(email.to).toEqual(["garcia@school.test"]);
  expect(email.text).toContain("Hi Ms García!");
  expect(email.text).toContain("at St. Mary's School. Could our class try it?");
  expect(email.html).toContain("Leo");
  expect(JSON.stringify(mocks.convex.mock.calls)).not.toContain("garcia");
  // The server key opens more than this, so it never travels.
  expect(JSON.stringify(mocks.convex.mock.calls)).not.toContain("bridge_fixture");
});

it.each([
  { to: "" }, { school: "see www.example.com" }, { from: "win at prizes.example" }, { to: "<b>Ms</b>" }, { email: "no-address" }, { email: "a@b.test,c@d.test" }, { school: "x".repeat(91) },
])("refuses %j without taking a place", async (changes) => {
  expect((await post(changes)).status).toBe(400);
  expect(mocks.convex).not.toHaveBeenCalled();
});

it.each([{ website: "x" }, { elapsedMs: 100 }])("answers a bot (%j) as if it was sent", async (changes) => {
  expect((await post(changes)).status).toBe(200);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("sends an address one letter", async () => {
  mocks.convex.mockResolvedValue({ status: "already" });
  expect((await post()).status).toBe(409);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("gives the place back when the email is refused", async () => {
  mocks.send.mockResolvedValue(new Response("no", { status: 422 }));
  expect((await post()).status).toBe(502);
  expect(mocks.convex.mock.calls.map(([name]) => name)).toEqual(["landingRequests:takeInvite", "landingRequests:giveBackInvite"]);
});

it("stops one visitor after four in an hour", async () => {
  const { POST } = await import("./route");
  const once = () => POST(new NextRequest("https://spectra.example/api/contact/school", { method: "POST", headers: { "x-forwarded-for": "192.0.2.9" }, body: JSON.stringify(LETTER) }));
  for (let index = 0; index < 4; index += 1) expect((await once()).status).toBe(200);
  expect((await once()).status).toBe(429);
});
