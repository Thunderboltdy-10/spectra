import "server-only";

import { createHash } from "node:crypto";
import { cleanDescription } from "../../../shared/outside-calendar";
import { weekdayOf, zonedDay, zonedParts } from "../../../shared/zoned-time";
import { GOOGLE_CAL, googleRow, graphRow, type CalendarConnection, type GoogleEvent, type GoogleTime, type GraphEvent, type GraphTime, type Row } from "./calendar";
import { connectorGateway } from "./gateway";
import { GoogleError, googleClient, type GoogleConnection } from "./google/api";
import { GraphError, graphClient, type MicrosoftConnection } from "./microsoft/api";

/*
 * Adding, changing and removing an event in Google Calendar or Outlook from
 * Spectra (docs/workspace/04-calendar-tasks.md, "Changing an outside event").
 * The event is read there first: what was changed on both sides since Spectra
 * last saw it is never written over. An event with other people in it is left
 * to its own calendar, which tells them; nothing here can send an invitation.
 */

export type NewOutsideEvent = {
  layerId: string; title: string; startAt: number; endAt: number; allDay?: boolean; timeZone: string; location?: string; notes?: string;
  repeat?: { everyWeeks: number; until: string }; requestId: string;
};
export type OutsideEdit = { title?: string; startAt?: number; endAt?: number; allDay?: boolean; location?: string; notes?: string };
/** `date` is when that one date of a series starts, as Spectra shows it. */
export type OutsideTarget = { layerId: string; providerId: string; date?: number; which?: "this" | "all" };

type Known = {
  providerId: string; title: string; startAt?: number; endAt?: number; allDay: boolean; timezone?: string; location?: string; description?: string;
  rule?: string; seriesId?: string; originalStartAt?: number; masterId?: string; guests?: boolean; version?: string;
};
type Place = {
  layer: { id: string; accountId?: string; connectionId?: string; providerId: string; name: string; writable: boolean; source: "google" | "microsoft" | "link" };
  event: Known | null;
};
type Provider = {
  name: string;
  add(calendarId: string, event: NewOutsideEvent): Promise<Row | null>;
  /** The event as it is there now. */
  read(calendarId: string, id: string): Promise<Current>;
  /** One date of a Google series that was never changed by itself. */
  dateOf(calendarId: string, seriesId: string, startAt: number): Promise<Current>;
  write(calendarId: string, current: Current, edit: OutsideEdit, timeZone: string, series: boolean): Promise<Row | null>;
  remove(calendarId: string, id: string): Promise<void>;
};
type Current = { id: string; row: Row; notes: string; raw: GoogleEvent | GraphEvent; stamp?: string };

const place = <T>(payload: Record<string, unknown>) => connectorGateway<T>("calendar", payload);
const GONE = "CALENDAR_EVENT_NOT_FOUND: That event isn't there any more.";
const gone = (error: unknown) => (error instanceof GoogleError || error instanceof GraphError) && (error.status === 404 || error.status === 410);

async function open(accountId: string, layerId: string, providerId?: string) {
  const found = await place<Place | null>({ action: "event", layerId, ...(providerId ? { providerId } : {}) });
  if (!found || found.layer.accountId !== accountId || !found.layer.connectionId) throw new Error("CALENDAR_LAYER_NOT_FOUND: This calendar isn't in Spectra any more.");
  if (!found.layer.writable) throw new Error("CALENDAR_READ_ONLY_FORBIDDEN: This calendar can only be read, so change it where it lives.");
  const connection = await connectorGateway<CalendarConnection | null>("connection", { connectionId: found.layer.connectionId });
  if (!connection || connection.accountId !== accountId) throw new Error("CONNECTION_NOT_FOUND: That account isn't connected any more.");
  if (connection.state !== "active") throw new Error("CONNECTION_REVOKED: That account has to be connected again.");
  if (connection.abilities?.calendar !== "on") throw new Error("CALENDAR_OFF_FORBIDDEN: Calendar is off for that account.");
  return { ...found, provider: connection.provider === "microsoft" ? outlook(connection as MicrosoftConnection) : google(connection as GoogleConnection) };
}

/** Words for a refusal the provider gave, where a person can do something about it. */
async function asking<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (gone(error)) throw new Error(GONE);
    if ((error instanceof GoogleError || error instanceof GraphError) && error.status === 403) throw new Error("CALENDAR_REFUSED_FORBIDDEN: That calendar doesn't let Spectra change this event.");
    throw error;
  }
}

const refuseGuests = (provider: Provider) =>
  new Error(`CALENDAR_GUESTS_LOCKED: Other people are invited to this. Change it in ${provider.name}, which tells them.`);

/** What came of it goes to Spectra's copy at once; then the calendar is read again for anything else it changed. */
async function keep(layerId: string, upserts: Row[], removed: string[] = []) {
  if (upserts.length || removed.length) await place({ action: "apply", layerId, kind: "calendar", events: upserts, removed, done: true });
  await place({ action: "wrote", layerId });
}

export async function addOutsideEvent(accountId: string, event: NewOutsideEvent): Promise<{ providerId?: string; calendar: string }> {
  if (!event.title.trim()) throw new Error("CALENDAR_TITLE_REQUIRED: Give it a title.");
  if (!(event.endAt >= event.startAt)) throw new Error("CALENDAR_TIMES_INVALID: It ends before it starts.");
  const { layer, provider } = await open(accountId, event.layerId);
  const row = await asking(() => provider.add(layer.providerId, event));
  await keep(event.layerId, row ? [row] : []);
  return { ...(row ? { providerId: row.providerId } : {}), calendar: layer.name };
}

/** Which event at the provider is meant: the one date, or the series it is part of. */
async function target(accountId: string, at: OutsideTarget) {
  const { layer, event, provider } = await open(accountId, at.layerId, at.providerId);
  if (!event) throw new Error(GONE);
  if (event.guests) throw refuseGuests(provider);
  const seriesId = event.rule ? event.providerId : event.seriesId ?? event.masterId;
  const series = at.which === "all" && Boolean(seriesId);
  const date = at.date ?? event.startAt;
  const current = await asking(() =>
    series ? provider.read(layer.providerId, seriesId!)
    : event.rule && date !== undefined ? provider.dateOf(layer.providerId, event.providerId, date)
    : provider.read(layer.providerId, event.providerId));
  if (current.row.guests) throw refuseGuests(provider);
  // How Spectra has it: one date of a series has its own hours.
  const length = event.startAt !== undefined && event.endAt !== undefined ? event.endAt - event.startAt : 0;
  const known: Known = event.rule && date !== undefined && !series ? { ...event, startAt: date, endAt: date + length } : event;
  /** A series is held against its own copy; Outlook gives none, only its dates. */
  const compare = !series || event.rule !== undefined;
  return { layer, provider, seriesId, series, current, known, compare };
}

const sameNotes = (a: string | undefined, b: string | undefined) => (a ?? "").replace(/\s+/g, " ").trim() === (b ?? "").replace(/\s+/g, " ").trim();
const elsewhere = (provider: Provider) => new Error(`CALENDAR_ELSEWHERE_CONFLICT: This was changed in ${provider.name} in the meantime. Spectra shows how it is there now.`);

/** The parts being changed that somebody changed there as well since Spectra last saw it. */
function changedThere(known: Known, now: Row, edit: OutsideEdit) {
  return (edit.title !== undefined && now.title !== known.title && now.title !== edit.title) ||
    ((edit.startAt !== undefined || edit.endAt !== undefined) && (now.startAt !== known.startAt || now.endAt !== known.endAt)) ||
    (edit.location !== undefined && (now.location ?? "") !== (known.location ?? "") && (now.location ?? "") !== edit.location);
}

export async function changeOutsideEvent(accountId: string, at: OutsideTarget, edit: OutsideEdit, timeZone: string): Promise<{ providerId: string; calendar: string }> {
  if (edit.title !== undefined && !edit.title.trim()) throw new Error("CALENDAR_TITLE_REQUIRED: Give it a title.");
  if (edit.startAt !== undefined && edit.endAt !== undefined && edit.endAt < edit.startAt) throw new Error("CALENDAR_TIMES_INVALID: It ends before it starts.");
  for (let attempt = 0; ; attempt += 1) {
    const { layer, provider, series, current, known, compare } = await target(accountId, at);
    if (compare && changedThere(known, current.row, edit)) {
      await keep(at.layerId, [current.row]);
      throw elsewhere(provider);
    }
    if (edit.notes !== undefined && !sameNotes(edit.notes, current.row.description) && written(current.notes))
      throw new Error(`CALENDAR_NOTES_LOCKED: These notes have formatting or are long. Change them in ${provider.name}.`);
    let change = edit;
    if (series && (edit.startAt !== undefined || edit.endAt !== undefined)) change = { ...edit, ...seriesTimes(provider, known, current, edit, timeZone) };
    try {
      const row = await asking(() => provider.write(layer.providerId, current, change, timeZone, series));
      await keep(at.layerId, row ? [row] : []);
      return { providerId: row?.providerId ?? current.id, calendar: layer.name };
    } catch (error) {
      // Somebody changed it between the read and the write: looked at once more.
      if ((error instanceof GoogleError || error instanceof GraphError) && (error.status === 412 || error.status === 409) && attempt < 2) continue;
      throw error;
    }
  }
}

/** Every date moves by as much as the one they moved, on the same day of the week. */
function seriesTimes(provider: Provider, known: Known, current: Current, edit: OutsideEdit, timeZone: string) {
  const zone = known.timezone ?? timeZone;
  const from = known.startAt ?? 0;
  const startAt = edit.startAt ?? from;
  const endAt = edit.endAt ?? startAt + ((known.endAt ?? from) - from);
  const dates = "recurrence" in current.raw ? current.raw.recurrence ?? [] : [];
  if (known.allDay || edit.allDay || zonedDay(from, zone) !== zonedDay(startAt, zone) || (startAt !== from && dates.some((line) => line.startsWith("EXDATE") || line.startsWith("RDATE"))))
    throw new Error(`CALENDAR_SERIES_LOCKED: Moving every date to another day is done in ${provider.name}. Here you can move this one, or change the time of all of them.`);
  const start = (current.row.startAt ?? from) + (startAt - from);
  return { startAt: start, endAt: start + (endAt - startAt) };
}

export async function removeOutsideEvent(accountId: string, at: OutsideTarget): Promise<{ title: string; calendar: string }> {
  const { layer, provider, seriesId, series, current, known, compare } = await target(accountId, at).catch((error) => {
    // Taken away there already: Spectra's copy goes too.
    if (error instanceof Error && error.message === GONE) return keep(at.layerId, [], [at.providerId]).then(() => Promise.reject(error));
    throw error;
  });
  if (compare && (current.row.title !== known.title || current.row.startAt !== known.startAt)) {
    await keep(at.layerId, [current.row]);
    throw elsewhere(provider);
  }
  await provider.remove(layer.providerId, current.id).catch((error) => {
    if (!gone(error)) throw error;
  });
  // One date of a Google series stays as a gap in it, so the series skips that day.
  const gap = !series && current.row.seriesId ? [{ ...current.row, status: "cancelled" as const, version: undefined }] : [];
  await keep(at.layerId, gap, gap.length ? [] : [series ? seriesId! : current.id, ...(series ? [at.providerId] : [])]);
  return { title: known.title, calendar: layer.name };
}

/** Notes somebody formatted, or too long for Spectra to have whole: writing plain words over them would lose something. */
const written = (notes: string) => /<(a|b|strong|i|em|u|ul|ol|li|table|img|h[1-6]|font)\b/i.test(notes) || cleanDescription(notes, 1_200).length >= 1_190;

const pad = (value: number) => String(value).padStart(2, "0");
/** A moment on a zone's own clock, as "2026-01-05T09:00:00". */
const clock = (at: number, timeZone: string) => {
  const { hour, minute } = zonedParts(at, timeZone);
  return `${zonedDay(at, timeZone)}T${pad(hour)}:${pad(minute)}:00`;
};
/** An all-day event is kept from UTC midnight to UTC midnight. */
const day = (at: number) => new Date(at).toISOString().slice(0, 10);
const wholeDays = (startAt: number, endAt: number) => ({ from: day(startAt), to: day(Math.max(endAt, startAt + 86_400_000)) });

// ------------------------------------------------------------------- Google

/** Nobody is emailed about anything Spectra does here. */
const QUIET = "sendUpdates=none";

function google(connection: GoogleConnection): Provider {
  const client = googleClient(connection);
  const events = (calendarId: string) => `${GOOGLE_CAL}/calendars/${encodeURIComponent(calendarId)}/events`;
  const current = (event: GoogleEvent): Current => {
    const row = event.status === "cancelled" ? null : googleRow(event, undefined);
    if (!row) throw new Error(GONE);
    return { id: event.id, row, notes: event.description ?? "", raw: event, ...(event.etag ? { stamp: event.etag } : {}) };
  };
  const times = (startAt: number, endAt: number, allDay: boolean, zone: string): { start: Record<string, unknown>; end: Record<string, unknown> } => {
    if (allDay) {
      const { from, to } = wholeDays(startAt, endAt);
      // Said to be nothing, or Google keeps the hour it had beside the day.
      return { start: { date: from, dateTime: null, timeZone: null }, end: { date: to, dateTime: null, timeZone: null } };
    }
    const time = (at: number) => ({ dateTime: new Date(at).toISOString(), timeZone: zone, date: null });
    return { start: time(startAt), end: time(endAt) };
  };
  return {
    name: "Google Calendar",
    async add(calendarId, event) {
      // The same press sent twice is the same event: Google takes an id of our own, in the letters it allows.
      const id = `sp${createHash("sha256").update(`${calendarId}|${event.requestId}`).digest("hex").slice(0, 40)}`;
      const until = event.repeat ? `${event.repeat.until.replace(/-/g, "")}${event.allDay ? "" : "T235959Z"}` : "";
      const body = {
        id, summary: event.title.trim(), ...times(event.startAt, event.endAt, event.allDay === true, event.timeZone),
        ...(event.location ? { location: event.location } : {}), ...(event.notes ? { description: event.notes } : {}),
        ...(event.repeat ? { recurrence: [`RRULE:FREQ=WEEKLY;INTERVAL=${event.repeat.everyWeeks};UNTIL=${until}`] } : {}),
      };
      const made = await client.request<GoogleEvent>("POST", `${events(calendarId)}?${QUIET}`, body).catch((error) => {
        if (error instanceof GoogleError && error.status === 409) return client.request<GoogleEvent>("GET", `${events(calendarId)}/${id}`);
        throw error;
      });
      return googleRow(made, event.timeZone);
    },
    read: async (calendarId, id) => current(await client.request<GoogleEvent>("GET", `${events(calendarId)}/${encodeURIComponent(id)}`)),
    async dateOf(calendarId, seriesId, startAt) {
      const series = `${events(calendarId)}/${encodeURIComponent(seriesId)}/instances`;
      const found = await client.request<{ items?: GoogleEvent[] }>("GET", `${series}?originalStart=${encodeURIComponent(new Date(startAt).toISOString())}`);
      const same = (time: GoogleTime | undefined) => (time?.date ? Date.parse(`${time.date}T00:00:00Z`) : Date.parse(time?.dateTime ?? "")) === startAt;
      const event = found.items?.find((item) => same(item.originalStartTime));
      if (!event) throw new Error(GONE);
      return current(event);
    },
    async write(calendarId, now, edit, timeZone) {
      const allDay = edit.allDay ?? now.row.allDay;
      const startAt = edit.startAt ?? now.row.startAt!;
      const endAt = edit.endAt ?? startAt + ((now.row.endAt ?? now.row.startAt!) - now.row.startAt!);
      const moved = edit.startAt !== undefined || edit.endAt !== undefined || edit.allDay !== undefined;
      const body = {
        ...(edit.title !== undefined ? { summary: edit.title.trim() } : {}),
        ...(moved ? times(startAt, endAt, allDay, (now.raw as GoogleEvent).start?.timeZone ?? timeZone) : {}),
        ...(edit.location !== undefined ? { location: edit.location } : {}),
        ...(edit.notes !== undefined ? { description: edit.notes } : {}),
      };
      const headers = now.stamp ? { "if-match": now.stamp } : undefined;
      return googleRow(await client.request<GoogleEvent>("PATCH", `${events(calendarId)}/${encodeURIComponent(now.id)}?${QUIET}`, body, { headers }), timeZone);
    },
    remove: async (calendarId, id) => void (await client.request("DELETE", `${events(calendarId)}/${encodeURIComponent(id)}?${QUIET}`)),
  };
}

// ---------------------------------------------------------------- Microsoft

type GraphFull = GraphEvent & { body?: { content?: string }; originalStartTimeZone?: string; "@odata.etag"?: string };
const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

function outlook(connection: MicrosoftConnection): Provider {
  const client = graphClient(connection);
  const inZone = (zone: string) => ({ headers: { Prefer: `outlook.timezone="${zone}"` } });
  const event = (id: string) => `/me/events/${encodeURIComponent(id)}`;
  const read = async (_calendarId: string, id: string): Promise<Current> => {
    const now = await client.request<GraphFull>("GET", event(id), undefined, inZone("UTC"));
    const row = now.isCancelled ? null : graphRow(now);
    if (!row) throw new Error(GONE);
    return { id: now.id, row, notes: now.body?.content ?? "", raw: now, ...(now["@odata.etag"] ? { stamp: now["@odata.etag"] } : {}) };
  };
  const times = (startAt: number, endAt: number, allDay: boolean, zone: string): { start: GraphTime; end: GraphTime; isAllDay: boolean } => {
    const { from, to } = wholeDays(startAt, endAt);
    const time = (at: number, date: string) => ({ dateTime: allDay ? `${date}T00:00:00` : clock(at, zone), timeZone: zone });
    return { start: time(startAt, from), end: time(endAt, to), isAllDay: allDay };
  };
  /** A series keeps the clock it was made on, or a change of summer time would move half of it. */
  const seriesTimesOf = async (now: Current, startAt: number, endAt: number) => {
    const zone = (now.raw as GraphFull).originalStartTimeZone;
    if (!zone || zone.startsWith("tzone:")) throw new Error("CALENDAR_SERIES_LOCKED: The time of every date is changed in Outlook. Here you can move this one.");
    const own = await client.request<GraphFull>("GET", event(now.id), undefined, inZone(zone));
    const shift = (time: GraphTime | undefined, by: number) => ({ dateTime: new Date(Date.parse(`${time!.dateTime!.slice(0, 19)}Z`) + by).toISOString().slice(0, 19), timeZone: zone });
    return { start: shift(own.start, startAt - now.row.startAt!), end: shift(own.end, endAt - now.row.endAt!) };
  };
  return {
    name: "Outlook",
    async add(calendarId, input) {
      const starts = input.allDay ? day(input.startAt) : zonedDay(input.startAt, input.timeZone);
      const made = await client.request<GraphEvent>("POST", `/me/calendars/${encodeURIComponent(calendarId)}/events`, {
        subject: input.title.trim(), ...times(input.startAt, input.endAt, input.allDay === true, input.timeZone),
        // The same press sent twice is the same event.
        transactionId: input.requestId,
        ...(input.location ? { location: { displayName: input.location } } : {}),
        ...(input.notes ? { body: { contentType: "text", content: input.notes } } : {}),
        ...(input.repeat ? { recurrence: {
          pattern: { type: "weekly", interval: input.repeat.everyWeeks, daysOfWeek: [WEEKDAYS[weekdayOf(starts)]], firstDayOfWeek: "monday" },
          range: { type: "endDate", startDate: starts, endDate: input.repeat.until, recurrenceTimeZone: input.timeZone },
        } } : {}),
      }, inZone("UTC"));
      // A series comes in as its dates, with the read that follows.
      return input.repeat ? null : graphRow(made);
    },
    read,
    dateOf: (calendarId, id) => read(calendarId, id),
    async write(_calendarId, now, edit, timeZone, series) {
      const allDay = edit.allDay ?? now.row.allDay;
      const startAt = edit.startAt ?? now.row.startAt!;
      const endAt = edit.endAt ?? startAt + ((now.row.endAt ?? now.row.startAt!) - now.row.startAt!);
      const moved = edit.startAt !== undefined || edit.endAt !== undefined || edit.allDay !== undefined;
      const made = await client.request<GraphEvent>("PATCH", event(now.id), {
        ...(edit.title !== undefined ? { subject: edit.title.trim() } : {}),
        ...(moved ? (series ? await seriesTimesOf(now, startAt, endAt) : times(startAt, endAt, allDay, timeZone)) : {}),
        ...(edit.location !== undefined ? { location: { displayName: edit.location } } : {}),
        ...(edit.notes !== undefined ? { body: { contentType: "text", content: edit.notes } } : {}),
      }, { headers: { ...inZone("UTC").headers, ...(now.stamp ? { "if-match": now.stamp } : {}) } });
      return series ? null : graphRow(made);
    },
    remove: async (_calendarId, id) => void (await client.request("DELETE", event(id))),
  };
}
