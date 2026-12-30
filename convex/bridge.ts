import { v } from "convex/values";
import { bridgeHold } from "./bridgeGate";
import { addBridgeCalls, liftUploads, uploadsHeld } from "./costCanary";
import { activeDevice, digest } from "./bridgeAuth";
import { internalMutation, mutation, query } from "./functions";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getAuthenticatedActor, getOptionalAuthenticatedActor } from "./identityShared";
import { z } from "zod";
import { mountFolderChain, twinMounts } from "./bridgePlacement";
import { createFolderNode, findNodesForSource, findPrimaryNode, trashNode } from "./orgTreeShared";
import type { SyncPolicyValues } from "../shared/sync-policy";
import { syncOperationForBridgeWrite } from "./bridgeWriteOperations";
import { CATCH_UP_EVERY_MS, catchUpFiles } from "./fileCatchUp";
import { parkedOutbox, retryParked, sendNow } from "./nativeOutbox";
import { loadArtifactAuthority } from "./authorityShared";
import { isOneNoteFormat } from "../shared/native-formats";
import { BRIDGE_WRITE_EXPIRES_MS } from "../shared/replica-truth";
import { spendManualSync } from "./manualSyncs";
import { readPrograms, vReportedProgram } from "./devicePrograms";

const REVOCATION_BATCH_DELAY_MS = 100;
const REVOCATION_STEPS = [
  { kind: "replica", state: "current", limit: 100 },
  { kind: "replica", state: "ahead", limit: 100 },
  { kind: "replica", state: "behind", limit: 100 },
  { kind: "replica", state: "diverged", limit: 100 },
  { kind: "replica", state: "pending", limit: 100 },
  { kind: "replica", state: "error", limit: 100 },
  { kind: "mount", state: "active", limit: 100 },
  { kind: "mount", state: "detached", limit: 100 },
  { kind: "write", state: "pending", limit: 10 },
  { kind: "write", state: "claimed", limit: 10 },
  { kind: "structure", state: "approval-required", limit: 25 },
  { kind: "structure", state: "pending", limit: 25 },
  { kind: "structure", state: "claimed", limit: 25 },
] as const;

const originSchema = z.string().url().refine((value) => {
  const url = new URL(value); return url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
}, "Origin must be HTTPS or localhost");

function randomSecret() { return `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll("-", ""); }

async function failRevokedWrite(
  ctx: MutationCtx,
  request: Doc<"bridgeWriteRequests">,
  now: number,
) {
  await ctx.db.patch(request._id, {
    state: "failed",
    errorCode: "device-revoked",
    errorMessage: "The target Bridge device was revoked.",
    claimedAt: undefined,
    retryAt: undefined,
    updatedAt: now,
  });
  const operation = await syncOperationForBridgeWrite(ctx, request);
  if (operation) {
    await ctx.db.patch(operation._id, {
      state: "failed",
      errorCode: "device-revoked",
      updatedAt: now,
    });
  }

  const transitions = await ctx.db.query("storageStrategyTransitions")
    .withIndex("by_work_created", (q) => q.eq("workId", request.workId))
    .order("desc")
    .take(20);
  const transition = transitions.find((candidate) =>
    candidate.state === "pending" &&
    String((candidate.after as { materializationRequestId?: string } | undefined)?.materializationRequestId ?? "") === String(request._id),
  );
  if (!transition) return;
  const before = transition.before as { hadItemPolicy?: boolean; policy?: SyncPolicyValues };
  const policy = await ctx.db.query("syncPolicies")
    .withIndex("by_account_scope", (q) =>
      q.eq("accountId", transition.accountId)
        .eq("scopeKind", "item")
        .eq("scopeId", String(transition.workId)),
    )
    .unique();
  if (policy && before.hadItemPolicy && before.policy) {
    await ctx.db.patch(policy._id, { ...before.policy, updatedAt: now });
  } else if (policy) {
    await ctx.db.delete(policy._id);
  }
  await ctx.db.patch(transition._id, {
    state: "failed",
    errorCode: "device-revoked",
    updatedAt: now,
  });
}

export const requestPairing = mutation({
  args: { browserOrigin: v.string() },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx); if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const browserOrigin = originSchema.parse(args.browserOrigin); const challenge = randomSecret();
    const shortCode = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
    await ctx.db.insert("bridgePairingChallenges", { accountId: actor.accountId, challengeHash: await digest(challenge), shortCode, browserOrigin, expiresAt: Date.now() + 10 * 60_000 });
    return { challenge, shortCode, expiresAt: Date.now() + 10 * 60_000 };
  },
});

export const confirmPairing = mutation({
  args: { challenge: v.string(), shortCode: v.string(), installationId: v.string(), deviceName: v.string(), platform: v.string(), appVersion: v.string(), protocolVersion: v.string() },
  handler: async (ctx, args) => {
    const challengeHash = await digest(z.string().min(32).max(256).parse(args.challenge));
    const row = await ctx.db.query("bridgePairingChallenges").withIndex("by_challenge_hash", (q) => q.eq("challengeHash", challengeHash)).unique();
    if (!row || row.expiresAt <= Date.now() || row.consumedAt || row.shortCode !== args.shortCode) throw new Error("PAIRING_CHALLENGE_INVALID");
    const credential = randomSecret(); const now = Date.now();
    const installationId = z.string().uuid().parse(args.installationId);
    const values = { installationId, name: z.string().trim().min(1).max(80).parse(args.deviceName), platform: z.string().trim().min(1).max(40).parse(args.platform), credentialHash: await digest(credential), protocolVersion: z.string().regex(/^\d+\.\d+$/).parse(args.protocolVersion), appVersion: z.string().trim().min(1).max(40).parse(args.appVersion), pairedAt: now, lastSeenAt: now, state: "active" as const };
    const existingDevice = await ctx.db.query("bridgeDevices")
      .withIndex("by_account_installation", (q) => q.eq("accountId", row.accountId).eq("installationId", installationId))
      .unique();
    const deviceId = existingDevice?._id ?? await ctx.db.insert("bridgeDevices", { accountId: row.accountId, ...values });
    if (existingDevice) await ctx.db.patch(existingDevice._id, values);
    // A reinstalled Bridge pairs as another installation. The same computer's
    // other records (same name and platform) are retired, so this computer
    // never also shows as another one that went offline.
    const sameComputer = await ctx.db.query("bridgeDevices")
      .withIndex("by_account_state", (q) => q.eq("accountId", row.accountId).eq("state", "active"))
      .collect();
    for (const device of sameComputer) {
      if (device._id !== deviceId && device.name === values.name && device.platform === values.platform)
        await retireDevice(ctx, device._id, now);
    }
    await ctx.db.patch(row._id, { confirmedAt: now, consumedAt: now });
    const account = await ctx.db.get(row.accountId);
    return { deviceId, deviceCredential: credential, browserOrigin: row.browserOrigin, accountId: row.accountId, accountName: account?.name };
  },
});

export const resumePairing = mutation({
  args: { credential: v.string(), challenge: v.string(), shortCode: v.string(), installationId: v.string(), deviceName: v.string(), platform: v.string(), appVersion: v.string(), protocolVersion: v.string() },
  handler: async (ctx, args) => {
    const challengeHash = await digest(z.string().min(32).max(256).parse(args.challenge));
    const credentialHash = await digest(z.string().min(32).max(256).parse(args.credential));
    const [row, device] = await Promise.all([
      ctx.db.query("bridgePairingChallenges").withIndex("by_challenge_hash", (q) => q.eq("challengeHash", challengeHash)).unique(),
      ctx.db.query("bridgeDevices").withIndex("by_credential_hash", (q) => q.eq("credentialHash", credentialHash)).unique(),
    ]);
    if (!row || row.expiresAt <= Date.now() || row.consumedAt || row.shortCode !== args.shortCode) throw new Error("PAIRING_CHALLENGE_INVALID");
    const installationId = z.string().uuid().parse(args.installationId);
    if (!device || device.state !== "active" || device.accountId !== row.accountId || (device.installationId && device.installationId !== installationId)) throw new Error("BRIDGE_CREDENTIAL_INVALID");
    const now = Date.now();
    await ctx.db.patch(device._id, {
      name: z.string().trim().min(1).max(80).parse(args.deviceName),
      installationId,
      platform: z.string().trim().min(1).max(40).parse(args.platform),
      protocolVersion: z.string().regex(/^\d+\.\d+$/).parse(args.protocolVersion),
      appVersion: z.string().trim().min(1).max(40).parse(args.appVersion),
      lastSeenAt: now,
    });
    await ctx.db.patch(row._id, { confirmedAt: now, consumedAt: now });
    const account = await ctx.db.get(device.accountId);
    return { deviceId: device._id, browserOrigin: row.browserOrigin, accountId: device.accountId, accountName: account?.name };
  },
});

/**
 * A paired Bridge reports its health every 15 minutes or when it changes. This
 * keeps "last seen" honest and lets the Devices page on another device say
 * whether that computer is paused or has a problem.
 */
/** An unchanged health report is skipped when the computer was seen this
 * recently: the next report (every 15 minutes) still lands inside the 20-minute
 * window that shows it online. */
export const REPORT_SKIP_WITHIN_MS = 2 * 60_000;

function sameReport(
  before: Doc<"bridgeDevices">["health"] | undefined,
  after: NonNullable<Doc<"bridgeDevices">["health"]>,
) {
  return Boolean(before) && before!.paused === after.paused && before!.folders === after.folders &&
    before!.problem === after.problem && before!.problemFolder === after.problemFolder &&
    before!.lastSyncAt === after.lastSyncAt;
}

export const reportHealth = mutation({
  args: {
    credential: v.string(),
    paused: v.boolean(),
    folders: v.number(),
    problem: v.optional(v.string()),
    problemFolder: v.optional(v.string()),
    lastSyncAt: v.optional(v.number()),
    appVersion: v.string(),
    /** Calls this computer made since its last report (Spectra for desktop 0.2.5 and later). */
    calls: v.optional(v.number()),
    /** Files it moved in that time, and its most-called functions (Spectra for desktop 0.3.0 and later). */
    work: v.optional(v.number()),
    callsByPath: v.optional(v.array(v.object({ path: v.string(), calls: v.number() }))),
    providers: v.optional(v.array(v.object({
      key: v.literal("onenote"),
      available: v.boolean(),
      reason: v.optional(v.string()),
    }))),
    programs: v.optional(v.array(vReportedProgram)),
  },
  handler: async (ctx, args) => {
    const device = await activeDevice(ctx, args.credential);
    if (!device) throw new Error("BRIDGE_CREDENTIAL_INVALID");
    const now = Date.now();
    const programs = args.programs && readPrograms(args.programs);
    const health = {
      paused: args.paused,
      folders: z.number().int().min(0).max(10_000).parse(args.folders),
      problem: z.string().regex(/^[a-z][a-z-]{0,59}$/).optional().parse(args.problem),
      problemFolder: z.string().trim().min(1).max(255).optional().parse(args.problemFolder),
      lastSyncAt: z.number().int().min(0).max(now + 60_000).optional().parse(args.lastSyncAt),
      reportedAt: now,
    };
    const providers = args.providers?.slice(0, 4).map((provider) => ({
      key: provider.key,
      available: provider.available,
      reason: z.string().regex(/^[a-z][a-z-]{0,59}$/).optional().parse(provider.reason),
    }));
    const catchUp = !args.paused && now - (device.filesCaughtUpAt ?? 0) >= CATCH_UP_EVERY_MS;
    const appVersion = z.string().trim().min(1).max(40).parse(args.appVersion);
    // A report that changes nothing, from a computer a sync call saw moments
    // ago, is not written: each write re-runs every Devices page that lists it.
    const unchanged = !catchUp && appVersion === device.appVersion &&
      sameReport(device.health, health) && (!providers || JSON.stringify(providers) === JSON.stringify(device.providers ?? [])) &&
      (!programs || JSON.stringify(programs) === JSON.stringify(device.programs ?? []));
    if (!unchanged || now - (device.lastSeenAt ?? 0) >= REPORT_SKIP_WITHIN_MS)
      await ctx.db.patch(device._id, {
        lastSeenAt: now,
        appVersion,
        health,
        ...(providers ? { providers } : {}),
        ...(programs ? { programs } : {}),
        ...(catchUp ? { filesCaughtUpAt: now } : {}),
      });
    if (args.calls !== undefined) await addBridgeCalls(ctx, device, args.calls, now, { work: args.work, byPath: args.callsByPath });
    if (catchUp) await catchUpFiles(ctx, device._id);
    // Syncing resumed: what waited while it was paused goes now.
    else if (device.health?.paused && !args.paused) await retryParked(ctx, device, 25);
    return String(device.accountId);
  },
});

export const devices = query({ args: {}, handler: async (ctx) => {
  const actor = await getAuthenticatedActor(ctx);
  if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
  const devices = await ctx.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active")).take(50);
  const holds = await Promise.all(devices.map((device) => bridgeHold(ctx, device)));
  // Whether Spectra holds that computer's syncing, so Devices can say why it waits.
  return devices.map(({ credentialHash: _credentialHash, ...device }, index) => ({ ...device, hold: holds[index] ?? null }));
} });

/** Whether the account has connected Bridge on any computer, so its browsers may look for it. */
export const hasDevice = query({ args: {}, handler: async (ctx) => {
  const actor = await getOptionalAuthenticatedActor(ctx);
  if (!actor) return false;
  const device = await ctx.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active")).first();
  return device !== null;
} });

/** The local relay must prove this exact paired device belongs to its caller. */
export const localRelayAccount = query({
  args: { deviceId: v.id("bridgeDevices") },
  handler: async (ctx, { deviceId }) => {
    const actor = await getOptionalAuthenticatedActor(ctx);
    if (!actor) return null;
    const device = await ctx.db.get(deviceId);
    return device?.state === "active" && device.accountId === actor.accountId ? String(actor.accountId) : null;
  },
});

export const overview = query({ args: {}, handler: async (ctx) => {
  const actor = await getOptionalAuthenticatedActor(ctx);
  if (!actor) return null;
  const devices = await ctx.db.query("bridgeDevices").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active")).take(50);
  const mounts = await ctx.db.query("bridgeMounts").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId)).filter((q) => q.neq(q.field("state"), "revoked")).take(200);
  const now = Date.now();
  const holds = await Promise.all(devices.map(async (device) =>
    (await bridgeHold(ctx, device)) ?? ((await uploadsHeld(ctx, device._id, now)) ? ("uploads" as const) : null)));
  return { devices: devices.map(({ credentialHash: _credentialHash, ...device }, index) => ({ ...device, hold: holds[index] ?? null })), mounts };
} });

/** Files read per folder and state. */
const BACKLOG_PER_STATE = 60;
/** Folders read; a person's files chosen one by one are folders of one. */
const BACKLOG_MOUNTS = 40;

/**
 * What each synced folder still has to move, both ways, file by file: work
 * changed in Spectra and not yet written to the computer, files changed on the
 * computer and not yet in Spectra, and the ones that need a person (changed on
 * both sides, or a write that failed).
 *
 * `stage` says what is true of it now: "moving" (being sent or written),
 * "waiting" (queued, with why and until when), or "opened" (nothing is queued;
 * it is taken up the next time it is opened). `at` is its last sign of life, so
 * the page can tell a move still going from one that stopped. OneNote pages are listed without
 * what they say until someone opens them, so only those being read count.
 */
export const syncBacklog = query({ args: {}, handler: async (ctx) => {
  const actor = await getOptionalAuthenticatedActor(ctx);
  if (!actor) return null;
  const mounts = await ctx.db.query("bridgeMounts")
    .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
    .take(BACKLOG_MOUNTS);
  type Direction = "toComputer" | "toSpectra" | "conflict" | "problem";
  type Row = {
    grantId: string; workId: string; path: string; direction: Direction;
    stage: "moving" | "waiting" | "opened"; why?: string; at: number; retryAt?: number;
  };
  const read = async (mount: Doc<"bridgeMounts">, replica: Doc<"workReplicas">, direction: Direction): Promise<Row | null> => {
    const row = { grantId: mount.grantId, workId: String(replica.workId), path: replica.relativePath ?? "", direction, at: replica.updatedAt };
    if (direction === "conflict" || direction === "problem") return { ...row, stage: "waiting", why: replica.errorCode };
    if (direction === "toSpectra" && !replica.payloadRef)
      // Its bytes are still on the way up; a Bridge that stopped says so itself.
      return { ...row, stage: "moving", why: "upload" };
    if (direction === "toComputer") {
      const [claimed, pending] = await Promise.all((["claimed", "pending"] as const).map((state) =>
        ctx.db.query("bridgeWriteRequests")
          .withIndex("by_replica_state", (q) => q.eq("replicaId", replica._id).eq("state", state))
          .order("desc").first()));
      if (claimed) return { ...row, stage: "moving", at: claimed.claimedAt ?? claimed.updatedAt };
      if (pending) return { ...row, stage: "waiting", why: pending.errorCode ?? "queued", at: pending.createdAt, retryAt: pending.retryAt };
    }
    const queued = await ctx.db.query("nativeOutbox").withIndex("by_work", (q) => q.eq("workId", replica.workId)).first();
    if (!queued || queued.state === "settled") return { ...row, stage: "opened" };
    if (queued.state === "sending") return { ...row, stage: "moving", at: queued.sentAt ?? queued.updatedAt };
    return { ...row, stage: "waiting", why: queued.attempts > 0 ? "retry" : "settling", at: queued.changedAt, retryAt: queued.dueAt };
  };
  const directions: Array<[Doc<"workReplicas">["state"], Direction]> = [
    ["diverged", "conflict"], ["error", "problem"], ["pending", "toComputer"], ["behind", "toComputer"], ["ahead", "toSpectra"],
  ];
  const rows = await Promise.all(mounts.flatMap((mount) => directions.map(async ([state, direction]) => {
    if (mount.provider === "onenote" && state === "ahead") return [];
    const replicas = await ctx.db.query("workReplicas")
      .withIndex("by_mount_state", (q) => q.eq("mountId", mount._id).eq("state", state))
      .take(BACKLOG_PER_STATE);
    return Promise.all(replicas.filter((replica) => replica.kind === "local").map((replica) => read(mount, replica, direction)));
  })));
  const notebooks = new Map(mounts.filter((mount) => mount.provider === "onenote").map((mount) => [String(mount._id), mount]));
  const reading: Row[] = [];
  for (const deviceId of new Set([...notebooks.values()].map((mount) => mount.deviceId))) {
    const asked = await ctx.db.query("workReplicas")
      .withIndex("by_device_export", (q) => q.eq("deviceId", deviceId).gt("exportRequestedAt", 0))
      .take(20);
    for (const replica of asked) {
      const mount = replica.mountId && notebooks.get(String(replica.mountId));
      if (!mount) continue;
      reading.push({
        grantId: mount.grantId, workId: String(replica.workId), path: replica.relativePath ?? "", direction: "toSpectra",
        stage: "moving", at: replica.exportRequestedAt ?? replica.updatedAt,
      });
    }
  }
  const listed = rows.flat().filter((row): row is Row => row !== null);
  // Owed to a file that looks in step: OneNote pages above all, whose copy never says it is behind.
  const named = new Set(listed.map((row) => row.workId));
  const byId = new Map(mounts.map((mount) => [String(mount._id), mount]));
  const owed: Row[] = [];
  for (const parked of await parkedOutbox(ctx, actor.accountId, 40)) {
    if (named.has(String(parked.workId))) continue;
    const local = (await ctx.db.query("workReplicas")
      .withIndex("by_work_kind_account", (q) => q.eq("workId", parked.workId).eq("kind", "local").eq("accountId", actor.accountId))
      .take(5)).find((replica) => replica.state !== "unavailable" && replica.mountId && byId.has(String(replica.mountId)));
    if (!local) continue;
    owed.push({
      grantId: byId.get(String(local.mountId))!.grantId, workId: String(parked.workId), path: local.relativePath ?? "",
      direction: "toComputer", stage: "waiting", why: parked.lastError?.includes("NATIVE_WRITES_DISABLED") ? "writes-off" : "parked", at: parked.changedAt,
    });
  }
  return { files: [...listed, ...owed, ...reading] };
} });

/**
 * Someone asked for a file, or everything, to be brought in step now: what
 * waits for its next try goes at once, and what was given up is taken up again.
 * Files the Bridge has to look at are its own to retry, through it.
 */
const SYNC_NOW_GAP_MS = 15_000;
const HELD_RELEASED_AT_ONCE = 50;

/** Writes waiting for "Sync now" (manual timing, a backoff after Office held the file) go now. */
async function releaseHeldWrites(ctx: MutationCtx, deviceId: Id<"bridgeDevices">, now: number) {
  const held = await ctx.db
    .query("bridgeWriteRequests")
    .withIndex("by_device_state_retry", (q) => q.eq("deviceId", deviceId).eq("state", "pending").gt("retryAt", now))
    .take(HELD_RELEASED_AT_ONCE);
  for (const request of held)
    await ctx.db.patch(request._id, { retryAt: now, expiresAt: Math.max(request.expiresAt ?? 0, now + BRIDGE_WRITE_EXPIRES_MS), updatedAt: now });
  // Moves and renames waiting for their next try go with them.
  const moves = await ctx.db
    .query("bridgeFsRequests")
    .withIndex("by_device_state_retry", (q) => q.eq("deviceId", deviceId).eq("state", "pending").gt("retryAt", now))
    .take(HELD_RELEASED_AT_ONCE);
  for (const move of moves) await ctx.db.patch(move._id, { retryAt: now, updatedAt: now });
  return held.length;
}

export const syncNow = mutation({
  args: { workId: v.optional(v.id("spectraArtifacts")) },
  handler: async (ctx, { workId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const now = Date.now();
    if (!workId) {
      const devices = await ctx.db.query("bridgeDevices")
        .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
        .take(10);
      // Asked again within moments: the last pass is still on its way.
      if (devices.some((device) => now - (device.syncNowAt ?? 0) < SYNC_NOW_GAP_MS)) return { sent: 0, throttled: true };
      if (devices.length) await spendManualSync(ctx, actor.accountId, "computer_all", now);
      let sent = 0;
      for (const device of devices) {
        await ctx.db.patch(device._id, { syncNowAt: now });
        // Sync now is the person asking: a computer past its day's uploads sends the rest today.
        await liftUploads(ctx, device._id, now);
        sent += await releaseHeldWrites(ctx, device._id, now);
        sent += await catchUpFiles(ctx, device._id, "manual");
      }
      return { sent };
    }
    const work = await loadArtifactAuthority(ctx, workId);
    if (!work || work.lifecycle === "deleted" || work.ownerAccountId !== actor.accountId) throw new Error("WORK_NOT_FOUND");
    const locals = await ctx.db.query("workReplicas")
      .withIndex("by_work_kind_account", (q) => q.eq("workId", workId).eq("kind", "local").eq("accountId", actor.accountId))
      .take(10);
    // OneNote pages are read again from OneNote, which counts on its own.
    const reachable = locals.filter((local) => local.state !== "unavailable");
    if (reachable.length)
      await spendManualSync(ctx, actor.accountId, reachable.some((local) => isOneNoteFormat(local.nativeFormat)) ? "onenote" : "computer", now);
    for (const local of locals) {
      if (local.state === "unavailable") continue;
      const waiting = await ctx.db.query("bridgeWriteRequests")
        .withIndex("by_replica_state", (q) => q.eq("replicaId", local._id).eq("state", "pending"))
        .take(5);
      for (const request of waiting)
        if ((request.retryAt ?? 0) > now)
          await ctx.db.patch(request._id, { retryAt: now, expiresAt: Math.max(request.expiresAt ?? 0, now + BRIDGE_WRITE_EXPIRES_MS), updatedAt: now });
      if (isOneNoteFormat(local.nativeFormat) && local.deviceId && now - (local.exportRequestedAt ?? 0) >= SYNC_NOW_GAP_MS)
        await ctx.db.patch(local._id, { exportRequestedAt: now });
    }
    if (locals.length) await sendNow(ctx, workId);
    return { sent: locals.length ? 1 : 0 };
  },
});

/**
 * The Devices hub's cloud side in one read: where each synced folder or file
 * stands in the Library (and the workspace it is in, if any), new files
 * waiting to be brought in, grouped by folder, and moves made in Spectra
 * waiting for a yes before the computer does the same. Bounded: 100 folders,
 * 50 waiting files per folder, 25 moves.
 */
export const hub = query({ args: {}, handler: async (ctx) => {
  const actor = await getOptionalAuthenticatedActor(ctx);
  if (!actor) return null;
  const mounts = await ctx.db.query("bridgeMounts")
    .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
    .take(100);
  const workspaceTitles = new Map<string, { title: string; color?: string } | null>();
  const workspaceOf = async (id: Id<"spectraWorkspaces"> | undefined) => {
    if (!id) return null;
    const key = String(id);
    if (!workspaceTitles.has(key)) {
      const workspace = await ctx.db.get(id);
      workspaceTitles.set(key, workspace ? { title: workspace.title, color: workspace.color } : null);
    }
    return workspaceTitles.get(key) ?? null;
  };
  const places = [];
  const discovery = [];
  for (const mount of mounts) {
    let node: Doc<"orgNodes"> | null = null;
    if (!mount.selectedFile && mount.rootOrgNodeId) node = await ctx.db.get(mount.rootOrgNodeId);
    else if (mount.selectedFile) {
      node = await placedFile(ctx, mount, mount.selectedFile);
    }
    if (node && node.deletedAt === undefined) {
      const parent = node.parentId ? await ctx.db.get(node.parentId) : null;
      places.push({
        grantId: mount.grantId,
        nodeId: node._id,
        name: node.name,
        parentId: node.parentId,
        parentName: parent && parent.deletedAt === undefined ? parent.name : null,
        workspace: await workspaceOf(node.workspaceContextId),
      });
    }
    const pending = await ctx.db.query("syncDiscoveryRequests")
      .withIndex("by_mount_state", (q) => q.eq("mountId", mount._id).eq("state", "pending"))
      .take(50);
    if (pending.length)
      discovery.push({
        grantId: mount.grantId,
        label: mount.rootLabel,
        count: pending.length,
        requestIds: pending.map((request) => request._id),
        sample: pending.slice(0, 4).map((request) => request.relativePath.split("/").pop() || request.relativePath),
      });
  }
  const grantOfMount = new Map(mounts.map((mount) => [String(mount._id), mount.grantId]));
  const moves = await ctx.db.query("bridgeFsRequests")
    .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "approval-required"))
    .take(25);
  return {
    places,
    discovery,
    moves: moves.map((request) => ({
      id: request._id,
      grantId: grantOfMount.get(String(request.mountId)) ?? null,
      kind: request.kind,
      source: request.sourceRelativePath,
      target: request.targetRelativePath ?? null,
      at: request.createdAt,
    })),
  };
} });

/**
 * Where a synced file stands in the Library. A path can have an older copy too
 * (deleted and made again, or moved away and back), so the one that is there
 * and filed answers for it.
 */
async function placedFile(ctx: QueryCtx, mount: Doc<"bridgeMounts">, relativePath: string) {
  const copies = await ctx.db.query("workReplicas")
    .withIndex("by_device_mount_path", (q) => q.eq("deviceId", mount.deviceId).eq("mountId", mount._id).eq("relativePath", relativePath))
    .order("desc")
    .take(5);
  for (const replica of copies.sort((a, b) => Number(a.state === "unavailable") - Number(b.state === "unavailable"))) {
    const node = await findPrimaryNode(ctx, mount.accountId, "work", String(replica.workId));
    if (node && node.deletedAt === undefined) return node;
  }
  return null;
}

/** The Library folder standing for a folder inside a synced one, once any of its files is here. */
async function placedFolder(ctx: QueryCtx, mount: Doc<"bridgeMounts">, relativePath: string) {
  if (mount.selectedFile || !mount.rootOrgNodeId) return null;
  const segments = relativePath.replaceAll("\\", "/").split("/").filter(Boolean).slice(0, 12);
  const { nodeIds, whole } = await mountFolderChain(ctx, mount.accountId, { _id: mount._id, rootOrgNodeId: mount.rootOrgNodeId }, segments);
  const node = whole ? await ctx.db.get(nodeIds[nodeIds.length - 1]!) : null;
  return node?.kind === "folder" && node.deletedAt === undefined ? node : null;
}

/**
 * Where files from this account's computers stand in the Library. An empty
 * path asks for the synced folder itself. A file still arriving has no answer
 * yet, so it reads as null.
 */
export const syncedNodes = query({
  args: { items: v.array(v.object({ grantId: v.string(), relativePath: v.string() })) },
  handler: async (ctx, args) => {
    const actor = await getOptionalAuthenticatedActor(ctx);
    if (!actor) return [];
    const mounts = await ctx.db.query("bridgeMounts")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
      .take(100);
    const byGrant = new Map(mounts.map((mount) => [mount.grantId, mount]));
    return Promise.all(args.items.slice(0, 100).map(async ({ grantId, relativePath }) => {
      const mount = byGrant.get(grantId);
      if (!mount) return null;
      if (!relativePath) {
        const root = !mount.selectedFile && mount.rootOrgNodeId ? await ctx.db.get(mount.rootOrgNodeId) : null;
        if (!root || root.deletedAt !== undefined) return null;
        // The folder an account already brought in, or another computer: this one joined it.
        const shared = (await ctx.db.query("sourceMounts").withIndex("by_root_node", (q) => q.eq("rootNodeId", root._id)).first())
          ?? (await ctx.db.query("syncedFolders").withIndex("by_node", (q) => q.eq("nodeId", root._id)).first())
          ?? mounts.find((other) => other._id !== mount._id && other.rootOrgNodeId === root._id);
        return { grantId, relativePath, nodeId: root._id, name: root.name, loose: !root.parentId, ...(shared ? { shared: true as const } : {}) };
      }
      const node = (await placedFile(ctx, mount, relativePath)) ?? (await placedFolder(ctx, mount, relativePath));
      return node
        ? { grantId, relativePath, nodeId: node._id, name: node.name, kind: node.kind, loose: !node.parentId, ...(node.kind === "work" && node.sourceId ? { workId: node.sourceId } : {}) }
        : null;
    }));
  },
});

/**
 * What Bridge is moving right now, as it stands in the Library: the row a file
 * already has, or the folders a file still arriving will be filed under. Files
 * in one folder share its lookups.
 */
export const movingFiles = query({
  args: { items: v.array(v.object({ grantId: v.string(), relativePath: v.string() })) },
  handler: async (ctx, args) => {
    const actor = await getOptionalAuthenticatedActor(ctx);
    if (!actor) return [];
    const mounts = await ctx.db.query("bridgeMounts")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
      .take(100);
    const byGrant = new Map(mounts.map((mount) => [mount.grantId, mount]));
    const places = new Map<string, Promise<Id<"orgNodes">[]>>();
    const placesOf = (mount: Doc<"bridgeMounts">, dir: string) => {
      const key = `${mount._id}:${dir}`;
      const known = places.get(key);
      if (known) return known;
      const found = (async () => {
        if (mount.selectedFile || !mount.rootOrgNodeId) return [];
        const root = await ctx.db.get(mount.rootOrgNodeId);
        if (!root || root.deletedAt !== undefined) return [];
        const parts = dir.split("/").filter(Boolean).slice(0, 12);
        return (await mountFolderChain(ctx, actor.accountId, { _id: mount._id, rootOrgNodeId: root._id }, parts)).nodeIds;
      })();
      places.set(key, found);
      return found;
    };
    return Promise.all(args.items.slice(0, 24).map(async ({ grantId, relativePath }) => {
      const mount = byGrant.get(grantId);
      if (!mount || !relativePath) return null;
      const node = await placedFile(ctx, mount, relativePath);
      if (node) return { nodeId: node._id, placeIds: [] };
      const parts = relativePath.replaceAll("\\", "/").split("/");
      return { nodeId: null, placeIds: await placesOf(mount, parts.slice(0, -1).join("/")) };
    }));
  },
});

export const activeMounts = query({
  args: {},
  handler: async (ctx) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const mounts = await ctx.db.query("bridgeMounts")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
      .take(50);
    const active: ((typeof mounts)[number] & { deviceName: string })[] = [];
    for (const mount of mounts) {
      const device = await ctx.db.get(mount.deviceId);
      if (device?.state === "active") active.push({ ...mount, deviceName: device.name });
    }
    return active;
  },
});

export const registerMount = mutation({
  args: { deviceId: v.id("bridgeDevices"), rootLabel: v.string(), grantId: v.string(), rootKey: v.string(), fileCount: v.number(), doubleSyncRisk: v.boolean() },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx); if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED"); const device = await ctx.db.get(args.deviceId);
    if (!device || device.accountId !== actor.accountId || device.state !== "active") throw new Error("BRIDGE_DEVICE_INVALID");
    const values = z.object({ rootLabel: z.string().trim().min(1).max(120), grantId: z.string().regex(/^grant_[a-f0-9]+$/), rootKey: z.string().regex(/^[a-f0-9]{64}$/), fileCount: z.number().int().min(0).max(10_000_000) }).parse(args);
    const byRootKey = await ctx.db.query("bridgeMounts").withIndex("by_device_root_key", (q) => q.eq("deviceId", args.deviceId).eq("rootKey", values.rootKey)).unique();
    const legacy = byRootKey ? [] : (await ctx.db.query("bridgeMounts").withIndex("by_device_state", (q) => q.eq("deviceId", args.deviceId).eq("state", "active")).take(500)).filter((mount) => mount.rootLabel === values.rootLabel && !mount.rootKey);
    const existing = byRootKey ?? (legacy.length === 1 ? legacy[0] : null) ?? await ctx.db.query("bridgeMounts").withIndex("by_device_grant", (q) => q.eq("deviceId", args.deviceId).eq("grantId", values.grantId)).unique(); const now = Date.now();
    if (existing) { await ctx.db.patch(existing._id, { rootLabel: values.rootLabel, grantId: values.grantId, rootKey: values.rootKey, fileCount: values.fileCount, doubleSyncRisk: args.doubleSyncRisk, state: "active", lastScanAt: now, updatedAt: now }); return existing._id; }
    const rootNode = await createFolderNode(ctx, { accountId: actor.accountId, schoolId: actor.schoolId, name: values.rootLabel, fromSource: true });
    return ctx.db.insert("bridgeMounts", { accountId: actor.accountId, deviceId: args.deviceId, rootLabel: values.rootLabel, grantId: values.grantId, rootKey: values.rootKey, rootOrgNodeId: rootNode._id, state: "active", fileCount: values.fileCount, doubleSyncRisk: args.doubleSyncRisk, lastScanAt: now, createdAt: now, updatedAt: now });
  },
});

export const sweepRevokedDevice = internalMutation({
  args: {
    deviceId: v.id("bridgeDevices"),
    step: v.number(),
  },
  handler: async (ctx, args) => {
    const device = await ctx.db.get(args.deviceId);
    if (!device || device.state !== "revoked") return { done: true, processed: 0 };
    if (!Number.isInteger(args.step) || args.step < 0)
      throw new Error("BRIDGE_REVOCATION_STEP_INVALID");

    const step = REVOCATION_STEPS[args.step];
    if (!step) return { done: true, processed: 0 };
    const now = Date.now();
    let processed = 0;

    if (step.kind === "replica") {
      const replicas = await ctx.db
        .query("workReplicas")
        .withIndex("by_device_state", (q) =>
          q.eq("deviceId", args.deviceId).eq("state", step.state),
        )
        .take(step.limit);
      for (const replica of replicas) {
        await ctx.db.patch(replica._id, {
          state: "unavailable",
          unavailableReason: "device-revoked",
          updatedAt: now,
        });
      }
      processed = replicas.length;
    } else if (step.kind === "mount") {
      const mounts = await ctx.db
        .query("bridgeMounts")
        .withIndex("by_device_state", (q) =>
          q.eq("deviceId", args.deviceId).eq("state", step.state),
        )
        .take(step.limit);
      for (const mount of mounts) {
        await ctx.db.patch(mount._id, { state: "revoked", updatedAt: now });
      }
      processed = mounts.length;
    } else if (step.kind === "write") {
      const requests = await ctx.db
        .query("bridgeWriteRequests")
        .withIndex("by_device_state", (q) =>
          q.eq("deviceId", args.deviceId).eq("state", step.state),
        )
        .take(step.limit);
      for (const request of requests) {
        await failRevokedWrite(ctx, request, now);
      }
      processed = requests.length;
    } else {
      const requests = await ctx.db
        .query("bridgeFsRequests")
        .withIndex("by_device_state", (q) =>
          q.eq("deviceId", args.deviceId).eq("state", step.state),
        )
        .take(step.limit);
      for (const request of requests) {
        await ctx.db.patch(request._id, {
          state: "failed",
          errorCode: "device-revoked",
          errorMessage: "The target Bridge device was revoked.",
          claimedAt: undefined,
          updatedAt: now,
        });
      }
      processed = requests.length;
    }

    const nextStep = processed === step.limit ? args.step : args.step + 1;
    if (nextStep < REVOCATION_STEPS.length) {
      await ctx.scheduler.runAfter(
        REVOCATION_BATCH_DELAY_MS,
        internal.bridge.sweepRevokedDevice,
        { deviceId: args.deviceId, step: nextStep },
      );
    }
    return {
      done: nextStep >= REVOCATION_STEPS.length,
      nextStep,
      processed,
    };
  },
});

/** What this computer brought into Spectra goes to the Trash, where it can still be restored. */
async function trashDeviceFiles(ctx: MutationCtx, accountId: Id<"accounts">, deviceId: Id<"bridgeDevices">) {
  const mounts = await ctx.db.query("bridgeMounts")
    .withIndex("by_device_state", (q) => q.eq("deviceId", deviceId).eq("state", "active"))
    .take(200);
  for (const mount of mounts) {
    if (!mount.selectedFile && mount.rootOrgNodeId) {
      const rootOrgNodeId = mount.rootOrgNodeId;
      // A folder shared with another computer (the same OneDrive folder) stays for that one.
      const shared = (await twinMounts(ctx, accountId, mount)).some((twin) => twin.rootOrgNodeId === rootOrgNodeId);
      if (shared) continue;
      const root = await ctx.db.get(rootOrgNodeId);
      if (root && root.accountId === accountId) await trashNode(ctx, root);
      continue;
    }
    // Single files share General, so only their own works go.
    const replicas = await ctx.db.query("workReplicas")
      .withIndex("by_device_mount_path", (q) => q.eq("deviceId", deviceId).eq("mountId", mount._id))
      .take(50);
    for (const replica of replicas) {
      for (const node of await findNodesForSource(ctx, "work", String(replica.workId))) {
        if (node.accountId === accountId) await trashNode(ctx, node);
      }
    }
  }
}

/**
 * Revokes a device: its credential stops working at once and its folders,
 * replicas and queued requests are swept in batches.
 */
async function retireDevice(ctx: MutationCtx, deviceId: Id<"bridgeDevices">, now: number) {
  await ctx.db.patch(deviceId, {
    state: "revoked",
    credentialHash: `revoked:${crypto.randomUUID()}`,
    payloadUploadCursor: undefined,
    lastSeenAt: now,
  });
  await ctx.scheduler.runAfter(
    REVOCATION_BATCH_DELAY_MS,
    internal.bridge.sweepRevokedDevice,
    { deviceId, step: 0 },
  );
}

/**
 * Bridge was disconnected on its own computer: Spectra forgets that computer
 * as if it were removed on the Devices page, so it never stays listed as
 * connected. Its files stay in Spectra. Proven by the device's own key.
 */
export const disconnectSelf = mutation({
  args: { credential: v.string() },
  handler: async (ctx, args) => {
    const device = await activeDevice(ctx, args.credential);
    if (!device) return { disconnected: false };
    await retireDevice(ctx, device._id, Date.now());
    return { disconnected: true };
  },
});

export const revokeDevice = mutation({
  args: { deviceId: v.id("bridgeDevices"), removeFiles: v.optional(v.boolean()) },
  handler: async (ctx, { deviceId, removeFiles }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const device = await ctx.db.get(deviceId);
    if (!device || device.accountId !== actor.accountId)
      throw new Error("BRIDGE_DEVICE_INVALID");
    if (device.state === "revoked")
      return { deviceId, cleanupQueued: false, alreadyRevoked: true };
    if (removeFiles) await trashDeviceFiles(ctx, actor.accountId, deviceId);
    await retireDevice(ctx, deviceId, Date.now());
    return { deviceId, cleanupQueued: true, alreadyRevoked: false };
  },
});
