import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { ownMicrosoftConnection } from "@/lib/connectors/microsoft/owned";

/*
 * A short-lived access token for the student's own Microsoft connection, so
 * the browser calls OneDrive directly (its picker, a folder's listing, a
 * file's bytes) and nothing passes through Spectra (03, Decisions). The
 * token lasts under an hour and the browser keeps it in memory only.
 */

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const { client } = await ownMicrosoftConnection(request.nextUrl.searchParams.get("connection"));
    const response = NextResponse.json({ ok: true, accessToken: await client.accessToken(), graph: "https://graph.microsoft.com/v1.0" });
    response.headers.set("cache-control", "no-store");
    return response;
  }, request);
}
