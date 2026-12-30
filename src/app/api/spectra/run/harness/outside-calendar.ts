import { outsideEventsBetween, type OutsideOccurrence } from "@/features/spectra/calendar/data/outside-server";
import { addOutsideEvent, changeOutsideEvent, removeOutsideEvent } from "@/lib/connectors/calendar-write";
import { calendarLocalTimeToEpoch } from "../../../../../../shared/calendar-time";
import type { LayerWire } from "../../../../../../convex/calendarLayers";
import { query } from "./io";

/*
 * The AI in Google Calendar and Outlook (docs/workspace/04-calendar-tasks.md,
 * "The AI and Calendar"): what is on them, and adding, changing or removing an
 * event there. An event is named by its calendar, its own id and the date it
 * was read on, so one date of a series can be told from the rest.
 */

const PREFIX = "outside:";
const eventId = (event: Pick<OutsideOccurrence, "layerId" | "providerId" | "startAt">) => `${PREFIX}${event.layerId}|${event.startAt}|${event.providerId}`;

export function readOutsideId(id: string): { layerId: string; date: number; providerId: string } | null {
  const [layerId, date, ...rest] = id.startsWith(PREFIX) ? id.slice(PREFIX.length).split("|") : [];
  const providerId = rest.join("|");
  return layerId && providerId && Number.isFinite(Number(date)) ? { layerId, date: Number(date), providerId } : null;
}

async function owner() {
  const account = await query<object, { accountId: string } | null>("identity:account", {});
  if (!account) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return account.accountId;
}

export async function readOutsideEvents(from: number, to: number) {
  const events = await outsideEventsBetween(from, to, query);
  return events.map((event) => ({ ...event, id: eventId(event) }));
}

/** The calendars an event can be written to, by the name the person knows. */
export async function writableCalendars() {
  const mine = await query<object, { layers: LayerWire[] } | null>("calendarLayers:mine", {});
  return (mine?.layers ?? []).filter((layer) => layer.kind === "calendar" && layer.writable && layer.shown)
    .map((layer) => ({ layerId: String(layer.id), name: layer.name, account: layer.connection?.nickname ?? "", primary: layer.primary }));
}

async function calendarNamed(name: string) {
  const all = await writableCalendars();
  const wanted = name.trim().toLowerCase();
  const matching = all.filter((calendar) => calendar.name.toLowerCase() === wanted || `${calendar.account} · ${calendar.name}`.toLowerCase() === wanted);
  const found = matching.length ? matching : all.filter((calendar) => `${calendar.account} ${calendar.name}`.toLowerCase().includes(wanted));
  const one = found.length === 1 ? found[0] : found.find((calendar) => calendar.primary);
  if (one) return one;
  throw new Error(`CALENDAR_NOT_FOUND: ${all.length ? `There is no one calendar called "${name}" Spectra can write to. These can be: ${all.map((calendar) => `${calendar.account} · ${calendar.name}`).join("; ")}.` : "No calendar outside Spectra can be written to. They connect one in Connections."}`);
}

/** All-day events run from UTC midnight to UTC midnight, wherever the person is. */
const midnight = (local: string) => Date.parse(`${local.slice(0, 10)}T00:00:00Z`);

export type OutsideWrite = {
  itemId?: string; calendar?: string; title?: string; start?: string; end?: string; allDay?: boolean; notes?: string; location?: string;
  everyDate?: boolean; repeat?: { everyWeeks: number; until: string };
};

export async function writeOutsideEvent(input: OutsideWrite, timeZone: string, requestId: string): Promise<{ note: string; at?: number }> {
  const accountId = await owner();
  const read = (local: string) => (input.allDay ? midnight(local) : calendarLocalTimeToEpoch(local, timeZone, "earlier"));
  const startAt = input.start ? read(input.start) : undefined;
  const last = input.end ? read(input.end) : undefined;
  const endAt = input.allDay && startAt !== undefined ? Math.max(startAt, last ?? startAt) + 86_400_000 : last;
  if (!input.itemId) {
    if (startAt === undefined || !input.title || !input.calendar) throw new Error("CALENDAR_EVENT_INVALID: It needs a title, a start and which calendar.");
    const { layerId } = await calendarNamed(input.calendar);
    const made = await addOutsideEvent(accountId, {
      layerId, title: input.title, startAt, endAt: endAt ?? startAt + 3_600_000, allDay: input.allDay === true, timeZone, requestId,
      ...(input.location ? { location: input.location } : {}), ...(input.notes ? { notes: input.notes } : {}), ...(input.repeat ? { repeat: input.repeat } : {}),
    });
    return { note: `Added to ${made.calendar}`, at: startAt };
  }
  const at = readOutsideId(input.itemId);
  if (!at) throw new Error("CALENDAR_EVENT_NOT_FOUND: Read the calendar again for this event's id.");
  const done = await changeOutsideEvent(accountId, { ...at, which: input.everyDate ? "all" : "this" }, {
    ...(input.title !== undefined ? { title: input.title } : {}), ...(startAt !== undefined ? { startAt } : {}), ...(endAt !== undefined ? { endAt } : {}),
    ...(input.allDay !== undefined && startAt !== undefined ? { allDay: input.allDay } : {}), ...(input.location !== undefined ? { location: input.location } : {}), ...(input.notes !== undefined ? { notes: input.notes } : {}),
  }, timeZone);
  return { note: `Changed in ${done.calendar}`, at: startAt ?? at.date };
}

export async function removeOutside(input: { itemId: string; everyDate?: boolean }): Promise<{ note: string }> {
  const at = readOutsideId(input.itemId);
  if (!at) throw new Error("CALENDAR_EVENT_NOT_FOUND: Read the calendar again for this event's id.");
  const done = await removeOutsideEvent(await owner(), { ...at, which: input.everyDate ? "all" : "this" });
  return { note: `Took "${done.title}" off ${done.calendar}` };
}
