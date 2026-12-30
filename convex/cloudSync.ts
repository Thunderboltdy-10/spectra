import { abilityStates, connectorProvider } from "./connectionsShared";
import { removeChannels, storeChannelRow } from "./providerChannelsShared";
import { v } from "convex/values";
import { setLiveVector, withLiveVector } from "./artifactLiveState";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalAction, internalQuery } from "./functions";
// Writes to works must run the artifact triggers (listing, search, other links).
import { internalMutation } from "./orgNodeMutation";
import { APP_UNAVAILABLE, derivedKey, hostRefusedDelay, postSigned } from "./executionScheduler";
import { appendRoomUpdate, parseGatewayProjection } from "./collaborationGatewayStore";
import { commitChangeGroup, commitDirectHumanChange, commitHumanCheckpoint } from "./changeGroups";
import { buildArtifactTextIndex } from "./spectraShared";
import { syncSourceNodes } from "./orgTreeShared";
import { platformStopped } from "./platformControls";
import { noteSourceDelete, sourceDeleteUndone } from "./sourceDeletes";
import { followSourceChanges, lookThroughAll, noteNewAtSource, removeMountsForConnection, type SourceChange } from "./sourceMountsShared";
import { raiseNeedsYou } from "./needsYou";
import { blobStoreConfig } from "./blobStore";
import { blobAddress, blobReadExpiry } from "../shared/blob-signing";
import { addConnectorSend, connectorSendsThisWeek } from "./costCanary";
import { personGapMs } from "../shared/sync-protocol";
import { retryAfterFailure } from "./manualSyncs";
import { dropConnectionLayers } from "./calendarLayers";
import { unedited } from "../shared/work-edit";
import { accountAway } from "./awayShared";
import { AWAY_AFTER_MS } from "../shared/away";
import {
  BINDINGS_PER_WORK, CHANNEL_RENEW_AHEAD_MS, CHANNEL_USED_WITHIN_MS, DROPPED_ERRORS, LATE_MS, LATE_SPREAD_MS, RETURN_PULLS, HOUR_MS, OFFLINE_ERRORS, OFFLINE_PARK_AFTER_MS, OFFLINE_RETRY_MS, PARKED_ERRORS,
  REMOTE_GONE_KEEP_MS, RETRY_DELAYS_MS, SCAN_DELAY_MS, SEND_STALE_MS, budgetOpensAt, flagBinding, idleFor, nextScanDelay,
  SCAN_RETRY_MS, scanWanted, stickyPark, FILES_OFF, LAST_COPY, LOST_ACCESS_ERRORS, UNTRASH, providerLabel, FLAPPING, SYNC_BUDGET, flapping, forgetBase, hasBase, removeBinding, turned, spend, type SyncCtx,
} from "./cloudSyncShared";

/*
 * Cloud connectors (docs/connectors/README.md): a work linked to a Notion page
 * or a Google file. One `cloudBindings` row per link, overwritten, never
 * appended, with the same rules as the Word outbox (nativeOutbox.ts): a change
 * on either side sets a flag and bumps `generation`; the row waits until the
 * work has been quiet, then asks the app (signed) to sync that one pair. A sync
 * clears only the generation it saw, retries back off, and every binding has a
 * budget of sends per hour and per day, so two sides answering each other can't
 * keep anything busy.
 *
 * Nothing here polls. Spectra's edits flag through `noteCloudChange` (only for
 * works marked `cloudBound`), Notion's through its webhook, Google's through a
 * push channel per connection that is renewed only while it is used.
 *
 * The platform's background stop holds every automatic sync (a person's Sync
 * now still goes), and each send is counted for the account, so the morning
 * cost canary sees a link that keeps syncing.
 */

/** How long a link held by the platform's background stop waits before it looks again. */
const STOPPED_RETRY_MS = 15 * 60_000;
/** A link deleted at the source, being read one last time before it rests. */
const FINAL_PULL = "REMOTE_TRASHED_READING";
/** A Drive scan reads this many rounds of pages before it rests until the next ping. */
const SCAN_ROUNDS = 25;
/** A token refresh in flight; past this, another sync may take over. */
const REFRESH_LEASE_MS = 30_000;

async function sha256Base64Url(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A work was deleted: its links and their bases go with it. */
export const workDeleted = internalMutation({
  args: { workId: v.id("spectraArtifacts") },
  handler: async (ctx, { workId }) => {
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_work", (q) => q.eq("workId", workId)).take(BINDINGS_PER_WORK);
    for (const binding of bindings) await removeBinding(ctx, binding);
    return { removed: bindings.length };
  },
});

/** The rest of a large disconnect, a page at a time, then the token is revoked. */
/** How long a disconnect waits for its last reads before it lets the rest go as they are. */
export const LAST_COPY_WAIT_MS = 10 * 60_000;

export const finishDisconnect = internalMutation({
  args: { connectionId: v.id("cloudConnections"), force: v.optional(v.boolean()) },
  handler: async (ctx, { connectionId, force }) => {
    const connection = await ctx.db.get(connectionId);
    // Gone already, or connected again while its last reads ran: nothing to finish.
    if (!connection || (connection.state === "active" && connection.errorCode !== "DISCONNECTING")) return { done: true };
    const bindings = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connectionId)).take(200);
    // Last reads still on their way finish first; the forced pass lets them go as they are.
    const reading = bindings.filter((binding) => binding.lastError === LAST_COPY && !force);
    for (const binding of bindings) if (!reading.includes(binding)) await removeBinding(ctx, binding);
    if (reading.length) return { done: false };
    if (bindings.length === 200) {
      await ctx.scheduler.runAfter(0, internal.cloudSync.finishDisconnect, { connectionId, force });
      return { done: false };
    }
    await removeMountsForConnection(ctx, connectionId);
    await removeChannels(ctx, connectionId);
    await dropConnectionLayers(ctx, connectionId);
    await ctx.db.delete(connectionId);
    await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: {
      kind: "revoke", provider: connection.provider, accountId: connection.accountId, token: connection.token,
      channelId: connection.channelId, channelResourceId: connection.channelResourceId,
    } });
    return { done: true };
  },
});

async function settle(ctx: Pick<MutationCtx, "db">, row: Doc<"cloudBindings">) {
  const at = Date.now();
  await ctx.db.patch(row._id, { state: "settled", pull: false, push: false, check: undefined, attempts: 0, lastError: undefined, dueAt: at, updatedAt: at });
}

async function park(ctx: Pick<MutationCtx, "db">, row: Doc<"cloudBindings">, error: string) {
  const at = Date.now();
  await ctx.db.patch(row._id, { state: "parked", lastError: error.slice(0, 300), dueAt: at, updatedAt: at });
}

/**
 * Deleted in Drive or Notion: Spectra reads it one last time (an edit made
 * just before the delete may not have come in yet), writing nothing, then the
 * link rests and the artifact goes to Spectra's Trash with the newest content,
 * through the guard. A link that was never seeded has nothing to read against.
 */
async function trashedAtSource(ctx: SyncCtx, connection: Doc<"cloudConnections">, binding: Doc<"cloudBindings">) {
  if (binding.lastError?.startsWith("REMOTE_TRASHED")) return;
  if (!hasBase(binding) || connection.state !== "active") return restAfterTrash(ctx, connection, binding);
  const at = Date.now();
  await ctx.db.patch(binding._id, {
    state: "waiting", lastError: FINAL_PULL, pull: true, check: undefined, attempts: 0,
    generation: binding.generation + 1, dueAt: at, updatedAt: at,
  });
  await ctx.scheduler.runAfter(0, internal.cloudSync.claim, { bindingId: binding._id, manual: true });
}

async function restAfterTrash(ctx: SyncCtx, connection: Doc<"cloudConnections">, binding: Doc<"cloudBindings">) {
  await park(ctx, binding, "REMOTE_TRASHED");
  if (binding.pull) await ctx.db.patch(binding._id, { pull: false });
  await noteSourceDelete(ctx, { kind: "connection", connection }, { workId: binding.workId, bindingId: binding._id });
}

/** Restored in Drive or Notion: the same artifact comes back, and catches up. */
async function untrashedAtSource(ctx: SyncCtx & Pick<MutationCtx, "db">, binding: Doc<"cloudBindings">) {
  await sourceDeleteUndone(ctx as MutationCtx, binding.workId);
  await ctx.db.patch(binding._id, { state: "settled", lastError: undefined, updatedAt: Date.now() });
  const fresh = await ctx.db.get(binding._id);
  if (fresh) await flagBinding(ctx, fresh, "pull", { trigger: "watch", unstick: true });
}

/** The last read is done: the link goes, and a disconnect waiting on it carries on. */
async function cutAfterLastCopy(ctx: SyncCtx & Pick<MutationCtx, "storage">, row: Doc<"cloudBindings">) {
  await removeBinding(ctx, row);
  const connection = await ctx.db.get(row.connectionId);
  if (connection?.errorCode !== "DISCONNECTING") return;
  const left = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", row.connectionId)).first();
  if (!left) await ctx.scheduler.runAfter(0, internal.cloudSync.finishDisconnect, { connectionId: row.connectionId });
}


/** A short-lived address the app reads the snapshot from. */
async function baseReadUrl(ctx: QueryCtx, binding: Doc<"cloudBindings">) {
  if (binding.baseBlobKey) {
    const config = blobStoreConfig();
    return config ? blobAddress(config.origin, config.secret, "GET", binding.baseBlobKey, blobReadExpiry(Date.now())) : null;
  }
  return binding.baseStorageId ? ctx.storage.getUrl(binding.baseStorageId) : null;
}

async function wait(ctx: SyncCtx, row: Doc<"cloudBindings">, dueAt: number, patch: Partial<Doc<"cloudBindings">> = {}) {
  await ctx.db.patch(row._id, { ...patch, state: "waiting", dueAt, updatedAt: Date.now() });
  await ctx.scheduler.runAt(dueAt, internal.cloudSync.claim, { bindingId: row._id });
}

export const claim = internalMutation({
  args: { bindingId: v.id("cloudBindings"), manual: v.optional(v.boolean()) },
  handler: async (ctx, { bindingId, manual }) => {
    const row = await ctx.db.get(bindingId);
    if (!row) return { state: "empty" as const };
    const at = Date.now();
    if (row.state === "sending" && at - (row.sentAt ?? 0) < SEND_STALE_MS) return { state: "busy" as const };
    if (row.state === "parked" || row.state === "settled") return { state: row.state };
    if (row.state === "waiting" && row.dueAt > at + 1_000) return { state: "early" as const };
    const quietAt = row.changedAt + idleFor(row);
    if (quietAt > at) {
      await wait(ctx, row, quietAt);
      return { state: "debounced" as const };
    }
    if (!row.pull && !row.push) {
      await settle(ctx, row);
      return { state: "settled" as const };
    }
    const [work, connection] = await Promise.all([ctx.db.get(row.workId), ctx.db.get(row.connectionId)]);
    if (!work || work.status === "deleted" || work.status === "archived" || !connection) {
      await removeBinding(ctx, row);
      return { state: "dropped" as const };
    }
    if (row.lastError === FINAL_PULL && connection.state !== "active") {
      await restAfterTrash(ctx, connection, row);
      return { state: "parked" as const };
    }
    if (row.lastError === LAST_COPY && connection.state !== "active") {
      await cutAfterLastCopy(ctx, row);
      return { state: "dropped" as const };
    }
    if (connection.state !== "active") {
      await park(ctx, row, "CONNECTION_REVOKED");
      return { state: "parked" as const };
    }
    // Files switched off: the link rests, its last edits kept in Spectra, until Files is on again.
    if (abilityStates(connection).files !== "on" && row.lastError !== FINAL_PULL && row.lastError !== LAST_COPY) {
      await park(ctx, row, FILES_OFF);
      return { state: "parked" as const };
    }
    if (!manual && await platformStopped(ctx, "background")) {
      await wait(ctx, row, at + STOPPED_RETRY_MS);
      return { state: "stopped" as const };
    }
    // Overdue because Spectra was down: everyone's turn came at once, so each takes a place in the next while.
    if (!manual && row.state === "waiting" && at - row.dueAt > LATE_MS) {
      await wait(ctx, row, at + Math.floor(Math.random() * LATE_SPREAD_MS));
      return { state: "late" as const };
    }
    // Heavy use only spreads automatic work out: Sync now, a new file's first sync, a restore,
    // a delete's or a cut's last read never wait. A row that waited its turn goes when it comes.
    const automatic = !manual && row.lastError !== FINAL_PULL && row.lastError !== UNTRASH && row.lastError !== LAST_COPY;
    if (automatic && row.lastError !== SYNC_BUDGET) {
      let opensAt = budgetOpensAt(row, at);
      const gap = personGapMs(await connectorSendsThisWeek(ctx, row.accountId, at));
      if (gap) {
        // Each waiting file takes the next place in the line, so nothing starves.
        opensAt = Math.max(opensAt, Math.max(at, connection.paceAt ?? 0) + gap);
        await ctx.db.patch(connection._id, { paceAt: opensAt });
      }
      if (opensAt > at) {
        await wait(ctx, row, opensAt, { lastError: SYNC_BUDGET });
        return { state: "limited" as const };
      }
    }
    await ctx.db.patch(row._id, {
      ...(automatic ? spend(row, at) : {}), state: "sending", sentGeneration: row.generation, sentAt: at, updatedAt: at,
      ...(row.lastError === SYNC_BUDGET ? { lastError: undefined } : {}),
    });
    await addConnectorSend(ctx, row.accountId, at);
    const quiet = at - connection.lastUsedAt > HOUR_MS;
    if (quiet) await ctx.db.patch(connection._id, { lastUsedAt: at });
    // Used again after a quiet spell: a Google channel that lapsed meanwhile comes back.
    if (quiet) await ensureChannel(ctx, connection);
    await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: { kind: "binding", bindingId: row._id, generation: row.generation, provider: row.provider } });
    return { state: "sending" as const };
  },
});

const job = v.union(
  v.object({ kind: v.literal("binding"), bindingId: v.id("cloudBindings"), generation: v.number(),
    provider: v.optional(connectorProvider) }),
  v.object({ kind: v.literal("changes"), connectionId: v.id("cloudConnections"), round: v.optional(v.number()), provider: v.optional(connectorProvider) }),
  v.object({ kind: v.literal("channel"), connectionId: v.id("cloudConnections"), provider: v.optional(connectorProvider) }),
  // Google and Outlook asked to say when the calendars shown move (convex/calendarWatch.ts).
  v.object({ kind: v.literal("calendarWatch"), connectionId: v.id("cloudConnections"), provider: v.optional(connectorProvider) }),
  // Calendars and task lists (convex/calendarLayers.ts): find them, then fetch one layer or every shown one.
  v.object({ kind: v.literal("calendar"), connectionId: v.id("cloudConnections"), provider: v.optional(connectorProvider), layerId: v.optional(v.id("calendarLayers")) }),
  // An email written in Spectra, sent through its account (convex/mail.ts).
  v.object({ kind: v.literal("mailSend"), envelopeId: v.id("emailEnvelopes"), connectionId: v.id("cloudConnections"), provider: v.optional(connectorProvider) }),
  // Received email kept as plain text (convex/mailStore.ts): one read of the provider from where it stopped.
  v.object({
    kind: v.literal("mailStore"),
    connectionId: v.id("cloudConnections"),
    provider: v.optional(connectorProvider),
    round: v.optional(v.number()),
    /** Keep the PAGE emails received before this instant (Mail's list was scrolled), not the new ones. */
    older: v.optional(v.number()),
  }),
  // An outside task marked done (or not) in Spectra, told to its list.
  v.object({
    kind: v.literal("taskDone"), connectionId: v.id("cloudConnections"), provider: v.optional(connectorProvider),
    itemId: v.id("outsideItems"), listId: v.string(), taskId: v.string(), done: v.boolean(),
  }),
  // Where a OneDrive folder brought in before place keys is in its drive (convex/sourcePlaces.ts).
  v.object({ kind: v.literal("place"), sourceMountId: v.id("sourceMounts"), connectionId: v.id("cloudConnections"), itemId: v.string(), provider: v.literal("microsoft") }),
  // The next round of a synced folder's walk, run as the person whose folder it is (sourceMountsShared.ts `sendWalk`).
  v.object({
    kind: v.literal("walk"), sourceMountId: v.id("sourceMounts"), connectionId: v.id("cloudConnections"),
    provider: connectorProvider, clerkId: v.string(),
  }),
  v.object({
    kind: v.literal("revoke"),
    provider: connectorProvider,
    accountId: v.id("accounts"),
    token: v.object({ ciphertext: v.string(), nonce: v.string(), authTag: v.string(), keyVersion: v.number() }),
    channelId: v.optional(v.string()),
    channelResourceId: v.optional(v.string()),
  }),
);

/** Asks the app to do one connector job. Every answer is 200 with `state` or `error`. */
export const send = internalAction({
  args: { job },
  handler: async (ctx, { job: work }) => {
    let outcome: { ok: true; state?: string; messageId?: string } | { ok: false; error: string };
    if (!process.env.SPECTRA_APP_URL?.trim() || !process.env.SPECTRA_COLLAB_BRIDGE_KEY?.trim()) {
      outcome = { ok: false, error: "CONNECTOR_UNCONFIGURED" };
    } else {
      try {
        const response = await postSigned(
          "/api/spectra/connectors/sync",
          work,
          derivedKey("SPECTRA_COLLAB_BRIDGE_KEY", "spectra-connector-sync:v1"),
          "spectra-scheduler",
        );
        const body = (await response.json().catch(() => null)) as { state?: unknown; error?: unknown; messageId?: unknown } | null;
        outcome = typeof body?.error === "string"
          ? { ok: false, error: body.error }
          : body === null && work.kind === "mailSend"
            // No answer at all: the email may have gone. Never sent twice.
            ? { ok: false, error: "SEND_UNCERTAIN" }
            : { ok: true, state: typeof body?.state === "string" ? body.state : undefined, messageId: typeof body?.messageId === "string" ? body.messageId : undefined };
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 300) : "CONNECTOR_SEND_FAILED";
        // A send whose answer was lost may have gone: it is not tried again on its own.
        // One the host turned away never reached the app, so it can be.
        outcome = { ok: false, error: work.kind !== "mailSend" ? message : message.startsWith(APP_UNAVAILABLE) ? `${APP_UNAVAILABLE}: Spectra couldn't send it just then.` : "SEND_UNCERTAIN" };
      }
    }
    if (work.kind === "mailSend") {
      if (outcome.ok) await ctx.runMutation(internal.mail.sendDone, { id: work.envelopeId, providerMessageId: outcome.messageId });
      else await ctx.runMutation(internal.mail.sendFailed, { id: work.envelopeId, code: outcome.error.slice(0, 400) });
    } else if (work.kind === "binding") {
      await ctx.runMutation(internal.cloudSync.finish, {
        bindingId: work.bindingId,
        generation: work.generation,
        ok: outcome.ok,
        error: outcome.ok ? undefined : outcome.error,
      });
    } else if (work.kind === "walk") {
      // Done, or another page is on it, or the round failed and waits: the folder's row says when it goes on.
      // Signed out everywhere: the server can't act for them, so the next Spectra opened goes on.
      if (outcome.ok ? outcome.state !== "done" : !/no active session/.test(outcome.error))
        await ctx.runMutation(internal.sourceMounts.walkOn, { sourceMountId: work.sourceMountId, ...(outcome.ok ? {} : { lost: true }) });
    } else if (!outcome.ok) {
      console.warn(`[connectors] ${work.kind} failed: ${outcome.error}`);
      if (work.kind === "changes") await ctx.runMutation(internal.cloudSync.scanFailed, { connectionId: work.connectionId, code: outcome.error.slice(0, 200) });
      if (work.kind === "calendar") await ctx.runMutation(internal.calendarLayers.syncFailed, { connectionId: work.connectionId, layerId: work.layerId, code: outcome.error.slice(0, 60) });
      if (work.kind === "mailStore") await ctx.runMutation(internal.mailStore.keepFailed, { connectionId: work.connectionId, code: outcome.error.slice(0, 200) });
      if (work.kind === "taskDone") await ctx.runMutation(internal.calendarLayers.taskDoneFailed, { itemId: work.itemId, done: work.done, code: outcome.error.slice(0, 60) });
      // No answer: a computer folder waiting for it goes on without it.
      if (work.kind === "place") await ctx.runMutation(internal.sourcePlaces.placed, { sourceMountId: work.sourceMountId });
    } else if (work.kind === "changes" && outcome.state === "more" && (work.round ?? 0) + 1 < SCAN_ROUNDS) {
      // A long run of Drive changes: the next round starts where this one stopped.
      await ctx.scheduler.runAfter(2_000, internal.cloudSync.send, {
        job: { kind: "changes", connectionId: work.connectionId, round: (work.round ?? 0) + 1, provider: work.provider },
      });
    }
  },
});

export const finish = internalMutation({
  args: { bindingId: v.id("cloudBindings"), generation: v.number(), ok: v.boolean(), error: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.bindingId);
    if (!row || row.state !== "sending" || row.sentGeneration !== args.generation) return { state: "stale" as const };
    const at = Date.now();
    // Whatever came of it, the person's Sync now is answered; what follows is automatic.
    if (row.manual) await ctx.db.patch(row._id, { manual: undefined });
    if (row.lastError === LAST_COPY) {
      // The last read before the person cut the link: the copy is as new as it gets.
      await cutAfterLastCopy(ctx, row);
      return { state: "given-up" as const };
    }
    if (row.lastError === FINAL_PULL) {
      // The last read before a delete at the source: whatever it found is in
      // Spectra now (or the copy from before stands), and the link rests.
      const connection = await ctx.db.get(row.connectionId);
      if (connection) await restAfterTrash(ctx, connection, row);
      else await park(ctx, row, "REMOTE_TRASHED");
      return { state: "parked" as const };
    }
    if (!args.ok) {
      const error = args.error ?? "CONNECTOR_SEND_FAILED";
      // A retry of a restore still takes the file out of the source's trash first.
      const note = row.lastError === UNTRASH && !PARKED_ERRORS.some((code) => error.includes(code)) ? UNTRASH : error;
      if (DROPPED_ERRORS.some((code) => error.includes(code))) {
        await removeBinding(ctx, row);
        return { state: "given-up" as const };
      }
      if (OFFLINE_ERRORS.some((code) => error.includes(code))) {
        if (at - row.changedAt > OFFLINE_PARK_AFTER_MS) {
          await park(ctx, row, error);
          return { state: "parked" as const };
        }
        await wait(ctx, row, at + OFFLINE_RETRY_MS, { lastError: note });
        return { state: "retrying" as const };
      }
      // The provider asked us to wait: its own window, not a try used up.
      const limited = /RATE_LIMITED(?::(\d+))?/.exec(error);
      if (limited) {
        await wait(ctx, row, at + rateLimitDelay(Number(limited[1] ?? 0) * 1_000, row.changedAt, at), { lastError: note });
        return { state: "retrying" as const };
      }
      // Spectra's own server was out: nothing is wrong with this link, so it waits and carries on by itself.
      if (error.startsWith(APP_UNAVAILABLE)) {
        await wait(ctx, row, at + hostRefusedDelay(row.changedAt, at), { lastError: note });
        return { state: "retrying" as const };
      }
      // A Sync now that failed is not one of the automatic tries: the count and backoff stay.
      const next = retryAfterFailure(RETRY_DELAYS_MS, row.attempts, row.manual === true);
      if (PARKED_ERRORS.some((code) => error.includes(code)) || !next) {
        await park(ctx, row, error);
        return { state: "parked" as const };
      }
      await wait(ctx, row, at + next.delay, { attempts: next.attempts, lastError: note });
      return { state: "retrying" as const };
    }
    if (flapping(row, at)) {
      // Content kept turning between the two sides with no end: stop until the person looks.
      await park(ctx, row, FLAPPING);
      await ctx.db.patch(row._id, { flaps: 0, flapAt: undefined, note: "This kept changing on both sides. Sync now to carry on." });
      return { state: "parked" as const };
    }
    if (row.generation === args.generation) {
      await settle(ctx, row);
      return { state: "done" as const };
    }
    // Something changed during the sync: it runs again once quiet.
    await wait(ctx, row, Math.max(at + 1_000, row.changedAt + idleFor(row)), { attempts: 0, lastError: undefined });
    return { state: "continuing" as const };
  },
});

/**
 * How long to wait when the provider says "too many requests": its own window,
 * at least 30 s, and longer the longer this change has been held back (up to
 * 30 min), so a provider that keeps refusing isn't asked twice a minute forever.
 */
export function rateLimitDelay(providerWaitMs: number, changedAt: number, now: number) {
  return Math.max(providerWaitMs, Math.min(30 * 60_000, Math.max(30_000, now - changedAt)));
}

function liveRootRoom(ctx: Pick<QueryCtx, "db">, workId: Id<"spectraArtifacts">) {
  return ctx.db.query("collaborationRooms")
    .withIndex("by_artifact_partition", (q) => q.eq("artifactId", workId).eq("partitionKey", "root"))
    .unique().then((room) => room && ["active", "compacting"].includes(room.status) ? room : null);
}

/** Everything a sync needs about one link, read once. Called by the signed gateway. */
export const context = internalQuery({
  args: { bindingId: v.id("cloudBindings") },
  handler: async (ctx, { bindingId }) => {
    const binding = await ctx.db.get(bindingId);
    if (!binding) return null;
    const [connection, work, live] = await Promise.all([
      ctx.db.get(binding.connectionId),
      ctx.db.get(binding.workId),
      liveRootRoom(ctx, binding.workId),
    ]);
    if (!connection || !work || work.ownerAccountId !== binding.accountId) return null;
    return {
      binding: {
        _id: binding._id, kind: binding.kind, provider: binding.provider, externalId: binding.externalId,
        externalUrl: binding.externalUrl, externalTitle: binding.externalTitle, remoteVersion: binding.remoteVersion,
        pushedVersion: binding.pushedVersion, baseHash: binding.baseHash, pull: binding.pull, push: binding.push,
        check: binding.check === true && !binding.push,
        generation: binding.generation, sentGeneration: binding.sentGeneration, accountId: binding.accountId,
        baseUrl: await baseReadUrl(ctx, binding),
        // Deleted at the source: read it one last time, write nothing.
        // Being cut (Stop syncing, Disconnect): the same last read, then the link goes.
        ...(binding.lastError === FINAL_PULL || binding.lastError === LAST_COPY ? { final: true } : {}),
        // Restored in Spectra: take it out of the source's trash before syncing.
        ...(binding.lastError === UNTRASH ? { untrash: true } : {}),
      },
      connection: {
        _id: connection._id, provider: connection.provider, externalId: connection.externalId, botId: connection.botId,
        state: connection.state, token: connection.token, accountId: connection.accountId,
      },
      work: {
        _id: work._id, blueprintKey: work.blueprintKey, status: work.status, title: work.title, summary: work.summary,
        tags: work.tags, ownerAccountId: work.ownerAccountId, schemaVersion: work.schemaVersion ?? 1,
        updatedAt: work.updatedAt,
        // The stored work is the head until its room has an update; then the room is.
        // A work on a computer has its words there: this is only what seeds a store that has never held it.
        content: live && live.nextSequence > 1 && work.storageHome !== "device" ? undefined : work.content,
        ...(work.storageHome === "device"
          ? { storageHome: work.storageHome, storageStoreId: work.storageStoreId, storageSeeded: work.storageSeeded }
          : {}),
      },
      room: live && work.storageHome !== "device" ? { _id: live._id, nextSequence: live.nextSequence, policyVersion: live.policyVersion } : null,
    };
  },
});

/** A connection's own context, for jobs that are about it rather than one link. */
export const connection = internalQuery({
  args: { connectionId: v.id("cloudConnections") },
  handler: async (ctx, { connectionId }) => {
    const row = await ctx.db.get(connectionId);
    if (!row) return null;
    return {
      _id: row._id, provider: row.provider, externalId: row.externalId, accountId: row.accountId, state: row.state,
      token: row.token, channelId: row.channelId, channelResourceId: row.channelResourceId,
      channelExpiresAt: row.channelExpiresAt, changesPageToken: row.changesPageToken,
      abilities: { calendar: row.abilities?.calendar, tasks: row.abilities?.tasks, mail: row.abilities?.mail },
      email: row.email, scopes: row.scopes,
    };
  },
});

const change = v.union(
  v.object({
    kind: v.literal("room"),
    roomId: v.id("collaborationRooms"),
    nextSequence: v.number(),
    policyVersion: v.number(),
    beforeJson: v.string(),
    afterJson: v.string(),
    baseStateVectorHash: v.string(),
    stateVectorHash: v.string(),
    update: v.bytes(),
    regionIds: v.array(v.string()),
    payloadRef: v.optional(v.string()),
    payloadDigest: v.optional(v.string()),
    byteLength: v.optional(v.number()),
  }),
  v.object({
    kind: v.literal("direct"),
    expectedUpdatedAt: v.number(),
    title: v.string(),
    summary: v.optional(v.string()),
    content: v.any(),
    tags: v.array(v.string()),
  }),
  /** Already applied on the computer that keeps the work, with a version either side there: only what lists show. */
  v.object({
    kind: v.literal("device"),
    title: v.string(),
    summary: v.optional(v.string()),
    tags: v.array(v.string()),
  }),
);

/** How long the first sync of something brought in may take. */
const ARRIVING_MS = 10 * 60_000;

/**
 * A sync's result, in one transaction: the remote's changes into the live
 * work (a checkpoint of Spectra's side first), the new base, the versions
 * that make our own echo recognisable. Only the send that claimed the
 * binding can commit; anything else is stale and its base blob is deleted by
 * the gateway.
 */
export const commit = internalMutation({
  args: {
    bindingId: v.id("cloudBindings"),
    generation: v.number(),
    change: v.optional(change),
    baseStorageId: v.optional(v.id("_storage")),
    baseBlobKey: v.optional(v.string()),
    baseHash: v.optional(v.string()),
    remoteVersion: v.optional(v.string()),
    pushedVersion: v.optional(v.string()),
    externalTitle: v.optional(v.string()),
    externalUrl: v.optional(v.string()),
    note: v.optional(v.string()),
    seed: v.optional(v.boolean()),
    /** A seed whose work doesn't hold what the file does yet: its first sync goes at once. */
    pull: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.bindingId);
    // A seed sets the first base of a link just made; a sync must hold the claim.
    const allowed = row && (args.seed ? !hasBase(row) : row.state === "sending" && row.sentGeneration === args.generation);
    if (!row || !allowed) return { status: "stale" as const };
    const artifact = await withLiveVector(ctx, await ctx.db.get(row.workId));
    if (!artifact || artifact.ownerAccountId !== row.accountId || (artifact.status !== "active" && artifact.status !== "draft"))
      return { status: "stale" as const };
    // Just brought in, its first sync only finishes bringing it: nobody edited it.
    const arriving = artifact.updatedAt < artifact.createdAt && Date.now() - artifact.createdAt < ARRIVING_MS;
    const label = providerLabel(row);
    const operationId = `cloud:${row._id}:${args.generation}`;
    let versionId: Id<"spectraArtifactVersions"> | undefined;
    if (args.change?.kind === "room") {
      const changed = args.change;
      const room = await ctx.db.get(changed.roomId);
      if (!room || room.artifactId !== artifact._id || room.nextSequence !== changed.nextSequence || room.policyVersion !== changed.policyVersion)
        throw new Error("CONNECTOR_HEAD_STALE");
      if (changed.regionIds.length === 0 || changed.regionIds.length > 128) throw new Error("CONNECTOR_CHANGE_INVALID");
      const [beforeHash, afterHash] = await Promise.all([sha256Base64Url(changed.beforeJson), sha256Base64Url(changed.afterJson)]);
      const authority = { accountId: row.accountId, policyVersion: changed.policyVersion };
      const before = await parseGatewayProjection(ctx, changed.beforeJson, beforeHash, artifact, authority, { preserveSummary: true });
      if (!before) throw new Error("CONNECTOR_CHANGE_INVALID");
      const at = Date.now();
      if (room.nextSequence > 1 && (room.lastProjectionSequence ?? 0) < room.nextSequence - 1) {
        // The replayed head becomes the stored work first, so the checkpoint below keeps it.
        await ctx.db.patch(artifact._id, {
          title: before.title, summary: before.summary, tags: before.tags, content: before.content, contentHash: beforeHash,
          textIndex: buildArtifactTextIndex({ title: before.title, summary: before.summary, content: before.content, tags: before.tags }),
        });
        await ctx.db.patch(room._id, { lastProjectionSequence: room.nextSequence - 1, lastProjectionAt: at });
      } else if (room.nextSequence === 1 && artifact.liveStateVectorHash && artifact.liveStateVectorHash !== changed.baseStateVectorHash) {
        await setLiveVector(ctx, artifact._id, changed.baseStateVectorHash);
      }
      await commitHumanCheckpoint(ctx, artifact._id, `Before the changes from ${label}`);
      const appended = await appendRoomUpdate(ctx, {
        artifactId: artifact._id, accountId: row.accountId, actorKind: "human", partitionKey: "root",
        clientId: `cloud:${row._id}`, policyVersion: changed.policyVersion, idempotencyKey: operationId,
        expectedRoomId: room._id, expectedNextSequence: room.nextSequence,
        baseStateVectorHash: changed.baseStateVectorHash, stateVectorHash: changed.stateVectorHash,
        update: changed.update, regionIds: changed.regionIds,
        projectionJson: changed.afterJson, projectionHash: afterHash,
        ...(changed.payloadRef ? { payloadRef: changed.payloadRef, payloadDigest: changed.payloadDigest, byteLength: changed.byteLength } : {}),
      }, { provider: {
        source: "import", kind: "cloud_connector", operationId,
        authorize: async (current) => {
          if (current.actor.accountId !== row.accountId || current.artifact._id !== artifact._id || current.room._id !== room._id)
            throw new Error("CONNECTOR_FORBIDDEN");
        },
        validateProjection: async () => undefined,
      } });
      if (appended.duplicate || !("changeGroupId" in appended) || !appended.changeGroupId) throw new Error("CONNECTOR_RECEIPT_MISSING");
      const history = await commitChangeGroup(ctx, appended.changeGroupId, {
        source: "import", summary: `Changes from ${label}`,
        provenance: { kind: "cloud_connector", provider: row.provider, bindingId: row._id, operationId },
      });
      if (history.status === "committed") versionId = history.versionId;
    } else if (args.change?.kind === "direct") {
      const next = args.change;
      if (artifact.storageHome === "device" || artifact.updatedAt !== next.expectedUpdatedAt || await liveRootRoom(ctx, artifact._id))
        throw new Error("CONNECTOR_HEAD_STALE");
      const before = { title: artifact.title, summary: artifact.summary, content: artifact.content, tags: artifact.tags };
      await ctx.db.patch(artifact._id, {
        title: next.title, summary: next.summary, content: next.content, tags: next.tags,
        textIndex: buildArtifactTextIndex({ title: next.title, summary: next.summary, content: next.content, tags: next.tags }),
        updatedAt: arriving ? unedited(artifact.updatedAt) : Date.now(),
      });
      await syncSourceNodes(ctx, "work", artifact._id, next.title, { edited: !arriving });
      const history = await commitDirectHumanChange(ctx, {
        artifactId: artifact._id, actorAccountId: row.accountId, before, regionIds: ["artifact:structure"],
        summary: `Changes from ${label}`,
        origin: { source: "import", provenance: { kind: "cloud_connector", provider: row.provider, bindingId: row._id, operationId } },
      });
      if (history.status === "committed") versionId = history.versionId;
    } else if (args.change?.kind === "device") {
      if (artifact.storageHome !== "device") throw new Error("CONNECTOR_HEAD_STALE");
      const title = args.change.title.trim().slice(0, 300) || artifact.title;
      await ctx.db.patch(artifact._id, {
        title, textIndex: title,
        ...(args.change.summary !== undefined ? { summary: args.change.summary.slice(0, 800) } : {}),
        tags: args.change.tags.slice(0, 80),
        storageSeeded: true,
        updatedAt: arriving ? unedited(artifact.updatedAt) : Date.now(),
      });
      await syncSourceNodes(ctx, "work", artifact._id, title, { edited: !arriving });
    }
    const newBase = args.baseBlobKey ? { baseBlobKey: args.baseBlobKey, baseStorageId: undefined, baseConvexCopyId: undefined }
      : args.baseStorageId ? { baseStorageId: args.baseStorageId, baseBlobKey: undefined, baseConvexCopyId: undefined } : null;
    // The new snapshot replaces the old one, wherever that was kept.
    if (newBase && (row.baseStorageId !== args.baseStorageId || row.baseBlobKey !== args.baseBlobKey)) await forgetBase(ctx, row);
    const at = Date.now();
    await ctx.db.patch(row._id, {
      // The work's trigger flagged this link for the change that came from it: that is its own echo.
      generation: row.generation, push: row.push, changedAt: row.changedAt,
      ...(newBase ? { ...newBase, baseHash: args.baseHash } : {}),
      ...(args.remoteVersion !== undefined ? { remoteVersion: args.remoteVersion } : {}),
      ...(args.pushedVersion !== undefined ? { pushedVersion: args.pushedVersion } : {}),
      ...(args.externalTitle !== undefined ? { externalTitle: args.externalTitle.slice(0, 300) } : {}),
      ...(args.externalUrl !== undefined ? { externalUrl: args.externalUrl } : {}),
      note: args.note?.slice(0, 500),
      // Which way content moved, for the flap breaker.
      ...(args.change ? turned(row, "pull", at) : args.pushedVersion !== undefined ? turned(row, "push", at) : {}),
      syncedAt: at,
      updatedAt: at,
      ...(args.seed && args.pull ? { state: "waiting" as const, pull: true, generation: row.generation + 1, changedAt: 0, dueAt: at, lastError: undefined } : {}),
    });
    if (args.seed && args.pull) await ctx.scheduler.runAfter(0, internal.cloudSync.claim, { bindingId: row._id, manual: true });
    return { status: "committed" as const, versionId };
  },
});

/** A rotated token (Notion rotates on every refresh), or a connection the provider ended. */
export const storeToken = internalMutation({
  args: {
    connectionId: v.id("cloudConnections"),
    token: v.optional(v.object({ ciphertext: v.string(), nonce: v.string(), authTag: v.string(), keyVersion: v.number() })),
    revoked: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return { status: "missing" as const };
    const at = Date.now();
    if (args.revoked) {
      await ctx.db.patch(connection._id, { state: "revoked", errorCode: args.revoked.slice(0, 120), updatedAt: at });
      return { status: "revoked" as const };
    }
    if (args.token)
      await ctx.db.patch(connection._id, { token: args.token, state: "active", errorCode: undefined, refreshingUntil: undefined, updatedAt: at });
    return { status: "stored" as const };
  },
});

/**
 * Before a sync refreshes a connection's token: another sync may have done it
 * already (its new token comes back), or be doing it now (wait for it). Notion
 * rotates refresh tokens, so two refreshes at once would end the connection.
 */
export const leaseRefresh = internalMutation({
  args: { connectionId: v.id("cloudConnections"), ciphertext: v.string() },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection || connection.state !== "active") return { status: "revoked" as const };
    if (connection.token.ciphertext !== args.ciphertext) return { status: "changed" as const, token: connection.token };
    const at = Date.now();
    if ((connection.refreshingUntil ?? 0) > at) return { status: "busy" as const };
    await ctx.db.patch(connection._id, { refreshingUntil: at + REFRESH_LEASE_MS });
    return { status: "granted" as const };
  },
});

// ---------------------------------------------------------------- Notion

const notionEventArgs = {
  type: v.string(),
  pageId: v.string(),
  parentId: v.optional(v.string()),
  workspaceId: v.string(),
  authors: v.array(v.object({ id: v.string(), type: v.string() })),
};
export type NotionEvent = { type: string; pageId: string; parentId?: string; workspaceId: string; authors: Array<{ id: string; type: string }> };

/** One signed Notion event. Our own bot's edits are dropped before any fetch. */
export const notionEvent = internalMutation({
  args: notionEventArgs,
  handler: (ctx, args) => applyNotionEvent(ctx, args),
});

/** A Notion event, from its own route or from a batch the events Worker gathered. */
export async function applyNotionEvent(ctx: MutationCtx, args: NotionEvent) {
  const pageId = args.pageId.replace(/-/g, "").toLowerCase();
  if (args.type === "page.created") {
    // A new page under one a synced page tree holds: the tree takes it in on its next scan.
    const parentId = args.parentId?.replace(/-/g, "").toLowerCase();
    if (!parentId) return { flagged: 0 };
    const parents = await ctx.db.query("cloudBindings")
      .withIndex("by_provider_external", (q) => q.eq("provider", "notion").eq("externalId", parentId))
      .take(20);
    let marked = 0;
    for (const parent of parents) {
      const connection = await ctx.db.get(parent.connectionId);
      if (!connection || connection.externalId !== args.workspaceId) continue;
      if (await noteNewAtSource(ctx, parent)) marked += 1;
    }
    return { flagged: marked };
  }
  const bindings = await ctx.db.query("cloudBindings")
    .withIndex("by_provider_external", (q) => q.eq("provider", "notion").eq("externalId", pageId))
    .take(20);
  let flagged = 0;
  for (const binding of bindings) {
    const connection = await ctx.db.get(binding.connectionId);
    if (!connection || connection.externalId !== args.workspaceId) continue;
    // Someone away: opening the page asks Notion once whether it moved.
    if (args.type !== "page.deleted" && args.type !== "page.undeleted" && (await accountAway(ctx, connection.accountId, Date.now()))) continue;
    const ours = args.authors.length > 0 && args.authors.every((author) => author.type === "bot" && author.id === connection.botId);
    if (ours) continue;
    if (args.type === "page.deleted") {
      await trashedAtSource(ctx, connection, binding);
      continue;
    }
    if (args.type === "page.undeleted") {
      if (binding.lastError?.startsWith("REMOTE_TRASHED")) await untrashedAtSource(ctx, binding);
      else await flagBinding(ctx, binding, "pull", { trigger: "watch" });
      flagged += 1;
      continue;
    }
    if (args.type === "page.moved" || args.type === "page.locked" || args.type === "page.unlocked") continue;
    await flagBinding(ctx, binding, "pull", { trigger: "watch" });
    flagged += 1;
  }
  return { flagged };
}

// ---------------------------------------------------------------- Google

/** A push-channel ping: something in this person's granted files changed. One scan covers a burst. */
export const googlePing = internalMutation({
  args: { channelId: v.string(), token: v.string(), state: v.string() },
  handler: async (ctx, args) => {
    const connection = await ctx.db.query("cloudConnections").withIndex("by_channel", (q) => q.eq("channelId", args.channelId)).unique();
    if (!connection || String(connection._id) !== args.token || connection.state !== "active") return { status: "unknown" as const };
    if (args.state === "sync") return { status: "ready" as const };
    if (await accountAway(ctx, connection.accountId, Date.now())) return { status: "away" as const };
    // Held: opening a work or Sync now catches up once the stop lifts.
    if (await platformStopped(ctx, "background")) return { status: "stopped" as const };
    const at = Date.now();
    if (connection.changesDueAt && connection.changesDueAt > at - SEND_STALE_MS) return { status: "queued" as const };
    if (!(await scanWanted(ctx, connection, at))) return { status: "idle" as const };
    const delay = nextScanDelay(connection.changesScannedAt, at, SCAN_DELAY_MS, connection.changesFailures);
    await ctx.db.patch(connection._id, { changesDueAt: at + delay, updatedAt: at });
    await ctx.scheduler.runAfter(delay, internal.cloudSync.send, { job: { kind: "changes", connectionId: connection._id, provider: connection.provider } });
    return { status: "scanning" as const };
  },
});

/**
 * A scan that didn't go through: tried again a few times, each later, so a
 * change isn't lost until the file is opened. The gap between scans counts
 * from here too, or every ping would start another failing one. When the
 * provider no longer knows the place in its change list, the scans start from
 * now and every link checks its own file once.
 */
export const scanFailed = internalMutation({
  args: { connectionId: v.id("cloudConnections"), code: v.optional(v.string()) },
  handler: async (ctx, { connectionId, code = "" }) => {
    const connection = await ctx.db.get(connectionId);
    if (!connection) return;
    const at = Date.now();
    const failures = (connection.changesFailures ?? 0) + 1;
    const forgotten = Boolean(connection.changesPageToken) && /^(MICROSOFT_410|GOOGLE_4(00|04|10))\b/.test(code);
    const wait = connection.state !== "active" || /CONNECTION_REVOKED|NO_ACCESS|UNCONFIGURED/.test(code) ? undefined : SCAN_RETRY_MS[failures - 1];
    await ctx.db.patch(connectionId, {
      changesScannedAt: at, changesFailures: failures, changesDueAt: wait === undefined ? undefined : at + wait,
      ...(forgotten ? { changesPageToken: undefined } : {}),
    });
    if (wait !== undefined)
      await ctx.scheduler.runAfter(wait, internal.cloudSync.send, { job: { kind: "changes", connectionId, provider: connection.provider } });
    if (forgotten) {
      if (!returned(connection, at)) await ctx.scheduler.runAfter(0, internal.cloudSync.checkLinks, { connectionId });
      await lookThroughAll(ctx, connection);
    }
  },
});

/** Every link of a connection asks whether its file moved, a page at a time, spaced out. */
export const checkLinks = internalMutation({
  args: { connectionId: v.id("cloudConnections"), cursor: v.optional(v.string()) },
  handler: async (ctx, { connectionId, cursor }) => {
    const page = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connectionId))
      .paginate({ numItems: 50, cursor: cursor ?? null });
    for (const binding of page.page) if (!stickyPark(binding)) await flagBinding(ctx, binding, "pull", { trigger: "open" });
    if (!page.isDone) await ctx.scheduler.runAfter(60_000, internal.cloudSync.checkLinks, { connectionId, cursor: page.continueCursor });
  },
});

/** Nobody was here since the last scan: only the first of what changed is read now, the rest when it is opened. */
const returned = (connection: Pick<Doc<"cloudConnections">, "changesScannedAt">, at: number) => connection.changesScannedAt !== undefined && at - connection.changesScannedAt > AWAY_AFTER_MS;

/** What a scan found: the bound files that changed, minus our own writes. */
export const flagChanges = internalMutation({
  args: {
    connectionId: v.id("cloudConnections"),
    pageToken: v.string(),
    changes: v.array(v.object({
      fileId: v.string(), version: v.optional(v.string()), removed: v.optional(v.boolean()), trashed: v.optional(v.boolean()),
      /** The folder it is in, for something Spectra would bring in: a new one is looked for there. */
      parentId: v.optional(v.string()),
      /** What its bytes are now, where `version` says more than that (Drive's moves with a rename). */
      mark: v.optional(v.string()),
    })),
  },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return { flagged: 0 };
    const most = returned(connection, Date.now()) ? RETURN_PULLS : Infinity;
    await ctx.db.patch(connection._id, { changesPageToken: args.pageToken, changesDueAt: undefined, changesScannedAt: Date.now(), changesFailures: undefined, updatedAt: Date.now() });
    let flagged = 0;
    const unlinked: SourceChange[] = [];
    for (const item of args.changes.slice(0, 500)) {
      const binding = await ctx.db.query("cloudBindings")
        .withIndex("by_connection_external", (q) => q.eq("connectionId", connection._id).eq("externalId", item.fileId))
        .unique();
      if (!binding) {
        if (item.parentId && !item.removed && !item.trashed) unlinked.push(item);
        continue;
      }
      if (item.removed) {
        if (binding.state !== "sending") await park(ctx, binding, "REMOTE_GONE");
        continue;
      }
      if (item.trashed) {
        await trashedAtSource(ctx, connection, binding);
        continue;
      }
      if (binding.lastError?.startsWith("REMOTE_TRASHED")) {
        await untrashedAtSource(ctx, binding);
        flagged += 1;
        continue;
      }
      if (item.version && (item.version === binding.pushedVersion || item.version === binding.remoteVersion)) continue;
      if (flagged >= most) continue;
      await flagBinding(ctx, binding, "pull", { trigger: "watch" });
      flagged += 1;
    }
    // New files and folders inside a synced folder come in at once, with no Spectra open.
    const looking = await followSourceChanges(ctx, connection, unlinked);
    return { flagged, looking };
  },
});

/** A new push channel, after the old one was stopped. */
export const storeChannel = internalMutation({
  args: {
    connectionId: v.id("cloudConnections"),
    channelId: v.string(),
    resourceId: v.string(),
    expiresAt: v.number(),
    pageToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return { status: "missing" as const };
    // The one channels table (03) holds it too; the fields here keep older code paths and the revoke job working.
    await storeChannelRow(ctx, { connection, ability: "files", resource: "drive", channelId: args.channelId,
      resourceId: args.resourceId, expiresAt: args.expiresAt });
    await ctx.db.patch(connection._id, {
      channelId: args.channelId, channelResourceId: args.resourceId, channelExpiresAt: args.expiresAt,
      ...(args.pageToken && !connection.changesPageToken ? { changesPageToken: args.pageToken } : {}),
      updatedAt: Date.now(),
    });
    return { status: "stored" as const };
  },
});

/** Asks for a channel when a Drive or OneDrive connection gets its first link and has none. Notion's webhook is per app. */
export async function ensureChannel(ctx: SyncCtx, connection: Doc<"cloudConnections">) {
  if (connection.provider === "notion" || (connection.channelExpiresAt ?? 0) > Date.now() + HOUR_MS) return;
  await ctx.scheduler.runAfter(0, internal.cloudSync.send, { job: { kind: "channel", connectionId: connection._id, provider: connection.provider } });
}

// ---------------------------------------------------------------- crons

/** Whether sweep has work (heartbeat.ts); never narrower than what it reads. */
export async function cloudSweepDue(ctx: Pick<QueryCtx, "db">, at: number) {
  return Boolean(await ctx.db.query("cloudBindings").withIndex("by_state_due", (q) => q.eq("state", "waiting").lt("dueAt", at - 2 * 60_000)).first() ??
    await ctx.db.query("cloudBindings").withIndex("by_state_due", (q) => q.eq("state", "sending").lt("dueAt", at - SEND_STALE_MS)).first());
}

/** Rows whose wake-up was lost (deploy, failed action) are picked up again. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const at = Date.now();
    const overdue = await ctx.db.query("cloudBindings")
      .withIndex("by_state_due", (q) => q.eq("state", "waiting").lt("dueAt", at - 2 * 60_000))
      .take(50);
    const sending = await ctx.db.query("cloudBindings")
      .withIndex("by_state_due", (q) => q.eq("state", "sending").lt("dueAt", at - SEND_STALE_MS))
      .take(50);
    let woken = 0;
    for (const row of [...overdue, ...sending.filter((row) => at - (row.sentAt ?? 0) >= SEND_STALE_MS)]) {
      await ctx.scheduler.runAfter(woken * 500, internal.cloudSync.claim, { bindingId: row._id });
      woken += 1;
    }
    return { woken };
  },
});

/**
 * Daily: renews Google channels that end soon for people who are
 * around (the channel of someone away just lapses, and opening Spectra makes
 * it again), and removes links to pages gone for good.
 */
export const daily = internalMutation({
  // `at`: the run's own time, so every page reads the same range (a cursor is only good for the range it came from).
  // `parkedAfter`: where the look at resting links goes on.
  args: { cursor: v.optional(v.string()), at: v.optional(v.number()), parkedAfter: v.optional(v.number()) },
  handler: async (ctx, { cursor, at: startedAt, parkedAfter }) => {
    const at = startedAt ?? Date.now();
    if (await platformStopped(ctx, "background")) return { renewed: 0, removed: 0 };
    if (parkedAfter !== undefined) return { renewed: 0, removed: await dropLostLinks(ctx, at, parkedAfter) };
    // Channels that end soon or ended this week. One that lapsed longer ago
    // comes back when its connection is used again (see `claim`). A page at a
    // time, so idle connections can't crowd out the ones in use.
    const page = await ctx.db.query("cloudConnections")
      .withIndex("by_provider_channel_expiry", (q) =>
        q.eq("provider", "google").gt("channelExpiresAt", at - CHANNEL_USED_WITHIN_MS).lt("channelExpiresAt", at + CHANNEL_RENEW_AHEAD_MS))
      .paginate({ numItems: 200, cursor: cursor ?? null });
    let renewed = 0;
    for (const connection of page.page) {
      if (connection.state !== "active" || (await accountAway(ctx, connection.accountId, at))) continue;
      // Channels in the channels table are renewed every 6 hours by providerChannels.renew.
      if (await ctx.db.query("providerChannels").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).first()) continue;
      const bound = await ctx.db.query("cloudBindings").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).first();
      if (!bound) continue;
      await ctx.scheduler.runAfter(renewed * 2_000, internal.cloudSync.send, { job: { kind: "channel", connectionId: connection._id } });
      renewed += 1;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(renewed * 2_000 + 1_000, internal.cloudSync.daily, { cursor: page.continueCursor, at });
    return { renewed, removed: cursor ? 0 : await dropLostLinks(ctx, at, 0) };
  },
});

/** Links whose source is gone for good, or out of reach for 30 days, go; the artifact stays as a copy. */
async function dropLostLinks(ctx: MutationCtx, at: number, after: number) {
  const parked = await ctx.db.query("cloudBindings")
    .withIndex("by_state_due", (q) => q.eq("state", "parked").gt("dueAt", after).lt("dueAt", at - REMOTE_GONE_KEEP_MS))
    .take(200);
  // Links resting for other reasons stay in this range for good: go past them.
  if (parked.length === 200) await ctx.scheduler.runAfter(1_000, internal.cloudSync.daily, { at, parkedAfter: parked.at(-1)!.dueAt });
  let removed = 0;
  const copied = new Map<Id<"cloudConnections">, { accountId: Id<"accounts">; provider: Doc<"cloudBindings">["provider"]; count: number }>();
  for (const row of parked) {
    // Gone for good, or in the source's trash longer than Spectra's Trash keeps the artifact.
    const gone = row.lastError?.includes("REMOTE_GONE") || row.lastError?.startsWith("REMOTE_TRASHED");
    // No access for 30 days: the artifact stays as a copy of what Spectra last had.
    const noAccess = LOST_ACCESS_ERRORS.some((code) => row.lastError?.startsWith(code));
    if (!gone && !noAccess) continue;
    await removeBinding(ctx, row);
    removed += 1;
    if (!noAccess) continue;
    const seen = copied.get(row.connectionId) ?? { accountId: row.accountId, provider: row.provider, count: 0 };
    copied.set(row.connectionId, { ...seen, count: seen.count + 1 });
  }
  for (const [connectionId, { accountId, provider, count }] of copied) {
    const place = provider === "notion" ? "Notion" : provider === "microsoft" ? "OneDrive" : "Google";
    await raiseNeedsYou(ctx, accountId, `copied:${connectionId}`, {
      kind: "reconnect",
      title: count === 1 ? `1 synced file from ${place} became a copy` : `${count} synced files from ${place} became copies`,
      detail: `Spectra couldn't reach ${place} for 30 days, so they stopped syncing. Everything is still in Spectra.`,
      actions: [{ label: "Got it", to: "settle", settle: "keep-held" }, { label: "Reconnect", to: "connections" }],
    });
  }
  return removed;
}
