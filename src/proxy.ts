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
  // The page it opens out of sight for a run's jobs: signed out, it does nothing.
  "/at-work",
  "/api/spectra/public(.*)",
  // The scheduled connector worker authenticates with a short-lived HMAC in
  // the route itself. Interactive actions still call requireActor(), so
  // exposing this endpoint to the proxy does not expose ManageBac data.
  "/api/spectra/managebac",
  // Durable AI jobs are claimed by a separate local/production worker. Its
  // internal_work action is HMAC-authenticated before the route asks for a
  // user session; every interactive action still requires requireActor().
  "/api/spectra/run",
  // What Spectra does by itself is HMAC-signed by Convex's queue and acts as
  // its owner; it has no unsigned entry.
  "/api/spectra/background",
  "/api/spectra/schedules",
  // The native outbox is HMAC-signed by Convex and only ever acts as the
  // work's owner; it has no unsigned entry.
  "/api/spectra/native/outbox",
  // Cloud connector jobs are HMAC-signed by Convex and reach Notion and
  // Google only through the signed connector gateway; no unsigned entry.
  "/api/spectra/connectors/sync",
  // A provider's answer to Connect may reach a browser signed out of Spectra;
  // the route sends it to sign in, and keeps nothing for another account.
  "/api/spectra/connectors/(google|microsoft|notion)/callback",
  "/api/contact(.*)",
  "/api/health(.*)",
  "/api/webhooks(.*)",
]);

const authMiddleware = clerkMiddleware(async (auth, request) => {
  // The front page is the same file for everyone; someone signed in goes on to Home.
  if (request.nextUrl.pathname === "/") {
    const { userId } = await auth();
    return userId ? NextResponse.redirect(new URL(`/workspace${request.nextUrl.search}`, request.url)) : NextResponse.next();
  }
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

/*
 * Every match is a server call, so only what needs the session comes here.
 * The app's pages are the same file for everyone and hold no account data
 * (each reads its own, with the session, in the browser): their document
 * comes here so a signed-out person starts at sign-in, but moving between
 * them inside the app does not, and AccountGate covers a session that ended.
 */
export const config = {
  matcher: [
    // Pages opened by address. Left out: files, the public pages, and the ones below.
    {
      source:
        "/((?!$|.+\\.[\\w]+$|_next|(?:api|trpc|landing|legal|public|request-access|overlay|at-work|desktop|bridge|admin|superadmin|managebac|join|connect-assistant)(?:/|$)).*)",
      missing: [{ type: "header", key: "rsc" }],
    },
    // Pages the server itself decides about, however they are reached.
    "/(admin|superadmin|managebac|join|connect-assistant)(.*)",
    // The front page, only for someone who may be signed in.
    { source: "/", has: [{ type: "cookie", key: "__session" }] },
    // Every API route but those that check a signature or a token of their own, or serve public files.
    "/(api|trpc)((?!/assistants/|/health|/contact|/webhooks/|/spectra/native/outbox|/spectra/connectors/sync|/spectra/public/calendar/|/spectra/runtime/python/).*)",
  ],
};
