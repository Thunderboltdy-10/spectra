import { v } from "convex/values";
import { liveVectorOf } from "./artifactLiveState";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalQuery, query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { adoptContent } from "./artifactContent";
import { evaluateArtifactWriteAuthority } from "./authorityShared";
import { requireDevice } from "./bridgeAuth";
import {
  editsStillArriving,
  findOwnedWorks,
  heldBy,
  moveKey,
  moveOf,
  movableToDevice,
  planMove,
  rootRoom,
  settleOnDevice,
  settleOnline,
  stopAwaitingWork,
  whyStaysOnline,
} from "./deviceMovesShared";
import { backUpChoice, backupBytes, backupUploadAddress, backupUrl, handOversFor, pruneBackupsSoon } from "./deviceWorks";
import { othersCanOpen } from "./placeMembers";
import { staysAsItIs } from "./placeOnlineShared";
import { contentDependencyValidator } from "./durableContentDependencies";
import { requireSpectraActor } from "./spectraShared";
import { isDurableContentRef } from "../shared/durable-content";

/*
 * Moving someone's works to the side they chose. The Bridge does it, so it goes
 * on with every page closed; a page does it only for a Bridge too old to, or
 * for the few works too large to pass through one call. A work is only let go
 * of on one side once the other holds it, so a move can stop anywhere.
 */

/** A work edited this recently is let be: moving would restart it under whoever is writing. */
const JUST_EDITED_MS = 2 * 60_000;
const COUNT_UP_TO = 500;
/** The key of works made online while their computer was away, which follow no change of choice. */
const AWAITING = "awaiting";
/** The key of works that go online because they are in a shared place, whatever the choice is. */
const SHARED = "shared";
/** Works looked at in one pass; the Bridge asks again for the rest. */
const SHARED_AT_ONCE = 50;

/** Where the move stands, for the page that shows it. */
export const current = query({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    const row = await moveOf(ctx, actor._id);
    if (!row) return null;
    return {
      key: moveKey(row),
      to: row.to,
      storeId: row.storeId ?? null,
      startsAt: row.startsAt,
      state: row.state,
      total: row.total ?? null,
      moved: row.moved,
      stayed: row.stayed,
      left: row.left,
      later: row.later ?? 0,
      updatedAt: row.updatedAt,
    };
  },
});

/** Moves what is on the other side now: from a choice made before moves followed it, or works left behind. */
export const start = mutation({
  args: { storeId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const account = await ctx.db.get(actor._id);
    const to = account?.workStorage === "cloud" ? ("cloud" as const) : ("device" as const);
    await planMove(ctx, actor._id, to, { storeId: args.storeId?.slice(0, 120), now: true });
    return null;
  },
});

/** A page moving works itself says how far it is. False: the choice changed, so it stops. */
export const report = mutation({
  args: {
    key: v.string(),
    total: v.optional(v.number()),
    moved: v.number(),
    stayed: v.number(),
    done: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const row = await moveOf(ctx, actor._id);
    if (!row || moveKey(row) !== args.key) return false;
    await ctx.db.patch(row._id, {
      state: args.done ? "done" : "moving",
      ...(args.total === undefined ? {} : { total: args.total }),
      moved: args.moved,
      stayed: args.stayed,
      left: 0,
      later: 0,
      updatedAt: Date.now(),
    });
    return true;
  },
});

/* ---- What a Bridge calls ---- */

const deviceArgs = { credential: v.string(), storeId: v.string(), key: v.string() };

/** The move this Bridge is on, if it is still the one asked for and this computer's to do. */
async function liveMove(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"accounts">,
  key: string,
  storeId: string,
  to?: "device" | "cloud",
) {
  const row = await moveOf(ctx, accountId);
  if (!row || moveKey(row) !== key || (to && row.to !== to)) return null;
  if (row.to === "device" && row.storeId && row.storeId !== storeId) return null;
  return row;
}

export const begin = mutation({
  args: deviceArgs,
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const row = await liveMove(ctx, device.accountId, args.key, args.storeId);
    if (!row) return { go: false, waitMs: 0, total: 0 };
    const waitMs = row.startsAt - Date.now();
    if (waitMs > 0) return { go: false, waitMs, total: 0 };
    const match = row.to === "cloud" ? heldBy(args.storeId) : movableToDevice;
    const total = (await findOwnedWorks(ctx, device.accountId, match, COUNT_UP_TO)).length;
    // A computer with nothing to send doesn't disturb what another is reporting.
    if (row.to === "device" || total)
      await ctx.db.patch(row._id, {
        state: "moving",
        // Chosen away from any computer: the first to answer keeps them.
        ...(row.to === "device" && !row.storeId ? { storeId: args.storeId } : {}),
        total,
        moved: 0,
        stayed: 0,
        left: 0,
        later: 0,
        updatedAt: Date.now(),
      });
    return { go: true, waitMs: 0, total };
  },
});

export const page = query({
  args: { ...deviceArgs, skip: v.array(v.string()) },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const row = await liveMove(ctx, device.accountId, args.key, args.storeId);
    if (!row) return { stop: true, ids: [] };
    const skip = new Set(args.skip.slice(0, 1_000));
    const match = row.to === "cloud" ? heldBy(args.storeId) : movableToDevice;
    const ids = await findOwnedWorks(ctx, device.accountId, (placement, id) => !skip.has(id) && match(placement), 50, 1_500);
    return { stop: false, ids };
  },
});

/** A pass is over: for good, or until works that are open now are left alone. */
export const finish = mutation({
  args: { ...deviceArgs, stayed: v.number(), left: v.number(), later: v.number() },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const row = await liveMove(ctx, device.accountId, args.key, args.storeId);
    // Nothing of this computer's was in it, so what another reported stands.
    if (!row || (row.state === "done" && !args.stayed && !args.left && !args.later)) return true;
    const { stayed, left, later } = args;
    await ctx.db.patch(row._id, { state: later ? "moving" : "done", stayed, left, later, updatedAt: Date.now() });
    return true;
  },
});

/** Made online while this computer was away. With several computers, only those known to be this one's. */
export const awaitingHere = query({
  args: { credential: v.string(), storeId: v.string() },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    if ((await ctx.db.get(device.accountId))?.workStorage === "cloud") return [];
    const devices = await ctx.db
      .query("bridgeDevices")
      .withIndex("by_account_state", (q) => q.eq("accountId", device.accountId).eq("state", "active"))
      .take(2);
    const rows = await ctx.db
      .query("deviceWorksAwaiting")
      .withIndex("by_account", (q) => q.eq("accountId", device.accountId))
      .take(50);
    return rows
      .filter((row) => (row.storeId ? row.storeId === args.storeId : devices.length === 1))
      .map((row) => row.artifactId);
  },
});

type DeviceWorkArgs = { credential: string; storeId: string; key: string; artifactId: string };

/** The artifact a Bridge may move under this key, or why it goes no further. */
async function forDevice(ctx: QueryCtx | MutationCtx, args: DeviceWorkArgs, to: "device" | "cloud") {
  const { device, actor } = await requireDevice(ctx, args.credential);
  if (args.key === AWAITING) {
    if (to !== "device" || (await ctx.db.get(device.accountId))?.workStorage === "cloud") return { result: "stop" as const };
  } else if (args.key === SHARED ? to !== "cloud" : !(await liveMove(ctx, device.accountId, args.key, args.storeId, to))) return { result: "stop" as const };
  const id = ctx.db.normalizeId("spectraArtifacts", args.artifactId);
  const artifact = id ? await ctx.db.get(id) : null;
  if (!artifact || artifact.status === "deleted" || artifact.ownerAccountId !== device.accountId) return { result: "gone" as const };
  const access = await evaluateArtifactWriteAuthority(ctx, actor, artifact._id);
  if (!access.allowed || !access.capabilities.includes("modify")) return { result: "stays" as const };
  // Kept private or taken out since it was noticed: it stays on the computer.
  if (args.key === SHARED && artifact.storageHome === "device" && !(await othersCanOpen(ctx, artifact))) return { result: "stays" as const };
  return { result: "ok" as const, artifact, device, actor };
}

/** Everything that says the artifact is still the one that was read. */
async function headOf(ctx: QueryCtx | MutationCtx, artifact: Doc<"spectraArtifacts">) {
  const room = await rootRoom(ctx, artifact._id);
  const head = JSON.stringify([
    artifact.storageEpoch ?? 0,
    (await liveVectorOf(ctx, artifact)) ?? null,
    artifact.title,
    artifact.updatedAt,
    room?._id ?? null,
    room?.nextSequence ?? 0,
  ]);
  return { room, head };
}

export const takeSource = internalQuery({
  args: { ...deviceArgs, artifactId: v.string() },
  handler: async (ctx, args) => {
    const found = await forDevice(ctx, args, "device");
    if (found.result !== "ok") return { result: found.result };
    const { artifact } = found;
    if (artifact.storageHome === "device") return { result: "gone" as const };
    if (await whyStaysOnline(ctx, artifact)) return { result: "stays" as const };
    const { room, head } = await headOf(ctx, artifact);
    const live = room && room.status !== "closed" && room.nextSequence > 1;
    if (editsStillArriving(room) || (live && Date.now() - room.updatedAt < JUST_EDITED_MS)) return { result: "later" as const };
    let payload: { storageId?: Id<"_storage">; blobKey?: string; digest: string; byteLength: number; path: "content" | "value" } | null = null;
    if (isDurableContentRef(artifact.content)) {
      const ref = artifact.content.spectraContentRef;
      const rowId = ctx.db.normalizeId("collaborationDurablePayloads", ref.payloadRef);
      const row = rowId ? await ctx.db.get(rowId) : null;
      if (!row || row.artifactId !== artifact._id || row.kind !== "projection" || row.status !== "active" || row.digest !== ref.digest)
        return { result: "left" as const };
      payload = { storageId: row.storageId, blobKey: row.blobKey, digest: ref.digest, byteLength: ref.byteLength, path: ref.path };
    }
    return {
      result: "ok" as const,
      head,
      payload,
      blueprintKey: artifact.blueprintKey,
      title: artifact.title,
      summary: artifact.summary,
      tags: artifact.tags,
      schemaVersion: artifact.schemaVersion,
      content: payload ? null : artifact.content,
    };
  },
});

async function counted(ctx: MutationCtx, accountId: Id<"accounts">) {
  const row = await moveOf(ctx, accountId);
  if (row) await ctx.db.patch(row._id, { moved: row.moved + 1, updatedAt: Date.now() });
}

/** This computer holds the words; the copy here goes, unless they changed while they travelled. */
export const took = mutation({
  args: { ...deviceArgs, artifactId: v.string(), head: v.string() },
  handler: async (ctx, args) => {
    const found = await forDevice(ctx, args, "device");
    if (found.result !== "ok") return { result: found.result };
    const { artifact, device } = found;
    // Already settled: the answer to an earlier call never arrived.
    if (artifact.storageHome === "device")
      return { result: artifact.storageStoreId === args.storeId ? ("moved" as const) : ("gone" as const) };
    if (await whyStaysOnline(ctx, artifact)) return { result: "stays" as const };
    const { room, head } = await headOf(ctx, artifact);
    if (head !== args.head || editsStillArriving(room)) return { result: "later" as const };
    await settleOnDevice(ctx, artifact, args.storeId);
    if (args.key !== AWAITING) await counted(ctx, device.accountId);
    return { result: "moved" as const };
  },
});

/** Made online while its computer was away, and staying there (shared meanwhile, gone). */
export const stopAwaiting = mutation({
  args: { credential: v.string(), artifactId: v.string() },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const id = ctx.db.normalizeId("spectraArtifacts", args.artifactId);
    if (id) await stopAwaitingWork(ctx, id, device.accountId);
    return true;
  },
});

/** Kept on this computer and in a shared place: it sends them online, with every page closed. */
export const sharedHere = query({
  args: { credential: v.string(), storeId: v.string(), skip: v.array(v.string()) },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const skip = new Set(args.skip.slice(0, 1_000));
    const rows = await ctx.db
      .query("deviceWorksShared")
      .withIndex("by_account_store", (q) => q.eq("accountId", device.accountId).eq("storeId", args.storeId))
      .take(SHARED_AT_ONCE + skip.size);
    return rows.map((row) => String(row.artifactId)).filter((id) => !skip.has(id)).slice(0, SHARED_AT_ONCE);
  },
});

/** Made a moment ago, its first words may still be on their way to the computer. */
const FIRST_WORDS_MS = 60 * 60_000;

/** Looked at and staying on its computer: no longer shared, or not really there. False: look again later. */
export const stopShared = mutation({
  args: { credential: v.string(), artifactId: v.string() },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const id = ctx.db.normalizeId("spectraArtifacts", args.artifactId);
    const artifact = id && (await ctx.db.get(id));
    if (artifact?.ownerAccountId !== device.accountId) return true;
    if (artifact.storageHome === "device" && !artifact.storageSeeded && Date.now() - artifact.createdAt < FIRST_WORDS_MS && (await othersCanOpen(ctx, artifact))) return false;
    await staysAsItIs(ctx, artifact._id);
    return true;
  },
});

async function bringable(ctx: QueryCtx | MutationCtx, args: DeviceWorkArgs) {
  const found = await forDevice(ctx, args, "cloud");
  if (found.result !== "ok") return found;
  // Already online: the answer never arrived, and this computer may let go of it.
  if (found.artifact.storageHome !== "device") return { result: "moved" as const };
  return found.artifact.storageStoreId === args.storeId ? found : { result: "gone" as const };
}

export const bringTarget = internalQuery({
  args: { ...deviceArgs, artifactId: v.string() },
  handler: async (ctx, args) => {
    const found = await bringable(ctx, args);
    return found.result === "ok" ? { result: found.result, blueprintKey: found.artifact.blueprintKey } : { result: found.result };
  },
});

export const broughtUp = internalMutation({
  args: {
    ...deviceArgs,
    artifactId: v.string(),
    title: v.string(),
    summary: v.optional(v.string()),
    tags: v.array(v.string()),
    schemaVersion: v.number(),
    textIndex: v.string(),
    content: v.optional(v.any()),
    payload: v.optional(
      v.object({
        storageId: v.optional(v.id("_storage")),
        /** Kept in R2: the blob Worker's receipt. */
        receipt: v.optional(v.string()),
        digest: v.string(),
        byteLength: v.number(),
        dependencies: contentDependencyValidator,
      }),
    ),
  },
  handler: async (ctx, args) => {
    const found = await bringable(ctx, args);
    if (found.result !== "ok") return { result: found.result };
    const { artifact, device, actor } = found;
    let content: unknown = args.content;
    if (args.payload) {
      const policy = await ctx.db
        .query("resourcePolicies")
        .withIndex("by_resource", (q) => q.eq("resourceType", "artifact").eq("resourceId", artifact._id))
        .unique();
      const { digest, byteLength } = args.payload;
      const stored = await adoptContent(ctx, actor, {
        artifactId: artifact._id,
        policyVersion: policy?.version ?? 0,
        ...args.payload,
      });
      content = {
        spectraContentRef: {
          version: 1,
          artifactId: artifact._id,
          payloadRef: stored.payloadRef,
          digest,
          byteLength,
          path: "value",
          dependencies: stored.dependencies,
        },
      };
    }
    await settleOnline(ctx, artifact, { ...args, content });
    if (args.key !== SHARED) await counted(ctx, device.accountId);
    return { result: "moved" as const };
  },
});

/* ---- Backups, with every page closed ---- */

const FULL_EVERY_MS = 7 * 24 * 60 * 60_000;

/**
 * What this computer should do about its backup: make one now or not, where its
 * last edits to works another computer took over should go, and the edits
 * others left for it.
 */
export const backupPlan = query({
  args: {
    credential: v.string(),
    storeId: v.string(),
    changed: v.array(v.string()),
    /** Newer Bridges: the newest of the other computers' backups they took in (0 for none yet). */
    peersSince: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const account = await ctx.db.get(device.accountId);
    const left = (await handOversFor(ctx, device.accountId, args.storeId)).reverse();
    const handOvers = await Promise.all(
      left.map(async (row) => ({ id: String(row._id), url: await backupUrl(ctx, row) })),
    );
    if (!backUpChoice(account?.workStorage)) return { due: false, full: false, handOverTo: [], handOvers, peers: [] };
    const peers = args.peersSince === undefined ? [] : await peerBackups(ctx, device.accountId, args.storeId, args.peersSince);
    const recent = await ctx.db
      .query("deviceBackups")
      .withIndex("by_account_store", (q) => q.eq("accountId", device.accountId).eq("storeId", args.storeId))
      .order("desc")
      .take(15);
    const handOverTo = new Set<string>();
    for (const value of args.changed.slice(0, 200)) {
      const id = ctx.db.normalizeId("spectraArtifacts", value);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.ownerAccountId !== device.accountId || row.status === "deleted" || row.storageHome !== "device") continue;
      if (row.storageStoreId && row.storageStoreId !== args.storeId) handOverTo.add(row.storageStoreId);
    }
    const now = Date.now();
    const every = (account?.workBackupEveryHours ?? 24) * 60 * 60_000;
    return {
      due: handOverTo.size > 0 || now - (recent[0]?.createdAt ?? 0) >= every,
      full: now - (recent.find((row) => row.full)?.createdAt ?? 0) >= FULL_EVERY_MS,
      handOverTo: [...handOverTo].slice(0, 8),
      handOvers,
      peers,
    };
  },
});

/**
 * The other computers' backups this one hasn't taken in, oldest first and a
 * few at a time. The first time, only each one's newest full backup: what
 * came before it is in it.
 */
async function peerBackups(ctx: QueryCtx, accountId: Id<"accounts">, storeId: string, since: number) {
  type Peer = { url: string | null; at: number };
  const ofRows = (rows: Doc<"deviceBackups">[]) =>
    Promise.all(rows.map(async (row): Promise<Peer> => ({ url: await backupUrl(ctx, row), at: row.createdAt })));
  if (since > 0) {
    const newer = await ctx.db
      .query("deviceBackups")
      .withIndex("by_account", (q) => q.eq("accountId", accountId).gt("createdAt", since))
      .take(40);
    const others = newer.filter((row) => row.storeId !== storeId);
    const peers = await ofRows(others.slice(0, 4));
    // All of these were read: the cursor passes this computer's own backups too.
    const last = newer[newer.length - 1];
    if (others.length <= 4 && last) peers.push({ url: null, at: last.createdAt });
    return peers;
  }
  const rows = [...new Map(
        (await ctx.db
          .query("deviceBackups")
          .withIndex("by_account", (q) => q.eq("accountId", accountId))
          .order("desc")
          .take(40))
          .filter((row) => row.storeId !== storeId && row.full)
          .map((row) => [row.storeId, row] as const)
          .reverse(),
      ).values()].sort((left, right) => left.createdAt - right.createdAt).slice(0, 4);
  // Nothing from another computer yet: the cursor still moves, so the next asks start from here.
  if (!rows.length) return [{ url: null, at: Date.now() }];
  return ofRows(rows);
}

export const backupUpload = mutation({
  args: {
    credential: v.string(),
    /** Newer computers read the blob Worker's receipt; older ones get Convex storage. */
    blobs: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    return backupUploadAddress(ctx, device.accountId, args.blobs);
  },
});

export const recordBackup = mutation({
  args: {
    credential: v.string(),
    storeId: v.string(),
    storageId: v.optional(v.id("_storage")),
    /** Newer computers: the blob Worker's receipt for the bytes. */
    receipt: v.optional(v.string()),
    bytes: v.number(),
    works: v.number(),
    full: v.boolean(),
    handOverTo: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const now = Date.now();
    const computerName = device.name?.trim().slice(0, 80);
    const handOverTo = args.handOverTo.filter((storeId) => storeId && storeId !== args.storeId).slice(0, 8);
    await ctx.db.insert("deviceBackups", {
      accountId: device.accountId,
      storeId: args.storeId,
      ...(await backupBytes(ctx, device.accountId, args)),
      works: args.works,
      full: args.full,
      createdAt: now,
      ...(computerName ? { computerName } : {}),
      ...(handOverTo.length ? { handOverTo } : {}),
    });
    await pruneBackupsSoon(ctx, device.accountId, args.storeId);
    return { at: now };
  },
});
