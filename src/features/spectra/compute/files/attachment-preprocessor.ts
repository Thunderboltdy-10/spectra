export type AttachmentInput = {
  id?: string;
  assetId?: string;
  importId?: string;
  sourceRef?: string;
  name?: string;
  mimeType?: string;
  size?: number;
  handling?: "pdf" | "text" | "docx" | "xlsx" | "pptx" | "image";
  data?: string;
  /** A page of a PDF as a picture: the id of that PDF. */
  pageOf?: string;
  /** Its words, read on the device it was sent from. */
  words?: FileReading;
};

import { decodeBase64DataUrl } from "../../../../../shared/parser-limits";
import { readApart } from "./read-apart";
import { MESSAGE_CHARS, READABLE_KINDS, WHOLE_FILE_CHARS, type FileReading, type ReadableKind } from "./read-file";

export type PreparedAttachment = {
  id?: string;
  /** A page of a PDF as a picture: the id of that PDF. */
  pageOf?: string;
  name: string;
  mimeType: string;
  size: number;
  handling: "pdf" | "text" | "docx" | "xlsx" | "pptx" | "image";
  data?: string;
  extractedText?: string;
  /** All that was read of it, before the files of one message share their room. */
  words?: FileReading;
  pageCount?: number;
  sourceMap?: Array<{
    kind: "page" | "slide" | "sheet" | "range" | "section";
    label: string;
    startOffset?: number;
    endOffset?: number;
  }>;
  warnings?: Array<{ code: string; message: string }>;
  provenance?: {
    source: "user_upload" | "integration" | "linked_work" | "research";
    originalFileId: string;
    originalName: string;
    originalMimeType: string;
    originalBytes: number;
    preparedAt: string;
    extractor: string;
  };
};

export function attachmentBuffer(data: string, name: string, maxBytes = 25_000_000) {
  return decodeBase64DataUrl(data, name, maxBytes);
}

/** Words that came with a file, as this server may take them: their sender's own, so only their shape and length are looked at. */
function readingOf(value: unknown, most: number): FileReading | null {
  const said = value as Partial<FileReading> | undefined;
  if (!said || typeof said !== "object" || typeof said.text !== "string") return null;
  const whole = (number: unknown) => (Number.isSafeInteger(number) && (number as number) >= 0 ? (number as number) : undefined);
  const text = said.text.replace(/\u0000/g, "").slice(0, most);
  const pages = (Array.isArray(said.pages) ? said.pages : []).slice(0, 3_000).flatMap((page) => {
    const [startOffset, endOffset] = [whole(page?.startOffset), whole(page?.endOffset)];
    return typeof page?.label === "string" && startOffset !== undefined && endOffset !== undefined ? [{ kind: "page" as const, label: page.label.slice(0, 40), startOffset, endOffset }] : [];
  });
  const total = whole(said.total);
  const pageCount = whole(said.pageCount);
  return { text, ...(total === undefined ? {} : { total }), ...(pageCount === undefined ? {} : { pageCount }), ...(pages.length ? { pages } : {}) };
}

/** Files of one message, with the page pictures of its PDFs. */
const MAX_FILES = 24;
/** All attachments of one request share this much extracted text. */
const EXTRACTED_TEXT_BUDGET = 80_000;
const count = (value: number) => value.toLocaleString("en-US");

/** Megabytes of one file, by its kind. */
const LARGEST: Record<ReadableKind, number> = { pdf: 10, docx: 8, xlsx: 12, pptx: 20 };

type Extraction = {
  attachment: PreparedAttachment;
  /** Full extracted length, or undefined when the extractor stopped early. */
  totalCharacters?: number;
  stoppedEarly: boolean;
};

/**
 * Share the budget so every file is read: files shorter than an equal share
 * keep all their text and the rest is split among the longer ones. A long
 * first file can no longer leave a later file with nothing.
 */
function allocateExtractedText(extractions: Extraction[], budget: number) {
  const texts = extractions.filter((entry) => entry.attachment.extractedText);
  const allowance = new Map<Extraction, number>();
  let remaining = budget;
  const bySize = [...texts].sort(
    (left, right) =>
      left.attachment.extractedText!.length - right.attachment.extractedText!.length,
  );
  bySize.forEach((entry, index) => {
    const share = Math.floor(remaining / (bySize.length - index));
    const granted = Math.min(entry.attachment.extractedText!.length, share);
    allowance.set(entry, granted);
    remaining -= granted;
  });
  return allowance;
}

function truncationWarning(entry: Extraction, retained: number) {
  const { attachment, totalCharacters, stoppedEarly } = entry;
  if (attachment.handling === "pdf")
    return `Text was read from ${attachment.sourceMap?.length ?? 0} of ${attachment.pageCount ?? "?"} pages (${count(retained)} characters). The whole original PDF is still attached; extracted citations cover only the pages read.`;
  return stoppedEarly || totalCharacters === undefined
    ? `Only the first ${count(retained)} characters were read; the rest of the file was not.`
    : `Only the first ${count(retained)} of ${count(totalCharacters)} characters were read; the rest of the file was not.`;
}

/**
 * `whole`: a file opened again by itself (read_attachment), which pages
 * through its words, so far more of them are read than a message carries.
 */
export async function prepareAttachments(
  input: AttachmentInput[] | undefined,
  options: { whole?: boolean } = {},
): Promise<PreparedAttachment[]> {
  const textCap = options.whole ? WHOLE_FILE_CHARS : 40_000;
  const rows = Array.isArray(input) ? input.slice(0, MAX_FILES) : [];
  const extractions: Extraction[] = [];
  for (const row of rows) {
    const name =
      typeof row.name === "string"
        ? row.name.replace(/[\u0000-\u001f]/g, "").slice(0, 180)
        : "attachment";
    const mimeType =
      typeof row.mimeType === "string"
        ? row.mimeType.slice(0, 120)
        : "application/octet-stream";
    const size = Number.isFinite(row.size) ? (row.size as number) : 0;
    if (row.handling === "image") {
      if (
        !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mimeType) ||
        size > 8 * 1024 * 1024 ||
        typeof row.data !== "string" ||
        !row.data.startsWith(`data:${mimeType};base64,`)
      )
        throw new Error(`Invalid image attachment: ${name}`);
      extractions.push({
        attachment: { name, mimeType, size, handling: "image", data: row.data, ...(typeof row.pageOf === "string" ? { pageOf: row.pageOf.slice(0, 200) } : {}) },
        stoppedEarly: false,
      });
      continue;
    }
    if (row.handling === "text") {
      if (size > 2 * 1024 * 1024 || typeof row.data !== "string") throw new Error(`Invalid text attachment: ${name}`);
      const full = row.data.replace(/\u0000/g, "");
      extractions.push({
        attachment: { name, mimeType, size, handling: "text", extractedText: full.slice(0, textCap) },
        totalCharacters: full.length,
        stoppedEarly: false,
      });
      continue;
    }
    if (row.handling && READABLE_KINDS.has(row.handling)) {
      const kind = row.handling as ReadableKind;
      const most = options.whole ? WHOLE_FILE_CHARS : MESSAGE_CHARS[kind];
      const bytes = LARGEST[kind] * 1024 * 1024;
      if (size > bytes || typeof row.data !== "string" || (kind === "pdf" && !row.data.startsWith("data:application/pdf;base64,")))
        throw new Error(`Invalid ${kind.toUpperCase()} attachment: ${name}`);
      const given = readingOf(row.words, most);
      // Read in full, only words that are all of the file will do.
      const enough = given && (!options.whole || given.total === given.text.length);
      const read = enough ? given : await readApart(kind, attachmentBuffer(row.data, name, bytes), most);
      extractions.push({
        attachment: {
          name, mimeType: kind === "pdf" ? "application/pdf" : mimeType, size, handling: kind, data: row.data, extractedText: read.text, words: read,
          ...(read.pageCount === undefined ? {} : { pageCount: read.pageCount }),
          ...(kind === "pdf" ? { sourceMap: read.pages ?? [] } : {}),
        },
        totalCharacters: read.total,
        stoppedEarly: read.total === undefined,
      });
      continue;
    }
    throw new Error(`Unsupported attachment type: ${name}`);
  }
  const allowance = allocateExtractedText(extractions, options.whole ? WHOLE_FILE_CHARS : EXTRACTED_TEXT_BUDGET);
  const prepared = extractions.map((entry): PreparedAttachment => {
    const { attachment } = entry;
    if (!attachment.extractedText) return attachment;
    const extractedText = attachment.extractedText.slice(0, allowance.get(entry) ?? 0);
    const sourceMap = attachment.sourceMap
      ?.filter((location) => (location.startOffset ?? 0) < extractedText.length)
      .map((location) =>
        location.endOffset !== undefined && location.endOffset > extractedText.length
          ? { ...location, endOffset: extractedText.length }
          : location,
      );
    const next = { ...attachment, extractedText, ...(sourceMap ? { sourceMap } : {}) };
    const cut =
      entry.stoppedEarly ||
      (entry.totalCharacters !== undefined && extractedText.length < entry.totalCharacters);
    return cut
      ? {
          ...next,
          warnings: [{
            code: "extraction_truncated",
            message: truncationWarning({ ...entry, attachment: next }, extractedText.length),
          }],
        }
      : next;
  });
  const preparedAt = new Date().toISOString();
  return prepared.map((attachment, index) => {
    const sourceMap = attachment.sourceMap ?? (() => {
      if (attachment.pageCount) return Array.from({ length: attachment.pageCount }, (_, pageIndex) => ({ kind: "page" as const, label: `Page ${pageIndex + 1}` }));
      if (attachment.handling === "pptx") return attachment.extractedText?.split(/\n\n(?=(?:Slide|Speaker notes) \d+)/).map((section) => ({ kind: "slide" as const, label: section.split("\n", 1)[0] || "Slide" })) ?? [];
      if (attachment.handling === "xlsx") return attachment.extractedText?.split(/\n\n(?=Worksheet: )/).map((section) => ({ kind: "sheet" as const, label: section.split("\n", 1)[0]?.replace(/^Worksheet:\s*/, "") || "Worksheet" })) ?? [];
      if (attachment.handling === "docx") return [{ kind: "section" as const, label: "Document body" }];
      return [];
    })();
    const originalFileId =
      rows[index]?.assetId ??
      rows[index]?.importId ??
      rows[index]?.id ??
      `file:${attachment.name}:${attachment.size}`;
    return {
      ...attachment,
      id: originalFileId,
      sourceMap,
      warnings: attachment.warnings ?? (
        attachment.handling === "pdf" && !attachment.extractedText
          ? [{ code: "ocr_not_performed", message: "No extractable PDF text was found. Spectra retains the original for native visual understanding and does not claim OCR." }]
          : []),
      provenance: {
        source: "user_upload" as const,
        originalFileId,
        originalName: attachment.name,
        originalMimeType: attachment.mimeType,
        originalBytes: attachment.size,
        preparedAt,
        extractor: `spectra/${attachment.handling}`,
      },
    };
  });
}

const HANDLINGS = new Set(["text", "image", ...READABLE_KINDS]);

/** A file of a message that could not be read, and why. */
export type UnreadFile = { name: string; size: number; handling: PreparedAttachment["handling"]; reason: string };

/**
 * The files of one message, with any that cannot be read set aside rather than
 * failing the message: the words still go, the thread still stands, and the
 * reply can say which file it could not open (SHELL.md, "Attachments").
 */
export async function prepareAttachmentsKeepingFailures(
  input: AttachmentInput[] | undefined,
): Promise<{ prepared: PreparedAttachment[]; kept: AttachmentInput[]; failed: UnreadFile[] }> {
  const rows = Array.isArray(input) ? input.slice(0, MAX_FILES) : [];
  try {
    return { prepared: await prepareAttachments(rows), kept: rows, failed: [] };
  } catch {
    const kept: AttachmentInput[] = [];
    const failed: UnreadFile[] = [];
    for (const row of rows) {
      try {
        await prepareAttachments([row]);
        kept.push(row);
      } catch (error) {
        // A page picture is an extra: its PDF still goes without it.
        if (row.pageOf) continue;
        failed.push({
          name: typeof row.name === "string" ? row.name.slice(0, 180) : "attachment",
          size: Number.isFinite(row.size) ? (row.size as number) : 0,
          handling: row.handling && HANDLINGS.has(row.handling) ? row.handling : "text",
          reason: error instanceof Error ? error.message.slice(0, 200) : "It could not be read.",
        });
      }
    }
    return { prepared: kept.length ? await prepareAttachments(kept) : [], kept, failed };
  }
}
