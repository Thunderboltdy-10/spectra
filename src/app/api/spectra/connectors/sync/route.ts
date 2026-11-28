import { NextResponse } from "next/server";
import { verifyScheduledCallback } from "@/lib/scheduled-callback";
import { parseJob, runJob } from "@/lib/connectors/jobs";

/*
 * A connector job from convex/cloudSync.ts `send`, signed with a key derived
 * for this purpose only. It runs with no student session: everything it reads
 * and writes goes through the signed connector gateway. Every answer is 200
 * with `state` or `error`, so Convex can tell a refusal to park on from a
 * failure worth retrying.
 */

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyScheduledCallback(request, raw, "spectra-connector-sync:v1")) return new Response("Forbidden", { status: 403 });
  const job = parseJob(raw);
  if (!job) return NextResponse.json({ error: "CONNECTOR_JOB_INVALID" });
  try {
    return NextResponse.json(await runJob(job));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/^(RATE_LIMITED|REMOTE_GONE|CONNECTION_REVOKED)/.test(message)) console.warn("[spectra:connectors]", job.kind, message);
    return NextResponse.json({ error: message.slice(0, 300) });
  }
}
