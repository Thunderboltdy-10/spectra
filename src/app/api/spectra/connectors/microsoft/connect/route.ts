import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { connectorGateway } from "@/lib/connectors/gateway";
import { MICROSOFT_ABILITY_SCOPES, microsoftAuthorizeUrl, microsoftConfigured, type MicrosoftAbility } from "@/lib/connectors/microsoft/api";
import { STATE_COOKIE, createState, safeReturn } from "@/lib/connectors/oauth-state";

/**
 * Starts connecting a Microsoft account, or adds a permission to one already
 * connected (`connection`). Microsoft is asked only for the abilities the
 * person switched on in the Connect sheet; nothing already granted is asked
 * again.
 */
export const runtime = "nodejs";

function abilitiesOf(value: string | null): MicrosoftAbility[] {
  const asked = (value ?? "files").split(",").filter((entry): entry is MicrosoftAbility => entry in MICROSOFT_ABILITY_SCOPES);
  return asked.length ? [...new Set(asked)] : ["files"];
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const account = await requireAccount().catch(() => null);
  const returnTo = safeReturn(params.get("return"));
  if (!account) return NextResponse.redirect(new URL(`/sign-in?redirect_url=${encodeURIComponent(returnTo)}`, request.nextUrl.origin));
  if (!microsoftConfigured())
    return NextResponse.redirect(new URL(`${returnTo}${returnTo.includes("?") ? "&" : "?"}connector=microsoft-unavailable`, request.nextUrl.origin));
  const abilities = abilitiesOf(params.get("abilities"));
  let loginHint: string | undefined;
  const connectionId = params.get("connection");
  if (connectionId) {
    const connection = await connectorGateway<{ accountId: string; provider: string; email?: string } | null>("connection", { connectionId })
      .catch(() => null);
    if (connection?.accountId === account.accountId && connection.provider === "microsoft") loginHint = connection.email;
  }
  const { state, nonce } = createState({ accountId: account.accountId, provider: "microsoft", returnTo, abilities });
  const authorize = microsoftAuthorizeUrl({
    redirectUri: `${request.nextUrl.origin}/api/spectra/connectors/microsoft/callback`, state, abilities, loginHint,
  });
  const response = NextResponse.redirect(authorize);
  response.cookies.set(STATE_COOKIE, nonce, {
    httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", maxAge: 600,
    path: "/api/spectra/connectors",
  });
  return response;
}
