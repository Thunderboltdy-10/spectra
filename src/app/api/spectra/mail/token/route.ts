import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { ownMicrosoftConnection } from "@/lib/connectors/microsoft/owned";

/*
 * A short-lived access token for reading one Outlook inbox from the browser
 * (docs/workspace/05-mail.md, "Reading without storing"): lists, bodies,
 * attachments and search go straight from Microsoft to the page, and nothing
 * passes through Spectra. The refresh token never leaves the server; the
 * browser keeps this one in memory only.
 */

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const { connection, client } = await ownMicrosoftConnection(request.nextUrl.searchParams.get("connection"));
    if ((connection as { abilities?: { mail?: string } }).abilities?.mail !== "on")
      throw new Error("MAIL_NOT_ON: Switch on Mail for this account in Connections.");
    const response = NextResponse.json({ ok: true, accessToken: await client.accessToken(), graph: "https://graph.microsoft.com/v1.0" });
    response.headers.set("cache-control", "no-store");
    return response;
  }, request);
}
