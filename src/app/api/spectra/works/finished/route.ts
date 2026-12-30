import { NextResponse, type NextRequest } from "next/server";
import { tellFinishedWorks } from "@/features/spectra/profile/finished-works-server";
import { requireAccount } from "@/lib/auth-server";
import { withRouteErrorHandling } from "@/lib/route-handler";

/*
 * Passport is open and some finished works have nothing written about them:
 * the next few are told (profile/finished-works-server.ts). They reach the
 * page through its live query, so the answer only says whether there may be more.
 */

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    await requireAccount();
    return NextResponse.json({ ok: true, told: await tellFinishedWorks({ signal: AbortSignal.timeout(50_000) }) });
  }, request);
}
