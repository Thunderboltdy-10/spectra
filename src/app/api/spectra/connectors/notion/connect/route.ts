import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { notionCredentials } from "@/lib/connectors/notion/api";
import { STATE_COOKIE, createState, safeReturn } from "@/lib/connectors/oauth-state";

/** Starts connecting Notion: the student picks the pages to share in Notion's own screen. */
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const account = await requireAccount().catch(() => null);
  const returnTo = safeReturn(request.nextUrl.searchParams.get("return"));
  if (!account) return NextResponse.redirect(new URL(`/sign-in?redirect_url=${encodeURIComponent(returnTo)}`, request.nextUrl.origin));
  let clientId: string;
  try {
    clientId = notionCredentials().id;
  } catch {
    return NextResponse.redirect(new URL(`${returnTo}${returnTo.includes("?") ? "&" : "?"}connector=notion-unavailable`, request.nextUrl.origin));
  }
  const { state, nonce } = createState({ accountId: account.accountId, provider: "notion", returnTo });
  const authorize = new URL("https://api.notion.com/v1/oauth/authorize");
  authorize.searchParams.set("client_id", clientId);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("owner", "user");
  authorize.searchParams.set("redirect_uri", `${request.nextUrl.origin}/api/spectra/connectors/notion/callback`);
  authorize.searchParams.set("state", state);
  const response = NextResponse.redirect(authorize);
  response.cookies.set(STATE_COOKIE, nonce, {
    httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", maxAge: 600,
    path: "/api/spectra/connectors",
  });
  return response;
}
