import { loadPdfjs, pdfParts } from "@/lib/pdfjs";
import { replaceElements } from "../../../../../shared/markup";
import { enforcePdfInput, OFFICE_ARCHIVE_LIMITS, readBoundedArchive } from "../../../../../shared/parser-limits";

/*
 * The words of a PDF, Word, Excel or PowerPoint file. Whoever sends a file
 * reads it on their own device (read-on-device.ts); a file that reaches the
 * server without one is read in a process of its own (read-apart.ts). Both run
 * exactly this, so what the AI is told does not depend on where it was read.
 */

export type ReadableKind = "pdf" | "docx" | "xlsx" | "pptx";

export type SourcePlace = {
  kind: "page" | "slide" | "sheet" | "range" | "section";
  label: string;
  startOffset?: number;
  endOffset?: number;
};

export type FileReading = {
  text: string;
  /** Characters in the whole file, when all of it was gone through. */
  total?: number;
  pageCount?: number;
  /** A PDF's pages that have words, by where each begins in `text`. */
  pages?: SourcePlace[];
};

export const READABLE_KINDS = new Set<string>(["pdf", "docx", "xlsx", "pptx"] satisfies ReadableKind[]);

/** Text of one file that goes with a message, and the most of one read_attachment pages through. */
export const MESSAGE_CHARS: Record<ReadableKind, number> = { pdf: 60_000, docx: 40_000, xlsx: 60_000, pptx: 60_000 };
export const WHOLE_FILE_CHARS = 1_000_000;

/** A few KB of PDF can claim a million empty pages: reading stops here, as it does at the character limit. */
const PDF_PAGES_READ = 3_000;
const PDF_READ_MS = 30_000;

async function pdfWords(bytes: Uint8Array, most: number): Promise<FileReading> {
  enforcePdfInput(bytes);
  const pdfjs = await loadPdfjs();
  const options = { data: bytes, enableScripting: false, ...pdfParts(pdfjs.version) };
  const document = await pdfjs.getDocument(options as Parameters<typeof pdfjs.getDocument>[0]).promise;
  const kept: string[] = [];
  const pages: SourcePlace[] = [];
  let characters = 0;
  let gone = 0;
  let cut = false;
  const began = performance.now();
  try {
    for (let number = 1; number <= Math.min(document.numPages, PDF_PAGES_READ) && characters < most && performance.now() - began < PDF_READ_MS; number += 1) {
      const page = await document.getPage(number);
      gone = number;
      const words = (await page.getTextContent()).items
        .flatMap((item) => ("str" in item && typeof item.str === "string" ? [item.str] : []))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      page.cleanup();
      if (!words) continue;
      const labelled = `Page ${number}\n${words}`;
      const startOffset = characters + (kept.length ? 2 : 0);
      const part = labelled.slice(0, Math.max(0, most - startOffset));
      cut ||= part.length < labelled.length;
      if (!part) break;
      kept.push(part);
      characters = startOffset + part.length;
      pages.push({ kind: "page", label: `Page ${number}`, startOffset, endOffset: characters });
    }
    const text = kept.join("\n\n");
    return { text, pageCount: document.numPages, pages, ...(cut || gone < document.numPages ? {} : { total: text.length }) };
  } finally {
    await document.loadingTask.destroy().catch(() => undefined);
  }
}

async function docxWords(bytes: Uint8Array, most: number): Promise<FileReading> {
  const checked = await readBoundedArchive(bytes, OFFICE_ARCHIVE_LIMITS);
  const mammoth = await import("mammoth");
  // Its Node build opens a Buffer and has no arrayBuffer option; its browser build is the other way round.
  const input = typeof Buffer === "undefined" || typeof window !== "undefined" || typeof WorkerGlobalScope !== "undefined"
    ? { arrayBuffer: checked.bytes.slice().buffer as ArrayBuffer }
    : { buffer: Buffer.from(checked.bytes) };
  const full = (await mammoth.extractRawText(input as { buffer: Buffer })).value.replace(/\u0000/g, "");
  return { text: full.slice(0, most), total: full.length };
}

async function xlsxWords(bytes: Uint8Array, most: number): Promise<string> {
  const checked = await readBoundedArchive(bytes, OFFICE_ARCHIVE_LIMITS);
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(checked.bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const sections: string[] = [];
  let characters = 0;
  workbook.eachSheet((sheet) => {
    if (characters >= most) return;
    const rows: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (characters >= most) return;
      const values: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell) => values.push(cell.text.replace(/\u0000/g, "").trim()));
      const line = values.join("\t").replace(/(?<!\t)\t+$/, "");
      if (line.trim()) {
        rows.push(line);
        characters += line.length + 1;
      }
    });
    sections.push(`Worksheet: ${sheet.name}\n${rows.join("\n")}`.slice(0, most));
  });
  return sections.join("\n\n").slice(0, most);
}

function plainXmlText(value: string) {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d{1,7});/g, (match, code: string) => (Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : match))
    .replace(/&amp;/g, "&");
}

async function pptxWords(bytes: Uint8Array, most: number): Promise<string> {
  const parts = (await readBoundedArchive(bytes, OFFICE_ARCHIVE_LIMITS)).entries;
  const decoder = new TextDecoder();
  const number = (name: string) => Number(name.match(/(\d+)\.xml$/)?.[1] ?? 0);
  const notes = (name: string) => (name.includes("notesSlides") ? 1 : 0);
  const names = Object.keys(parts)
    .filter((name) => /^ppt\/(?:slides|notesSlides)\/[^/]+\.xml$/i.test(name))
    .sort((left, right) => notes(left) - notes(right) || number(left) - number(right));
  const sections: string[] = [];
  let characters = 0;
  for (const name of names) {
    if (characters >= most) break;
    const runs: string[] = [];
    replaceElements(decoder.decode(parts[name]), ["a:t"], (_attributes, words) => {
      runs.push(plainXmlText(words));
      return "";
    });
    const text = runs.join(" ").replace(/\s+/g, " ").trim();
    if (!text) continue;
    const section = `${notes(name) ? "Speaker notes" : "Slide"} ${number(name)}\n${text}`;
    sections.push(section);
    characters += section.length;
  }
  return sections.join("\n\n").slice(0, most);
}

export async function readFile(kind: ReadableKind, bytes: Uint8Array, most: number): Promise<FileReading> {
  if (kind === "pdf") return pdfWords(bytes, most);
  if (kind === "docx") return docxWords(bytes, most);
  // One character past the most tells a complete file from a cut one.
  const words = await (kind === "xlsx" ? xlsxWords : pptxWords)(bytes, most + 1);
  return { text: words.slice(0, most), ...(words.length > most ? {} : { total: words.length }) };
}
