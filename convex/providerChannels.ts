import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalMutation } from "./orgNodeMutation";
import { storeChannelRow } from "./providerChannelsShared";
import { ability, abilityStates } from "./connectionsShared";
import { applyNotionEvent } from "./cloudSync";
import { platformStopped } from "./platformStop";
import { bumpMailbox } from "./mail";
import { OUTLOOK_EVENTS, calendarPinged } from "./calendarWatch";
import { accountAway } from "./awayShared";
import type { ProviderEvent } from "../shared/provider-events";
import { nextScanDelay, scanWanted } from "./cloudSyncShared";

/*
 * Push subscriptions and the batches the events Worker sends
 * (docs/workspace/03-connections.md, "One change pipeline" and "Channels").
 * A batch is one Convex call however many pings it gathered; it only flips
 * flags and bumps versions, and the scans it starts read the providers'
 * change lists from their saved cursors.
 */

const DAY_MS = 86_400_000;
/** Renew what ends within this; the job runs every 6 hours, so nothing ends unseen. */
const RENEW_AHEAD_MS = DAY_MS;
/** A scan already asked for within this is not asked for again. */
const SCAN_GAP_MS = 4_000;
const CHANNELS_PER_RUN = 100;

export const store = internalMutation({
  args: {
    connectionId: v.id("cloudConnections"),
    ability,
    resource: v.string(),
    channelId: v.string(),
    resourceId: v.optional(v.string()),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return { status: "missing" as const };
    await storeChannelRow(ctx, { connection, ...args });
    return { status: "stored" as const };
  },
});

async function countOn(ctx: MutationCtx, channelId: string | undefined, pings: number, at: number) {
  if (!channelId) return null;
  const row = await ctx.db.query("providerChannels").withIndex("by_channel", (q) => q.eq("channelId", channelId)).first();
  if (row) await ctx.db.patch(row._id, { pings: row.pings + pings, batches: row.batches + 1, version: row.version + 1, lastPingAt: at, updatedAt: at });
  return row;
}

/** Asks for one scan of a connection's change list, unless one is already on its way. */
async function scanSoon(ctx: MutationCtx, connection: Doc<"cloudConnections">, at: number) {
  if (connection.changesDueAt && connection.changesDueAt > at - SCAN_GAP_MS) return false;
  if (!(await scanWanted(ctx, connection, at))) return false;
  const delay = nextScanDelay(connection.changesScannedAt, at, 0, connection.changesFailures);
  await ctx.db.patch(connection._id, { changesDueAt: at + delay, updatedAt: at });
  await ctx.scheduler.runAfter(delay, internal.cloudSync.send, { job: { kind: "changes", connectionId: connection._id, provider: connection.provider } });
  return true;
}

/**
 * One gathered batch from the events Worker (already checked by it and by
 * the signature on the batch). Answers the Notion bots whose edits are
 * Spectra's own, so the Worker drops those for an hour.
 */
export const batch = internalMutation({
  args: { events: v.array(v.any()), pings: v.number() },
  handler: async (ctx, { events: raw, pings }) => {
    const events = raw as ProviderEvent[];
    const at = Date.now();
    const ignoreAuthors: Record<string, string[]> = {};
    let scans = 0;
    let flagged = 0;
    // An inbox moves once per batch, however many emails came (05, "Reading without storing").
    const bumped = new Set<string>();
    /** A calendar is read once per batch, however many of its events moved. */
    const pinged = new Set<string>();
    /** People nobody has seen for days: what their accounts push is passed over until they are back. */
    const away = new Map<string, boolean>();
    const isAway = async (accountId: Doc<"cloudConnections">["accountId"]) => {
      const known = away.get(accountId) ?? (await accountAway(ctx, accountId, at));
      away.set(accountId, known);
      return known;
    };
    const share = events.length ? Math.max(1, Math.round(pings / events.length)) : 0;
    // Held: opening a work or Sync now catches up once the stop lifts.
    if (await platformStopped(ctx, "background")) return { ok: true as const, scans, flagged, stopped: true };
    for (const event of events.slice(0, 500)) {
      if (event.provider === "notion" && event.notion) {
        const result = await applyNotionEvent(ctx, event.notion);
        flagged += result.flagged;
        const workspace = event.notion.workspaceId;
        if (workspace && !ignoreAuthors[event.key]) {
          const connections = await ctx.db.query("cloudConnections").withIndex("by_external", (q) => q.eq("provider", "notion").eq("externalId", workspace)).take(20);
          ignoreAuthors[event.key] = connections.flatMap((row) => (row.botId ? [row.botId] : []));
        }
        continue;
      }
      const connectionId = event.connectionId ? ctx.db.normalizeId("cloudConnections", event.connectionId) : null;
      const connection = connectionId ? await ctx.db.get(connectionId) : null;
      if (!connection || connection.state !== "active" || connection.provider !== event.provider || connection.errorCode === "DISCONNECTING") continue;
      // Their channels lapse by themselves; opening Spectra makes them again (cloudConnections.catchUp).
      if (await isAway(connection.accountId)) continue;
      const channel = await countOn(ctx, event.channelId, share, at);
      if (event.lifecycle) {
        // Graph lost the subscription or wants it authorised again: make it afresh, then read from the saved cursor.
        if (channel && channel.ability === "calendar" && event.lifecycle !== "missed") await ctx.db.patch(channel._id, { expiresAt: at });
        await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: { kind: "channel", connectionId: connection._id, provider: connection.provider } });
        if (event.ability === "calendar") flagged += await calendarPinged(ctx, connection, OUTLOOK_EVENTS);
        else if (event.lifecycle === "missed" && await scanSoon(ctx, connection, at)) scans += 1;
        continue;
      }
      // Which calendar moved is what its channel was made for, not what the ping says.
      if (channel ? channel.ability === "calendar" : event.ability === "calendar") {
        const resource = channel?.resource ?? (connection.provider === "microsoft" ? OUTLOOK_EVENTS : event.resource);
        if (pinged.has(`${connection._id}|${resource}`)) continue;
        pinged.add(`${connection._id}|${resource}`);
        flagged += await calendarPinged(ctx, connection, resource);
        continue;
      }
      if (event.ability === "mail" && !bumped.has(connection._id)) {
        bumped.add(connection._id);
        await bumpMailbox(ctx, connection._id, at);
      }
      // Files list what changed.
      if (event.ability !== "files") continue;
      if (await scanSoon(ctx, connection, at)) scans += 1;
    }
    return { ok: true as const, scans, flagged, ...(Object.keys(ignoreAuthors).length ? { ignoreAuthors } : {}) };
  },
});

/**
 * Every 6 hours: channels that end within a day are renewed, and ones found
 * lapsed are made again with one catch-up listing, so nothing is missed, only
 * late. Only people who are around keep theirs. One still lapsed (the
 * app was out when it ended) is asked for again on each run, so live updates
 * come back by themselves.
 */
export const renew = internalMutation({
  // The run's own time and where it stopped, for the pages after the first.
  args: { at: v.optional(v.number()), state: v.optional(v.union(v.literal("active"), v.literal("lapsed"))), cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const at = args.at ?? Date.now();
    const state = args.state ?? "active";
    if (await platformStopped(ctx, "background")) return { renewed: 0, lapsed: 0, removed: 0 };
    const page = await ctx.db.query("providerChannels")
      .withIndex("by_state_expiry", (q) => state === "active"
        ? q.eq("state", "active").lt("expiresAt", at + RENEW_AHEAD_MS)
        : q.eq("state", "lapsed").gte("expiresAt", at - 30 * DAY_MS).lt("expiresAt", at))
      .paginate({ numItems: CHANNELS_PER_RUN, cursor: args.cursor ?? null });
    const due = page.page;
    let renewed = 0;
    let lapsed = 0;
    const asked = new Set<string>();
    for (const row of due) {
      const connection = await ctx.db.get(row.connectionId);
      if (!connection || connection.state !== "active") {
        await ctx.db.delete(row._id);
        continue;
      }
      // Switched off since: nothing to watch.
      if (state === "lapsed" && abilityStates(connection)[row.ability] !== "on") {
        await ctx.db.delete(row._id);
        continue;
      }
      const ended = state === "active" && row.expiresAt <= at;
      if (ended) {
        await ctx.db.patch(row._id, { state: "lapsed", updatedAt: at });
        lapsed += 1;
      }
      if (asked.has(connection._id) || (await accountAway(ctx, connection.accountId, at))) continue;
      asked.add(connection._id);
      await ctx.scheduler.runAfter(renewed * 2_000, internal.cloudSync.send, { job: { kind: "channel", connectionId: connection._id, provider: connection.provider } });
      if (ended) await scanSoon(ctx, connection, at);
      renewed += 1;
    }
    // A page at a time, the soonest to end first; then the lapsed ones, once the renewals had time to land.
    if (!page.isDone)
      await ctx.scheduler.runAfter(renewed * 2_000 + 1_000, internal.providerChannels.renew, { at, state, cursor: page.continueCursor });
    else if (state === "active")
      await ctx.scheduler.runAfter(renewed * 2_000 + 10 * 60_000, internal.providerChannels.renew, { at, state: "lapsed" });
    if (state !== "active" || args.cursor) return { renewed, lapsed, removed: 0 };
    // A channel that lapsed a month ago belongs to a connection nobody uses; it is made again when it is.
    const stale = await ctx.db.query("providerChannels")
      .withIndex("by_state_expiry", (q) => q.eq("state", "lapsed").lt("expiresAt", at - 30 * DAY_MS))
      .take(CHANNELS_PER_RUN);
    for (const row of stale) await ctx.db.delete(row._id);
    return { renewed, lapsed, removed: stale.length };
  },
});

