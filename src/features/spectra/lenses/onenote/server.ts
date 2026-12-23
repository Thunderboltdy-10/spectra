import "server-only";
/**
 * The OneNote lens on the server: open a family package as a board, write a
 * board back as a change set, take what OneNote read back into the board.
 * Shared by the lens route, the outbox and the assistant, so a person's edit
 * and the assistant's travel the same way.
 */
import type { Id } from "../../../../../convex/_generated/dataModel";
import { checkpointArtifactDurableContent, convexMutation, convexQuery, hydrateContentForWrite, storeArtifactContent } from "@/lib/convex-server";
import { queueHumanNativeMaterialization, writableNativeReplica } from "@/lib/native-materialization-server";
import { reconcileNativeRevision } from "@/lib/native-reconciliation-server";
import { nativeOperationId, type NativeSaveReceipt } from "../../../../../shared/native-office-contract";
import { normalizeWhiteboardContent } from "../../whiteboard/model";
import { sha256Payload } from "../docx-lens";
import { fetchStoredNativeBase, fetchVerifiedNativePayload, uploadNativePayload, type NativePayloadTruth } from "../native-payload-server";
import { shouldActivateExternalNativeRevision, type RecentNativeOperation } from "../native-reconciliation";
import { openFamily, type OnenoteBoard, type OpenedFamily } from "./board";
import { buildChangeSet, type ImageResolver } from "./changeset";
import { resolveArtifactAssetBytes } from "../asset-resolver-server";
import { mergeBoards } from "./merge";
import { readFamilyPackage } from "./package";

export const CHANGESET_MEDIA_TYPE = "application/vnd.spectra.onenote-changeset+zip";

type WorkTruth = {
  replicas: Array<{ _id: string; kind: "cloud" | "local"; revision: string; state: string; mountId?: Id<"bridgeMounts">; updatedAt?: number }>;
  recentOperations?: RecentNativeOperation[];
};
type Verified = Awaited<ReturnType<typeof fetchVerifiedNativePayload>>;

const encoder = new TextEncoder();

/** The digest a board is known by: what Spectra expects OneNote to hold. */
export async function boardDigest(content: unknown) {
  return sha256Payload(encoder.encode(JSON.stringify(normalizeWhiteboardContent(content))));
}

/** What the family restricts. Read-only families keep OneNote's layer locked. */
export function onenoteFidelityMap(family: OpenedFamily) {
  return {
    format: "onenote",
    entries: [
      ...(family.readOnly ? [{ regionId: "onenote:family", class: "PRESERVED", readOnly: true }] : []),
      ...family.content.nodes.filter((node) => node.locked && node.layerId.startsWith("ly_"))
        .map((node) => ({ regionId: node.id, class: "PRESERVED", readOnly: true })),
    ],
    stats: family.stats,
  };
}

function open(payload: Uint8Array) {
  const pkg = readFamilyPackage(payload);
  return { pkg, family: openFamily(pkg) };
}

/** OneNote takes PNG, JPEG, GIF and BMP pictures. */
const ONENOTE_PICTURE = /^image\/(png|jpe?g|gif|bmp)$/i;

/** A picture added in Spectra, as the bytes OneNote is given. Others stay in Spectra. */
const resolvePicture: ImageResolver = async (node) => {
  const assetId = (node.content as { assetId?: unknown } | undefined)?.assetId;
  if (typeof assetId !== "string" || !assetId) return undefined;
  const asset = await resolveArtifactAssetBytes(assetId as Id<"artifactAssets">).catch(() => undefined);
  if (!asset || !ONENOTE_PICTURE.test(asset.mediaType)) return undefined;
  return { bytes: asset.bytes, format: asset.mediaType.toLowerCase() };
};

/** The board Spectra last wrote or read: the ancestor of a three-way merge. None when it is no longer to be had. */
async function ancestorBoard(workId: Id<"spectraArtifacts">, truth: NativePayloadTruth, fallback: Uint8Array): Promise<OnenoteBoard | undefined> {
  if (truth.projectionBaseContent != null) {
    const hydrated = await hydrateContentForWrite(String(workId), truth.projectionBaseContent).catch(() => undefined);
    if (hydrated != null) return normalizeWhiteboardContent(hydrated) as OnenoteBoard;
  }
  try {
    return open(await fetchStoredNativeBase(workId, truth, fallback)).family.content;
  } catch {
    return undefined;
  }
}

/** A change OneNote does not date was made by the time it was seen, a moment before this. */
const SEEN_WITHIN_MS = 20_000;

/**
 * When each object was last changed in OneNote, by native key; "" is for the
 * rest. Moving ink leaves its time as it was, so ink goes by when it was seen.
 */
function nativeTimes(family: OpenedFamily) {
  const out = new Map<string, number>([["", Date.now() - SEEN_WITHIN_MS]]);
  const at = (value: string | undefined) => {
    const time = value ? Date.parse(value) : NaN;
    return Number.isFinite(time) ? time : undefined;
  };
  for (const { objects } of family.pages) {
    for (const [key, element] of objects) {
      if (element.name === "one:InkDrawing") continue;
      const time = at(element.attrs.lastModifiedTime);
      if (time !== undefined) out.set(key, time);
    }
  }
  return out;
}

export type OnenoteOpenResult =
  | { state: "opened"; deferredNative: true; exportRequested: boolean }
  | { state: "opened"; content?: unknown; fidelityMap?: unknown; readOnly?: boolean; durableNative?: true; attribution?: string }
  | { state: "conflicted"; conflict: { regionIds: string[]; message: string } };

export async function openOnenoteArtifact(workId: Id<"spectraArtifacts">, quiet = false): Promise<OnenoteOpenResult> {
  let cloud: Verified;
  try {
    cloud = await fetchVerifiedNativePayload(workId, "cloud");
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "NATIVE_PAYLOAD_UNAVAILABLE") throw error;
    if (quiet) return { state: "opened", deferredNative: true, exportRequested: false };
    // Listed but never read: ask the computer that has it.
    const asked = await convexMutation<{ workId: Id<"spectraArtifacts"> }, { requested: boolean }>("bridgeSync:requestExport", { workId });
    return { state: "opened", deferredNative: true, exportRequested: asked.requested };
  }
  // Pages stay on the computer between visits: ask it for what changed since the last one.
  if (!quiet) void convexMutation("bridgeSync:requestExport", { workId, refresh: true }).catch(() => undefined);
  const workTruth = await convexQuery<{ workId: Id<"spectraArtifacts"> }, WorkTruth | null>("replicas:forWork", { workId });
  if (!workTruth) throw new Error("WORK_NOT_FOUND");
  try {
    const local = await fetchVerifiedNativePayload(workId, "local-latest", { withBase: true });
    if (shouldActivateExternalNativeRevision({ operations: workTruth.recentOperations, localHash: local.truth.hash, localState: local.truth.state, cloudHash: cloud.truth.hash })) {
      const recorded = await reconcileOnenote(workId, local, cloud);
      return recorded.state === "applied"
        ? { state: "opened", durableNative: true, attribution: recorded.attribution, fidelityMap: recorded.fidelityMap }
        : { state: "conflicted", conflict: { regionIds: recorded.conflictRegionIds, message: "OneNote and Spectra changed the same notes. Choose which version to keep." } };
    }
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "NATIVE_PAYLOAD_UNAVAILABLE") throw error;
  }
  const { family } = open(cloud.payload);
  const fidelityMap = onenoteFidelityMap(family);
  const stored = await storeArtifactContent(String(workId), family.content);
  const activation = await convexMutation<Record<string, unknown>, { activated: boolean }>("replicas:activateLens", {
    workId,
    payloadHash: cloud.truth.hash,
    content: stored,
    fidelityMap,
    semanticDigest: await boardDigest(family.content),
    nativeFormat: cloud.truth.nativeFormat,
    blueprintKey: "whiteboard",
    textIndex: family.textIndex,
  });
  if (!activation.activated) return { state: "opened", readOnly: family.readOnly };
  return { state: "opened", content: family.content, fidelityMap, readOnly: family.readOnly };
}

/** Take what OneNote holds now into the board, merged with what Spectra has. */
export async function reconcileOnenote(workId: Id<"spectraArtifacts">, local?: Verified, cloud?: Verified, followUp = true) {
  local ??= await fetchVerifiedNativePayload(workId, "local-latest", { withBase: true });
  cloud ??= await fetchVerifiedNativePayload(workId, "cloud");
  const theirs = open(local.payload).family;
  const ancestor = await ancestorBoard(workId, local.truth, cloud.payload);
  const nativeBaseRevision = local.truth.projectionBaseRevision ?? local.truth.baseRevision ?? null;
  const readback = local.truth.nativeReadback ?? nativeBaseRevision === local.truth.revision;
  const fidelityMap = onenoteFidelityMap(theirs);
  let owed = false;
  const changedAt = nativeTimes(theirs);
  const textInk = theirs.pages.flatMap((page) => page.textInk);
  const recorded = await reconcileNativeRevision({
    workId, localReplicaId: local.truth.replicaId as Id<"workReplicas">,
    localPayloadRef: local.truth.payloadRef, localRevision: local.truth.revision,
    ...(local.truth.nativeObservationId ? { observationId: local.truth.nativeObservationId } : {}),
  }, {
    typeKey: "whiteboard",
    fidelityMap,
    partNames: [],
    nativeBaseRevision,
    nativeBasePayloadHash: nativeBaseRevision ?? cloud.truth.hash,
    initialContent: open(cloud.payload).family.content,
    cloudSource: cloud.truth,
    // The current board can include edits made while the write was in flight.
    // Only the native readback belongs in the next three-way merge's ancestor.
    nativeProjectionBase: ancestor ? mergeBoards(ancestor, ancestor, theirs.content, readback, { textInk }).content : theirs.content,
    merge: async (current) => {
      // OneNote never conflicts with Spectra: each side's change since the
      // base is kept, and where both moved the same thing the later one
      // stands. Nobody has to choose.
      const ours = normalizeWhiteboardContent(current ?? theirs.content) as OnenoteBoard;
      let merged = mergeBoards(ancestor, ours, theirs.content, readback, { textInk });
      if (merged.clashes || !ancestor) {
        const edited = await convexQuery<{ workId: Id<"spectraArtifacts"> }, Array<{ at: number; regionIds: string[] }>>("nativeReconciliation:recentEdits", { workId }).catch(() => []);
        const editedAt = new Map<string, number>();
        for (const edit of edited) for (const region of edit.regionIds) editedAt.set(region, Math.max(edit.at, editedAt.get(region) ?? 0));
        merged = mergeBoards(ancestor, ours, theirs.content, readback, {
          textInk,
          later: (nodeId, key) => ((changedAt.get(key) ?? changedAt.get("")!) > (editedAt.get(nodeId) ?? 0) ? "theirs" : "ours"),
        });
      }
      owed = merged.owed;
      return { content: merged.content, regionIds: merged.theirsChanged, conflictRegionIds: [] };
    },
  });
  // Something removed on the board before OneNote named it is still in
  // OneNote: one more write takes it out there too.
  if (followUp && owed && recorded.state === "applied") {
    await materializeOnenoteArtifact(workId).catch((error) => console.error("[onenote lens] follow-up write", error instanceof Error ? error.message : "failed"));
  }
  return { ...recorded, fidelityMap, attribution: local.truth.nativeReadback ? "Saved to OneNote" : "Edited in OneNote" };
}

export type OnenoteMaterialization =
  | { state: "unchanged" | "deferred_native" | "read_only"; status?: string }
  | { state: "pending"; requestId: string; hash: string; projectionContent: unknown; status: string };

const WRITES_OFF = "Spectra saved your edit. Saving to OneNote is off for this page.";
const WAITING_FOR_COMPUTER = "Spectra saved your edit. It reaches OneNote when Spectra for desktop is running on the computer that has this notebook.";

/** Write a board to OneNote as a change set against what OneNote holds now. */
export async function materializeOnenoteArtifact(workId: Id<"spectraArtifacts">, attempt = 0): Promise<OnenoteMaterialization> {
  // The room's own content, never one page's copy of it: a page that has not
  // yet heard of an edit made in OneNote would undo it there.
  await checkpointArtifactDurableContent(String(workId));
  const saved = (await convexQuery<{ artifactId: Id<"spectraArtifacts"> }, { content: unknown }>("spectraArtifacts:get", { artifactId: workId })).content;
  const content = await hydrateContentForWrite(String(workId), saved);
  let local: Verified;
  try {
    local = await fetchVerifiedNativePayload(workId, "local-latest", { withBase: true });
  } catch (error) {
    if (error instanceof Error && error.message === "NATIVE_PAYLOAD_UNAVAILABLE") return { state: "deferred_native", status: WAITING_FOR_COMPUTER };
    throw error;
  }
  const workTruth = await convexQuery<{ workId: Id<"spectraArtifacts"> }, WorkTruth | null>("replicas:forWork", { workId });
  if (!workTruth) throw new Error("WORK_NOT_FOUND");
  if (!(await writableNativeReplica(workId, workTruth.replicas))) {
    const there = workTruth.replicas.some((replica) => replica.kind === "local" && replica.state !== "unavailable");
    return { state: "deferred_native", status: there ? WRITES_OFF : WAITING_FOR_COMPUTER };
  }
  // What OneNote has that the board doesn't comes in first: its edits, so a
  // write never carries the board's older version of them back, and the names
  // it gave to what Spectra wrote, so nothing is added a second time.
  if (local.truth.state === "ahead" && (local.truth.nativeReadback || local.truth.projectionBaseRevision !== local.truth.revision)) {
    const reconciled = await reconcileOnenote(workId, local, undefined, false);
    if (reconciled.state === "applied" && attempt < 2 && !(reconciled.duplicate && !local.truth.nativeReadback))
      return materializeOnenoteArtifact(workId, attempt + 1);
    if (local.truth.nativeReadback) throw new Error("MATERIALIZATION_BASE_STALE");
  }
  const { pkg, family: theirs } = open(local.payload);
  if (theirs.readOnly) return { state: "read_only", status: "This notebook is read-only in OneNote. Your notes stay in Spectra." };
  const ancestor = await ancestorBoard(workId, local.truth, local.payload);
  const ours = normalizeWhiteboardContent(content) as OnenoteBoard;
  const merged = local.truth.projectionBaseRevision === local.truth.revision && local.truth.state !== "ahead"
    ? ours : mergeBoards(ancestor, ours, theirs.content, false, { textInk: theirs.pages.flatMap((page) => page.textInk) }).content;
  const expectedDigest = await boardDigest(merged);
  const built = await buildChangeSet(pkg, local.truth.revision, theirs, merged, { expectedDigest, ancestor, resolveImage: resolvePicture });
  if (!built) return { state: "unchanged" };
  const hash = await sha256Payload(built.bytes);
  const regionIds = [...built.nodeIds].slice(0, 10_000);
  const objects = theirs.content.nodes.length;
  const replaced = built.summary.outlines + built.summary.strokes + built.summary.images;
  const deleted = built.summary.deletes + built.summary.pagesDeleted;
  const receipt: NativeSaveReceipt = {
    kind: "native-office-save",
    format: "onenote",
    mode: "changeset",
    changeSet: {
      changeSetHash: hash, expectedDigest,
      added: built.summary.pagesCreated, replaced, deleted,
      preservedObjectCount: Math.max(0, objects - replaced - deleted),
      fidelityDowngrades: [],
    },
    operationId: nativeOperationId(String(workId), local.truth.revision, hash),
    artifactId: String(workId),
    basePayloadHash: local.truth.hash,
    resultPayloadHash: hash,
    baseRevision: local.truth.revision,
    resultRevision: hash,
    targets: { regionIds, partNames: [] },
    semantic: { baseDigest: await boardDigest(theirs.content), resultDigest: expectedDigest, readbackDigest: expectedDigest },
    preservedPartNames: [],
    state: "pending",
  };
  const stored = await uploadNativePayload(workId, built.bytes, hash, local.truth.nativeFormat, CHANGESET_MEDIA_TYPE);
  try {
    const queued = await queueHumanNativeMaterialization({
      workId, payloadRef: stored.payloadRef, contentHash: hash, baseRevision: local.truth.revision,
      fidelityMap: onenoteFidelityMap(theirs), regionIds, partNames: [],
      localReplicaId: local.truth.replicaId as Id<"workReplicas">,
      ...(local.truth.nativeObservationId ? { nativeObservationId: local.truth.nativeObservationId } : {}),
      baseContent: theirs.content, baseContentHash: receipt.semantic.baseDigest,
      projectionContent: merged, projectionContentHash: expectedDigest,
      nativeReceipt: receipt,
    });
    if (queued.state === "verified") return { state: "unchanged" };
    if (queued.state !== "pending" && queued.state !== "claimed") throw new Error(`MATERIALIZATION_NOT_PENDING:${queued.state}`);
    return { state: "pending", requestId: queued.requestId, hash, projectionContent: merged, status: "Waiting for OneNote" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // OneNote moved while this was built: build again on what it holds now.
    if (attempt < 2 && message.includes("MATERIALIZATION_BASE_STALE")) return materializeOnenoteArtifact(workId, attempt + 1);
    if (message.includes("LOCAL_REPLICA_UNAVAILABLE")) return { state: "deferred_native", status: WAITING_FOR_COMPUTER };
    throw error;
  }
}
