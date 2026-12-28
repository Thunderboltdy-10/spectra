import { withStagedBody } from "@/lib/staged-body";
import { storedFidelityMap } from "../../../../../../shared/fidelity-map-storage";
import { ensureImportedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { queueHumanNativeMaterialization, commitHumanCloudMaterialization, queueBehindFile, writableNativeReplica } from "@/lib/native-materialization-server";
import { hydrateContentForWrite } from "@/lib/convex-server";
import { reconcileNativeRevision } from "@/lib/native-reconciliation-server";
import { NextResponse } from "next/server";
import * as z from "zod";
import { withUnwritten, writeDocx } from "@/features/spectra/lenses/docx-save";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import { checkpointArtifactDurableContent, convexMutation, convexQuery } from "@/lib/convex-server";
import {
  DocxLensError,
  docxLens,
  heldAsWritten,
  sha256Payload,
  type DocxWriteOptions,
  type DocxProjection,
} from "@/features/spectra/lenses/docx-lens";
import { resolveArtifactAssetBytes } from "@/features/spectra/lenses/asset-resolver-server";
import {
  bindDocxProjectionSource,
  compactDocxProjectionForStorage,
  docxProjectionFromContent,
  docxOperationsBetween,
} from "@/features/spectra/lenses/document-projection";
import {
  fetchVerifiedNativePayload,
  fetchStoredNativeBase,
  uploadNativePayload,
} from "@/features/spectra/lenses/native-payload-server";
import {
  shouldActivateExternalNativeRevision,
  type RecentNativeOperation,
} from "@/features/spectra/lenses/native-reconciliation";
import { mergeThreeWay, type MergeConflict } from "@/features/spectra/lenses/three-way-merge";
import { mergeDocxBlock } from "@/features/spectra/lenses/docx-block-merge";
import { humanizePublicFailure } from "@/features/spectra/bridge/humanize";
import { nativeOperationId, type NativeSaveReceipt } from "../../../../../../shared/native-office-contract";
import {
  assertNativePreparationIdentity,
  preparedNativeMaterialization,
  type NativeMaterializationOptions,
  type QueuedNativeMaterialization,
} from "@/features/spectra/lenses/native-materialization-options";
import type { QueueMaterializationArgs, CloudMaterializationArgs } from "../../../../../../convex/replicaMaterialization";

export const runtime = "nodejs";

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open"), artifactId: z.string().min(1) }),
  z.object({ action: z.literal("download-copy"), artifactId: z.string().min(1) }),
  z.object({
    action: z.literal("materialize"),
    artifactId: z.string().min(1),
    content: z.unknown().optional(),
  }),
  z.object({
    action: z.literal("reconcile"),
    artifactId: z.string().min(1),
    resolution: z.union([
      z.enum(["word", "spectra"]),
      // A choice per clashing paragraph, made where it sits in the document.
      z.object({ regions: z.record(z.string().min(1).max(300), z.enum(["word", "spectra", "both"])) }).strict(),
    ]).optional(),
  }),
]);

type RegionChoice = "word" | "spectra" | "both";
export type DocxResolution = "spectra" | "word" | { regions: Record<string, RegionChoice> };

type WorkTruth = {
  replicas: Array<{
    _id: string;
    kind: "cloud" | "local";
    revision: string;
    state: string;
    payloadRef?: string;
    contentHash?: string;
    mountId?: Id<"bridgeMounts">;
  }>;
  recentOperations?: RecentNativeOperation[];
};

type ArtifactTruth = {
  blueprintKey: string;
  content: unknown;
  title: string;
  summary?: string;
  tags?: string[];
};

function artifactId(value: string) {
  return value as Id<"spectraArtifacts">;
}

export function contentProjection(value: unknown, base: DocxProjection): DocxProjection {
  return docxProjectionFromContent(value, base).projection;
}

export function changedRegions(before: DocxProjection, after: DocxProjection) {
  const prior = new Map(before.blocks.map((block) => [block.id, block]));
  const changed: string[] = [];
  for (const block of after.blocks) {
    const old = prior.get(block.id);
    prior.delete(block.id);
    if (!old || JSON.stringify(old) !== JSON.stringify(block))
      changed.push(block.id);
  }
  changed.push(...prior.keys());
  if (JSON.stringify(before.pageSetup ?? null) !== JSON.stringify(after.pageSetup ?? null))
    changed.push("docx:region:sections");
  return [...new Set(changed)];
}

const nativeWriteOptions: DocxWriteOptions = {
  resolveAsset: async ({ assetId, mediaType }) => {
    const resolved = await resolveArtifactAssetBytes(assetId as Id<"artifactAssets">);
    if (resolved.mediaType.toLowerCase() !== mediaType)
      throw new DocxLensError(
        "DOCX_UNSUPPORTED_EDIT",
        "The durable Word image asset has a different media type from the requested replacement.",
      );
    return resolved.bytes;
  },
};

/** Queue one verified DOCX payload for the Bridge. Used by both the human
 * editor endpoint and AI artifact updates so native materialization cannot be
 * accidentally omitted by a second caller. */
export async function materializeDocxArtifact(
  workId: Id<"spectraArtifacts">,
  content: unknown,
  options?: NativeMaterializationOptions,
) {
  assertNativePreparationIdentity(options);
  return materializeDocxArtifactAttempt(workId, content, 0, options);
}

async function materializeDocxArtifactAttempt(
  workId: Id<"spectraArtifacts">,
  content: unknown,
  attempt: number,
  options?: NativeMaterializationOptions,
) {
  let cloud: Awaited<ReturnType<typeof fetchVerifiedNativePayload>>;
  let workTruth: WorkTruth | null;
  try {
    [cloud, workTruth] = await Promise.all([
      fetchVerifiedNativePayload(workId, "cloud"),
      convexQuery<{ workId: Id<"spectraArtifacts"> }, WorkTruth | null>(
        "replicas:forWork",
        { workId },
      ),
    ]);
    if (!workTruth) throw new Error("WORK_NOT_FOUND");
  } catch (error) {
    // Library import commits projection without a cloud replica payload URL.
    // Spectra already saved the edit — do not toast a false Word writeback failure.
    if (error instanceof Error && error.message === "NATIVE_PAYLOAD_UNAVAILABLE") {
      if (options?.prepareOnly) throw error;
      return {
        state: "deferred_native" as const,
        status:
          "Spectra saved your edit. Open this file from Library with the Spectra bridge connected to update the Word copy on this computer.",
      };
    }
    throw error;
  }
  let { truth, payload } = cloud;
  let opened = await docxLens.open(payload, "strict-native");
  let update = docxProjectionFromContent(content, opened.projection);
  if (attempt > 0) {
    const local = await fetchVerifiedNativePayload(workId, "local-latest");
    const baseOpened = await storedDocxBase(workId, local.truth, cloud.payload);
    const ours = contentProjection(content, baseOpened.projection);
    const externalOpened = await docxLens.open(local.payload, "strict-native");
    const rebased = mergeDocxProjections(baseOpened.projection, ours, externalOpened.projection, undefined, true);
    if (rebased.conflicts.length) {
      const conflictRegionIds = conflictIds(rebased.conflicts);
      const previews = conflictDetails(rebased.conflicts);
      await convexMutation("replicas:recordExternalReconciliation", {
        workId,
        localReplicaId: local.truth.replicaId as Id<"workReplicas">,
        localPayloadRef: local.truth.payloadRef,
        localRevision: local.truth.revision,
        content: compactDocxProjectionForStorage(ours),
        fidelityMap: storedFidelityMap(externalOpened.fidelityMap),
        regionIds: rebased.externalChanged,
        partNames: [],
        conflictRegionIds,
        previews,
      });
      return {
        state: "conflicted" as const,
        conflict: {
          regionIds: conflictRegionIds,
          previews,
          message: "The Word file and Spectra changed the same regions. Choose which version to keep.",
        },
      };
    }
    truth = local.truth;
    payload = local.payload;
    opened = externalOpened;
    update = docxProjectionFromContent(rebased.projection, opened.projection);
  }
  const { projection } = update;
  const regionIds = changedRegions(opened.projection, projection);
  const { output, next, comparison, unwritten } = await writeDocx({ payload, opened, ...update, options: nativeWriteOptions });
  const hash = await sha256Payload(output);
  // An assistant's edit Word can't hold at all is refused, so it can try another way.
  if (options?.prepareOnly && unwritten.length && hash === truth.hash)
    throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", unwritten[0]!.reason);
  if (hash === truth.hash) {
    const readbackDigest = opened.projection.nativeBinding.semanticDigest;
    const unchanged = {
      state: "unchanged" as const,
      hash,
      unwritten,
      projectionContent: compactDocxProjectionForStorage(withUnwritten(opened.projection, projection, unwritten)),
      receipt: {
        kind: "native-office-save" as const,
        format: "docx" as const,
        operationId: nativeOperationId(String(workId), truth.revision, hash),
        artifactId: String(workId),
        basePayloadHash: truth.hash,
        resultPayloadHash: hash,
        baseRevision: truth.revision,
        resultRevision: hash,
        targets: { regionIds: [], partNames: [] },
        semantic: { resultDigest: readbackDigest, readbackDigest },
        preservedPartNames: [],
        state: "unchanged" as const,
      } satisfies NativeSaveReceipt,
    };
    if (options?.prepareOnly)
      return preparedNativeMaterialization(truth, {
        destination: "none",
        unchanged: {
          sourcePayloadRef: truth.payloadRef,
          sourceHash: truth.hash,
          resultPayloadRef: truth.payloadRef,
          resultHash: hash,
          readbackProjectionHash: readbackDigest,
          preservationEvidence: unchanged.receipt,
        },
      }, unchanged.projectionContent, hash);
    const queued = attempt === 0 ? await queueBehindFile(workId, workTruth.replicas, truth,
      { content: unchanged.projectionContent, hash: readbackDigest, fidelityMap: storedFidelityMap(opened.fidelityMap) }) : null;
    return queued?.state === "pending"
      ? { ...unchanged, state: "pending" as const, requestId: queued.requestId, status: "Spectra is updating the Word file" }
      : unchanged;
  }
  const nextProjection = bindDocxProjectionSource(
    next.projection,
    String(workId),
    hash,
  );
  const local = await writableNativeReplica(workId, workTruth.replicas);
  const changedPartNames = comparison.parts.filter((part) => part.verdict !== "identical").map((part) => `/${part.name}`);
  const nativeReceipt: NativeSaveReceipt = {
    kind: "native-office-save",
    format: "docx",
    operationId: nativeOperationId(String(workId), truth.revision, hash),
    artifactId: String(workId),
    basePayloadHash: truth.hash,
    resultPayloadHash: hash,
    baseRevision: truth.revision,
    resultRevision: hash,
    targets: { regionIds, partNames: changedPartNames },
    // The request is proven above, allowing for what only Word holds. What the
    // receipt attests from here on is the file itself, which is what gets stored.
    semantic: {
      baseDigest: opened.projection.nativeBinding.semanticDigest,
      resultDigest: nextProjection.nativeBinding.semanticDigest,
      readbackDigest: nextProjection.nativeBinding.semanticDigest,
    },
    preservedPartNames: comparison.parts.filter((part) => part.verdict === "identical").map((part) => `/${part.name}`),
    state: local ? "pending" : "cloud_saved",
  };
  const stored = await uploadNativePayload(workId, output, hash, truth.nativeFormat);
  // A prepared edit becomes the artifact's own content, which keeps what Word couldn't take.
  const projectionContent = compactDocxProjectionForStorage(
    options?.prepareOnly ? withUnwritten(nextProjection, projection, unwritten) : nextProjection);
  const cloudArgs: CloudMaterializationArgs = {
    workId, payloadRef: stored.payloadRef, contentHash: hash, baseRevision: truth.revision,
    projectionContent, projectionContentHash: nextProjection.nativeBinding.semanticDigest,
    fidelityMap: storedFidelityMap(next.fidelityMap), nativeReceipt,
  };
  const queueArgs = (): QueueMaterializationArgs => ({
    workId, payloadRef: stored.payloadRef, contentHash: hash, baseRevision: truth.revision,
    fidelityMap: storedFidelityMap(next.fidelityMap), regionIds, partNames: changedPartNames,
    localReplicaId: local?._id as Id<"workReplicas"> | undefined,
    baseContent: compactDocxProjectionForStorage(opened.projection),
    baseContentHash: opened.projection.nativeBinding.semanticDigest,
    projectionContent, projectionContentHash: nextProjection.nativeBinding.semanticDigest,
    baseTextIndex: opened.projection.blocks.map(block => block.text).join("\n").slice(0, 200_000),
    projectionTextIndex: nextProjection.blocks.map(block => block.text).join("\n").slice(0, 200_000),
    nativeReceipt,
    ...(options?.promotionMode ? { promotionMode: options.promotionMode } : {}),
  });
  if (options?.prepareOnly)
    return preparedNativeMaterialization(truth,
      local ? { destination: "bridge", queue: queueArgs() } : { destination: "cloud", cloud: cloudArgs },
      projectionContent, hash, unwritten);
  const saveCloud = () => commitHumanCloudMaterialization(cloudArgs);
  if (!local) {
    await saveCloud();
    return {
      state: "cloud_saved" as const,
      hash,
      unwritten,
      projectionContent,
      receipt: nativeReceipt,
      status:
        "Spectra saved your edit. Open this file from Library with the Spectra bridge connected to update the Word copy on this computer.",
    };
  }
  let queued: QueuedNativeMaterialization;
  try {
    queued = await queueHumanNativeMaterialization(queueArgs());
  } catch (error) {
    if (attempt === 0 && error instanceof Error && error.message.includes("MATERIALIZATION_BASE_STALE"))
      return materializeDocxArtifactAttempt(workId, content, attempt + 1, options);
    if (error instanceof Error && error.message.includes("LOCAL_REPLICA_UNAVAILABLE")) {
      await saveCloud();
      return {
        state: "cloud_saved" as const,
        hash,
        projectionContent: compactDocxProjectionForStorage(nextProjection),
        receipt: nativeReceipt,
        status:
          "Spectra saved your edit. Open this file from Library with the Spectra bridge connected to update the Word copy on this computer.",
      };
    }
    throw error;
  }
  return {
    state: queued.state,
    requestId: queued.requestId,
    hash,
    unwritten,
    projectionContent: compactDocxProjectionForStorage(nextProjection),
    receipt: nativeReceipt,
    status: "Waiting to save locally",
  };
}

export function mergeDocxProjections(
  base: DocxProjection,
  here: DocxProjection,
  external: DocxProjection,
  resolution?: DocxResolution,
  requireStableIdentity = false,
) {
  const current = heldAsWritten(base, here);
  for (const projection of [base, current, external]) {
    const ids = projection.blocks.map((block) => block.id);
    if (ids.some((regionId) => !regionId) || new Set(ids).size !== ids.length)
      throw new DocxLensError(
        "DOCX_IDENTITY_AMBIGUOUS",
        "This Word file contains duplicate or missing native region identities, so Spectra will not guess which content to change.",
      );
  }
  if (
    requireStableIdentity &&
    base.nativeBinding.identityStable !== true &&
    changedRegions(base, current).length > 0 &&
    changedRegions(base, external).length > 0
  ) {
    // Without anchors in the file its paragraphs can't be matched safely, but
    // keeping one whole version needs no matching: "Keep Word" and "Keep
    // Spectra" always work.
    if (resolution === "word" || resolution === "spectra") return wholeDocxVersion(base, current, external, resolution);
    throw new DocxLensError(
      "DOCX_IDENTITY_UNSTABLE",
      "This Word file did not yet have persisted native anchors when both Word and Spectra changed it. Open the latest version and save again before merging.",
    );
  }
  const merged = mergeThreeWay({
    base: base.blocks,
    ours: current.blocks,
    theirs: external.blocks,
    id: (block) => block.id,
    orderId: "docx:order",
    conflictResolution: resolution === "spectra" ? "ours" : resolution === "word" ? "theirs" : resolution
      // An unchosen region keeps Spectra's version, as "Keep Spectra" would.
      ? (regionId) => (resolution.regions[regionId] === "word" ? "theirs" : "ours")
      : undefined,
    mergeRegion: mergeDocxBlock,
  });
  // "Keep both": Word's paragraph stays where it was, Spectra's follows it as a new one.
  // It is written with Word's paragraph's own look, so a numbered item stays one.
  const insertLike = new Map<string, { likeRegionId: string }>();
  const kept = typeof resolution === "object"
    ? merged.value.flatMap((block) => {
        const conflict = resolution.regions[block.id] === "both"
          ? merged.conflicts.find((candidate) => candidate.id === block.id)
          : undefined;
        if (!conflict?.ours || !conflict.theirs) return [block];
        const id = `block_${crypto.randomUUID()}`;
        if (conflict.ours.type !== "table" && conflict.theirs.type !== "table") insertLike.set(id, { likeRegionId: conflict.theirs.id });
        return [conflict.theirs, { ...conflict.ours, id }];
      })
    : merged.value;
  return {
    projection: {
      ...current,
      blocks: kept,
      outline: kept.flatMap((block) => block.type === "heading" ? [{ id: block.id, title: block.text, level: Number(block.attrs?.styleId?.toString().match(/[1-3]$/)?.[0] ?? 2) }] : []),
      nativeBinding: {
        ...external.nativeBinding,
        externalTransaction: { label: "Edited in Word", occurredAt: Date.now() },
      },
    } as DocxProjection,
    conflicts: merged.conflicts,
    spectraChanged: merged.changedByOurs,
    externalChanged: merged.changedByTheirs,
    insertLike,
  };
}

/** One side's whole document, for a choice made without matching paragraphs. */
function wholeDocxVersion(base: DocxProjection, current: DocxProjection, external: DocxProjection, side: "word" | "spectra") {
  const kept = side === "word" ? external : current;
  return {
    projection: {
      ...kept,
      nativeBinding: {
        ...external.nativeBinding,
        externalTransaction: { label: "Edited in Word", occurredAt: Date.now() },
      },
    } as DocxProjection,
    conflicts: [] as MergeConflict<DocxProjection["blocks"][number]>[],
    spectraChanged: changedRegions(base, current),
    externalChanged: changedRegions(base, external),
    insertLike: new Map<string, { likeRegionId: string }>(),
  };
}

function conflictPreview(conflict: MergeConflict<DocxProjection["blocks"][number]>) {
  const preview = (block: DocxProjection["blocks"][number] | undefined) =>
    block ? block.text.slice(0, 160) || "Empty region" : "Deleted";
  // A paragraph both sides kept carries both whole versions as runs, so the
  // document can show Word's in place above Spectra's and a comparison can
  // draw equations and formatting as the editor does; larger regions keep the summary.
  const ours = conflict.ours ? readableBlock(conflict.ours) : undefined;
  const theirs = conflict.theirs ? readableBlock(conflict.theirs) : undefined;
  const fits = (block: ReturnType<typeof readableBlock> | undefined) =>
    block && ["paragraph", "heading", "list"].includes(block.type) && JSON.stringify(block).length <= IN_PLACE_PREVIEW_LIMIT;
  const inPlace = fits(ours) && fits(theirs);
  return {
    regionId: conflict.id,
    spectra: preview(conflict.ours),
    external: preview(conflict.theirs),
    ...(inPlace ? { externalBlock: theirs, spectraBlock: ours } : {}),
  };
}

/** A block as a reader sees it: its runs, without the Word XML kept for writing back. */
function readableBlock(block: DocxProjection["blocks"][number]) {
  const runs = (block as { inlineContent?: Array<Record<string, unknown>> }).inlineContent;
  return {
    type: block.type,
    text: block.text,
    ...(runs ? { inlineContent: runs.map((run) => run.kind === "equation"
      ? { kind: "equation", latex: run.latex, display: run.display }
      : run.kind === "field" ? { kind: "text", text: run.text } : run) } : {}),
  };
}

const IN_PLACE_PREVIEW_LIMIT = 32_000;
const IN_PLACE_PREVIEW_COUNT = 20;

async function storedDocxBase(workId: Id<"spectraArtifacts">, cloudTruth: Awaited<ReturnType<typeof fetchVerifiedNativePayload>>["truth"], fallback: Uint8Array) {
  return docxLens.open(await fetchStoredNativeBase(workId, cloudTruth, fallback), "strict-native");
}

function conflictIds(conflicts: readonly MergeConflict<unknown>[]) {
  return conflicts.map((conflict) => conflict.id);
}

function conflictDetails(conflicts: readonly MergeConflict<DocxProjection["blocks"][number]>[]) {
  // A long list of clashes keeps its whole-document choice; the first ones still show in place.
  return conflicts.map((conflict, index) => {
    const preview = conflictPreview(conflict);
    if (index < IN_PLACE_PREVIEW_COUNT) return preview;
    const { externalBlock: _block, spectraBlock: _ours, ...summary } = preview;
    return summary;
  });
}

async function commitDocxNative(
  workId: Id<"spectraArtifacts">,
  local: Awaited<ReturnType<typeof fetchVerifiedNativePayload>>,
  base: Awaited<ReturnType<typeof docxLens.open>>,
  external: Awaited<ReturnType<typeof docxLens.open>>,
  partNames: string[],
  cloud: Awaited<ReturnType<typeof fetchVerifiedNativePayload>>,
  initialContent?: unknown,
  keepWord = false,
) {
  return reconcileNativeRevision({ workId, localReplicaId: local.truth.replicaId as Id<"workReplicas">,
    localPayloadRef: local.truth.payloadRef, localRevision: local.truth.revision }, {
    typeKey: "document", fidelityMap: storedFidelityMap(external.fidelityMap), partNames,
    nativeBaseRevision: local.truth.projectionBaseRevision ?? local.truth.baseRevision ?? null,
    nativeBasePayloadHash: await sha256Payload(base.preservedCarry.payload),
    initialContent, cloudSource: cloud.truth,
    ...(keepWord ? { resolution: "local" as const } : {}),
    merge: currentContent => {
      const current = contentProjection(currentContent, base.projection);
      const merged = mergeDocxProjections(base.projection, current, external.projection, keepWord ? "word" : undefined, true);
      const projection = bindDocxProjectionSource(keepWord ? external.projection : merged.projection,
        String(workId), local.truth.hash);
      return { content: compactDocxProjectionForStorage(projection), regionIds: merged.externalChanged,
        conflictRegionIds: keepWord ? [] : conflictIds(merged.conflicts),
        previews: keepWord ? [] : conflictDetails(merged.conflicts as MergeConflict<DocxProjection["blocks"][number]>[]) };
    },
  });
}

function errorResponse(error: unknown) {
  // The person reads a sentence; the reason stays in the server log.
  if (!(error instanceof DocxLensError)) console.error("[docx lens]", error);
  const status = /NATIVE_RECONCILIATION_BUSY|EXTERNAL_RESOLUTION_STALE|EXTERNAL_NATIVE_BASE_CHANGED/.test(String(error))
    ? 409 : error instanceof DocxLensError &&
    ["DOCX_PASSWORD_PROTECTED", "DOCX_CORRUPT"].includes(error.code)
    ? 422
    : 400;
  return NextResponse.json(
    {
      error: error instanceof DocxLensError ? error.code : "DOCX_LENS_FAILED",
      message:
        error instanceof DocxLensError
          ? error.message
          : humanizePublicFailure(error, "Word"),
    },
    { status },
  );
}

async function handlePost(request: Request) {
  try {
    const input = requestSchema.parse(await request.json());
    const workId = artifactId(input.artifactId);
    if (input.action === "download-copy") {
      await ensureImportedNativePayload(workId);
      const [cloud, artifact] = await Promise.all([
        fetchVerifiedNativePayload(workId, "cloud"),
        convexQuery<{ artifactId: Id<"spectraArtifacts"> }, ArtifactTruth & { currentVersionId?: string }>(
          "spectraArtifacts:get", { artifactId: workId },
        ),
      ]);
      const savedContent = await hydrateContentForWrite(input.artifactId, artifact.content);
      const opened = await docxLens.open(cloud.payload, "strict-native");
      const { output } = await writeDocx({ payload: cloud.payload, opened,
        ...docxProjectionFromContent(savedContent, opened.projection), options: nativeWriteOptions });
      const fileName = `${(artifact.title || "Spectra document").replace(/\.docx$/i, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")}.docx`;
      return new NextResponse(Buffer.from(output), { headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Length": String(output.byteLength),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "X-Spectra-Saved-Version": artifact.currentVersionId ?? "unversioned",
      } });
    }
    if (input.action === "materialize") {
      await ensureImportedNativePayload(workId);
      if (input.content === undefined) {
        // Materialize from the same acknowledged collaboration log that saved
        // versions use, then read its canonical current artifact projection.
        await checkpointArtifactDurableContent(input.artifactId);
        const artifact = await convexQuery<
          { artifactId: Id<"spectraArtifacts"> },
          ArtifactTruth & { currentVersionId?: string }
        >("spectraArtifacts:get", { artifactId: workId });
        input.content = await hydrateContentForWrite(input.artifactId, artifact.content);
      } else {
        input.content = await hydrateContentForWrite(input.artifactId, input.content);
      }
    }

    if (input.action === "open") {
      // Legacy Library imports retain the exact original in import storage,
      // but may not yet have a cloud native replica. Adopt that verified copy
      // before the projection (and its image URLs) tries to read the payload.
      await ensureImportedNativePayload(workId);
      let cloud: Awaited<ReturnType<typeof fetchVerifiedNativePayload>>;
      try {
        cloud = await fetchVerifiedNativePayload(workId, "cloud");
      } catch (error) {
        // No retained native bytes on the replica wire (typical Library DOCX
        // import without Bridge). Projection content is already on the artifact.
        if (error instanceof Error && error.message === "NATIVE_PAYLOAD_UNAVAILABLE") {
          return NextResponse.json({ state: "opened", deferredNative: true });
        }
        throw error;
      }
      const { truth, payload } = cloud;
      const opened = await docxLens.open(payload, "strict-native");

      // A Bridge external revision may arrive after the cloud projection was
      // last activated. Reconcile it before opening so the user sees the
      // native file they just saved, while still failing closed on overlap.
      try {
        const local = await fetchVerifiedNativePayload(workId, "local-latest");
        const workTruth = await convexQuery<{ workId: Id<"spectraArtifacts"> }, WorkTruth | null>(
          "replicas:forWork",
          { workId },
        );
        if (!workTruth) throw new Error("WORK_NOT_FOUND");
        const externalNeedsActivation = shouldActivateExternalNativeRevision({
          operations: workTruth.recentOperations,
          localHash: local.truth.hash,
          localState: local.truth.state,
          cloudHash: truth.hash,
        });
        if (externalNeedsActivation) {
          const externalOpened = await docxLens.open(local.payload, "strict-native");
          const baseOpened = await storedDocxBase(workId, local.truth, cloud.payload);
          const diff = await docxLens.diffExternal(baseOpened.preservedCarry.payload, local.payload);
          const recorded = await commitDocxNative(workId, local, baseOpened, externalOpened, diff.preservedPartChanges,
            cloud, compactDocxProjectionForStorage(opened.projection));
          return NextResponse.json({
            state: recorded.state === "applied" ? "opened" : "conflicted",
            durableNative: true, receipt: recorded.receipt,
            ...(recorded.state === "applied" ? { projection: recorded.content,
              fidelityMap: storedFidelityMap(externalOpened.fidelityMap), capabilities: externalOpened.capabilities } : {
              conflict: { regionIds: recorded.conflictRegionIds, previews: recorded.previews,
                message: "The Word file and Spectra changed the same regions. Choose which version to keep." },
            }),
          });
        }
      } catch (error) {
        // A missing local payload is normal for cloud-only work. Other errors
        // must remain visible instead of silently reverting to stale content.
        if (!(error instanceof Error) || !["LOCAL_REPLICA_UNAVAILABLE", "NATIVE_PAYLOAD_UNAVAILABLE"].includes(error.message)) throw error;
      }
      const activatedProjection = bindDocxProjectionSource(
        opened.projection,
        String(workId),
        truth.hash,
      );
      const activation = await convexMutation<
        {
          workId: Id<"spectraArtifacts">;
          payloadHash: string;
          content: DocxProjection;
          fidelityMap: unknown;
          semanticDigest: string;
          nativeFormat: string;
        },
        { activated: boolean }
      >("replicas:activateLens", {
        workId,
        payloadHash: truth.hash,
        content: compactDocxProjectionForStorage(activatedProjection),
        fidelityMap: storedFidelityMap(opened.fidelityMap),
        semanticDigest: activatedProjection.nativeBinding.semanticDigest,
        nativeFormat: activatedProjection.nativeBinding.format,
      });
      if (!activation.activated) return NextResponse.json({ state: "opened" });
      return NextResponse.json({
        state: "opened",
        projection: activatedProjection,
        fidelityMap: storedFidelityMap(opened.fidelityMap),
        capabilities: opened.capabilities,
      });
    }

    if (input.action === "materialize") {
      return NextResponse.json(await materializeDocxArtifact(workId, input.content));
    }

    const [cloud, local, artifact] = await Promise.all([
      fetchVerifiedNativePayload(workId, "cloud"),
      fetchVerifiedNativePayload(workId, "local-latest"),
      convexQuery<{ artifactId: Id<"spectraArtifacts"> }, ArtifactTruth>(
        "spectraArtifacts:get",
        { artifactId: workId },
      ),
    ]);
    if (cloud.truth.hash === local.truth.hash) {
      if (!input.resolution) return NextResponse.json({ state: "current" });
      // The versions already agree (the copy that clashed was replaced or deleted): nothing is left to choose.
      const { open } = await convexMutation<{ workId: Id<"spectraArtifacts"> }, { open: number }>("replicas:settleConflicts", { workId });
      if (!open) return NextResponse.json({ state: "current", settled: true });
    }
    const [baseOpened, externalOpened] = await Promise.all([
      storedDocxBase(workId, local.truth, cloud.payload),
      docxLens.open(local.payload, "strict-native"),
    ]);
    const diff = await docxLens.diffExternal(baseOpened.preservedCarry.payload, local.payload);
    if (input.resolution === "spectra" || typeof input.resolution === "object") {
      // Spectra's side is what the open document holds now: the collaboration
      // log checkpointed, and a large body read whole rather than as its address.
      await checkpointArtifactDurableContent(input.artifactId);
      const saved = await convexQuery<{ artifactId: Id<"spectraArtifacts"> }, ArtifactTruth>(
        "spectraArtifacts:get", { artifactId: workId });
      const current = contentProjection(await hydrateContentForWrite(input.artifactId, saved.content), baseOpened.projection);
      const mergedResult = mergeDocxProjections(baseOpened.projection, current, externalOpened.projection,
        typeof input.resolution === "string" ? input.resolution : undefined, true);
      const spectraChanged = new Set(mergedResult.spectraChanged);
      const conflictRegionIds = conflictIds(mergedResult.conflicts);
      const resolved = mergeDocxProjections(baseOpened.projection, current, externalOpened.projection, input.resolution, true);
      const { output, next, comparison } = await writeDocx({
        payload: local.payload,
        opened: externalOpened,
        projection: resolved.projection,
        operations: docxOperationsBetween(externalOpened.projection, resolved.projection, resolved.insertLike),
        options: nativeWriteOptions,
      });
      const hash = await sha256Payload(output);
      const nextProjection = bindDocxProjectionSource(
        next.projection,
        String(workId),
        hash,
      );
      const stored = await uploadNativePayload(workId, output, hash, local.truth.nativeFormat);
      const queued = await queueHumanNativeMaterialization({
        workId,
        payloadRef: stored.payloadRef,
        contentHash: hash,
        baseRevision: local.truth.revision,
        fidelityMap: storedFidelityMap(next.fidelityMap),
        regionIds: [...new Set([...spectraChanged, ...conflictRegionIds])],
        partNames: comparison.parts
          .filter((part) => part.verdict !== "identical")
          .map((part) => `/${part.name}`),
        localReplicaId: local.truth.replicaId as Id<"workReplicas">,
        projectionContent: compactDocxProjectionForStorage(nextProjection),
        projectionContentHash: nextProjection.nativeBinding.semanticDigest,
        projectionTextIndex: nextProjection.blocks
          .map((block) => block.text)
          .join("\n")
          .slice(0, 200_000),
      });
      if (queued.state !== "pending") {
        throw new DocxLensError(
          "DOCX_KEEP_SPECTRA_WRITE_PENDING",
          "Spectra prepared your version but could not queue the Word file update. Nothing was overwritten. Try Keep Spectra again.",
        );
      }
      await convexMutation<
        {
          workId: Id<"spectraArtifacts">;
          resolution: "spectra";
          requestId: Id<"bridgeWriteRequests">;
        },
        unknown
      >("replicas:resolveExternalConflict", {
        workId,
        resolution: "spectra",
        requestId: queued.requestId as Id<"bridgeWriteRequests">,
      });
      return NextResponse.json({
        state: "applied",
        projection: nextProjection,
        attribution: input.resolution === "spectra" ? "Kept your Spectra version" : "Kept your choices",
        requestId: queued.requestId,
        status: "Waiting to save your Spectra version locally",
      });
    }
    const recorded = await commitDocxNative(workId, local, baseOpened, externalOpened,
      diff.preservedPartChanges, cloud, artifact.blueprintKey === "resource"
        ? compactDocxProjectionForStorage((await docxLens.open(cloud.payload, "strict-native")).projection) : undefined,
      input.resolution === "word");
    return NextResponse.json({ state: recorded.state, durableNative: true, receipt: recorded.receipt,
      ...(recorded.state === "applied" ? { projection: recorded.content, attribution: "Edited in Word" } : {
        conflict: { regionIds: recorded.conflictRegionIds, previews: recorded.previews,
          message: "Word and Spectra changed the same regions. Choose which version to keep." },
      }),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = withStagedBody(handlePost);
