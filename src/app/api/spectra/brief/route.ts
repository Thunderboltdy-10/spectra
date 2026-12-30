import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { readTimeZone, zonedDay } from "@/features/spectra/today/daily-brief";
import { writeMorningBrief } from "@/features/spectra/today/brief-server";

/*
 * Writes the morning brief for Home (docs/product/HOME.md, "The morning
 * brief") when it opens and the queue hasn't written it
 * (/api/spectra/background): the student was signed out, or the queue is not
 * configured. The brief reaches Home through its live query, so the answer
 * only says whether this call wrote it.
 */

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(request: Request) {
  const input = (await request.json().catch(() => null)) as { timeZone?: unknown } | null;
  const timeZone = readTimeZone(input?.timeZone);
  try {
    const session = await auth();
    if (!session.userId) return NextResponse.json({ ok: false }, { status: 401 });
    // Finished even when the tab that asked for it closes or moves on.
    const written = await writeMorningBrief({ day: zonedDay(Date.now(), timeZone), timeZone, signal: AbortSignal.timeout(280_000) });
    return NextResponse.json({ ok: true, written });
  } catch (error) {
    console.warn("[spectra:brief]", error instanceof Error ? `${error.name}: ${error.message}` : error);
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
