import type { NextRequest } from "next/server";
import * as z from "zod";
import { requireActor } from "@/lib/auth-server";
import { convexMutation } from "@/lib/convex-server";
import { withRouteErrorHandling } from "@/lib/route-handler";

const held = z.object({ id: z.string().min(1).max(64), holder: z.string().min(1).max(80), turn: z.number().int().min(0).max(100) }).strict();

/** A page that closes hands its job on (device-jobs/at-work.tsx): only an ordinary request still goes out then. */
export async function POST(request: NextRequest) {
  return withRouteErrorHandling(async () => {
    await requireActor();
    const given = held.safeParse(await request.json().catch(() => null));
    if (!given.success) return new Response("That isn't a job.", { status: 400 });
    return Response.json({ ok: await convexMutation("deviceJobs:letGo", given.data) });
  }, request);
}
