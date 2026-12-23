import { NextRequest, NextResponse } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { approve, declineAddress, readConnectRequest } from "@/features/spectra/assistants/oauth";

/** Where ChatGPT and Claude find Spectra, for the page that explains how to connect them. */
export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    if (process.env.SPECTRA_MCP_ENABLED !== "1" || process.env.NODE_ENV === "production") return NextResponse.json({ address: null });
    await requireActor();
    return NextResponse.json({ address: process.env.SPECTRA_MCP_ADDRESS || null }, { headers: { "cache-control": "no-store" } });
  }, request);
}

/** The answer to "Connect ChatGPT to Spectra?", from the page that asks it and signed in as the person it is about. */
export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    if (process.env.SPECTRA_MCP_ENABLED !== "1" || process.env.NODE_ENV === "production") return new NextResponse(null, { status: 404 });
    if (request.headers.get("origin") !== request.nextUrl.origin) return NextResponse.json({ error: "Not for this page." }, { status: 403 });
    const actor = await requireActor({ fresh: true });
    const body = (await request.json().catch(() => ({}))) as { request?: unknown; allow?: unknown; canEdit?: unknown };
    const asked = await readConnectRequest(body.request);
    if (!asked) return NextResponse.json({ error: "This took too long. Go back and press Connect again." }, { status: 410 });
    const address = body.allow === true ? await approve(asked, actor.clerkId, body.canEdit === true) : declineAddress(asked);
    return NextResponse.json({ address }, { headers: { "cache-control": "no-store" } });
  }, request);
}
