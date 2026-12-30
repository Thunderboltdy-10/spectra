import { v } from "convex/values";
import { settleAccountConflicts, settleAgreedConflicts } from "./agreedConflicts";
import { attachComputerRoute, sameFileOnline, sourceAtPlace, sourceRoot } from "./sourcesShared";
import { holdForPlaces } from "./sourcePlaces";
import { relateComputerRoute, walkedFolderAt } from "./nestedSources";
import { deleteLiveState } from "./artifactLiveState";
import { dropWriteRequestBase, insertWriteRequest, writeRequestBase } from "./bridgeWriteBase";
import { query } from "./functions";
import { internal } from "./_generated/api";
import { internalMutation, mutation } from "./orgNodeMutation";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { getActorForAccountId, getAuthenticatedActor } from "./identityShared";
import { activeDevice, digest, requireDevice } from "./bridgeAuth";
import { moveSignal } from "./deviceMovesShared";
import { createFolderNode, placeSourceNode, purgeNode, purgeSourceNodes, trashNode, findNodesForSource, findPrimaryNode, moveNode, renameNode, restoreTrashedNode, ensureGeneralNode, isGeneralWorkspace, artifactSummaryFor, ARTIFACT_SUMMARY_READ_MODEL_VERSION } from "./orgTreeShared";
import { z } from "zod";
import {
  activeReplicaWriteTarget,
  chooseReplicaContinuity,
  sameFileCandidates,
} from "./bridgeIdentity";
import { artifactLifecycle, evaluateArtifactWriteAuthority, loadArtifactAuthority } from "./authorityShared";
import { enqueueNativeOutbox, nudgeNativeOutbox } from "./nativeOutbox";
import { assertPayloadWriteAllowed, computeEffectivePolicy, copyOverride } from "./syncPolicy";
import { decideMissingResourceAction, policyIncludesPath, withFolderSync } from "../shared/sync-policy";
import type { SyncPolicyValues } from "../shared/sync-policy";
import { formatByteCount } from "../shared/human-format";
import { sourceDate } from "../shared/work-edit";
import { signAgentHubTicket } from "../shared/agent-hub-ticket.mjs";
import {
  classWorkspaceNodes,
  ensureMountFolder,
  matchClass,
  mountPathBase,
  restampMountFolders,
  sameCloudPlace,
  type SyncedRoot,
  twinMounts,
} from "./bridgePlacement";
import {
  BRIDGE_CLAIM_REDRIVE_MS,
  BRIDGE_WRITE_EXPIRES_MS,
  deriveSyncIdempotencyKey,
  localMaterializationTarget,
} from "../shared/replica-truth";
import { syncRetryAt } from "../shared/sync-retry-policy";
import { lockedRetryAt, writerStops } from "../shared/sync-protocol";
import { WRITER_STOPPED } from "./needsYou";
import { noteSourceDelete, sourceDeleteUndone } from "./sourceDeletes";
import { untrashAtSource } from "./cloudSyncShared";
import {
  retireSupersededExternalOperations,
  verifyReconciledExternalOperations,
} from "./syncOperationLifecycle";
import { nativeSaveReceiptValidator } from "./nativeOfficeValidators";
import { validateNativeSaveReceipt, type NativeSaveReceipt } from "../shared/native-office-contract";
import { storageHasOtherBinding } from "./durableStorageBindings";
import { blobUploadAddress, forgetBlob, payloadReceipt, payloadReadUrl, storedPayloadFacts } from "./blobStore";
import { recordMeterEvent } from "./metering";
import { assertStorageRoom } from "./limitsShared";
import { addUploadBytes, uploadsHeld } from "./costCanary";
import { normalizeSha256 } from "../shared/intake-integrity";
import { bridgeWriteForTarget, settleRunNativeOutcome, syncOperationForBridgeWrite } from "./bridgeWriteOperations";
import { claimFolderOp } from "./bridgeFolders";
import { claimStructureRequest, UNANSWERED_CLAIMS_LIMIT } from "./bridgeStructure";
import { platformStopped } from "./platformControls";
import { assertBridgeMaySend, bridgeHold, touchDevice } from "./bridgeGate";
import { deleteReplica, patchReplica, readProjectionBase } from "./replicaProjectionBase";
import { carriesNativePayload, isKeptAsIsFormat, isOneNoteFormat, isSyncableNativeFormat } from "../shared/native-formats";
import { filenameFromRelativePath } from "../shared/native-filename";

const displayName = (name: string, nativeFormat: string) => filenameFromRelativePath(name, nativeFormat);

type WriteCompletionState = "pending" | "verified" | "failed" | "conflicted";

function validateWriteReceipt(
  receipt: unknown,
  request: Doc<"bridgeWriteRequests">,
  work: Doc<"spectraArtifacts">,
  replica?: Doc<"workReplicas"> | null,
): NativeSaveReceipt | undefined {
  if (receipt === undefined) return undefined;
  return validateNativeSaveReceipt(receipt, {
    artifactId: String(request.workId),
    baseRevision: request.baseRevision,
    targetRevision: request.targetRevision,
    resultPayloadHash: request.contentHash,
    target: { regionIds: request.regionIds, partNames: request.partNames },
    // The watcher can observe the result before this receipt arrives. The
    // receipt still proves the queued base, never that mutable observation.
    basePayloadHash: /^[a-f0-9]{64}$/.test(request.baseRevision)
      ? request.baseRevision
      : undefined,
    nativeFormat: replica?.nativeFormat ?? work.nativeFormat,
  });
}

async function writeRevisionStillApplicable(
  ctx: MutationCtx,
  request: Doc<"bridgeWriteRequests">,
  replica: Doc<"workReplicas"> | null,
  readbackRevision?: string,
) {
  if (!replica) return false;
  if (replica.revision === request.baseRevision) return true;
  // Both say the file has never been written, in the two ways that was once said.
  if (replica.revision.startsWith("new:") && request.baseRevision?.startsWith("new:")) return true;
  // A change set's readback can arrive by discovery before its acknowledgement.
  if (readbackRevision) return replica.revision === readbackRevision;
  // After replace/restart, discovery or upload can beat the durable ack.
  // Accept only the exact queued bytes, with their retained payload binding.
  // Metadata-only discovery need not attach that payload to the local row.
  if (replica.revision !== request.targetRevision ||
      replica.contentHash !== request.contentHash ||
      request.targetRevision !== request.contentHash) return false;
  const payloadId = ctx.db.normalizeId("payloadObjects", request.payloadRef);
  const payload = payloadId ? await ctx.db.get(payloadId) : null;
  return Boolean(payload && payload.accountId === request.accountId &&
    payload.state === "active" && payload.hash === request.contentHash);
}

/**
 * What a Bridge waits on. A live subscription costs nothing while nothing
 * changes, so the Bridge only claims work when there is some. `busy` means
 * this computer has queued work to retry; a pending transition only wakes it,
 * since another computer may be the one holding that file.
 */
export const workSignal = query({
  args: { credential: v.string() },
  handler: async (ctx, args) => {
    const device = await activeDevice(ctx, args.credential);
    if (!device) throw new Error("BRIDGE_CREDENTIAL_INVALID");
    const hold = await bridgeHold(ctx, device);
    // Held: nothing wakes it. A Bridge that knows `hold` stops sending too and
    // keeps its changes; an older one finds nothing to claim.
    if (hold) return { busy: false, write: null, fs: null, transition: null, export: null, retryAt: null, askedAt: device.syncNowAt ?? null, move: null, awaiting: null, shared: null, hold };
    const [write, dueWrite, fs, dueFs, transition, exportRequest, works, folderOp] = await Promise.all([
      // The newest, so one more save behind a file Office holds still wakes it.
      ctx.db.query("bridgeWriteRequests").withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "pending")).order("desc").first(),
      ctx.db.query("bridgeWriteRequests").withIndex("by_device_state_retry", (q) => q.eq("deviceId", device._id).eq("state", "pending")).first(),
      ctx.db.query("bridgeFsRequests").withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "pending")).order("desc").first(),
      ctx.db.query("bridgeFsRequests").withIndex("by_device_state_retry", (q) => q.eq("deviceId", device._id).eq("state", "pending")).first(),
      ctx.db.query("storageStrategyTransitions").withIndex("by_account_state", (q) => q.eq("accountId", device.accountId).eq("state", "pending")).first(),
      ctx.db.query("workReplicas").withIndex("by_device_export", (q) => q.eq("deviceId", device._id).gt("exportRequestedAt", 0)).first(),
      moveSignal(ctx, device.accountId),
      // Folder changes from the Library (bridgeFolders.ts), the next one due first.
      ctx.db.query("bridgeFolderOps").withIndex("by_device_state_retry", (q) => q.eq("deviceId", device._id).eq("state", "pending")).first(),
    ]);
    const now = Date.now();
    const retryAt = [dueWrite?.retryAt, ...[dueFs?.retryAt, folderOp?.retryAt].map((at) => (at ?? 0) > now ? at : undefined)]
      .filter((at): at is number => typeof at === "number")
      .sort((a, b) => a - b)[0];
    return {
      busy: Boolean(write || fs || exportRequest || folderOp),
      write: write?._id ?? null,
      // A folder change wakes it the way a file's does; older Bridges find nothing to claim.
      fs: fs?._id ?? folderOp?._id ?? null,
      transition: transition?._id ?? null,
      // Older Bridges read only the fields above; this one is OneNote's.
      export: exportRequest?._id ?? null,
      // When the first waiting save may be tried again, so it is tried then.
      retryAt: retryAt ?? null,
      // "Sync now" was pressed: files a Bridge holds back for a while are tried at once.
      askedAt: device.syncNowAt ?? null,
      // Works to take in or send up: works the Bridge moves with no page open.
      ...works,
      hold: null,
    };
  },
});

const AGENT_HUB_TICKET_MS = 10 * 60_000;

/** One-time legacy migration: only the paired account's explicit work ids. */
export const ownedStoredWorks = query({
  args: { credential: v.string(), artifactIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    z.array(z.string()).max(100).parse(args.artifactIds);
    const { device } = await requireDevice(ctx, args.credential);
    const artifactIds: Id<"spectraArtifacts">[] = [];
    for (const id of new Set(args.artifactIds)) {
      const artifactId = ctx.db.normalizeId("spectraArtifacts", id);
      if (!artifactId) continue;
      const summary = await artifactSummaryFor(ctx, artifactId);
      const owner = summary?.readModelVersion === ARTIFACT_SUMMARY_READ_MODEL_VERSION
        ? summary.ownerAccountId : (await ctx.db.get(artifactId))?.ownerAccountId;
      if (owner === device.accountId) artifactIds.push(artifactId);
    }
    return { accountId: device.accountId, artifactIds };
  },
});

/**
 * A short-lived ticket for the agent hub, for the Bridge that holds this
 * device's credential. It names the account the hub may route to this computer.
 */
export const agentHubTicket = mutation({
  args: { credential: v.string() },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const url = process.env.SPECTRA_AGENT_HUB_URL?.trim();
    const secret = process.env.SPECTRA_COLLAB_BRIDGE_KEY;
    if (!url || !secret) return { url: null, ticket: null, accountId: device.accountId };
    // `device`: a page elsewhere names the computer it wants to reach.
    const ticket = await signAgentHubTicket({ sub: String(device.accountId), device: String(device._id), exp: Date.now() + AGENT_HUB_TICKET_MS }, secret);
    return { url, ticket, accountId: device.accountId };
  },
});

type BridgeActor = NonNullable<Awaited<ReturnType<typeof getAuthenticatedActor>>>;

async function hasArtifactModify(
  ctx: Parameters<typeof getActorForAccountId>[0],
  actor: BridgeActor,
  workId: Id<"spectraArtifacts">,
) {
  const access = await evaluateArtifactWriteAuthority(ctx, actor, workId);
  return access.allowed && access.capabilities.includes("modify");
}

async function requireArtifactModify(
  ctx: Parameters<typeof getActorForAccountId>[0],
  actor: BridgeActor,
  workId: Id<"spectraArtifacts">,
) {
  if (!(await hasArtifactModify(ctx, actor, workId))) throw new Error("WORK_NOT_FOUND");
}

/**
 * Link a folder on this computer to the same folder synced from another
 * computer, when the two paths differ so Spectra couldn't tell on its own
 * (OneDrive under a different user folder, say). Files brought in from both
 * become one work each, with a copy on each computer; the duplicates go to
 * the Trash, where they can still be restored.
 */
export const linkSameFolder = mutation({
  args: { mountId: v.id("bridgeMounts"), twinMountId: v.id("bridgeMounts") },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const [mount, twin] = await Promise.all([ctx.db.get(args.mountId), ctx.db.get(args.twinMountId)]);
    if (!mount || !twin || mount.accountId !== actor.accountId || twin.accountId !== actor.accountId) throw new Error("MOUNT_NOT_FOUND");
    if (mount.deviceId === twin.deviceId || mount.state === "revoked" || twin.state === "revoked") throw new Error("MOUNT_LINK_INVALID");
    if (mount.selectedFile !== twin.selectedFile || twin.linkedToMountId === mount._id) throw new Error("MOUNT_LINK_INVALID");
    await ctx.db.patch(mount._id, { linkedToMountId: twin._id, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.bridgeSync.mergeLinkedFolder, { mountId: mount._id });
    return null;
  },
});

/** Stop treating the two folders as one. What was merged stays merged. */
export const unlinkSameFolder = mutation({
  args: { mountId: v.id("bridgeMounts") },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const mount = await ctx.db.get(args.mountId);
    if (!mount || mount.accountId !== actor.accountId) throw new Error("MOUNT_NOT_FOUND");
    if (mount.linkedToMountId) await ctx.db.patch(mount._id, { linkedToMountId: undefined, updatedAt: Date.now() });
    for (const other of await ctx.db.query("bridgeMounts").withIndex("by_linked_to", (q) => q.eq("linkedToMountId", mount._id)).take(10))
      if (other.accountId === actor.accountId) await ctx.db.patch(other._id, { linkedToMountId: undefined, updatedAt: Date.now() });
    return null;
  },
});

/** How many of a folder's files are read to see that two folders are one. */
const TWIN_EVIDENCE = 100;

/**
 * Two computers that already brought in one cloud folder each, told apart by
 * their paths, become one set of works: the later joins the earlier. Where no
 * computer can tell whose drive it is, a file they share has to say so first.
 */
export const joinCloudTwin = internalMutation({
  args: { mountId: v.id("bridgeMounts") },
  handler: async (ctx, args) => {
    const mount = await ctx.db.get(args.mountId);
    if (!mount?.cloudKey || mount.state !== "active") return null;
    const twin = (await twinMounts(ctx, mount.accountId, mount)).find((candidate) => candidate.state === "active" && candidate.cloudKey === mount.cloudKey);
    if (!twin) return null;
    const [joining, kept] = mount.createdAt > twin.createdAt ? [mount, twin] : [twin, mount];
    const oneFolder = joining.rootOrgNodeId === kept.rootOrgNodeId && !joining.selectedFile;
    if (oneFolder) return null;
    // Both name their drive, and it is the same: one folder. Otherwise a file they share says so.
    const oneDrive = joining.driveKey && kept.driveKey ? joining.driveKey === kept.driveKey : joining.cloudAccount && joining.cloudAccount === kept.cloudAccount;
    if (!oneDrive) {
      let shared = false;
      const files = await ctx.db.query("workReplicas").withIndex("by_mount", (q) => q.eq("mountId", joining._id)).take(TWIN_EVIDENCE);
      for (const file of files) {
        if (!file.relativePath || !file.contentHash) continue;
        const relativePath = file.relativePath;
        const other = await ctx.db.query("workReplicas")
          .withIndex("by_device_mount_path", (q) => q.eq("deviceId", kept.deviceId).eq("mountId", kept._id).eq("relativePath", relativePath))
          .first();
        if (other?.contentHash !== file.contentHash) continue;
        shared = true;
        break;
      }
      if (!shared) return null;
    }
    await ctx.scheduler.runAfter(0, internal.bridgeSync.mergeLinkedFolder, { mountId: joining._id, twinId: kept._id });
    return null;
  },
});

const MERGE_PAGE = 100;

/**
 * Merge a linked folder into its twin, a page at a time. First each copy whose
 * file the twin already brought in joins the twin's work (the duplicate work
 * goes to the Trash); then whatever is left in this folder's Library folder
 * moves to the same place under the twin's, and the emptied folder goes.
 */
export const mergeLinkedFolder = internalMutation({
  // `twinId`: the folder to join when it was told by its place in a cloud drive rather than by hand.
  args: { mountId: v.id("bridgeMounts"), twinId: v.optional(v.id("bridgeMounts")), cursor: v.optional(v.string()), phase: v.optional(v.literal("tree")) },
  handler: async (ctx, args) => {
    const mount = await ctx.db.get(args.mountId);
    const twinId = args.twinId ?? mount?.linkedToMountId;
    const twin = twinId ? await ctx.db.get(twinId) : null;
    if (!mount || !twin || twin.state === "revoked" || mount.state === "revoked") return null;
    const actor = await getActorForAccountId(ctx, mount.accountId);
    if (!actor) return null;
    if (args.phase !== "tree") {
      const page = await ctx.db.query("workReplicas")
        .withIndex("by_mount", (q) => q.eq("mountId", mount._id))
        .paginate({ cursor: args.cursor ?? null, numItems: MERGE_PAGE });
      const now = Date.now();
      for (const replica of page.page) {
        if (replica.kind !== "local" || !replica.relativePath || replica.deviceId !== mount.deviceId) continue;
        const relativePath = replica.relativePath;
        const twinReplica = (await ctx.db.query("workReplicas")
          .withIndex("by_device_mount_path", (q) => q.eq("deviceId", twin.deviceId).eq("mountId", twin._id).eq("relativePath", relativePath))
          .take(5)).find((row) => row.kind === "local");
        if (!twinReplica || twinReplica.workId === replica.workId) continue;
        const work = await ctx.db.get(twinReplica.workId);
        if (!work || work.status === "deleted" || work.ownerAccountId !== mount.accountId) continue;
        const duplicate = replica.workId;
        await ctx.db.patch(replica._id, {
          workId: twinReplica.workId,
          revision: twinReplica.revision,
          baseRevision: twinReplica.baseRevision,
          contentHash: twinReplica.contentHash,
          payloadRef: twinReplica.payloadRef,
          updatedAt: now,
        });
        const left = await ctx.db.query("workReplicas").withIndex("by_work", (q) => q.eq("workId", duplicate)).first();
        if (!left)
          for (const node of await findNodesForSource(ctx, "work", String(duplicate)))
            if (node.accountId === mount.accountId && node.deletedAt === undefined) await trashNode(ctx, node);
      }
      await ctx.scheduler.runAfter(0, internal.bridgeSync.mergeLinkedFolder, page.isDone
        ? { mountId: mount._id, twinId: args.twinId, phase: "tree" as const }
        : { mountId: mount._id, twinId: args.twinId, cursor: page.continueCursor });
      return null;
    }
    const oldRootId = mount.rootOrgNodeId;
    const twinRootId = twin.rootOrgNodeId;
    if (!twinRootId || mount.selectedFile) return null;
    if (!oldRootId || oldRootId === twinRootId) {
      if (!oldRootId) await ctx.db.patch(mount._id, { rootOrgNodeId: twinRootId, updatedAt: Date.now() });
      return null;
    }
    // Walk this folder's Library tree for anything still in it.
    const found: Array<{ node: Doc<"orgNodes">; path: string[] }> = [];
    const queue: Array<{ id: Id<"orgNodes">; path: string[] }> = [{ id: oldRootId, path: [] }];
    let visited = 0;
    while (queue.length && found.length < MERGE_PAGE && visited < 300) {
      const { id, path } = queue.shift()!;
      visited++;
      const children = await ctx.db.query("orgNodes")
        .withIndex("by_account_parent_order", (q) => q.eq("accountId", mount.accountId).eq("parentId", id))
        .take(200);
      for (const child of children) {
        if (child.deletedAt !== undefined) continue;
        if (child.kind === "folder") queue.push({ id: child._id, path: [...path, child.name] });
        else if (found.length < MERGE_PAGE) found.push({ node: child, path });
      }
    }
    for (const { node, path } of found) {
      const parent = await ensureMountFolder(ctx, actor, { _id: twin._id, rootOrgNodeId: twinRootId }, path);
      if (node.parentId !== parent) await moveNode(ctx, node, { parentId: parent });
    }
    if (found.length) {
      await ctx.scheduler.runAfter(0, internal.bridgeSync.mergeLinkedFolder, { mountId: mount._id, twinId: args.twinId, phase: "tree" as const });
      return null;
    }
    await ctx.db.patch(mount._id, { rootOrgNodeId: twinRootId, updatedAt: Date.now() });
    const oldRoot = await ctx.db.get(oldRootId);
    const stillUsed = await ctx.db.query("bridgeMounts")
      .withIndex("by_account_state", (q) => q.eq("accountId", mount.accountId))
      .filter((q) => q.and(q.eq(q.field("rootOrgNodeId"), oldRootId), q.neq(q.field("state"), "revoked")))
      .first();
    if (oldRoot && oldRoot.deletedAt === undefined && !stillUsed) await trashNode(ctx, oldRoot);
    return null;
  },
});

async function mountRootFor(
  ctx: MutationCtx,
  actor: { accountId: Id<"accounts">; schoolId: Id<"schools"> },
  mount: { rootLabel: string; rootKey: string; selectedFile?: string; cloudKey?: string; cloudAccount?: string; driveKey?: string },
): Promise<{ rootNodeId: Id<"orgNodes">; earlier?: Doc<"bridgeMounts"> }> {
  const { rootLabel, rootKey, selectedFile } = mount;
  const retiredDevices = await ctx.db.query("bridgeDevices")
    .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "revoked"))
    .take(50);
  // A computer set up again may have another user name: its cloud folders are told by their place in the drive.
  const cloudMounts = mount.cloudKey ? await sameCloudPlace(ctx, actor.accountId, mount) : [];
  for (const retired of retiredDevices) {
    const earlier = await ctx.db.query("bridgeMounts")
      .withIndex("by_device_root_key", (q) => q.eq("deviceId", retired._id).eq("rootKey", rootKey))
      .unique() ?? cloudMounts.find((candidate) => candidate.deviceId === retired._id);
    const root = earlier?.rootOrgNodeId ? await ctx.db.get(earlier.rootOrgNodeId) : null;
    if (root && root.accountId === actor.accountId && earlier?.selectedFile === selectedFile) {
      if (root.deletedAt !== undefined) await restoreTrashedNode(ctx, root);
      return { rootNodeId: root._id, earlier: earlier! };
    }
  }
  if (selectedFile) {
    // Files share General; each mount still grants only its selected basename.
    const { node } = await ensureGeneralNode(ctx, actor.accountId, actor.schoolId);
    return { rootNodeId: node._id };
  }
  const rootNode = await createFolderNode(ctx, { accountId: actor.accountId, schoolId: actor.schoolId, name: rootLabel, parentId: await mountPlaceFor(ctx, actor, rootLabel), fromSource: true });
  return { rootNodeId: rootNode._id };
}

/** Whether a node is General, where synced folders land when nothing else fits. */
async function isGeneralPlace(ctx: MutationCtx, nodeId: Id<"orgNodes">) {
  const node = await ctx.db.get(nodeId);
  if (!node || node.kind !== "workspace" || !node.sourceId) return false;
  const workspaceId = ctx.db.normalizeId("spectraWorkspaces", node.sourceId);
  const workspace = workspaceId ? await ctx.db.get(workspaceId) : null;
  return !!workspace && isGeneralWorkspace(workspace);
}

/**
 * The place a synced folder lands in: the class it is named for, else the
 * top of the Library, beside the person's own folders.
 */
async function mountPlaceFor(
  ctx: MutationCtx,
  actor: { accountId: Id<"accounts">; schoolId: Id<"schools"> },
  rootLabel: string,
): Promise<Id<"orgNodes"> | null> {
  const classNode = matchClass(rootLabel, await classWorkspaceNodes(ctx, actor.accountId));
  return classNode?._id ?? null;
}

async function failStorageTransitionForRequest(
  ctx: MutationCtx,
  request: Doc<"bridgeWriteRequests">,
  errorCode: string,
  now: number,
  state: "failed" | "conflicted" = "failed",
) {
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
    .withIndex("by_account_scope", (q) => q.eq("accountId", transition.accountId).eq("scopeKind", "item").eq("scopeId", String(transition.workId)))
    .unique();
  if (policy && before.hadItemPolicy && before.policy)
    await ctx.db.patch(policy._id, { ...before.policy, updatedAt: now });
  else if (policy) await ctx.db.delete(policy._id);
  await ctx.db.patch(transition._id, { state, errorCode, updatedAt: now });
}

async function failBridgeWriteForRevokedAccess(
  ctx: MutationCtx,
  request: Doc<"bridgeWriteRequests">,
  now: number,
) {
  const errorCode = "permission-revoked";
  await ctx.db.patch(request._id, {
    state: "failed",
    errorCode,
    errorMessage: "Access to this artifact was revoked before the Bridge save completed.",
    claimedAt: undefined,
    updatedAt: now,
  });
  const operation = await syncOperationForBridgeWrite(ctx, request);
  if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode, updatedAt: now });
  const replica = await ctx.db.get(request.replicaId);
  if (replica) await ctx.db.patch(replica._id, { state: "error", errorCode, errorAt: now, updatedAt: now });
  await failStorageTransitionForRequest(ctx, request, errorCode, now);
}

const DELETED_WORK_ERROR = "work-no-longer-exists";
const DELETED_WORK_MESSAGE = "The artifact no longer exists. Try again with another item.";

/** Terminalize a native write when deletion wins the race with the Bridge. */
async function failWriteForMissingWork(
  ctx: MutationCtx,
  request: Doc<"bridgeWriteRequests">,
  now: number,
) {
  const [operation, replica] = await Promise.all([
    syncOperationForBridgeWrite(ctx, request),
    ctx.db.get(request.replicaId),
  ]);
  await ctx.db.patch(request._id, {
    state: "failed",
    errorCode: DELETED_WORK_ERROR,
    errorMessage: DELETED_WORK_MESSAGE,
    claimedAt: undefined,
    retryAt: undefined,
    updatedAt: now,
  });
  if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode: DELETED_WORK_ERROR, updatedAt: now });
  if (replica) {
    await patchReplica(ctx.db, replica._id, {
      state: "unavailable",
      unavailableReason: DELETED_WORK_ERROR,
      errorCode: DELETED_WORK_ERROR,
      errorMessage: DELETED_WORK_MESSAGE,
      errorAt: now,
      payloadRef: undefined,
      pendingPayloadRef: undefined,
      pendingContentHash: undefined,
      pendingBaseRevision: undefined,
      projectionBasePayloadRef: undefined,
      projectionBaseRevision: undefined,
      projectionBaseContent: undefined,
      projectionBaseContentHash: undefined,
      projectionBaseTextIndex: undefined,
      projectionBaseFidelityMap: undefined,
      updatedAt: now,
    });
  }
  await failStorageTransitionForRequest(ctx, request, DELETED_WORK_ERROR, now);
}

/**
 * A replica moving to the folder that now covers it. The earlier selection
 * retires once nothing is left in it, so Devices lists the file in one place.
 */
async function takeOverFromMount(
  ctx: MutationCtx,
  actor: { accountId: Id<"accounts">; schoolId: Id<"schools"> },
  deviceId: Id<"bridgeDevices">,
  replica: Doc<"workReplicas">,
  mount: Doc<"bridgeMounts">,
  relativePath: string,
  node: Doc<"orgNodes"> | null,
) {
  const previous = replica.mountId ? await ctx.db.get(replica.mountId) : null;
  if (!previous || previous.deviceId !== deviceId) return;
  const now = Date.now();
  await ctx.db.patch(replica._id, { mountId: mount._id, relativePath, updatedAt: now });
  const path = relativePath.replaceAll("\\", "/");
  const parts = path.split("/").filter(Boolean);
  parts.pop();
  const within = replica.relativePath?.replaceAll("\\", "/");
  // A smaller folder keeps its Library folder, which from now on stands for its
  // place in the larger one: its files stay together, wherever it was put.
  const prefix = !previous.selectedFile && within && path.endsWith(`/${within}`) ? path.slice(0, -within.length - 1) : "";
  if (prefix && mount.rootOrgNodeId && previous.rootOrgNodeId && previous.rootOrgNodeId !== mount.rootOrgNodeId)
    await joinLargerFolder(ctx, actor, previous.rootOrgNodeId, { _id: mount._id, rootOrgNodeId: mount.rootOrgNodeId }, prefix);
  // Still where it first landed (a file picked on its own lands at the top; earlier ones in General): it follows.
  const whereItLanded = node?.parentId === previous.rootOrgNodeId || (previous.selectedFile !== undefined && node?.parentId === null);
  if (node && node.deletedAt === undefined && whereItLanded && mount.rootOrgNodeId) {
    const parent = await ensureMountFolder(ctx, actor, { _id: mount._id, rootOrgNodeId: mount.rootOrgNodeId }, parts);
    if (node.parentId !== parent) await moveNode(ctx, node, { parentId: parent });
  }
  if (previous.state === "active") {
    const left = await ctx.db.query("workReplicas")
      .withIndex("by_device_mount_path", (q) => q.eq("deviceId", deviceId).eq("mountId", previous._id))
      .first();
    if (!left) {
      await ctx.db.patch(previous._id, { state: "revoked", updatedAt: now });
      if (prefix) await restampMountFolders(ctx, previous._id, mount._id, prefix);
    }
  }
}

/** A folder's Library folder, now part of a larger synced one. Left where it was filed on purpose. */
async function joinLargerFolder(
  ctx: MutationCtx,
  actor: { accountId: Id<"accounts">; schoolId: Id<"schools"> },
  rootId: Id<"orgNodes">,
  mount: SyncedRoot,
  prefix: string,
) {
  const root = await ctx.db.get(rootId);
  if (!root || root.kind !== "folder" || root.deletedAt !== undefined) return;
  if (root.bridgeFolder?.mountId === mount._id && root.bridgeFolder.path === prefix) return;
  await ctx.db.patch(root._id, { bridgeFolder: { mountId: mount._id, path: prefix } });
  // Only a folder still where it first landed follows: one filed elsewhere stays.
  if (root.parentId !== null && !(await isGeneralPlace(ctx, root.parentId))) return;
  const parts = prefix.split("/");
  const parent = parts.length > 1
    ? await ensureMountFolder(ctx, actor, mount, parts.slice(0, -1))
    : await mountPathBase(ctx, actor.accountId, mount.rootOrgNodeId, parts);
  if (parent !== root._id) await moveNode(ctx, root, { parentId: parent });
}

export const registerMount = mutation({
  args: { credential: v.string(), rootLabel: v.string(), selectedFile: v.optional(v.string()), grantId: v.string(), rootKey: v.string(), scanId: v.string(), fileCount: v.number(), doubleSyncRisk: v.boolean(), ownerLockPaths: v.array(v.string()), provider: v.optional(v.literal("onenote")), cloudKey: v.optional(v.string()), cloudAccount: v.optional(v.string()), driveKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    const input = z.object({
      cloudKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      cloudAccount: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      // The place with the drive itself in it (bridge-core cloud_drive.rs `drive_key`); older Bridges don't send it.
      driveKey: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      rootLabel: z.string().min(1).max(255),
      selectedFile: z.string().min(1).max(255).refine((name) => !/[\\/:\u0000]/.test(name) && name !== "." && name !== ".." && !name.startsWith("~$")).optional(),
      grantId: z.string().regex(/^grant_[a-f0-9]+$/),
      rootKey: z.string().regex(/^[a-f0-9]{64}$/),
      fileCount: z.number().int().min(0).max(10_000_000),
      doubleSyncRisk: z.boolean(),
      scanId: z.string().uuid(),
      ownerLockPaths: z.array(z.string().min(1).max(1024)).max(500),
    }).parse({ ...args, rootLabel: args.selectedFile ? args.rootLabel : args.rootLabel.trim() });
    if (input.selectedFile && (input.fileCount > 1 || input.rootLabel !== input.selectedFile)) throw new Error("BRIDGE_FILE_SELECTION_INVALID");
    if (args.provider && input.selectedFile) throw new Error("BRIDGE_FILE_SELECTION_INVALID");
    const byRootKey = await ctx.db.query("bridgeMounts").withIndex("by_device_root_key", (q) => q.eq("deviceId", device._id).eq("rootKey", input.rootKey)).unique();
    const byGrant = await ctx.db.query("bridgeMounts").withIndex("by_device_grant", (q) => q.eq("deviceId", device._id).eq("grantId", input.grantId)).unique();
    const direct = byRootKey ?? byGrant;
    const now = Date.now();
    // Reading every mount of the device puts each in this mutation's read set,
    // so the Bridge registering its folders side by side conflicted on every
    // write (BE-1). The frequent case, a rescan of a known folder inside its
    // stamp window, has no legacy twin to look for and reads only its own row.
    const quietRescan = direct !== null && direct.rootLabel === input.rootLabel && direct.state === "active" && now - (direct.lastScanAt ?? 0) < MOUNT_SCAN_STAMP_MS;
    // A legacy twin is a mount from before root keys: only those rows are read.
    const sameLabelLegacy = quietRescan
      ? []
      : (await ctx.db.query("bridgeMounts").withIndex("by_device_root_key", (q) => q.eq("deviceId", device._id).eq("rootKey", undefined)).take(500))
          .filter((mount) => (mount.state === "active" || mount.state === "detached") &&
            mount.rootLabel === input.rootLabel && mount.selectedFile === input.selectedFile);
    const existing = direct ?? (sameLabelLegacy.length === 1 ? sameLabelLegacy[0] : null);
    if (existing) {
      if (existing.selectedFile !== input.selectedFile || existing.provider !== args.provider) throw new Error("BRIDGE_SELECTION_SCOPE_CHANGED");
      // Its folder was deleted in the Library: the same grant stays stopped.
      // Choosing the notebook again (a new grant) brings it back.
      if (existing.removedInSpectraAt !== undefined) {
        if (existing.grantId === input.grantId) throw new Error("MOUNT_REMOVED_IN_SPECTRA");
        await ctx.db.patch(existing._id, { removedInSpectraAt: undefined });
      }
      const existingRoot = existing.rootOrgNodeId ? await ctx.db.get(existing.rootOrgNodeId) : null;
      if (existingRoot?.deletedAt !== undefined) await restoreTrashedNode(ctx, existingRoot);
      if (!existingRoot) {
        // Its Library folder was deleted for good: new files need one again.
        const { rootNodeId } = await mountRootFor(ctx, actor, input);
        await ctx.db.patch(existing._id, { rootOrgNodeId: rootNodeId, updatedAt: now });
      }
      // A folder at the top of the Library stays there: that is where synced folders land.
      // A rescan that finds the folder as it was only moves its scan time, and
      // only now and then: every write here wakes each page watching the folder.
      const same = existing.rootLabel === input.rootLabel && existing.grantId === input.grantId &&
        existing.rootKey === input.rootKey && existing.fileCount === input.fileCount &&
        existing.doubleSyncRisk === input.doubleSyncRisk && existing.state === "active" &&
        existing.cloudKey === input.cloudKey && existing.cloudAccount === input.cloudAccount &&
        (input.driveKey === undefined || existing.driveKey === input.driveKey) &&
        now - (existing.lastScanAt ?? 0) < MOUNT_SCAN_STAMP_MS;
      // An older Bridge sends no drive key: the one a newer one told stays.
      const driveKey = input.driveKey ?? existing.driveKey;
      if (!same) await settleAccountConflicts(ctx, actor.accountId);
      if (!same) await ctx.db.patch(existing._id, { rootLabel: input.rootLabel, grantId: input.grantId, rootKey: input.rootKey, fileCount: input.fileCount, doubleSyncRisk: input.doubleSyncRisk, cloudKey: input.cloudKey, cloudAccount: input.cloudAccount, driveKey, state: "active", lastScanAt: now, lastScanId: input.scanId, updatedAt: now });
      // Shared again, after a new pairing or a time apart: what could not be saved to it meanwhile goes now, not at tomorrow's catch-up.
      if (existing.grantId !== input.grantId || existing.state !== "active") await ctx.scheduler.runAfter(0, internal.fileCatchUp.run, { deviceId: device._id });
      // First told where it is in its cloud drive: the same folder synced from
      // another computer, brought in as two until now, becomes one.
      if (input.cloudKey && (existing.cloudKey !== input.cloudKey || existing.cloudAccount !== input.cloudAccount))
        await ctx.scheduler.runAfter(0, internal.bridgeSync.joinCloudTwin, { mountId: existing._id });
      // Its source (sources.ts): once, and again when it learns where it is in its drive.
      if (!existing.sourceId || (input.cloudKey && existing.cloudKey !== input.cloudKey) || (input.driveKey && existing.driveKey !== input.driveKey)) {
        const fresh = await ctx.db.get(existing._id);
        if (fresh) await attachComputerRoute(ctx, fresh);
        await relateComputerRoute(ctx, existing._id);
      }
      for (const ownerLockPath of input.ownerLockPaths) {
        const staleOwnerLocks = await ctx.db.query("workReplicas")
          .withIndex("by_device_mount_path", (q) =>
            q.eq("deviceId", device._id).eq("mountId", existing._id).eq("relativePath", ownerLockPath),
          )
          .take(20);
        for (const replica of staleOwnerLocks) {
          const cloud = await ctx.db.query("workReplicas")
            .withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud"))
            .first();
          if (!cloud) {
            await ctx.db.patch(replica.workId, { status: "deleted", updatedAt: now });
            await purgeSourceNodes(ctx, "work", String(replica.workId));
            await deleteReplica(ctx.db, replica._id);
          }
        }
      }
      const duplicates = sameLabelLegacy.filter((mount) => mount._id !== existing!._id);
      for (const duplicate of duplicates) {
        const [replicas, pendingFs, claimedFs, pendingWrites, claimedWrites] = await Promise.all([
          ctx.db.query("workReplicas").withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId)).filter((q) => q.eq(q.field("mountId"), duplicate._id)).take(2_000),
          ctx.db.query("bridgeFsRequests").withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "pending")).filter((q) => q.eq(q.field("mountId"), duplicate._id)).take(2_000),
          ctx.db.query("bridgeFsRequests").withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "claimed")).filter((q) => q.eq(q.field("mountId"), duplicate._id)).take(2_000),
          ctx.db.query("bridgeWriteRequests").withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "pending")).filter((q) => q.eq(q.field("mountId"), duplicate._id)).take(2_000),
          ctx.db.query("bridgeWriteRequests").withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "claimed")).filter((q) => q.eq(q.field("mountId"), duplicate._id)).take(2_000),
        ]);
        await Promise.all([
          ...replicas.map((replica) => ctx.db.patch(replica._id, { mountId: existing!._id, updatedAt: now })),
          ...pendingFs.map((request) => ctx.db.patch(request._id, { mountId: existing!._id, updatedAt: now })),
          ...claimedFs.map((request) => ctx.db.patch(request._id, { mountId: existing!._id, updatedAt: now })),
          ...pendingWrites.map((request) => ctx.db.patch(request._id, { mountId: existing!._id, updatedAt: now })),
          ...claimedWrites.map((request) => ctx.db.patch(request._id, { mountId: existing!._id, updatedAt: now })),
          ctx.db.patch(duplicate._id, { state: "revoked", updatedAt: now }),
        ]);
      }
      return existing._id;
    }
    const twin = input.selectedFile ? undefined : (await twinMounts(ctx, actor.accountId, { deviceId: device._id, rootKey: input.rootKey, doubleSyncRisk: input.doubleSyncRisk, provider: args.provider, cloudKey: input.cloudKey, cloudAccount: input.cloudAccount, driveKey: input.driveKey }))
      .find((candidate) => candidate.rootOrgNodeId);
    const twinRoot = twin?.rootOrgNodeId ? await ctx.db.get(twin.rootOrgNodeId) : null;
    let placement: { rootNodeId: Id<"orgNodes">; earlier?: Doc<"bridgeMounts"> };
    // The same folder already synced online (a OneDrive folder through Microsoft): its Library folder, not a second one.
    // Or a folder inside one synced online: the sub-folder that one already has.
    const inDrive = { placeKey: input.cloudKey, driveKey: input.driveKey };
    const onlineRoot = !twinRoot && !input.selectedFile && !args.provider
      ? await sourceRoot(ctx, await sourceAtPlace(ctx, actor.accountId, inDrive)) ?? (await walkedFolderAt(ctx, actor.accountId, inDrive))?.node ?? null
      : null;
    if (twinRoot && twinRoot.accountId === actor.accountId) {
      if (twinRoot.deletedAt !== undefined) await restoreTrashedNode(ctx, twinRoot);
      placement = { rootNodeId: twinRoot._id };
    } else if (onlineRoot) placement = { rootNodeId: onlineRoot._id };
    else placement = await mountRootFor(ctx, actor, input);
    const { rootNodeId, earlier } = placement;
    const mountId = await ctx.db.insert("bridgeMounts", { accountId: actor.accountId, deviceId: device._id, rootLabel: input.rootLabel, selectedFile: input.selectedFile, provider: args.provider, grantId: input.grantId, rootKey: input.rootKey, rootOrgNodeId: rootNodeId, state: "active", fileCount: input.fileCount, doubleSyncRisk: input.doubleSyncRisk, cloudKey: input.cloudKey, cloudAccount: input.cloudAccount, ...(input.driveKey ? { driveKey: input.driveKey } : {}), lastScanAt: now, lastScanId: input.scanId, createdAt: now, updatedAt: now });
    const before = twin ?? earlier;
    if (before) {
      // The same folder on another computer, or on this one set up again: its Sync settings come along.
      if (before.syncDeletes) await ctx.db.patch(mountId, { syncDeletes: true });
      await copyOverride(ctx, actor.accountId, "mount", String(before._id), String(mountId));
    } else if (!input.selectedFile && !args.provider) {
      // A folder synced from now on is one folder in two places (02-sync.md): moves and deletes follow both ways.
      await ctx.db.patch(mountId, { syncDeletes: true });
    }
    if (earlier) {
      // The earlier files move to this mount, so the scan finds each unchanged
      // file's work by its path instead of bringing it in a second time.
      const replicas = await ctx.db.query("workReplicas")
        .withIndex("by_device_mount_path", (q) => q.eq("deviceId", earlier.deviceId).eq("mountId", earlier._id))
        .take(5_000);
      for (const replica of replicas) await ctx.db.patch(replica._id, { deviceId: device._id, mountId, updatedAt: now });
      await restampMountFolders(ctx, earlier._id, mountId);
    }
    const made = await ctx.db.get(mountId);
    if (made) await attachComputerRoute(ctx, made);
    await relateComputerRoute(ctx, mountId);
    // Nothing here matched its place: it may be a OneDrive folder brought in online before place keys.
    if (made && !twinRoot && !onlineRoot && !earlier) await holdForPlaces(ctx, (await ctx.db.get(mountId))!);
    return mountId;
  },
});

/** Reconcile resources absent from a completed scan without deleting bytes. */
/** A file the Bridge can no longer find in its folder: restore it or mark it gone. */
async function markReplicaMissing(
  ctx: MutationCtx,
  actor: BridgeActor,
  mountId: Id<"bridgeMounts">,
  replica: Doc<"workReplicas">,
) {
    if (!(await hasArtifactModify(ctx, actor, replica.workId))) return "skipped" as const;
    const mount = await ctx.db.get(mountId);
    if (mount?.syncDeletes) {
      // Deleted on the computer: to Spectra's Trash with its content, through the guard (02).
      await ctx.db.patch(replica._id, { state: "unavailable", unavailableReason: "missing-on-disk", updatedAt: Date.now() });
      await noteSourceDelete(ctx, { kind: "mount", mount }, { workId: replica.workId, replicaId: replica._id });
      return "unavailable" as const;
    }
    const policy = await computeEffectivePolicy(ctx, actor.accountId, { account: String(actor.accountId), mount: String(mountId), item: String(replica.workId) });
    const cloud = await ctx.db.query("workReplicas")
      .withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud"))
      .unique();
    const action = decideMissingResourceAction(policy.structure, Boolean(cloud?.payloadRef && cloud.contentHash));
    if (action === "restore-to-disk" && await queueRestoreToDisk(ctx, actor, replica, cloud)) return "restoring" as const;
    const reason = action === "ask" ? "missing-awaiting-decision" : "missing-on-disk";
    await ctx.db.patch(replica._id, { state: "unavailable", unavailableReason: reason, updatedAt: Date.now() });
    return "unavailable" as const;
}

const LEFT_OUT = "left-out";

/**
 * A file the person took out of what syncs. Like a folder that stops syncing,
 * its place in the Library goes to the bin, with any folder it leaves empty;
 * one filed elsewhere on purpose stays where it is.
 */
async function leaveOut(ctx: MutationCtx, actor: BridgeActor, mount: Doc<"bridgeMounts">, replica: Doc<"workReplicas">) {
  await ctx.db.patch(replica._id, { state: "unavailable", unavailableReason: LEFT_OUT, exportRequestedAt: undefined, updatedAt: Date.now() });
  const node = await findPrimaryNode(ctx, actor.accountId, "work", String(replica.workId));
  if (!node || node.deletedAt !== undefined || !mount.rootOrgNodeId) return;
  const above: Doc<"orgNodes">[] = [];
  let parentId = node.parentId;
  while (parentId !== mount.rootOrgNodeId) {
    const parent: Doc<"orgNodes"> | null = parentId ? await ctx.db.get(parentId) : null;
    if (!parent || parent.kind !== "folder" || above.length >= 30) return;
    above.push(parent);
    parentId = parent.parentId;
  }
  await trashNode(ctx, node);
  for (const folder of above) {
    const live = await ctx.db.query("orgNodes")
      .withIndex("by_account_parent_live_name", (q) => q.eq("accountId", folder.accountId).eq("parentId", folder._id).eq("deletedAt", undefined))
      .first();
    if (live) return;
    await trashNode(ctx, folder);
  }
}

/** Back among what syncs: its folders first, so it returns where it was. */
async function bringBack(ctx: MutationCtx, node: Doc<"orgNodes">) {
  const above: Doc<"orgNodes">[] = [];
  let parentId = node.parentId;
  while (parentId && above.length < 30) {
    const parent: Doc<"orgNodes"> | null = await ctx.db.get(parentId);
    if (!parent || parent.deletedAt === undefined || parent.isTrashRoot !== true) break;
    above.push(parent);
    parentId = parent.parentId;
  }
  for (const folder of above.reverse()) await restoreTrashedNode(ctx, folder);
  await restoreTrashedNode(ctx, node);
}

/** Writes Spectra's copy back to where a local file was. False when there is nothing to write. */
async function queueRestoreToDisk(
  ctx: MutationCtx,
  actor: Pick<BridgeActor, "accountId">,
  replica: Doc<"workReplicas">,
  cloud: Doc<"workReplicas"> | null,
) {
    if (!(cloud?.payloadRef && cloud.contentHash && replica.deviceId && replica.mountId && replica.localResourceId && replica.relativePath)) return false;
    {
      // The file is gone, so the write creates it rather than replacing the
      // bytes it used to have: Bridge creates a file only for a `new:` base, and
      // refuses one if anything appeared at that path meanwhile (F22). Each
      // disappearance gets its own base, so putting it back a second time is a
      // new write rather than the first one's finished receipt.
      const restoreBase = `new:restore:${replica._id}:${replica.updatedAt}`;
      const idempotencyKey = await deriveSyncIdempotencyKey({
        workId: String(replica.workId),
        target: localMaterializationTarget(String(replica.mountId), replica.relativePath),
        baseRevision: restoreBase,
        targetRevision: cloud.contentHash,
        direction: "cloud-to-local",
      });
      const existing = await bridgeWriteForTarget(ctx, {
        accountId: actor.accountId,
        idempotencyKey,
        replicaId: replica._id,
        workId: replica.workId,
        baseRevision: restoreBase,
        targetRevision: cloud.revision,
      });
      if (!existing) {
        const now = Date.now();
        await insertWriteRequest(ctx.db, {
          accountId: actor.accountId,
          workId: replica.workId,
          replicaId: replica._id,
          deviceId: replica.deviceId,
          mountId: replica.mountId,
          localResourceId: replica.localResourceId,
          relativePath: replica.relativePath,
          payloadRef: cloud.payloadRef,
          baseRevision: restoreBase,
          targetRevision: cloud.revision,
          contentHash: cloud.contentHash,
          idempotencyKey,
          regionIds: [],
          partNames: [],
          ...(await readProjectionBase(ctx.db, cloud)),
          projectionBaseContentHash: cloud.projectionBaseContentHash,
          state: "pending",
          retryAt: now,
          attemptCount: 0,
          expiresAt: now + BRIDGE_WRITE_EXPIRES_MS,
          createdAt: now,
          updatedAt: now,
        });
        await ctx.db.insert("syncOperations", {
          accountId: actor.accountId,
          workId: replica.workId,
          replicaId: replica._id,
          idempotencyKey,
          direction: "cloud-to-local",
          revisionBefore: restoreBase,
          revisionAfter: cloud.revision,
          state: "pending",
          actorKind: "restore",
          createdAt: now,
          updatedAt: now,
        });
      }
      await ctx.db.patch(replica._id, { state: "pending", unavailableReason: "restoring-from-cloud", revision: restoreBase, updatedAt: Date.now() });
      return true;
    }
}

// "deleted-by-policy": Spectra sent it to the Recycle Bin itself, when it was deleted in the Library.
const MISSING_REASONS = new Set(["missing-on-disk", "missing-awaiting-decision", "deleted-at-source", "deleted-by-policy"]);

/** Restored from the bell: the file is written back where it was on the computer. */
export const putBackDeleted = internalMutation({
  args: { replicaId: v.id("workReplicas") },
  handler: async (ctx, { replicaId }) => {
    const replica = await ctx.db.get(replicaId);
    if (!replica || replica.state !== "unavailable" || !MISSING_REASONS.has(replica.unavailableReason ?? "")) return { putBack: false };
    const cloud = await ctx.db.query("workReplicas")
      .withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud"))
      .unique();
    return { putBack: await queueRestoreToDisk(ctx, { accountId: replica.accountId }, replica, cloud) };
  },
});

/** Works looked at per restore; a restored folder bigger than this puts the rest back from each file's own "Put it back". */
const RESTORE_PUT_BACK_CAP = 500;

/**
 * Something came back from Spectra's Trash: each work in it whose file left
 * the computer (sent to the Recycle Bin from Spectra, or deleted there) is
 * written back from Spectra's copy, the newest bytes Spectra has.
 */
export const putBackRestored = internalMutation({
  args: { nodeId: v.id("orgNodes") },
  handler: async (ctx, { nodeId }) => {
    const root = await ctx.db.get(nodeId);
    if (!root || root.deletedAt !== undefined) return { putBack: 0 };
    const works: Doc<"orgNodes">[] = [];
    const folders: Id<"orgNodes">[] = [];
    if (root.kind === "work") works.push(root);
    else folders.push(root._id);
    while (folders.length && works.length < RESTORE_PUT_BACK_CAP) {
      const parentId = folders.shift()!;
      const children = await ctx.db.query("orgNodes")
        .withIndex("by_account_parent_live_order", (q) => q.eq("accountId", root.accountId).eq("parentId", parentId).eq("deletedAt", undefined))
        .take(RESTORE_PUT_BACK_CAP);
      for (const child of children) {
        if (child.kind === "work") works.push(child);
        else if (child.kind === "folder") folders.push(child._id);
      }
    }
    let putBack = 0;
    for (const node of works.slice(0, RESTORE_PUT_BACK_CAP)) {
      const workId = node.sourceId ? ctx.db.normalizeId("spectraArtifacts", node.sourceId) : null;
      if (!workId) continue;
      await untrashAtSource(ctx, workId);
      const replicas = await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "local")).take(5);
      const missing = replicas.filter((replica) => replica.accountId === root.accountId && replica.state === "unavailable" && MISSING_REASONS.has(replica.unavailableReason ?? ""));
      if (!missing.length) continue;
      const cloud = await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "cloud")).unique();
      for (const replica of missing) if (await queueRestoreToDisk(ctx, { accountId: root.accountId }, replica, cloud)) putBack += 1;
    }
    return { putBack };
  },
});

/**
 * A synced file was rewritten into something that can't be opened (an Office
 * file that is no longer a zip, as ransomware leaves them). The Bridge didn't
 * send it, so Spectra keeps the version that opens; the change still counts
 * for the mass-change guard, so many at once are held and said.
 */
export const noteUnreadable = mutation({
  args: { credential: v.string(), replicaId: v.id("workReplicas"), hash: v.string() },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    const replica = await ctx.db.get(args.replicaId);
    if (!replica || replica.accountId !== device.accountId || replica.deviceId !== device._id) throw new Error("REPLICA_NOT_OWNED_BY_DEVICE");
    // Never synced in a form that opens: there is nothing of Spectra's to keep.
    if (!replica.payloadRef || !replica.mountId) return { kept: false };
    const mount = await ctx.db.get(replica.mountId);
    if (!mount) return { kept: false };
    await noteSourceDelete(ctx, { kind: "mount", mount }, { workId: replica.workId, replicaId: replica._id, reason: "unreadable" });
    return { kept: true };
  },
});

/** The person's one action for a file deleted outside Spectra: write it back. */
export const putBackFile = mutation({
  args: { workId: v.id("spectraArtifacts") },
  handler: async (ctx, { workId }) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    if (!(await hasArtifactModify(ctx, actor, workId))) throw new Error("ACCESS_DENIED");
    const replicas = await ctx.db.query("workReplicas")
      .withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "local"))
      .take(20);
    const missing = replicas.filter((replica) =>
      replica.accountId === actor.accountId && replica.state === "unavailable" && MISSING_REASONS.has(replica.unavailableReason ?? ""));
    if (!missing.length) throw new Error("FILE_NOT_MISSING");
    const cloud = await ctx.db.query("workReplicas")
      .withIndex("by_work_kind", (q) => q.eq("workId", workId).eq("kind", "cloud"))
      .unique();
    let putBack = 0;
    for (const replica of missing) if (await queueRestoreToDisk(ctx, actor, replica, cloud)) putBack += 1;
    if (!putBack) throw new Error("FILE_PUT_BACK_UNAVAILABLE");
    return { putBack };
  },
});

/** The Bridge names what went missing; files still there are not touched. */
export const reportMissingResources = mutation({
  args: {
    credential: v.string(),
    mountId: v.id("bridgeMounts"),
    localResourceIds: v.array(v.string()),
    /** Still on the computer, but no longer chosen to sync (pages of a notebook). */
    leftOut: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    await assertBridgeMaySend(ctx, device);
    const mount = await ctx.db.get(args.mountId);
    if (!mount || mount.deviceId !== device._id || mount.accountId !== actor.accountId) throw new Error("MOUNT_NOT_ACTIVE");
    if (args.localResourceIds.length > 100) throw new Error("DISCOVERY_PAGE_SIZE_INVALID");
    let unavailable = 0;
    let restoring = 0;
    for (const localResourceId of args.localResourceIds) {
      const replicas = await ctx.db.query("workReplicas")
        .withIndex("by_device_resource", (q) => q.eq("deviceId", device._id).eq("localResourceId", localResourceId))
        .take(10);
      for (const replica of replicas) {
        if (replica.mountId !== mount._id || replica.kind !== "local" || replica.state === "unavailable") continue;
        if (args.leftOut) {
          await leaveOut(ctx, actor, mount, replica);
          unavailable += 1;
          continue;
        }
        const result = await markReplicaMissing(ctx, actor, mount._id, replica);
        if (result === "unavailable") unavailable += 1;
        if (result === "restoring") restoring += 1;
      }
    }
    return { unavailable, restoring };
  },
});

/** A format Spectra keeps in sync (an app's format, or Spectra's own package). */
const isOfficeFormat = (format: string) => carriesNativePayload(format);
/** Its bytes come to Spectra: an Office file (synced both ways) or a PDF or picture (kept as it is, one way). */
const bringsPayload = (format: string) => carriesNativePayload(format) || isKeptAsIsFormat(format);
const formatOfPath = (path: string) => path.split(".").pop()?.toLowerCase() ?? "";

/**
 * Takes out what folders imported before sync became Office-only. The files on
 * the computer are untouched: this removes Spectra's listing of them, and any
 * folder that held nothing else. Run once per deployment:
 *   npx convex run bridgeSync:purgeNonOfficeResources
 */
export const purgeNonOfficeResources = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())), removed: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("workReplicas").paginate({ cursor: args.cursor ?? null, numItems: 100 });
    let removed = args.removed ?? 0;
    const parents = new Set<Id<"orgNodes">>();
    for (const replica of page.page) {
      if (replica.kind !== "local" || !replica.relativePath || isOfficeFormat(formatOfPath(replica.relativePath))) continue;
      const work = await ctx.db.get(replica.workId);
      if (work && (work.resourceClass !== "resource" || isOfficeFormat(work.nativeFormat ?? ""))) continue;
      if (work) {
        const node = await findPrimaryNode(ctx, work.ownerAccountId, "work", String(work._id));
        if (node?.parentId) parents.add(node.parentId);
        await purgeSourceNodes(ctx, "work", String(work._id));
        await deleteLiveState(ctx, work._id);
        await ctx.db.delete(work._id);
      }
      await deleteReplica(ctx.db, replica._id);
      removed += 1;
    }
    for (const parentId of parents) await removeEmptyImportedFolders(ctx, parentId);
    if (page.isDone) return { removed };
    await ctx.scheduler.runAfter(0, internal.bridgeSync.purgeNonOfficeResources, { cursor: page.continueCursor, removed });
    return { removed, continuing: true };
  },
});

async function removeEmptyImportedFolders(ctx: MutationCtx, start: Id<"orgNodes">) {
  let current: Id<"orgNodes"> | null = start;
  while (current) {
    const folder: Doc<"orgNodes"> | null = await ctx.db.get(current);
    if (!folder || folder.kind !== "folder" || (folder.childCount ?? 1) > 0) return;
    const child = await ctx.db.query("orgNodes")
      .withIndex("by_account_parent_order", (q) => q.eq("accountId", folder.accountId).eq("parentId", folder._id))
      .first();
    if (child) return;
    const isMountRoot = await ctx.db.query("bridgeMounts")
      .withIndex("by_account_state", (q) => q.eq("accountId", folder.accountId))
      .filter((q) => q.eq(q.field("rootOrgNodeId"), folder._id))
      .first();
    if (isMountRoot) return;
    current = folder.parentId;
    await purgeNode(ctx, folder);
  }
}

/** Whether sweepStaleBridgeWork has work (heartbeat.ts); never narrower than what it reads. */
export async function staleBridgeWorkDue(ctx: Pick<QueryCtx, "db">, now: number) {
  return Boolean(await ctx.db.query("bridgeFsRequests")
    .withIndex("by_state_updated", (q) => q.eq("state", "claimed").lt("updatedAt", now - 2 * 60_000)).first());
}

/** Re-drive structure claims. Replica byte writes are compensated by
 * replicas:sweepReplicaTruth so there is exactly one owner for that machine. */
export const sweepStaleBridgeWork = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (await platformStopped(ctx, "background")) return null;
    const now = Date.now();
    const cutoff = now - 2 * 60_000;
    const abandonedFs = await ctx.db.query("bridgeFsRequests")
      .withIndex("by_state_updated", (q) => q.eq("state", "claimed").lt("updatedAt", cutoff))
      .take(100);
    await Promise.all(abandonedFs.map((request) => ctx.db.patch(request._id, {
      state: "pending",
      claimedAt: undefined,
      retryAt: undefined,
      updatedAt: now,
    })));
    return { redriven: abandonedFs.length };
  },
});

/** How long an unchanged file's replica goes between writes of its last-verified time. */
const REPLICA_VERIFY_REFRESH_MS = 24 * 60 * 60 * 1000;
/** How far before a replica's last change a late external-edit operation can still sit. */
const SYNC_OPERATION_RECONCILE_MARGIN_MS = 60 * 60 * 1000;
/** How often an unchanged folder's rescan time is written. */
const MOUNT_SCAN_STAMP_MS = 15 * 60 * 1000;
/** How long an unchanged discovery page's answer is reused for the same folder. */
const DISCOVERY_DIGEST_TTL_MS = 15 * 60 * 1000;

/** ctx with its database writes counted, so a pass that changed nothing can be told apart. */
function countingWrites(ctx: MutationCtx) {
  const seen = { writes: 0 };
  const db = new Proxy(ctx.db, {
    get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (typeof value !== "function") return value;
      if (key === "insert" || key === "patch" || key === "replace" || key === "delete")
        return (...args: unknown[]) => {
          seen.writes += 1;
          return (value as (...inner: unknown[]) => unknown).apply(target, args);
        };
      return value.bind(target);
    },
  });
  return { ctx: { ...ctx, db } as MutationCtx, seen };
}

const discoveredResourceSchema = z.object({
  localResourceId: z.string().regex(/^lr_[a-f0-9]+$/),
  relativePath: z.string().min(1).max(1024).refine((value) => !value.startsWith("/") && !/^[A-Za-z]:/.test(value) && !value.split(/[\\/]/).includes("..")),
  size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  nativeFormat: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,31}$/),
  /** When the file was last edited on the computer. A Bridge from before this doesn't say. */
  modifiedAt: z.number().optional(),
});

async function activeWriteForReplica(ctx: MutationCtx, replica: Doc<"workReplicas">) {
  const rows = await Promise.all((["pending", "claimed"] as const).map((state) =>
    ctx.db.query("bridgeWriteRequests")
      .withIndex("by_replica_state", (q) => q.eq("replicaId", replica._id).eq("state", state))
      .filter((q) => q.eq(q.field("workId"), replica.workId))
      .order("desc")
      .first(),
  ));
  return rows.filter((row) => row !== null)
    .sort((a, b) => b.createdAt - a.createdAt || b._creationTime - a._creationTime)[0];
}

function resourceDiscoveryLookups(ctx: MutationCtx, actor: BridgeActor, mount: Doc<"bridgeMounts">) {
  let policy: ReturnType<typeof computeEffectivePolicy> | undefined;
  let twins: ReturnType<typeof twinMounts> | undefined;
  return {
    mountPolicy: () => policy ??= computeEffectivePolicy(ctx, actor.accountId, { mount: String(mount._id) }),
    twins: () => twins ??= twinMounts(ctx, actor.accountId, mount),
    /** The same folder on other computers, kept in the same Library folder. */
    sharing: async () => (await (twins ??= twinMounts(ctx, actor.accountId, mount)))
      .filter((twin) => twin.rootOrgNodeId === mount.rootOrgNodeId)
      .map((twin) => twin._id),
  };
}

/** A folder the person chose inside this one: everything in it comes in, whatever the rule for new files. */
async function inChosenFolder(ctx: MutationCtx, mountId: Id<"bridgeMounts">, relativePath: string) {
  const parts = relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
  for (let depth = parts.length - 1; depth > 0; depth--) {
    const row = await ctx.db.query("syncDiscoveryRequests")
      .withIndex("by_mount_path", (q) => q.eq("mountId", mountId).eq("relativePath", `${parts.slice(0, depth).join("/")}/`))
      .first();
    if (row?.state === "approved") return true;
  }
  return false;
}

async function discoverResourceForMount(
  ctx: MutationCtx,
  device: Doc<"bridgeDevices">,
  actor: BridgeActor,
  mount: Doc<"bridgeMounts"> & { rootOrgNodeId: Id<"orgNodes"> },
  reported: z.infer<typeof discoveredResourceSchema>,
  lookups = resourceDiscoveryLookups(ctx, actor, mount),
  depth = 0,
): Promise<
  | { skipped: true; reason: string; workId?: undefined; replicaId?: undefined; revision?: undefined; payloadHash?: undefined; needsPayload?: undefined }
  | { skipped?: undefined; reason?: undefined; workId: Id<"spectraArtifacts">; replicaId: Id<"workReplicas">; revision: string; payloadHash: string | undefined; needsPayload: boolean }
> {
    // A new folder that may be one already synced online waits for Microsoft's answer (sourcePlaces.ts); the Bridge tries again.
    if ((mount.placingUntil ?? 0) > Date.now()) return { skipped: true as const, reason: "placing" as const };
    let input = reported;
    // A Bridge from before PDFs and pictures never sends them; one after sends them only outside code projects.
    if (!isOfficeFormat(input.nativeFormat) && !isKeptAsIsFormat(input.nativeFormat)) return { skipped: true as const, reason: "filtered" as const };
    if (mount.selectedFile && input.relativePath !== mount.selectedFile) throw new Error("BRIDGE_FILE_SELECTION_PATH_NOT_ALLOWED");
    const isOfficeOwnerLock = input.relativePath.replaceAll("\\", "/").split("/").pop()?.startsWith("~$") ?? false;
    if (isOfficeOwnerLock) {
      // A previous Bridge version could have projected an Office owner-lock
      // into the Library. Clean only that stale logical projection when it has
      // no cloud replica; the physical ~$ file is never touched here.
      const stale = await ctx.db.query("workReplicas")
        .withIndex("by_device_resource", (q) => q.eq("deviceId", device._id).eq("localResourceId", input.localResourceId))
        .take(20);
      for (const replica of stale) {
        const cloud = await ctx.db.query("workReplicas")
          .withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud"))
          .first();
        if (!cloud) {
          await ctx.db.patch(replica.workId, { status: "deleted", updatedAt: Date.now() });
          await purgeSourceNodes(ctx, "work", String(replica.workId));
          await deleteReplica(ctx.db, replica._id);
        }
      }
      return { skipped: true as const, reason: "office-lock" as const };
    }
    const byResource = await ctx.db.query("workReplicas")
      .withIndex("by_device_resource", (q) => q.eq("deviceId", device._id).eq("localResourceId", input.localResourceId))
      .take(20);
    // The usual case: this file is already one replica, right where it was.
    // Looking it up again by path would read the same document twice.
    const settled = byResource.length === 1 &&
      byResource[0].mountId === mount._id &&
      byResource[0].relativePath === input.relativePath &&
      byResource[0].state !== "unavailable";
    const byPath = settled ? [] : await ctx.db.query("workReplicas")
      .withIndex("by_device_mount_path", (q) => q.eq("deviceId", device._id).eq("mountId", mount._id).eq("relativePath", input.relativePath))
      .take(20);
    const pathContinuity = byPath.filter((candidate) =>
      candidate.state !== "unavailable" || candidate.contentHash === input.contentHash,
    );
    const candidates = sameFileCandidates(
      [...byResource, ...pathContinuity].filter((candidate, index, all) => all.findIndex((entry) => entry._id === candidate._id) === index),
      { mountId: mount._id, relativePath: input.relativePath, contentHash: input.contentHash },
    );
    const scored = await Promise.all(candidates.map(async (candidate) => ({
      candidate,
      cloud: await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", candidate.workId).eq("kind", "cloud")).first(),
    })));
    const existingReplica = chooseReplicaContinuity(scored.map(({ candidate, cloud }) => ({
      value: candidate,
      creationTime: candidate._creationTime,
      hasCloudReplica: Boolean(cloud),
    })));
    if (existingReplica && settled && !depth) {
      // A file both sides already agree on, checked within the day: nothing to
      // decide and nothing to write, so skip the access, policy and history
      // reads a change would need. The daily re-verification takes the long way.
      const cloud = scored[0]?.cloud;
      const quiet =
        Boolean(input.contentHash) &&
        existingReplica.contentHash === input.contentHash &&
        existingReplica.state === "current" &&
        existingReplica.errorCode === undefined &&
        Boolean(existingReplica.payloadRef) &&
        Date.now() - (existingReplica.lastVerifiedAt ?? 0) < REPLICA_VERIFY_REFRESH_MS &&
        cloud?.state === "current" &&
        Boolean(cloud.payloadRef) &&
        cloud.contentHash === input.contentHash &&
        !(await activeWriteForReplica(ctx, existingReplica));
      if (quiet) {
        const node = await findPrimaryNode(ctx, actor.accountId, "work", String(existingReplica.workId));
        // A watcher echo journaled after both sides agreed is settled here too.
        if (node?.deletedAt === undefined) await verifyReconciledExternalOperations(ctx, {
          workId: existingReplica.workId,
          replicaId: existingReplica._id,
          revision: input.contentHash!,
          now: Date.now(),
          since: existingReplica.updatedAt - SYNC_OPERATION_RECONCILE_MARGIN_MS,
        });
        if (node?.deletedAt === undefined) return {
          workId: existingReplica.workId,
          replicaId: existingReplica._id,
          revision: existingReplica.revision,
          payloadHash: existingReplica.contentHash,
          needsPayload: false,
        };
      }
    }
    if (existingReplica) {
      if (!(await hasArtifactModify(ctx, actor, existingReplica.workId)))
        return { skipped: true as const, reason: "artifact-access-revoked" as const };
      const existingNode = await findPrimaryNode(ctx, actor.accountId, "work", String(existingReplica.workId));
      if (existingNode?.deletedAt !== undefined) {
        if (existingReplica.unavailableReason === LEFT_OUT) await bringBack(ctx, existingNode);
        else await restoreTrashedNode(ctx, existingNode);
      }
      const policy = withFolderSync(await computeEffectivePolicy(ctx, actor.accountId, {
        account: String(actor.accountId),
        mount: String(mount._id),
        item: String(existingReplica.workId),
      }), mount);
      const existingCloud = scored.find(({ candidate }) => candidate._id === existingReplica._id)?.cloud;
      const activeWrite = await activeWriteForReplica(ctx, existingReplica);
      // A change to a OneNote page nobody has open stays on the computer: the
      // page is listed, and read again by the next visit.
      const staysHere = isOneNoteFormat(input.nativeFormat) && !activeWrite &&
        Date.now() - (existingReplica.contentWantedAt ?? existingReplica.exportRefreshedAt ?? 0) > CONTENT_WANTED_MS;
      if (staysHere && input.contentHash !== existingReplica.contentHash) input = { ...input, contentHash: undefined };
      // A OneNote page's content travels only around a visit (staysHere), and
      // then whatever the storage choice: it is how an opened page is shown.
      const nativePayloadAllowed = policy.cloudContent === "full" || (isOneNoteFormat(input.nativeFormat) && policy.cloudContent !== "none");
      // One file on this computer is one work, however it first came in. When a
      // folder takes over a file chosen alone or a smaller folder, the work comes
      // along: it joins its neighbours unless it was filed somewhere on purpose.
      if (existingReplica.mountId && existingReplica.mountId !== mount._id) {
        await takeOverFromMount(ctx, actor, device._id, existingReplica, mount, input.relativePath, existingNode);
      }
      const changed = Boolean(input.contentHash && input.contentHash !== existingReplica.contentHash);
      const previousPath = existingReplica.relativePath;
      const verifiedAt = Date.now();
      const writeObservedAsExpected = Boolean(
        activeWrite &&
        (!input.contentHash || input.contentHash === activeWrite.baseRevision || input.contentHash === activeWrite.targetRevision),
      );
      const unexpectedDuringWrite = Boolean(activeWrite && input.contentHash && !writeObservedAsExpected);
      // Only two moved sides disagree: a desktop save on top of the cloud's
      // current revision is an ordinary edit for Spectra to take in.
      const localBase = existingReplica.baseRevision ?? existingReplica.contentHash ?? existingReplica.revision;
      const replicasDisagree = Boolean(
        (changed || existingReplica.state !== "behind") &&
        input.contentHash &&
        existingCloud?.contentHash &&
        input.contentHash !== existingCloud.contentHash &&
        existingCloud.contentHash !== localBase &&
        !writeObservedAsExpected,
      );
      const nextState = unexpectedDuringWrite || replicasDisagree
        ? "diverged" as const
        : activeWrite
          ? "pending" as const
          : !input.contentHash
            ? "ahead" as const
            // The same bytes on both sides, whatever was remembered before.
            : existingCloud?.payloadRef && existingCloud.contentHash === input.contentHash
              ? "current" as const
              : !changed && existingReplica.state === "behind"
                ? "behind" as const
              : nativePayloadAllowed
                ? "ahead" as const
                : "current" as const;
      const unchanged =
        !changed &&
        existingReplica.mountId === mount._id &&
        existingReplica.localResourceId === input.localResourceId &&
        existingReplica.relativePath === input.relativePath &&
        existingReplica.state === nextState &&
        existingReplica.errorCode !== "office-locked" &&
        verifiedAt - (existingReplica.lastVerifiedAt ?? 0) < REPLICA_VERIFY_REFRESH_MS;
      if (!unchanged) await ctx.db.patch(existingReplica._id, {
        mountId: mount._id,
        localResourceId: input.localResourceId,
        relativePath: input.relativePath,
        ...(!nativePayloadAllowed && input.contentHash
          ? {
              baseRevision: changed ? existingReplica.revision : existingReplica.baseRevision,
              revision: input.contentHash,
              contentHash: input.contentHash,
            }
          : {}),
        state: nextState,
        ...(existingReplica.state === "unavailable" || existingReplica.errorCode === "office-locked"
          ? { unavailableReason: undefined, errorCode: undefined, errorMessage: undefined, errorAt: undefined }
          : {}),
        lastVerifiedAt: input.contentHash ? verifiedAt : existingReplica.lastVerifiedAt,
        updatedAt: verifiedAt,
      });
      // Back on the computer after a delete there: the same artifact comes back.
      if (existingReplica.state === "unavailable") await sourceDeleteUndone(ctx, existingReplica.workId);
      // Spectra's version is newer and nothing is on its way to the file: send it.
      if (!unchanged && nextState === "behind") await enqueueNativeOutbox(ctx, existingReplica.workId, "materialize");
      if (
        nextState === "current" &&
        input.contentHash &&
        existingCloud?.state === "current" &&
        existingCloud.contentHash === input.contentHash
      ) {
        // A full Bridge rescan can arrive after its write acknowledgement and
        // after the file watcher has journaled the same bytes as an external
        // edit. Reconcile that late event when both replicas already agree.
        await verifyReconciledExternalOperations(ctx, {
          workId: existingReplica.workId,
          replicaId: existingReplica._id,
          revision: input.contentHash,
          now: verifiedAt,
          // Anything older was reconciled by the pass that last touched this replica.
          since: existingReplica.updatedAt - SYNC_OPERATION_RECONCILE_MARGIN_MS,
        });
      }
      if (unexpectedDuringWrite && activeWrite) {
        await ctx.db.patch(activeWrite._id, {
          state: "conflicted",
          errorCode: "external-save-during-write",
          claimedAt: undefined,
          updatedAt: verifiedAt,
        });
        const operation = await syncOperationForBridgeWrite(ctx, activeWrite);
        if (operation) await ctx.db.patch(operation._id, { state: "conflicted", errorCode: "external-save-during-write", updatedAt: verifiedAt });
      }
      if ((unexpectedDuringWrite || replicasDisagree) && input.contentHash && existingCloud?.contentHash) {
        // An open conflict is rescanned as is; marking it again would wake
        // everything watching the work for nothing.
        if (existingCloud.state !== "diverged")
          await ctx.db.patch(existingCloud._id, { state: "diverged", updatedAt: verifiedAt });
        const existingConflict = await ctx.db.query("syncConflicts")
          .withIndex("by_work_state", (q) => q.eq("workId", existingReplica.workId).eq("state", "open"))
          .filter((q) => q.and(
            q.eq(q.field("localRevision"), input.contentHash),
            q.eq(q.field("spectraRevision"), existingCloud.revision),
          ))
          .first();
        if (!existingConflict) await ctx.db.insert("syncConflicts", {
          accountId: actor.accountId,
          workId: existingReplica.workId,
          replicaIds: [existingReplica._id, existingCloud._id],
          regionIds: activeWrite?.regionIds ?? [],
          partNames: activeWrite?.partNames ?? [],
          localRevision: input.contentHash,
          spectraRevision: existingCloud.revision,
          localPayloadRef: existingReplica.contentHash === input.contentHash ? existingReplica.payloadRef : undefined,
          spectraPayloadRef: existingCloud.payloadRef,
          state: "open",
          createdAt: verifiedAt,
          updatedAt: verifiedAt,
        });
      }
      if (previousPath && previousPath !== input.relativePath) {
        const node = await findPrimaryNode(ctx, actor.accountId, "work", String(existingReplica.workId));
        if (node) {
          const nextParts = input.relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
          const nextName = displayName(nextParts.pop()!, input.nativeFormat);
          if (policy.structure === "mirror-from-disk" || policy.structure === "mirror-both") {
            const nextParent = await ensureMountFolder(ctx, actor, mount, nextParts, await lookups.sharing());
            if (node.parentId !== nextParent) await moveNode(ctx, node, { parentId: nextParent });
          }
          if (node.name !== nextName) await renameNode(ctx, node, nextName);
        }
      }
      for (const duplicate of candidates.filter((candidate) => candidate._id !== existingReplica._id)) {
        const duplicateCloud = await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", duplicate.workId).eq("kind", "cloud")).first();
        if (duplicateCloud) continue;
        // Ambiguous identity is not evidence of deletion. Preserve both
        // logical works and make the losing candidate explicitly unavailable
        // until reconciliation can establish stable ownership.
        await ctx.db.patch(duplicate._id, {
          state: "unavailable",
          unavailableReason: "identity-collision",
          updatedAt: Date.now(),
        });
      }
      return {
        workId: existingReplica.workId,
        replicaId: existingReplica._id,
        revision: existingReplica.revision,
        payloadHash: existingReplica.contentHash,
        needsPayload: !staysHere && nativePayloadAllowed && bringsPayload(input.nativeFormat) &&
          (!existingReplica.payloadRef || input.contentHash !== existingReplica.contentHash),
      };
    }
    // The same file already in Spectra from this folder on another computer:
    // this computer's copy joins that work, then is handled like any copy.
    if (!depth) {
      for (const twin of await lookups.twins()) {
        const twinReplica = (await ctx.db.query("workReplicas")
          .withIndex("by_device_mount_path", (q) => q.eq("deviceId", twin.deviceId).eq("mountId", twin._id).eq("relativePath", input.relativePath))
          .take(5))[0];
        const work = twinReplica ? await ctx.db.get(twinReplica.workId) : null;
        if (!twinReplica || !work || work.status === "deleted" || !(await hasArtifactModify(ctx, actor, work._id))) continue;
        const now = Date.now();
        await ctx.db.insert("workReplicas", {
          accountId: actor.accountId,
          workId: work._id,
          kind: "local",
          deviceId: device._id,
          mountId: mount._id,
          localResourceId: input.localResourceId,
          relativePath: input.relativePath,
          nativeFormat: input.nativeFormat,
          revision: twinReplica.revision,
          ...(twinReplica.baseRevision ? { baseRevision: twinReplica.baseRevision } : {}),
          ...(twinReplica.contentHash ? { contentHash: twinReplica.contentHash } : {}),
          ...(twinReplica.payloadRef ? { payloadRef: twinReplica.payloadRef } : {}),
          state: "current",
          lastVerifiedAt: now,
          updatedAt: now,
        });
        return discoverResourceForMount(ctx, device, actor, mount, input, lookups, depth + 1);
      }
    }
    // The same file already linked online through this folder's source: it stays with that route, not a second work.
    if (!depth && mount.sourceId && isOfficeFormat(input.nativeFormat)) {
      const parts = input.relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
      const online = await sameFileOnline(ctx, {
        accountId: actor.accountId, mount, relativePath: input.relativePath,
        title: displayName(parts[parts.length - 1] ?? "", input.nativeFormat), contentHash: input.contentHash,
      });
      // "filtered": every installed Bridge takes it as final and lists the file as left out, never retrying it.
      if (online) return { skipped: true as const, reason: "filtered" as const };
    }
    let discoveryRequest = await ctx.db.query("syncDiscoveryRequests")
      .withIndex("by_device_resource", (q) => q.eq("deviceId", device._id).eq("localResourceId", input.localResourceId))
      .unique();
    const mountPolicy = await lookups.mountPolicy();
    // Picked by the person inside this folder, approved before Bridge knew its
    // id. Only a file about to become a work pays this one indexed read.
    if (!discoveryRequest) {
      const picked = await ctx.db.query("syncDiscoveryRequests")
        .withIndex("by_mount_path", (q) => q.eq("mountId", mount._id).eq("relativePath", input.relativePath))
        .first();
      if (picked?.state === "approved") discoveryRequest = picked;
    }
    // A file the person chose syncs whatever the folder's rule for new files says.
    // Choosing a notebook is choosing its pages (the sections and pages to keep
    // are chosen on the computer): no rule for new files holds back a page of
    // it, one by one. A page is only listed: its content stays on the computer.
    const choseNotebook = mount.provider === "onenote";
    const heldBack = !mount.selectedFile && !choseNotebook && discoveryRequest?.state !== "approved" &&
      (!policyIncludesPath(mountPolicy, input.relativePath) || mountPolicy.discovery === "explicit" || mountPolicy.discovery === "ask");
    if (heldBack && !(await inChosenFolder(ctx, mount._id, input.relativePath))) {
      if (!policyIncludesPath(mountPolicy, input.relativePath)) return { skipped: true as const, reason: "filtered" as const };
      if (mountPolicy.discovery === "explicit" && !choseNotebook) return { skipped: true as const, reason: "explicit-only" as const };
      if (mountPolicy.discovery === "ask" && !choseNotebook) {
        if (discoveryRequest?.state === "ignored")
          return { skipped: true as const, reason: "ignored-by-user" as const };
        const now = Date.now();
        if (discoveryRequest) {
          if (discoveryRequest.state === "pending" && discoveryRequest.mountId === mount._id &&
              discoveryRequest.relativePath === input.relativePath && discoveryRequest.size === input.size &&
              discoveryRequest.contentHash === input.contentHash && discoveryRequest.nativeFormat === input.nativeFormat)
            return { skipped: true as const, reason: "approval-required" as const };
          await ctx.db.patch(discoveryRequest._id, {
            mountId: mount._id,
            relativePath: input.relativePath,
            size: input.size,
            contentHash: input.contentHash,
            nativeFormat: input.nativeFormat,
            state: "pending",
            updatedAt: now,
          });
        } else {
          await ctx.db.insert("syncDiscoveryRequests", {
            accountId: actor.accountId,
            deviceId: device._id,
            mountId: mount._id,
            localResourceId: input.localResourceId,
            relativePath: input.relativePath,
            size: input.size,
            contentHash: input.contentHash,
            nativeFormat: input.nativeFormat,
            state: "pending",
            createdAt: now,
            updatedAt: now,
          });
        }
        return { skipped: true as const, reason: "approval-required" as const };
      }
    }
    // A PDF or picture is only its bytes: kept on this computer only, there is nothing to show of it.
    if (isKeptAsIsFormat(input.nativeFormat) && mountPolicy.cloudContent !== "full") return { skipped: true as const, reason: "filtered" as const };
    // A OneNote page is listed without what it says until someone opens it.
    if (isOneNoteFormat(input.nativeFormat)) input = { ...input, contentHash: undefined };
    const parts = input.relativePath.replaceAll("\\", "/").split("/").filter(Boolean);
    const title = displayName(parts.pop()!, input.nativeFormat);
    // A file picked on its own lands at the top of the Library (the Add sheet moves it where it was sent).
    const parentId = mount.selectedFile ? null : await ensureMountFolder(ctx, actor, mount, parts, await lookups.sharing());
    const now = Date.now();
    const editedAt = sourceDate(input.modifiedAt, now);
    const workId = await ctx.db.insert("spectraArtifacts", { ownerAccountId: actor.accountId, schoolId: actor.schoolId, blueprintKey: "resource", resourceClass: "resource", nativeFormat: input.nativeFormat, compatibilityProfile: "strict-native", title, summary: isOneNoteFormat(input.nativeFormat) ? "OneNote page" : formatByteCount(input.size), content: null, schemaVersion: 1, contentHash: input.contentHash, tags: [], status: "active", createdFrom: { source: "manual" }, createdAt: now, updatedAt: editedAt });
    const replicaId = await ctx.db.insert("workReplicas", { accountId: actor.accountId, workId, kind: "local", deviceId: device._id, mountId: mount._id, localResourceId: input.localResourceId, relativePath: input.relativePath, nativeFormat: input.nativeFormat, revision: input.contentHash ?? `discovered:${input.localResourceId}`, contentHash: input.contentHash, state: input.contentHash && mountPolicy.cloudContent !== "full" ? "current" : "ahead", lastVerifiedAt: input.contentHash ? now : undefined, updatedAt: now });
    await placeSourceNode(ctx, { accountId: actor.accountId, schoolId: actor.schoolId, kind: "work", sourceId: String(workId), name: title, target: { parentId }, typeKey: "resource", placedByAccountId: actor.accountId, activityAt: editedAt, size: input.size });
    if (discoveryRequest) await ctx.db.delete(discoveryRequest._id);
    return {
      workId,
      replicaId,
      revision: input.contentHash ?? `discovered:${input.localResourceId}`,
      payloadHash: undefined,
      needsPayload: !isOneNoteFormat(input.nativeFormat) && mountPolicy.cloudContent === "full" && bringsPayload(input.nativeFormat),
    };
}

/**
 * How long after a visit a OneNote page's changes still come over. An open
 * board asks again every two minutes, so it is always within this.
 */
const CONTENT_WANTED_MS = 20 * 60_000;

/** How soon the same work may ask its computer to read it again. */
const EXPORT_REQUEST_REPEAT_MS = 30_000;
// The visible board refreshes every 120 seconds. Allow for different request
// arrival delays so the next refresh does not have to wait an extra interval.
const EXPORT_REFRESH_REPEAT_MS = 115_000;

/**
 * Someone opened a OneNote page Spectra has listed but never read. Asks the
 * computer that has it to read it now, through its work signal. Pages are
 * listed without their content so a notebook of thousands of pages costs one
 * row each; their content travels only once someone wants it.
 */
export const requestExport = mutation({
  // `refresh`: someone opened a page Spectra already has. OneNote does not
  // date every change (another add-in's edits keep the page's time), so the
  // computer reads the page again rather than trusting the time.
  args: { workId: v.id("spectraArtifacts"), refresh: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const work = await loadArtifactAuthority(ctx, args.workId);
    if (!work || work.lifecycle === "deleted" || work.ownerAccountId !== actor.accountId) throw new Error("WORK_NOT_FOUND");
    const locals = await ctx.db.query("workReplicas")
      .withIndex("by_work_kind_account", (q) => q.eq("workId", args.workId).eq("kind", "local").eq("accountId", actor.accountId))
      .take(10);
    const now = Date.now();
    let requested = 0;
    for (const local of locals) {
      if (!isOneNoteFormat(local.nativeFormat) || (local.payloadRef && !args.refresh) || local.state === "unavailable" || !local.deviceId) continue;
      if (local.exportRequestedAt && now - local.exportRequestedAt < EXPORT_REQUEST_REPEAT_MS) {
        requested += 1;
        continue;
      }
      if (args.refresh && local.payloadRef && local.exportRefreshedAt && now - local.exportRefreshedAt < EXPORT_REFRESH_REPEAT_MS) continue;
      await ctx.db.patch(local._id, { exportRequestedAt: now, contentWantedAt: now, ...(local.payloadRef ? { exportRefreshedAt: now } : {}) });
      requested += 1;
    }
    return { requested: requested > 0 };
  },
});

/** The Bridge takes the pages someone is waiting for. Taking clears the ask;
 * a page that could not be read is asked for again by the page still waiting. */
export const claimExports = mutation({
  args: { credential: v.string() },
  handler: async (ctx, args) => {
    const { device } = await requireDevice(ctx, args.credential);
    if (await bridgeHold(ctx, device)) return { exports: [] };
    const waiting = await ctx.db.query("workReplicas")
      .withIndex("by_device_export", (q) => q.eq("deviceId", device._id).gt("exportRequestedAt", 0))
      .take(10);
    const mounts = new Map<string, Doc<"bridgeMounts"> | null>();
    const exports: Array<{ replicaId: Id<"workReplicas">; grantId: string; localResourceId: string; relativePath: string }> = [];
    for (const replica of waiting) {
      await ctx.db.patch(replica._id, { exportRequestedAt: undefined });
      // A page Spectra already has is asked for again only by a visit (requestExport's `refresh`).
      if (!replica.mountId || !replica.localResourceId || !replica.relativePath) continue;
      const key = String(replica.mountId);
      if (!mounts.has(key)) mounts.set(key, await ctx.db.get(replica.mountId));
      const mount = mounts.get(key);
      if (!mount || mount.state !== "active" || mount.deviceId !== device._id) continue;
      exports.push({ replicaId: replica._id, grantId: mount.grantId, localResourceId: replica.localResourceId, relativePath: replica.relativePath });
    }
    return { exports };
  },
});

export const discoverResourcesPage = mutation({
  args: {
    credential: v.string(),
    mountId: v.id("bridgeMounts"),
    resources: v.array(v.object({
      localResourceId: v.string(),
      relativePath: v.string(),
      size: v.number(),
      contentHash: v.optional(v.string()),
      nativeFormat: v.string(),
    })),
  },
  handler: async (ctx, args) => {
    const [{ device, actor }, mount] = await Promise.all([
      requireDevice(ctx, args.credential),
      ctx.db.get(args.mountId),
    ]);
    if (!mount || mount.deviceId !== device._id || mount.accountId !== actor.accountId || !mount.rootOrgNodeId || mount.state !== "active")
      throw new Error("MOUNT_NOT_ACTIVE");
    await assertBridgeMaySend(ctx, device);
    if (!args.resources.length || args.resources.length > 100)
      throw new Error("DISCOVERY_PAGE_SIZE_INVALID");
    // An older Bridge rescans the same unchanged folder over and over; the
    // same page within a few minutes gets the same answer without a pass over
    // every file. Any change on disk changes the page, so it misses.
    const now = Date.now();
    const pageDigest = await digest(JSON.stringify(args.resources.map((resource) => [
      resource.localResourceId, resource.relativePath, resource.size, resource.contentHash ?? "", resource.nativeFormat,
    ])));
    const cached = await ctx.db.query("bridgeDiscoveryDigests")
      .withIndex("by_mount_digest", (q) => q.eq("mountId", mount._id).eq("digest", pageDigest))
      .first();
    type Registration = Awaited<ReturnType<typeof discoverResourceForMount>>;
    if (cached && cached.expiresAt > now) return { registrations: cached.registrations as Registration[] };
    const counted = countingWrites(ctx);
    const lookups = resourceDiscoveryLookups(counted.ctx, actor, mount);
    const registrations: Registration[] = [];
    for (const rawResource of args.resources) {
      const parsed = discoveredResourceSchema.safeParse(rawResource);
      if (!parsed.success) {
        registrations.push({
          skipped: true as const,
          reason: "resource-metadata-invalid" as const,
        });
        continue;
      }
      // Valid resource mutations remain one Convex transaction. An
      // infrastructure failure rolls the page back for replay instead of
      // leaving a half-created work after an in-handler catch.
      registrations.push(await discoverResourceForMount(
        counted.ctx,
        device,
        actor,
        mount as Doc<"bridgeMounts"> & { rootOrgNodeId: Id<"orgNodes"> },
        parsed.data,
        lookups,
      ));
    }
    // Only a page that changed nothing and names only works already in
    // Spectra is kept: approvals and folder rules never wait on it.
    const keep = counted.seen.writes === 0 && registrations.every((registration) => registration.workId !== undefined);
    const kept = await ctx.db.query("bridgeDiscoveryDigests")
      .withIndex("by_mount_digest", (q) => q.eq("mountId", mount._id))
      .take(20);
    await Promise.all(kept
      .filter((row) => row.expiresAt <= now || row.digest === pageDigest)
      .map((row) => ctx.db.delete(row._id)));
    if (keep) await ctx.db.insert("bridgeDiscoveryDigests", {
      mountId: mount._id,
      digest: pageDigest,
      registrations,
      expiresAt: now + DISCOVERY_DIGEST_TTL_MS,
    });
    return { registrations };
  },
});

/** Answers kept for folders that stopped scanning. */
export const purgeDiscoveryDigests = internalMutation({
  args: {},
  handler: async (ctx) => {
    const expired = await ctx.db.query("bridgeDiscoveryDigests")
      .withIndex("by_expires", (q) => q.lt("expiresAt", Date.now()))
      .take(500);
    await Promise.all(expired.map((row) => ctx.db.delete(row._id)));
    return { purged: expired.length };
  },
});

export const pendingDiscovery = query({
  args: { mountId: v.optional(v.id("bridgeMounts")) },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    const mounts = args.mountId
      ? [await ctx.db.get(args.mountId)]
      : await ctx.db.query("bridgeMounts")
          .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
          .take(100);
    const rows = [];
    for (const mount of mounts) {
      if (!mount || mount.accountId !== actor.accountId) continue;
      const pending = await ctx.db.query("syncDiscoveryRequests")
        .withIndex("by_mount_state", (q) => q.eq("mountId", mount._id).eq("state", "pending"))
        .take(200);
      rows.push(...pending.map((request) => ({ ...request, mountLabel: mount.rootLabel })));
    }
    return rows.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  },
});

/**
 * Files the person picked that sit inside folders already syncing. Those
 * Spectra has are named; the rest are approved to sync whatever the folder's
 * rule for new files says, and their folders are named so the page can ask
 * Bridge to look again.
 */
export const pickWithinFolders = mutation({
  args: { items: v.array(v.object({ grantId: v.string(), relativePath: v.string(), folder: v.optional(v.boolean()) })) },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    if (args.items.length > 100) throw new Error("PICKED_FILES_TOO_MANY: Pick up to 100 files at a time.");
    const mounts = await ctx.db.query("bridgeMounts")
      .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "active"))
      .take(100);
    const byGrant = new Map(mounts.map((mount) => [mount.grantId, mount]));
    const now = Date.now();
    const rescan = new Set<string>();
    const results: Array<{ grantId: string; relativePath: string; state: "synced" | "approved" | "unknown" }> = [];
    for (const { grantId, relativePath, folder } of args.items) {
      const mount = byGrant.get(grantId);
      const named = relativePath.replaceAll("\\", "/");
      const path = folder && named && !named.endsWith("/") ? `${named}/` : named;
      if (!mount || !path || path.length > 1024 || mount.selectedFile) {
        results.push({ grantId, relativePath, state: "unknown" });
        continue;
      }
      const replica = await ctx.db.query("workReplicas")
        .withIndex("by_device_mount_path", (q) => q.eq("deviceId", mount.deviceId).eq("mountId", mount._id).eq("relativePath", path))
        .first();
      if (replica) {
        results.push({ grantId, relativePath, state: "synced" });
        continue;
      }
      const request = await ctx.db.query("syncDiscoveryRequests")
        .withIndex("by_mount_path", (q) => q.eq("mountId", mount._id).eq("relativePath", path))
        .first();
      if (request) {
        if (request.state !== "approved") await ctx.db.patch(request._id, { state: "approved", updatedAt: now });
      } else {
        await ctx.db.insert("syncDiscoveryRequests", {
          accountId: actor.accountId,
          deviceId: mount.deviceId,
          mountId: mount._id,
          localResourceId: `picked:${path}`,
          relativePath: path,
          size: 0,
          nativeFormat: "unknown",
          state: "approved",
          createdAt: now,
          updatedAt: now,
        });
      }
      rescan.add(grantId);
      results.push({ grantId, relativePath, state: "approved" });
    }
    return { results, rescan: [...rescan] };
  },
});

export const resolveDiscovery = mutation({
  args: {
    requestIds: v.array(v.id("syncDiscoveryRequests")),
    action: v.union(v.literal("approve"), v.literal("ignore")),
    alwaysHere: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx);
    if (!actor) throw new Error("AUTH_ACCOUNT_REQUIRED");
    if (!args.requestIds.length || args.requestIds.length > 200)
      throw new Error("DISCOVERY_REQUEST_COUNT_INVALID");
    const now = Date.now();
    const requests = await Promise.all(args.requestIds.map((id) => ctx.db.get(id)));
    const owned = requests.filter((request) => request?.accountId === actor.accountId);
    if (owned.length !== args.requestIds.length) throw new Error("DISCOVERY_REQUEST_NOT_FOUND");
    await Promise.all(owned.map((request) => ctx.db.patch(request!._id, {
      state: args.action === "approve" ? "approved" : "ignored",
      updatedAt: now,
    })));
    if (args.action === "approve" && args.alwaysHere) {
      const mountIds = [...new Set(owned.map((request) => request!.mountId))];
      for (const mountId of mountIds) {
        const existing = await ctx.db.query("syncPolicies")
          .withIndex("by_account_scope", (q) => q.eq("accountId", actor.accountId).eq("scopeKind", "mount").eq("scopeId", String(mountId)))
          .unique();
        if (existing) await ctx.db.patch(existing._id, { discovery: "auto", updatedAt: now });
      }
    }
    return { resolved: owned.length, rescanRequired: args.action === "approve" };
  },
});

/**
 * First copies a computer may start in a day. Real folders stay far below it
 * (a person's whole storage is a few gigabytes): only a Bridge that asks to
 * upload the same files over and over, never finishing one, gets here.
 */
export const NEW_FILE_BYTES_PER_DAY = 200 * 1024 * 1024 * 1024;

async function countNewFileBytes(ctx: MutationCtx, device: Doc<"bridgeDevices">, bytes: number, now: number) {
  const day = new Date(now).toISOString().slice(0, 10);
  const row = await ctx.db.query("bridgeDailyCalls")
    .withIndex("by_device_day", (q) => q.eq("deviceId", device._id).eq("day", day))
    .unique();
  const sent = (row?.newFileBytes ?? 0) + bytes;
  if (sent > NEW_FILE_BYTES_PER_DAY)
    throw new Error("UPLOAD_BUDGET: This computer keeps sending the same files without finishing. It carries on tomorrow.");
  if (row) await ctx.db.patch(row._id, { newFileBytes: sent });
  else await ctx.db.insert("bridgeDailyCalls", { deviceId: device._id, accountId: device.accountId, day, calls: 0, newFileBytes: sent });
}

export const beginPayloadUpload = mutation({
  args: {
    credential: v.string(),
    replicaId: v.id("workReplicas"),
    hash: v.string(),
    bytes: v.number(),
    mediaType: v.string(),
    /** Newer Bridges: the upload may go to the blob Worker, which answers with a receipt. */
    blobs: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    await assertBridgeMaySend(ctx, device);
    const input = z.object({
      hash: z.string().regex(/^[a-f0-9]{64}$/),
      bytes: z.number().int().min(0).max(100 * 1024 * 1024),
      mediaType: z.string().min(1).max(120),
    }).parse({ hash: args.hash, bytes: args.bytes, mediaType: args.mediaType });
    const replica = await ctx.db.get(args.replicaId);
    if (!replica || replica.accountId !== device.accountId || replica.deviceId !== device._id)
      throw new Error("REPLICA_NOT_OWNED_BY_DEVICE");
    await requireArtifactModify(ctx, actor, replica.workId);
    await assertPayloadWriteAllowed(ctx, device.accountId, replica.workId, replica.mountId);
    const existing = await ctx.db.query("payloadObjects")
      .withIndex("by_account_hash", (q) => q.eq("accountId", device.accountId).eq("hash", input.hash))
      .unique();
    if (existing?.state === "quarantined") throw new Error("PAYLOAD_HASH_QUARANTINED");
    if (existing?.state === "active") {
      const stored = await storedPayloadFacts(ctx, existing);
      if (!stored || stored.size !== existing.bytes || existing.bytes !== input.bytes)
        throw new Error("PAYLOAD_SIZE_MISMATCH");
      if (stored.sha256 !== input.hash) throw new Error("PAYLOAD_HASH_MISMATCH");
      return { deduplicated: true as const, payloadRef: String(existing._id) };
    }
    // Bytes from a computer count toward the person's storage and stop at its limit, as uploads do.
    await assertStorageRoom(ctx, device.accountId, input.bytes, actor.schoolId);
    const now = Date.now();
    if (!replica.payloadRef) {
      // A file's first copy is the person adding it: a big first import goes through in one go.
      await countNewFileBytes(ctx, device, input.bytes, now);
    } else {
      // Newer versions of files Spectra has: up to 2 GB a day by itself; the rest waits for tomorrow, or for Sync now.
      if (await uploadsHeld(ctx, device._id, now))
        throw new Error("UPLOAD_BUDGET: This computer sent 2 GB today. The rest goes tomorrow, or now with Sync now in Spectra.");
      await addUploadBytes(ctx, device, input.bytes, now);
    }
    // Bytes go straight to R2 for a Bridge that reads receipts; an older one
    // keeps Convex storage, and the one-off mover takes those across later.
    const address = args.blobs ? await blobUploadAddress("p", device.accountId) : null;
    return { deduplicated: false as const, uploadUrl: address ?? await ctx.storage.generateUploadUrl() };
  },
});

/** The payload row for bytes a Bridge stored: a new upload is checked
 * against its storage digest, a known hash against the bytes already kept.
 * A caller-supplied unbound storage id does not prove ownership of an
 * in-flight upload, so redundant bytes are left for provenance-aware cleanup. */
async function adoptPayloadObject(
  ctx: MutationCtx,
  accountId: Id<"accounts">,
  input: { hash: string; bytes: number; mediaType: string; storageId?: Id<"_storage">; receipt?: string; payloadRef?: string },
  schoolId: Id<"schools"> | undefined,
) {
  const uploadedMetadata = input.storageId ? await ctx.db.system.get(input.storageId) : null;
  if (input.storageId) {
    if (!uploadedMetadata || uploadedMetadata.size !== input.bytes) throw new Error("PAYLOAD_SIZE_MISMATCH");
    if (normalizeSha256(uploadedMetadata.sha256) !== input.hash) throw new Error("PAYLOAD_HASH_MISMATCH");
  }
  // Bytes a newer Bridge sent to R2: the Worker's receipt is the proof of what arrived.
  const receipt = input.receipt ? await payloadReceipt(input.receipt, accountId) : null;
  if (receipt && (receipt.bytes !== input.bytes || receipt.sha256 !== input.hash)) {
    await forgetBlob(ctx, receipt.key);
    throw new Error(receipt.bytes !== input.bytes ? "PAYLOAD_SIZE_MISMATCH" : "PAYLOAD_HASH_MISMATCH");
  }
  let payload = await ctx.db.query("payloadObjects")
    .withIndex("by_account_hash", (q) => q.eq("accountId", accountId).eq("hash", input.hash))
    .unique();
  if (payload?.state === "quarantined") throw new Error("PAYLOAD_HASH_QUARANTINED");
  if (!payload || payload.state === "released") {
    if (!input.storageId && !receipt) throw new Error("PAYLOAD_STORAGE_REQUIRED");
    if (input.storageId && await storageHasOtherBinding(ctx, input.storageId,
      { table: "payloadObjects", id: payload ? String(payload._id) : "" }))
      throw new Error("PAYLOAD_STORAGE_OWNERSHIP");
    if (receipt && await ctx.db.query("payloadObjects").withIndex("by_blob_key", (q) => q.eq("blobKey", receipt.key)).first())
      throw new Error("PAYLOAD_STORAGE_OWNERSHIP");
    const where = receipt ? { storageId: undefined, blobKey: receipt.key } : { storageId: input.storageId, blobKey: undefined };
    if (payload) {
      await ctx.db.patch(payload._id, { ...where, bytes: input.bytes, mediaType: input.mediaType, refCount: 0, state: "active", releasedAt: undefined, verifiedAt: Date.now() });
      payload = (await ctx.db.get(payload._id))!;
    } else {
      const payloadId = await ctx.db.insert("payloadObjects", {
        accountId,
        hash: input.hash,
        ...where,
        bytes: input.bytes,
        mediaType: input.mediaType,
        refCount: 0,
        state: "active",
        createdAt: Date.now(),
        verifiedAt: Date.now(),
      });
      payload = (await ctx.db.get(payloadId))!;
    }
    // New bytes are kept from here: they count toward storage until released.
    if (schoolId && payload.bytes > 0)
      await recordMeterEvent(ctx, {
        schoolId,
        accountId,
        category: "storage_bytes",
        quantity: payload.bytes,
        sourceType: "payload_active",
        sourceId: String(payload._id),
        idempotencyKey: `payload-active:${String(payload._id)}:${payload.verifiedAt ?? payload.createdAt}`,
        dimensions: { source: "bridge" },
        occurredAt: Date.now(),
      });
  } else {
    // Legacy active rows can predate digest verification. A dedup hit must
    // prove its stored bytes before advancing either replica or a receipt.
    const stored = payload.storageId && payload.storageId === input.storageId && uploadedMetadata
      ? { size: uploadedMetadata.size, sha256: normalizeSha256(uploadedMetadata.sha256) }
      : await storedPayloadFacts(ctx, payload);
    if (!stored || stored.size !== payload.bytes || payload.bytes !== input.bytes)
      throw new Error("PAYLOAD_SIZE_MISMATCH");
    if (stored.sha256 !== input.hash) throw new Error("PAYLOAD_HASH_MISMATCH");
    // The same bytes were already kept: a second R2 copy isn't needed (a
    // retry with the receipt the row took is the row itself).
    if (receipt && payload.blobKey !== receipt.key) await forgetBlob(ctx, receipt.key);
  }
  if (input.payloadRef && input.payloadRef !== String(payload._id))
    throw new Error("PAYLOAD_REFERENCE_MISMATCH");
  return payload;
}

export const commitPayloadUpload = mutation({
  args: {
    credential: v.string(),
    replicaId: v.id("workReplicas"),
    hash: v.string(),
    bytes: v.number(),
    mediaType: v.string(),
    storageId: v.optional(v.id("_storage")),
    /** The blob Worker's receipt, for bytes a newer Bridge sent to R2. */
    receipt: v.optional(v.string()),
    payloadRef: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    await assertBridgeMaySend(ctx, device);
    const input = z.object({
      hash: z.string().regex(/^[a-f0-9]{64}$/),
      bytes: z.number().int().min(0).max(100 * 1024 * 1024),
      mediaType: z.string().min(1).max(120),
      payloadRef: z.string().optional(),
    }).parse(args);
    const replica = await ctx.db.get(args.replicaId);
    if (!replica || replica.accountId !== device.accountId || replica.deviceId !== device._id)
      throw new Error("REPLICA_NOT_OWNED_BY_DEVICE");
    await requireArtifactModify(ctx, actor, replica.workId);
    await assertPayloadWriteAllowed(ctx, device.accountId, replica.workId, replica.mountId);
    const payload = await adoptPayloadObject(ctx, device.accountId, { ...input, storageId: args.storageId, receipt: args.receipt }, actor.schoolId);
    const now = Date.now();
    const cloud = await ctx.db.query("workReplicas")
      .withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud"))
      .unique();
    const uploadedPayloadRef = String(payload._id);
    const oneNote = isOneNoteFormat(replica.nativeFormat);
    const repeatsCurrentPayload = replica.payloadRef === uploadedPayloadRef &&
      replica.revision === input.hash && replica.contentHash === input.hash;
    if (oneNote && replica.nativeObservationId && repeatsCurrentPayload) {
      const observation = await ctx.db.get(replica.nativeObservationId);
      await touchDevice(ctx, device, now);
      return {
        payloadRef: uploadedPayloadRef,
        externalChange: !observation?.readbackOf && observation?.revisionBefore !== input.hash,
        ...(observation?.state === "conflicted" ? { conflicted: true as const } : {}),
      };
    }
    // The retained base is the last verified agreement, not the local
    // revision observed immediately before this upload. Keeping it stable is
    // what lets later local saves distinguish an unchanged cloud from a real
    // concurrent cloud edit.
    const retainedBaseRevision = replica.baseRevision ?? replica.contentHash ?? replica.revision;
    const externalKey = await deriveSyncIdempotencyKey({
      workId: String(replica.workId),
      target: oneNote ? `${replica._id}:${replica.nativeObservationId ?? "initial"}` : String(replica.deviceId ?? device._id),
      baseRevision: retainedBaseRevision,
      targetRevision: input.hash,
      direction: "external",
    });
    const existingExternal = await ctx.db.query("syncOperations")
      .withIndex("by_account_key", (q) => q.eq("accountId", device.accountId).eq("idempotencyKey", externalKey))
      .unique();
    const exactReplay = Boolean(
      existingExternal &&
      repeatsCurrentPayload,
    );
    await retireSupersededExternalOperations(ctx, {
      workId: replica.workId,
      replicaRevisions: [{ replicaId: replica._id, revision: input.hash }],
      now,
    });
    if (exactReplay) {
      await touchDevice(ctx, device, now);
      const replayResult = {
        payloadRef: uploadedPayloadRef,
        externalChange: existingExternal?.revisionBefore !== input.hash,
      };
      return existingExternal?.state === "conflicted"
        ? { ...replayResult, conflicted: true as const }
        : replayResult;
    }

    const cloudRevision = cloud?.contentHash ?? cloud?.revision;
    const cloudMatchesUpload = Boolean(cloud?.payloadRef && cloudRevision === input.hash);
    const cloudNeedsFirstPayload = !cloud?.payloadRef;
    const cloudChangedSinceReplicaBase = Boolean(
      cloud?.payloadRef &&
      cloudRevision !== retainedBaseRevision &&
      cloudRevision !== input.hash,
    );
    const externalChange = replica.payloadRef !== uploadedPayloadRef || replica.contentHash !== input.hash;
    if (cloudChangedSinceReplicaBase && !cloudNeedsFirstPayload) {
      await ctx.db.patch(replica._id, {
        payloadRef: uploadedPayloadRef,
        baseRevision: retainedBaseRevision,
        revision: input.hash,
        contentHash: input.hash,
        state: "diverged",
        updatedAt: now,
      });
      if (!existingExternal) {
        const observation = await ctx.db.insert("syncOperations", {
          accountId: device.accountId,
          workId: replica.workId,
          replicaId: replica._id,
          idempotencyKey: externalKey,
          direction: "external",
          revisionBefore: replica.revision,
          revisionAfter: input.hash,
          state: "conflicted",
          actorKind: "external-edit",
          errorCode: "stale-revision",
          createdAt: now,
          updatedAt: now,
        });
        if (oneNote) await ctx.db.patch(replica._id, { nativeObservationId: observation });
      } else if (existingExternal.state !== "conflicted") {
        await ctx.db.patch(existingExternal._id, {
          state: "conflicted",
          errorCode: "stale-revision",
          updatedAt: now,
        });
      }
      const existingConflict = await ctx.db.query("syncConflicts")
        .withIndex("by_work_state", (q) => q.eq("workId", replica.workId).eq("state", "open"))
        .filter((q) => q.and(
          q.eq(q.field("localRevision"), input.hash),
          q.eq(q.field("spectraRevision"), cloud.revision),
        ))
        .first();
      if (!existingConflict) await ctx.db.insert("syncConflicts", {
        accountId: device.accountId,
        workId: replica.workId,
        replicaIds: [replica._id, cloud._id],
        regionIds: [],
        partNames: [],
        localRevision: input.hash,
        spectraRevision: cloud.revision,
        localPayloadRef: uploadedPayloadRef,
        spectraPayloadRef: cloud.payloadRef,
        state: "open",
        createdAt: now,
        updatedAt: now,
      });
      const activeWrites = await ctx.db.query("bridgeWriteRequests")
        .withIndex("by_work_created", (q) => q.eq("workId", replica.workId))
        .order("desc")
        .take(50);
      for (const request of activeWrites.filter((candidate) => candidate.replicaId === replica._id && (candidate.state === "pending" || candidate.state === "claimed"))) {
        await ctx.db.patch(request._id, { state: "conflicted", errorCode: "external-save-during-write", claimedAt: undefined, updatedAt: now });
        const pendingOperation = await syncOperationForBridgeWrite(ctx, request);
        if (pendingOperation) await ctx.db.patch(pendingOperation._id, { state: "conflicted", errorCode: "external-save-during-write", updatedAt: now });
      }
      await ctx.db.patch(cloud._id, { state: "diverged", updatedAt: now });
      await touchDevice(ctx, device, now);
      await enqueueNativeOutbox(ctx, replica.workId, "reconcile");
      return { payloadRef: uploadedPayloadRef, externalChange: true, conflicted: true };
    }
    const replicasAgree = cloudNeedsFirstPayload || cloudMatchesUpload;
    await ctx.db.patch(replica._id, {
      payloadRef: uploadedPayloadRef,
      baseRevision: replicasAgree ? input.hash : retainedBaseRevision,
      revision: input.hash,
      contentHash: input.hash,
      state: replicasAgree ? "current" : "ahead",
      lastVerifiedAt: now,
      updatedAt: now,
    });
    // A Word save Spectra has not taken in: the server merges it even when
    // no studio tab is open.
    if (!replicasAgree) await enqueueNativeOutbox(ctx, replica.workId, "reconcile");
    if (!cloud) {
      await ctx.db.insert("workReplicas", {
        accountId: device.accountId,
        workId: replica.workId,
        kind: "cloud",
        nativeFormat: replica.nativeFormat,
        payloadRef: uploadedPayloadRef,
        preservedCarryVersion: 1,
        compatibilityProfile: "strict-native",
        revision: input.hash,
        baseRevision: input.hash,
        contentHash: input.hash,
        state: "current",
        lastVerifiedAt: now,
        updatedAt: now,
      });
    } else if (!cloud.payloadRef) {
      // Replica migration can create the cloud identity before the first
      // native payload arrives. Attach that retained payload now; never
      // replace an already-retained divergent cloud version here.
      await ctx.db.patch(cloud._id, {
        payloadRef: uploadedPayloadRef,
        preservedCarryVersion: 1,
        nativeFormat: replica.nativeFormat,
        revision: input.hash,
        baseRevision: input.hash,
        contentHash: input.hash,
        state: "current",
        lastVerifiedAt: now,
        updatedAt: now,
      });
    } else if (cloudMatchesUpload) {
      await ctx.db.patch(cloud._id, {
        baseRevision: input.hash,
        state: "current",
        lastVerifiedAt: now,
        updatedAt: now,
      });
    } else {
      // The upload verified newer local bytes only. The cloud payload remains
      // retained at the common base, so it is behind rather than current.
      await ctx.db.patch(cloud._id, { state: "behind", updatedAt: now });
      const activeWrite = await activeWriteForReplica(ctx, replica);
      if (
        activeWrite &&
        input.hash !== activeWrite.baseRevision &&
        input.hash !== activeWrite.targetRevision
      ) {
        await ctx.db.patch(activeWrite._id, {
          state: "failed",
          errorCode: "external-save-during-write",
          claimedAt: undefined,
          updatedAt: now,
        });
        // A change set is rebuilt from the merged page rather than retried.
        if (activeWrite.writeMode === "changeset") await enqueueNativeOutbox(ctx, replica.workId, "materialize");
        const pendingOperation = await syncOperationForBridgeWrite(ctx, activeWrite);
        if (pendingOperation)
          await ctx.db.patch(pendingOperation._id, {
            state: "failed",
            errorCode: "external-save-during-write",
            updatedAt: now,
          });
        if (pendingOperation?.actorKind === "ai" && pendingOperation.runId)
          await settleRunNativeOutcome(ctx, pendingOperation.runId);
        const resolving = await ctx.db.query("syncConflicts")
          .withIndex("by_request_account_state", (q) => q.eq("resolutionRequestId", activeWrite._id).eq("accountId", activeWrite.accountId).eq("state", "resolving-spectra"))
          .take(50);
        await Promise.all(resolving
          .filter((conflict) => conflict.workId === replica.workId && conflict.resolutionRequestId === activeWrite._id)
          .map((conflict) => ctx.db.patch(conflict._id, {
            state: "open",
            resolutionRequestId: undefined,
            errorCode: "resolution-write-superseded",
            updatedAt: now,
          })));
      }
    }
    // Complete a local -> Spectra F6 transition only after the uploaded
    // payload is attached to the cloud replica. Until this point the local
    // source remains active so a failed/offline upload cannot lose the file.
    const pendingTransitions = await ctx.db.query("storageStrategyTransitions")
      .withIndex("by_work_created", (q) => q.eq("workId", replica.workId))
      .order("desc")
      .take(20);
    const cloudTransition = pendingTransitions.find(
      (transition) =>
        transition.state === "pending" &&
        (transition.toPreset === "spectra" || transition.toPreset === "both"),
    );
    // Re-read the cloud row after the insert/patch above. The initial query is
    // intentionally a snapshot and may be null or still contain the old
    // payloadRef, which must never leave an otherwise completed F6 transition
    // stuck in `pending`.
    const cloudAfterUpload = await ctx.db.query("workReplicas")
      .withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud"))
      .unique();
    if (cloudTransition && cloudAfterUpload?.payloadRef === String(payload._id)) {
      const local = await ctx.db.get(replica._id);
      if (local) {
        await ctx.db.patch(local._id, cloudTransition.toPreset === "spectra"
          ? { state: "unavailable", unavailableReason: "unlinked-by-user", updatedAt: now }
          : { state: "current", unavailableReason: undefined, lastVerifiedAt: now, updatedAt: now });
      }
      await ctx.db.patch(cloudTransition._id, {
        state: "verified",
        after: {
          ...(cloudTransition.after as Record<string, unknown> | undefined),
          cloudPayloadRef: String(payload._id),
          physicalLocalAction: cloudTransition.toPreset === "spectra" ? "leave-file-in-place" : "retain",
        },
        updatedAt: now,
      });
    }
    if (!existingExternal) {
      const observation = await ctx.db.insert("syncOperations", {
        accountId: device.accountId,
        workId: replica.workId,
        replicaId: replica._id,
        idempotencyKey: externalKey,
        direction: "external",
        revisionBefore: replica.revision,
        revisionAfter: input.hash,
        state: replicasAgree ? "verified" : "applied",
        actorKind: "external-edit",
        createdAt: now,
        updatedAt: now,
      });
      if (oneNote) await ctx.db.patch(replica._id, { nativeObservationId: observation });
    }
    await touchDevice(ctx, device, now);
    return { payloadRef: uploadedPayloadRef, externalChange };
  },
});

/** Bridge polls this so Keep in Spectra can ingest disk bytes that were never
 * uploaded (metadata-only discovery). Waiting for a watcher change never fires. */
const payloadUploadCursorSchema = z.object({
  accountId: z.string(),
  transitionCursor: z.string().nullable(),
  transitionIds: z.array(z.string()).max(20),
  source: z.object({
    transitionId: z.string(),
    offset: z.number().int().nonnegative(),
    replicaCursor: z.string().nullable(),
  }).optional(),
});

/** The next file whose bytes Spectra asked this computer for. Its hold is the caller's to check. */
async function claimPayloadUpload(ctx: MutationCtx, device: Doc<"bridgeDevices">, actor: BridgeActor) {
  let cursor: z.infer<typeof payloadUploadCursorSchema> = {
    accountId: String(actor.accountId), transitionCursor: null, transitionIds: [],
  };
  try {
    const parsed = payloadUploadCursorSchema.safeParse(JSON.parse(device.payloadUploadCursor ?? "null"));
    if (parsed.success && parsed.data.accountId === String(actor.accountId)) cursor = parsed.data;
  } catch { /* Older devices and invalid saved cursors start a fresh pass. */ }
  const saveCursor = async () => {
    const hasMore = Boolean(cursor.source || cursor.transitionIds.length || cursor.transitionCursor);
    const next = hasMore ? JSON.stringify(cursor) : undefined;
    if (device.payloadUploadCursor !== next)
      await ctx.db.patch(device._id, { payloadUploadCursor: next });
    return hasMore;
  };
  let paginated = false;
  if (!cursor.source && !cursor.transitionIds.length) {
    try {
      const page = await ctx.db.query("storageStrategyTransitions")
        .withIndex("by_account_state", (q) => q.eq("accountId", actor.accountId).eq("state", "pending"))
        .paginate({ cursor: cursor.transitionCursor, numItems: 20 });
      cursor.transitionIds = page.page.map((transition) => String(transition._id));
      cursor.transitionCursor = page.isDone ? null : page.continueCursor;
      paginated = true;
    } catch (error) {
      if (!cursor.transitionCursor || !/cursor/i.test(String(error))) throw error;
      await ctx.db.patch(device._id, { payloadUploadCursor: undefined });
      return { request: null, hasMore: true };
    }
  }
  const transitionKey = cursor.source?.transitionId ?? cursor.transitionIds.shift();
  const transitionId = transitionKey ? ctx.db.normalizeId("storageStrategyTransitions", transitionKey) : null;
  const transition = transitionId ? await ctx.db.get(transitionId) : null;
  if (!transition || transition.accountId !== actor.accountId || transition.state !== "pending" ||
      (transition.toPreset !== "spectra" && transition.toPreset !== "both") ||
      (transition.expiresAt !== undefined && transition.expiresAt <= Date.now()) ||
      !(await hasArtifactModify(ctx, actor, transition.workId))) {
    cursor.source = undefined;
    return { request: null, hasMore: await saveCursor() };
  }
  const source = cursor.source ?? { transitionId: String(transition._id), offset: 0, replicaCursor: null };
  const snapshotIds: unknown = (transition.before as { localReplicaIds?: unknown } | null)?.localReplicaIds;
  let replicas: Array<Doc<"workReplicas"> | null>;
  if (Array.isArray(snapshotIds) && snapshotIds.every((id) => typeof id === "string")) {
    replicas = await Promise.all(snapshotIds.slice(source.offset, source.offset + 20).map((id) => {
      const replicaId = ctx.db.normalizeId("workReplicas", id);
      return replicaId ? ctx.db.get(replicaId) : null;
    }));
    cursor.source = source.offset + 20 < snapshotIds.length ? { ...source, offset: source.offset + 20 } : undefined;
  } else {
    // Legacy transitions have no source snapshot. Continue them by a real
    // replica cursor, never a repeatedly truncated prefix. Only one database
    // pagination is used per call; older cursorless clients resume via device.
    if (paginated) {
      cursor.source = source;
      return { request: null, hasMore: await saveCursor() };
    }
    try {
      const page = await ctx.db.query("workReplicas")
        .withIndex("by_work_kind", (q) => q.eq("workId", transition.workId).eq("kind", "local"))
        .paginate({ cursor: source.replicaCursor, numItems: 20 });
      replicas = page.page;
      cursor.source = page.isDone ? undefined : { ...source, replicaCursor: page.continueCursor };
    } catch (error) {
      if (!source.replicaCursor || !/cursor/i.test(String(error))) throw error;
      cursor.source = { ...source, replicaCursor: null };
      return { request: null, hasMore: await saveCursor() };
    }
  }
  const cloud = await ctx.db.query("workReplicas")
    .withIndex("by_work_kind", (q) => q.eq("workId", transition.workId).eq("kind", "cloud"))
    .unique();
  const payloadId = cloud?.payloadRef ? ctx.db.normalizeId("payloadObjects", cloud.payloadRef) : null;
  const payload = payloadId ? await ctx.db.get(payloadId) : null;
  const stored = payload?.state === "active" ? await storedPayloadFacts(ctx, payload) : null;
  for (const replica of replicas) {
    if (!replica || replica.accountId !== actor.accountId || replica.workId !== transition.workId ||
        replica.deviceId !== device._id || replica.kind !== "local" ||
        !["current", "ahead", "pending"].includes(replica.state) ||
        !replica.mountId || !replica.relativePath || !replica.localResourceId) continue;
    if (payload?.state === "active" && payload.hash === replica.contentHash &&
        stored?.size === payload.bytes && stored.sha256 === payload.hash) continue;
    const mount = await ctx.db.get(replica.mountId);
    if (!mount || mount.accountId !== actor.accountId || mount.deviceId !== device._id || mount.state !== "active") continue;
    await touchDevice(ctx, device);
    return {
      hasMore: await saveCursor(),
      request: {
        replicaId: replica._id,
        grantId: mount.grantId,
        localResourceId: replica.localResourceId,
        relativePath: replica.relativePath,
        nativeFormat: replica.nativeFormat,
      },
    };
  }
  return { request: null, hasMore: await saveCursor() };
}

export const claimPendingPayloadUpload = mutation({
  args: { credential: v.string() },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    if (await bridgeHold(ctx, device)) return { request: null, hasMore: false };
    return claimPayloadUpload(ctx, device, actor);
  },
});

/** A save that stops: it goes to Needs you with why, and "Try again" starts it afresh. The edit stays in Spectra. */
async function stopWrite(ctx: MutationCtx, request: Doc<"bridgeWriteRequests">, why: string, now: number) {
  await ctx.db.patch(request._id, {
    state: "failed",
    errorCode: WRITER_STOPPED,
    errorMessage: why.slice(0, 300),
    claimedAt: undefined,
    retryAt: undefined,
    updatedAt: now,
  });
  const operation = await syncOperationForBridgeWrite(ctx, request);
  if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode: WRITER_STOPPED, updatedAt: now });
}

/** The next save for this computer, or null. Its hold is the caller's to check. */
async function claimNextWrite(ctx: MutationCtx, device: Doc<"bridgeDevices">, actor: BridgeActor) {
  const now = Date.now();
  const readyPending = await ctx.db.query("bridgeWriteRequests")
    .withIndex("by_device_state_retry", (q) =>
      q.eq("deviceId", device._id).eq("state", "pending").gt("retryAt", undefined).lte("retryAt", now),
    )
    .take(20);
  const legacyPending = await ctx.db.query("bridgeWriteRequests")
    .withIndex("by_device_state_retry", (q) => q.eq("deviceId", device._id).eq("state", "pending").eq("retryAt", undefined))
    .take(20);
  const pending = [...readyPending, ...legacyPending]
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(0, 20);
  const abandonedClaims = await ctx.db.query("bridgeWriteRequests")
    .withIndex("by_device_state_claimed", (q) => q.eq("deviceId", device._id).eq("state", "claimed").lt("claimedAt", now - BRIDGE_CLAIM_REDRIVE_MS))
    .take(20);
  for (const request of [...pending, ...abandonedClaims]) {
    const work = await artifactLifecycle(ctx, request.workId);
    if (!work || work.status === "deleted") {
      await failWriteForMissingWork(ctx, request, now);
      continue;
    }
    if (!(await hasArtifactModify(ctx, actor, request.workId))) {
      await failBridgeWriteForRevokedAccess(ctx, request, now);
      continue;
    }
    if ((request.expiresAt ?? request.createdAt + BRIDGE_WRITE_EXPIRES_MS) <= now) {
      await ctx.db.patch(request._id, { state: "failed", errorCode: "write-expired", errorMessage: "The save did not finish. Try again.", claimedAt: undefined, retryAt: undefined, updatedAt: now });
      const expiredOperation = await syncOperationForBridgeWrite(ctx, request);
      if (expiredOperation) await ctx.db.patch(expiredOperation._id, { state: "failed", errorCode: "write-expired", updatedAt: now });
      const expiredReplica = await ctx.db.get(request.replicaId);
      if (expiredReplica) await ctx.db.patch(expiredReplica._id, { state: "error", errorCode: "write-expired", errorAt: now, retryAt: undefined, updatedAt: now });
      await failStorageTransitionForRequest(ctx, request, "write-expired", now);
      await enqueueNativeOutbox(ctx, request.workId, "materialize");
      continue;
    }
    // Taken again and again and never answered (a file that stops the computer's Spectra each time):
    // it stops and goes to Needs you, instead of being downloaded again every few minutes.
    if ((request.unansweredClaims ?? 0) >= UNANSWERED_CLAIMS_LIMIT) {
      await stopWrite(ctx, request, "The computer never finished this save.", now);
      continue;
    }
    const payloadId = ctx.db.normalizeId("payloadObjects", request.payloadRef);
    const [payload, mount, replica] = await Promise.all([
      payloadId ? ctx.db.get(payloadId) : null,
      ctx.db.get(request.mountId),
      ctx.db.get(request.replicaId),
    ]);
    const targetActive = activeReplicaWriteTarget(replica, mount, device);
    const requestMatchesTarget = Boolean(
      replica &&
        replica._id === request.replicaId &&
        replica.deviceId === request.deviceId &&
        replica.mountId === request.mountId,
    );
    if (!payload || payload.state !== "active" || !mount || !replica || !targetActive || !requestMatchesTarget) {
      const errorCode = !payload || payload.state !== "active" ? "payload-unavailable" : "target-unavailable";
      await ctx.db.patch(request._id, {
        state: "failed",
        errorCode,
        errorMessage: errorCode === "payload-unavailable" ? "The retained payload is unavailable." : "The target Bridge folder or device is unavailable.",
        updatedAt: now,
      });
      const operation = await syncOperationForBridgeWrite(ctx, request);
      if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode, updatedAt: now });
      if (replica) await ctx.db.patch(replica._id, errorCode === "target-unavailable"
        ? { state: "unavailable", unavailableReason: "write-target-unavailable", updatedAt: now }
        : { state: "error", errorCode, errorAt: now, updatedAt: now });
      await failStorageTransitionForRequest(ctx, request, errorCode, now);
      continue;
    }
    const payloadUrl = await payloadReadUrl(ctx, payload);
    if (!payloadUrl) {
      await ctx.db.patch(request._id, { state: "failed", errorCode: "payload-unavailable", errorMessage: "The retained payload has no download URL.", updatedAt: now });
      const operation = await syncOperationForBridgeWrite(ctx, request);
      if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode: "payload-unavailable", updatedAt: now });
      await ctx.db.patch(replica._id, { state: "error", errorCode: "payload-unavailable", errorAt: now, updatedAt: now });
      await failStorageTransitionForRequest(ctx, request, "payload-unavailable", now);
      continue;
    }
    const claimGeneration = (request.claimGeneration ?? 0) + 1;
    const claimToken = crypto.randomUUID();
    await ctx.db.patch(request._id, {
      state: "claimed",
      claimedAt: now,
      claimGeneration,
      claimToken,
      officeUnlockedAt: undefined,
      retryAt: undefined,
      attemptCount: (request.attemptCount ?? 0) + 1,
      unansweredClaims: (request.unansweredClaims ?? 0) + 1,
      errorCode: undefined,
      errorMessage: undefined,
      updatedAt: now,
    });
    if (replica.retryAt !== undefined)
      await ctx.db.patch(replica._id, { retryAt: undefined, updatedAt: now });
    const operation = await syncOperationForBridgeWrite(ctx, request);
    return {
      requestId: request._id,
      operationId: operation?._id,
      replicaId: request.replicaId,
      grantId: mount.grantId,
      localResourceId: request.localResourceId,
      relativePath: request.relativePath,
      baseRevision: request.baseRevision,
      targetRevision: request.targetRevision,
      contentHash: request.contentHash,
      idempotencyKey: request.idempotencyKey,
      claimGeneration,
      claimToken,
      nativeReceipt: request.nativeReceipt,
      ...(request.writeMode ? { writeMode: request.writeMode } : {}),
      payloadUrl,
    };
  }
  return null;
}

export const claimWrite = mutation({
  args: { credential: v.string() },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    if (await bridgeHold(ctx, device)) return { request: null };
    return { request: await claimNextWrite(ctx, device, actor) };
  },
});

/**
 * One question instead of four: the next thing this computer has to do, of the
 * kinds it asks for, in the order it does them. One at a time, so each lease
 * starts when its work does; `kind` null means nothing waits. Bridges from
 * before this keep asking bridgeStructure.claim, bridgeFolders.claim,
 * claimPendingPayloadUpload and claimWrite.
 */
export const claimWork = mutation({
  args: { credential: v.string(), want: v.array(v.string()) },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    if (await bridgeHold(ctx, device)) return { kind: null };
    const want = new Set(args.want.slice(0, 20));
    if (want.has("structure")) {
      const request = await claimStructureRequest(ctx, device, actor);
      if (request) return { kind: "structure" as const, request };
    }
    if (want.has("folder")) {
      const request = await claimFolderOp(ctx, device);
      if (request) return { kind: "folder" as const, request };
    }
    if (want.has("payload")) {
      const { request, hasMore } = await claimPayloadUpload(ctx, device, actor);
      if (request || hasMore) return { kind: "payload" as const, request, hasMore };
    }
    if (want.has("write")) {
      const request = await claimNextWrite(ctx, device, actor);
      if (request) return { kind: "write" as const, request };
    }
    return { kind: null };
  },
});

/** Recheck authority after download, before the device may replace any bytes. */
export const refreshWriteClaim = mutation({
  args: {
    credential: v.string(), requestId: v.id("bridgeWriteRequests"),
    claimGeneration: v.optional(v.number()), claimToken: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    const request = await ctx.db.get(args.requestId);
    if (!request || request.deviceId !== device._id || request.accountId !== actor.accountId ||
        request.state !== "claimed" || request.claimGeneration !== args.claimGeneration ||
        request.claimToken !== args.claimToken) return { valid: false };
    const now = Date.now();
    if ((request.expiresAt ?? request.createdAt + BRIDGE_WRITE_EXPIRES_MS) <= now) return { valid: false };
    const [work, replica, mount] = await Promise.all([
      artifactLifecycle(ctx, request.workId), ctx.db.get(request.replicaId), ctx.db.get(request.mountId),
    ]);
    if (!work || work.status === "deleted" || !(await hasArtifactModify(ctx, actor, request.workId)) ||
        !activeReplicaWriteTarget(replica, mount, device) || !replica ||
        replica.mountId !== request.mountId || replica.deviceId !== request.deviceId ||
        !(await writeRevisionStillApplicable(ctx, request, replica))) return { valid: false };
    // Office saves follow the current writeback policy. Explicit new-file,
    // storage and protected-original actions have their own user admission.
    if (request.nativeReceipt) {
      const policy = await computeEffectivePolicy(ctx, actor.accountId, { item: String(request.workId), mount: String(request.mountId) });
      if (policy.contentDirection !== "bidirectional" && policy.contentDirection !== "spectra-to-local") return { valid: false };
    }
    await ctx.db.patch(request._id, { claimedAt: now, updatedAt: now });
    return { valid: true };
  },
});

export const completeWrite = mutation({
  args: {
    credential: v.string(),
    requestId: v.id("bridgeWriteRequests"),
    outcome: v.union(v.literal("verified"), v.literal("waiting"), v.literal("conflicted"), v.literal("failed")),
    actualRevision: v.optional(v.string()),
    nativeReceipt: v.optional(nativeSaveReceiptValidator),
    // A change set's result: the native content the Bridge read back after
    // applying it, already stored (storageId) or known by hash (payloadRef).
    readback: v.optional(v.object({
      hash: v.string(),
      bytes: v.number(),
      mediaType: v.string(),
      storageId: v.optional(v.id("_storage")),
      receipt: v.optional(v.string()),
      payloadRef: v.optional(v.string()),
    })),
    claimGeneration: v.optional(v.number()),
    claimToken: v.optional(v.string()),
    errorCode: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    const request = await ctx.db.get(args.requestId);
    const completion = (state: WriteCompletionState, extra: Record<string, unknown> = {}) => ({ state, ...extra });
    // A request this computer can never finish (cleaned up after its
    // retention, or paired again since) is answered, not thrown: a Bridge
    // retries a thrown acknowledgement every minute, forever.
    if (!request || request.deviceId !== device._id || request.accountId !== device.accountId)
      return completion("failed", { ignored: true, reason: "request-gone" });
    const operation = await syncOperationForBridgeWrite(ctx, request);
    // Terminal requests are immutable facts. In particular, a late waiting or
    // failed acknowledgement must not move the replica back from a verified
    // write, and a duplicate verified acknowledgement must not touch a newer
    // write on the same file.
    if (request.state === "verified" || request.state === "failed" || request.state === "conflicted")
      return completion(request.state);
    const now = Date.now();
    const work = await ctx.db.get(request.workId);
    if (!work || work.status === "deleted") {
      await failWriteForMissingWork(ctx, request, now);
      return completion("failed");
    }
    if (!(await hasArtifactModify(ctx, actor, request.workId))) {
      await failBridgeWriteForRevokedAccess(ctx, request, now);
      return completion("failed");
    }
    const hasBoundClaim = request.claimGeneration !== undefined || request.claimToken !== undefined;
    const claimMatches =
      (!hasBoundClaim && args.claimGeneration === undefined && args.claimToken === undefined) ||
      (request.state === "claimed" &&
        request.claimGeneration !== undefined &&
        request.claimToken !== undefined &&
        args.claimGeneration === request.claimGeneration &&
        args.claimToken === request.claimToken);
    if (!claimMatches)
      return completion(request.state === "claimed" ? "pending" : request.state, { ignored: true, reason: "stale-claim" });
    const suppliedReceipt = request.nativeReceipt ?? args.nativeReceipt;
    let validatedReceipt: NativeSaveReceipt | undefined;
    try {
      validatedReceipt = validateWriteReceipt(suppliedReceipt, request, work);
    } catch (error) {
      const errorCode = error instanceof Error ? error.message : "NATIVE_RECEIPT_INVALID";
      await ctx.db.patch(request._id, {
        state: "failed",
        errorCode,
        errorMessage: "The native save receipt did not match this queued write.",
        updatedAt: now,
      });
      if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode, updatedAt: now });
      return completion("failed", { errorCode });
    }
    const strategyTransitions = await ctx.db.query("storageStrategyTransitions")
      .withIndex("by_work_created", (q) => q.eq("workId", request.workId))
      .order("desc")
      .take(20);
    const strategyTransition = strategyTransitions.find(
      (transition) => transition.state === "pending" &&
        String((transition.after as { materializationRequestId?: string } | undefined)?.materializationRequestId ?? "") === String(request._id),
    );
    if (args.outcome === "waiting") {
      const errorCode = args.errorCode ?? "office-locked";
      const officeUnlockedDuringClaim =
        request.officeUnlockedAt !== undefined &&
        request.claimedAt !== undefined &&
        request.officeUnlockedAt > request.claimedAt;
      // Failing for a reason other than Office holding the file: after three
      // tries the write stops and goes to Needs you. The edit stays in Spectra.
      // Tries made while Office held it don't count: a file open all day is no failure.
      const failedTries = (request.failedTries ?? 0) + (errorCode !== "office-locked" && !officeUnlockedDuringClaim ? 1 : 0);
      if (failedTries > (request.failedTries ?? 0) && writerStops(failedTries)) {
        await stopWrite(ctx, request, args.errorMessage ?? errorCode, now);
        return completion("failed", { errorCode: WRITER_STOPPED });
      }
      // Office still holds the file: tries back off and stay bounded, and the
      // computer's unlock report wakes the write at once (shared/sync-protocol.ts).
      const lockedTries = officeUnlockedDuringClaim ? 0 : (request.lockedTries ?? 0) + (errorCode === "office-locked" ? 1 : 0);
      const retryAt = officeUnlockedDuringClaim
        ? syncRetryAt(now, 1, String(request.idempotencyKey))
        : errorCode === "office-locked"
          ? lockedRetryAt(now, lockedTries - 1)
          : syncRetryAt(now, request.attemptCount ?? 1, String(request.idempotencyKey));
      await ctx.db.patch(request._id, {
        state: "pending",
        lockedTries: lockedTries || undefined,
        failedTries: failedTries || undefined,
        unansweredClaims: undefined,
        officeUnlockedAt: undefined,
        nativeReceipt: validatedReceipt
          ? { ...validatedReceipt, state: "pending" }
          : undefined,
        retryAt,
        expiresAt: Math.max(
          request.expiresAt ?? request.createdAt + BRIDGE_WRITE_EXPIRES_MS,
          now + BRIDGE_WRITE_EXPIRES_MS,
        ),
        errorCode: officeUnlockedDuringClaim ? undefined : errorCode,
        errorMessage: officeUnlockedDuringClaim ? undefined : args.errorMessage,
        claimedAt: undefined,
        updatedAt: now,
      });
      if (operation)
        await ctx.db.patch(operation._id, {
          state: "pending",
          errorCode: officeUnlockedDuringClaim ? undefined : errorCode,
          updatedAt: now,
        });
      const waitingReplica = await ctx.db.get(request.replicaId);
      if (waitingReplica)
        await ctx.db.patch(waitingReplica._id, {
          state: "pending",
          retryAt,
          errorCode: officeUnlockedDuringClaim ? undefined : errorCode,
          errorMessage: officeUnlockedDuringClaim ? undefined : args.errorMessage,
          errorAt: officeUnlockedDuringClaim ? undefined : now,
          updatedAt: now,
        });
      return completion("pending");
    }
    if (args.outcome === "verified") {
      // A change set is verified by what the Bridge read back: OneNote gives
      // the result its own ids and times, so no hash can be known in advance.
      const changeSet = request.writeMode === "changeset";
      let result = { revision: request.targetRevision, payloadRef: request.payloadRef, contentHash: request.contentHash };
      if (changeSet) {
        const readback = args.readback && z.object({
          hash: z.string().regex(/^[a-f0-9]{64}$/),
          bytes: z.number().int().min(1).max(100 * 1024 * 1024),
          mediaType: z.string().min(1).max(120),
        }).safeParse(args.readback).success ? args.readback : undefined;
        if (!readback || args.actualRevision !== readback.hash) {
          await ctx.db.patch(request._id, { state: "failed", errorCode: "readback-missing", errorMessage: "The Bridge did not send what it read back.", retryAt: undefined, updatedAt: now });
          if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode: "readback-missing", updatedAt: now });
          return completion("failed", { errorCode: "readback-missing" });
        }
        const payload = await adoptPayloadObject(ctx, device.accountId, readback, actor.schoolId);
        result = { revision: readback.hash, payloadRef: String(payload._id), contentHash: readback.hash };
      } else if (!args.actualRevision || args.actualRevision !== request.targetRevision) {
        await ctx.db.patch(request._id, { state: "failed", errorCode: "readback-revision-mismatch", errorMessage: "The file changed before Spectra could verify the save.", retryAt: undefined, updatedAt: now });
        if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode: "readback-revision-mismatch", updatedAt: now });
        const mismatchedReplica = await ctx.db.get(request.replicaId);
        if (mismatchedReplica) await ctx.db.patch(mismatchedReplica._id, { state: "error", errorCode: "readback-revision-mismatch", errorAt: now, retryAt: undefined, updatedAt: now });
        await failStorageTransitionForRequest(ctx, request, "readback-revision-mismatch", now);
        return completion("failed", { errorCode: "readback-revision-mismatch" });
      }
      const [mount, replica] = await Promise.all([
        ctx.db.get(request.mountId),
        ctx.db.get(request.replicaId),
      ]);
      if (!activeReplicaWriteTarget(replica, mount, device)) {
        await ctx.db.patch(request._id, {
          state: "failed",
          errorCode: "target-unavailable",
          errorMessage: "The Bridge folder or device became unavailable before verification.",
          updatedAt: now,
        });
        if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode: "target-unavailable", updatedAt: now });
        await failStorageTransitionForRequest(ctx, request, "target-unavailable", now);
        return completion("failed", { errorCode: "target-unavailable" });
      }
      try {
        validatedReceipt = validateWriteReceipt(suppliedReceipt, request, work, replica);
      } catch (error) {
        const errorCode = error instanceof Error ? error.message : "NATIVE_RECEIPT_INVALID";
        await ctx.db.patch(request._id, {
          state: "failed",
          errorCode,
          errorMessage: "The native save receipt did not match this local file.",
          updatedAt: now,
        });
        if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode, updatedAt: now });
        await failStorageTransitionForRequest(ctx, request, errorCode, now);
        return completion("failed", { errorCode });
      }
      const protectedApply = Boolean(
        operation?.errorCode === "protected-original-apply-pending" &&
        replica?.pendingPayloadRef === request.payloadRef &&
        replica.pendingContentHash === request.contentHash,
      );
      const protectedWork = protectedApply ? work : null;
      const cloud = await ctx.db
        .query("workReplicas")
        .withIndex("by_work_kind", (q) => q.eq("workId", request.workId).eq("kind", "cloud"))
        .unique();
      const queuedWrites = await ctx.db.query("bridgeWriteRequests")
        .withIndex("by_work_created", (q) => q.eq("workId", request.workId))
        .order("desc")
        .take(50);
      const newerTerminalWrite = queuedWrites.find((candidate) =>
        candidate._id !== request._id &&
        candidate.replicaId === request.replicaId &&
        candidate.createdAt > request.createdAt &&
        candidate.baseRevision === result.revision &&
        (candidate.state === "verified" || candidate.state === "conflicted"),
      );
      const hasNewerWrite = queuedWrites.some((candidate) =>
        candidate._id !== request._id &&
        candidate.replicaId === request.replicaId &&
        (candidate.state === "pending" || candidate.state === "claimed") &&
        candidate.baseRevision === result.revision,
      );
      // A different cloud head without a queued descendant is not evidence
      // that this old receipt may replace it, even when disk still has B.
      const unrelatedCloudHead = cloud?.payloadRef && !hasNewerWrite &&
        cloud.revision !== request.baseRevision && cloud.revision !== result.revision &&
        cloud.revision !== request.cloudBaseRevision;
      if (newerTerminalWrite || unrelatedCloudHead || !(await writeRevisionStillApplicable(ctx, request, replica, changeSet ? result.revision : undefined))) {
        const errorCode = "superseded-by-newer-write";
        await ctx.db.patch(request._id, {
          state: "failed",
          errorCode,
          errorMessage: "A newer local write already owns this file revision.",
          updatedAt: now,
        });
        if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode, updatedAt: now });
        await failStorageTransitionForRequest(ctx, request, errorCode, now, "conflicted");
        if (operation?.actorKind === "ai" && operation.runId) await settleRunNativeOutcome(ctx, operation.runId);
        return completion("failed", { ignored: true, reason: errorCode });
      }
      const base = await writeRequestBase(ctx.db, request);
      const needsReadback = changeSet && !hasNewerWrite && result.revision !== request.baseRevision;
      await patchReplica(ctx.db, request.replicaId, {
        payloadRef: result.payloadRef,
        baseRevision: result.revision,
        revision: result.revision,
        contentHash: result.contentHash,
        projectionBasePayloadRef: result.payloadRef,
        projectionBaseRevision: result.revision,
        projectionBaseContent: base.projectionBaseContent,
        projectionBaseContentHash: request.projectionBaseContentHash,
        projectionBaseTextIndex: base.projectionBaseTextIndex,
        projectionBaseFidelityMap: base.projectionBaseFidelityMap,
        // A change set's readback may hold what OneNote added (its own ids,
        // edits made meanwhile): the lens takes it in before calling it current.
        state: hasNewerWrite ? "pending" : needsReadback ? "ahead" : "current",
        lastVerifiedAt: now,
        errorCode: undefined,
        errorMessage: undefined,
        errorAt: undefined,
        retryAt: undefined,
        ...(protectedApply
          ? {
              pendingPayloadRef: undefined,
              pendingContentHash: undefined,
              pendingBaseRevision: undefined,
              protectedBaseContent: undefined,
              protectedBaseContentHash: undefined,
              protectedBaseTextIndex: undefined,
              protectedOriginal: false,
            }
          : {}),
        updatedAt: now,
      });
      if (protectedApply && protectedWork) {
        await ctx.db.patch(protectedWork._id, {
          pendingPayloadRef: undefined,
          pendingContentHash: undefined,
          pendingBaseRevision: undefined,
          protectedBaseContent: undefined,
          protectedBaseContentHash: undefined,
          protectedBaseTextIndex: undefined,
          protectedOriginal: false,
          updatedAt: now,
        });
      }
      if (cloud) {
        await patchReplica(ctx.db, cloud._id, {
          ...(hasNewerWrite ? {} : { payloadRef: result.payloadRef }),
          baseRevision: result.revision,
          ...(hasNewerWrite ? {} : { revision: result.revision, contentHash: result.contentHash }),
          projectionBasePayloadRef: result.payloadRef,
          projectionBaseRevision: result.revision,
          projectionBaseContent: base.projectionBaseContent,
          projectionBaseContentHash: request.projectionBaseContentHash,
          projectionBaseTextIndex: base.projectionBaseTextIndex,
          projectionBaseFidelityMap: base.projectionBaseFidelityMap,
          state: hasNewerWrite ? "ahead" : "current",
          lastVerifiedAt: hasNewerWrite ? cloud.lastVerifiedAt : now,
          updatedAt: now,
        });
      }
      const appliedReceipt = validatedReceipt;
      await ctx.db.patch(request._id, {
        state: "verified",
        nativeReceipt: appliedReceipt && typeof appliedReceipt === "object"
          ? { ...(appliedReceipt as Record<string, unknown>), state: "applied", acknowledgedAt: now }
          : appliedReceipt,
        errorCode: undefined,
        errorMessage: undefined,
        updatedAt: now,
      });
      if (operation) await ctx.db.patch(operation._id, {
        state: "verified",
        errorCode: undefined,
        nativeReceipt: appliedReceipt && typeof appliedReceipt === "object"
          ? { ...(appliedReceipt as Record<string, unknown>), state: "applied", acknowledgedAt: now }
          : appliedReceipt,
        updatedAt: now,
      });
      if (operation?.actorKind === "ai" && operation.runId) await settleRunNativeOutcome(ctx, operation.runId);
      if (!hasNewerWrite && cloud && !changeSet) {
        await verifyReconciledExternalOperations(ctx, {
          workId: request.workId,
          replicaId: request.replicaId,
          revision: result.revision,
          now,
        });
      }
      // OneNote assigned object IDs. Reconcile this write's own readback so
      // the next write updates those objects instead of adding them again.
      if (needsReadback) {
        // Keyed by this write: the same pair of revisions can come round
        // again, and taking it in is keyed by the operation.
        const readbackKey = await deriveSyncIdempotencyKey({
          workId: String(request.workId),
          target: `${device._id}:${request._id}`,
          baseRevision: request.baseRevision,
          targetRevision: result.revision,
          direction: "external",
        });
        const observed = replica?.nativeObservationId ? await ctx.db.get(replica.nativeObservationId) : null;
        const observation = observed?.revisionAfter === result.revision && observed.createdAt >= request.createdAt && observed.state === "applied"
          ? observed._id
          : await ctx.db.insert("syncOperations", {
            accountId: device.accountId,
            workId: request.workId,
            replicaId: request.replicaId,
            idempotencyKey: readbackKey,
            direction: "external",
            revisionBefore: request.baseRevision,
            revisionAfter: result.revision,
            state: "applied",
            actorKind: "external-edit",
            readbackOf: request._id,
            createdAt: now,
            updatedAt: now,
          });
        if (observation === observed?._id) await ctx.db.patch(observation, { readbackOf: request._id });
        await ctx.db.patch(request.replicaId, { nativeObservationId: observation });
      }
      if (strategyTransition) {
        if (strategyTransition.toPreset === "device" ||
          (strategyTransition.toPreset === "linked" && !isSyncableNativeFormat((await ctx.db.get(request.workId))?.nativeFormat))) {
          const transitionCloud = await ctx.db.query("workReplicas")
            .withIndex("by_work_kind", (q) => q.eq("workId", request.workId).eq("kind", "cloud"))
            .unique();
          if (transitionCloud) await ctx.db.patch(transitionCloud._id, { payloadRef: undefined, contentHash: undefined, state: "unavailable", unavailableReason: "metadata-only", lastVerifiedAt: undefined, updatedAt: now });
          await ctx.db.patch(request.replicaId, {
            payloadRef: undefined,
            pendingPayloadRef: undefined,
            projectionBasePayloadRef: undefined,
            updatedAt: now,
          });
        }
        await ctx.db.patch(strategyTransition._id, { state: "verified", updatedAt: now });
      }
      const resolvingConflicts = await ctx.db.query("syncConflicts")
        .withIndex("by_request_account_state", (q) => q.eq("resolutionRequestId", request._id).eq("accountId", request.accountId).eq("state", "resolving-spectra"))
        .take(50);
      await Promise.all(resolvingConflicts
        .filter((conflict) => conflict.workId === request.workId && conflict.resolutionRequestId === request._id)
        .map((conflict) => ctx.db.patch(conflict._id, { state: "resolved-spectra", resolvedAt: now, updatedAt: now })));
      if (!hasNewerWrite && cloud) await settleAgreedConflicts(ctx, request.accountId, request.workId);
      // The base is now the replica's; the finished request no longer needs its copy.
      await dropWriteRequestBase(ctx.db, request);
      if (needsReadback) await enqueueNativeOutbox(ctx, request.workId, "reconcile");
      else await nudgeNativeOutbox(ctx, request.workId);
      return completion("verified", changeSet ? { revision: result.revision } : {});
    }
    const conflicted = args.outcome === "conflicted";
    if (conflicted && request.writeMode === "changeset") {
      // OneNote changed the page first. Nobody has to choose: the Bridge sent
      // the page as it is now, the lens merges it, and Spectra's edits go again.
      await ctx.db.patch(request._id, { state: "conflicted", errorCode: args.errorCode ?? "stale-revision", errorMessage: args.errorMessage, claimedAt: undefined, retryAt: undefined, updatedAt: now });
      await ctx.db.patch(request.replicaId, { state: "ahead", retryAt: undefined, updatedAt: now });
      if (operation) await ctx.db.patch(operation._id, { state: "conflicted", errorCode: args.errorCode, updatedAt: now });
      await enqueueNativeOutbox(ctx, request.workId, "reconcile");
      await enqueueNativeOutbox(ctx, request.workId, "materialize");
      return completion("conflicted");
    }
    await ctx.db.patch(request._id, {
      state: conflicted ? "conflicted" : "failed",
      nativeReceipt: validatedReceipt
        ? { ...validatedReceipt, state: conflicted ? "conflicted" : "failed", errorCode: args.errorCode }
        : undefined,
      errorCode: args.errorCode ?? (conflicted ? "stale-revision" : "write-failed"),
      errorMessage: args.errorMessage,
      claimedAt: undefined,
      retryAt: undefined,
      updatedAt: now,
    });
    await ctx.db.patch(request.replicaId, {
      state: conflicted ? "diverged" : "error",
      errorCode: args.errorCode ?? (conflicted ? "stale-revision" : "write-failed"),
      errorMessage: args.errorMessage,
      errorAt: now,
      retryAt: undefined,
      updatedAt: now,
    });
    if (operation) await ctx.db.patch(operation._id, { state: conflicted ? "conflicted" : "failed", errorCode: args.errorCode, updatedAt: now });
    if (strategyTransition) await failStorageTransitionForRequest(ctx, request, args.errorCode ?? (conflicted ? "stale-revision" : "write-failed"), now, conflicted ? "conflicted" : "failed");
    if (conflicted) {
      await ctx.db.insert("syncConflicts", {
        accountId: device.accountId,
        workId: request.workId,
        replicaIds: [request.replicaId],
        regionIds: request.regionIds,
        partNames: request.partNames,
        localRevision: args.actualRevision ?? request.baseRevision,
        spectraRevision: request.targetRevision,
        localPayloadRef: undefined,
        spectraPayloadRef: request.payloadRef,
        state: "open",
        createdAt: now,
        updatedAt: now,
      });
    }
    const resolvingConflicts = await ctx.db.query("syncConflicts")
      .withIndex("by_request_account_state", (q) => q.eq("resolutionRequestId", request._id).eq("accountId", request.accountId).eq("state", "resolving-spectra"))
      .take(50);
    await Promise.all(resolvingConflicts
      .filter((conflict) => conflict.workId === request.workId && conflict.resolutionRequestId === request._id)
      .map((conflict) => ctx.db.patch(conflict._id, { state: "open", resolutionRequestId: undefined, errorCode: args.errorCode ?? "resolution-write-failed", updatedAt: now })));
    return completion(conflicted ? "conflicted" : "failed");
  },
});

export const detachGrant = mutation({
  args: { credential: v.string(), grantId: v.string() },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    const grantId = z.string().regex(/^grant_[a-f0-9]+$/).parse(args.grantId);
    const mount = await ctx.db.query("bridgeMounts").withIndex("by_device_grant", (q) => q.eq("deviceId", device._id).eq("grantId", grantId)).unique();
    if (mount && mount.accountId !== actor.accountId) throw new Error("MOUNT_NOT_OWNED_BY_DEVICE");
    if (mount) {
      const now = Date.now();
      // Stop syncing keeps everything (02-sync.md): the Library folder and its
      // pages stay in Spectra as copies of what they last were; only the link goes.
      await ctx.db.patch(mount._id, { state: "detached", updatedAt: now });
      // Big folders have thousands of files: the rest goes a page at a time.
      await settleDetachedMount(ctx, mount._id, null);
    }
    return true;
  },
});

export const setMountAvailability = mutation({
  args: { credential: v.string(), grantId: v.string(), available: v.boolean() },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    const grantId = z.string().regex(/^grant_[a-f0-9]+$/).parse(args.grantId);
    const mount = await ctx.db.query("bridgeMounts").withIndex("by_device_grant", (q) => q.eq("deviceId", device._id).eq("grantId", grantId)).unique();
    if (!mount || mount.accountId !== actor.accountId) throw new Error("MOUNT_NOT_FOUND");
    const state = args.available ? "active" as const : "detached" as const;
    const now = Date.now();
    if (mount.state === state) {
      // Told again what it already knows: a folder of thousands of files isn't gone through again.
      if (!args.available) return { state };
      const passRuns = mount.filesPass?.startsWith("back:") && now - (mount.filesPassAt ?? 0) < MOUNT_FILES_PASS_MS;
      if (passRuns || !(await filesAwayWithDrive(ctx, mount._id))) return { state };
    }
    // One pass at a time: a newer one ends the one before it at its next page.
    const pass = `${args.available ? "back" : "away"}:${crypto.randomUUID()}`;
    await ctx.db.patch(mount._id, { state, filesPass: pass, filesPassAt: now, updatedAt: now });
    await markMountFiles(ctx, mount._id, args.available, null, pass);
    return { state };
  },
});

const DETACH_FILES_PAGE = 200;
const DETACH_REQUESTS_PAGE = 40;

/**
 * A removed folder's files, then the writes still waiting for it, a page at a
 * time: big folders have thousands of files, too many for one mutation.
 */
async function settleDetachedMount(ctx: MutationCtx, mountId: Id<"bridgeMounts">, cursor: string | null, filesDone = false) {
  const mount = await ctx.db.get(mountId);
  // Added again since: that registration has the last word.
  if (!mount || mount.state !== "detached") return;
  const now = Date.now();
  if (!filesDone) {
    const page = await ctx.db.query("workReplicas")
      .withIndex("by_mount", (q) => q.eq("mountId", mountId))
      .paginate({ cursor, numItems: DETACH_FILES_PAGE });
    for (const replica of page.page) {
      if (replica.accountId !== mount.accountId || replica.unavailableReason === "mount-detached") continue;
      await ctx.db.patch(replica._id, { state: "unavailable", unavailableReason: "mount-detached", updatedAt: now });
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.bridgeSync.settleDetachedMountPage, { mountId, cursor: page.continueCursor });
      return;
    }
  }
  // Failed writes leave these indexes, so each page starts from the top.
  const requests: Doc<"bridgeWriteRequests">[] = [];
  for (const state of ["pending", "claimed"] as const) {
    if (requests.length >= DETACH_REQUESTS_PAGE) break;
    requests.push(...await ctx.db.query("bridgeWriteRequests")
      .withIndex("by_device_state", (q) => q.eq("deviceId", mount.deviceId).eq("state", state))
      .filter((q) => q.eq(q.field("mountId"), mountId))
      .take(DETACH_REQUESTS_PAGE - requests.length));
  }
  for (const request of requests) {
    await ctx.db.patch(request._id, { state: "failed", errorCode: "mount-detached", errorMessage: "The selected Bridge folder was removed.", claimedAt: undefined, updatedAt: now });
    const operation = await syncOperationForBridgeWrite(ctx, request);
    if (operation) await ctx.db.patch(operation._id, { state: "failed", errorCode: "mount-detached", updatedAt: now });
    await failStorageTransitionForRequest(ctx, request, "mount-detached", now);
  }
  if (requests.length >= DETACH_REQUESTS_PAGE)
    await ctx.scheduler.runAfter(0, internal.bridgeSync.settleDetachedMountPage, { mountId, filesDone: true });
}

export const settleDetachedMountPage = internalMutation({
  args: { mountId: v.id("bridgeMounts"), cursor: v.optional(v.string()), filesDone: v.optional(v.boolean()) },
  handler: async (ctx, args) => settleDetachedMount(ctx, args.mountId, args.cursor ?? null, args.filesDone ?? false),
});

const MOUNT_FILES_PAGE = 40;
/** How long a pass over a folder's files is taken to be still going. */
const MOUNT_FILES_PASS_MS = 10 * 60_000;
const AWAY_FILES_LOOKED_AT = 200;

/** Whether files here still say their drive is away, though the folder is back (a rescan brings the folder back first). */
async function filesAwayWithDrive(ctx: MutationCtx, mountId: Id<"bridgeMounts">) {
  const away = await ctx.db.query("workReplicas")
    .withIndex("by_mount_state", (q) => q.eq("mountId", mountId).eq("state", "unavailable"))
    .take(AWAY_FILES_LOOKED_AT);
  return away.length === AWAY_FILES_LOOKED_AT || away.some((replica) => replica.unavailableReason === "mount-unavailable");
}

/**
 * A folder's files, as its drive goes away or comes back, a page at a time.
 * Back, each file stands where it stood: the copies are compared again rather
 * than all being called behind with nothing on its way.
 */
async function markMountFiles(ctx: MutationCtx, mountId: Id<"bridgeMounts">, available: boolean, cursor: string | null, pass?: string) {
  const mount = await ctx.db.get(mountId);
  // The drive went or came back again meanwhile: that pass has the last word.
  if (!mount || mount.state !== (available ? "active" : "detached")) return;
  if (pass && mount.filesPass !== pass) return;
  const page = await ctx.db.query("workReplicas")
    .withIndex("by_mount", (q) => q.eq("mountId", mountId))
    .paginate({ cursor, numItems: MOUNT_FILES_PAGE });
  const now = Date.now();
  for (const replica of page.page) {
    if (replica.accountId !== mount.accountId || replica.kind !== "local") continue;
    if (!available) {
      if (replica.state !== "unavailable")
        await ctx.db.patch(replica._id, { state: "unavailable", unavailableReason: "mount-unavailable", stateBefore: replica.state, updatedAt: now });
      continue;
    }
    if (replica.state !== "unavailable" || replica.unavailableReason !== "mount-unavailable") continue;
    const state = await stateAfterReturn(ctx, replica);
    await ctx.db.patch(replica._id, { state, unavailableReason: undefined, stateBefore: undefined, updatedAt: now });
    if (state === "behind") await enqueueNativeOutbox(ctx, replica.workId, "materialize");
    else if (state === "ahead" && replica.payloadRef && !isOneNoteFormat(replica.nativeFormat)) await enqueueNativeOutbox(ctx, replica.workId, "reconcile");
  }
  if (!page.isDone) await ctx.scheduler.runAfter(0, internal.bridgeSync.markMountFilesPage, { mountId, available, cursor: page.continueCursor, pass });
}

async function stateAfterReturn(ctx: MutationCtx, replica: Doc<"workReplicas">): Promise<Doc<"workReplicas">["state"]> {
  if (await activeWriteForReplica(ctx, replica)) return "pending";
  // Changes the computer had that Spectra did not, and edits on both sides, still stand.
  if (!replica.contentHash || replica.stateBefore === "ahead" || replica.stateBefore === "diverged")
    return replica.stateBefore === "diverged" ? "diverged" : "ahead";
  const cloud = await ctx.db.query("workReplicas")
    .withIndex("by_work_kind", (q) => q.eq("workId", replica.workId).eq("kind", "cloud"))
    .first();
  return !cloud?.payloadRef || cloud.contentHash === replica.contentHash ? "current" : "behind";
}

export const markMountFilesPage = internalMutation({
  args: { mountId: v.id("bridgeMounts"), available: v.boolean(), cursor: v.string(), pass: v.optional(v.string()) },
  handler: async (ctx, args) => markMountFiles(ctx, args.mountId, args.available, args.cursor, args.pass),
});

export const migrateCloudReplicaPage = mutation({
  args: { credential: v.string(), cursor: v.optional(v.string()), numItems: v.number(), dryRun: v.boolean() },
  handler: async (ctx, args) => {
    const { actor } = await requireDevice(ctx, args.credential);
    const numItems = Math.min(100, Math.max(1, Math.trunc(args.numItems)));
    const page = await ctx.db.query("spectraArtifacts").withIndex("by_account_status", (q) => q.eq("ownerAccountId", actor.accountId)).paginate({ cursor: args.cursor ?? null, numItems });
    let missing = 0; let inserted = 0; let duplicates = 0; let localOnly = 0;
    for (const work of page.page) {
      const cloud = await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", work._id).eq("kind", "cloud")).take(2);
      if (cloud.length > 1) duplicates += cloud.length - 1;
      if (cloud.length) continue;
      const local = await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", work._id).eq("kind", "local")).first();
      if (local) { localOnly += 1; continue; }
      missing += 1;
      if (!args.dryRun) {
        const now = Date.now();
        const linked = work.resourceClass === "resource" || isSyncableNativeFormat(work.nativeFormat);
        const revision = linked ? `missing:${work._id}` : work.contentHash ?? String(work.currentVersionId ?? work._id);
        const replicaId = await ctx.db.insert("workReplicas", { accountId: actor.accountId, workId: work._id, kind: "cloud", nativeFormat: work.nativeFormat ?? "spectra-native", revision, contentHash: linked ? undefined : work.contentHash, state: linked ? "error" : "current", lastVerifiedAt: linked ? undefined : now, errorCode: linked ? "replica-payload-missing" : undefined, errorAt: linked ? now : undefined, updatedAt: now });
        const idempotencyKey = await deriveSyncIdempotencyKey({ workId: String(work._id), target: "cloud", baseRevision: revision, targetRevision: revision, direction: "migration" });
        await ctx.db.insert("syncOperations", { accountId: actor.accountId, workId: work._id, replicaId, idempotencyKey, direction: "migration", revisionAfter: revision, state: linked ? "failed" : "verified", actorKind: "migration", errorCode: linked ? "replica-payload-missing" : undefined, createdAt: now, updatedAt: now });
        inserted += 1;
      }
    }
    return { continueCursor: page.continueCursor, isDone: page.isDone, scanned: page.page.length, missing, inserted, duplicates, localOnly };
  },
});

export const reportChanges = mutation({
  args: {
    credential: v.string(),
    mountId: v.id("bridgeMounts"),
    changes: v.array(v.object({
      journalId: v.string(),
      resourceId: v.string(),
      op: v.string(),
      relativePath: v.optional(v.string()),
      previousRelativePath: v.optional(v.string()),
      hash: v.optional(v.string()),
      revisionBefore: v.optional(v.string()),
      size: v.optional(v.number()),
      nativeFormat: v.optional(v.string()),
    })),
  },
  handler: async (ctx, args) => {
    const { device, actor } = await requireDevice(ctx, args.credential);
    await assertBridgeMaySend(ctx, device);
    const mount = await ctx.db.get(args.mountId);
    if (!mount || mount.deviceId !== device._id || mount.accountId !== actor.accountId || !mount.rootOrgNodeId || mount.state !== "active")
      throw new Error("MOUNT_NOT_ACTIVE");
    if (!args.changes.length || args.changes.length > 100)
      throw new Error("REPORT_CHANGE_BATCH_SIZE_INVALID");
    const changeSchema = z.object({
      journalId: z.string().regex(/^op_[a-f0-9]{32}$/),
      resourceId: z.string().regex(/^lr_[a-f0-9]+$/),
      op: z.enum(["upsert", "unavailable", "locked", "unlocked"]),
      relativePath: z.string().min(1).max(1024).optional(),
      previousRelativePath: z.string().min(1).max(1024).optional(),
      hash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      revisionBefore: z.string().min(1).max(200).optional(),
      size: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
      nativeFormat: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,31}$/).optional(),
    });
    const results = [];
    for (const rawChange of args.changes) {
      const journalId = rawChange.journalId;
      const parsed = changeSchema.safeParse(rawChange);
      if (!parsed.success) {
        results.push({
          journalId,
          state: "rejected",
          errorCode: "report-change-invalid",
        });
        continue;
      }
      const change = parsed.data;
      if (mount.selectedFile && (
        (change.relativePath !== undefined && change.relativePath !== mount.selectedFile) ||
        (change.previousRelativePath !== undefined && change.previousRelativePath !== mount.selectedFile)
      )) {
        results.push({ journalId, state: "rejected", errorCode: "file-selection-path-not-allowed" });
        continue;
      }
      if (change.op === "locked") {
        const replicas = await ctx.db.query("workReplicas")
          .withIndex("by_device_resource", (q) => q.eq("deviceId", device._id).eq("localResourceId", change.resourceId))
          .take(20);
        const replica = replicas.find((candidate) => candidate.mountId === mount._id && candidate.state !== "unavailable");
        if (replica && replica.errorCode !== "office-locked") {
          await ctx.db.patch(replica._id, {
            errorCode: "office-locked",
            errorMessage: "Waiting for Office to finish saving",
            errorAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
        results.push({ journalId, state: replica ? "locked" : "ignored" });
        continue;
      }
      if (change.op === "unlocked") {
        const replicas = await ctx.db.query("workReplicas")
          .withIndex("by_device_resource", (q) => q.eq("deviceId", device._id).eq("localResourceId", change.resourceId))
          .take(20);
        const replica = replicas.find((candidate) => candidate.mountId === mount._id && candidate.state !== "unavailable");
        const now = Date.now();
        let earliestRetryAt: number | undefined;
        if (replica && replica.errorCode === "office-locked") {
          await ctx.db.patch(replica._id, {
            errorCode: undefined,
            errorMessage: undefined,
            errorAt: undefined,
            updatedAt: Date.now(),
          });
        }
        if (replica) {
          const pendingWrites = await ctx.db.query("bridgeWriteRequests")
            .withIndex("by_replica_state", (q) => q.eq("replicaId", replica._id).eq("state", "pending"))
            .take(100);
          for (const request of pendingWrites) {
            if (
              request.deviceId !== device._id ||
              request.mountId !== mount._id ||
              request.errorCode !== "office-locked"
            ) continue;
            const retryAt = syncRetryAt(now, 1, String(request.idempotencyKey));
            earliestRetryAt = earliestRetryAt === undefined ? retryAt : Math.min(earliestRetryAt, retryAt);
            await ctx.db.patch(request._id, {
              errorCode: undefined,
              errorMessage: undefined,
              lockedTries: undefined,
              retryAt,
              updatedAt: now,
            });
            const operation = await syncOperationForBridgeWrite(ctx, request);
            if (operation && operation.state === "pending")
              await ctx.db.patch(operation._id, { errorCode: undefined, updatedAt: now });
          }
          const claimedWrites = await ctx.db.query("bridgeWriteRequests")
            .withIndex("by_replica_state", (q) => q.eq("replicaId", replica._id).eq("state", "claimed"))
            .take(100);
          for (const request of claimedWrites) {
            if (request.deviceId !== device._id || request.mountId !== mount._id) continue;
            if (
              request.claimedAt === undefined ||
              request.claimedAt >= now ||
              request.officeUnlockedAt !== undefined
            ) continue;
            await ctx.db.patch(request._id, { officeUnlockedAt: now, updatedAt: now });
          }
          // A move or rename that waited for the same file goes too.
          const waitingMoves = await ctx.db.query("bridgeFsRequests")
            .withIndex("by_device_state_retry", (q) => q.eq("deviceId", device._id).eq("state", "pending").gt("retryAt", now))
            .take(100);
          for (const move of waitingMoves)
            if (move.replicaId === replica._id)
              await ctx.db.patch(move._id, { retryAt: syncRetryAt(now, 1, move.idempotencyKey), attemptCount: 0, updatedAt: now });
          if (earliestRetryAt !== undefined) {
            await ctx.db.patch(replica._id, {
              retryAt: earliestRetryAt,
              updatedAt: now,
            });
          }
        }
        results.push({ journalId, state: replica ? "unlocked" : "ignored" });
        continue;
      }
      if (change.op === "unavailable") {
        const replicas = await ctx.db.query("workReplicas")
          .withIndex("by_device_resource", (q) => q.eq("deviceId", device._id).eq("localResourceId", change.resourceId))
          .take(20);
        const replica = replicas.find((candidate) => candidate.mountId === mount._id);
        // A repeated report of a file already marked missing changes nothing.
        if (replica && (replica.state !== "unavailable" || replica.unavailableReason !== "missing-on-disk")) {
          await ctx.db.patch(replica._id, {
            state: "unavailable",
            unavailableReason: "missing-on-disk",
            updatedAt: Date.now(),
          });
          // Seen as it happens or by a later scan, a delete is the same delete: to Spectra's Trash, through the guard.
          if (mount.syncDeletes && replica.unavailableReason !== "deleted-at-source" && (await hasArtifactModify(ctx, actor, replica.workId)))
            await noteSourceDelete(ctx, { kind: "mount", mount }, { workId: replica.workId, replicaId: replica._id });
        }
        results.push({ journalId, state: replica ? "unavailable" : "already-unavailable" });
        continue;
      }
      if (!change.relativePath || change.size === undefined || !change.hash || !change.nativeFormat) {
        results.push({
          journalId,
          state: "rejected",
          errorCode: "report-change-metadata-required",
        });
        continue;
      }
      const resource = discoveredResourceSchema.safeParse({
        localResourceId: change.resourceId,
        relativePath: change.relativePath,
        size: change.size,
        contentHash: change.hash,
        nativeFormat: change.nativeFormat,
      });
      // Refused on its own: thrown, it would hold back every change sent with it.
      if (!resource.success) {
        results.push({ journalId, state: "rejected", errorCode: "report-change-invalid" });
        continue;
      }
      const registration = await discoverResourceForMount(
        ctx,
        device,
        actor,
        mount as Doc<"bridgeMounts"> & { rootOrgNodeId: Id<"orgNodes"> },
        resource.data,
      );
      if (registration.skipped || !registration.replicaId) {
        results.push({
          journalId,
          state: "skipped",
          errorCode: registration.reason ?? "resource-skipped",
        });
        continue;
      }
      if (change.revisionBefore && !registration.needsPayload) {
        const operationKey = await deriveSyncIdempotencyKey({
          workId: String(registration.workId),
          target: String(device._id),
          baseRevision: change.revisionBefore,
          targetRevision: change.hash,
          direction: "external",
        });
        const existingOperation = await ctx.db.query("syncOperations")
          .withIndex("by_account_key", (q) => q.eq("accountId", actor.accountId).eq("idempotencyKey", operationKey))
          .unique();
        const [observedLocal, observedCloud] = await Promise.all([
          ctx.db.get(registration.replicaId),
          ctx.db.query("workReplicas")
            .withIndex("by_work_kind", (q) => q.eq("workId", registration.workId!).eq("kind", "cloud"))
            .unique(),
        ]);
        const replicasAgreeAtReportedRevision = Boolean(
          change.hash &&
          observedLocal?.state === "current" &&
          observedLocal.contentHash === change.hash &&
          observedLocal.revision === change.hash &&
          observedCloud?.state === "current" &&
          observedCloud.contentHash === change.hash &&
          observedCloud.revision === change.hash,
        );
        if (!existingOperation) {
          const now = Date.now();
          await ctx.db.insert("syncOperations", {
            accountId: actor.accountId,
            workId: registration.workId!,
            replicaId: registration.replicaId,
            idempotencyKey: operationKey,
            direction: "external",
            revisionBefore: change.revisionBefore,
            revisionAfter: change.hash,
            state: replicasAgreeAtReportedRevision ? "verified" : "applied",
            actorKind: "external-edit",
            createdAt: now,
            updatedAt: now,
          });
        } else if (
          replicasAgreeAtReportedRevision &&
          existingOperation.state === "applied"
        ) {
          await ctx.db.patch(existingOperation._id, {
            state: "verified",
            errorCode: undefined,
            updatedAt: Date.now(),
          });
        }
      }
      results.push({
        journalId,
        state: registration.needsPayload ? "payload-required" : "applied",
        replicaId: String(registration.replicaId),
        needsPayload: registration.needsPayload,
      });
    }
    await touchDevice(ctx, device);
    return { results };
  },
});

/** Spectra types that travel as a .spectra-pkg file (src/features/spectra/lenses/spectra-package.ts). */
const PACKAGE_TYPES = new Set(["flashcard_deck", "quiz", "planner_task", "agent", "whiteboard", "presentation"]);

/** Bridge 0.1.2 makes the folders a new file goes into; older ones need them there already. */
function bridgeMakesFolders(version: string | undefined) {
  const [major = 0, minor = 0, patch = 0] = (version ?? "").split(/[.+-]/).map((part) => Number.parseInt(part, 10) || 0);
  return major > 0 || minor > 1 || (minor === 1 && patch >= 2);
}

/**
 * Works with no file yet that belong on this computer, for the browser on it
 * to ask for: those marked when they were made in or moved into a synced
 * folder (bridgeFolders.markForDisk), and, with new files syncing both ways
 * everywhere, the ones made since that was chosen (Spectra's own packages too).
 */
export const waitingForDisk = query({
  // A string, not an id: the local Bridge reports whatever device it was paired as, which may be
  // a device this deployment never had (removed, or paired elsewhere). That must not crash the app.
  args: { deviceId: v.string() },
  handler: async (ctx, args) => {
    const actor = await getAuthenticatedActor(ctx).catch(() => null);
    if (!actor) return [];
    const deviceId = ctx.db.normalizeId("bridgeDevices", args.deviceId);
    if (!deviceId) return [];
    const device = await ctx.db.get(deviceId);
    if (!device || device.accountId !== actor.accountId || device.state !== "active") return [];
    const accountPolicy = await ctx.db.query("syncPolicies")
      .withIndex("by_account_scope", (q) => q.eq("accountId", actor.accountId).eq("scopeKind", "account").eq("scopeId", String(actor.accountId)))
      .unique();
    const everyFolderSince = accountPolicy?.discovery === "auto" && accountPolicy.structure === "mirror-both" ? accountPolicy.updatedAt : null;
    const marked = await ctx.db.query("orgNodes")
      .withIndex("by_account_to_disk", (q) => q.eq("accountId", actor.accountId).gt("toDiskAt", 0))
      .order("desc")
      .take(40);
    if (!marked.length && everyFolderSince === null) return [];
    const mounts = (await ctx.db.query("bridgeMounts").withIndex("by_device_state", (q) => q.eq("deviceId", device._id).eq("state", "active")).take(50))
      .filter((mount) => !mount.selectedFile && mount.provider !== "onenote" && mount.rootOrgNodeId);
    if (!mounts.length) return [];
    const byRoot = new Map(mounts.map((mount) => [String(mount.rootOrgNodeId), mount]));
    const byId = new Map(mounts.map((mount) => [String(mount._id), mount]));
    const markedIds = new Set(marked.flatMap((node) => (node.sourceId ? [node.sourceId] : [])));
    const markedSummaries = await Promise.all([...markedIds].map((workId) => {
      const artifactId = ctx.db.normalizeId("spectraArtifacts", workId);
      return artifactId ? ctx.db.query("spectraArtifactSummaries").withIndex("by_artifact", (q) => q.eq("artifactId", artifactId)).unique() : null;
    }));
    const made = everyFolderSince === null ? [] : await ctx.db.query("spectraArtifactSummaries")
      .withIndex("by_account_created", (q) => q.eq("ownerAccountId", actor.accountId).gt("createdAt", everyFolderSince))
      .order("desc")
      .take(40);
    const recent = [
      ...markedSummaries.flatMap((summary) => (summary && summary.ownerAccountId === actor.accountId ? [summary] : [])),
      ...made.filter((summary) => !markedIds.has(String(summary.artifactId))),
    ];
    const makesFolders = bridgeMakesFolders(device.appVersion);
    const waiting: Array<{ artifactId: Id<"spectraArtifacts">; mountId: Id<"bridgeMounts">; folderPath: string[]; updatedAt: number; kept?: true }> = [];
    for (const summary of recent) {
      if (waiting.length >= 10) break;
      if (summary.status !== "active" && summary.status !== "draft") continue;
      const projection = (summary.projection ?? {}) as { nativeFormat?: string; storageHome?: string; resourceClass?: string };
      if (projection.resourceClass === "resource") continue;
      /* Kept on a computer: with new files syncing everywhere it goes online once, since a work with
         a file stays online so the file keeps up. Otherwise it stays where the person keeps it. */
      const kept = projection.storageHome === "device";
      if (kept && everyFolderSince === null) continue;
      // A document made in Spectra goes to disk as a Word file (/api/spectra/native). A Spectra package is
      // for whoever chose new files everywhere: nothing else on the computer opens one.
      if (!(everyFolderSince !== null && PACKAGE_TYPES.has(summary.blueprintKey)) && summary.blueprintKey !== "document" && !isOfficeFormat(projection.nativeFormat ?? "")) continue;
      const locals = await ctx.db.query("workReplicas").withIndex("by_work_kind", (q) => q.eq("workId", summary.artifactId).eq("kind", "local")).take(20);
      if (locals.some((replica) => replica.deviceId === device._id)) continue;
      const node = await findPrimaryNode(ctx, actor.accountId, "work", String(summary.artifactId));
      if (!node || node.deletedAt !== undefined) continue;
      // Up through its folders to the Library folder of a synced folder.
      const folderPath: string[] = [];
      let parentId = node.parentId;
      let mount: Doc<"bridgeMounts"> | undefined;
      for (let depth = 0; parentId && depth < 12; depth++) {
        mount = byRoot.get(String(parentId));
        if (mount) break;
        const parent: Doc<"orgNodes"> | null = await ctx.db.get(parentId);
        if (!parent || parent.kind !== "folder" || parent.deletedAt !== undefined) break;
        if (parent.bridgeFolder) {
          // The folder it stands for on the computer, whatever it is called or wherever it sits here.
          mount = byId.get(String(parent.bridgeFolder.mountId));
          if (mount) folderPath.unshift(...parent.bridgeFolder.path.split("/").filter(Boolean));
          break;
        }
        folderPath.unshift(parent.name);
        parentId = parent.parentId;
      }
      if (!mount) continue;
      if (!markedIds.has(String(summary.artifactId)) && mount.createdAt > (summary.createdAt ?? 0)) continue;
      if (folderPath.length && !makesFolders) {
        // An older Bridge writes only into a folder already on the disk.
        const prefix = `${folderPath.join("/")}/`;
        const present = await ctx.db.query("workReplicas")
          .withIndex("by_device_mount_path", (q) => q.eq("deviceId", device._id).eq("mountId", mount._id).gte("relativePath", prefix).lt("relativePath", `${prefix}\uffff`))
          .first();
        if (!present) continue;
      }
      waiting.push({ artifactId: summary.artifactId, mountId: mount._id, folderPath, updatedAt: summary.updatedAt, ...(kept ? { kept: true as const } : {}) });
    }
    return waiting;
  },
});
