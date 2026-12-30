import { prepareAttachments } from "@/features/spectra/compute/files/attachment-preprocessor";
import { attachmentBytesAsInput, attachmentInputBytes, attachmentSha256 } from "@/features/spectra/compute/files/attachment-retention";
import type { AttachmentInput, PreparedAttachment } from "./contract";
import { act, mutate, query } from "./io";

/*
 * Files sent to a run are stored as that attempt's run attachments, so any
 * worker can read them: the request's own files, and files sent later with a
 * message that joins the run (a steer), and files a step of the run made.
 * Both are marked, so they are never read again as the request's own.
 */

/** Files stored at the same time. */
const AT_ONCE = 4;

type KeptFiles = {
  ids: string[];
  /** The files that were stored, as the run reads them. */
  stored: PreparedAttachment[];
  failed: Array<{ name: string; reason: string }>;
};

/** Stores the files of a message. One that cannot be stored leaves the others. */
export async function persistRunAttachments(
  runId: string,
  executionId: string,
  input: AttachmentInput[] | undefined,
  prepared: PreparedAttachment[],
  options: { steer?: boolean; made?: boolean } = {},
): Promise<KeptFiles> {
  const rows = Array.isArray(input) ? input : [];
  const results = new Array<{ id: string } | { reason: string }>(rows.length);
  let next = 0;
  const work = async () => {
    for (let index = next++; index < rows.length; index = next++) {
      try {
        results[index] = { id: await storeFile(runId, executionId, rows[index]!, prepared[index], options) };
      } catch (error) {
        results[index] = { reason: error instanceof Error ? error.message.slice(0, 200) : "It could not be stored." };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, rows.length) }, work));
  const kept: KeptFiles = { ids: [], stored: [], failed: [] };
  results.forEach((result, index) => {
    const file = prepared[index];
    if ("id" in result) {
      kept.ids.push(result.id);
      if (file) kept.stored.push(file);
    } else if (!file?.pageOf) kept.failed.push({ name: file?.name ?? rows[index]!.name ?? "attachment", reason: result.reason });
  });
  return kept;
}

async function storeFile(
  runId: string,
  executionId: string,
  row: AttachmentInput,
  preparedRow: PreparedAttachment | undefined,
  options: { steer?: boolean; made?: boolean },
) {
  if (!preparedRow || !row.handling) throw new Error("ATTACHMENT_SERIALIZATION_INVALID");
  const bytes = attachmentInputBytes(row);
  const beginning = await mutate<
    Record<string, unknown>,
    { runAttachmentId: string; reused: boolean; uploadReceipt?: string; uploadUrl?: string }
  >("spectraRuns:beginRunAttachmentUpload", {
    runId,
    executionId,
    originalFileId: preparedRow.id ?? row.assetId ?? row.importId ?? `file:${preparedRow.name}:${bytes.byteLength}`,
    name: preparedRow.name,
    mimeType: storedMime(preparedRow),
    size: bytes.byteLength,
    handling: row.handling,
    sha256: attachmentSha256(bytes),
    sourceMap: preparedRow.words?.pages ?? preparedRow.sourceMap,
    ...(preparedRow.words ? { extractedText: preparedRow.words.text } : {}),
    ...(preparedRow.words?.pageCount === undefined ? {} : { pageCount: preparedRow.words.pageCount }),
    provenance: {
      ...preparedRow.provenance,
      ...(row.sourceRef ? { sourceRef: row.sourceRef } : {}),
      ...(preparedRow.pageOf ? { pageOf: preparedRow.pageOf } : {}),
      ...(options.steer ? { steer: true } : {}),
      ...(options.made ? { made: true } : {}),
      ...(preparedRow.words?.total === undefined ? {} : { characters: preparedRow.words.total }),
    },
    blobs: true,
  });
  if (beginning.reused) return beginning.runAttachmentId;
  if (!beginning.uploadUrl || !beginning.uploadReceipt) throw new Error("ATTACHMENT_UPLOAD_INTENT_MISSING");
  const uploaded = await fetch(beginning.uploadUrl, {
    method: "POST",
    headers: { "Content-Type": storedMime(preparedRow), "Content-Length": String(bytes.byteLength) },
    body: bytes,
  });
  if (!uploaded.ok) throw new Error("ATTACHMENT_STORAGE_UPLOAD_FAILED");
  // Convex storage answers with a storageId, the blob Worker with a receipt.
  const payload = (await uploaded.json()) as { storageId?: string; receipt?: string };
  if (!payload.storageId && !payload.receipt) throw new Error("ATTACHMENT_STORAGE_ID_MISSING");
  const stored = await act<
    { runAttachmentId: string; storageId?: string; receipt?: string; uploadReceipt: string },
    { status?: string; errorCode?: string }
  >("artifactIntakeActions:verifyUploadedRunAttachment", {
    runAttachmentId: beginning.runAttachmentId,
    ...(payload.receipt ? { receipt: payload.receipt } : { storageId: payload.storageId }),
    uploadReceipt: beginning.uploadReceipt,
  });
  if (stored.status !== "active") throw new Error(stored.errorCode ?? "ATTACHMENT_UPLOAD_INTEGRITY_FAILED");
  return beginning.runAttachmentId;
}

/**
 * The type a file is stored under, from what it was read as: the one the
 * browser gave it is often missing, and storage checks the bytes against it.
 */
function storedMime(file: PreparedAttachment) {
  switch (file.handling) {
    case "text": return "text/plain";
    case "pdf": return "application/pdf";
    case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "pptx": return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    default: return file.mimeType;
  }
}

/**
 * Reads stored files back as prepared attachments: the request's own files,
 * or only the given ones (files a steer brought).
 */
export async function loadRunAttachments(runId: string, executionId: string, runAttachmentIds?: string[]) {
  if (runAttachmentIds && !runAttachmentIds.length) return [];
  const rows = await query<
    { runId: string; executionId: string; runAttachmentIds?: string[] },
    StoredAttachment[]
  >("spectraRuns:listRunAttachments", { runId, executionId, ...(runAttachmentIds ? { runAttachmentIds } : {}) });
  return rows.length ? prepareStoredAttachments(rows) : [];
}

export type StoredAttachment = {
  runAttachmentId: string;
  originalFileId?: string;
  name: string;
  mimeType: string;
  size: number;
  handling: PreparedAttachment["handling"];
  sourceMap?: PreparedAttachment["sourceMap"];
  provenance?: PreparedAttachment["provenance"] & { pageOf?: string; characters?: number };
  /** Its words as they were read when it came, so it isn't opened again for them. */
  extractedText?: string;
  pageCount?: number;
  url: string | null;
};

/** Stored files read back and prepared for the model. */
export async function prepareStoredAttachments(rows: StoredAttachment[], options: { whole?: boolean } = {}) {
  const raw = await Promise.all(
    rows.map(async (row) => {
      if (!row.url) throw new Error("ATTACHMENT_STORAGE_URL_EXPIRED");
      const response = await fetch(row.url);
      if (!response.ok) throw new Error("ATTACHMENT_STORAGE_READ_FAILED");
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {
        row,
        input: {
          ...attachmentBytesAsInput(bytes, {
            id: row.originalFileId ?? row.runAttachmentId,
            name: row.name,
            mimeType: row.mimeType,
            handling: row.handling,
          }),
          ...(row.provenance?.pageOf ? { pageOf: row.provenance.pageOf } : {}),
          ...(row.extractedText === undefined ? {} : { words: { text: row.extractedText, total: row.provenance?.characters, pageCount: row.pageCount, pages: row.handling === "pdf" ? row.sourceMap : undefined } }),
        },
      };
    }),
  );
  const prepared = await prepareAttachments(raw.map(({ input }) => input), options);
  return prepared.map((attachment, index) => ({
    ...attachment,
    id: raw[index]!.row.originalFileId ?? raw[index]!.row.runAttachmentId,
    sourceMap: raw[index]!.row.sourceMap ?? attachment.sourceMap,
    provenance: raw[index]!.row.provenance ?? attachment.provenance,
  }));
}
