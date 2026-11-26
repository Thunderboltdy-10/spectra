import { NextResponse, type NextRequest } from "next/server";
import { requireActor } from "@/lib/auth-server";
import { convexMutation } from "@/lib/convex-server";
import { withRouteErrorHandling } from "@/lib/route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Where a request too large to send directly leaves its body. */
export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    await requireActor();
    return NextResponse.json(await convexMutation<Record<string, never>, { stagedId: string; uploadUrl: string }>("stagedUploads:begin", {}));
  }, request);
}
