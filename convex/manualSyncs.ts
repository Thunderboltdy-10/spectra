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
 * How many tries by hand can go one after another, per kind. They come back
 * one by one over the hour rather than all at its end, so someone setting
 * things up is never locked out, and only pressing on and on runs into it.
 */
export const MANUAL_SYNC_CAPS: Record<ManualSyncKind, number> = {
  computer: 40,
  computer_all: 12,
  // Each one asks OneNote on the computer to export the section again: slow and heavy.
  onenote: 12,
  notion: 40,
  google: 40,
  microsoft: 40,
  // Each one runs a full sync against the school's ManageBac.
  managebac: 6,
  calendar: 20,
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

/** The count after one more try at `now`: earlier ones have been coming back since, `cap` of them an hour. */
export function nextManualCount(row: { windowAt: number; count: number } | null, now: number, cap: number) {
  const back = row ? ((now - row.windowAt) / MANUAL_SYNC_WINDOW_MS) * cap : 0;
  return { windowAt: now, count: Math.max(0, (row?.count ?? 0) - back) + 1 };
}

/** The refusal for one try too many, in words the person can act on. */
export function manualSyncRefusal(kind: ManualSyncKind, count: number) {
  const cap = MANUAL_SYNC_CAPS[kind];
  const opensIn = ((count - cap) / cap) * MANUAL_SYNC_WINDOW_MS;
  return `MANUAL_SYNC_LIMIT: ${KIND_WORDS[kind]} synced by hand many times just now. You can try again in ${minutesWords(opensIn)}; until then it keeps syncing by itself.`;
}

/**
 * Counts one try by hand of this kind, or refuses it while too many have just gone. `partOf`: this call is a later step of a press counted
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
  if (partOf !== undefined && row?.lastAt !== undefined && now - row.lastAt < partOf) return Math.max(0, Math.floor(MANUAL_SYNC_CAPS[kind] - row.count));
  const next = nextManualCount(row, now, MANUAL_SYNC_CAPS[kind]);
  if (next.count > MANUAL_SYNC_CAPS[kind]) throw new Error(manualSyncRefusal(kind, next.count));
  if (row) await ctx.db.patch(row._id, { ...next, lastAt: now });
  else await ctx.db.insert("manualSyncs", { accountId, kind, ...next, lastAt: now });
  return Math.floor(MANUAL_SYNC_CAPS[kind] - next.count);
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
