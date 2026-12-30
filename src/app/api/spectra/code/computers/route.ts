import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { askForProof, freshProof } from "@/lib/fresh-proof";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { confirmComputer } from "@/features/spectra/code/github-server";

/** The person's yes, once for each computer, to it getting their GitHub key. Only with a fresh proof that it is them. */
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const { accountId } = await requireAccount();
    const { computer } = (await request.json().catch(() => ({}))) as { computer?: unknown };
    const proof = await freshProof();
    if (typeof computer === "string" && proof && (await confirmComputer(accountId, computer, proof))) return NextResponse.json({ confirmed: true });
    return askForProof();
  }, request);
}
