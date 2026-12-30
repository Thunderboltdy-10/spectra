import { NextResponse } from "next/server";
import { asOwner, verifyScheduledCallback } from "@/lib/scheduled-callback";
import { startRun } from "../run/harness/helpers";
import { mutate } from "../run/harness/io";

/*
 * A schedule's time came (convex/schedules.ts, signed with its key): starts
 * the run as the person, signed in anywhere or not. The run itself is an
 * ordinary one on a worker of its own, so this answers at once.
 */

export const runtime = "nodejs";

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyScheduledCallback(request, raw)) return new Response("Forbidden", { status: 403 });
  const { runId, clerkId } = JSON.parse(raw) as { runId?: unknown; clerkId?: unknown };
  if (typeof runId !== "string" || typeof clerkId !== "string") return NextResponse.json({ ok: false }, { status: 400 });
  try {
    const started = await asOwner(clerkId, async () => {
      const run = await mutate<unknown & object, { threadId: string; key: string; timeZone: string; prompt: string } | null>("schedules:prepare", { actorClerkId: clerkId, runId });
      if (!run) return false;
      await startRun({ actorClerkId: clerkId, ...run, fromSpectra: true, origin: "schedule" });
      return true;
    }, { signIn: true });
    console.info("[spectra:schedule]", JSON.stringify({ runId, started }));
    return NextResponse.json({ ok: true });
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    console.warn("[spectra:schedule]", JSON.stringify({ runId, failed: said.slice(0, 200) }));
    return NextResponse.json({ ok: false, error: said.slice(0, 200) }, { status: 503 });
  }
}
