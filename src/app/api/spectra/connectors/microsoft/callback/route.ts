import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { convexMutation } from "@/lib/convex-server";
import { sealTokens } from "@/lib/connectors/crypto";
import {
  abilitiesOfScope, exchangeMicrosoftCode, grantIdentity, isAdminConsentError, tokensOf, type MicrosoftAbility,
} from "@/lib/connectors/microsoft/api";
import { STATE_COOKIE, readState } from "@/lib/connectors/oauth-state";

/**
 * Microsoft's answer: the code becomes an encrypted token pair, saved as one
 * connection per Microsoft account. The abilities switched on are the ones
 * Microsoft actually granted, never only the ones asked for.
 */
export const runtime = "nodejs";

const KNOWN: readonly string[] = ["files", "calendar", "mail", "tasks"];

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
  const state = readState(params.get("state"), request.cookies.get(STATE_COOKIE)?.value, "microsoft");
  if (!state) return back(request, "/", "microsoft-expired");
  const account = await requireAccount().catch(() => null);
  if (!account || account.accountId !== state.accountId) return back(request, "/", "microsoft-expired");
  // A school whose IT hasn't allowed outside apps answers here, before any code.
  if (isAdminConsentError(params.get("error"), params.get("error_description"))) return back(request, state.returnTo, "microsoft-school");
  if (params.get("error") || !params.get("code")) return back(request, state.returnTo, "microsoft-cancelled");
  try {
    const asked = state.abilities.filter((entry): entry is MicrosoftAbility => KNOWN.includes(entry));
    const grant = await exchangeMicrosoftCode(params.get("code")!, `${request.nextUrl.origin}/api/spectra/connectors/microsoft/callback`,
      asked.length ? asked : ["files"]);
    const granted = abilitiesOfScope(grant.scope);
    if (!granted.length) return back(request, state.returnTo, "microsoft-scope");
    const identity = grantIdentity(grant);
    const connectionId = await convexMutation<Record<string, unknown>, string>("cloudConnections:save", {
      provider: "microsoft",
      externalId: identity.externalId,
      label: identity.email?.trim() || identity.name?.trim() || "Microsoft",
      ...(identity.email ? { email: identity.email } : {}),
      scopes: (grant.scope ?? "").split(/\s+/).filter(Boolean),
      abilities: Object.fromEntries(granted.map((ability) => [ability, "on"])),
      token: sealTokens(tokensOf(grant), account.accountId, "microsoft"),
    });
    return back(request, state.returnTo, "microsoft-connected", connectionId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("MICROSOFT_ADMIN_CONSENT")) return back(request, state.returnTo, "microsoft-school");
    console.warn("[spectra:connectors] Microsoft connect failed", message.slice(0, 200));
    return back(request, state.returnTo, "microsoft-failed");
  }
}
