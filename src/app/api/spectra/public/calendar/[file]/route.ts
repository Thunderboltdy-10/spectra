import { connectorGateway } from "@/lib/connectors/gateway";
import { writeIcs } from "../../../../../../../shared/outside-calendar";

/*
 * A person's Spectra events as a calendar other apps subscribe to (04,
 * "Seeing Spectra's events elsewhere"): /api/spectra/public/calendar/<secret>.ics.
 * The secret is the only key; resetting it in Calendar stops the old link.
 */

type FeedRow = { id: string; title: string; startAt: number; endAt: number; allDay: boolean; location?: string; notes?: string; updatedAt: number };

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const token = (await params).file.replace(/\.ics$/, "");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return new Response("Not found", { status: 404 });
  let events: FeedRow[] | null;
  try {
    events = await connectorGateway<FeedRow[] | null>("calendar", { action: "feed", token });
  } catch {
    // Only a link that is gone is "not found": a calendar app told that drops the subscription.
    return new Response("Try again later", { status: 503, headers: { "retry-after": "900" } });
  }
  if (!events) return new Response("Not found", { status: 404 });
  return new Response(writeIcs("Spectra", events.map((event) => ({ ...event, id: String(event.id) }))), {
    headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=900" },
  });
}
