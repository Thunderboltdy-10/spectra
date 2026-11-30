import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { countLink } from "./sourceMountsShared";
import { policyAllowsTrigger, type SyncTiming, type SyncTrigger } from "../shared/sync-policy";

/*
 * The hot-path half of cloud connectors (cloudSync.ts): flagging a link when
 * one side moved. Kept apart so the artifact trigger (orgNodeMutation.ts) can
 * call it without importing the functions that run on those triggers.
 */

export const PUSH_IDLE_MS = 15_000;
/** A remote change has nothing to wait for: Notion already batches its events. */
export const PULL_IDLE_MS = 2_000;
export const COALESCE_MS = 5_000;
export const SEND_STALE_MS = 10 * 60_000;
export const RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
export const HOUR_MS = 60 * 60_000;
export const DAY_MS = 24 * HOUR_MS;
export const CLOUD_SENDS_PER_HOUR = 30;
export const CLOUD_SENDS_PER_DAY = 240;
/** Google pings for one person arrive in bursts; one scan covers them all. */
export const SCAN_DELAY_MS = 10_000;
/** A page deleted in Notion can come back from its trash for 30 days. */
export const REMOTE_GONE_KEEP_MS = 30 * DAY_MS;
/** A channel is renewed a day and a half before it ends, only for connections used this week. */
export const CHANNEL_RENEW_AHEAD_MS = 36 * HOUR_MS;
export const CHANNEL_USED_WITHIN_MS = 7 * DAY_MS;
/** Bindings a work may have: one per provider, and a little room. */
export const BINDINGS_PER_WORK = 8;

/** Nothing is owed any more. */
export const DROPPED_ERRORS = ["WORK_NOT_FOUND", "BINDING_NOT_FOUND"];
/** Trying again soon won't help; something has to change first. */
export const PARKED_ERRORS = ["REMOTE_TRASHED", "CONNECTION_REVOKED", "CONNECTOR_UNCONFIGURED", "REMOTE_GONE", "REMOTE_FORBIDDEN", "WORK_TOO_LARGE", "WORK_TYPE_UNSUPPORTED", "BINDING_UNSEEDED", "REMOTE_REFUSED", "DEVICE_WORK_MISSING"];
/** The computer that keeps the work is off: the link waits for it without using up its tries. */
export const OFFLINE_ERRORS = ["DEVICE_WORK_OFFLINE", "DEVICE_STORE_UNAVAILABLE"];
/** How often a link owed to a computer that is off looks again: one small hub probe. */
export const OFFLINE_RETRY_MS = 15 * 60_000;
/** After this long off, the link rests until an edit on that computer or a Sync now. */
export const OFFLINE_PARK_AFTER_MS = 3 * DAY_MS;
/** Parks that a Spectra edit can't undo: only the remote or the student can. */
export const STICKY_PARKS = ["CONNECTION_REVOKED", "REMOTE_GONE", "REMOTE_FORBIDDEN", "REMOTE_TRASHED"];

export type Side = "pull" | "push";

export type SyncCtx = Pick<MutationCtx, "db" | "scheduler">;

export function providerLabel(binding: Pick<Doc<"cloudBindings">, "kind">) {
  return binding.kind === "notion_page" ? "Notion"
    : binding.kind === "google_doc" ? "Google Docs"
    : binding.kind === "google_sheet" ? "Google Sheets"
    : "Google Slides";
}

export function idleFor(row: Pick<Doc<"cloudBindings">, "push">) {
  return row.push ? PUSH_IDLE_MS : PULL_IDLE_MS;
}

export function budgetOpensAt(row: Doc<"cloudBindings">, now: number) {
  if (row.dayAt !== undefined && now - row.dayAt < DAY_MS && (row.daySends ?? 0) >= CLOUD_SENDS_PER_DAY) return row.dayAt + DAY_MS;
  if (row.hourAt !== undefined && now - row.hourAt < HOUR_MS && (row.hourSends ?? 0) >= CLOUD_SENDS_PER_HOUR) return row.hourAt + HOUR_MS;
  return now;
}

export function spend(row: Doc<"cloudBindings">, now: number) {
  const newHour = row.hourAt === undefined || now - row.hourAt >= HOUR_MS;
  const newDay = row.dayAt === undefined || now - row.dayAt >= DAY_MS;
  return {
    hourAt: newHour ? now : row.hourAt,
    hourSends: (newHour ? 0 : row.hourSends ?? 0) + 1,
    dayAt: newDay ? now : row.dayAt,
    daySends: (newDay ? 0 : row.daySends ?? 0) + 1,
  };
}

export function stickyPark(row: Doc<"cloudBindings">) {
  return row.state === "parked" && STICKY_PARKS.some((code) => row.lastError?.includes(code));
}

/**
 * One side moved. Cheap on the hot path: repeated edits inside the coalescing
 * window write nothing, and a waiting row only moves its quiet window (the
 * claim already scheduled reads it).
 */
/**
 * The link's "When to sync" choice: its own, else the account's, else continuous.
 * Read straight from the two rows so the artifact trigger stays light.
 */
async function storedTiming(ctx: SyncCtx, binding: Doc<"cloudBindings">): Promise<SyncTiming> {
  for (const [scopeKind, scopeId] of [["item", String(binding.workId)], ["account", String(binding.accountId)]] as const) {
    const policy = await ctx.db
      .query("syncPolicies")
      .withIndex("by_account_scope", (q) => q.eq("accountId", binding.accountId).eq("scopeKind", scopeKind).eq("scopeId", scopeId))
      .unique();
    if (policy) return policy.timing;
  }
  return "continuous";
}

/**
 * Marks a link as owing a pull or a push. `trigger` says what noticed the change;
 * a link whose timing doesn't allow it (only "Sync now", say) waits for the person.
 */
export async function flagBinding(
  ctx: SyncCtx,
  binding: Doc<"cloudBindings">,
  side: Side,
  options: { unstick?: boolean; trigger: SyncTrigger },
) {
  if (!policyAllowsTrigger(await storedTiming(ctx, binding), options.trigger)) return;
  // Deleted at the source: only its coming back there (or the person) wakes the
  // link. What is owed is remembered, so an edit made meanwhile goes out then.
  if (binding.state === "parked" && binding.lastError?.startsWith("REMOTE_TRASHED") && !options.unstick) {
    if (!binding[side]) await ctx.db.patch(binding._id, { [side]: true, updatedAt: Date.now() });
    return;
  }
  const now = Date.now();
  if (binding.state === "waiting" && binding[side] && now - binding.changedAt < COALESCE_MS) return;
  // A page that is gone or a connection that ended stays parked until the remote side or the student moves.
  const resting = binding.state === "settled" || (binding.state === "parked" && (side === "pull" || options.unstick || !stickyPark(binding)));
  const flagged = { ...binding, [side]: true };
  const dueAt = resting ? Math.max(now + idleFor(flagged), budgetOpensAt(binding, now)) : binding.dueAt;
  // An open asks only whether the remote moved (02's version check); any other reason to sync reads it.
  const check = options.trigger === "open" && side === "pull" && (resting || binding.check === true);
  await ctx.db.patch(binding._id, {
    [side]: true,
    check: check || undefined,
    generation: binding.generation + 1,
    changedAt: now,
    attempts: binding.state === "sending" ? binding.attempts : 0,
    ...(resting ? { state: "waiting" as const, lastError: undefined, dueAt } : {}),
    updatedAt: now,
  });
  if (resting) await ctx.scheduler.runAt(dueAt, internal.cloudSync.claim, { bindingId: binding._id });
}

/**
 * Spectra changed a work: each of its cloud links owes the remote a write.
 * Called from the artifact trigger for works marked `cloudBound` only, so an
 * unlinked work pays nothing. A connector's own commit undoes the flag it
 * caused on its own link in the same transaction (see `commit`).
 */
export async function noteCloudChange(ctx: SyncCtx, workId: Id<"spectraArtifacts">) {
  const bindings = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(BINDINGS_PER_WORK);
  for (const binding of bindings) await flagBinding(ctx, binding, "push", { trigger: "save" });
}

/** Removes a link and its base. The last link of a work clears its mark. */
export async function removeBinding(ctx: Pick<MutationCtx, "db" | "storage">, row: Doc<"cloudBindings">) {
  if (row.baseStorageId) await ctx.storage.delete(row.baseStorageId).catch(() => undefined);
  await ctx.db.delete(row._id);
  if (row.sourceMountId) await countLink(ctx, row.sourceMountId, -1);
  const others = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", row.workId)).first();
  if (!others) {
    const work = await ctx.db.get(row.workId);
    if (work?.cloudBound) await ctx.db.patch(work._id, { cloudBound: undefined });
  }
}
