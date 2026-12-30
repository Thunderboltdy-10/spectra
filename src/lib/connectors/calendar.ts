import "server-only";

import { cleanDescription, icsTime } from "../../../shared/outside-calendar";
import { randomUUID } from "node:crypto";
import { channelToken } from "../../../shared/provider-events";
import { connectorGateway } from "./gateway";
import { GoogleError, googleClient, type GoogleConnection } from "./google/api";
import { GraphError, graphClient, GRAPH, type MicrosoftConnection } from "./microsoft/api";

/*
 * Calendars and task lists from a connected Google or Microsoft account
 * (docs/workspace/04-calendar-tasks.md, "Keeping them current"). Each run
 * lists what the account has (new calendars become layers), then fetches the
 * shown layers: Google with its sync token, Outlook with calendar view delta,
 * task lists whole. Rows go to Convex through the signed gateway; tokens never
 * leave the app.
 */

const DAY = 86_400_000;
const BACK = 30 * DAY;
const AHEAD = 180 * DAY;
const CAP = 2_000;
const BATCH = 400;

type Ability = "on" | "needs_permission" | undefined;
export type CalendarConnection = Connection;
type Connection = (GoogleConnection | MicrosoftConnection) & {
  provider: string;
  state: string;
  abilities?: { calendar?: Ability; tasks?: Ability };
};
type Layer = { id: string; kind: "calendar" | "tasks"; providerId: string; shown: boolean; cursor?: string; writable: boolean };
export type Row = {
  providerId: string; icalUid?: string; title: string; startAt?: number; endAt?: number; allDay: boolean; timezone?: string;
  location?: string; description?: string; status?: "confirmed" | "tentative" | "cancelled"; declined?: boolean; dueAt?: number;
  doneAt?: number; rule?: string; exdates?: number[]; seriesId?: string; originalStartAt?: number; masterId?: string; guests?: boolean; webUrl?: string; version?: string;
};
type Found = { providerId: string; name: string; writable: boolean; primary?: boolean; owned?: boolean };

const calendar = <T>(payload: Record<string, unknown>) => connectorGateway<T>("calendar", payload);

export async function syncCalendars(connectionId: string, layerId?: string): Promise<{ state: string }> {
  const connection = await connectorGateway<Connection | null>("connection", { connectionId });
  if (!connection || connection.state !== "active") return { state: "skipped" };
  const provider = connection.provider === "microsoft" ? microsoftCalendars(connection as MicrosoftConnection & Connection) : googleCalendars(connection as GoogleConnection & Connection);
  let layers = await calendar<Layer[]>({ action: "layers", connectionId });
  // Discovery: on every full run, and whenever an ability is on with nothing found for it yet.
  if (!layerId) {
    for (const kind of ["calendar", "tasks"] as const) {
      if (connection.abilities?.[kind] !== "on") continue;
      const found = kind === "calendar" ? await provider.calendars() : await provider.lists();
      layers = (await calendar<{ layers: Layer[] }>({ action: "found", connectionId, kind, found })).layers;
    }
  }
  const due = layers.filter((layer) => (layerId ? layer.id === layerId : layer.shown) && connection.abilities?.[layer.kind] === "on");
  let failed = 0;
  for (const layer of due) {
    try {
      if (layer.kind === "tasks") await sendWhole(layer, await provider.tasks(layer.providerId), undefined, "tasks");
      else await provider.events(layer);
    } catch (error) {
      failed += 1;
      const code = error instanceof Error ? error.message.split(":")[0]! : "FAILED";
      const status = error instanceof GoogleError || error instanceof GraphError ? error.status : 0;
      await calendar({ action: "failed", connectionId, layerId: layer.id, code: status === 403 || status === 404 ? "NO_ACCESS" : code }).catch(() => undefined);
      if (code === "CONNECTION_REVOKED" || code === "RATE_LIMITED") break;
    }
  }
  return { state: failed ? "partial" : "synced" };
}

/** Done (or not) on one task, told to its list. The next sync brings back whatever the provider kept. */
export async function setOutsideTaskDone(connectionId: string, listId: string, taskId: string, done: boolean): Promise<{ state: string }> {
  const connection = await connectorGateway<Connection | null>("connection", { connectionId });
  if (!connection || connection.state !== "active") throw new Error("CONNECTION_REVOKED");
  if (connection.abilities?.tasks !== "on") throw new Error("NO_ACCESS");
  const provider = connection.provider === "microsoft" ? microsoftCalendars(connection as MicrosoftConnection & Connection) : googleCalendars(connection as GoogleConnection & Connection);
  await provider.setDone(listId, taskId, done);
  return { state: done ? "done" : "reopened" };
}

/** A whole layer at once: Convex keeps these rows and drops the rest. */
async function sendWhole(layer: Layer, rows: Row[], cursor: string | undefined, kind: "calendar" | "tasks" = "calendar") {
  const window = rows.length > CAP;
  await calendar({ action: "replace", layerId: layer.id, kind, events: rows.slice(0, CAP), tooBig: window, ...(cursor ? { cursor } : {}) });
}

/** Only what changed, in batches; the cursor is kept with the last one. */
async function sendChanges(layer: Layer, upserts: Row[], removed: string[], cursor: string | undefined) {
  for (let index = 0; index < Math.max(upserts.length, removed.length, 1); index += BATCH) {
    const last = index + BATCH >= Math.max(upserts.length, removed.length);
    await calendar({
      action: "apply", layerId: layer.id, events: upserts.slice(index, index + BATCH), removed: removed.slice(index, index + BATCH),
      done: last, ...(last && cursor ? { cursor } : {}),
    });
  }
}

const inWindow = (row: Row, now = Date.now()) =>
  row.rule ? (row.startAt ?? 0) < now + AHEAD : (row.endAt ?? row.startAt ?? 0) >= now - BACK && (row.startAt ?? 0) < now + AHEAD;
const nearestFirst = (rows: Row[], now = Date.now()) => rows.sort((a, b) => Math.abs((a.startAt ?? 0) - now) - Math.abs((b.startAt ?? 0) - now));

// ------------------------------------------------------------------- Google

export type GoogleTime = { date?: string; dateTime?: string; timeZone?: string };
export type GoogleEvent = {
  id: string; iCalUID?: string; status?: string; summary?: string; location?: string; description?: string; htmlLink?: string; etag?: string;
  start?: GoogleTime; end?: GoogleTime; recurrence?: string[]; recurringEventId?: string; originalStartTime?: GoogleTime;
  attendees?: Array<{ self?: boolean; resource?: boolean; responseStatus?: string }>;
};

const googleAt = (time: GoogleTime | undefined) => {
  if (!time) return undefined;
  if (time.date) return { at: Date.parse(`${time.date}T00:00:00Z`), allDay: true };
  const at = time.dateTime ? Date.parse(time.dateTime) : NaN;
  return Number.isFinite(at) ? { at, allDay: false } : undefined;
};

export function googleRow(event: GoogleEvent, zone: string | undefined): Row | null {
  // One date of a series taken off comes with nothing but which date it was.
  const start = googleAt(event.start) ?? (event.status === "cancelled" ? googleAt(event.originalStartTime) : undefined);
  if (!start) return null;
  const end = googleAt(event.end) ?? start;
  const rule = event.recurrence?.find((line) => line.startsWith("RRULE:"))?.slice(6);
  const exdates = (event.recurrence ?? [])
    .filter((line) => line.startsWith("EXDATE"))
    .flatMap((line) => {
      const [head, values = ""] = line.split(/:(?=[^:]*$)/);
      const tz = /TZID=([^;:]+)/.exec(head ?? "")?.[1] ?? event.start?.timeZone ?? zone;
      return values.split(",").flatMap((value) => {
        const read = icsTime(value, tz);
        return read ? [read.at] : [];
      });
    });
  const original = googleAt(event.originalStartTime);
  const declined = event.attendees?.some((person) => person.self && person.responseStatus === "declined");
  return {
    providerId: event.id,
    ...(event.iCalUID ? { icalUid: event.iCalUID } : {}),
    title: event.summary?.trim() || "Busy",
    startAt: start.at,
    endAt: end.at,
    allDay: start.allDay,
    ...(event.start?.timeZone || zone ? { timezone: event.start?.timeZone ?? zone } : {}),
    ...(event.location ? { location: event.location.slice(0, 300) } : {}),
    ...(event.description ? { description: cleanDescription(event.description) } : {}),
    ...(event.status === "tentative" || event.status === "cancelled" ? { status: event.status } : {}),
    ...(declined ? { declined: true } : {}),
    ...(event.attendees?.some((person) => !person.self && !person.resource) ? { guests: true } : {}),
    ...(rule ? { rule } : {}),
    ...(exdates.length ? { exdates } : {}),
    ...(event.recurringEventId && original ? { seriesId: event.recurringEventId, originalStartAt: original.at } : {}),
    ...(event.htmlLink ? { webUrl: event.htmlLink } : {}),
    ...(event.etag ? { version: event.etag } : {}),
  };
}

export const GOOGLE_CAL = "https://www.googleapis.com/calendar/v3";
/** Pages read in one go, of 2,500 events each. Only the last one carries the mark to go on from: stopping before it would read them all again every time. */
const GOOGLE_PAGES = 40;

function googleCalendars(connection: GoogleConnection & Connection) {
  const client = googleClient(connection);
  const CAL = GOOGLE_CAL;
  const TASKS = "https://tasks.googleapis.com/tasks/v1";
  return {
    async calendars(): Promise<Found[]> {
      const list = await client.request<{ items?: Array<{ id: string; summary?: string; summaryOverride?: string; accessRole?: string; primary?: boolean; hidden?: boolean }> }>(
        "GET", `${CAL}/users/me/calendarList?maxResults=250&minAccessRole=reader`);
      return (list.items ?? []).filter((item) => !item.hidden).map((item) => ({
        providerId: item.id,
        name: item.summaryOverride || item.summary || "Calendar",
        writable: item.accessRole === "owner" || item.accessRole === "writer",
        ...(item.primary ? { primary: true } : {}),
        ...(item.accessRole === "owner" ? { owned: true } : {}),
      }));
    },
    async lists(): Promise<Found[]> {
      const lists = await client.request<{ items?: Array<{ id: string; title?: string }> }>("GET", `${TASKS}/users/@me/lists?maxResults=100`);
      return (lists.items ?? []).map((item, index) => ({ providerId: item.id, name: item.title || "Tasks", writable: true, ...(index === 0 ? { primary: true } : {}) }));
    },
    async events(layer: Layer) {
      const base = `${CAL}/calendars/${encodeURIComponent(layer.providerId)}/events?maxResults=2500&showDeleted=true`;
      if (layer.cursor) {
        try {
          const upserts: Row[] = [];
          const removed: string[] = [];
          let page: string | undefined;
          let next: string | undefined;
          for (let round = 0; round < GOOGLE_PAGES; round += 1) {
            const result = await client.request<{ items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string; timeZone?: string }>(
              "GET", `${base}&syncToken=${encodeURIComponent(layer.cursor)}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
            for (const event of result.items ?? []) {
              // A cancelled occurrence of a series stays, so the series skips it; anything else cancelled is gone.
              if (event.status === "cancelled" && !event.recurringEventId) {
                removed.push(event.id);
                continue;
              }
              const row = googleRow(event, result.timeZone);
              if (row && inWindow(row)) upserts.push(row);
              else removed.push(event.id);
            }
            next = result.nextSyncToken ?? next;
            page = result.nextPageToken;
            if (!page) break;
          }
          await sendChanges(layer, upserts, removed, next);
          return;
        } catch (error) {
          // 410: Google forgot the token. Everything is fetched again.
          if (!(error instanceof GoogleError && error.status === 410)) throw error;
        }
      }
      const now = Date.now();
      const rows: Row[] = [];
      let page: string | undefined;
      let token: string | undefined;
      for (let round = 0; round < GOOGLE_PAGES; round += 1) {
        const result = await client.request<{ items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string; timeZone?: string }>(
          "GET",
          `${base}&timeMin=${encodeURIComponent(new Date(now - BACK).toISOString())}&timeMax=${encodeURIComponent(new Date(now + AHEAD).toISOString())}` +
            (page ? `&pageToken=${encodeURIComponent(page)}` : ""),
        );
        for (const event of result.items ?? []) {
          if (event.status === "cancelled" && !event.recurringEventId) continue;
          const row = googleRow(event, result.timeZone);
          if (row) rows.push(row);
        }
        token = result.nextSyncToken ?? token;
        page = result.nextPageToken;
        if (!page) break;
      }
      await sendWhole(layer, nearestFirst(rows, now), token);
    },
    async setDone(listId: string, taskId: string, done: boolean) {
      await client.request("PATCH", `${TASKS}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
        done ? { status: "completed" } : { status: "needsAction", completed: null });
    },
    async tasks(listId: string): Promise<Row[]> {
      const rows: Row[] = [];
      let page: string | undefined;
      for (let round = 0; round < 10; round += 1) {
        const result = await client.request<{ items?: Array<{ id: string; title?: string; notes?: string; status?: string; due?: string; completed?: string; webViewLink?: string; etag?: string; deleted?: boolean; hidden?: boolean }>; nextPageToken?: string }>(
          "GET", `${TASKS}/lists/${encodeURIComponent(listId)}/tasks?maxResults=100&showCompleted=true&showHidden=true${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
        for (const task of result.items ?? []) {
          if (task.deleted || !task.title?.trim()) continue;
          const doneAt = task.status === "completed" && task.completed ? Date.parse(task.completed) : undefined;
          if (doneAt !== undefined && doneAt < Date.now() - BACK) continue;
          // Google keeps only a task's date: midnight UTC of the day it is due.
          const dueAt = task.due ? Date.parse(task.due.slice(0, 10) + "T00:00:00Z") : undefined;
          rows.push({
            providerId: task.id, title: task.title.trim(), allDay: true,
            ...(dueAt !== undefined && Number.isFinite(dueAt) ? { dueAt } : {}),
            ...(doneAt !== undefined && Number.isFinite(doneAt) ? { doneAt } : {}),
            ...(task.notes ? { description: task.notes.slice(0, 1_500) } : {}),
            ...(task.webViewLink ? { webUrl: task.webViewLink } : {}),
            ...(task.etag ? { version: task.etag } : {}),
          });
        }
        page = result.nextPageToken;
        if (!page) break;
      }
      return rows;
    },
  };
}

// ---------------------------------------------------------------- Microsoft

export type GraphTime = { dateTime?: string; timeZone?: string };
export type GraphEvent = {
  id: string; iCalUId?: string; subject?: string; bodyPreview?: string; isAllDay?: boolean; isCancelled?: boolean; showAs?: string;
  start?: GraphTime; end?: GraphTime; location?: { displayName?: string }; webLink?: string; changeKey?: string;
  responseStatus?: { response?: string }; type?: string; seriesMasterId?: string; attendees?: Array<{ type?: string }>; "@removed"?: unknown;
};

/** Graph's times come in UTC (the Prefer header below); an all-day event keeps its date. */
const graphAt = (time: GraphTime | undefined, allDay: boolean) => {
  if (!time?.dateTime) return undefined;
  if (allDay) return Date.parse(`${time.dateTime.slice(0, 10)}T00:00:00Z`);
  const at = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(time.dateTime) ? time.dateTime : `${time.dateTime}Z`);
  return Number.isFinite(at) ? at : undefined;
};

export function graphRow(event: GraphEvent): Row | null {
  const allDay = event.isAllDay === true;
  const startAt = graphAt(event.start, allDay);
  if (startAt === undefined) return null;
  return {
    providerId: event.id,
    ...(event.iCalUId ? { icalUid: event.iCalUId } : {}),
    title: event.subject?.trim() || "Busy",
    startAt,
    endAt: graphAt(event.end, allDay) ?? startAt,
    allDay,
    ...(event.location?.displayName ? { location: event.location.displayName.slice(0, 300) } : {}),
    ...(event.bodyPreview ? { description: event.bodyPreview.slice(0, 1_500) } : {}),
    ...(event.isCancelled ? { status: "cancelled" as const } : event.showAs === "tentative" ? { status: "tentative" as const } : {}),
    ...(event.responseStatus?.response === "declined" ? { declined: true } : {}),
    ...(event.seriesMasterId ? { masterId: event.seriesMasterId } : {}),
    ...(event.attendees?.some((person) => person.type !== "resource") ? { guests: true } : {}),
    ...(event.webLink ? { webUrl: event.webLink } : {}),
    ...(event.changeKey ? { version: event.changeKey } : {}),
  };
}

function microsoftCalendars(connection: MicrosoftConnection & Connection) {
  const client = graphClient(connection);
  const prefer = { headers: { Prefer: 'outlook.timezone="UTC", odata.maxpagesize=200' } };
  const safe = (link: string | undefined) => (link && link.startsWith(`${GRAPH}/`) ? link : undefined);
  return {
    async calendars(): Promise<Found[]> {
      const list = await client.request<{ value?: Array<{ id: string; name?: string; canEdit?: boolean; isDefaultCalendar?: boolean; isRemovable?: boolean }> }>(
        "GET", "/me/calendars?$select=id,name,canEdit,isDefaultCalendar,isRemovable&$top=100");
      return (list.value ?? []).map((item) => ({
        providerId: item.id,
        name: item.name || "Calendar",
        writable: item.canEdit === true,
        ...(item.isDefaultCalendar ? { primary: true } : {}),
        ...(item.canEdit ? { owned: true } : {}),
      }));
    },
    async lists(): Promise<Found[]> {
      const lists = await client.request<{ value?: Array<{ id: string; displayName?: string; wellknownListName?: string }> }>("GET", "/me/todo/lists?$top=100");
      return (lists.value ?? []).map((item) => ({
        providerId: item.id, name: item.displayName || "Tasks", writable: true,
        ...(item.wellknownListName === "defaultList" ? { primary: true } : {}),
      }));
    },
    async events(layer: Layer): Promise<void> {
      // Calendar view delta gives each occurrence on its own inside the window: no series to expand.
      const now = Date.now();
      const start = new Date(now - BACK).toISOString();
      const end = new Date(now + AHEAD).toISOString();
      const fresh = `/me/calendars/${encodeURIComponent(layer.providerId)}/calendarView/delta?startDateTime=${encodeURIComponent(start)}&endDateTime=${encodeURIComponent(end)}`;
      // The window moves each day: a delta link set up two weeks ago is let go so the new days come in.
      const born = layer.cursor ? deltaAge(layer.cursor) : now;
      if (layer.cursor && now - born > 14 * DAY) return this.events({ ...layer, cursor: undefined });
      const incremental = safe(layer.cursor);
      const came: GraphEvent[] = [];
      const removed: string[] = [];
      /** What a date of a series says when it comes with only its hours. */
      const series = new Map<string, GraphEvent>();
      let link: string | undefined = incremental ?? fresh;
      let next: string | undefined;
      try {
        for (let round = 0; round < 20 && link; round += 1) {
          const result: { value?: GraphEvent[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string } = await client.request("GET", link, undefined, prefer);
          for (const event of result.value ?? []) {
            if (event["@removed"] || event.isCancelled) {
              removed.push(event.id);
              continue;
            }
            // The series itself isn't something on a day; its dates are.
            if (event.type === "seriesMaster") series.set(event.id, event);
            else came.push(event);
          }
          next = result["@odata.deltaLink"] ?? next;
          link = safe(result["@odata.nextLink"]);
        }
      } catch (error) {
        // An expired delta link (410, or Graph's syncStateNotFound): start over.
        if (incremental && error instanceof GraphError && (error.status === 410 || /syncState/i.test(error.code))) {
          await this.events({ ...layer, cursor: undefined });
          return;
        }
        throw error;
      }
      const unsaid = [...new Set(came.flatMap((event) => (event.subject === undefined && event.seriesMasterId && !series.has(event.seriesMasterId) ? [event.seriesMasterId] : [])))];
      for (const id of unsaid.slice(0, 50)) {
        const master = await client.request<GraphEvent>("GET", `/me/events/${encodeURIComponent(id)}`, undefined, prefer).catch(() => null);
        if (master) series.set(id, master);
      }
      const upserts = came.flatMap((event) => {
        const master = event.seriesMasterId ? series.get(event.seriesMasterId) : undefined;
        // Its own words where it has any: a date changed by itself differs from its series.
        const row = graphRow(master ? { ...master, ...event, id: event.id } : event);
        return row ? [row] : [];
      });
      const cursor = next ? stamp(next, born) : undefined;
      if (incremental) await sendChanges(layer, upserts, removed, cursor);
      else await sendWhole(layer, nearestFirst(upserts, now), cursor);
    },
    async setDone(listId: string, taskId: string, done: boolean) {
      await client.request("PATCH", `/me/todo/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
        { status: done ? "completed" : "notStarted" });
    },
    async tasks(listId: string): Promise<Row[]> {
      const rows: Row[] = [];
      let link: string | undefined = `/me/todo/lists/${encodeURIComponent(listId)}/tasks?$top=100`;
      for (let round = 0; round < 10 && link; round += 1) {
        const result: { value?: Array<{ id: string; title?: string; status?: string; dueDateTime?: GraphTime; completedDateTime?: GraphTime; body?: { content?: string }; "@odata.etag"?: string }>; "@odata.nextLink"?: string } =
          await client.request("GET", link);
        for (const task of result.value ?? []) {
          if (!task.title?.trim()) continue;
          const doneAt = task.status === "completed" ? graphAt(task.completedDateTime, false) ?? Date.now() : undefined;
          if (doneAt !== undefined && doneAt < Date.now() - BACK) continue;
          const dueAt = graphAt(task.dueDateTime, true);
          rows.push({
            providerId: task.id, title: task.title.trim(), allDay: true,
            ...(dueAt !== undefined ? { dueAt } : {}),
            ...(doneAt !== undefined ? { doneAt } : {}),
            ...(task.body?.content?.trim() ? { description: cleanDescription(task.body.content) } : {}),
            ...(task["@odata.etag"] ? { version: task["@odata.etag"] } : {}),
          });
        }
        link = safe(result["@odata.nextLink"]);
      }
      return rows;
    },
  };
}

// ---------------------------------------------------------------- pushes

/** The events Worker, which is the only one that tells one calendar's ping from another's. None on a computer of one's own. */
function pushTo(provider: "google" | "microsoft") {
  const events = process.env.SPECTRA_EVENTS_URL?.trim().replace(/\/$/, "");
  const key = process.env.SPECTRA_EVENTS_KEY?.trim();
  return events?.startsWith("https://") && key ? { address: `${events}/${provider}`, key } : null;
}

type Channel = { resource: string; channelId: string; resourceId?: string; expiresAt: number };
const GOOGLE_CHANNEL_MS = 6.9 * DAY;
/** Graph keeps a subscription on events for under seven days. */
const OUTLOOK_CHANNEL_MS = 6.5 * DAY;
const RENEW_AHEAD_MS = 25 * 3_600_000;
/** Outlook has one subscription for every calendar in the account (convex/calendarWatch.ts). */
const OUTLOOK_EVENTS = "events";

/**
 * Keeps an account's shown calendars watched, so a change made there comes in
 * by itself: Google calendar by calendar, Outlook with one subscription. What
 * ends soon is made again, what is no longer shown is let go. A calendar that
 * can't be watched is read every half hour instead (calendarWatch.check).
 */
export async function watchCalendars(connectionId: string): Promise<{ state: string }> {
  const connection = await connectorGateway<Connection | null>("connection", { connectionId });
  if (!connection || connection.state !== "active" || connection.abilities?.calendar !== "on") return { state: "skipped" };
  const provider = connection.provider === "microsoft" ? "microsoft" as const : "google" as const;
  const target = pushTo(provider);
  if (!target) return { state: "unreachable" };
  const { calendars, channels } = await calendar<{ calendars: string[]; channels: Channel[] }>({ action: "watching", connectionId });
  const token = await channelToken(target.key, provider, connectionId);
  const soon = Date.now() + RENEW_AHEAD_MS;
  const keep = (resource: string, channel: { id: string; resourceId?: string }, expiresAt: number) =>
    calendar({ action: "watched", connectionId, resource, channelId: channel.id, ...(channel.resourceId ? { resourceId: channel.resourceId } : {}), expiresAt });
  let watched = 0;
  if (provider === "microsoft") {
    const client = graphClient(connection as MicrosoftConnection);
    const held = channels.find((channel) => channel.resource === OUTLOOK_EVENTS);
    if (!calendars.length || (held && held.expiresAt > soon)) return { state: calendars.length ? "watching" : "none" };
    const expiresAt = Date.now() + OUTLOOK_CHANNEL_MS;
    const made = (held ? await client.renewSubscription(held.channelId, expiresAt).catch(() => null) : null)
      ?? await client.subscribe({ resource: "me/events", notificationUrl: target.address, expiresAt, clientState: token, changeType: "created,updated,deleted" });
    await keep(OUTLOOK_EVENTS, made, Date.parse(made.expirationDateTime) || expiresAt);
    return { state: "watching" };
  }
  const client = googleClient(connection as GoogleConnection);
  const stop = async (channel: Channel) => {
    if (channel.resourceId) await client.request("POST", `${GOOGLE_CAL}/channels/stop`, { id: channel.channelId, resourceId: channel.resourceId }).catch(() => undefined);
  };
  for (const id of calendars) {
    const held = channels.find((channel) => channel.resource === id);
    if (held && held.expiresAt > soon) {
      watched += 1;
      continue;
    }
    try {
      const expiration = Date.now() + GOOGLE_CHANNEL_MS;
      const made = await client.request<{ id: string; resourceId?: string; expiration?: string }>(
        "POST", `${GOOGLE_CAL}/calendars/${encodeURIComponent(id)}/events/watch`,
        { id: randomUUID(), type: "web_hook", address: target.address, token, expiration });
      await keep(id, made, Number(made.expiration) || expiration);
      if (held) await stop(held);
      watched += 1;
    } catch (error) {
      // Holidays and other calendars Google runs itself can't be watched. A lost permission or a limit stops the rest too.
      if (!(error instanceof GoogleError)) throw error;
    }
  }
  for (const channel of channels) {
    if (calendars.includes(channel.resource)) continue;
    await stop(channel);
    await calendar({ action: "unwatched", connectionId, channelId: channel.channelId });
  }
  return { state: watched ? "watching" : "none" };
}

/** A delta link carries when its window was set, so an old one is let go. */
function stamp(link: string, at: number) {
  return `${link.replace(/#at=\d+$/, "")}#at=${at}`;
}
function deltaAge(link: string) {
  const at = Number(/#at=(\d+)$/.exec(link)?.[1]);
  return Number.isFinite(at) ? at : Date.now();
}
