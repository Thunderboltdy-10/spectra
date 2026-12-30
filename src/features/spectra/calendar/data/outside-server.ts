import "server-only";

import type { LayerWire, OutsideItemWire } from "../../../../../convex/calendarLayers";
import { expandOccurrences, stackDuplicates, type OutsideEvent } from "../../../../../shared/outside-calendar";
import { convexQuery } from "@/lib/convex-server";
import type { CalendarItem } from "../domain/model";

/*
 * Google, Outlook and link events for the server: the brief, the look for work
 * ahead and the AI read the same calendars the page shows, a repeating event
 * on each of its days (docs/workspace/04-calendar-tasks.md).
 */

export type OutsideOccurrence = {
  layerId: string; layerName: string; writable: boolean; providerId: string; repeats: boolean;
  title: string; startAt: number; endAt: number; allDay: boolean; timezone?: string; location?: string; description?: string; guests: boolean;
};

type Read = <T>(path: string, args: object) => Promise<T>;
const signedIn: Read = (path, args) => convexQuery<object, never>(path, args);

export async function outsideEventsBetween(from: number, to: number, read: Read = signedIn): Promise<OutsideOccurrence[]> {
  const [mine, range] = await Promise.all([
    read<{ layers: LayerWire[] } | null>("calendarLayers:mine", {}),
    read<{ items: OutsideItemWire[] }>("calendarLayers:range", { from, to }),
  ]);
  const layers = new Map((mine?.layers ?? []).map((layer) => [String(layer.id), layer]));
  const byLayer = new Map<string, OutsideItemWire[]>();
  for (const row of range.items) byLayer.set(String(row.layerId), [...(byLayer.get(String(row.layerId)) ?? []), row]);
  const all = [...byLayer].flatMap(([layerId, rows]) => {
    const layer = layers.get(layerId);
    if (!layer) return [];
    const byId = new Map(rows.map((row) => [row.providerId, row]));
    const events = rows.flatMap((row): OutsideEvent[] => (row.startAt === undefined ? [] : [{ ...row, startAt: row.startAt, endAt: row.endAt ?? row.startAt } as OutsideEvent]));
    return expandOccurrences(events, from, to).map((event) => {
      const row = byId.get(event.providerId);
      return {
        key: `${layerId}:${event.occurrenceKey}`, layerId, layerName: layer.name, writable: layer.writable, providerId: event.providerId,
        repeats: Boolean(event.rule || event.seriesId || row?.masterId), title: event.title, startAt: event.startAt, endAt: event.endAt, allDay: event.allDay,
        ...(event.icalUid ? { icalUid: event.icalUid } : {}), ...(event.timezone ? { timezone: event.timezone } : {}),
        ...(event.location ? { location: event.location } : {}), ...(event.description ? { description: event.description } : {}), guests: row?.guests === true,
      };
    });
  });
  // The same event in two calendars is one thing to know about.
  return stackDuplicates(all).map(({ shown: { key: _key, icalUid: _uid, ...event } }) => event).sort((a, b) => a.startAt - b.startAt);
}

/** The same, as items of the calendar. An all-day one starts at midnight of its day where the person is. */
export async function outsideItemsBetween(from: number, to: number, midnight: (day: string) => number, read?: Read): Promise<CalendarItem[]> {
  const day = (at: number) => midnight(new Date(at).toISOString().slice(0, 10));
  return (await outsideEventsBetween(from - 86_400_000, to + 86_400_000, read)).flatMap((event): CalendarItem[] => {
    const startAt = event.allDay ? day(event.startAt) : event.startAt;
    const endAt = event.allDay ? day(event.endAt) : event.endAt;
    if (endAt <= from && startAt < from) return [];
    if (startAt >= to) return [];
    return [{
      id: `outside:${event.layerId}:${event.providerId}:${event.startAt}`, kind: "personal_event", title: event.title, startAt, endAt, allDay: event.allDay,
      timezone: event.timezone ?? "UTC", timePrecision: event.allDay ? "date_only" : "exact", status: "active", sourceLocked: true, linkedWorkIds: [], revision: 0,
      ...(event.location ? { location: event.location } : {}), ...(event.description ? { notes: event.description.slice(0, 300) } : {}),
    }];
  });
}
