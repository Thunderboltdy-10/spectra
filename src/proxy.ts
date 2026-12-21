import type { NextFetchEvent, NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { hasClerkServerConfig } from "@/lib/clerk-config";

const isPublicRoute = createRouteMatcher([
  "/",
  "/landing(.*)",
  "/legal(.*)",
  "/sign-in(.*)",
  "/sign-up(.*)",
  // Invitation instructions must be readable before someone has an account.
  "/request-access",
  "/public(.*)",
  // Bridge installers download before anyone signs in on that computer.
  "/bridge/download(.*)",
  "/bridge/latest",
  "/desktop/download(.*)",
  "/desktop/latest",
  // Signing in the desktop app: the page signs this browser in itself first.
  "/desktop/sign-in",
  // The desktop app's Ctrl+Space island: signed out, it only says to sign in.
  "/overlay",
  "/api/spectra/public(.*)",
  // The scheduled connector worker authenticates with a short-lived HMAC in
  // the route itself. Interactive actions still call requireActor(), so
  // exposing this endpoint to the proxy does not expose ManageBac data.
  "/api/spectra/managebac",
  // Durable AI jobs are claimed by a separate local/production worker. Its
  // internal_work action is HMAC-authenticated before the route asks for a
  // user session; every interactive action still requires requireActor().
  "/api/spectra/run",
  // The morning brief's scheduled call is HMAC-signed and acts as its owner;
  // Home's own call still needs the student's session in the route.
  "/api/spectra/brief",
  // The native outbox is HMAC-signed by Convex and only ever acts as the
  // work's owner; it has no unsigned entry.
  "/api/spectra/native/outbox",
  // Cloud connector jobs are HMAC-signed by Convex and reach Notion and
  // Google only through the signed connector gateway; no unsigned entry.
  "/api/spectra/connectors/sync",
  "/api/contact(.*)",
  "/api/health(.*)",
  "/api/webhooks(.*)",
]);

const authMiddleware = clerkMiddleware(async (auth, request) => {
  if (isPublicRoute(request)) return NextResponse.next();
  // The labs hold no account data and are not served in production (their
  // layout answers 404 there); in development they open without signing in.
  if (process.env.NODE_ENV !== "production" && new URL(request.url).pathname.startsWith("/dev/")) return NextResponse.next();
  const { userId } = await auth();
  if (userId) return NextResponse.next();
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { ok: false, error: { code: "AUTH_NOT_SIGNED_IN", message: "Sign in to continue.", status: 401 } },
      { status: 401 },
    );
  }
  // Most people opening an invitation are new, so it starts at sign-up,
  // which names the school and links to sign-in for existing accounts.
  const signIn = new URL(url.pathname === "/join" ? "/sign-up" : "/sign-in", request.url);
  signIn.searchParams.set("redirect_url", `${url.pathname}${url.search}`);
  return NextResponse.redirect(signIn);
});

export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (!hasClerkServerConfig()) return NextResponse.next();
  // ChatGPT and Claude bring their own tokens, checked in the route; Clerk would read them as broken sessions.
  if (request.nextUrl.pathname.startsWith("/api/assistants/")) return NextResponse.next();
  return authMiddleware(request, event);
}

export const config = {
  matcher: ["/((?!.+\\.[\\w]+$|_next).*)", "/", "/(api|trpc)(.*)"],
};
