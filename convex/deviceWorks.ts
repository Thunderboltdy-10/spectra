import { unedited } from "../shared/work-edit";
import { workStorageLockedUntil } from "../shared/work-storage-lock";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { blobReceiptUnder, blobUploadAddress, bytesReadUrl, forgetBlob } from "./blobStore";
import { deleteStorageIfNoOtherBinding, requireFreshUpload } from "./durableStorageBindings";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { query } from "./functions";
import { internalMutation, mutation } from "./orgNodeMutation";
import { requireArtifactCapability, requireSpectraActor } from "./spectraShared";
import { artifactCard, findPrimaryNode, syncSourceNodes } from "./orgTreeShared";
import { othersCanOpen } from "./placeMembers";
import { staysAsItIs } from "./placeOnlineShared";
import {
  DEVICE_WORK_TYPES,
  editsStillArriving,
  findOwnedWorks,
  heldBy,
  movableToDevice,
  planMove,
  rootRoom,
  settleOnDevice,
  settleOnline,
  stopAwaitingWork,
  whyStaysOnline,
  type WorkPlacement,
} from "./deviceMovesShared";

/*
 * Work kept on someone's computer. Its words live in Bridge; the row
 * here holds what finding it needs (name, place in the tree, who owns it) and
 * which computer has it, so opening or listing it costs almost nothing here.
 */

export const vWorkStorage = v.union(v.literal("device_backup"), v.literal("device_only"), v.literal("cloud"));

const BACKUPS_KEPT = 7;
/** A computer that wrote after it was taken over hands its edits on for this long. */
const HAND_OVER_MS = 30 * 24 * 60 * 60_000;
const DELETE_PAGE = 100;

/**
 * Where this account's works live, read from their compact summaries rather
 * than the works themselves: Devices asks this on every change, and a work's
 * full row carries its whole content.
 */
async function ownedPlacements(ctx: QueryCtx, accountId: Id<"accounts">, perKind: number) {
  const pages = await Promise.all(
    [...DEVICE_WORK_TYPES].flatMap((blueprintKey) =>
      (["active", "draft", "archived"] as const).map((status) =>
        ctx.db
          .query("spectraArtifactSummaries")
          .withIndex("by_account_blueprint_status_updated", (q) =>
            q.eq("ownerAccountId", accountId).eq("blueprintKey", blueprintKey).eq("status", status))
          .order("desc")
          .take(perKind),
      ),
    ),
  );
  return pages.flat().map((row) => (row.projection ?? {}) as WorkPlacement);
}

/** Backups addressed to a store by the computers its works moved from. */
export async function handOversFor(ctx: QueryCtx, accountId: Id<"accounts">, storeId: string) {
  const since = Date.now() - HAND_OVER_MS;
  const rows = await ctx.db
    .query("deviceBackups")
    .withIndex("by_account", (q) => q.eq("accountId", accountId).gte("createdAt", since))
    .order("desc")
    .take(60);
  return rows.filter((row) => row.storeId !== storeId && row.handOverTo?.includes(storeId));
}

/** Backups are made only when chosen: nothing chosen yet keeps work on the computer alone. */
export const backUpChoice = (storage: string | undefined) => storage === "device_backup";

/** Each computer keeps its own chain of backups; another computer's never counts as this one's. */
export const settings = query({
  args: { storeId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const account = await ctx.db.get(actor._id);
    const storeId = args.storeId;
    const recent = storeId
      ? await ctx.db
          .query("deviceBackups")
          .withIndex("by_account_store", (q) => q.eq("accountId", actor._id).eq("storeId", storeId))
          .order("desc")
          .take(BACKUPS_KEPT + 1)
      : [];
    const handOvers = storeId ? await handOversFor(ctx, actor._id, storeId) : [];
    const storage = account?.workStorage ?? null;
    const devices = await ctx.db
      .query("bridgeDevices")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor._id).eq("state", "active"))
      .take(2);
    const waiting = storeId && storage !== "cloud"
      ? await ctx.db.query("deviceWorksAwaiting").withIndex("by_account", (q) => q.eq("accountId", actor._id)).take(50)
      : [];
    return {
      accountId: actor._id,
      storage,
      /** A computer is connected, so "away" is the only reason work can't be kept on one. */
      hasDevice: devices.length > 0,
      /** More than one computer: a backup is what lets them share what is kept. */
      severalDevices: devices.length > 1,
      /** Made online while this computer was away. With several computers, only those known to be this one's. */
      awaiting: waiting
        .filter((row) => (row.storeId ? row.storeId === storeId : devices.length === 1))
        .map((row) => String(row.artifactId)),
      /** When the choice last switched; the page counts the week from it. */
      storageChangedAt: account?.workStorageChangedAt ?? null,
      /** What they said: one computer or several. Null until asked. */
      computers: account?.workComputers ?? null,
      backupEveryHours: account?.workBackupEveryHours ?? 24,
      lastBackupAt: recent[0]?.createdAt ?? null,
      lastFullBackupAt: recent.find((row) => row.full)?.createdAt ?? null,
      handOvers: handOvers.map((row) => String(row._id)),
    };
  },
});

export const choose = mutation({
  args: {
    storage: vWorkStorage,
    backupEveryHours: v.optional(v.number()),
    /** The computer it was chosen on, which is where kept work goes. */
    storeId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const side = (storage: string | null | undefined) => (!storage ? null : storage === "cloud" ? "cloud" as const : "device" as const);
    const account = await ctx.db.get(actor._id);
    const switching = Boolean(account?.workStorage) && account?.workStorage !== args.storage;
    const lockedUntil = switching ? workStorageLockedUntil(account?.workStorageChangedAt) : null;
    if (lockedUntil)
      throw new Error(
        `WORK_STORAGE_LOCKED: Where your artifacts are kept changed less than a week ago. It can change again on ${new Date(lockedUntil).toUTCString().slice(0, 16)}.`,
      );
    const before = side(account?.workStorage);
    await planMove(ctx, actor._id, side(args.storage)!, { from: before, storeId: args.storeId?.slice(0, 120) });
    const hours = args.backupEveryHours === undefined ? undefined : Math.min(24 * 7, Math.max(1, args.backupEveryHours));
    await ctx.db.patch(actor._id, {
      workStorage: args.storage,
      ...(switching ? { workStorageChangedAt: Date.now() } : {}),
      ...(hours === undefined ? {} : { workBackupEveryHours: hours }),
    });
    return { storage: args.storage };
  },
});

/** One computer or several, asked after Spectra for desktop is set up; it only decides what is recommended. */
export const sayComputers = mutation({
  args: { computers: v.union(v.literal("one"), v.literal("several")) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    await ctx.db.patch(actor._id, { workComputers: args.computers });
    return null;
  },
});

/** A work that had to be made online because its computer was away: it goes there once it answers. */
export const awaitDevice = mutation({
  args: { artifactId: v.id("spectraArtifacts"), storeId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { actor, artifact } = await requireArtifactCapability(ctx, args.artifactId, "modify");
    if (artifact.ownerAccountId !== actor.accountId || artifact.storageHome === "device") return null;
    if (!DEVICE_WORK_TYPES.has(artifact.blueprintKey) || artifact.nativeFormat) return null;
    const known = await ctx.db
      .query("deviceWorksAwaiting")
      .withIndex("by_artifact", (q) => q.eq("artifactId", args.artifactId))
      .first();
    if (!known)
      await ctx.db.insert("deviceWorksAwaiting", {
        accountId: actor.accountId,
        artifactId: args.artifactId,
        ...(args.storeId ? { storeId: args.storeId.slice(0, 120) } : {}),
        createdAt: Date.now(),
      });
    return null;
  },
});

/** No longer waiting: it was moved, or it can't be (shared, deleted) and stays where it is. */
export const stopAwaiting = mutation({
  args: { artifactIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    for (const value of args.artifactIds.slice(0, 50)) {
      const artifactId = ctx.db.normalizeId("spectraArtifacts", value);
      if (!artifactId) continue;
      await stopAwaitingWork(ctx, artifactId, actor._id);
    }
    return null;
  },
});

/** In a shared place and still on this computer. The Bridge sends them; an open Spectra does what it can't (bridge/shared-online.tsx). */
export const sharedHere = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const rows = await ctx.db.query("deviceWorksShared").withIndex("by_account_store", (q) => q.eq("accountId", actor._id).eq("storeId", args.storeId)).take(20);
    return rows.map((row) => ({ artifactId: String(row.artifactId), at: row.createdAt }));
  },
});

const JUST_EDITED_MS = 2 * 60_000;

/** Asked right before a page sends one online: still shared, still here, and nothing being written in it by Spectra. */
export const mayGoOnline = mutation({
  /** `open`: on the page that asks, which knows how long nobody has touched it. */
  args: { artifactId: v.id("spectraArtifacts"), open: v.boolean() },
  handler: async (ctx, args) => {
    const { actor, artifact } = await requireArtifactCapability(ctx, args.artifactId, "modify");
    if (artifact.ownerAccountId !== actor.accountId) return "no" as const;
    if (artifact.storageHome === "device" && (await othersCanOpen(ctx, artifact)))
      // Just edited and not open there: somebody may be writing in it on another page.
      return (!args.open && Date.now() - artifact.updatedAt < JUST_EDITED_MS) || ((artifact.aiState === "creating" || artifact.aiState === "updating") && (artifact.aiStateExpiresAt ?? artifact.updatedAt + 10 * 60_000) > Date.now()) ? ("later" as const) : ("yes" as const);
    await staysAsItIs(ctx, artifact._id);
    return "no" as const;
  },
});

/** How much is on which side, for the choice's picture of what would move. */
export const counts = query({
  args: { storeId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const rows = await ownedPlacements(ctx, actor._id, 150);
    let here = 0;
    let elsewhere = 0;
    let cloud = 0;
    for (const row of rows) {
      if (row.resourceClass === "resource") continue;
      if (row.storageHome !== "device") {
        // An Office file stays with its source for now, so it isn't "still to move".
        if (!row.nativeFormat) cloud += 1;
      }
      else if (row.storageStoreId === args.storeId) here += 1;
      else elsewhere += 1;
    }
    return { here, elsewhere, cloud };
  },
});

/** The cloud works that could move to this computer, a few at a time. */
export const movable = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    return findOwnedWorks(ctx, actor._id, movableToDevice, Math.min(50, args.limit ?? 20));
  },
});

/** Which of these works live on a computer rather than here. */
export const homesOf = query({
  args: { artifactIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const rows = await Promise.all(
      args.artifactIds.slice(0, 24).map(async (value) => {
        const id = ctx.db.normalizeId("spectraArtifacts", value);
        return id ? await artifactCard(ctx, id) : null;
      }),
    );
    return {
      accountId: String(actor._id),
      onDevice: rows.flatMap((row) => (row && row.ownerAccountId === actor._id && row.storageHome === "device" ? [String(row._id)] : [])),
    };
  },
});

/** What's held by this computer, for moving it back online. */
export const onThisComputer = query({
  args: { storeId: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    return findOwnedWorks(ctx, actor._id, heldBy(args.storeId), Math.min(50, args.limit ?? 20));
  },
});

/** After a backup is brought to a new computer, the works it brought belong to that computer; nothing else moves. */
export const adoptRestored = mutation({
  args: { storeId: v.string(), artifactIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    if (args.artifactIds.length > 200) throw new Error("Adopt at most 200 artifacts at a time.");
    let adopted = 0;
    for (const value of new Set(args.artifactIds)) {
      const id = ctx.db.normalizeId("spectraArtifacts", value);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.ownerAccountId !== actor._id || row.status === "deleted" || row.storageHome !== "device") continue;
      if (row.storageStoreId === args.storeId && row.storageSeeded) continue;
      await ctx.db.patch(row._id, { storageStoreId: args.storeId, storageSeeded: true });
      adopted += 1;
    }
    return { adopted };
  },
});

/** On the computer a work moved from: which stores its unsaved edits should go to. */
export const handOverTargets = query({
  args: { storeId: v.string(), artifactIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const targets = new Set<string>();
    for (const value of args.artifactIds.slice(0, 200)) {
      const id = ctx.db.normalizeId("spectraArtifacts", value);
      const row = id ? await ctx.db.get(id) : null;
      if (!row || row.ownerAccountId !== actor._id || row.status === "deleted" || row.storageHome !== "device") continue;
      if (row.storageStoreId && row.storageStoreId !== args.storeId) targets.add(row.storageStoreId);
    }
    return [...targets];
  },
});

/** On the computer works moved to: the hand-overs waiting for it. */
export const handOverBackups = query({
  args: { storeId: v.string() },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const rows = await handOversFor(ctx, actor._id, args.storeId);
    return Promise.all(
      rows.reverse().map(async (row) => ({ id: String(row._id), at: row.createdAt, url: await backupUrl(ctx, row) })),
    );
  },
});

/**
 * A work kept on a computer that isn't here: the backups that hold it, so this
 * browser can open and edit that copy. The newest full backup of its computer
 * and every later one, then what was handed over to that computer since,
 * oldest first. Edits made here go back to the computer as a hand-over.
 */
export const awayCopy = query({
  args: { artifactId: v.id("spectraArtifacts") },
  handler: async (ctx, args) => {
    // Someone who may only read it has no copy to keep: nothing, rather than an error the editor cannot recover from.
    const { actor, artifact, capabilities } = await requireArtifactCapability(ctx, args.artifactId, "read");
    if (!capabilities.includes("modify")) return null;
    if (artifact.storageHome !== "device" || !artifact.storageStoreId || artifact.ownerAccountId !== actor.accountId) return null;
    const storeId = artifact.storageStoreId;
    const since = artifact.storageMovedAt ?? 0;
    const recent = await ctx.db
      .query("deviceBackups")
      .withIndex("by_account_store", (q) => q.eq("accountId", actor.accountId).eq("storeId", storeId).gte("createdAt", since))
      .order("desc")
      .take(BACKUPS_KEPT * 2);
    const lastFull = recent.findIndex((row) => row.full);
    const chain = (lastFull < 0 ? recent : recent.slice(0, lastFull + 1)).reverse();
    const handOvers = (await handOversFor(ctx, actor.accountId, storeId))
      .filter((row) => row.createdAt >= since && (!row.storeId.startsWith("web:") || row.storeId.endsWith(`:${args.artifactId}`)))
      .reverse();
    const rows = [...chain, ...handOvers];
    if (!rows.length) return null;
    const newest = chain[chain.length - 1];
    return {
      storeId,
      epoch: artifact.storageEpoch ?? 0,
      computerName: chain.find((row) => row.computerName)?.computerName ?? null,
      at: newest?.createdAt ?? null,
      backups: await Promise.all(rows.map(async (row) => ({ id: String(row._id), url: await backupUrl(ctx, row) }))),
    };
  },
});

/** The name and summary follow the work, so lists stay right without opening it. */
export const touch = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    title: v.optional(v.string()),
    summary: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    edited: v.optional(v.boolean()),
    /** Its first words reached the store. */
    seeded: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { artifact } = await requireArtifactCapability(ctx, args.artifactId, "modify");
    if (artifact.storageHome !== "device") return { touched: false };
    if (args.seeded && !artifact.storageSeeded) await ctx.db.patch(args.artifactId, { storageSeeded: true });
    const title = args.title?.trim().slice(0, 300);
    const summary = args.summary?.trim().slice(0, 800);
    const retitled = Boolean(title && title !== artifact.title);
    const changed =
      retitled ||
      (summary !== undefined && summary !== artifact.summary) ||
      (args.tags !== undefined && JSON.stringify(args.tags) !== JSON.stringify(artifact.tags));
    if (!changed && !args.edited) return { touched: false };
    const edited = Boolean(args.edited || retitled);
    await ctx.db.patch(args.artifactId, {
      ...(title ? { title, textIndex: title } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(args.tags ? { tags: args.tags.slice(0, 80) } : {}),
      updatedAt: edited ? Date.now() : unedited(artifact.updatedAt),
    });
    // The node carries the activity the sidebar and Library sort by, so an edit stamps it even with the same title.
    await syncSourceNodes(ctx, "work", args.artifactId, title || artifact.title, { edited });
    return { touched: true };
  },
});

/** Finishes a work the AI just wrote on this computer. */
export const finishCreate = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    runId: v.id("spectraAiRuns"),
    executionId: v.string(),
    title: v.optional(v.string()),
    summary: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const { artifact } = await requireArtifactCapability(ctx, args.artifactId, "modify");
    if (artifact.storageHome !== "device") throw new Error("This artifact isn't kept on a computer.");
    const title = args.title?.trim().slice(0, 300) || artifact.title;
    const now = Date.now();
    await ctx.db.patch(args.artifactId, {
      title,
      textIndex: title,
      ...(args.summary ? { summary: args.summary.slice(0, 800) } : {}),
      ...(args.tags ? { tags: args.tags.slice(0, 80) } : {}),
      aiState: "edited",
      aiRunId: undefined,
      aiExecutionId: undefined,
      aiStateExpiresAt: now + 4_000,
      aiProgress: undefined,
      storageSeeded: true,
      updatedAt: now,
    });
    if (title !== artifact.title) await syncSourceNodes(ctx, "work", args.artifactId, title);
    const node = await findPrimaryNode(ctx, artifact.ownerAccountId, "work", args.artifactId);
    return { artifactId: args.artifactId, ...(node ? { nodeId: node._id } : {}) };
  },
});

/** Its words are on this computer now, so the copy here can go. */
export const movedToDevice = mutation({
  args: { artifactId: v.id("spectraArtifacts"), storeId: v.string() },
  handler: async (ctx, args) => {
    const { actor, artifact } = await requireArtifactCapability(ctx, args.artifactId, "modify");
    if (artifact.ownerAccountId !== actor.accountId) throw new Error("Only the owner can keep this on their computer.");
    // The Bridge, or another tab, brought it first.
    if (artifact.storageHome === "device" && artifact.storageStoreId === args.storeId) return { moved: true };
    const stays = await whyStaysOnline(ctx, artifact);
    if (stays) throw new Error(stays);
    // Another page of someone's may have just written: those words arrive first.
    if (editsStillArriving(await rootRoom(ctx, artifact._id))) throw new Error("WORK_STILL_SAVING: This artifact is still being saved. Try again in a moment.");
    await settleOnDevice(ctx, artifact, args.storeId);
    return { moved: true };
  },
});

/** Its words came back up, for sharing or for another computer. */
export const movedToCloud = mutation({
  args: {
    artifactId: v.id("spectraArtifacts"),
    title: v.string(),
    summary: v.optional(v.string()),
    tags: v.array(v.string()),
    content: v.any(),
    textIndex: v.string(),
    schemaVersion: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { artifact } = await requireArtifactCapability(ctx, args.artifactId, "modify");
    if (artifact.storageHome !== "device") return { moved: false };
    await settleOnline(ctx, artifact, args);
    return { moved: true };
  },
});

/**
 * Where a backup's bytes go. A client that reads receipts (`blobs`) is sent
 * to the blob Worker (R2) when there is one; older clients keep Convex storage.
 */
export async function backupUploadAddress(ctx: MutationCtx, accountId: Id<"accounts">, blobs: boolean | undefined) {
  return (blobs ? await blobUploadAddress("d", accountId) : null) ?? ctx.storage.generateUploadUrl();
}

/**
 * Where a recorded backup's bytes are: the Worker's receipt names the R2 key
 * (and its size is the one the Worker counted), an older client's storage id
 * the Convex file. A receipt is taken once.
 */
export async function backupBytes(
  ctx: QueryCtx,
  accountId: Id<"accounts">,
  args: { storageId?: Id<"_storage">; receipt?: string; bytes: number },
): Promise<{ storageId?: Id<"_storage">; blobKey?: string; bytes: number }> {
  if (args.receipt) {
    const receipt = await blobReceiptUnder(args.receipt, "d", accountId);
    if (await ctx.db.query("deviceBackups").withIndex("by_blob_key", (q) => q.eq("blobKey", receipt.key)).first())
      throw new Error("BACKUP_RECEIPT_USED");
    return { blobKey: receipt.key, bytes: receipt.bytes };
  }
  if (!args.storageId) throw new Error("BACKUP_BYTES_MISSING");
  await requireFreshUpload(ctx, args.storageId);
  return { storageId: args.storageId, bytes: args.bytes };
}

/** A backup's bytes, R2 first, then the Convex file. */
export const backupUrl = (ctx: QueryCtx, row: Doc<"deviceBackups">) => bytesReadUrl(ctx, row);

/** Lets a backup's bytes go, wherever they are, unless something else keeps the same file. */
export async function forgetBackup(ctx: MutationCtx, table: "deviceBackups" | "codeBackups", row: Pick<Doc<"deviceBackups" | "codeBackups">, "_id" | "storageId" | "blobKey">) {
  if (row.storageId) await deleteStorageIfNoOtherBinding(ctx, row.storageId, { table, id: String(row._id) });
  await forgetBlob(ctx, row.blobKey);
}

export const backupUploadUrl = mutation({
  args: { blobs: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    return backupUploadAddress(ctx, actor._id, args.blobs);
  },
});

export const recordBackup = mutation({
  args: {
    storeId: v.string(),
    storageId: v.optional(v.id("_storage")),
    /** Newer clients: the blob Worker's receipt for the bytes. */
    receipt: v.optional(v.string()),
    bytes: v.number(),
    works: v.number(),
    full: v.boolean(),
    computerName: v.optional(v.string()),
    handOverTo: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const now = Date.now();
    const computerName = args.computerName?.trim().slice(0, 80);
    const handOverTo = args.handOverTo?.filter((storeId) => storeId && storeId !== args.storeId).slice(0, 8);
    await ctx.db.insert("deviceBackups", {
      accountId: actor._id,
      storeId: args.storeId,
      ...(await backupBytes(ctx, actor._id, args)),
      works: args.works,
      full: args.full,
      createdAt: now,
      ...(computerName ? { computerName } : {}),
      ...(handOverTo?.length ? { handOverTo } : {}),
    });
    await pruneBackupsSoon(ctx, actor._id, args.storeId);
    return { at: now };
  },
});

export async function pruneBackupsSoon(ctx: MutationCtx, accountId: Id<"accounts">, storeId: string) {
  await ctx.scheduler.runAfter(0, internal.deviceWorks.pruneBackups, { accountId, storeId });
}

/** Later backups hold only changes, so each computer's newest full one and everything after stay. */
export const pruneBackups = internalMutation({
  args: { accountId: v.id("accounts"), storeId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const storeId = args.storeId;
    if (storeId === undefined) return;
    const rows = await ctx.db
      .query("deviceBackups")
      .withIndex("by_account_store", (q) => q.eq("accountId", args.accountId).eq("storeId", storeId))
      .order("desc")
      .take(BACKUPS_KEPT * 6);
    // A browser's edits to one work, each holding all of them: the newest two are plenty.
    if (storeId.startsWith("web:")) {
      for (const row of rows.slice(2)) {
        await forgetBackup(ctx, "deviceBackups", row);
        await ctx.db.delete(row._id);
      }
      return;
    }
    const lastFull = rows.findIndex((row) => row.full);
    if (lastFull < 0) return;
    const keep = Math.max(BACKUPS_KEPT, lastFull + 1);
    const handOverSince = Date.now() - HAND_OVER_MS;
    for (const row of rows.slice(keep)) {
      // A hand-over another computer hasn't read yet stays its while.
      if (row.handOverTo?.length && row.createdAt >= handOverSince) continue;
      await forgetBackup(ctx, "deviceBackups", row);
      await ctx.db.delete(row._id);
    }
  },
});

/** Each other computer's chain, oldest first within it, newest computer first. */
export const backupsToRestore = query({
  args: { storeId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const actor = await requireSpectraActor(ctx);
    const rows = await ctx.db
      .query("deviceBackups")
      .withIndex("by_account", (q) => q.eq("accountId", actor._id))
      .order("desc")
      .take(BACKUPS_KEPT * 8);
    const chains = new Map<string, typeof rows>();
    for (const row of rows) {
      // Edits a browser made to a work while its computer was away go only to that computer.
      if (row.storeId === args.storeId || row.storeId.startsWith("web:")) continue;
      const chain = chains.get(row.storeId) ?? [];
      // A chain ends at its newest full backup.
      if (chain.some((earlier) => earlier.full)) continue;
      chain.push(row);
      chains.set(row.storeId, chain);
    }
    return Promise.all(
      [...chains.entries()].map(async ([storeId, chain]) => ({
        storeId,
        computerName: chain.find((row) => row.computerName)?.computerName ?? null,
        at: chain[0]!.createdAt,
        complete: chain.some((row) => row.full),
        backups: await Promise.all(
          [...chain].reverse().map(async (row) => ({
            at: row.createdAt,
            works: row.works,
            url: await backupUrl(ctx, row),
          })),
        ),
      })),
    );
  },
});

async function deleteBackupPage(ctx: MutationCtx, accountId: Id<"accounts">) {
  const rows = await ctx.db
    .query("deviceBackups")
    .withIndex("by_account", (q) => q.eq("accountId", accountId))
    .take(DELETE_PAGE);
  for (const row of rows) {
    await forgetBackup(ctx, "deviceBackups", row);
    await ctx.db.delete(row._id);
  }
  if (rows.length === DELETE_PAGE)
    await ctx.scheduler.runAfter(0, internal.deviceWorks.deleteBackupsPage, { accountId });
  return rows.length;
}

/** Turning backups off: what was uploaded goes too, a page at a time. */
export const deleteBackups = mutation({
  args: {},
  handler: async (ctx) => {
    const actor = await requireSpectraActor(ctx);
    return { deleted: await deleteBackupPage(ctx, actor._id) };
  },
});

export const deleteBackupsPage = internalMutation({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, args) => {
    await deleteBackupPage(ctx, args.accountId);
  },
});
