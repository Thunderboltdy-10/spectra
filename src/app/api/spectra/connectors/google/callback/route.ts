import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { convexMutation } from "@/lib/convex-server";
import { sealTokens } from "@/lib/connectors/crypto";
import { exchangeGoogleCode, googleAbilitiesOfScope, grantIdentity, tokensOf } from "@/lib/connectors/google/api";
import { STATE_COOKIE, readState } from "@/lib/connectors/oauth-state";

/** Google's answer: the code becomes an encrypted token pair, saved as one connection per Google account. */
export const runtime = "nodejs";

function back(request: NextRequest, returnTo: string, outcome: string, connectionId?: string) {
  const url = new URL(returnTo, request.nextUrl.origin);
  url.searchParams.set("connector", outcome);
  if (connectionId) url.searchParams.set("connection", connectionId);
  const response = NextResponse.redirect(url);
  response.cookies.delete({ name: STATE_COOKIE, path: "/api/spectra/connectors" });
  return response;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const state = readState(params.get("state"), request.cookies.get(STATE_COOKIE)?.value, "google");
  if (!state) return back(request, "/", "google-expired");
  const account = await requireAccount().catch(() => null);
  if (!account || account.accountId !== state.accountId) return back(request, "/", "google-expired");
  if (params.get("error") || !params.get("code")) return back(request, state.returnTo, "google-cancelled");
  try {
    const grant = await exchangeGoogleCode(params.get("code")!, `${request.nextUrl.origin}/api/spectra/connectors/google/callback`);
    // Each ability is on only if Google granted all of it; the person may untick a box on Google's screen.
    const granted = googleAbilitiesOfScope(grant.scope);
    const asked = state.abilities.length ? state.abilities : ["files"];
    if (!asked.some((ability) => (granted as string[]).includes(ability))) return back(request, state.returnTo, "google-scope");
    const identity = grantIdentity(grant);
    const connectionId = await convexMutation<Record<string, unknown>, string>("cloudConnections:save", {
      provider: "google",
      externalId: identity.sub,
      label: identity.email?.trim() || identity.name?.trim() || "Google",
      ...(identity.picture && /^https:\/\//.test(identity.picture) ? { iconUrl: identity.picture } : {}),
      ...(identity.email ? { email: identity.email } : {}),
      scopes: (grant.scope ?? "").split(" ").filter(Boolean),
      abilities: Object.fromEntries(granted.map((ability) => [ability, "on"])),
      token: sealTokens(tokensOf(grant), account.accountId, "google"),
    });
    return back(request, state.returnTo, "google-connected", connectionId);
  } catch (error) {
    console.warn("[spectra:connectors] Google connect failed", error instanceof Error ? error.message : error);
    return back(request, state.returnTo, "google-failed");
  }
}
