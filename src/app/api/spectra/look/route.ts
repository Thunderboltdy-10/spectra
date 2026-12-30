import { NextResponse, type NextRequest } from "next/server";
import { requireAccount } from "@/lib/auth-server";
import { convexMutation } from "@/lib/convex-server";
import { withRouteErrorHandling } from "@/lib/route-handler";
import { lookThrough } from "@/features/spectra/proposals/look-server";
import { readTimeZone } from "@/features/spectra/today/daily-brief";
import { LOOK_REASONS, type LookFrom, type LookReason } from "../../../../../shared/context-look";

/*
 * The look at the end of Setup (proposals/look-server.ts): once through
 * everything that came in, for works and workspaces worth having. News after
 * that is looked through by the queue (convex/backgroundWork.ts).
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
    // Everything but Setup's own look goes through the queue, page open or not. Older pages still ask here.
    if (reason !== "setup") {
      await convexMutation("backgroundWork:news", { kind: "look" });
      return NextResponse.json({ ok: true, looked: false, made: 0, offered: 0 });
    }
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
