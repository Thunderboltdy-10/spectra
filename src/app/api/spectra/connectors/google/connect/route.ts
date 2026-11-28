import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { GOOGLE_SCOPES, googleCredentials } from "@/lib/connectors/google/api";
import { STATE_COOKIE, createState, safeReturn } from "@/lib/connectors/oauth-state";

/**
 * Starts connecting Google. Spectra asks only for drive.file: it can open the
 * files the student picks or that Spectra made, nothing else in their Drive.
 */
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const account = await requireAccount().catch(() => null);
  const returnTo = safeReturn(request.nextUrl.searchParams.get("return"));
  if (!account) return NextResponse.redirect(new URL(`/sign-in?redirect_url=${encodeURIComponent(returnTo)}`, request.nextUrl.origin));
  let clientId: string;
  try {
    clientId = googleCredentials().id;
  } catch {
    return NextResponse.redirect(new URL(`${returnTo}${returnTo.includes("?") ? "&" : "?"}connector=google-unavailable`, request.nextUrl.origin));
  }
  const { state, nonce } = createState({ accountId: account.accountId, provider: "google", returnTo });
  const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", GOOGLE_SCOPES.join(" "));
  authorize.searchParams.set("access_type", "offline");
  // Choose the account each time (a second one can be added), and consent, so Google sends the refresh token a lasting link needs.
  authorize.searchParams.set("prompt", "select_account consent");
  authorize.searchParams.set("include_granted_scopes", "true");
  authorize.searchParams.set("redirect_uri", `${request.nextUrl.origin}/api/spectra/connectors/google/callback`);
  authorize.searchParams.set("state", state);
  const response = NextResponse.redirect(authorize);
  response.cookies.set(STATE_COOKIE, nonce, {
    httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", maxAge: 600,
    path: "/api/spectra/connectors",
  });
  return response;
}
