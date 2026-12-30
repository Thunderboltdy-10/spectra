import { NextRequest, NextResponse } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { askForProof, showedItIsThem } from "@/lib/fresh-proof";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { approve, declineAddress, readConnectRequest } from "@/features/spectra/assistants/oauth";
import { assistantsAddress, assistantsOn, assistantsOpenTo } from "@/features/spectra/assistants/open-to";

/** Where ChatGPT and Claude find Spectra, for the page that explains how to connect them. */
export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    if (!assistantsOn()) return NextResponse.json({ address: null });
    const { email } = await requireActor();
    return NextResponse.json({ address: assistantsOpenTo(email) ? assistantsAddress() : null }, { headers: { "cache-control": "no-store" } });
  }, request);
}

/** The answer to "Connect ChatGPT to Spectra?", from the page that asks it and signed in as the person it is about. */
export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    if (!assistantsOn()) return new NextResponse(null, { status: 404 });
    if (request.headers.get("origin") !== request.nextUrl.origin) return NextResponse.json({ error: "Not for this page." }, { status: 403 });
    const actor = await requireActor({ fresh: true });
    const body = (await request.json().catch(() => ({}))) as { request?: unknown; allow?: unknown; canEdit?: unknown };
    const asked = await readConnectRequest(body.request);
    if (!asked) return NextResponse.json({ error: "This took too long. Go back and press Connect again." }, { status: 410 });
    if (body.allow === true && !assistantsOpenTo(actor.email))
      return NextResponse.json({ error: `Spectra in ${asked.assistantName} isn't open to your account yet.` }, { status: 403 });
    // It works on after this session has ended.
    if (body.allow === true && !(await showedItIsThem())) return askForProof();
    const address = body.allow === true ? await approve(asked, actor.clerkId, body.canEdit === true) : declineAddress(asked);
    return NextResponse.json({ address }, { headers: { "cache-control": "no-store" } });
  }, request);
}
