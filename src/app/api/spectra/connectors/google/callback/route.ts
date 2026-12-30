import { type NextRequest } from "next/server";
import { sealTokens } from "@/lib/connectors/crypto";
import { exchangeGoogleCode, googleAbilitiesOfScope, grantIdentity, tokensOf } from "@/lib/connectors/google/api";
import { answerSignIn, grantFailure, keepGrant, notTheirs, readSignIn } from "@/lib/connectors/sign-in";

/**
 * Google's answer: the code becomes an encrypted token pair, saved as one
 * connection per Google account, also when it comes back in the person's own
 * browser rather than the app's window, signed in as them (sign-in.ts).
 */
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const end = await readSignIn(request, "google");
  if (!end) return answerSignIn(request, "google", null, "expired");
  const turnedAway = params.get("code") ? await notTheirs(request, end) : null;
  if (turnedAway) return turnedAway;
  if (params.get("error") || !params.get("code")) return answerSignIn(request, "google", end, "cancelled");
  try {
    const grant = await exchangeGoogleCode(params.get("code")!, `${request.nextUrl.origin}/api/spectra/connectors/google/callback`);
    // Each ability is on only if Google granted all of it; the person may untick a box on Google's screen.
    const granted = googleAbilitiesOfScope(grant.scope);
    const asked = end.abilities.length ? end.abilities : ["files"];
    if (!asked.some((ability) => (granted as string[]).includes(ability))) return answerSignIn(request, "google", end, "scope");
    const identity = grantIdentity(grant);
    const connectionId = await keepGrant(end, {
      externalId: identity.sub,
      label: identity.email?.trim() || identity.name?.trim() || "Google",
      ...(identity.picture && /^https:\/\//.test(identity.picture) ? { iconUrl: identity.picture } : {}),
      ...(identity.email ? { email: identity.email } : {}),
      scopes: (grant.scope ?? "").split(" ").filter(Boolean),
      abilities: Object.fromEntries(granted.map((ability) => [ability, "on"])),
      token: sealTokens(tokensOf(grant), end.accountId, "google"),
    });
    return answerSignIn(request, "google", end, "connected", connectionId);
  } catch (error) {
    console.warn("[spectra:connectors] Google connect failed", error instanceof Error ? error.message : error);
    return answerSignIn(request, "google", end, grantFailure(error));
  }
}
