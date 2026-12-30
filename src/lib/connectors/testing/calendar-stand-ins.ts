/*
 * Stand-ins for Google Calendar and Outlook, for tests: one calendar kept in
 * memory, answering the way each of them documents. Google gives a repeating
 * event once with the dates that differ; Outlook gives every date by itself,
 * and only its hours where nothing else differs. No real calendar is touched.
 */

const DAY = 86_400_000;
type Answer = { status: number; body?: unknown };
export type Call = { method: string; url: URL; body?: Record<string, unknown>; headers: Headers };
export type StandIn = {
  host: string;
  calls: Call[];
  answer(call: Call): Answer;
  /** Somebody else's hands: what is done in the calendar itself. */
  there: {
    add(event: { title: string; startAt: number; endAt: number; weeks?: number; guests?: boolean }): string;
    /** `date` names one date of a repeating event. */
    change(id: string, change: { title?: string; startAt?: number; endAt?: number }, date?: number): void;
    remove(id: string, date?: number): void;
    /** What is on it now, a repeating event on each of its dates. */
    list(): Array<{ title: string; startAt: number; endAt: number }>;
  };
};

/** A date of a series is known by its day, so moving its hour keeps it the same date. */
const day = (at: number) => Math.floor(at / DAY);
const iso = (at: number) => new Date(at).toISOString();
type Kept = { id: string; seq: number; title: string; startAt: number; endAt: number; weeks?: number; guests?: boolean; notes?: string; gone?: boolean; seriesId?: string; original?: number };

/** What both keep the same way: events, one-off changes to a series, and the order things happened in. */
function book(name: (id: string, at: number) => string) {
  let seq = 0;
  let made = 0;
  const events = new Map<string, Kept>();
  const touch = (event: Kept) => events.set(event.id, { ...event, seq: (seq += 1) });
  const dates = (series: Kept) => Array.from({ length: series.weeks ?? 1 }, (_, week) => series.startAt + week * 7 * DAY);
  const own = (series: Kept, original: number) => [...events.values()].find((event) => event.seriesId === series.id && day(event.original!) === day(original));
  const there = {
    add(event: { title: string; startAt: number; endAt: number; weeks?: number; guests?: boolean; id?: string; notes?: string }) {
      const id = event.id ?? `ev${(made += 1)}`;
      touch({ ...event, id, seq: 0 });
      return id;
    },
    change(id: string, change: Partial<Kept>, date?: number) {
      const event = events.get(id)!;
      if (date === undefined) return void touch({ ...event, ...change });
      const length = event.endAt - event.startAt;
      const now = own(event, date) ?? { id: name(id, date), seq: 0, title: event.title, startAt: date, endAt: date + length, seriesId: id, original: date };
      touch({ ...now, ...change });
    },
    remove(id: string, date?: number) {
      if (date === undefined) touch({ ...events.get(id)!, gone: true });
      else there.change(id, { gone: true } as never, date);
    },
    list() {
      return [...events.values()].filter((event) => !event.gone).flatMap((event) => {
        if (!event.weeks) return [event];
        return dates(event).flatMap((at) => (own(event, at) ? [] : [{ ...event, startAt: at, endAt: at + event.endAt - event.startAt }]));
      }).map(({ title, startAt, endAt }) => ({ title, startAt, endAt })).sort((a, b) => a.startAt - b.startAt);
    },
  };
  return { events, there, dates, own, now: () => seq };
}

const GUESTS = [{ self: true, email: "me@example.test", type: "required" }, { email: "friend@example.test", type: "required" }];

export function googleStandIn(): StandIn {
  const NAME = (id: string, at: number) => `${id}_${iso(at).replace(/[-:]|\.\d+/g, "")}`;
  const { events, there, own, now } = book(NAME);
  const etag = (event: Kept) => `"${event.seq}"`;
  const wire = (event: Kept): Record<string, unknown> => {
    // A date taken off a series says only which one it was.
    if (event.gone) return { id: event.id, status: "cancelled", etag: etag(event), ...(event.seriesId ? { recurringEventId: event.seriesId, originalStartTime: { dateTime: iso(event.original!) } } : {}) };
    return {
      id: event.id, status: "confirmed", etag: etag(event), summary: event.title, iCalUID: `${event.seriesId ?? event.id}@google.test`, ...(event.notes ? { description: event.notes } : {}),
      start: { dateTime: iso(event.startAt), timeZone: "Europe/Madrid" }, end: { dateTime: iso(event.endAt), timeZone: "Europe/Madrid" },
      ...(event.weeks ? { recurrence: [`RRULE:FREQ=WEEKLY;COUNT=${event.weeks}`] } : {}), ...(event.guests ? { attendees: GUESTS } : {}),
      ...(event.seriesId ? { recurringEventId: event.seriesId, originalStartTime: { dateTime: iso(event.original!) } } : {}),
    };
  };
  const read = (body: Record<string, unknown>) => {
    const time = (key: string) => Date.parse((body[key] as { dateTime?: string } | undefined)?.dateTime ?? "");
    return {
      ...(typeof body.summary === "string" ? { title: body.summary } : {}), ...(typeof body.description === "string" ? { notes: body.description } : {}),
      ...(body.start ? { startAt: time("start"), endAt: time("end") } : {}),
    };
  };
  const calls: Call[] = [];
  return {
    host: "www.googleapis.com", calls, there,
    answer(call) {
      calls.push(call);
      const path = decodeURIComponent(call.url.pathname).replace("/calendar/v3", "");
      if (path === "/users/me/calendarList") return { status: 200, body: { items: [{ id: "cal-1", summary: "School things", accessRole: "owner", primary: true }] } };
      if (path === "/channels/stop") return { status: 204 };
      if (path === "/calendars/cal-1/events/watch") return { status: 200, body: { id: call.body!.id, resourceId: "res-1", expiration: String(call.body!.expiration) } };
      const [, id, more] = /^\/calendars\/cal-1\/events(?:\/([^/]+)(?:\/(instances))?)?$/.exec(path) ?? [];
      if (!id && call.method === "POST") {
        const body = call.body!;
        if (events.has(String(body.id))) return { status: 409 };
        const weeks = /UNTIL=(\d{4})(\d{2})(\d{2})/.exec(String((body.recurrence as string[] | undefined)?.[0] ?? ""));
        const at = read(body) as { title: string; startAt: number; endAt: number };
        there.add({ ...at, id: String(body.id), ...(weeks ? { weeks: Math.floor((Date.UTC(+weeks[1]!, +weeks[2]! - 1, +weeks[3]! + 1) - at.startAt) / (7 * DAY)) + 1 } : {}) } as never);
        return { status: 200, body: wire(events.get(String(body.id))!) };
      }
      if (!id) {
        const since = call.url.searchParams.get("syncToken");
        const items = [...events.values()].filter((event) => (since ? event.seq > Number(since) : !event.gone || event.seriesId)).map(wire);
        return { status: 200, body: { items, nextSyncToken: String(now()), timeZone: "Europe/Madrid" } };
      }
      const event = events.get(id) ?? (() => {
        // One date that was never changed by itself has a name all the same.
        const [seriesId, stamp] = id.split("_");
        const series = events.get(seriesId ?? "");
        const at = stamp ? Date.parse(stamp.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z")) : NaN;
        return series && Number.isFinite(at) ? { ...series, id, weeks: undefined, notes: series.notes, startAt: at, endAt: at + series.endAt - series.startAt, seriesId, original: at } : undefined;
      })();
      if (!event || event.gone) return { status: event ? 410 : 404 };
      if (more) {
        const at = Date.parse(call.url.searchParams.get("originalStart")!);
        const date = own(event, at) ?? { ...event, weeks: undefined, id: NAME(id, at), startAt: at, endAt: at + event.endAt - event.startAt, seriesId: id, original: at };
        return { status: 200, body: { items: date.gone ? [] : [wire(date)] } };
      }
      if (call.method === "GET") return { status: 200, body: wire(event) };
      const held = call.headers.get("if-match");
      if (held && held !== etag(event)) return { status: 412 };
      events.set(id, event);
      if (call.method === "DELETE") there.remove(id);
      else there.change(id, read(call.body!));
      return call.method === "DELETE" ? { status: 204 } : { status: 200, body: wire(events.get(id)!) };
    },
  };
}

export function outlookStandIn(): StandIn {
  const NAME = (id: string, at: number) => `${id}_${iso(at).slice(0, 10)}`;
  const { events, there, dates, own, now } = book(NAME);
  const time = (at: number) => ({ dateTime: iso(at).replace("Z", "0000"), timeZone: "UTC" });
  const wire = (event: Kept, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: event.id, "@odata.etag": `W/"${event.seq}"`, changeKey: String(event.seq), subject: event.title, iCalUId: event.seriesId ?? event.id, isAllDay: false,
    originalStartTimeZone: "UTC", start: time(event.startAt), end: time(event.endAt), ...(event.notes ? { bodyPreview: event.notes, body: { contentType: "html", content: `<html><body>${event.notes}</body></html>` } } : {}),
    attendees: event.guests ? GUESTS : [], ...(event.weeks ? { type: "seriesMaster" } : event.seriesId ? { type: "exception", seriesMasterId: event.seriesId } : { type: "singleInstance" }), ...extra,
  });
  const nameOf = (series: Kept, at: number) => NAME(series.id, at);
  /** A series as Outlook hands it over: itself, then each date with only its hours. */
  const spread = (series: Kept) => [
    wire(series),
    ...dates(series).map((at) => {
      const changed = own(series, at);
      if (changed) return changed.gone ? { id: changed.id, "@removed": { reason: "deleted" } } : wire(changed);
      return { id: nameOf(series, at), type: "occurrence", seriesMasterId: series.id, start: time(at), end: time(at + series.endAt - series.startAt), "@odata.etag": `W/"${series.seq}"` };
    }),
  ];
  const read = (body: Record<string, unknown>) => {
    const at = (key: string) => {
      const { dateTime, timeZone } = body[key] as { dateTime: string; timeZone: string };
      const wall = Date.parse(`${dateTime.slice(0, 19)}Z`);
      if (timeZone === "UTC") return wall;
      const shown = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" }).format(wall).replace(" ", "T");
      return wall - (Date.parse(`${shown}Z`) - wall);
    };
    return {
      ...(typeof body.subject === "string" ? { title: body.subject } : {}), ...(body.body ? { notes: String((body.body as { content: string }).content) } : {}),
      ...(body.start ? { startAt: at("start"), endAt: at("end") } : {}),
    };
  };
  const calls: Call[] = [];
  return {
    host: "graph.microsoft.com", calls, there,
    answer(call) {
      calls.push(call);
      const path = decodeURIComponent(call.url.pathname).replace("/v1.0", "");
      if (path === "/me/calendars") return { status: 200, body: { value: [{ id: "cal-1", name: "School things", canEdit: true, isDefaultCalendar: true }] } };
      if (path === "/subscriptions") return { status: 201, body: { id: "sub-1", expirationDateTime: call.body!.expirationDateTime } };
      if (path === "/me/calendars/cal-1/calendarView/delta") {
        const since = Number(call.url.searchParams.get("$deltatoken") ?? 0);
        const value = [...events.values()].filter((event) => event.seq > since).flatMap((event) => {
          if (event.gone) return event.weeks ? dates(event).map((at) => ({ id: nameOf(event, at), "@removed": { reason: "deleted" } })) : since ? [{ id: event.id, "@removed": { reason: "deleted" } }] : [];
          if (event.weeks) return spread(event);
          // Its series is in the same answer already, with this date in it.
          return event.seriesId && (events.get(event.seriesId)?.seq ?? 0) > since ? [] : [wire(event)];
        });
        return { status: 200, body: { value, "@odata.deltaLink": `https://graph.microsoft.com/v1.0/me/calendars/cal-1/calendarView/delta?$deltatoken=${now()}` } };
      }
      if (path === "/me/calendars/cal-1/events") {
        const id = there.add(read(call.body!) as never);
        return { status: 201, body: wire(events.get(id)!) };
      }
      const id = /^\/me\/events\/([^/]+)$/.exec(path)?.[1] ?? "";
      const event = events.get(id) ?? (() => {
        const series = events.get(id.split("_")[0]!);
        const at = series?.weeks ? dates(series).find((date) => nameOf(series, date) === id) : undefined;
        return series && at !== undefined ? { ...series, id, weeks: undefined, startAt: at, endAt: at + series.endAt - series.startAt, seriesId: series.id, original: at } : undefined;
      })();
      if (!event || event.gone) return { status: 404 };
      if (call.method === "GET") return { status: 200, body: wire(event) };
      const held = call.headers.get("if-match");
      if (held && held !== `W/"${event.seq}"`) return { status: 412 };
      events.set(id, event);
      if (call.method === "DELETE") there.remove(id);
      else there.change(id, read(call.body!));
      return call.method === "DELETE" ? { status: 204 } : { status: 200, body: wire(events.get(id)!) };
    },
  };
}
