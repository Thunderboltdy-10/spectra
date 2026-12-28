import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { gmailReadAsked } from "@/lib/connectors/google/api";
import { withRouteErrorHandling } from "@/lib/route-handler";

export const runtime = "nodejs";

/** Whether signing in again would let Spectra read this person's Gmail, so Mail never sends them round for nothing. */
export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const account = await requireAccount();
    return NextResponse.json({ ok: true, gmailRead: gmailReadAsked(account.email) });
  }, request);
}
