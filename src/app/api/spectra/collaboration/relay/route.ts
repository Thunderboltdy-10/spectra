import { NextRequest } from "next/server";
import { signAgentHubTicket } from "../../../../../../shared/agent-hub-ticket.mjs";
import { requireActor } from "@/lib/auth-server";
import { ok } from "@/lib/http";
import { withRouteErrorHandling } from "@/lib/route-handler";

/*
 * A browser's way to work kept on one of its own computers when the page can't
 * reach that computer itself: a short ticket for the hub, which pipes the
 * browser to the account's Bridge. Only the signed-in account, only to its own
 * computers, and the hub lets a browser open and see works, nothing more.
 */

export const runtime = "nodejs";

/** Long enough for a page to reconnect a few times before it asks again. */
const TICKET_MS = 5 * 60_000;

function hubAddress() {
  const raw = process.env.SPECTRA_AGENT_HUB_URL?.trim().replace(/\/$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") url.protocol = "wss:";
    else if (url.protocol === "http:") url.protocol = "ws:";
    if (url.protocol !== "wss:" && url.protocol !== "ws:") return null;
    return `${url.origin}${url.pathname.replace(/\/$/, "")}/_spectra/agent-hub/browser`;
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const actor = await requireActor();
    const url = hubAddress();
    const secret = process.env.SPECTRA_COLLAB_TOKEN_SECRET?.trim();
    if (!url || !secret)
      throw new Error("DEVICE_RELAY_UNAVAILABLE: This Spectra can't reach your other computers from the browser.");
    const ticket = await signAgentHubTicket(
      { sub: String(actor.accountId), exp: Date.now() + TICKET_MS, use: "browser" },
      secret,
    );
    return ok({ url, ticket, expiresInMs: TICKET_MS });
  }, request);
}
