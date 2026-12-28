import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalMutation } from "./functions";
import { APP_UNAVAILABLE, derivedKey, hostRefusedDelay, postSigned } from "./executionScheduler";
import { isSyncableNativeFormat, nativeFormatFamily } from "../shared/native-formats";
import { retryAfterFailure } from "./manualSyncs";
import { budgetOpensAt as paceOpensAt } from "./cloudSyncShared";
import type { Pace } from "../shared/sync-protocol";

/*
 * The server outbox keeps a Word, Excel or PowerPoint file, or a OneNote page, and its Spectra
 * work together when no studio tab is open to do it: an AI edit made while
 * the student is elsewhere still reaches the file on their computer, and a
 * Word save still reaches Spectra.
 *
 * One row per work, overwritten rather than appended. A change sets a flag
 * and bumps `generation`; the row waits until the work has been quiet for
 * OUTBOX_IDLE_MS, then asks the app (signed, as the owner) to run the same
 * materialize or reconcile an open studio would. A send clears only the flag
 * for the generation it saw, so a change that lands mid-send runs again.
 * Taking in Word comes first: a write built on an older file is refused
 * anyway. The base-revision checks behind both actions make a send that
 * races an open studio harmless; the studio's own operation, seen at claim
 * time, makes it unnecessary.
 *
 * A send that cannot land now (writes off, the computer gone, tries used up)
 * parks its row rather than dropping it: what is owed stays owed. A new change
 * on either side, turning writes on, the computer's daily catch-up or the
 * person asking sends it again.
 *
 * Nothing here can run on by itself. Each send remembers what both sides
 * looked like when it went (`sentKey`); once an action has come back fine for
 * those inputs it is never sent for them again, so a flag that stays set
 * (a copy still marked "ahead" after its revision was taken in) settles the
 * row instead of sending again. And every work has a budget of sends per
 * hour and per day: past it the row waits for the next window, so even two
 * sides answering each other can't keep a server busy for a person who left.
 */

export const OUTBOX_IDLE_MS = 15_000;
/** Rapid edits share one row write; the idle window still runs from the last. */
const COALESCE_MS = 5_000;
/** A send that never finished (deploy, crash) is retried after this. */
const SEND_STALE_MS = 10 * 60_000;
/** Bridge write still in flight: look again shortly. */
const PENDING_RETRY_MS = 30_000;
/**
 * A Bridge write that never lands (its computer off for days, a write that keeps
 * failing) once had its file looked at every 30 seconds for as long as it took:
 * thousands of reads a day for one file. Each look now waits as long as the
 * change has already waited, up to this; a new change or a finished write
 * brings the next look forward again (nudgeNativeOutbox).
 */
export const PENDING_RETRY_MAX_MS = 10 * 60_000;

/** How long a row waiting on its computer's write waits before looking again. */
export function pendingRetryDelay(changedAt: number, now: number) {
  return Math.min(PENDING_RETRY_MAX_MS, Math.max(PENDING_RETRY_MS, now - changedAt));
}
const RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000, 60 * 60_000, 6 * 60 * 60_000];
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** A change needs at most a take-in and a write; a few edits an hour fit easily. */
export const OUTBOX_SENDS_PER_HOUR = 8;
export const OUTBOX_SENDS_PER_DAY = 40;
/** Past those a file still goes out, only less often: a fault can't loop, and a long day's writing never waits for tomorrow. */
export const OUTBOX_PACE: Pace = { hour: OUTBOX_SENDS_PER_HOUR, day: OUTBOX_SENDS_PER_DAY, gapsMs: [5 * 60_000, 15 * 60_000, 30 * 60_000] };
/** Formats whose lens can run with no tab open. Every Office family member (a
 * .docm or .xlsm is as much Word or Excel as a .docx), never Spectra's own package. */
function outboxCarries(nativeFormat: string | undefined) {
  return isSyncableNativeFormat(nativeFormat);
}

type OutboxAction = "materialize" | "reconcile";
type OutboxCtx = Pick<MutationCtx, "db" | "scheduler">;

/** Nothing is owed any more. */
const DROPPED_ERRORS = ["WORK_NOT_FOUND", "NATIVE_PROMOTION_PROTECTED"];
/** Trying again soon won't help; something has to change first. */
const PARKED_ERRORS = [
  "NATIVE_WRITES_DISABLED",
  "LOCAL_REPLICA_UNAVAILABLE",
  "NATIVE_PAYLOAD_UNAVAILABLE",
  "OUTBOX_UNCONFIGURED",
  "SYNC_PAUSED",
];
/** A lens that could not reach the computer's copy says so as a result, not an error. */
const DEFERRED_STATE = "deferred_native";

/**
 * The copy on a computer that has something to say: one whose changes Spectra
 * has not taken in, then any other still there. A copy left by a computer that
 * is gone never answers for it.
 */
async function localReplica(ctx: Pick<MutationCtx, "db">, workId: Id<"spectraArtifacts">) {
  const copies = await ctx.db
    .query("workReplicas")
    .withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "local"))
    .take(10);
  const rank = (state: string) => (state === "ahead" || state === "diverged" ? 0 : state === "unavailable" ? 2 : 1);
  return copies.sort((a, b) => rank(a.state) - rank(b.state))[0] ?? null;
}

export function outboxRoute(nativeFormat: string) {
  const family = nativeFormatFamily(nativeFormat);
  if (family === "docx") return "docx" as const;
  if (family === "onenote") return "onenote" as const;
  return "office" as const;
}

/**
 * Notes that one side moved. Cheap on the hot path: works without a local
 * Office file return after one indexed read, and repeated edits inside the
 * coalescing window write nothing.
 */
export async function enqueueNativeOutbox(
  ctx: OutboxCtx,
  workId: Id<"spectraArtifacts">,
  action: OutboxAction,
) {
  const local = await localReplica(ctx, workId);
  if (!local || !outboxCarries(local.nativeFormat)) return;
  if (action === "materialize" && local.protectedOriginal) return;
  const now = Date.now();
  const existing = await ctx.db
    .query("nativeOutbox")
    .withIndex("by_work", (q) => q.eq("workId", workId))
    .unique();
  if (!existing) {
    const dueAt = now + OUTBOX_IDLE_MS;
    await ctx.db.insert("nativeOutbox", {
      workId,
      accountId: local.accountId,
      reconcile: action === "reconcile",
      materialize: action === "materialize",
      state: "waiting",
      generation: 1,
      changedAt: now,
      dueAt,
      attempts: 0,
      updatedAt: now,
    });
    await ctx.scheduler.runAt(dueAt, internal.nativeOutbox.claim, { workId });
    return;
  }
  if (existing[action] && existing.state === "waiting" && now - existing.changedAt < COALESCE_MS) return;
  // A row resting through a long wait looks again soon after a fresh change.
  const sooner = existing.state === "waiting" && existing.dueAt > now + OUTBOX_IDLE_MS;
  await ctx.db.patch(existing._id, {
    [action]: true,
    generation: existing.generation + 1,
    changedAt: now,
    // A fresh change after failures starts the retries over.
    attempts: existing.state === "sending" ? existing.attempts : 0,
    ...(sooner ? { dueAt: now + OUTBOX_IDLE_MS } : {}),
    updatedAt: now,
  });
  if (existing.state === "parked" || existing.state === "settled") await unpark(ctx, existing, now + OUTBOX_IDLE_MS);
  else if (sooner) await ctx.scheduler.runAt(now + OUTBOX_IDLE_MS, internal.nativeOutbox.claim, { workId });
}

/** A computer's write finished: a row waiting on it looks again now, not at the end of its wait. */
export async function nudgeNativeOutbox(ctx: OutboxCtx, workId: Id<"spectraArtifacts">) {
  const row = await ctx.db.query("nativeOutbox").withIndex("by_work", (q) => q.eq("workId", workId)).unique();
  const now = Date.now();
  if (!row || row.state !== "waiting" || row.dueAt <= now + OUTBOX_IDLE_MS) return;
  await ctx.db.patch(row._id, { dueAt: now + OUTBOX_IDLE_MS, updatedAt: now });
  await ctx.scheduler.runAt(now + OUTBOX_IDLE_MS, internal.nativeOutbox.claim, { workId });
}

/** Nothing is owed now. The row stays, with what was last sent and the send budget. */
async function settle(ctx: Pick<MutationCtx, "db">, row: Doc<"nativeOutbox">, patch: Partial<Doc<"nativeOutbox">> = {}) {
  const now = Date.now();
  await ctx.db.patch(row._id, {
    ...patch, state: "settled", reconcile: false, materialize: false, attempts: 0, lastError: undefined, dueAt: now, updatedAt: now,
  });
}

/** When this row may send next by itself: now, or a little after its last one once it has sent a lot. */
const budgetOpensAt = (row: Doc<"nativeOutbox">, now: number) => paceOpensAt(row, now, OUTBOX_PACE);

function spend(row: Doc<"nativeOutbox">, now: number) {
  const newHour = row.hourAt === undefined || now - row.hourAt >= HOUR_MS;
  const newDay = row.dayAt === undefined || now - row.dayAt >= DAY_MS;
  return {
    hourAt: newHour ? now : row.hourAt,
    hourSends: (newHour ? 0 : row.hourSends ?? 0) + 1,
    dayAt: newDay ? now : row.dayAt,
    daySends: (newDay ? 0 : row.daySends ?? 0) + 1,
  };
}

/** Sends a parked row again, with its tries started over, once its budget allows. */
async function unpark(ctx: OutboxCtx, row: Doc<"nativeOutbox">, dueAt: number) {
  dueAt = Math.max(dueAt, budgetOpensAt(row, Date.now()));
  await ctx.db.patch(row._id, { state: "waiting", attempts: 0, lastError: undefined, dueAt, updatedAt: Date.now() });
  await ctx.scheduler.runAt(dueAt, internal.nativeOutbox.claim, { workId: row.workId });
}

/** What is parked for an account's files, oldest first. */
export function parkedOutbox(ctx: Pick<QueryCtx, "db">, accountId: Id<"accounts">, limit: number) {
  return ctx.db
    .query("nativeOutbox")
    .withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "parked"))
    .take(limit);
}

/** Sends what is parked for files on this computer; the rest keeps waiting for its own. */
export async function retryParked(ctx: OutboxCtx, device: Pick<Doc<"bridgeDevices">, "_id" | "accountId">, limit: number) {
  let sent = 0;
  for (const row of await parkedOutbox(ctx, device.accountId, limit)) {
    const local = await localReplica(ctx, row.workId);
    if (local && local.deviceId !== device._id) {
      // Another computer's, or one that is gone: it waits behind the rest.
      await ctx.db.patch(row._id, { dueAt: Date.now() });
      continue;
    }
    await unpark(ctx, row, Date.now() + sent * 500);
    sent += 1;
  }
  return sent;
}

/** Someone asked: both sides are brought together now, whatever was waiting or given up. */
export async function sendNow(ctx: OutboxCtx, workId: Id<"spectraArtifacts">) {
  const before = await ctx.db.query("nativeOutbox").withIndex("by_work", (q) => q.eq("workId", workId)).unique();
  await enqueueNativeOutbox(ctx, workId, "materialize");
  const row = await ctx.db.query("nativeOutbox").withIndex("by_work", (q) => q.eq("workId", workId)).unique();
  if (!row || row.state === "sending") return;
  const now = Date.now();
  // Asked for: both sides are looked at again even if nothing seems to have changed.
  const dueAt = now;
  await ctx.db.patch(row._id, {
    // Not a change, and not one of the automatic tries: the count stays where it was.
    attempts: before?.attempts ?? 0,
    state: "waiting", changedAt: now - OUTBOX_IDLE_MS, dueAt, manual: true, lastError: undefined,
    reconciledKey: undefined, materializedKey: undefined, updatedAt: now,
  });
  await ctx.scheduler.runAt(dueAt, internal.nativeOutbox.claim, { workId });
}

async function park(ctx: Pick<MutationCtx, "db">, row: Doc<"nativeOutbox">, error: string) {
  const now = Date.now();
  await ctx.db.patch(row._id, { state: "parked", lastError: error.slice(0, 300), dueAt: now, updatedAt: now });
}

async function wait(ctx: OutboxCtx, row: Doc<"nativeOutbox">, dueAt: number, patch: Partial<Doc<"nativeOutbox">> = {}) {
  await ctx.db.patch(row._id, { ...patch, state: "waiting", dueAt, updatedAt: Date.now() });
  await ctx.scheduler.runAt(dueAt, internal.nativeOutbox.claim, { workId: row.workId });
}

/**
 * What each action would work from. Taking in reads the copy on the
 * computer; writing reads the work and that copy. Any edit moves the room's
 * sequence, any new file or page moves the copy's revision.
 */
async function outboxKeys(ctx: Pick<MutationCtx, "db">, work: Doc<"spectraArtifacts">, local: Doc<"workReplicas">) {
  const room = await ctx.db
    .query("collaborationRooms")
    .withIndex("by_artifact_partition", (q) => q.eq("artifactId", work._id).eq("partitionKey", "root"))
    .unique();
  const copy = [local._id, local.revision, local.payloadRef ?? "", local.nativeObservationId ?? ""].join("|");
  const spectra = [room?._id ?? "", room?.nextSequence ?? 0, work.contentHash ?? ""].join("|");
  return { reconcile: copy, materialize: `${spectra}|${copy}` };
}

/**
 * The copy's revision, exactly as it is now, has a verified take-in: whoever
 * did it (a studio, the outbox, a lens), it was imported, so a copy still
 * marked "ahead" (a write that lost a race marks it so) has nothing to bring.
 */
async function alreadyTakenIn(ctx: Pick<MutationCtx, "db">, local: Doc<"workReplicas">) {
  if (!local.payloadRef) return false;
  const recent = await ctx.db
    .query("syncOperations")
    .withIndex("by_work_created", (q) => q.eq("workId", local.workId))
    .order("desc")
    .take(25);
  return recent.some((operation) => {
    const receipt = operation.reconciliationReceipt;
    return operation.state === "verified" && operation.replicaId === local._id && operation.direction === "external" &&
      receipt?.localReplicaId === local._id && receipt.localPayloadRef === local.payloadRef && receipt.localRevision === local.revision;
  });
}

/** Did an open studio already do this since the change? */
async function handledByStudio(ctx: Pick<MutationCtx, "db">, row: Doc<"nativeOutbox">, action: OutboxAction) {
  const latest = await ctx.db
    .query("syncOperations")
    .withIndex("by_work_created", (q) => q.eq("workId", row.workId).gt("createdAt", row.changedAt))
    .order("desc")
    .take(5);
  const direction = action === "materialize" ? "cloud-to-local" : "local-to-cloud";
  return latest.some((operation) =>
    (operation.direction === direction || (action === "reconcile" && operation.direction === "external")) &&
    operation.state !== "failed");
}

export const claim = internalMutation({
  args: { workId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("nativeOutbox")
      .withIndex("by_work", (q) => q.eq("workId", args.workId))
      .unique();
    if (!row) return { state: "empty" as const };
    const now = Date.now();
    if (row.state === "sending") {
      if (now - (row.sentAt ?? 0) < SEND_STALE_MS) return { state: "busy" as const };
    }
    if (row.state === "parked") return { state: "parked" as const };
    if (row.state === "settled") return { state: "settled" as const };
    if (row.state === "waiting" && row.dueAt > now + 1_000) return { state: "early" as const };
    const quietAt = row.changedAt + OUTBOX_IDLE_MS;
    if (quietAt > now) {
      await wait(ctx, row, quietAt);
      return { state: "debounced" as const };
    }
    const [work, local] = await Promise.all([ctx.db.get(row.workId), localReplica(ctx, row.workId)]);
    if (!work || work.status === "deleted" || !local || !outboxCarries(local.nativeFormat)) {
      await ctx.db.delete(row._id);
      return { state: "dropped" as const };
    }
    let reconcile = row.reconcile;
    let materialize = row.materialize && !local.protectedOriginal;
    // Word has a save Spectra has not taken in: that comes first.
    if (local.state === "ahead" || local.state === "diverged") reconcile = true;
    else if (reconcile && local.state !== "pending") reconcile = false;
    // This copy, exactly as it is, was taken in already: a flag still set says nothing new.
    const keys = await outboxKeys(ctx, work, local);
    if (reconcile && (row.reconciledKey === keys.reconcile || await alreadyTakenIn(ctx, local))) reconcile = false;
    if (materialize && row.materializedKey === keys.materialize) materialize = false;
    if (reconcile && await handledByStudio(ctx, row, "reconcile")) reconcile = false;
    if (!reconcile && materialize && await handledByStudio(ctx, row, "materialize")) materialize = false;
    if (!reconcile && !materialize) {
      await settle(ctx, row);
      return { state: "settled" as const };
    }
    // Paused on its computer: nothing about its files moves, here either.
    const device = local.deviceId ? await ctx.db.get(local.deviceId) : null;
    if (device?.health?.paused) {
      await park(ctx, { ...row, reconcile, materialize }, "SYNC_PAUSED");
      return { state: "parked" as const };
    }
    // A page in OneNote is only reachable through its computer.
    if (local.state === "unavailable" && outboxRoute(local.nativeFormat) === "onenote") {
      await park(ctx, { ...row, reconcile, materialize }, "LOCAL_REPLICA_UNAVAILABLE");
      return { state: "parked" as const };
    }
    // A Bridge write is still landing: its outcome decides what is next.
    if (local.state === "pending") {
      await wait(ctx, row, now + pendingRetryDelay(row.changedAt, now), { reconcile, materialize });
      return { state: "pending" as const };
    }
    const account = await ctx.db.get(local.accountId);
    if (!account?.clerkId) {
      await ctx.db.delete(row._id);
      return { state: "dropped" as const };
    }
    const opensAt = row.manual ? now : budgetOpensAt(row, now);
    if (opensAt > now) {
      await wait(ctx, row, opensAt, { reconcile, materialize });
      return { state: "limited" as const };
    }
    const action: OutboxAction = reconcile ? "reconcile" : "materialize";
    await ctx.db.patch(row._id, {
      ...spend(row, now),
      reconcile,
      materialize,
      sentKey: keys[action],
      state: "sending",
      sentAction: action,
      sentGeneration: row.generation,
      sentAt: now,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.nativeOutbox.send, {
      workId: row.workId,
      action,
      route: outboxRoute(local.nativeFormat),
      clerkId: account.clerkId,
      generation: row.generation,
    });
    return { state: "sending" as const, action };
  },
});

export const send = internalAction({
  args: {
    workId: v.id("spectraArtifacts"),
    action: v.union(v.literal("materialize"), v.literal("reconcile")),
    route: v.union(v.literal("docx"), v.literal("office"), v.literal("onenote")),
    clerkId: v.string(),
    generation: v.number(),
  },
  handler: async (ctx, args) => {
    let outcome: { ok: true; state?: string } | { ok: false; error: string };
    if (!process.env.SPECTRA_APP_URL?.trim() || !process.env.SPECTRA_COLLAB_BRIDGE_KEY?.trim()) {
      outcome = { ok: false, error: "OUTBOX_UNCONFIGURED" };
    } else {
      try {
        const response = await postSigned(
          "/api/spectra/native/outbox",
          { workId: args.workId, action: args.action, route: args.route, clerkId: args.clerkId },
          derivedKey("SPECTRA_COLLAB_BRIDGE_KEY", "spectra-event-callback:v1"),
          "spectra-scheduler",
        );
        const body = (await response.json().catch(() => null)) as { state?: unknown; error?: unknown } | null;
        outcome = typeof body?.error === "string"
          ? { ok: false, error: body.error }
          : { ok: true, state: typeof body?.state === "string" ? body.state : undefined };
      } catch (error) {
        outcome = { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : "OUTBOX_SEND_FAILED" };
      }
    }
    await ctx.runMutation(internal.nativeOutbox.finish, {
      workId: args.workId,
      action: args.action,
      generation: args.generation,
      ok: outcome.ok,
      state: outcome.ok ? outcome.state : undefined,
      error: outcome.ok ? undefined : outcome.error,
    });
  },
});

export const finish = internalMutation({
  args: {
    workId: v.id("spectraArtifacts"),
    action: v.union(v.literal("materialize"), v.literal("reconcile")),
    generation: v.number(),
    ok: v.boolean(),
    state: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("nativeOutbox")
      .withIndex("by_work", (q) => q.eq("workId", args.workId))
      .unique();
    if (!row || row.state !== "sending" || row.sentGeneration !== args.generation || row.sentAction !== args.action)
      return { state: "stale" as const };
    const now = Date.now();
    // Whatever came of it, the person's Sync now is answered; what follows is automatic.
    if (row.manual) await ctx.db.patch(row._id, { manual: undefined });
    if (!args.ok) {
      const error = args.error ?? "OUTBOX_SEND_FAILED";
      // Spectra's own server was out: nothing is wrong with this file, so it waits and carries on by itself.
      if (error.startsWith(APP_UNAVAILABLE)) {
        await wait(ctx, row, now + hostRefusedDelay(row.changedAt, now), { lastError: error });
        return { state: "retrying" as const };
      }
      // A Sync now that failed is not one of the automatic tries: the count and backoff stay.
      const next = retryAfterFailure(RETRY_DELAYS_MS, row.attempts, row.manual === true);
      if (DROPPED_ERRORS.some((code) => error.includes(code))) {
        await ctx.db.delete(row._id);
        return { state: "given-up" as const };
      }
      if (PARKED_ERRORS.some((code) => error.includes(code)) || !next) {
        await park(ctx, row, error);
        return { state: "parked" as const };
      }
      await wait(ctx, row, now + next.delay, { attempts: next.attempts, lastError: error });
      return { state: "retrying" as const };
    }
    const changedSince = row.generation !== args.generation;
    if (args.state === DEFERRED_STATE && !changedSince) {
      await park(ctx, row, "LOCAL_REPLICA_UNAVAILABLE");
      return { state: "parked" as const };
    }
    const keys = args.action === "reconcile" ? { reconciledKey: row.sentKey } : { materializedKey: row.sentKey };
    const next = {
      reconcile: args.action === "reconcile" && !changedSince ? false : row.reconcile,
      materialize: args.action === "materialize" && !changedSince ? false : row.materialize,
    };
    // A conflict waits for the student's choice; trying again would only
    // record it again.
    if (args.state === "conflicted") {
      await settle(ctx, row, keys);
      return { state: "conflicted" as const };
    }
    if (!next.reconcile && !next.materialize) {
      await settle(ctx, row, keys);
      return { state: "done" as const };
    }
    // Taking in Word may leave Spectra's own edits for Word: send them next.
    // What came back fine for these inputs is not sent for them again.
    await wait(ctx, row, Math.max(now + 1_000, row.changedAt + OUTBOX_IDLE_MS), {
      ...next,
      ...keys,
      attempts: 0,
      lastError: undefined,
    });
    return { state: "continuing" as const };
  },
});

/** Whether sweep has work (heartbeat.ts); never narrower than what it reads. */
export async function outboxSweepDue(ctx: Pick<QueryCtx, "db">, now: number) {
  return Boolean(await ctx.db.query("nativeOutbox").withIndex("by_state_due", (q) => q.eq("state", "waiting").lt("dueAt", now - 2 * 60_000)).first() ??
    await ctx.db.query("nativeOutbox").withIndex("by_state_due", (q) => q.eq("state", "sending")).first());
}

/** Rows whose wake-up was lost (deploy, failed action) are picked up again. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const overdue = await ctx.db
      .query("nativeOutbox")
      .withIndex("by_state_due", (q) => q.eq("state", "waiting").lt("dueAt", now - 2 * 60_000))
      .take(50);
    const stale = await ctx.db
      .query("nativeOutbox")
      .withIndex("by_state_due", (q) => q.eq("state", "sending"))
      .take(50);
    let woken = 0;
    for (const row of [...overdue, ...stale.filter((row) => now - (row.sentAt ?? 0) >= SEND_STALE_MS)]) {
      await ctx.scheduler.runAfter(woken * 500, internal.nativeOutbox.claim, { workId: row.workId });
      woken += 1;
    }
    return { woken };
  },
});
