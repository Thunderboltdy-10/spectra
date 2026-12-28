import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { lookThrough } from "@/features/spectra/proposals/look-server";
import { readTimeZone } from "@/features/spectra/today/daily-brief";
import { LOOK_REASONS, type LookFrom, type LookReason } from "../../../../../shared/context-look";

/*
 * Something new came into someone's Spectra (an account, a memory, a class):
 * looks through it once for works and workspaces worth having
 * (proposals/look-server.ts). The account says whether it is time for a look,
 * so asking often costs nothing.
 */

export const runtime = "nodejs";
export const maxDuration = 120;

const TOLD_CHARS = 40_000;
const FROM: readonly LookFrom[] = ["school", "memory", "library"];

export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    await requireAccount();
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const reason = LOOK_REASONS.find((each): each is LookReason => each === body.reason);
    if (!reason) return NextResponse.json({ ok: false }, { status: 400 });
    // Finished even when the page that asked moves on.
    const done = await lookThrough(
      {
        reason,
        timeZone: readTimeZone(body.timeZone),
        ...(typeof body.told === "string" ? { told: body.told.slice(0, TOLD_CHARS) } : {}),
        ...(Array.isArray(body.make) ? { make: FROM.filter((from) => (body.make as unknown[]).includes(from)) } : {}),
      },
      AbortSignal.timeout(100_000),
    );
    return NextResponse.json({ ok: true, ...done });
  }, request);
}
