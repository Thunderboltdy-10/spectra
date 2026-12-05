import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { convexMutation } from "@/lib/convex-server";
import { sealTokens } from "@/lib/connectors/crypto";
import { exchangeNotionCode } from "@/lib/connectors/notion/api";
import { STATE_COOKIE, readState } from "@/lib/connectors/oauth-state";

/** Notion's answer: the code becomes an encrypted token pair, saved as one connection per workspace. */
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
  const state = readState(params.get("state"), request.cookies.get(STATE_COOKIE)?.value, "notion");
  if (!state) return back(request, "/", "notion-expired");
  const account = await requireAccount().catch(() => null);
  if (!account || account.accountId !== state.accountId) return back(request, "/", "notion-expired");
  if (params.get("error") || !params.get("code")) return back(request, state.returnTo, "notion-cancelled");
  try {
    const grant = await exchangeNotionCode(params.get("code")!, `${request.nextUrl.origin}/api/spectra/connectors/notion/callback`);
    const token = sealTokens({ accessToken: grant.access_token, refreshToken: grant.refresh_token ?? undefined }, account.accountId, "notion");
    const connectionId = await convexMutation<Record<string, unknown>, string>("cloudConnections:save", {
      provider: "notion",
      externalId: grant.workspace_id,
      label: grant.workspace_name?.trim() || "Notion",
      ...(grant.workspace_icon && /^https:\/\//.test(grant.workspace_icon) ? { iconUrl: grant.workspace_icon } : {}),
      botId: grant.bot_id,
      // A Notion grant is the pages the person shared: that is the one ability, so it is on
      // (also after "Pages" was switched on and waiting for this sign-in).
      abilities: { files: "on" },
      token,
    });
    return back(request, state.returnTo, "notion-connected", connectionId);
  } catch (error) {
    console.warn("[spectra:connectors] Notion connect failed", error instanceof Error ? error.message : error);
    return back(request, state.returnTo, "notion-failed");
  }
}
