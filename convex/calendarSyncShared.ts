import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * Asking for an outside calendar to be read again, and for Google and Outlook
 * to say when it moves (docs/workspace/04-calendar-tasks.md, "Keeping outside
 * calendars current"). Shared by the layers and the pushes, so neither
 * imports the other.
 */

const HOUR = 60 * 60_000;
/** A calendar that can't be watched (a holiday calendar, a computer with no address Google can reach) is asked about once a day. */
const WATCH_AGAIN_MS = 24 * HOUR;
/** Read this often when nothing says it moved, and as a net under one that is watched, for a push that never comes. */
export const UNWATCHED_CHECK_MS = 30 * 60_000;
export const WATCHED_CHECK_MS = 6 * HOUR;
/** Task lists have no pushes and are read whole each time. */
export const TASKS_CHECK_MS = 2 * HOUR;

/** When a calendar is looked at next without anyone asking; one that is hidden waits to be shown. */
export function nextCheckOf(layer: Pick<Doc<"calendarLayers">, "source" | "shown" | "kind" | "watchedUntil">, at: number) {
  if (layer.source === "link" || !layer.shown) return undefined;
  if (layer.kind === "tasks") return at + TASKS_CHECK_MS;
  return at + ((layer.watchedUntil ?? 0) > at ? WATCHED_CHECK_MS : UNWATCHED_CHECK_MS);
}

/** One layer's fetch: a link here, a connected calendar through the app with its account's token. */
export async function scheduleSync(ctx: MutationCtx, layer: Doc<"calendarLayers">, now = false, delay = 0) {
  const at = Date.now();
  await ctx.db.patch(layer._id, { state: "syncing", changedAt: at, ...(layer.source === "link" ? {} : { checkAt: nextCheckOf(layer, at + delay) }), ...(now ? { error: undefined } : {}), updatedAt: at });
  if (layer.source === "link") {
    await ctx.scheduler.runAfter(delay, internal.calendarLayers.fetchLink, { layerId: layer._id });
    return;
  }
  if (!layer.connectionId) return;
  await ctx.scheduler.runAfter(delay, internal.cloudSync.send, {
    job: { kind: "calendar", connectionId: layer.connectionId, layerId: layer._id, provider: layer.source },
  });
}

/** Asks Google or Outlook to say when these calendars move, unless they already do. */
export async function ensureWatched(ctx: MutationCtx, layers: readonly Doc<"calendarLayers">[]) {
  const at = Date.now();
  const missing = layers.filter((layer) =>
    layer.connectionId && layer.source !== "link" && layer.kind === "calendar" && layer.shown &&
    (layer.watchedUntil ?? 0) < at + HOUR && (layer.watchAskedAt ?? 0) < at - WATCH_AGAIN_MS);
  const connections = new Map(missing.map((layer) => [layer.connectionId!, layer.source as "google" | "microsoft"]));
  for (const layer of missing) await ctx.db.patch(layer._id, { watchAskedAt: at });
  for (const [connectionId, provider] of connections)
    await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: { kind: "calendarWatch", connectionId, provider } });
}
