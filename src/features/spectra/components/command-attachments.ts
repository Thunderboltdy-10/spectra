/*
 * Files the user attaches to a message: read in the browser and turned into
 * something every AI can take, so a wrong file says why before sending and a
 * right one never fails later. What a file is comes from its bytes: a name or
 * the type the computer gives it is often missing or wrong.
 */

import { ascii, imageMime, isSvg, starts } from "../compute/files/image-kind";
import type { FileReading } from "../compute/files/read-file";
import { readOnDevice } from "../compute/files/read-on-device";

export type AttachmentHandling = "pdf" | "text" | "docx" | "xlsx" | "pptx" | "image";

export type CommandAttachment = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  handling: AttachmentHandling;
  data?: string;
  /** What a PDF or Office file says, read here so our server doesn't have to open it. */
  words?: FileReading;
  error?: string;
  /** Still being read: shown at once, sent once it is ready. */
  reading?: boolean;
  /** A PDF's pages as pictures, so its figures and scanned pages can be seen; or how an SVG looks. */
  pages?: CommandAttachment[];
  /** Set on a page: the PDF it is from. */
  pageOf?: string;
};

/** Files one message can carry, and what they may weigh together. */
export const MAX_ATTACHMENTS = 10;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
/** Files and page pictures together (`MAX_RUN_ATTACHMENTS`). */
const MAX_PARTS = 24;

const MB = 1024 * 1024;
const LIMIT_MB: Record<AttachmentHandling, number> = { pdf: 10, text: 2, docx: 8, xlsx: 12, pptx: 20, image: 25 };
const MIME: Record<Exclude<AttachmentHandling, "image">, string> = {
  pdf: "application/pdf",
  text: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const OFFICE: Record<string, "docx" | "xlsx" | "pptx"> = {
  docx: "docx", docm: "docx", dotx: "docx", xlsx: "xlsx", xlsm: "xlsx", pptx: "pptx", pptm: "pptx", ppsx: "pptx",
};
/** Pictures are sent no larger than this: past it they cost more and show no more. */
const IMAGE_SIDE = 2048;
const IMAGE_BYTES = 1.5 * MB;
/** PDFs up to this long are also shown page by page; a scan shows its first pages. */
const SHORT_PDF_PAGES = 8;
const SCANNED_PAGES = 10;
const DRAWING_SIDE = 1500;

const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

/** A file's words, in the encodings people's computers write, or null when it is not text. */
export function decodeText(bytes: Uint8Array) {
  if (starts(bytes, [0xff, 0xfe])) return new TextDecoder("utf-16le").decode(bytes).replace(/^﻿/, "");
  if (starts(bytes, [0xfe, 0xff])) return new TextDecoder("utf-16be").decode(bytes).replace(/^﻿/, "");
  const head = bytes.subarray(0, 16_384);
  if (head.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Older Windows programs write one byte a letter. Anything with many control codes is not writing.
    let control = 0;
    for (const value of head) if (value < 9 || (value > 13 && value < 32)) control += 1;
    return control > head.length / 200 ? null : new TextDecoder("windows-1252").decode(bytes);
  }
}

const dataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("It could not be read."));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(blob);
  });

/** A picture drawn again as a JPEG no larger than `IMAGE_SIDE`. */
async function redraw(source: CanvasImageSource, width: number, height: number, quality = 0.85) {
  const scale = Math.min(1, IMAGE_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("It could not be drawn.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("It could not be drawn.");
  return blob;
}

const SENT_AS_THEY_ARE = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

async function readImage(file: Blob, mime: string) {
  const bitmap = await createImageBitmap(new Blob([file], { type: mime })).catch(() => null);
  if (!bitmap) {
    if (SENT_AS_THEY_ARE.has(mime) && file.size <= 8 * MB) return { mime, blob: new Blob([file], { type: mime }) };
    throw new Error(mime === "image/heic" ? "This browser can't open HEIC photos. Save it as a JPEG first." : "This picture can't be opened here. Save it as a PNG or JPEG first.");
  }
  try {
    const small = Math.max(bitmap.width, bitmap.height) <= IMAGE_SIDE + 350;
    if (SENT_AS_THEY_ARE.has(mime) && file.size <= IMAGE_BYTES && small) return { mime, blob: new Blob([file], { type: mime }) };
    return { mime: "image/jpeg", blob: await redraw(bitmap, bitmap.width, bitmap.height) };
  } finally {
    bitmap.close();
  }
}

/** The pages worth seeing: every page of a short PDF, the first ones of a scan. */
async function readPdfPages(id: string, name: string, bytes: Uint8Array, words: FileReading | undefined): Promise<CommandAttachment[]> {
  const { loadPdfjs, pdfParts } = await import("@/lib/pdfjs");
  const pdfjs = await loadPdfjs();
  const document_ = await pdfjs.getDocument({ data: bytes, enableScripting: false, ...pdfParts(pdfjs.version) } as Parameters<typeof pdfjs.getDocument>[0]).promise;
  try {
    const total = document_.numPages;
    // A long one with words is read; a scan has next to none on its first pages.
    const early = words?.pages?.filter((page) => Number(page.label.slice(5)) <= 5) ?? [];
    if (total > SHORT_PDF_PAGES && early.reduce((sum, page) => sum + (page.endOffset ?? 0) - (page.startOffset ?? 0) - page.label.length, 0) > 200) return [];
    const pages: CommandAttachment[] = [];
    const count = total <= SHORT_PDF_PAGES ? total : Math.min(total, SCANNED_PAGES);
    for (let number = 1; number <= count; number += 1) {
      const page = await document_.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, 1500 / Math.max(base.width, base.height)) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const context = canvas.getContext("2d");
      if (!context) break;
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      const blob = await redraw(canvas, canvas.width, canvas.height, 0.75);
      pages.push({
        id: `${id}:${number}`,
        name: `${name}, page ${number}`,
        mimeType: "image/jpeg",
        size: blob.size,
        handling: "image",
        data: await dataUrl(blob),
        pageOf: id,
      });
    }
    return pages;
  } finally {
    await document_.cleanup().catch(() => undefined);
  }
}

/** An SVG as it looks. An `img` runs nothing in it and brings nothing from outside. */
async function readDrawing(id: string, name: string, bytes: Uint8Array): Promise<CommandAttachment[]> {
  const address = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/svg+xml" }));
  try {
    const drawing = new Image();
    drawing.src = address;
    await drawing.decode();
    // One that names no size of its own still has a shape.
    const [width, height] = [drawing.naturalWidth || 300, drawing.naturalHeight || 150];
    const scale = Math.min(8, DRAWING_SIDE / Math.max(width, height));
    const blob = await redraw(drawing, width * scale, height * scale);
    return [{ id: `${id}:1`, name: `${name}, drawn`, mimeType: "image/jpeg", size: blob.size, handling: "image", data: await dataUrl(blob), pageOf: id }];
  } finally {
    URL.revokeObjectURL(address);
  }
}

/** What each kind Spectra can't read should be turned into first. */
function refusal(extension: string, type: string) {
  if (["doc", "odt", "rtf", "pages"].includes(extension)) return "Save it as a Word document (.docx) or PDF first.";
  if (["xls", "ods", "numbers"].includes(extension)) return "Save it as an Excel workbook (.xlsx) first.";
  if (["ppt", "odp", "key"].includes(extension)) return "Save it as a PowerPoint (.pptx) or PDF first.";
  if (["zip", "rar", "7z", "gz", "tar"].includes(extension)) return "Attach the files inside it instead.";
  if (type.startsWith("video/") || type.startsWith("audio/")) return "Spectra can't watch or listen to files yet.";
  return "Spectra can't read this kind of file. Use a PDF, Office file, picture or text.";
}

const OLD_FORMATS = new Set(["doc", "odt", "rtf", "pages", "xls", "ods", "numbers", "ppt", "odp", "key"]);

/** The chip a file shows as while it is read. */
export function attachmentBeingRead(file: File): CommandAttachment {
  return {
    id: crypto.randomUUID(),
    name: file.name || "file",
    mimeType: file.type || "application/octet-stream",
    size: file.size,
    handling: file.type.startsWith("image/") ? "image" : "text",
    reading: true,
  };
}

/** Read one file into an attachment, or an attachment that says why it can't be sent. */
export async function readCommandAttachment(file: File, id: string = crypto.randomUUID()): Promise<CommandAttachment> {
  const extension = extensionOf(file.name);
  const base = { id, name: file.name || "file", mimeType: file.type || "application/octet-stream", size: file.size, handling: "text" as AttachmentHandling };
  const tooLarge = (handling: AttachmentHandling) => file.size > LIMIT_MB[handling] * MB;
  const limited = (handling: AttachmentHandling): CommandAttachment => ({ ...base, handling, error: `Too large: ${LIMIT_MB[handling]} MB at most.` });
  try {
    if (!file.size) return { ...base, error: "This file is empty." };
    if (file.size > 30 * MB) return { ...base, error: "Too large to attach." };
    const bytes = new Uint8Array(await file.arrayBuffer());

    const picture = imageMime(bytes) ?? (extension === "svg" || file.type === "image/svg+xml" ? null : file.type.startsWith("image/") ? file.type : null);
    if (picture) {
      if (tooLarge("image")) return limited("image");
      const read = await readImage(file, picture);
      return { ...base, handling: "image", mimeType: read.mime, size: read.blob.size, data: await dataUrl(read.blob) };
    }
    if (ascii(bytes, 0, 1024).includes("%PDF-")) {
      if (tooLarge("pdf")) return limited("pdf");
      const data = await dataUrl(new Blob([bytes], { type: MIME.pdf }));
      const words = await readOnDevice("pdf", bytes.slice());
      // A page that can't be drawn leaves the words.
      const pages = await readPdfPages(id, base.name, bytes, words).catch(() => []);
      return { ...base, handling: "pdf", mimeType: MIME.pdf, data, ...(words ? { words } : {}), ...(pages.length ? { pages } : {}) };
    }
    const office = OFFICE[extension];
    if (office && starts(bytes, [0x50, 0x4b])) {
      if (tooLarge(office)) return limited(office);
      const words = await readOnDevice(office, bytes);
      return { ...base, handling: office, mimeType: MIME[office], data: await dataUrl(new Blob([bytes], { type: MIME[office] })), ...(words ? { words } : {}) };
    }
    if (!OLD_FORMATS.has(extension)) {
      const words = decodeText(bytes);
      if (words !== null) {
        if (tooLarge("text")) return limited("text");
        const data = words.replace(/\u0000/g, "");
        if (!data.trim()) return { ...base, error: "This file is empty." };
        // One that can't be drawn is still its words.
        const pages = isSvg(bytes) ? await readDrawing(id, base.name, bytes).catch(() => []) : [];
        return { ...base, handling: "text", mimeType: MIME.text, size: new Blob([data]).size, data, ...(pages.length ? { pages } : {}) };
      }
    }
    return { ...base, error: refusal(extension, file.type) };
  } catch (error) {
    return { ...base, error: error instanceof Error && error.message ? error.message : "It could not be read." };
  }
}

/**
 * Adds files to a message: each shows at once and is read behind its chip.
 * Past the limit the rest say so instead of going missing.
 */
export function addAttachments(files: File[], current: CommandAttachment[], update: (change: (list: CommandAttachment[]) => CommandAttachment[]) => void) {
  const room = Math.max(0, MAX_ATTACHMENTS - current.filter((item) => !item.error).length);
  const placed = files.map((file, index) => ({
    file,
    chip: index < room ? attachmentBeingRead(file) : { ...attachmentBeingRead(file), reading: false, error: `A message carries ${MAX_ATTACHMENTS} files at most.` },
  }));
  update((list) => [...list, ...placed.map(({ chip }) => chip)]);
  return Promise.all(
    placed.map(async ({ file, chip }) => {
      if (chip.error) return;
      const read = await readCommandAttachment(file, chip.id);
      update((list) => {
        const others = list.reduce((sum, item) => (item.id === chip.id || item.error ? sum : sum + (item.data?.length ?? 0)), 0);
        const full = !read.error && others + (read.data?.length ?? 0) > MAX_TOTAL_BYTES * 1.37;
        return list.map((item) => (item.id === chip.id ? (full ? { ...read, data: undefined, pages: undefined, error: "Too large with the other files." } : read) : item));
      });
    }),
  );
}

/** What a message sends: each file that could be read, then the pages that show what is in the PDFs. */
export function attachmentsToSend(attachments: CommandAttachment[]): CommandAttachment[] {
  const files = attachments.filter((attachment) => !attachment.error && !attachment.reading && attachment.data !== undefined);
  const withPages = files.filter((file) => file.pages?.length);
  const each = withPages.length ? Math.floor(Math.max(0, MAX_PARTS - files.length) / withPages.length) : 0;
  const pages = withPages.flatMap((file) => file.pages!.slice(0, each));
  return [...files, ...pages].map(({ pages: _pages, reading: _reading, error: _error, ...sent }) => sent);
}

/** The words of a message that is only files. */
export const wordsForFiles = (attachments: CommandAttachment[]) => (attachments.length > 1 ? "Look at these." : "Look at this.");
