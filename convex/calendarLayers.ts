import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalQuery, query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { getAuthenticatedAccount, getActiveMembership } from "./identityShared";
import { accountAway } from "./awayShared";
import { noteCalendarNews } from "./backgroundWork";
import { ensureWatched, nextCheckOf, scheduleSync } from "./calendarSyncShared";
import { CONNECTION_PALETTE } from "./connectionsShared";
import { parseIcs, type OutsideEvent } from "../shared/outside-calendar";
import { spendManualSync } from "./manualSyncs";

/*
 * Calendar layers (docs/workspace/04-calendar-tasks.md): every calendar and
 * task list from outside Spectra, shown beside Spectra's own items. Google and
 * Outlook calendars come in through their connection (the app fetches them
 * with the account's token, through the signed gateway); calendar links are
 * fetched here. The cache keeps 30 days back to 180 ahead; the page reads it
 * by layer and range and expands repeating series itself.
 */

const DAY = 86_400_000;
export const WINDOW_BACK_MS = 30 * DAY;
export const WINDOW_AHEAD_MS = 180 * DAY;
/** Past this a calendar is fetched live only, with a note on its layer. */
export const LAYER_ITEM_CAP = 2_000;
/** A page checks for changes when it opens, once this long has passed (no pushes: links, local development). */
export const CHECK_ON_OPEN_MS = 5 * 60_000;
/** Calendar links are fetched this often while the person is active. */
export const LINK_EVERY_MS = 6 * 60 * 60_000;
const STUCK_AFTER_MS = 15 * 60_000;
const LAYERS_PER_ACCOUNT = 60;
const LINK_MAX_BYTES = 6_000_000;
/** The longest event a range read looks back for: a trip that started before the week. */
const LOOK_BACK_MS = 14 * DAY;
const SERIES_PER_LAYER = 500;

type Ctx = QueryCtx | MutationCtx;

async function me(ctx: Ctx) {
  const account = await getAuthenticatedAccount(ctx);
  if (!account) return null;
  const membership = await getActiveMembership(ctx, account._id);
  return { accountId: account._id, schoolId: membership?.schoolId };
}

async function meOrThrow(ctx: Ctx) {
  const who = await me(ctx);
  if (!who) throw new Error("AUTH_ACCOUNT_REQUIRED");
  return who;
}

/** Every layer the person sees: their own, and their school's calendar links. */
async function layersOf(ctx: Ctx, who: { accountId: Id<"accounts">; schoolId?: Id<"schools"> }) {
  const own = await ctx.db.query("calendarLayers").withIndex("by_account", (q) => q.eq("accountId", who.accountId)).take(LAYERS_PER_ACCOUNT);
  const school = who.schoolId
    ? await ctx.db.query("calendarLayers").withIndex("by_school", (q) => q.eq("schoolId", who.schoolId)).take(20)
    : [];
  return [...own, ...school];
}

async function ownLayer(ctx: Ctx, layerId: Id<"calendarLayers">) {
  const who = await meOrThrow(ctx);
  const layer = await ctx.db.get(layerId);
  if (!layer || layer.accountId !== who.accountId) throw new Error("CALENDAR_LAYER_NOT_FOUND: This calendar isn't in Spectra any more.");
  return { who, layer };
}

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host : undefined;
  } catch {
    return undefined;
  }
};

/** What the page shows of a layer. A link's address stays here; only its host goes out. */
function layerWire(layer: Doc<"calendarLayers">, connection?: Doc<"cloudConnections"> | null) {
  return {
    id: layer._id,
    source: layer.source,
    kind: layer.kind,
    name: layer.name,
    colour: layer.colour,
    writable: layer.writable,
    shown: layer.shown,
    primary: layer.primary ?? false,
    hideDuplicates: layer.hideDuplicates ?? false,
    showDeclined: layer.showDeclined ?? false,
    state: layer.state,
    itemCount: layer.itemCount,
    checkedAt: layer.checkedAt,
    school: Boolean(layer.schoolId),
    host: layer.source === "link" ? hostOf(layer.url) : undefined,
    connection: connection
      ? { id: connection._id, provider: connection.provider, nickname: connection.nickname ?? connection.label, colour: connection.colour ?? "blue", email: connection.email }
      : undefined,
  };
}
export type LayerWire = ReturnType<typeof layerWire>;

/** The layers sidebar: every calendar and task list, grouped by account on the page. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const who = await me(ctx);
    if (!who) return null;
    const layers = await layersOf(ctx, who);
    const connections = new Map<string, Doc<"cloudConnections"> | null>();
    for (const layer of layers)
      if (layer.connectionId && !connections.has(layer.connectionId)) connections.set(layer.connectionId, await ctx.db.get(layer.connectionId));
    const accounts = await ctx.db.query("cloudConnections").withIndex("by_account", (q) => q.eq("accountId", who.accountId)).take(20);
    const feed = await ctx.db.query("calendarFeeds").withIndex("by_account", (q) => q.eq("accountId", who.accountId)).first();
    return {
      layers: layers.map((layer) => layerWire(layer, layer.connectionId ? connections.get(layer.connectionId) : null)),
      // Accounts that could bring calendars: for "Add calendar".
      accounts: accounts
        .filter((row) => row.provider !== "notion" && row.state === "active")
        .map((row) => ({
          id: row._id, provider: row.provider, nickname: row.nickname ?? row.label, colour: row.colour ?? "blue",
          calendar: row.abilities?.calendar ?? "off", tasks: row.abilities?.tasks ?? "off",
        })),
      feed: feed ? { token: feed.token } : null,
      hasSchool: Boolean(who.schoolId),
    };
  },
});

function itemWire(row: Doc<"outsideItems">) {
  return {
    id: row._id,
    layerId: row.layerId,
    kind: row.kind,
    providerId: row.providerId,
    icalUid: row.icalUid,
    title: row.title,
    startAt: row.startAt,
    endAt: row.endAt,
    allDay: row.allDay,
    timezone: row.timezone,
    location: row.location,
    description: row.description,
    status: row.status,
    declined: row.declined,
    dueAt: row.dueAt,
    doneAt: row.doneAt,
    rule: row.rule,
    exdates: row.exdates,
    seriesId: row.seriesId,
    originalStartAt: row.originalStartAt,
    masterId: row.masterId,
    guests: row.guests,
    webUrl: row.webUrl,
  };
}
export type OutsideItemWire = ReturnType<typeof itemWire>;

/**
 * Outside events for a range, from every shown calendar: the rows starting in
 * it (and up to two weeks before, for long ones) and every repeating series,
 * which the page expands for the days on screen.
 */
export const range = query({
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, { from, to }) => {
    const who = await me(ctx);
    if (!who) return { items: [], window: windowNow() };
    // A month view is six weeks; anything wider is read in parts.
    const end = Math.min(to, from + 62 * DAY);
    const layers = (await layersOf(ctx, who)).filter((layer) => layer.kind === "calendar" && layer.shown);
    const items: OutsideItemWire[] = [];
    for (const layer of layers) {
      const dated = await ctx.db
        .query("outsideItems")
        .withIndex("by_layer_start", (q) => q.eq("layerId", layer._id).gte("startAt", from - LOOK_BACK_MS).lt("startAt", end))
        .take(LAYER_ITEM_CAP);
      const series = await ctx.db.query("outsideItems").withIndex("by_layer_repeats", (q) => q.eq("layerId", layer._id).eq("repeats", true)).take(SERIES_PER_LAYER);
      for (const row of [...dated.filter((row) => !row.repeats), ...series]) {
        if (row.declined && !layer.showDeclined) continue;
        if (!row.repeats && row.seriesId === undefined && (row.endAt ?? row.startAt ?? 0) < from) continue;
        items.push(itemWire(row));
      }
    }
    return { items, window: windowNow() };
  },
});

/** The cached window, so the page knows when to fetch a range live instead. */
function windowNow() {
  const today = Math.floor(Date.now() / DAY) * DAY;
  return { from: today - WINDOW_BACK_MS, to: today + WINDOW_AHEAD_MS };
}

/** Outside tasks from every shown list: undone ones, and done ones from the last 30 days. */
export const tasks = query({
  args: {},
  handler: async (ctx) => {
    const who = await me(ctx);
    if (!who) return [];
    const layers = (await layersOf(ctx, who)).filter((layer) => layer.kind === "tasks" && layer.shown);
    const out: OutsideItemWire[] = [];
    for (const layer of layers) {
      const open = await ctx.db.query("outsideItems").withIndex("by_layer_done", (q) => q.eq("layerId", layer._id).eq("doneAt", undefined)).take(500);
      const done = await ctx.db.query("outsideItems").withIndex("by_layer_done", (q) => q.eq("layerId", layer._id).gte("doneAt", Date.now() - WINDOW_BACK_MS)).take(200);
      out.push(...[...open, ...done].map(itemWire));
    }
    return out;
  },
});

// ------------------------------------------------------------------ changes

/** Shows or hides one. Switched on again after a while, its events are fetched now. */
async function turn(ctx: MutationCtx, layer: Doc<"calendarLayers">, shown: boolean) {
  await ctx.db.patch(layer._id, { shown, updatedAt: Date.now() });
  if (!shown) return;
  const now = { ...layer, shown };
  if ((layer.checkedAt ?? 0) < Date.now() - CHECK_ON_OPEN_MS) await scheduleSync(ctx, now);
  await ensureWatched(ctx, [now]);
}

export const setShown = mutation({
  args: { layerId: v.id("calendarLayers"), shown: v.boolean() },
  handler: async (ctx, { layerId, shown }) => {
    const { layer } = await ownLayer(ctx, layerId);
    await turn(ctx, layer, shown);
  },
});

/** "Only show this": every other outside layer is hidden; the page hides Spectra's own layers itself. */
export const onlyShow = mutation({
  args: { layerId: v.optional(v.id("calendarLayers")) },
  handler: async (ctx, { layerId }) => {
    const who = await meOrThrow(ctx);
    const own = await ctx.db.query("calendarLayers").withIndex("by_account", (q) => q.eq("accountId", who.accountId)).take(LAYERS_PER_ACCOUNT);
    for (const layer of own) {
      if (layer.kind !== "calendar") continue;
      const shown = layer._id === layerId;
      if (layer.shown !== shown) await turn(ctx, layer, shown);
    }
  },
});

/** Shows every calendar again. */
export const showAll = mutation({
  args: {},
  handler: async (ctx) => {
    const who = await meOrThrow(ctx);
    const own = await ctx.db.query("calendarLayers").withIndex("by_account", (q) => q.eq("accountId", who.accountId)).take(LAYERS_PER_ACCOUNT);
    for (const layer of own) if (layer.kind === "calendar" && !layer.shown) await turn(ctx, layer, true);
  },
});

export const setColour = mutation({
  args: { layerId: v.id("calendarLayers"), colour: v.string() },
  handler: async (ctx, { layerId, colour }) => {
    const { layer } = await ownLayer(ctx, layerId);
    if (!(CONNECTION_PALETTE as readonly string[]).includes(colour)) throw new Error("CALENDAR_COLOUR_INVALID");
    await ctx.db.patch(layer._id, { colour, updatedAt: Date.now() });
  },
});

export const setOptions = mutation({
  args: { layerId: v.id("calendarLayers"), hideDuplicates: v.optional(v.boolean()), showDeclined: v.optional(v.boolean()), name: v.optional(v.string()) },
  handler: async (ctx, { layerId, ...options }) => {
    const { layer } = await ownLayer(ctx, layerId);
    const name = options.name?.trim().slice(0, 120);
    await ctx.db.patch(layer._id, {
      ...(options.hideDuplicates !== undefined ? { hideDuplicates: options.hideDuplicates } : {}),
      ...(options.showDeclined !== undefined ? { showDeclined: options.showDeclined } : {}),
      ...(name ? { name } : {}),
      updatedAt: Date.now(),
    });
  },
});

/** "Remove from Spectra": the calendar stays where it is; Spectra stops showing it and drops its cache. */
export const remove = mutation({
  args: { layerId: v.id("calendarLayers") },
  handler: async (ctx, { layerId }) => {
    const layer = await ctx.db.get(layerId);
    if (layer?.schoolId) {
      // A School calendar is the school admin's to take away.
      await schoolAdminOrThrow(ctx, layer.schoolId);
      await dropLayer(ctx, layer._id);
      return;
    }
    const { layer: own } = await ownLayer(ctx, layerId);
    await dropLayer(ctx, own._id);
  },
});

async function schoolAdminOrThrow(ctx: Ctx, schoolId?: Id<"schools">) {
  const who = await meOrThrow(ctx);
  const membership = who.schoolId ? await getActiveMembership(ctx, who.accountId) : null;
  if (!membership || membership.role !== "school_admin" || (schoolId && membership.schoolId !== schoolId))
    throw new Error("CALENDAR_SCHOOL_ADMIN_ONLY: Only your school's admin changes School calendars.");
  return membership;
}

/** School admin › ManageBac › School days: the school's calendar links, which everyone sees as School · Calendar. */
export const schoolCalendars = query({
  args: {},
  handler: async (ctx) => {
    const who = await me(ctx);
    const membership = who?.schoolId ? await getActiveMembership(ctx, who.accountId) : null;
    if (!membership || membership.role !== "school_admin") return null;
    const layers = await ctx.db.query("calendarLayers").withIndex("by_school", (q) => q.eq("schoolId", membership.schoolId)).take(20);
    return layers.map((layer) => ({ id: layer._id, name: layer.name, colour: layer.colour, state: layer.state, itemCount: layer.itemCount, checkedAt: layer.checkedAt, host: hostOf(layer.url) }));
  },
});

/** A layer and its cached items, in batches. */
export async function dropLayer(ctx: MutationCtx, layerId: Id<"calendarLayers">) {
  const rows = await ctx.db.query("outsideItems").withIndex("by_layer_provider", (q) => q.eq("layerId", layerId)).take(400);
  for (const row of rows) await ctx.db.delete(row._id);
  if (rows.length === 400) {
    await ctx.db.patch(layerId, { shown: false, state: "syncing", updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.calendarLayers.dropLater, { layerId });
    return;
  }
  if (await ctx.db.get(layerId)) await ctx.db.delete(layerId);
}

export const dropLater = internalMutation({
  args: { layerId: v.id("calendarLayers") },
  handler: async (ctx, { layerId }) => dropLayer(ctx, layerId),
});

/** Every layer of a connection (or of one ability), gone with it: disconnect, an ability switched off. */
export async function dropConnectionLayers(ctx: MutationCtx, connectionId: Id<"cloudConnections">, kind?: "calendar" | "tasks") {
  const layers = await ctx.db.query("calendarLayers").withIndex("by_connection", (q) => (kind ? q.eq("connectionId", connectionId).eq("kind", kind) : q.eq("connectionId", connectionId))).take(100);
  for (const layer of layers) await dropLayer(ctx, layer._id);
}

/** A calendar link: webcal or https, never an address inside a private network. */
export function readLinkAddress(raw: string) {
  const text = raw.trim().replace(/^webcals?:\/\//i, "https://");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("CALENDAR_LINK_INVALID: Paste the calendar's full web address, starting with https:// or webcal://.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("CALENDAR_LINK_INVALID: Paste a web address (https:// or webcal://).");
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || /^\[?::1\]?$/.test(host) ||
    /^(127|10)\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^0\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) || /^\[(::|f[cd]|fe[89ab])/.test(host)
  )
    throw new Error("CALENDAR_LINK_INVALID: That address isn't reachable from the internet.");
  if (url.toString().length > 2_000) throw new Error("CALENDAR_LINK_INVALID: That address is too long.");
  return url.toString();
}

async function linkKey(url: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
  return [...new Uint8Array(digest)].slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Paste a calendar link: a read-only layer, fetched now and every 6 hours while the person uses Spectra. */
export const addLink = mutation({
  args: { url: v.string(), name: v.optional(v.string()), forSchool: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const who = await meOrThrow(ctx);
    const url = readLinkAddress(args.url);
    const providerId = await linkKey(url);
    let schoolId: Id<"schools"> | undefined;
    if (args.forSchool) {
      const membership = who.schoolId ? await getActiveMembership(ctx, who.accountId) : null;
      if (!membership || membership.role !== "school_admin") throw new Error("CALENDAR_SCHOOL_ADMIN_ONLY: Only your school's admin adds School calendars.");
      schoolId = membership.schoolId;
    }
    const existing = schoolId
      ? (await ctx.db.query("calendarLayers").withIndex("by_school", (q) => q.eq("schoolId", schoolId)).take(20))
      : (await ctx.db.query("calendarLayers").withIndex("by_account", (q) => q.eq("accountId", who.accountId)).take(LAYERS_PER_ACCOUNT));
    const same = existing.find((layer) => layer.source === "link" && layer.providerId === providerId);
    if (same) return { layerId: same._id, existed: true };
    if (existing.length >= (schoolId ? 20 : LAYERS_PER_ACCOUNT)) throw new Error("CALENDAR_LAYER_LIMIT: Remove a calendar first.");
    const taken = existing.map((layer) => layer.colour);
    const colour = CONNECTION_PALETTE.find((hue) => !taken.includes(hue)) ?? CONNECTION_PALETTE[existing.length % CONNECTION_PALETTE.length]!;
    const at = Date.now();
    const layerId = await ctx.db.insert("calendarLayers", {
      ...(schoolId ? { schoolId } : { accountId: who.accountId }),
      source: "link", kind: "calendar", providerId, url,
      name: args.name?.trim().slice(0, 120) || hostOf(url) || "Calendar link",
      colour, writable: false, shown: true, state: "syncing", itemCount: 0, createdAt: at, updatedAt: at,
    });
    await ctx.scheduler.runAfter(0, internal.calendarLayers.fetchLink, { layerId });
    return { layerId, existed: false };
  },
});

/** Sync now on one layer, or on every shown one. */
export const syncNow = mutation({
  args: { layerId: v.optional(v.id("calendarLayers")) },
  handler: async (ctx, { layerId }) => {
    const who = await meOrThrow(ctx);
    const layers = layerId ? [(await ownLayerOrSchool(ctx, who, layerId))] : (await layersOf(ctx, who)).filter((layer) => layer.shown);
    if (layers.length) await spendManualSync(ctx, who.accountId, "calendar");
    for (const layer of layers) await scheduleSync(ctx, layer, true);
    return { syncing: layers.length };
  },
});

/**
 * Done (or not) on an outside task: the row changes now, and the app tells
 * Google Tasks or To Do. If that fails the row goes back and the list says why.
 */
export const setTaskDone = mutation({
  args: { itemId: v.id("outsideItems"), done: v.boolean() },
  handler: async (ctx, { itemId, done }) => {
    const who = await meOrThrow(ctx);
    const item = await ctx.db.get(itemId);
    const layer = item ? await ctx.db.get(item.layerId) : null;
    if (!item || !layer || layer.accountId !== who.accountId || layer.kind !== "tasks" || item.kind !== "task")
      throw new Error("CALENDAR_TASK_NOT_FOUND: This task isn't in Spectra any more.");
    if (!layer.writable || !layer.connectionId)
      throw new Error("CALENDAR_TASK_READ_ONLY: This list can only be read, so mark it done where it lives.");
    if (Boolean(item.doneAt) === done) return { doneAt: item.doneAt };
    const doneAt = done ? Date.now() : undefined;
    await ctx.db.patch(item._id, { doneAt });
    await ctx.scheduler.runAfter(0, internal.cloudSync.send, {
      job: {
        kind: "taskDone", connectionId: layer.connectionId, provider: layer.source === "microsoft" ? "microsoft" : "google",
        itemId: item._id, listId: layer.providerId, taskId: item.providerId, done,
      },
    });
    return { doneAt };
  },
});

/** The provider refused the change: the task goes back to how it was and its list shows the problem. */
export const taskDoneFailed = internalMutation({
  args: { itemId: v.id("outsideItems"), done: v.boolean(), code: v.string() },
  handler: async (ctx, { itemId, done, code }) => {
    const item = await ctx.db.get(itemId);
    if (!item) return;
    if (Boolean(item.doneAt) === done) await ctx.db.patch(item._id, { doneAt: done ? undefined : item.doneAt ?? Date.now() });
    const layer = await ctx.db.get(item.layerId);
    const at = Date.now();
    if (layer) await ctx.db.patch(layer._id, { state: /REVOKED|FORBIDDEN|NO_ACCESS|403/.test(code) ? "no_access" : "failed", error: code, updatedAt: at });
  },
});

async function ownLayerOrSchool(ctx: Ctx, who: { accountId: Id<"accounts">; schoolId?: Id<"schools"> }, layerId: Id<"calendarLayers">) {
  const layer = await ctx.db.get(layerId);
  if (!layer || (layer.accountId !== who.accountId && (!layer.schoolId || layer.schoolId !== who.schoolId)))
    throw new Error("CALENDAR_LAYER_NOT_FOUND: This calendar isn't in Spectra any more.");
  return layer;
}

/** The page opened: layers not checked for 5 minutes are checked now (links, and anything without pushes). */
export const checkOnOpen = mutation({
  args: {},
  handler: async (ctx) => {
    const who = await me(ctx);
    if (!who) return { checking: 0 };
    const due = (await layersOf(ctx, who)).filter((layer) =>
      // A read whose answer never came (the app was out) counts as lost after a quarter of an hour.
      layer.shown && (layer.state !== "syncing" || (layer.changedAt ?? 0) < Date.now() - STUCK_AFTER_MS) && (layer.checkedAt ?? 0) < Date.now() - (layer.source === "link" ? LINK_EVERY_MS : CHECK_ON_OPEN_MS));
    for (const layer of due.slice(0, 12)) await scheduleSync(ctx, layer);
    return { checking: due.length };
  },
});

// ------------------------------------------------------------ calendar links

export const linkContext = internalQuery({
  args: { layerId: v.id("calendarLayers") },
  handler: async (ctx, { layerId }) => {
    const layer = await ctx.db.get(layerId);
    return layer?.source === "link" && layer.url ? { url: layer.url, schoolId: layer.schoolId } : null;
  },
});

/** Fetches a calendar link and keeps its window. A link that stops answering keeps what it had, marked No access. */
export const fetchLink = internalAction({
  args: { layerId: v.id("calendarLayers") },
  handler: async (ctx, { layerId }) => {
    const context = await ctx.runQuery(internal.calendarLayers.linkContext, { layerId });
    if (!context) return;
    let text: string;
    const controller = new AbortController();
    // The whole answer has to be in by then, not only its first line.
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const response = await fetch(context.url, { signal: controller.signal, headers: { accept: "text/calendar, text/plain;q=0.8, */*;q=0.5" }, redirect: "follow" });
      if (!response.ok) throw new Error(response.status === 401 || response.status === 403 || response.status === 404 ? "NO_ACCESS" : `HTTP_${response.status}`);
      // Where it ended up after being sent on is held to the same rule as the link itself.
      if (response.url) readLinkAddress(response.url);
      const declared = Number(response.headers.get("content-length") ?? 0);
      if (declared > LINK_MAX_BYTES) throw new Error("TOO_BIG");
      text = await readCapped(response, LINK_MAX_BYTES);
      if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("NOT_A_CALENDAR");
    } catch (error) {
      const code = error instanceof Error ? error.message : "FAILED";
      await ctx.runMutation(internal.calendarLayers.linkFailed, { layerId, code: code.slice(0, 40) });
      return;
    } finally {
      clearTimeout(timer);
    }
    const { events, name } = parseIcs(text);
    const kept = inWindow(events, Date.now());
    await ctx.runMutation(internal.calendarLayers.replaceItems, {
      layerId,
      events: kept.slice(0, LAYER_ITEM_CAP).map(toRow),
      tooBig: kept.length > LAYER_ITEM_CAP,
      ...(name ? { name } : {}),
    });
  },
});

/** An answer's text, given up on as soon as it is past the limit: a link's server decides what it sends, not Spectra. */
export async function readCapped(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      throw new Error("TOO_BIG");
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** The events a cache keeps: inside the window, and every series not plainly over before it. */
export function inWindow(events: readonly OutsideEvent[], now: number) {
  const from = now - WINDOW_BACK_MS;
  const to = now + WINDOW_AHEAD_MS;
  const kept = events.filter((event) => (event.rule ? event.startAt < to : event.startAt < to && Math.max(event.endAt, event.startAt) >= from));
  // Nearest first, so a calendar past the cap keeps the weeks that matter.
  return kept.sort((a, b) => Math.abs(a.startAt - now) - Math.abs(b.startAt - now));
}

const eventRow = v.object({
  providerId: v.string(),
  icalUid: v.optional(v.string()),
  title: v.string(),
  startAt: v.optional(v.number()),
  endAt: v.optional(v.number()),
  allDay: v.boolean(),
  timezone: v.optional(v.string()),
  location: v.optional(v.string()),
  description: v.optional(v.string()),
  status: v.optional(v.union(v.literal("confirmed"), v.literal("tentative"), v.literal("cancelled"))),
  declined: v.optional(v.boolean()),
  dueAt: v.optional(v.number()),
  doneAt: v.optional(v.number()),
  rule: v.optional(v.string()),
  exdates: v.optional(v.array(v.number())),
  seriesId: v.optional(v.string()),
  originalStartAt: v.optional(v.number()),
  masterId: v.optional(v.string()),
  guests: v.optional(v.boolean()),
  webUrl: v.optional(v.string()),
  version: v.optional(v.string()),
});
export type EventRow = typeof eventRow.type;

export function toRow(event: OutsideEvent): EventRow {
  return {
    providerId: event.providerId,
    ...(event.icalUid ? { icalUid: event.icalUid } : {}),
    title: event.title,
    startAt: event.startAt,
    endAt: event.endAt,
    allDay: event.allDay,
    ...(event.timezone ? { timezone: event.timezone } : {}),
    ...(event.location ? { location: event.location } : {}),
    ...(event.description ? { description: event.description } : {}),
    ...(event.status ? { status: event.status } : {}),
    ...(event.rule ? { rule: event.rule } : {}),
    ...(event.exdates?.length ? { exdates: event.exdates } : {}),
    ...(event.seriesId ? { seriesId: event.seriesId, originalStartAt: event.originalStartAt } : {}),
    ...(event.version ? { version: event.version } : {}),
  };
}

/** Until when the sweeper keeps a row: an event's end, a done task's done time; a series and an open task stay. */
function keepUntilOf(row: EventRow, kind: "event" | "task") {
  if (kind === "task") return row.doneAt ?? Number.MAX_SAFE_INTEGER;
  if (row.rule) {
    const until = /UNTIL=(\d{8})/i.exec(row.rule)?.[1];
    return until ? Date.UTC(+until.slice(0, 4), +until.slice(4, 6) - 1, +until.slice(6, 8)) + DAY : Number.MAX_SAFE_INTEGER;
  }
  return row.endAt ?? row.startAt ?? row.dueAt ?? Date.now();
}

function rowFields(layerId: Id<"calendarLayers">, kind: "event" | "task", row: EventRow) {
  return {
    layerId, kind, ...row,
    title: row.title.slice(0, 300) || (kind === "task" ? "Task" : "Busy"),
    ...(row.description ? { description: row.description.slice(0, 1_500) } : {}),
    repeats: Boolean(row.rule),
    keepUntil: keepUntilOf(row, kind),
    updatedAt: Date.now(),
  };
}

/** Many calendar links carry no version, so a refresh wrote every event again; an event that says the same stays as it is. */
function sameItem(known: Doc<"outsideItems">, fields: ReturnType<typeof rowFields>) {
  const plain = ({ _id, _creationTime, updatedAt: _updatedAt, ...rest }: Record<string, unknown>) =>
    JSON.stringify(Object.entries(rest).filter(([, value]) => value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
  return plain(known) === plain(fields);
}

/** What came in as news: when the events that came, moved or went are. Task lists and the school's own links say nothing here. */
async function noteMoves(ctx: MutationCtx, layer: Doc<"calendarLayers">, kind: "event" | "task", moved: ReadonlyArray<{ startAt?: number } | null>, gone: string[]) {
  if (layer.accountId && kind === "event" && moved.length) await noteCalendarNews(ctx, layer.accountId, moved.map((row) => row?.startAt), gone);
}

/** A whole calendar's window at once (a link, or a provider's full fetch): new rows in, changed ones updated, missing ones out. */
export const replaceItems = internalMutation({
  args: { layerId: v.id("calendarLayers"), events: v.array(eventRow), tooBig: v.optional(v.boolean()), name: v.optional(v.string()), cursor: v.optional(v.string()), kind: v.optional(v.union(v.literal("event"), v.literal("task"))) },
  handler: async (ctx, args) => {
    const layer = await ctx.db.get(args.layerId);
    if (!layer) return;
    const kind = args.kind ?? "event";
    const current = await ctx.db.query("outsideItems").withIndex("by_layer_provider", (q) => q.eq("layerId", layer._id)).take(LAYER_ITEM_CAP + 200);
    const byId = new Map(current.map((row) => [row.providerId, row]));
    const seen = new Set<string>();
    const moved: Array<{ startAt?: number } | null> = [];
    const gone: string[] = [];
    for (const event of args.events.slice(0, LAYER_ITEM_CAP)) {
      if (seen.has(event.providerId)) continue;
      seen.add(event.providerId);
      const known = byId.get(event.providerId);
      if (known && event.version && known.version === event.version && known.title === event.title.slice(0, 300)) continue;
      const fields = rowFields(layer._id, kind, event);
      if (known && sameItem(known, fields)) continue;
      moved.push(known ?? null, fields);
      if (known) await ctx.db.replace(known._id, fields);
      else await ctx.db.insert("outsideItems", fields);
    }
    for (const row of current)
      if (!seen.has(row.providerId)) {
        // One the window left behind is only old; one that is still ahead was taken away.
        if ((row.endAt ?? row.startAt ?? 0) > Date.now()) {
          moved.push(row);
          gone.push(row.title);
        }
        await ctx.db.delete(row._id);
      }
    await noteMoves(ctx, layer, kind, moved, gone);
    const at = Date.now();
    // A link's own name replaces the address it was first called by.
    const named = args.name && layer.source === "link" && layer.name === hostOf(layer.url) ? args.name.slice(0, 120) : undefined;
    await ctx.db.patch(layer._id, {
      state: args.tooBig ? "too_big" : "ready", error: undefined, itemCount: seen.size, fetchedAt: at, checkedAt: at, checkAt: nextCheckOf(layer, at), updatedAt: at,
      ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
      ...(named ? { name: named } : {}),
    });
  },
});

/** Only what changed (Google's sync token, Graph's delta): rows in, rows out, the next cursor kept. */
export const applyChanges = internalMutation({
  args: {
    layerId: v.id("calendarLayers"),
    upserts: v.array(eventRow),
    removed: v.array(v.string()),
    cursor: v.optional(v.string()),
    kind: v.optional(v.union(v.literal("event"), v.literal("task"))),
    done: v.boolean(),
  },
  handler: async (ctx, args) => {
    const layer = await ctx.db.get(args.layerId);
    if (!layer) return;
    const kind = args.kind ?? "event";
    const moved: Array<{ startAt?: number } | null> = [];
    const gone: string[] = [];
    for (const event of args.upserts.slice(0, 500)) {
      const known = await ctx.db.query("outsideItems").withIndex("by_layer_provider", (q) => q.eq("layerId", layer._id).eq("providerId", event.providerId)).first();
      const fields = rowFields(layer._id, kind, event);
      // Spectra's own change coming back says the same as what is here.
      if (known && sameItem(known, fields)) continue;
      moved.push(known, fields);
      if (known) await ctx.db.replace(known._id, fields);
      else await ctx.db.insert("outsideItems", fields);
    }
    for (const providerId of args.removed.slice(0, 500)) {
      const known = await ctx.db.query("outsideItems").withIndex("by_layer_provider", (q) => q.eq("layerId", layer._id).eq("providerId", providerId)).first();
      if (!known) continue;
      moved.push(known);
      gone.push(known.title);
      await ctx.db.delete(known._id);
      // A series taken away takes the dates of it that were moved on their own.
      if (known.repeats)
        for (const date of await ctx.db.query("outsideItems").withIndex("by_layer_provider", (q) => q.eq("layerId", layer._id).gt("providerId", `${providerId}_`).lt("providerId", `${providerId}_~`)).take(200))
          if (date.seriesId === providerId) await ctx.db.delete(date._id);
    }
    await noteMoves(ctx, layer, kind, moved, gone);
    if (!args.done) return;
    const count = (await ctx.db.query("outsideItems").withIndex("by_layer_provider", (q) => q.eq("layerId", layer._id)).take(LAYER_ITEM_CAP + 1)).length;
    const at = Date.now();
    await ctx.db.patch(layer._id, {
      state: count > LAYER_ITEM_CAP ? "too_big" : "ready", error: undefined, itemCount: count, checkedAt: at, checkAt: nextCheckOf(layer, at), updatedAt: at,
      ...(args.cursor !== undefined ? { cursor: args.cursor } : {}),
    });
  },
});

export const linkFailed = internalMutation({
  args: { layerId: v.id("calendarLayers"), code: v.string() },
  handler: async (ctx, { layerId, code }) => {
    const layer = await ctx.db.get(layerId);
    if (!layer) return;
    const at = Date.now();
    await ctx.db.patch(layer._id, { state: code === "NO_ACCESS" || code === "CONNECTION_REVOKED" ? "no_access" : code === "TOO_BIG" ? "too_big" : "failed", error: code, checkedAt: at, updatedAt: at });
  },
});

/** A connected calendar's fetch didn't go through: its layers say so, with a fix on the page. */
export const syncFailed = internalMutation({
  args: { connectionId: v.id("cloudConnections"), layerId: v.optional(v.id("calendarLayers")), code: v.string() },
  handler: async (ctx, { connectionId, layerId, code }) => {
    const layers = layerId
      ? [await ctx.db.get(layerId)].filter((layer): layer is Doc<"calendarLayers"> => layer !== null)
      : (await ctx.db.query("calendarLayers").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(100)).filter((layer) => layer.state === "syncing");
    const at = Date.now();
    const state = /REVOKED|FORBIDDEN|NO_ACCESS/.test(code) ? "no_access" as const : "failed" as const;
    for (const layer of layers) await ctx.db.patch(layer._id, { state, error: code, checkedAt: at, updatedAt: at });
  },
});

/** Whether refreshLinks has work (heartbeat.ts); never narrower than what it reads. */
export async function calendarLinksDue(ctx: Pick<QueryCtx, "db">, now: number) {
  return Boolean(await ctx.db.query("calendarLayers").withIndex("by_source_checked", (q) => q.eq("source", "link").lt("checkedAt", now - LINK_EVERY_MS)).first());
}

/** Calendar links due for their 6-hourly fetch, for people who are around. */
export const refreshLinks = internalMutation({
  args: {},
  handler: async (ctx) => {
    // Hidden layers and people away stay due without being fetched, so more
    // are read than fetched: taking only 40 let 40 of those block everyone.
    const due = await ctx.db.query("calendarLayers").withIndex("by_source_checked", (q) => q.eq("source", "link").lt("checkedAt", Date.now() - LINK_EVERY_MS)).take(200);
    let scheduled = 0;
    for (const layer of due) {
      if (scheduled >= 40) break;
      const index = scheduled;
      if (!layer.shown) continue;
      if (layer.accountId) {
        if (await accountAway(ctx, layer.accountId, Date.now())) continue;
      }
      await ctx.db.patch(layer._id, { state: "syncing", updatedAt: Date.now() });
      await ctx.scheduler.runAfter(index * 1_500, internal.calendarLayers.fetchLink, { layerId: layer._id });
      scheduled += 1;
    }
    return { scheduled };
  },
});

// ------------------------------------------------- connected calendars (gateway)

/** What the app needs to sync a connection's calendars: the layers, their cursors and whether each is due. */
export async function connectionLayers(ctx: Ctx, connectionId: Id<"cloudConnections">) {
  const layers = await ctx.db.query("calendarLayers").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(100);
  return layers.map((layer) => ({
    id: layer._id, kind: layer.kind, providerId: layer.providerId, shown: layer.shown, cursor: layer.cursor,
    fetchedAt: layer.fetchedAt, changedAt: layer.changedAt, checkedAt: layer.checkedAt, writable: layer.writable,
  }));
}

export const forConnection = internalQuery({
  args: { connectionId: v.id("cloudConnections") },
  handler: (ctx, { connectionId }) => connectionLayers(ctx, connectionId),
});

/**
 * The calendars or lists an account has, as the provider listed them: new
 * ones become layers (the person's own calendars and the default list shown,
 * subscribed ones listed but off), gone ones leave with their cache.
 */
export const foundLayers = internalMutation({
  args: {
    connectionId: v.id("cloudConnections"),
    kind: v.union(v.literal("calendar"), v.literal("tasks")),
    found: v.array(v.object({ providerId: v.string(), name: v.string(), writable: v.boolean(), primary: v.optional(v.boolean()), owned: v.optional(v.boolean()) })),
  },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return { layers: [] };
    const current = await ctx.db.query("calendarLayers").withIndex("by_connection", (q) => q.eq("connectionId", connection._id).eq("kind", args.kind)).take(100);
    const byId = new Map(current.map((layer) => [layer.providerId, layer]));
    const seen = new Set<string>();
    const at = Date.now();
    for (const [index, found] of args.found.slice(0, 50).entries()) {
      seen.add(found.providerId);
      const known = byId.get(found.providerId);
      const name = found.name.trim().slice(0, 120) || (args.kind === "tasks" ? "Tasks" : "Calendar");
      if (known) {
        if (known.name !== name || known.writable !== found.writable) await ctx.db.patch(known._id, { name, writable: found.writable, updatedAt: at });
        continue;
      }
      await ctx.db.insert("calendarLayers", {
        accountId: connection.accountId, connectionId: connection._id, source: connection.provider === "microsoft" ? "microsoft" : "google",
        kind: args.kind, providerId: found.providerId.slice(0, 300), name, colour: CONNECTION_PALETTE[(index + CONNECTION_PALETTE.indexOf((connection.colour ?? "blue") as never) + 0) % CONNECTION_PALETTE.length]!,
        writable: found.writable, shown: Boolean(found.primary || found.owned), ...(found.primary ? { primary: true } : {}),
        state: "syncing", itemCount: 0, createdAt: at, updatedAt: at,
      });
    }
    for (const layer of current) if (!seen.has(layer.providerId)) await dropLayer(ctx, layer._id);
    if (args.kind === "calendar")
      await ensureWatched(ctx, await ctx.db.query("calendarLayers").withIndex("by_connection", (q) => q.eq("connectionId", connection._id).eq("kind", "calendar")).take(100));
    return { layers: await connectionLayers(ctx, connection._id) };
  },
});

// ------------------------------------------------ Spectra's events elsewhere

const feedToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** "Subscribe from another calendar": switches the secret link on, or makes a new one (the old one stops working). */
export const resetFeed = mutation({
  args: {},
  handler: async (ctx) => {
    const who = await meOrThrow(ctx);
    const old = await ctx.db.query("calendarFeeds").withIndex("by_account", (q) => q.eq("accountId", who.accountId)).take(5);
    for (const row of old) await ctx.db.delete(row._id);
    const token = feedToken();
    await ctx.db.insert("calendarFeeds", { accountId: who.accountId, token, createdAt: Date.now() });
    return { token };
  },
});

export const stopFeed = mutation({
  args: {},
  handler: async (ctx) => {
    const who = await meOrThrow(ctx);
    const rows = await ctx.db.query("calendarFeeds").withIndex("by_account", (q) => q.eq("accountId", who.accountId)).take(5);
    for (const row of rows) await ctx.db.delete(row._id);
  },
});

/** The feed's owner and their Spectra items, for the secret link (http.ts). */
export const feedItems = internalQuery({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (token.length < 20 || token.length > 64) return null;
    const feed = await ctx.db.query("calendarFeeds").withIndex("by_token", (q) => q.eq("token", token)).first();
    if (!feed) return null;
    const from = Date.now() - WINDOW_BACK_MS;
    const to = Date.now() + WINDOW_AHEAD_MS;
    const rows = await ctx.db
      .query("calendarItems")
      .withIndex("by_account_start", (q) => q.eq("ownerAccountId", feed.accountId).gte("startAt", from).lt("startAt", to))
      .take(1_500);
    return rows
      .filter((row) => row.status === "active" && !row.sourceLocked && row.startAt !== undefined &&
        (row.kind === "personal_event" || row.kind === "scheduled_work_block" || row.kind === "task" || row.kind === "reminder" || row.kind === "milestone"))
      .map((row) => ({ id: row._id, title: row.title, startAt: row.startAt!, endAt: row.endAt ?? row.startAt!, allDay: row.allDay, location: row.location, notes: row.notes, updatedAt: row.updatedAt, kind: row.kind }));
  },
});

// ------------------------------------------------------------ notes on items

/** Artifacts and a note attached to an outside event, task or lesson. */
export const links = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const who = await me(ctx);
    if (!who) return null;
    const row = await ctx.db.query("outsideItemLinks").withIndex("by_account_key", (q) => q.eq("accountId", who.accountId).eq("key", key)).first();
    if (!row) return { workIds: [], note: undefined };
    return { workIds: row.workIds, note: row.note };
  },
});

export const attach = mutation({
  args: { key: v.string(), title: v.string(), workId: v.optional(v.id("spectraArtifacts")), detach: v.optional(v.id("spectraArtifacts")), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const who = await meOrThrow(ctx);
    if (!args.key.trim() || args.key.length > 400) throw new Error("CALENDAR_LINK_KEY_INVALID");
    if (args.workId) {
      const work = await ctx.db.get(args.workId);
      if (!work || work.ownerAccountId !== who.accountId) throw new Error("WORK_NOT_FOUND");
    }
    const row = await ctx.db.query("outsideItemLinks").withIndex("by_account_key", (q) => q.eq("accountId", who.accountId).eq("key", args.key)).first();
    const at = Date.now();
    const workIds = [...new Set([...(row?.workIds ?? []), ...(args.workId ? [args.workId] : [])])].filter((id) => id !== args.detach).slice(0, 40);
    const note = args.note !== undefined ? args.note.slice(0, 20_000) || undefined : row?.note;
    if (row) {
      if (!workIds.length && !note) await ctx.db.delete(row._id);
      else await ctx.db.patch(row._id, { workIds, note, title: args.title.slice(0, 300), updatedAt: at });
      return;
    }
    if (!workIds.length && !note) return;
    await ctx.db.insert("outsideItemLinks", { accountId: who.accountId, key: args.key, title: args.title.slice(0, 300), workIds, ...(note ? { note } : {}), createdAt: at, updatedAt: at });
  },
});

// ---------------------------------------------------------------- the sweeper

/** Outside rows that left the window, and Spectra tasks done more than 30 days ago (04, "How long things stay"). */
export async function sweepCalendar(ctx: MutationCtx, now: number, batch: number) {
  const removed: Record<string, number> = {};
  const old = await ctx.db.query("outsideItems").withIndex("by_keep", (q) => q.lt("keepUntil", now - WINDOW_BACK_MS)).take(batch);
  for (const row of old) await ctx.db.delete(row._id);
  removed.outsideItems = old.length;
  // Tasks done before completedAt existed take their last change as the day they were done.
  const undated = await ctx.db.query("calendarItems").withIndex("by_status_completed", (q) => q.eq("status", "completed").eq("completedAt", undefined)).take(batch);
  for (const row of undated) await ctx.db.patch(row._id, { completedAt: row.updatedAt });
  const done = await ctx.db
    .query("calendarItems")
    .withIndex("by_status_completed", (q) => q.eq("status", "completed").gte("completedAt", 0).lt("completedAt", now - WINDOW_BACK_MS))
    .take(batch);
  let tasks = 0;
  for (const row of done) {
    // Only the person's own tasks go; a school deadline stays while they are in the school.
    if (row.kind !== "task" || row.sourceLocked) continue;
    await ctx.db.delete(row._id);
    tasks += 1;
  }
  removed.calendarItems = tasks;
  return { removed, more: old.length === batch || done.length === batch || undated.length === batch };
}

/** Erasure: every layer, cached item, link and feed of an account. Batched; returns whether more is left. */
export async function eraseCalendarLayers(ctx: MutationCtx, accountId: Id<"accounts">) {
  const layers = await ctx.db.query("calendarLayers").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(10);
  for (const layer of layers) await dropLayer(ctx, layer._id);
  const links = await ctx.db.query("outsideItemLinks").withIndex("by_account_key", (q) => q.eq("accountId", accountId)).take(200);
  for (const row of links) await ctx.db.delete(row._id);
  const feeds = await ctx.db.query("calendarFeeds").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(5);
  for (const row of feeds) await ctx.db.delete(row._id);
  return layers.length === 10 || links.length === 200;
}
