import { NextResponse, type NextRequest } from "next/server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { connectorGateway } from "@/lib/connectors/gateway";
import { ownMicrosoftConnection } from "@/lib/connectors/microsoft/owned";
import { ownGoogleConnection } from "@/lib/connectors/google/owned";
import { GMAIL_READ_SCOPE } from "@/lib/connectors/google/api";

/*
 * A short-lived access token for reading one inbox from the browser
 * (docs/workspace/05-mail.md, "Reading without storing"): lists, bodies,
 * attachments and search go straight from Microsoft or Google to the page,
 * and nothing passes through Spectra. The refresh token never leaves the
 * server; the browser keeps this one in memory only.
 */

export const runtime = "nodejs";

type MailRow = { provider?: string; abilities?: { mail?: string }; scopes?: string[] };

export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const connectionId = request.nextUrl.searchParams.get("connection");
    const row = await connectorGateway<MailRow | null>("connection", { connectionId }).catch(() => null);
    let accessToken: string;
    let provider: "microsoft" | "google";
    if (row?.provider === "google") {
      const { connection, client } = await ownGoogleConnection(connectionId);
      const own = connection as unknown as MailRow;
      if (own.abilities?.mail !== "on") throw new Error("MAIL_NOT_ON: Switch on Mail for this account in Connections.");
      if (!own.scopes?.includes(GMAIL_READ_SCOPE)) throw new Error("MAIL_SEND_ONLY: Spectra can send from this Gmail but not read it. Reconnect it to read here.");
      accessToken = await client.accessToken();
      provider = "google";
    } else {
      const { connection, client } = await ownMicrosoftConnection(connectionId);
      if ((connection as MailRow).abilities?.mail !== "on") throw new Error("MAIL_NOT_ON: Switch on Mail for this account in Connections.");
      accessToken = await client.accessToken();
      provider = "microsoft";
    }
    const response = NextResponse.json({ ok: true, accessToken, provider });
    response.headers.set("cache-control", "no-store");
    return response;
  }, request);
}
