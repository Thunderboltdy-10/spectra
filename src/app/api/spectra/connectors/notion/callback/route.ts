import { type NextRequest } from "next/server";
import { sealTokens } from "@/lib/connectors/crypto";
import { exchangeNotionCode } from "@/lib/connectors/notion/api";
import { answerSignIn, grantFailure, keepGrant, notTheirs, readSignIn } from "@/lib/connectors/sign-in";

/**
 * Notion's answer: the code becomes an encrypted token pair, saved as one
 * connection per workspace, also when it comes back in another browser
 * (sign-in.ts).
 */
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const end = await readSignIn(request, "notion");
  if (!end) return answerSignIn(request, "notion", null, "expired");
  const turnedAway = params.get("code") ? await notTheirs(request, end) : null;
  if (turnedAway) return turnedAway;
  if (params.get("error") || !params.get("code")) return answerSignIn(request, "notion", end, "cancelled");
  try {
    const grant = await exchangeNotionCode(params.get("code")!, `${request.nextUrl.origin}/api/spectra/connectors/notion/callback`);
    const token = sealTokens({ accessToken: grant.access_token, refreshToken: grant.refresh_token ?? undefined }, end.accountId, "notion");
    const connectionId = await keepGrant(end, {
      externalId: grant.workspace_id,
      label: grant.workspace_name?.trim() || "Notion",
      ...(grant.workspace_icon && /^https:\/\//.test(grant.workspace_icon) ? { iconUrl: grant.workspace_icon } : {}),
      botId: grant.bot_id,
      // A Notion grant is the pages the person shared: that is the one ability, so it is on
      // (also after "Pages" was switched on and waiting for this sign-in).
      abilities: { files: "on" },
      token,
    });
    return answerSignIn(request, "notion", end, "connected", connectionId);
  } catch (error) {
    console.warn("[spectra:connectors] Notion connect failed", error instanceof Error ? error.message : error);
    return answerSignIn(request, "notion", end, grantFailure(error));
  }
}
