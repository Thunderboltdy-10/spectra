import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

/*
 * A person's own "Sync now" / "Try now" goes at once, past the automatic
 * backoff and budgets, and never counts as one of the automatic tries. It has
 * its own cap instead, per kind of sync, so every button that can start the
 * same kind of work (a file's Try now, a folder's, Activity's, the AI's) draws
 * from one count, and OneNote running out leaves ManageBac or Notion alone.
 */

export type ManualSyncKind =
  | "computer" // an Office or other file kept on a computer, one at a time
  | "computer_all" // everything waiting on every computer at once
  | "onenote" // a OneNote page, read again from OneNote on the computer
  | "notion"
  | "google"
  | "microsoft"
  | "managebac"
  | "calendar";

export const MANUAL_SYNC_WINDOW_MS = 60 * 60_000;

/**
 * Tries by hand allowed in one window, per kind. Everything syncs by itself,
 * so a press is only for the odd stuck item: a few an hour is plenty, and
 * Activity's Try now on many waiting files counts once for all of them.
 */
export const MANUAL_SYNC_CAPS: Record<ManualSyncKind, number> = {
  computer: 5,
  computer_all: 5,
  // Each one asks OneNote on the computer to export the section again: slow and heavy.
  onenote: 5,
  notion: 5,
  google: 5,
  microsoft: 5,
  // Each one runs a full sync against the school's ManageBac.
  managebac: 3,
  calendar: 5,
};

const KIND_WORDS: Record<ManualSyncKind, string> = {
  computer: "Files on your computers were",
  computer_all: "Everything was",
  onenote: "OneNote was",
  notion: "Notion was",
  google: "Google Drive was",
  microsoft: "OneDrive was",
  managebac: "ManageBac was",
  calendar: "Calendars were",
};

function minutesWords(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return minutes === 1 ? "a minute" : `${minutes} minutes`;
}

/** What a window holds after one more try at `now`: a new window once the last one is over. */
export function nextManualCount(row: { windowAt: number; count: number } | null, now: number) {
  if (!row || now - row.windowAt >= MANUAL_SYNC_WINDOW_MS) return { windowAt: now, count: 1 };
  return { windowAt: row.windowAt, count: row.count + 1 };
}

/** The refusal for one try too many, in words the person can act on. */
export function manualSyncRefusal(kind: ManualSyncKind, windowAt: number, now: number) {
  const opensIn = windowAt + MANUAL_SYNC_WINDOW_MS - now;
  return `MANUAL_SYNC_LIMIT: ${KIND_WORDS[kind]} synced by hand ${MANUAL_SYNC_CAPS[kind]} times this hour. You can try again in ${minutesWords(opensIn)}; until then it keeps syncing by itself.`;
}

/**
 * Counts one try by hand of this kind, or refuses it once the kind's cap for
 * the hour is used. `partOf`: this call is a later step of a press counted
 * within that long (ManageBac's Sync now queues each kind on its own after the
 * press itself was counted), so it rides along without counting again.
 */
export async function spendManualSync(
  ctx: Pick<MutationCtx, "db">,
  accountId: Id<"accounts">,
  kind: ManualSyncKind,
  now = Date.now(),
  partOf?: number,
) {
  const row = await ctx.db
    .query("manualSyncs")
    .withIndex("by_account_kind", (q) => q.eq("accountId", accountId).eq("kind", kind))
    .unique();
  if (partOf !== undefined && row?.lastAt !== undefined && now - row.lastAt < partOf) return MANUAL_SYNC_CAPS[kind] - row.count;
  const next = nextManualCount(row, now);
  if (next.count > MANUAL_SYNC_CAPS[kind]) throw new Error(manualSyncRefusal(kind, next.windowAt, now));
  if (row) await ctx.db.patch(row._id, { ...next, lastAt: now });
  else await ctx.db.insert("manualSyncs", { accountId, kind, ...next, lastAt: now });
  return MANUAL_SYNC_CAPS[kind] - next.count;
}

/**
 * After a failed send: when the next automatic try goes, and the count it
 * carries. A send a person asked for leaves the count and the backoff where
 * they were; null once the automatic tries are used up (the link rests).
 */
export function retryAfterFailure(delays: readonly number[], attempts: number, byHand: boolean) {
  if (!byHand) {
    const delay = delays[attempts];
    return delay === undefined ? null : { delay, attempts: attempts + 1 };
  }
  if (attempts >= delays.length) return null;
  return { delay: delays[Math.max(0, attempts - 1)], attempts };
}
