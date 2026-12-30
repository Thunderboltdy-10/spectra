import { unedited } from "../shared/work-edit";
import { setLiveVector } from "./artifactLiveState";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { retireRoomsForStorageMove } from "./collaboration";
import { othersCanOpen } from "./placeMembers";
import { defaultArtifactContent, defaultArtifactSchemaVersion, type BlueprintKey } from "./spectraShared";

/** What can live on a computer. Files from Office keep their own sync, and calendars and agents run from the cloud. */
export const DEVICE_WORK_TYPES = new Set(["document", "flashcard_deck", "quiz", "presentation", "sheets", "code", "whiteboard"]);

export type WorkPlacement = {
  storageHome?: "device";
  storageStoreId?: string;
  nativeFormat?: string;
  resourceClass?: string;
  syllabus?: unknown;
};

/**
 * Works of this account that match, newest first per kind, until `limit` are
 * found. Read from their compact summaries: a work's full row carries its whole
 * content. Unlike a fixed window it looks past works that don't match (an Office
 * file, one already moved), so a long run of those never hides older works still
 * to move; the scan stops at `scanPerKind` to stay bounded.
 */
export async function findOwnedWorks(
  ctx: QueryCtx | MutationCtx,
  accountId: Id<"accounts">,
  match: (placement: WorkPlacement, artifactId: Id<"spectraArtifacts">) => boolean,
  limit: number,
  scanPerKind = 400,
) {
  const found: Id<"spectraArtifacts">[] = [];
  for (const blueprintKey of DEVICE_WORK_TYPES)
    for (const status of ["active", "draft", "archived"] as const) {
      let scanned = 0;
      for await (const row of ctx.db
        .query("spectraArtifactSummaries")
        .withIndex("by_account_blueprint_status_updated", (q) =>
          q.eq("ownerAccountId", accountId).eq("blueprintKey", blueprintKey).eq("status", status))
        .order("desc")) {
        if (match((row.projection ?? {}) as WorkPlacement, row.artifactId)) found.push(row.artifactId);
        if (found.length >= limit) return found;
        if (++scanned >= scanPerKind) break;
      }
    }
  return found;
}

/** Online works that could be kept on a computer. An Office file stays with its source. */
export const movableToDevice = (row: WorkPlacement) =>
  row.storageHome !== "device" && row.resourceClass !== "resource" && !row.nativeFormat && !row.syllabus;

export const heldBy = (storeId: string) => (row: WorkPlacement) =>
  row.storageHome === "device" && row.storageStoreId === storeId;

/** Why a work can't be kept on a computer, or nothing. */
export async function whyStaysOnline(ctx: QueryCtx | MutationCtx, artifact: Doc<"spectraArtifacts">) {
  if (!DEVICE_WORK_TYPES.has(artifact.blueprintKey) || artifact.nativeFormat || artifact.resourceClass === "resource")
    return "This kind of artifact stays in the cloud.";
  if (artifact.syllabus) return "A course syllabus is shared by everyone in the course, so it stays online.";
  const shared = await ctx.db
    .query("accessGrants")
    .withIndex("by_resource", (q) => q.eq("resourceType", "artifact").eq("resourceId", artifact._id))
    .first();
  const links = shared
    ? []
    : await ctx.db
        .query("publicLinks")
        .withIndex("by_resource", (q) => q.eq("resourceType", "artifact").eq("resourceId", artifact._id))
        .order("desc")
        .take(20);
  const now = Date.now();
  const invited = shared
    ? []
    : await ctx.db
        .query("shareInvitations")
        .withIndex("by_resource", (q) => q.eq("resourceType", "artifact").eq("resourceId", artifact._id))
        .order("desc")
        .take(20);
  const open = (entry: { expiresAt?: number }) => !entry.expiresAt || entry.expiresAt > now;
  if (
    shared ||
    links.some((link) => !link.revokedAt && open(link)) ||
    invited.some((invitation) => invitation.status === "pending" && open(invitation))
  )
    return "A shared artifact stays online so everyone can open it.";
  // Shared by where it is: a folder, a work or a space with other people in it.
  if (await othersCanOpen(ctx, artifact))
    return "It is in a place shared with other people, so it stays online for them to open.";
  // Its file on a computer is written from what is kept here.
  const file = await ctx.db
    .query("workReplicas")
    .withIndex("by_work_kind", (q) => q.eq("workId", artifact._id).eq("kind", "local"))
    .first();
  return file ? "An artifact synced with a file stays online so the file keeps up." : null;
}

export async function rootRoom(ctx: QueryCtx | MutationCtx, artifactId: Id<"spectraArtifacts">) {
  return ctx.db
    .query("collaborationRooms")
    .withIndex("by_artifact_partition", (q) => q.eq("artifactId", artifactId).eq("partitionKey", "root"))
    .unique();
}

/** Edits whose words haven't reached the saved artifact yet. Moving it now would leave them behind. */
export function editsStillArriving(room: Doc<"collaborationRooms"> | null) {
  return Boolean(room && room.status !== "closed" && (room.lastProjectionSequence ?? 0) < room.nextSequence - 1);
}

/** Its words are on this computer now, so the copy here can go. */
export async function settleOnDevice(ctx: MutationCtx, artifact: Doc<"spectraArtifacts">, storeId: string) {
  const blueprintKey = artifact.blueprintKey as BlueprintKey;
  await retireRoomsForStorageMove(ctx, artifact);
  await setLiveVector(ctx, artifact._id, null);
  await ctx.db.patch(artifact._id, {
    storageHome: "device",
    storageStoreId: storeId,
    storageSeeded: true,
    storageEpoch: (artifact.storageEpoch ?? 0) + 1,
    storageMovedAt: Date.now(),
    content: defaultArtifactContent(blueprintKey),
    schemaVersion: defaultArtifactSchemaVersion(blueprintKey),
    textIndex: artifact.title,
    projectionPayloadRef: undefined,
    updatedAt: unedited(artifact.updatedAt),
  });
  await stopAwaitingWork(ctx, artifact._id);
}

/** Its words came back up, for sharing or for another computer. */
export async function settleOnline(
  ctx: MutationCtx,
  artifact: Doc<"spectraArtifacts">,
  work: { title: string; summary?: string; tags: string[]; content: unknown; textIndex: string; schemaVersion?: number },
) {
  await retireRoomsForStorageMove(ctx, artifact);
  await setLiveVector(ctx, artifact._id, null);
  await ctx.db.patch(artifact._id, {
    storageHome: undefined,
    storageStoreId: undefined,
    storageSeeded: undefined,
    storageEpoch: (artifact.storageEpoch ?? 0) + 1,
    storageMovedAt: undefined,
    title: work.title,
    ...(work.summary !== undefined ? { summary: work.summary } : {}),
    ...(work.schemaVersion !== undefined ? { schemaVersion: work.schemaVersion } : {}),
    tags: work.tags,
    content: work.content,
    textIndex: work.textIndex.slice(0, 200_000),
    updatedAt: unedited(artifact.updatedAt),
  });
}

/** No longer waiting for a computer: moved to one, or staying where it is. */
export async function stopAwaitingWork(ctx: MutationCtx, artifactId: Id<"spectraArtifacts">, accountId?: Id<"accounts">) {
  const rows = await ctx.db
    .query("deviceWorksAwaiting")
    .withIndex("by_artifact", (q) => q.eq("artifactId", artifactId))
    .take(5);
  for (const row of rows) if (!accountId || row.accountId === accountId) await ctx.db.delete(row._id);
}

/* ---- The move someone asked for ---- */

/** Long enough to change your mind and back; short enough to see it begin. */
export const MOVE_SETTLE_MS = 15_000;

export const moveKey = (row: Doc<"deviceWorkMoves">) => `${row._id}:${row.revision}`;

export async function moveOf(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">) {
  return ctx.db.query("deviceWorkMoves").withIndex("by_account", (q) => q.eq("accountId", accountId)).first();
}

/**
 * The choice of where work is kept went to the other side. The last choice
 * wins: one undone before anything moved is forgotten, and one changed while
 * works are moving turns them round.
 */
export async function planMove(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  to: "device" | "cloud",
  options: { storeId?: string; from?: "device" | "cloud" | null; now?: boolean },
) {
  const known = await moveOf(ctx, accountId);
  if (!options.now) {
    // Nothing chosen before: work has been going online.
    if ((options.from ?? "cloud") === to) return;
    // Back again before anything began.
    if (known && known.state === "waiting" && known.to !== to) {
      // Going online never ends (see moveSignal), so that one is put back rather than forgotten.
      if (to === "cloud")
        await ctx.db.patch(known._id, { to, storeId: undefined, state: "done", revision: known.revision + 1, startsAt: Date.now() });
      else await ctx.db.delete(known._id);
      return;
    }
  }
  const at = Date.now();
  const plan = {
    accountId,
    to,
    storeId: to === "device" ? options.storeId : undefined,
    revision: (known?.revision ?? 0) + 1,
    startsAt: options.now ? at : at + MOVE_SETTLE_MS,
    state: "waiting" as const,
    total: undefined,
    moved: 0,
    stayed: 0,
    left: 0,
    updatedAt: at,
  };
  if (known) await ctx.db.patch(known._id, plan);
  else await ctx.db.insert("deviceWorkMoves", plan);
}

/**
 * Part of what a Bridge waits on (bridgeSync:workSignal). Moving online never
 * ends here: a computer that was away sends what it holds when it returns, and
 * each computer remembers the move it has finished.
 */
export async function moveSignal(ctx: QueryCtx, accountId: Id<"accounts">) {
  const [move, awaiting, shared] = await Promise.all([
    moveOf(ctx, accountId),
    ctx.db.query("deviceWorksAwaiting").withIndex("by_account", (q) => q.eq("accountId", accountId)).first(),
    // The newest, so one more behind another computer's still wakes this one.
    ctx.db.query("deviceWorksShared").withIndex("by_account", (q) => q.eq("accountId", accountId)).order("desc").first(),
  ]);
  const live = move && (move.to === "cloud" || move.state !== "done") ? move : null;
  return {
    move: live ? { key: moveKey(live), to: live.to, startsAt: live.startsAt, storeId: live.storeId ?? null } : null,
    awaiting: awaiting?._id ?? null,
    // In a shared place, and still on a computer. Older Bridges don't read it; an open Spectra sends those.
    shared: shared?._id ?? null,
  };
}
