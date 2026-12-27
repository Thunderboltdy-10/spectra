import { internal } from "./_generated/api";
import { onlineMayWrite } from "./sourcesShared";
import { FLAP_LIMIT, FLAP_WINDOW_MS, paceGapMs, type Pace } from "../shared/sync-protocol";
import { forgetPayloadBytes } from "./blobStore";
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
/** One link: a file written all day keeps syncing, only less often (shared/sync-protocol.ts). */
export const LINK_PACE: Pace = { hour: 30, day: 240, gapsMs: [2 * 60_000, 5 * 60_000, 15 * 60_000] };
/** A link that turns between the two sides more than this often in the window is paused. */
export { FLAP_LIMIT, FLAP_WINDOW_MS };
/** Spread out after heavy use: automatic work carries on by itself when its turn comes. */
export const SYNC_BUDGET = "SYNC_BUDGET";
/** Paused by the flap breaker until the person resumes it. */
export const FLAPPING = "FLAPPING";
/** Google pings for one person arrive in bursts; one scan covers them all. */
export const SCAN_DELAY_MS = 10_000;
/**
 * A change scan starts at least this long after the last one finished. A file
 * edited live pings every few seconds; without it each ping batch was a scan.
 */
export const SCAN_MIN_GAP_MS = 60_000;
export function nextScanDelay(scannedAt: number | undefined, at: number, base: number, failures = 0) {
  // Scans that keep failing (the app or the provider is out) are asked for by pings only now and then.
  return Math.max(base, (scannedAt ?? 0) + (failures > SCAN_RETRY_MS.length ? SCAN_FAILING_GAP_MS : SCAN_MIN_GAP_MS) - at);
}
const SCAN_FAILING_GAP_MS = 15 * 60_000;
/** A connection with no linked file has nothing for a scan to find: one a day keeps its place in the change list. */
export const IDLE_SCAN_GAP_MS = DAY_MS;
/**
 * Whether a ping is worth a scan. A drive pings for every file in it, so a
 * connection used only for mail, or whose links were all cut, was scanned up
 * to once a minute for nothing.
 */
export async function scanWanted(ctx: Pick<MutationCtx, "db">, connection: Pick<Doc<"cloudConnections">, "_id" | "changesScannedAt">, at: number) {
  if (at - (connection.changesScannedAt ?? 0) >= IDLE_SCAN_GAP_MS) return true;
  if (await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).first()) return true;
  // A synced folder of PDFs, or one still empty, has no link yet and still wants what is new in it.
  const mounts = await ctx.db.query("sourceMounts").withIndex("by_connection_root", (q) => q.eq("connectionId", connection._id)).take(20);
  return mounts.some((mount) => mount.state === "active" && mount.followsNew && mount.retiredAt === undefined);
}
/** A link this overdue waited because Spectra was down: its turn is spread over the next while. */
export const LATE_MS = 15 * 60_000;
export const LATE_SPREAD_MS = 30 * 60_000;
/** Changed files read at once for someone back after days away; the others are read as they are opened. */
export const RETURN_PULLS = 10;
/** After each failed scan in a row; then the next ping, an open or Sync now starts again. */
export const SCAN_RETRY_MS = [60_000, 5 * 60_000, 30 * 60_000] as const;
/** A page deleted in Notion can come back from its trash for 30 days. */
export const REMOTE_GONE_KEEP_MS = 30 * DAY_MS;
/** A channel is renewed a day and a half before it ends, only for connections used this week. */
export const CHANNEL_RENEW_AHEAD_MS = 36 * HOUR_MS;
export const CHANNEL_USED_WITHIN_MS = 7 * DAY_MS;
/** Bindings a work may have: one per provider, and a little room. */
export const BINDINGS_PER_WORK = 8;

/** A link deleted at the source whose artifact was restored in Spectra: it is taken out of the source's trash first. */
export const UNTRASH = "REMOTE_TRASHED_RESTORING";

/**
 * Stop syncing or Disconnect: the link is read one last time, writing nothing,
 * so an edit made at the source just before is in the copy Spectra keeps. Then
 * the link goes and the artifact stays as a plain copy.
 */
export const LAST_COPY = "REMOTE_LAST_COPY";
/** The person switched Files off for the account: the link rests until it is on again (cloudConnections.setAbility). */
export const FILES_OFF = "FILES_OFF";

/** Cut a link the person ended. Returns whether a last read is on its way first. */
export async function cutWithLastCopy(
  ctx: Pick<MutationCtx, "db" | "storage" | "scheduler">,
  connection: Doc<"cloudConnections"> | null,
  binding: Doc<"cloudBindings">,
) {
  if (binding.lastError === LAST_COPY) return true;
  if (!hasBase(binding) || connection?.state !== "active") {
    await removeBinding(ctx, binding);
    return false;
  }
  const at = Date.now();
  await ctx.db.patch(binding._id, {
    state: "waiting", lastError: LAST_COPY, pull: true, push: false, check: undefined, attempts: 0,
    generation: binding.generation + 1, changedAt: 0, dueAt: at, updatedAt: at,
  });
  await ctx.scheduler.runAfter(0, internal.cloudSync.claim, { bindingId: binding._id, manual: true });
  return true;
}

/**
 * Restored from Spectra's Trash: a Drive file or Notion page that was deleted
 * there comes back out of that trash too, then catches up both ways (an edit
 * made in Spectra meanwhile was remembered and goes out).
 */
export async function untrashAtSource(ctx: Pick<MutationCtx, "db" | "scheduler">, workId: Id<"spectraArtifacts">) {
  const bindings = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(BINDINGS_PER_WORK);
  let restored = 0;
  for (const binding of bindings) {
    if (binding.state !== "parked" || !binding.lastError?.startsWith("REMOTE_TRASHED")) continue;
    const at = Date.now();
    await ctx.db.patch(binding._id, {
      state: "waiting", lastError: UNTRASH, pull: true, check: undefined, attempts: 0,
      generation: binding.generation + 1, dueAt: at, updatedAt: at,
    });
    await ctx.scheduler.runAfter(0, internal.cloudSync.claim, { bindingId: binding._id, manual: true });
    restored += 1;
  }
  return restored;
}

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
/** A link resting because Spectra can't reach the account or the file. */
export const LOST_ACCESS_ERRORS = ["CONNECTION_REVOKED", "REMOTE_FORBIDDEN"];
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

/** When this file may sync by itself again: at once, or a little after its last one once it has synced a lot. */
export function budgetOpensAt(row: Pick<Doc<"cloudBindings">, "dayAt" | "daySends" | "hourAt" | "hourSends" | "sentAt">, now: number, pace: Pace = LINK_PACE) {
  const day = row.dayAt !== undefined && now - row.dayAt < DAY_MS ? row.daySends ?? 0 : 0;
  const hour = row.hourAt !== undefined && now - row.hourAt < HOUR_MS ? row.hourSends ?? 0 : 0;
  const gap = paceGapMs(pace, hour, day);
  return gap ? Math.max(now, (row.sentAt ?? 0) + gap) : now;
}

/** The flap counter after a sync that moved content one way. */
export function turned(row: Pick<Doc<"cloudBindings">, "lastSide" | "flapAt" | "flaps">, side: Side, now: number) {
  if (!row.lastSide || row.lastSide === side) return { lastSide: side };
  const fresh = row.flapAt === undefined || now - row.flapAt >= FLAP_WINDOW_MS;
  return { lastSide: side, flapAt: fresh ? now : row.flapAt, flaps: (fresh ? 0 : row.flaps ?? 0) + 1 };
}

export function flapping(row: Pick<Doc<"cloudBindings">, "flapAt" | "flaps">, now: number) {
  return row.flapAt !== undefined && now - row.flapAt < FLAP_WINDOW_MS && (row.flaps ?? 0) > FLAP_LIMIT;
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
  // A file a computer writes for its source leaves this link to read what the drive brings up.
  for (const binding of bindings) if (await onlineMayWrite(ctx, binding)) await flagBinding(ctx, binding, "push", { trigger: "save" });
}

/** Whether the link has a snapshot both sides agreed on (it was seeded). */
export function hasBase(binding: Pick<Doc<"cloudBindings">, "baseStorageId" | "baseBlobKey">) {
  return Boolean(binding.baseStorageId || binding.baseBlobKey);
}

/** Lets a snapshot go, wherever it is kept. */
export async function forgetBase(
  ctx: Pick<MutationCtx, "storage" | "scheduler">,
  base: Pick<Doc<"cloudBindings">, "baseStorageId" | "baseBlobKey"> & Partial<Pick<Doc<"cloudBindings">, "baseConvexCopyId">>,
) {
  if (base.baseConvexCopyId) await ctx.storage.delete(base.baseConvexCopyId).catch(() => undefined);
  if (base.baseStorageId) await ctx.storage.delete(base.baseStorageId).catch(() => undefined);
  if (base.baseBlobKey) await forgetPayloadBytes(ctx as MutationCtx, { blobKey: base.baseBlobKey });
}

/** Removes a link and its base. The last link of a work clears its mark. */
export async function removeBinding(ctx: Pick<MutationCtx, "db" | "storage" | "scheduler">, row: Doc<"cloudBindings">) {
  await forgetBase(ctx, row);
  await ctx.db.delete(row._id);
  if (row.sourceMountId) await countLink(ctx, row.sourceMountId, -1);
  const others = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", row.workId)).first();
  if (!others) {
    const work = await ctx.db.get(row.workId);
    if (work?.cloudBound) await ctx.db.patch(work._id, { cloudBound: undefined });
  }
}
