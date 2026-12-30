import { type NextRequest } from "next/server";
import { sealTokens } from "@/lib/connectors/crypto";
import {
  abilitiesOfScope, exchangeMicrosoftCode, grantIdentity, isAdminConsentError, tokensOf, type MicrosoftAbility,
} from "@/lib/connectors/microsoft/api";
import { answerSignIn, grantFailure, keepGrant, notTheirs, readSignIn } from "@/lib/connectors/sign-in";

/**
 * Microsoft's answer: the code becomes an encrypted token pair, saved as one
 * connection per Microsoft account. The abilities switched on are the ones
 * Microsoft actually granted, never only the ones asked for. The answer may
 * come back in another browser than the one that started (the desktop app
 * opens Microsoft in the person's own): the sign-in's record says whose it is.
 */
export const runtime = "nodejs";

const KNOWN: readonly string[] = ["files", "calendar", "mail", "tasks"];

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const end = await readSignIn(request, "microsoft");
  if (!end) return answerSignIn(request, "microsoft", null, "expired");
  const turnedAway = params.get("code") ? await notTheirs(request, end) : null;
  if (turnedAway) return turnedAway;
  // A school whose IT hasn't allowed outside apps answers here, before any code.
  if (isAdminConsentError(params.get("error"), params.get("error_description"))) return answerSignIn(request, "microsoft", end, "school");
  if (params.get("error") || !params.get("code")) return answerSignIn(request, "microsoft", end, "cancelled");
  try {
    const asked = end.abilities.filter((entry): entry is MicrosoftAbility => KNOWN.includes(entry));
    const grant = await exchangeMicrosoftCode(params.get("code")!, `${request.nextUrl.origin}/api/spectra/connectors/microsoft/callback`,
      asked.length ? asked : ["files"]);
    const granted = abilitiesOfScope(grant.scope);
    if (!granted.length) return answerSignIn(request, "microsoft", end, "scope");
    const identity = grantIdentity(grant);
    const connectionId = await keepGrant(end, {
      externalId: identity.externalId,
      label: identity.email?.trim() || identity.name?.trim() || "Microsoft",
      ...(identity.email ? { email: identity.email } : {}),
      scopes: (grant.scope ?? "").split(/\s+/).filter(Boolean),
      abilities: Object.fromEntries(granted.map((ability) => [ability, "on"])),
      token: sealTokens(tokensOf(grant), end.accountId, "microsoft"),
    });
    return answerSignIn(request, "microsoft", end, "connected", connectionId);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.startsWith("MICROSOFT_ADMIN_CONSENT")) return answerSignIn(request, "microsoft", end, "school");
    console.warn("[spectra:connectors] Microsoft connect failed", message.slice(0, 200));
    return answerSignIn(request, "microsoft", end, grantFailure(error));
  }
}
