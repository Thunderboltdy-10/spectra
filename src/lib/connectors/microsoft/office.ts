import "server-only";

import type { Id } from "../../../../convex/_generated/dataModel";
import { contentProjection, mergeDocxProjections } from "@/app/api/spectra/lenses/docx/route";
import { mergeOfficeProjection, projectionFor, writeOffice } from "@/app/api/spectra/lenses/office/route";
import { resolveArtifactAssetBytes } from "@/features/spectra/lenses/asset-resolver-server";
import { writeDocx } from "@/features/spectra/lenses/docx-save";
import { DocxLensError, docxLens, sha256Payload, type DocxProjection, type DocxWriteOptions } from "@/features/spectra/lenses/docx-lens";
import { bindDocxProjectionSource, compactDocxProjectionForStorage, docxOperationsBetween } from "@/features/spectra/lenses/document-projection";
import { uploadNativePayload } from "@/features/spectra/lenses/native-payload-server";
import {
  bindPptxProjectionSource, pptxArtifactContent, pptxOperationsBetween, xlsxArtifactContent, xlsxOperationsBetween,
} from "@/features/spectra/lenses/office-content";
import { writeWithoutUnwritable } from "@/features/spectra/lenses/office-save";
import { pptxLens, type PptxProjection } from "@/features/spectra/lenses/pptx-lens";
import type { PptxOperation, XlsxOperation } from "@/features/spectra/lenses/projection-contracts";
import { xlsxLens, type XlsxProjection } from "@/features/spectra/lenses/xlsx-lens";
import { connectorGateway } from "../gateway";
import type { SpectraHead, SyncContext } from "../spectra-head";
import { conflictNote, hashOf } from "../sync-shared";
import { graphRemoteError, type DriveItem, type GraphClient, type OneDriveKind } from "./api";

/*
 * One sync of one Word, Excel or PowerPoint file in OneDrive
 * (docs/workspace/03-connections.md, "Office files"). The same reader and
 * writer Spectra for desktop uses: the file is opened, merged three ways
 * against the last version both sides agreed on, and Spectra's side is
 * written back into the same file, keeping everything Spectra doesn't edit.
 * The upload carries the version that was read (If-Match), so a save in Word
 * meanwhile starts the sync over instead of being overwritten.
 */

export type OfficeFormat = "docx" | "xlsx" | "pptx";
type Projection = DocxProjection | XlsxProjection | PptxProjection;
export type OfficeBase = { version: 1; kind: "onedrive"; format: OfficeFormat; title: string; projection: Projection };

export const FORMAT_OF: Record<OneDriveKind, OfficeFormat> = { onedrive_docx: "docx", onedrive_xlsx: "xlsx", onedrive_pptx: "pptx" };
export const BLUEPRINT_OF: Record<OfficeFormat, string> = { docx: "document", xlsx: "sheets", pptx: "presentation" };
const APP: Record<OfficeFormat, string> = { docx: "Word", xlsx: "Excel", pptx: "PowerPoint" };

const docxWriteOptions: DocxWriteOptions = {
  resolveAsset: async ({ assetId, mediaType }) => {
    const resolved = await resolveArtifactAssetBytes(assetId as Id<"artifactAssets">);
    if (resolved.mediaType.toLowerCase() !== mediaType)
      throw new DocxLensError("DOCX_UNSUPPORTED_EDIT", "The picture changed type since it was added.");
    return resolved.bytes;
  },
};

export async function openOffice(format: OfficeFormat, bytes: Uint8Array) {
  if (format === "docx") return docxLens.open(bytes, "strict-native");
  if (format === "xlsx") return xlsxLens.open(bytes);
  return pptxLens.open(bytes);
}

export const officeBaseHash = (base: OfficeBase) => hashOf({ format: base.format, projection: base.projection });

/**
 * A projection as the work's content. Pictures and slide media are read
 * from the file Spectra keeps for the work, so the projection names it.
 */
export function officeContent(format: OfficeFormat, projection: Projection, source?: { workId: string; hash: string }) {
  if (format === "docx") {
    const bound = source ? bindDocxProjectionSource(projection as DocxProjection, source.workId, source.hash) : projection as DocxProjection;
    return compactDocxProjectionForStorage(bound) as unknown as Record<string, unknown>;
  }
  if (format === "xlsx") return xlsxArtifactContent(projection as XlsxProjection) as unknown as Record<string, unknown>;
  const bound = source ? bindPptxProjectionSource(projection as PptxProjection, source.workId, source.hash) : projection as PptxProjection;
  return pptxArtifactContent(bound) as unknown as Record<string, unknown>;
}

function currentProjection(format: OfficeFormat, content: unknown, base: Projection): Projection {
  if (format === "docx") return contentProjection(content, base as DocxProjection);
  return projectionFor(content, base as XlsxProjection | PptxProjection, format === "xlsx") as Projection;
}

/** Three ways, the file's side winning a clash (its version kept, Spectra's in the work's history), as every connector does. */
function merge(format: OfficeFormat, base: Projection, current: Projection, external: Projection) {
  if (format === "docx") {
    const merged = mergeDocxProjections(base as DocxProjection, current as DocxProjection, external as DocxProjection, "word");
    return { projection: merged.projection as Projection, conflicts: merged.conflicts.length, spectraChanged: merged.spectraChanged.length > 0 };
  }
  const merged = mergeOfficeProjection(base as XlsxProjection | PptxProjection, current as XlsxProjection | PptxProjection,
    external as XlsxProjection | PptxProjection, format === "xlsx", "external");
  return { projection: merged.projection as Projection, conflicts: merged.conflicts.length, spectraChanged: merged.spectraChanged.length > 0 };
}

/** Writes `target` into the bytes that were read as `opened`; the bytes as they now are. */
async function writeInto(format: OfficeFormat, bytes: Uint8Array, opened: Awaited<ReturnType<typeof openOffice>>, target: Projection) {
  if (format === "docx") {
    const docx = opened as Awaited<ReturnType<typeof docxLens.open>>;
    const written = await writeDocx({
      payload: bytes, opened: docx, projection: target as DocxProjection,
      operations: docxOperationsBetween(docx.projection, target as DocxProjection), options: docxWriteOptions,
    });
    return { output: written.output, projection: written.next.projection as Projection, unwritten: written.unwritten.length };
  }
  const isSheet = format === "xlsx";
  const base = opened.projection as XlsxProjection | PptxProjection;
  const operations = isSheet
    ? xlsxOperationsBetween(base as XlsxProjection, target as XlsxProjection)
    : pptxOperationsBetween(base as PptxProjection, target as PptxProjection);
  const { result, unwritten } = await writeWithoutUnwritable<XlsxOperation | PptxOperation, Awaited<ReturnType<typeof writeOffice>>>(
    operations as Array<XlsxOperation | PptxOperation>,
    (chosen, aside) => writeOffice({
      isSheet, payload: bytes, opened: opened as Parameters<typeof writeOffice>[0]["opened"], base,
      projection: target as XlsxProjection | PptxProjection, operations: chosen, aside,
    }),
    (operation) => ({ regionId: "sheetId" in operation ? operation.sheetId : "slideId" in operation ? operation.slideId : "office:file", text: "" }),
  );
  return { output: result.output, projection: result.next.projection as Projection, unwritten: unwritten.length };
}

export type OfficeOutcome = { state: "unchanged" | "pulled" | "pushed" | "merged" };

export async function syncOneDriveOffice(
  context: SyncContext, job: { bindingId: string; generation: number }, client: GraphClient,
  head: SpectraHead, base: OfficeBase, file: DriveItem,
): Promise<OfficeOutcome> {
  const format = base.format;
  const final = context.binding.final === true;
  const bytes = await client.download(file.id).catch(graphRemoteError);
  const opened = await openOffice(format, bytes);
  const external = opened.projection as Projection;
  const current = currentProjection(format, head.value.content, base.projection);
  const merged = merge(format, base.projection, current, external);

  let finalBytes: Uint8Array = bytes;
  let finalProjection = external;
  let remote: DriveItem = file;
  let pushed = false;
  let unwritten = 0;
  if (merged.spectraChanged && !final && context.binding.push !== false) {
    const written = await writeInto(format, bytes, opened, merged.projection);
    if (await sha256Payload(written.output) !== await sha256Payload(bytes)) {
      remote = await client.upload(file.id, written.output, file.eTag).catch((error) =>
        String(error).includes("CONNECTOR_REMOTE_MOVED") ? Promise.reject(error) : graphRemoteError(error));
      finalBytes = written.output;
      finalProjection = written.projection;
      pushed = true;
    }
    unwritten = written.unwritten;
  }
  // Spectra keeps the file it last agreed on, so pictures and slide media show from it.
  const hash = await sha256Payload(finalBytes);
  await uploadNativePayload(context.work._id as Id<"spectraArtifacts">, finalBytes, hash, format);
  const content = officeContent(format, finalProjection, { workId: context.work._id, hash });
  const title = (remote.name ?? file.name ?? context.work.title).replace(/\.(docx|xlsx|pptx)$/i, "") || context.work.title;
  const change = await head.change({ ...head.value, content });
  const nextBase: OfficeBase = { version: 1, kind: "onedrive", format, title, projection: finalProjection };
  const pulled = change !== undefined;
  const note = conflictNote(merged.conflicts, APP[format], format === "xlsx" ? "cell" : format === "pptx" ? "slide" : "paragraph");
  const nextHash = officeBaseHash(nextBase);
  const committed = await connectorGateway<{ status: string }>("commit", {
    bindingId: job.bindingId,
    generation: job.generation,
    ...(nextHash !== context.binding.baseHash ? { base: JSON.stringify(nextBase), baseHash: nextHash } : {}),
    remoteVersion: remote.cTag ?? remote.eTag,
    ...(pushed ? { pushedVersion: remote.cTag ?? remote.eTag } : {}),
    externalTitle: remote.name ?? file.name,
    ...(remote.webUrl ? { externalUrl: remote.webUrl } : {}),
    ...(change ? { change } : {}),
    ...(note ? { note } : unwritten ? { note: `${unwritten === 1 ? "One change" : `${unwritten} changes`} couldn't go into the ${APP[format]} file and stayed in Spectra.` } : {}),
  });
  if (committed.status !== "committed") throw new Error("CONNECTOR_COMMIT_STALE");
  if (merged.conflicts) return { state: "merged" };
  return { state: pushed && pulled ? "merged" : pushed ? "pushed" : pulled ? "pulled" : "unchanged" };
}
