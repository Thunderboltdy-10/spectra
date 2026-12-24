import { withStagedBody } from "@/lib/staged-body";
import { NextResponse } from "next/server";
import * as z from "zod";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { convexMutation, convexQuery } from "@/lib/convex-server";
import { sha256Payload } from "@/features/spectra/lenses/docx-lens";
import { fetchVerifiedNativePayload, uploadNativePayload, ensureImportedNativePayload } from "@/features/spectra/lenses/native-payload-server";
import { createSpectraPackage, SPECTRA_PACKAGE_TYPES } from "@/features/spectra/lenses/spectra-package";
import { resolveRequestedMount } from "@/features/spectra/bridge/mount-selection";
import { checkpointArtifactDurableContent } from "@/lib/convex-server";
import { liveRoomOf, tieLiveDocumentToWord } from "@/lib/word-original-server";
import { exportDocxCopy, type DocxPageSetup } from "@/features/spectra/lenses/docx-adapter";
import { docxLens } from "@/features/spectra/lenses/docx-lens";
import { bindDocxProjectionSource, compactDocxProjectionForStorage, documentContentToProseMirrorJson } from "@/features/spectra/lenses/document-projection";
import { docxStyleCatalogueSchema } from "@/features/spectra/lenses/projection-contracts";
import { resolveArtifactAssetBytes } from "@/features/spectra/lenses/asset-resolver-server";
import { storedFidelityMap } from "../../../../../shared/fidelity-map-storage";
import { isSyncableNativeFormat, NATIVE_MEDIA_TYPES } from "../../../../../shared/native-formats";
import { fileStemOf } from "../../../../../shared/native-filename";

export const runtime = "nodejs";

type ArtifactTruth = { _id: Id<"spectraArtifacts">; blueprintKey: string; title: string; nativeFormat?: string; content?: unknown };
type ActiveMount = {
  _id: Id<"bridgeMounts">;
  deviceId: Id<"bridgeDevices">;
  grantId: string;
  rootLabel: string;
  selectedFile?: string;
};

const materializeSchema = z.object({
  artifactId: z.string().min(1),
  mountId: z.string().optional(),
  deviceId: z.string().optional(),
  fileName: z.string().trim().min(1).max(180).optional(),
  /** Folders under the synced folder, as they stand in the Library. */
  folderPath: z.array(z.string().trim().min(1).max(180)).max(12).optional(),
});

const mediaTypes: Record<string, string> = { ...NATIVE_MEDIA_TYPES };

function artifactId(value: string) { return value as Id<"spectraArtifacts">; }
function safeBaseName(value: string) {
  return fileStemOf(value) || "Spectra artifact";
}

async function verifiedPayload(workId: Id<"spectraArtifacts">) {
  try { return await fetchVerifiedNativePayload(workId, "cloud"); } catch (error) {
    if (error instanceof Error && error.message === "NATIVE_PAYLOAD_UNAVAILABLE") return null;
    throw error;
  }
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The document as a Word file, with its page, styles and pictures. */
async function writeWordFile(workId: Id<"spectraArtifacts">) {
  const artifact = await convexQuery<{ artifactId: Id<"spectraArtifacts"> }, ArtifactTruth>("spectraArtifacts:get", { artifactId: workId });
  const content = record(artifact.content);
  const styles = docxStyleCatalogueSchema.safeParse(content.styles);
  const stored = record(content.pageSetup);
  const pageSetup: DocxPageSetup = {
    ...(typeof stored.size === "string" ? { size: stored.size } : {}),
    ...(stored.orientation === "landscape" ? { orientation: "landscape" as const } : {}),
    ...(typeof stored.margins === "string" ? { margins: stored.margins } : {}),
    ...(Number(stored.columns) > 0 ? { columns: Math.min(3, Number(stored.columns)) } : {}),
    ...(typeof stored.header === "string" ? { header: stored.header } : {}),
    ...(typeof stored.footer === "string" ? { footer: stored.footer } : {}),
  };
  const copy = await exportDocxCopy(documentContentToProseMirrorJson(content), {
    pageSetup,
    ...(styles.success ? { styles: styles.data } : {}),
    drawFigure: async (html) => (await import("@/features/spectra/widgets/figure-picture-server")).drawFigure(html),
    resolveAsset: async ({ assetId }) => (assetId ? (await resolveArtifactAssetBytes(assetId as Id<"artifactAssets">)).bytes : undefined),
  });
  return copy.bytes;
}

/**
 * The Word file another request just made for this document. The page took it
 * the moment its live text did; the rest of that request follows in a second,
 * and one that broke off there leaves the document to be written again.
 */
async function madeByAnother(workId: Id<"spectraArtifacts">) {
  for (let wait = 0; wait < 24; wait += 1) {
    const artifact = await convexQuery<{ artifactId: Id<"spectraArtifacts"> }, ArtifactTruth>("spectraArtifacts:get", { artifactId: workId });
    if (isSyncableNativeFormat(artifact.nativeFormat)) return verifiedPayload(workId);
    if (!record(record(artifact.content).nativeBinding).format) return null;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}

/**
 * A document made in Spectra gets a Word file: its export becomes the retained
 * original, and the document takes that file's projection as its own, so from
 * here on it is Word-backed like any document opened from Word. Two requests
 * can ask at once (a folder syncing, a card drawing its page): the live
 * document takes one file, and the other request answers with that same one.
 */
async function adoptSpectraDocument(workId: Id<"spectraArtifacts">) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const made = await madeByAnother(workId);
    if (made) return made;
    // Read before the words, so any written after it are noticed below.
    const room = await liveRoomOf(workId);
    // The latest words from the live log, not the last checkpoint.
    await checkpointArtifactDurableContent(String(workId));
    const payload = await writeWordFile(workId);
    const hash = await sha256Payload(payload);
    const uploaded = await uploadNativePayload(workId, payload, hash, "docx");
    const opened = await docxLens.open(payload, "strict-native");
    const projection = bindDocxProjectionSource(opened.projection, String(workId), hash);
    const content = compactDocxProjectionForStorage(projection);
    const tied = room ? await tieLiveDocumentToWord(room, content, hash) : undefined;
    // More was written meanwhile: the file is written again with it.
    if (tied?.state === "moved") continue;
    const attached = await convexMutation<object, { state: string }>("replicas:attachPortablePayload", { workId, payloadRef: uploaded.payloadRef, contentHash: hash, nativeFormat: "docx", firstWordFile: true });
    if (attached.state === "already-made") continue;
    await convexMutation("replicas:activateLens", {
      workId,
      payloadHash: hash,
      content: tied?.state === "tied" ? tied.content : content,
      fidelityMap: storedFidelityMap(opened.fidelityMap),
      semanticDigest: projection.nativeBinding.semanticDigest,
      nativeFormat: "docx",
      adoptsSpectraDocument: true,
      ...(tied?.state === "tied" ? { liveAlready: true } : {}),
    });
    return { truth: { url: null, bytes: payload.byteLength, hash, mediaType: mediaTypes.docx!, payloadRef: uploaded.payloadRef, nativeFormat: "docx" }, payload };
  }
  throw new Error("NATIVE_DOCUMENT_BUSY: This document is still being written. Try again in a moment.");
}

async function ensurePortablePayload(
  workId: Id<"spectraArtifacts">,
  artifactPromise?: Promise<ArtifactTruth>,
) {
  await ensureImportedNativePayload(workId);
  const existing = await verifiedPayload(workId);
  const artifact = await (artifactPromise ?? convexQuery<{ artifactId: Id<"spectraArtifacts"> }, ArtifactTruth>("spectraArtifacts:get", { artifactId: workId }));
  // A Word file the document never took as its own (that step failed) is not kept up to date, so it is written again.
  if (existing && !(artifact.blueprintKey === "document" && existing.truth.nativeFormat === "docx" && !isSyncableNativeFormat(artifact.nativeFormat))) return existing;
  // Only a document made in Spectra: one opened from Word keeps waiting for its own file.
  if (artifact.blueprintKey === "document" && (existing || !record(record(artifact.content).nativeBinding).format)) return adoptSpectraDocument(workId);
  if (!SPECTRA_PACKAGE_TYPES.includes(artifact.blueprintKey as (typeof SPECTRA_PACKAGE_TYPES)[number])) throw new Error("NATIVE_PAYLOAD_UNAVAILABLE");
  const payload = createSpectraPackage({ artifactType: artifact.blueprintKey as (typeof SPECTRA_PACKAGE_TYPES)[number], schemaVersion: 1, createdByVersion: "spectra-n5", content: artifact.content ?? {} });
  const hash = await sha256Payload(payload);
  const mediaType = mediaTypes["spectra-pkg"]!;
  const stored = await uploadNativePayload(workId, payload, hash, "spectra-pkg");
  await convexMutation("replicas:attachPortablePayload", { workId, payloadRef: stored.payloadRef, contentHash: hash, nativeFormat: "spectra-pkg" });
  return { truth: { url: null, bytes: payload.byteLength, hash, mediaType, payloadRef: stored.payloadRef, nativeFormat: "spectra-pkg" }, payload };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const workId = artifactId(z.string().min(1).parse(url.searchParams.get("artifactId")));
    // What the browser holds, and the most a card will draw, are both answered before any bytes are brought here.
    const held = request.headers.get("if-none-match");
    const atMost = Number(url.searchParams.get("atMost")) || 0;
    if (held || atMost) {
      const truth = await convexQuery<{ workId: Id<"spectraArtifacts">; prefer: "cloud"; withBase: false }, { hash: string; bytes: number } | null>("replicas:payloadForWork", { workId, prefer: "cloud", withBase: false });
      if (truth && held?.includes(`"${truth.hash}"`)) return new NextResponse(null, { status: 304, headers: { ETag: `"${truth.hash}"`, "Cache-Control": "private, no-cache" } });
      if (truth && atMost && truth.bytes > atMost) return NextResponse.json({ error: "NATIVE_FILE_LARGE" }, { status: 413 });
    }
    const artifactPromise = convexQuery<{ artifactId: Id<"spectraArtifacts"> }, ArtifactTruth>("spectraArtifacts:get", { artifactId: workId });
    const [artifact, retained] = await Promise.all([
      artifactPromise,
      ensurePortablePayload(workId, artifactPromise),
    ]);
    const extension = retained.truth.nativeFormat;
    const fileName = `${safeBaseName(artifact.title.replace(/\.[^.]+$/, ""))}.${extension}`;
    return new NextResponse(Buffer.from(retained.payload), { headers: { "Content-Type": retained.truth.mediaType || mediaTypes[extension] || "application/octet-stream", "Content-Length": String(retained.payload.byteLength), "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`, "X-Content-Type-Options": "nosniff", ETag: `"${retained.truth.hash}"`, "Cache-Control": "private, no-cache" } });
  } catch (error) {
    return NextResponse.json({ error: "NATIVE_DOWNLOAD_FAILED", message: error instanceof Error ? error.message : "The retained native file is unavailable." }, { status: 400 });
  }
}

async function handlePost(request: Request) {
  try {
    const input = materializeSchema.parse(await request.json());
    if (!input.mountId || !input.deviceId) {
      return NextResponse.json(
        {
          error: "BRIDGE_FOLDER_REQUIRED",
          message: "Choose a folder in Spectra before keeping a local copy.",
        },
        { status: 409 },
      );
    }
    const workId = artifactId(input.artifactId);
    const artifactPromise = input.fileName
      ? undefined
      : convexQuery<{ artifactId: Id<"spectraArtifacts"> }, ArtifactTruth>("spectraArtifacts:get", { artifactId: workId });
    const [artifact, mounts] = await Promise.all([
      artifactPromise ?? Promise.resolve(null),
      convexQuery<Record<string, never>, ActiveMount[]>("bridge:activeMounts", {}),
    ]);
    const mount = resolveRequestedMount(
      mounts,
      input.mountId,
      input.deviceId,
    );
    if (!mount) {
      return NextResponse.json(
        {
          error: "BRIDGE_FOLDER_UNAVAILABLE",
          message: "That folder is no longer available. Choose an active folder in Spectra and try again.",
        },
        { status: 409 },
      );
    }
    const retained = await ensurePortablePayload(workId, artifactPromise);
    const extension = retained.truth.nativeFormat;
    const requested = input.fileName
      ? safeBaseName(input.fileName.replace(/\.[^.]+$/, ""))
      : safeBaseName(artifact!.title.replace(/\.[^.]+$/, ""));
    const folders = (input.folderPath ?? []).map(safeBaseName).filter((name) => name !== "." && name !== "..");
    const relativePath = [...folders, `${requested}.${extension}`].join("/");
    const result = await convexMutation<
      { workId: Id<"spectraArtifacts">; mountId: Id<"bridgeMounts">; relativePath: string; payloadRef: string; contentHash: string; nativeFormat: string; fidelityMap: unknown },
      { state: "pending" | "existing"; replicaId: string; requestId: string | null }
    >("replicas:createLocalReplica", { workId, mountId: mount._id, relativePath, payloadRef: retained.truth.payloadRef, contentHash: retained.truth.hash, nativeFormat: extension, fidelityMap: {} });
    return NextResponse.json({ relativePath, ...result });
  } catch (error) {
    return NextResponse.json({ error: "NATIVE_MATERIALIZATION_FAILED", message: error instanceof Error ? error.message : "The file could not be saved to the selected Bridge folder." }, { status: 400 });
  }
}

export const POST = withStagedBody(handlePost);
