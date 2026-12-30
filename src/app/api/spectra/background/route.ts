import { NextResponse } from "next/server";
import { goThroughMail } from "@/features/spectra/mail/work-server";
import { tellFinishedWorks } from "@/features/spectra/profile/finished-works-server";
import { lookThrough } from "@/features/spectra/proposals/look-server";
import { prepareWork } from "@/features/spectra/suggested/prepare-server";
import { writeMorningBrief } from "@/features/spectra/today/brief-server";
import { convexMutation } from "@/lib/convex-server";
import { asOwner, verifyScheduledCallback } from "@/lib/scheduled-callback";
import { WORK_KINDS } from "../../../../../shared/background-work";
import { readTimeZone, zonedDay } from "../../../../../shared/zoned-time";

/*
 * One run of what Spectra does for someone by itself, started by the queue in
 * convex/backgroundWork.ts and signed with its key: the brief, working ahead,
 * suggestions, mail or finished works, as the person, with or without a page open.
 */

export const runtime = "nodejs";
export const maxDuration = 300;

const RUN_MS = 280_000;

export async function POST(request: Request) {
  const raw = await request.text();
  if (!verifyScheduledCallback(request, raw)) return new Response("Forbidden", { status: 403 });
  const body = JSON.parse(raw) as { kind?: unknown; clerkId?: unknown; lease?: unknown; timeZone?: unknown };
  const kind = WORK_KINDS.find((each) => each === body.kind);
  if (!kind || typeof body.clerkId !== "string" || typeof body.lease !== "string") return NextResponse.json({ ok: false }, { status: 400 });
  const run = { clerkId: body.clerkId, lease: body.lease, timeZone: readTimeZone(body.timeZone), signal: AbortSignal.timeout(RUN_MS) };
  const started = Date.now();
  try {
    const done = await asOwner(run.clerkId, async () => {
      switch (kind) {
        case "brief":
          return { written: await writeMorningBrief({ day: zonedDay(Date.now(), run.timeZone), timeZone: run.timeZone, signal: run.signal }) };
        case "prepare":
          return { offered: await prepareWork(run) };
        case "look":
          return lookThrough({ reason: "news", timeZone: run.timeZone, lease: run.lease }, run.signal);
        case "mail":
          return goThroughMail(run);
        case "finished": {
          const { go } = await convexMutation<object, { go: boolean }>("backgroundWork:spend", { kind, lease: run.lease });
          return { told: go ? await tellFinishedWorks({ signal: run.signal }) : 0 };
        }
      }
    });
    console.info("[spectra:background]", JSON.stringify({ kind, ms: Date.now() - started, ...done }));
    return NextResponse.json({ ok: true });
  } catch (error) {
    const said = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    console.warn("[spectra:background]", JSON.stringify({ kind, ms: Date.now() - started, failed: said.slice(0, 200) }));
    return NextResponse.json({ ok: false, error: said.slice(0, 200) }, { status: 503 });
  }
}
