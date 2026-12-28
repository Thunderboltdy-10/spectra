import { unstable_doesMiddlewareMatch as reaches } from "next/experimental/testing/server";
import { NextRequest, type NextFetchEvent } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }));
vi.mock("@/lib/clerk-config", () => ({ hasClerkServerConfig: () => true }));
vi.mock("@clerk/nextjs/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@clerk/nextjs/server")>();
  return {
    ...actual,
    clerkMiddleware: (handler: (resolveAuth: typeof auth, request: NextRequest) => unknown) =>
      (request: NextRequest) => handler(auth, request),
  };
});

import proxy, { config } from "../proxy";

const request = (path: string) => proxy(
  new NextRequest(`https://spectra.test${path}`),
  {} as NextFetchEvent,
);

beforeEach(() => auth.mockResolvedValue({ userId: null }));

describe("signed-out route boundaries", () => {
  it("lets a future member read invitation instructions without an account", async () => {
    const response = await request("/request-access");
    expect(response?.headers.get("x-middleware-next")).toBe("1");
    expect(auth).not.toHaveBeenCalled();
  });

  it("still sends a protected admin destination through sign-in", async () => {
    const response = await request("/admin?section=people");
    const destination = new URL(response!.headers.get("location")!);
    expect(destination.pathname).toBe("/sign-in");
    expect(destination.searchParams.get("redirect_url")).toBe("/admin?section=people");
  });

  it("keeps unauthenticated API requests unauthorized", async () => {
    const response = await request("/api/spectra");
    expect(response?.status).toBe(401);
    expect(await response?.json()).toMatchObject({ error: { code: "AUTH_NOT_SIGNED_IN" } });
  });
});

describe("what costs a call to the proxy", () => {
  const asks = (url: string, more: { headers?: Record<string, string>; cookies?: Record<string, string> } = {}) =>
    reaches({ config, url, ...more });

  it.each(["/home", "/library", "/library/abc123", "/calendar?view=month", "/settings/ai", "/landingish", "/sign-in"])(
    "checks who opens %s by address, but not when moving to it inside the app",
    (url) => {
      expect(asks(url)).toBe(true);
      expect(asks(url, { headers: { rsc: "1" } })).toBe(false);
    },
  );

  it.each(["/admin", "/superadmin", "/managebac", "/join?token=x", "/connect-assistant?request=x", "/api/spectra", "/api/spectra/run", "/api/spectra/runtime/build", "/api/spectra/public"])(
    "always checks %s",
    (url) => {
      expect(asks(url)).toBe(true);
      expect(asks(url, { headers: { rsc: "1" } })).toBe(true);
    },
  );

  it.each([
    "/legal/privacy", "/landing", "/public", "/overlay", "/request-access", "/desktop/latest", "/desktop/sign-in", "/logo.svg", "/_next/static/a.js",
    "/api/health", "/api/contact", "/api/contact/school", "/api/webhooks/clerk", "/api/assistants/mcp", "/api/spectra/native/outbox", "/api/spectra/connectors/sync",
    "/api/spectra/public/calendar/secret.ics", "/api/spectra/runtime/python/pyodide.mjs", "/api/spectra/runtime/build/esbuild.wasm",
  ])("leaves %s alone", (url) => {
    expect(asks(url)).toBe(false);
  });

  it("runs on the front page only for someone who may be signed in, and sends them Home", async () => {
    expect(asks("/")).toBe(false);
    expect(asks("/", { cookies: { __session: "token" } })).toBe(true);
    auth.mockResolvedValue({ userId: "user_1" });
    expect(new URL((await request("/?threadId=t1"))!.headers.get("location")!).pathname).toBe("/workspace");
    auth.mockResolvedValue({ userId: null });
    expect((await request("/"))?.headers.get("x-middleware-next")).toBe("1");
  });
});
