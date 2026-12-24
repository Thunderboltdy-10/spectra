import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { bridgeHold } from "./bridgeGate";
import { activeDevice } from "./bridgeAuth";
import { mutation } from "./orgNodeMutation";
import { getActorForAccountId } from "./identityShared";
import { ensureMountFolder, mountFolderChain, mountPathBase } from "./bridgePlacement";
import { UNANSWERED_CLAIMS_LIMIT } from "./bridgeStructure";
import { skipsFolderByName } from "../src/lib/connectors/folder-walk";
import { moveNode, renameNode, trashNode } from "./orgTreeShared";
import { computeEffectivePolicy } from "./syncPolicy";
import { recordedAnswer } from "./syncDecisions";
import { patchReplica } from "./replicaProjectionBase";
import { decideStructureOperation, withFolderSync } from "../shared/sync-policy";
import { CATCH_UP_AFTER_MS, massChangeHeld, safeSourceName, sourceRetryAt } from "../shared/sync-protocol";
import { BRIDGE_WRITE_EXPIRES_MS } from "../shared/replica-truth";
import { settleNeedsYou } from "./needsYou";

/*
 * Folders inside a computer's synced folder (docs/workspace/02-sync.md,
 * "Inside a synced folder"). Each Library folder standing for one carries the
 * file system's own id (`orgNodes.bridgeFolder.fsId`), so:
 *
 *  - a folder renamed or moved on the computer is the same Library folder,
 *    renamed or moved, with everything in it and its history (`report`);
 *  - a folder made, renamed, moved or deleted in the Library is made,
 *    renamed, moved or sent to the Recycle Bin on the computer
 *    (`bridgeFolderOps`, claimed by the Bridge with `claim` and `complete`).
 *
 * A Bridge from before this reports nothing and claims nothing: its folders
 * behave as they always did, and the changes wait for its update.
 */

/** Folders read per report. A synced folder holds at most 10,000 items, folders far fewer. */
export const FOLDER_REPORT_CAP = 5_000;
/** New Library folders made per report; the rest on the next one. */
const NEW_FOLDERS_PER_REPORT = 100;
/** Replica paths rewritten per renamed folder; the rest follow as their files are seen. */
const REPLICAS_PER_RENAME = 2_000;
/** A claim not answered in this long goes back to the queue. */
const CLAIM_REDRIVE_MS = 10 * 60_000;
/** Files counted inside a folder delete for the guard; past the guard's own line, more makes no difference. */
const HELD_FOLDER_COUNT = 200;

type Reader = Pick<QueryCtx, "db">;
type Mount = Doc<"bridgeMounts">;

const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
const nameOf = (path: string) => path.split("/").pop() ?? path;
const within = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);
const rebase = (path: string, from: string, to: string) => (path === from ? to : `${to}${path.slice(from.length)}`);

async function requireDevice(ctx: MutationCtx, credential: string) {
  const device = await activeDevice(ctx, credential);
  if (!device) throw new Error("BRIDGE_CREDENTIAL_INVALID");
  const actor = await getActorForAccountId(ctx, device.accountId);
  if (!actor) throw new Error("BRIDGE_ACCOUNT_UNAVAILABLE");
  return { device, actor };
}

/** A folder synced as a whole, on a computer, by the Bridge (not a single file, not a OneNote notebook). */
const foldersSync = (mount: Mount | null): mount is Mount =>
  !!mount && mount.state === "active" && !mount.selectedFile && mount.provider !== "onenote" && !!mount.rootOrgNodeId;

/**
 * Where a Library folder is on a computer: the synced folder and the path in
 * it ("" for the synced folder itself), or null when it stands for nothing.
 */
export async function diskPlaceOf(ctx: Reader, accountId: Id<"accounts">, node: Doc<"orgNodes">) {
  if (node.bridgeFolder) {
    const mount = await ctx.db.get(node.bridgeFolder.mountId);
    if (foldersSync(mount) && mount.accountId === accountId) return { mount, path: node.bridgeFolder.path };
  }
  const mounts = await ctx.db.query("bridgeMounts")
    .withIndex("by_account_state", (q) => q.eq("accountId", accountId).eq("state", "active"))
    .take(100);
  const mount = mounts.find((candidate) => candidate.rootOrgNodeId === node._id && foldersSync(candidate));
  return mount ? { mount, path: "" } : null;
}

async function structureDecision(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, mount: Mount) {
  const policy = withFolderSync(await computeEffectivePolicy(ctx, accountId, { account: String(accountId), mount: String(mount._id) }), mount);
  // A read-only source is never written.
  if (policy.contentDirection === "local-to-spectra") return "ignore" as const;
  return decideStructureOperation(policy.structure, "spectra-to-disk");
}

/** Work types with a file other apps open: documents (as Word) and Office files. */
const WORK_TYPES_WITH_A_FILE = new Set(["document", "sheets", "presentation"]);

/** Whether what Spectra puts in this synced folder is made on the computer too, without asking. */
async function madeOnDisk(ctx: QueryCtx | MutationCtx, accountId: Id<"accounts">, mount: Mount) {
  return (await structureDecision(ctx, accountId, mount)) === "propagate";
}

/**
 * Works made in, or moved into, a synced folder that have no file yet are
 * marked for one; the browser on that computer then asks for it
 * (bridgeSync.waitingForDisk). Moved out again before that, the mark goes.
 * Give it everything that landed in one place: the place is read once.
 */
export async function markForDisk(ctx: MutationCtx, accountId: Id<"accounts">, parentId: Id<"orgNodes"> | null, nodes: Doc<"orgNodes">[]) {
  const works = nodes.filter((node) => node.kind === "work" && node.typeKey && WORK_TYPES_WITH_A_FILE.has(node.typeKey));
  if (!works.length) return;
  const parent = parentId ? await ctx.db.get(parentId) : null;
  const place = parent && parent.accountId === accountId ? await diskPlaceOf(ctx, accountId, parent) : null;
  const wanted = place ? await madeOnDisk(ctx, accountId, place.mount) : false;
  for (const node of works) {
    if (!wanted && node.toDiskAt === undefined) continue;
    await ctx.db.patch(node._id, { toDiskAt: wanted ? Date.now() : undefined });
  }
}

async function liveOp(ctx: Reader, nodeId: Id<"orgNodes">) {
  for (const state of ["claimed", "pending", "approval-required"] as const) {
    const op = await ctx.db.query("bridgeFolderOps").withIndex("by_node_state", (q) => q.eq("nodeId", nodeId).eq("state", state)).first();
    if (op) return op;
  }
  return null;
}

async function queueOp(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  mount: Mount,
  nodeId: Id<"orgNodes">,
  kind: Doc<"bridgeFolderOps">["kind"],
  path: string,
  targetPath: string | undefined,
  state: "pending" | "approval-required",
) {
  const now = Date.now();
  // A change still waiting for the computer is replaced by the newer one: a
  // rename then another rename makes one rename to the last name.
  const waiting = await ctx.db.query("bridgeFolderOps").withIndex("by_node_state", (q) => q.eq("nodeId", nodeId).eq("state", "pending")).first();
  if (waiting && waiting.kind === kind && (kind === "rename" || kind === "move")) {
    await ctx.db.patch(waiting._id, { targetPath, state, updatedAt: now });
    return waiting._id;
  }
  return ctx.db.insert("bridgeFolderOps", {
    accountId, deviceId: mount.deviceId, mountId: mount._id, nodeId, kind, path, targetPath,
    state, attempts: 0, retryAt: now, createdAt: now, updatedAt: now,
  });
}

/* ------------------------------------------------------------ Library → computer */

/** A folder made in the Library inside a synced folder is made on the computer too. */
export async function folderCreated(ctx: MutationCtx, accountId: Id<"accounts">, node: Doc<"orgNodes">) {
  if (node.kind !== "folder" || !node.parentId) return;
  const parent = await ctx.db.get(node.parentId);
  const place = parent ? await diskPlaceOf(ctx, accountId, parent) : null;
  if (!place) return;
  const decision = await structureDecision(ctx, accountId, place.mount);
  if (decision === "ignore") return;
  // A name the computer refuses (a colon, a trailing dot, CON) is made safe on disk; Spectra keeps its own.
  const name = safeSourceName(node.name, "computer");
  const path = place.path ? `${place.path}/${name}` : name;
  // Stamped now, so files put in it at once already know where they go.
  await ctx.db.patch(node._id, { bridgeFolder: { mountId: place.mount._id, path } });
  await queueOp(ctx, accountId, place.mount, node._id, "create", path, undefined, decision === "ask" ? "approval-required" : "pending");
}

/** A synced folder's folder renamed in the Library is renamed on the computer. */
export async function folderRenamed(ctx: MutationCtx, accountId: Id<"accounts">, node: Doc<"orgNodes">) {
  if (node.kind !== "folder" || !node.bridgeFolder?.path) return;
  const place = await diskPlaceOf(ctx, accountId, node);
  const name = safeSourceName(node.name, "computer");
  if (!place?.path || nameOf(place.path) === name) return;
  const decision = await structureDecision(ctx, accountId, place.mount);
  if (decision === "ignore") return;
  const parent = parentOf(place.path);
  await queueOp(ctx, accountId, place.mount, node._id, "rename", place.path, parent ? `${parent}/${name}` : name, decision === "ask" ? "approval-required" : "pending");
}

/**
 * A folder moved in the Library. Inside its synced folder it moves on the
 * computer too. Moved out, it stays synced where it is on the computer (the
 * recommended answer to "Move it out?"), so nothing there changes.
 */
export async function folderMoved(ctx: MutationCtx, accountId: Id<"accounts">, node: Doc<"orgNodes">) {
  if (node.kind !== "folder" || !node.bridgeFolder?.path || !node.parentId) return;
  const place = await diskPlaceOf(ctx, accountId, node);
  const parent = await ctx.db.get(node.parentId);
  const into = parent ? await diskPlaceOf(ctx, accountId, parent) : null;
  if (!place?.path || !into || into.mount._id !== place.mount._id) return;
  const target = into.path ? `${into.path}/${nameOf(place.path)}` : nameOf(place.path);
  if (target === place.path || within(target, place.path)) return;
  const decision = await structureDecision(ctx, accountId, place.mount);
  if (decision === "ignore") return;
  await queueOp(ctx, accountId, place.mount, node._id, "move", place.path, target, decision === "ask" ? "approval-required" : "pending");
}

/**
 * A synced folder's folder deleted in the Library goes to the Recycle Bin on
 * the computer as the folder's recorded answer says: "Delete in both places"
 * sends it, "Only remove it from Spectra" leaves it, no answer yet asks.
 * Nothing is ever deleted outright.
 */
export async function folderTrashed(ctx: MutationCtx, accountId: Id<"accounts">, node: Doc<"orgNodes">) {
  if (node.kind !== "folder" || !node.bridgeFolder?.path) return;
  const place = await diskPlaceOf(ctx, accountId, node);
  if (!place?.path) return;
  const decision = await structureDecision(ctx, accountId, place.mount);
  if (decision === "ignore") return;
  // A create still waiting means the computer never had it.
  const waiting = await liveOp(ctx, node._id);
  if (waiting?.kind === "create" && waiting.state !== "claimed") {
    await ctx.db.patch(waiting._id, { state: "dropped", updatedAt: Date.now() });
    return;
  }
  const answer = await recordedAnswer(ctx, accountId, [{ kind: "mount", id: String(place.mount._id) }], "delete");
  if (answer === "spectra-only") return;
  await queueOp(ctx, accountId, place.mount, node._id, "trash", place.path, undefined, answer === "both" ? "pending" : "approval-required");
}

/**
 * A folder back from the Trash. A delete still waiting is withdrawn; one the
 * computer already made is undone by making the folder again (its files are
 * written back by the restore of each work).
 */
export async function folderRestored(ctx: MutationCtx, accountId: Id<"accounts">, node: Doc<"orgNodes">) {
  if (node.kind !== "folder" || !node.bridgeFolder?.path) return;
  const now = Date.now();
  for (const state of ["pending", "approval-required"] as const) {
    const waiting = await ctx.db.query("bridgeFolderOps").withIndex("by_node_state", (q) => q.eq("nodeId", node._id).eq("state", state)).take(5);
    for (const op of waiting) if (op.kind === "trash") await ctx.db.patch(op._id, { state: "dropped", updatedAt: now });
  }
  const done = await ctx.db.query("bridgeFolderOps").withIndex("by_node_state", (q) => q.eq("nodeId", node._id).eq("state", "done")).order("desc").first();
  if (done?.kind !== "trash") return;
  const place = await diskPlaceOf(ctx, accountId, node);
  if (place?.path) await queueOp(ctx, accountId, place.mount, node._id, "create", place.path, undefined, "pending");
}

/* ------------------------------------------------------------ the Bridge's side */

/** The next folder change for this computer, or null. Its hold is the caller's to check. */
export async function claimFolderOp(ctx: MutationCtx, device: Doc<"bridgeDevices">) {
  const now = Date.now();
  const due = await ctx.db.query("bridgeFolderOps")
    .withIndex("by_device_state_retry", (q) => q.eq("deviceId", device._id).eq("state", "pending").lte("retryAt", now))
    .take(20);
  const stuck = (await ctx.db.query("bridgeFolderOps")
    .withIndex("by_device_state_retry", (q) => q.eq("deviceId", device._id).eq("state", "claimed"))
    .take(20)).filter((op) => (op.claimedAt ?? 0) < now - CLAIM_REDRIVE_MS);
  // Parents before children: a new folder inside a new folder needs it made first.
  for (const op of [...due, ...stuck].sort((a, b) => a.createdAt - b.createdAt).slice(0, 20)) {
    const taken = await takeFolderOp(ctx, device, op, now);
    if (taken) return taken;
  }
  return null;
}

/** Hands out one folder change, or settles it when it can't go any more. */
async function takeFolderOp(ctx: MutationCtx, device: Doc<"bridgeDevices">, op: Doc<"bridgeFolderOps">, now: number) {
  const mount = await ctx.db.get(op.mountId);
  if (!foldersSync(mount) || mount.deviceId !== device._id) {
    await ctx.db.patch(op._id, { state: "failed", error: "The synced folder isn't on this computer any more.", updatedAt: now });
    return null;
  }
  // Taken again and again and never answered: it stops and says so, instead of being handed out forever.
  const unanswered = op.state === "claimed" ? op.attempts + 1 : op.attempts;
  if (op.state === "claimed" && unanswered >= UNANSWERED_CLAIMS_LIMIT) {
    await ctx.db.patch(op._id, { state: "failed", attempts: unanswered, claimToken: undefined, error: "The computer never finished this change.", updatedAt: now });
    return null;
  }
  // A folder delete from a while ago that takes many files with it asks again
  // first (the mass-change guard): the person may not remember it.
  if (op.kind === "trash" && op.state === "pending" && now - op.createdAt > CATCH_UP_AFTER_MS) {
    const inside = await ctx.db.query("workReplicas")
      .withIndex("by_device_mount_path", (q) => q.eq("deviceId", device._id).eq("mountId", mount._id).gt("relativePath", `${op.path}/`).lt("relativePath", `${op.path}/\uffff`))
      .take(HELD_FOLDER_COUNT);
    if (massChangeHeld([{ count: inside.length, kind: "delete" }], mount.fileCount ?? 0, "catch-up")) {
      await ctx.db.patch(op._id, { state: "approval-required", updatedAt: now });
      return null;
    }
  }
  const claimToken = crypto.randomUUID();
  await ctx.db.patch(op._id, { state: "claimed", attempts: unanswered, claimToken, claimedAt: now, updatedAt: now });
  return { opId: op._id, grantId: mount.grantId, kind: op.kind, path: op.path, targetPath: op.targetPath, claimToken };
}

/** The next folder change for this computer, or null. Newer Bridges ask for everything at once (bridgeSync.claimWork). */
export const claim = mutation({
  args: { credential: v.string() },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    if (await bridgeHold(ctx, device)) return { op: null };
    return { op: await claimFolderOp(ctx, device) };
  },
});

/** The computer made the change, or couldn't yet, or can't. */
export const complete = mutation({
  args: {
    credential: v.string(),
    opId: v.id("bridgeFolderOps"),
    claimToken: v.string(),
    outcome: v.union(v.literal("done"), v.literal("waiting"), v.literal("failed")),
    actualPath: v.optional(v.string()),
    folderId: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const op = await ctx.db.get(args.opId);
    if (!op || op.deviceId !== device._id || op.state !== "claimed" || op.claimToken !== args.claimToken) return { settled: false };
    const now = Date.now();
    if (args.outcome === "done") {
      await ctx.db.patch(op._id, { state: "done", claimToken: undefined, error: undefined, updatedAt: now });
      const node = await ctx.db.get(op.nodeId);
      if (node && op.kind !== "trash") {
        const actual = args.actualPath?.replaceAll("\\", "/") || op.targetPath || op.path;
        const mount = await ctx.db.get(op.mountId);
        const from = node.bridgeFolder?.mountId === op.mountId ? node.bridgeFolder.path : op.path;
        if (mount) await restampFolder(ctx, mount, from, actual);
        const now2 = await ctx.db.get(op.nodeId);
        await ctx.db.patch(op.nodeId, { bridgeFolder: { mountId: op.mountId, path: actual, fsId: args.folderId ?? now2?.bridgeFolder?.fsId } });
        // "Notes" was taken: the computer made "Notes (Spectra 2)", and the source's name wins.
        // Only its safe form on disk (a trailing dot dropped): Spectra keeps its own.
        if (now2 && now2.deletedAt === undefined && nameOf(actual) !== now2.name && nameOf(actual) !== safeSourceName(now2.name, "computer"))
          await renameNode(ctx, now2, nameOf(actual));
      }
      return { settled: true };
    }
    const attempts = op.attempts + 1;
    const retryAt = args.outcome === "waiting" ? sourceRetryAt(now, attempts) : null;
    await ctx.db.patch(op._id, retryAt === null
      ? { state: "failed", attempts, claimToken: undefined, error: args.error?.slice(0, 300), updatedAt: now }
      : { state: "pending", attempts, retryAt, claimToken: undefined, error: args.error?.slice(0, 300), updatedAt: now });
    return { settled: true };
  },
});

/** A folder at `from` is at `to` now: it, the folders in it and the files in it follow. */
async function restampFolder(ctx: MutationCtx, mount: Mount, from: string, to: string) {
  if (!from || from === to) return;
  const stamped = await ctx.db.query("orgNodes")
    .withIndex("by_bridge_folder", (q) => q.eq("bridgeFolder.mountId", mount._id).gt("bridgeFolder.path", `${from}/`).lt("bridgeFolder.path", `${from}/\uffff`))
    .take(FOLDER_REPORT_CAP);
  for (const node of stamped)
    if (node.bridgeFolder) await ctx.db.patch(node._id, { bridgeFolder: { ...node.bridgeFolder, path: rebase(node.bridgeFolder.path, from, to) } });
  const replicas = await ctx.db.query("workReplicas")
    .withIndex("by_device_mount_path", (q) => q.eq("deviceId", mount.deviceId).eq("mountId", mount._id).gt("relativePath", `${from}/`).lt("relativePath", `${from}/\uffff`))
    .take(REPLICAS_PER_RENAME);
  const now = Date.now();
  for (const replica of replicas)
    if (replica.relativePath) await patchReplica(ctx.db, replica._id, { relativePath: rebase(replica.relativePath, from, to), updatedAt: now });
}

/* ------------------------------------------------------------ computer → Library */

/**
 * The folders the computer sees in a synced folder, each with its file system
 * id. A folder whose id is known at a new path was renamed or moved there: the
 * same Library folder is renamed (always: the source's name wins) and moved
 * (when moves follow the computer, and only if the person hasn't put it
 * somewhere else in the Library). A new folder comes in by itself when new
 * files do. One that is gone, in a complete report, goes to Spectra's Trash
 * once it's empty: the files in it go through the mass-change guard first.
 * `again` asks the Bridge to report the same list next time too.
 */
export const report = mutation({
  args: {
    credential: v.string(),
    mountId: v.id("bridgeMounts"),
    folders: v.array(v.object({ path: v.string(), folderId: v.string() })),
    complete: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    const mount = await ctx.db.get(args.mountId);
    if (!foldersSync(mount) || mount.deviceId !== device._id) return { again: false, renamed: 0, made: 0, trashed: 0 };
    // Waiting to learn whether it is a folder already synced online (sourcePlaces.ts): no folders yet, the Bridge reports again.
    if ((mount.placingUntil ?? 0) > Date.now()) return { again: true, renamed: 0, made: 0, trashed: 0 };
    if (args.folders.length > FOLDER_REPORT_CAP) throw new Error("BRIDGE_FOLDER_REPORT_TOO_LARGE");
    const policy = withFolderSync(await computeEffectivePolicy(ctx, actor.accountId, { account: String(actor.accountId), mount: String(mount._id) }), mount);
    const movesFollow = policy.structure === "mirror-from-disk" || policy.structure === "mirror-both";
    const reported = args.folders
      .map((folder) => ({ path: folder.path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, ""), folderId: folder.folderId }))
      .filter((folder) => folder.path && !folder.path.split("/").includes(".."))
      // A tool's own folder (node_modules, .git, build output…) never becomes a Library folder.
      .filter((folder) => !folder.path.split("/").some(skipsFolderByName))
      // Outer folders first: a renamed parent is settled before its children are looked at.
      .sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path));
    const stamped = (await ctx.db.query("orgNodes")
      .withIndex("by_bridge_folder", (q) => q.eq("bridgeFolder.mountId", mount._id))
      .take(FOLDER_REPORT_CAP)).filter((node) => node.accountId === actor.accountId && node.kind === "folder" && node.bridgeFolder?.path);
    const byFs = new Map<string, Doc<"orgNodes">>();
    const byPath = new Map<string, Doc<"orgNodes">>();
    const remember = (node: Doc<"orgNodes">) => {
      if (node.bridgeFolder?.fsId) byFs.set(node.bridgeFolder.fsId, node);
      if (node.bridgeFolder?.path && (node.deletedAt === undefined || !byPath.has(node.bridgeFolder.path))) byPath.set(node.bridgeFolder.path, node);
    };
    for (const node of stamped) remember(node);
    const seen = new Set<string>();
    let renamed = 0, made = 0, trashed = 0, again = false;
    for (const folder of reported) {
      const known = byFs.get(folder.folderId);
      if (known && known.bridgeFolder && known.bridgeFolder.path !== folder.path) {
        seen.add(known._id);
        const from = known.bridgeFolder.path;
        await restampFolder(ctx, mount, from, folder.path);
        for (const node of stamped) {
          if (node._id !== known._id && node.bridgeFolder && within(node.bridgeFolder.path, from)) {
            node.bridgeFolder = { ...node.bridgeFolder, path: rebase(node.bridgeFolder.path, from, folder.path) };
            remember(node);
          }
        }
        known.bridgeFolder = { ...known.bridgeFolder, path: folder.path };
        await ctx.db.patch(known._id, { bridgeFolder: known.bridgeFolder });
        remember(known);
        renamed += 1;
        if (known.deletedAt !== undefined) continue;
        // A change Spectra asked for is already where the person put it.
        const inFlight = await liveOp(ctx, known._id);
        if (!inFlight && movesFollow && parentOf(from) !== parentOf(folder.path)) {
          const oldParent = parentOf(from)
            ? byPath.get(parentOf(from))?._id
            : await mountPathBase(ctx, actor.accountId, mount.rootOrgNodeId!, from.split("/"));
          if (known.parentId === oldParent) {
            const into = await ensureMountFolder(ctx, actor, { _id: mount._id, rootOrgNodeId: mount.rootOrgNodeId! }, parentOf(folder.path).split("/").filter(Boolean));
            if (into !== known._id) await moveNode(ctx, known, { parentId: into });
          }
        }
        const current = await ctx.db.get(known._id);
        // The disk's safe form of Spectra's name is no rename: Spectra keeps its own.
        if (current && current.name !== nameOf(folder.path) && safeSourceName(current.name, "computer") !== nameOf(folder.path))
          await renameNode(ctx, current, nameOf(folder.path));
        continue;
      }
      if (known) {
        seen.add(known._id);
        continue;
      }
      const atPath = byPath.get(folder.path);
      if (atPath) {
        seen.add(atPath._id);
        await ctx.db.patch(atPath._id, { bridgeFolder: { mountId: mount._id, path: folder.path, fsId: folder.folderId } });
        atPath.bridgeFolder = { mountId: mount._id, path: folder.path, fsId: folder.folderId };
        remember(atPath);
        continue;
      }
      // A Library folder already at that place (an online sync's, say, that this
      // computer folder joined) stands for it, whatever discovery says: nothing new comes in.
      const chain = await mountFolderChain(ctx, actor.accountId, { _id: mount._id, rootOrgNodeId: mount.rootOrgNodeId! }, folder.path.split("/"));
      const there = chain.whole ? await ctx.db.get(chain.nodeIds[chain.nodeIds.length - 1]!) : null;
      if (there && there._id !== mount.rootOrgNodeId && there.kind === "folder") {
        const standsFor = there.bridgeFolder ? await ctx.db.get(there.bridgeFolder.mountId) : null;
        if (standsFor?.state !== "active") {
          seen.add(there._id);
          there.bridgeFolder = { mountId: mount._id, path: folder.path, fsId: folder.folderId };
          await ctx.db.patch(there._id, { bridgeFolder: there.bridgeFolder });
          remember(there);
          continue;
        }
      }
      if (policy.discovery !== "auto") continue;
      if (made >= NEW_FOLDERS_PER_REPORT) {
        again = true;
        continue;
      }
      const nodeId = await ensureMountFolder(ctx, actor, { _id: mount._id, rootOrgNodeId: mount.rootOrgNodeId! }, folder.path.split("/"));
      const node = await ctx.db.get(nodeId);
      if (node && node._id !== mount.rootOrgNodeId) {
        await ctx.db.patch(nodeId, { bridgeFolder: { mountId: mount._id, path: folder.path, fsId: folder.folderId } });
        node.bridgeFolder = { mountId: mount._id, path: folder.path, fsId: folder.folderId };
        seen.add(node._id);
        remember(node);
        made += 1;
      }
    }
    // Gone from the computer. Only a complete walk says so, and only folders
    // the computer has told us about before (they carry its id).
    if (args.complete && movesFollow) {
      for (const node of stamped) {
        if (seen.has(node._id) || node.deletedAt !== undefined || !node.bridgeFolder?.fsId) continue;
        if (await liveOp(ctx, node._id)) continue;
        const child = await ctx.db.query("orgNodes")
          .withIndex("by_account_parent_live_order", (q) => q.eq("accountId", actor.accountId).eq("parentId", node._id).eq("deletedAt", undefined))
          .first();
        if (child) {
          again = true;
          continue;
        }
        await trashNode(ctx, node);
        trashed += 1;
      }
    }
    return { again, renamed, made, trashed };
  },
});

/* ------------------------------------------------------------ Needs you */

/**
 * "Try again" on a save that stopped: the newest stopped save of that file
 * goes back to the computer at once, with fresh tries. A newer save already
 * on its way makes it moot.
 */
export async function retryBridgeWrite(ctx: MutationCtx, accountId: Id<"accounts">, causeKey: string) {
  const replicaId = ctx.db.normalizeId("workReplicas", causeKey.replace(/^write:/, ""));
  if (!replicaId) return false;
  const [stopped, queued] = await Promise.all([
    ctx.db.query("bridgeWriteRequests").withIndex("by_replica_state", (q) => q.eq("replicaId", replicaId).eq("state", "failed")).order("desc").first(),
    ctx.db.query("bridgeWriteRequests").withIndex("by_replica_state", (q) => q.eq("replicaId", replicaId).eq("state", "pending")).first(),
  ]);
  if (!stopped || stopped.accountId !== accountId) return false;
  const now = Date.now();
  if (queued) {
    await settleNeedsYou(ctx, accountId, causeKey);
    return true;
  }
  await ctx.db.patch(stopped._id, {
    state: "pending", attemptCount: 0, failedTries: undefined, unansweredClaims: undefined, retryAt: now, errorCode: undefined, errorMessage: undefined,
    expiresAt: now + BRIDGE_WRITE_EXPIRES_MS, updatedAt: now,
  });
  return true;
}

/** "Try again" in Needs you: the change goes back to the computer at once. */
export async function retryFolderOp(ctx: MutationCtx, accountId: Id<"accounts">, causeKey: string) {
  const id = ctx.db.normalizeId("bridgeFolderOps", causeKey.replace(/^folder:/, ""));
  const op = id ? await ctx.db.get(id) : null;
  if (!op || op.accountId !== accountId || op.state !== "failed") return false;
  await ctx.db.patch(op._id, { state: "pending", attempts: 0, retryAt: Date.now(), error: undefined, updatedAt: Date.now() });
  return true;
}
