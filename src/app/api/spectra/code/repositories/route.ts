import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { fingerprint, readGoAhead } from "@/features/spectra/code/go-ahead";
import { orConfirm } from "@/features/spectra/code/confirm-first";
import { bringHere, findRepositories } from "@/features/spectra/code/github-server";

/** The person's repositories on GitHub, and bringing one to their computer. */
export const runtime = "nodejs";
export const maxDuration = 180;

export async function GET(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const { accountId } = await requireAccount();
    return NextResponse.json({ repositories: await findRepositories(accountId, (request.nextUrl.searchParams.get("q") ?? "").slice(0, 200)) });
  }, request);
}

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    const { accountId } = await requireAccount();
    const body = (await request.json().catch(() => ({}))) as { repository?: unknown; computer?: unknown; goAhead?: unknown };
    const said = readGoAhead(body.goAhead);
    return await orConfirm(bringHere({ accountId, ...(said ? { goAhead: await fingerprint(said.word) } : {}) }, String(body.repository ?? ""), typeof body.computer === "string" ? body.computer : undefined));
  }, request);
}
