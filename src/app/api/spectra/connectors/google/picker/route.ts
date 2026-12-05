import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { driveBrowseAllowed, driveBrowseOffered, googlePickerConfig } from "@/lib/connectors/google/api";
import { ownGoogleConnection } from "@/lib/connectors/google/owned";

/*
 * What Google's Picker needs in the browser: a short-lived access token for
 * the student's own connection, the browser key and the project number. A
 * file picked there is shared with Spectra under drive.file, and nothing else.
 * `browse` says whether the same token may list the whole Drive (the student
 * allowed it), so the Add sheet can show folders itself.
 */

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const config = googlePickerConfig();
    const { client, connection } = await ownGoogleConnection(request.nextUrl.searchParams.get("connection"));
    const allowed = driveBrowseAllowed((connection as { scopes?: string[] }).scopes);
    if (!config && !allowed) throw new Error("CONNECTOR_UNCONFIGURED: Google file picking isn't set up on this deployment.");
    const accessToken = await client.accessToken();
    const response = NextResponse.json({
      ok: true, accessToken, ...(config ?? { developerKey: "", appId: "" }),
      browse: { offered: driveBrowseOffered() || allowed, allowed },
    });
    response.headers.set("cache-control", "no-store");
    return response;
  }, request);
}
