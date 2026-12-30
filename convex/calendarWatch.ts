import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery } from "./functions";
import { internalMutation } from "./orgNodeMutation";
import { accountAway } from "./awayShared";
import { ensureWatched, nextCheckOf, scheduleSync } from "./calendarSyncShared";
import { storeChannelRow } from "./providerChannelsShared";
import { platformStopped } from "./platformStop";

/*
 * Outside calendars that say when they move (docs/workspace/04-calendar-tasks.md,
 * "Keeping outside calendars current"): the channels Google and Outlook push
 * through, what a ping starts, and the check underneath for a push that never
 * comes. Google watches each calendar by itself; Outlook has one subscription
 * for all of an account's events.
 */

/** Outlook's one subscription, as `providerChannels` names it. */
export const OUTLOOK_EVENTS = "events";
const CHECKED_AT_ONCE = 60;
/** Opening Spectra reads what hasn't been read for this long. */
const CAME_BACK_MS = 5 * 60_000;

type Ctx = QueryCtx | MutationCtx;

const calendarsOf = async (ctx: Ctx, connectionId: Doc<"cloudConnections">["_id"]) =>
  ctx.db.query("calendarLayers").withIndex("by_connection", (q) => q.eq("connectionId", connectionId).eq("kind", "calendar")).take(100);

/** What the app needs to keep an account's calendars watched. */
export const watching = internalQuery({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const [layers, rows] = await Promise.all([
      calendarsOf(ctx, connectionId),
      ctx.db.query("providerChannels").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(100),
    ]);
    return {
      calendars: layers.filter((layer) => layer.shown).map((layer) => layer.providerId),
      channels: rows.filter((row) => row.ability === "calendar").map((row) => ({ resource: row.resource, channelId: row.channelId, resourceId: row.resourceId, expiresAt: row.expiresAt })),
    };
  },
});

/** The provider says when this calendar moves from now on (or, for Outlook, all of them). */
export const watched = internalMutation({
  args: { connectionId: v.id("cloudConnections"), resource: v.string(), channelId: v.string(), resourceId: v.optional(v.string()), expiresAt: v.number() },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return { status: "missing" as const };
    const { connectionId, ...channel } = args;
    await storeChannelRow(ctx, { connection, ability: "calendar", ...channel });
    for (const layer of await calendarsOf(ctx, connectionId))
      if (layer.providerId === args.resource || args.resource === OUTLOOK_EVENTS) await ctx.db.patch(layer._id, { watchedUntil: args.expiresAt });
    return { status: "stored" as const };
  },
});

export const unwatched = internalMutation({
  args: { connectionId: v.id("cloudConnections"), channelId: v.string() },
  handler: async (ctx, { connectionId, channelId }) => {
    const row = await ctx.db.query("providerChannels").withIndex("by_channel", (q) => q.eq("channelId", channelId)).first();
    if (row && row.connectionId === connectionId) await ctx.db.delete(row._id);
  },
});

/** A calendar moved: it is read again now. The channel says which one; Outlook's stands for all of them. */
export async function calendarPinged(ctx: MutationCtx, connection: Doc<"cloudConnections">, resource: string) {
  let asked = 0;
  for (const layer of await calendarsOf(ctx, connection._id)) {
    if (!layer.shown || (resource !== OUTLOOK_EVENTS && layer.providerId !== resource)) continue;
    await scheduleSync(ctx, layer);
    asked += 1;
  }
  return asked;
}

/** Whether a calendar is to be looked at (heartbeat.ts); never narrower than what `check` reads. */
export async function calendarsDue(ctx: Pick<QueryCtx, "db">, now: number) {
  return Boolean(await ctx.db.query("calendarLayers").withIndex("by_check", (q) => q.gt("checkAt", 0).lte("checkAt", now)).first());
}

/** The heartbeat job: reads calendars nothing was heard of for a while. Someone who is away waits until they are back. */
export const check = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    if (await platformStopped(ctx, "background")) return 0;
    const at = Date.now();
    const due = await ctx.db.query("calendarLayers").withIndex("by_check", (q) => q.gt("checkAt", 0).lte("checkAt", at)).take(CHECKED_AT_ONCE);
    let asked = 0;
    for (const layer of due) {
      if (!layer.accountId || nextCheckOf(layer, at) === undefined || (await accountAway(ctx, layer.accountId, at))) {
        await ctx.db.patch(layer._id, { checkAt: undefined });
        continue;
      }
      await scheduleSync(ctx, layer, false, asked * 200);
      asked += 1;
    }
    return asked;
  },
});

/** They opened Spectra: their calendars are read at once, whether or not Calendar is opened. */
export const cameBack = internalMutation({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }): Promise<number> => {
    const at = Date.now();
    const layers = (await ctx.db.query("calendarLayers").withIndex("by_account", (q) => q.eq("accountId", accountId)).take(60))
      .filter((layer) => layer.source !== "link" && layer.shown);
    const due = layers.filter((layer) => (layer.checkedAt ?? 0) < at - CAME_BACK_MS && (layer.changedAt ?? 0) < at - CAME_BACK_MS);
    for (const [index, layer] of due.slice(0, 20).entries()) await scheduleSync(ctx, layer, false, index * 200);
    await ensureWatched(ctx, layers);
    return due.length;
  },
});

/** One outside event and the calendar it is in, for the app to change it there. */
export const eventOf = internalQuery({
  args: { layerId: v.string(), providerId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const layerId = ctx.db.normalizeId("calendarLayers", args.layerId);
    const layer = layerId ? await ctx.db.get(layerId) : null;
    if (!layer || layer.kind !== "calendar") return null;
    const row = args.providerId === undefined ? null
      : await ctx.db.query("outsideItems").withIndex("by_layer_provider", (q) => q.eq("layerId", layer._id).eq("providerId", args.providerId!)).first();
    return {
      layer: { id: layer._id, accountId: layer.accountId, connectionId: layer.connectionId, providerId: layer.providerId, name: layer.name, writable: layer.writable, source: layer.source },
      event: row && row.kind === "event" ? {
        providerId: row.providerId, title: row.title, startAt: row.startAt, endAt: row.endAt, allDay: row.allDay, timezone: row.timezone, location: row.location,
        description: row.description, rule: row.rule, seriesId: row.seriesId, originalStartAt: row.originalStartAt, masterId: row.masterId, guests: row.guests, version: row.version,
      } : null,
    };
  },
});

/** After a change made from Spectra: the calendar is read again, so what the provider made of it (every date of a series) is what shows. */
export const wrote = internalMutation({
  args: { layerId: v.id("calendarLayers") },
  handler: async (ctx, { layerId }) => {
    const layer = await ctx.db.get(layerId);
    if (layer) await scheduleSync(ctx, layer, false, 1_500);
  },
});
