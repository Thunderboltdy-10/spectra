"use client";

import { getArtifactAssets, getSpectraArtifact, type SpectraArtifact } from "../data/api";
import { requestSpectra } from "../data/request";
import { documentChartOf, documentChartSvg } from "../lenses/document-chart";
import type { DocumentJsonNode } from "../lenses/document-projection";
import { exportFileNames, exportPlan, OFFICE_EXTENSION, type ExportFormat, type ExportKind, type ExportPacking, type ExportWork } from "./export-plan";
import { printerOf } from "./printers";

/*
 * The writers behind "Export" in the Library. Each work is read once, then
 * written with the same writers its own studio uses for Word, PowerPoint and
 * Excel. A PDF is laid out here: documents as text pages, decks as their
 * drawn slides, workbooks as tables. Everything runs in the browser.
 */

type Json = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Json[] };
type Loaded = { work: ExportWork; artifact: SpectraArtifact };
/** `notes`: what the file leaves out, said to the person (a sheet longer than a PDF holds). */
export type ExportResult = { name: string; blob: Blob; count: number; notes?: string[] };

/** Rows of a sheet a PDF holds; the rest stay in the sheet and the PDF says so. */
export const PDF_SHEET_ROWS = 20_000;
/** Columns side by side on one A4 page; wider sheets print in bands, each with every row. */
export const PDF_SHEET_COLUMNS = 7;

const A4: [number, number] = [595.28, 841.89];
const MARGIN = 56;

const OFFICE_TYPES: Record<ExportKind, string> = {
  document: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  presentation: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  sheets: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

type PdfMaker = (typeof import("jspdf"))["jsPDF"];
type Pdf = InstanceType<PdfMaker>;

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

async function load(work: ExportWork): Promise<Loaded> {
  const { artifact } = await getSpectraArtifact(work.artifactId);
  return { work, artifact };
}

/* ------------------------------------------------------------------ office */

async function documentJson(loaded: Loaded) {
  const { documentJsonFromContent } = await import("../components/artifact-studio");
  return documentJsonFromContent(loaded.artifact.content, loaded.artifact.title) as Json;
}

const resolveAsset = async ({ assetId }: { assetId?: string }) => {
  if (!assetId) return undefined;
  const response = await requestSpectra(`/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}`, { cache: "no-store" });
  if (!response.ok) return undefined;
  return new Uint8Array(await response.arrayBuffer());
};

/** `look`: the document whose paper, styles, header and footer the file has. */
async function wordBytes(json: Json, look: Loaded) {
  const { documentCopyLook, exportDocxCopy } = await import("../lenses/docx-adapter");
  const copy = await exportDocxCopy(json as DocumentJsonNode, { ...documentCopyLook(look.artifact.content), resolveAsset });
  return new Uint8Array(copy.bytes);
}

async function loadedDeck({ work, artifact }: Loaded) {
  const [{ normalizePresentationContent }, { assets }] = await Promise.all([
    import("../presentation/model"),
    getArtifactAssets(work.artifactId).catch(() => ({ assets: [] })),
  ]);
  return { deck: normalizePresentationContent(artifact.content), assets };
}

/** A work kept as an Office file is that file; one made anew from the page would lose what only the file holds. */
async function keptFile({ work, artifact }: Loaded) {
  if (artifact.nativeFormat !== OFFICE_EXTENSION[work.kind as ExportKind]) return undefined;
  const response = await requestSpectra(`/api/spectra/native?artifactId=${encodeURIComponent(work.artifactId)}`, { cache: "no-store" }).catch(() => undefined);
  return response?.ok ? new Uint8Array(await response.arrayBuffer()) : undefined;
}

/**
 * Prints one work as it reads: the open one from its own page, a deck from
 * wherever it is. False where only a made file will do.
 */
export async function printWork(work: ExportWork) {
  const print = printerOf(work.artifactId);
  if (print) return print().then(() => true);
  if (work.kind !== "presentation") return false;
  const loaded = await load(work);
  const [{ deck, assets }, { printDeck }] = await Promise.all([loadedDeck(loaded), import("./deck-pages")]);
  await printDeck(deck, assets, loaded.artifact.title || work.title);
  return true;
}

async function officeBytes(loaded: Loaded): Promise<Uint8Array> {
  const kind = loaded.work.kind as ExportKind;
  const kept = await keptFile(loaded);
  if (kept) return kept;
  if (kind === "document") return wordBytes(await documentJson(loaded), loaded);
  if (kind === "presentation") {
    const [{ deck, assets }, { buildPresentationPptx }] = await Promise.all([loadedDeck(loaded), import("../presentation/io")]);
    return bytesOf(await buildPresentationPptx(deck, assets));
  }
  const [{ normalizeSheetsContent }, { xlsxLens }, { xlsxProjectionFromContent }, office] = await Promise.all([
    import("../sheets/model"),
    import("../lenses/xlsx-lens"),
    import("../lenses/office-content"),
    import("@ariadng/office/xlsx"),
  ]);
  const workbook = normalizeSheetsContent(loaded.artifact.content);
  // As the Sheets studio does: the fresh workbook's one seed sheet takes the first sheet's place.
  const empty = await xlsxLens.open(await office.Workbook.create().save(), "enhanced");
  const seed = empty.projection.sheets[0]?.id;
  const content = seed
    ? {
        ...workbook,
        sheets: workbook.sheets.map((sheet, index) => (index === 0 ? { ...sheet, id: seed } : sheet)),
        activeSheetId: workbook.activeSheetId === workbook.sheets[0]?.id ? seed : workbook.activeSheetId,
      }
    : workbook;
  const buffer = await xlsxLens.materialize({ projection: xlsxProjectionFromContent(content, empty.projection), carry: empty.preservedCarry });
  return new Uint8Array(buffer as unknown as ArrayBuffer);
}

/* --------------------------------------------------------------------- pdf */

/** One PDF that takes pages of any size; the first page is made with the first section. */
class PdfBook {
  private pdf: Pdf | null = null;
  private y = MARGIN;
  constructor(private readonly make: PdfMaker) {}

  page(format: [number, number], orientation: "portrait" | "landscape") {
    if (!this.pdf) this.pdf = new this.make({ unit: "pt", format, orientation, compress: true });
    else this.pdf.addPage(format, orientation);
    this.y = MARGIN;
    return this.pdf;
  }

  get doc() {
    return this.pdf ?? this.page(A4, "portrait");
  }

  /** Writes wrapped text, turning the page when it runs out. */
  text(value: string, options: { size: number; bold?: boolean; mono?: boolean; indent?: number; gap?: number; color?: number }) {
    const pdf = this.doc;
    const width = pdf.internal.pageSize.getWidth();
    const height = pdf.internal.pageSize.getHeight();
    const indent = options.indent ?? 0;
    pdf.setFont(options.mono ? "courier" : "helvetica", options.bold ? "bold" : "normal");
    pdf.setFontSize(options.size);
    pdf.setTextColor(options.color ?? 20);
    const lines = pdf.splitTextToSize(value || " ", width - MARGIN * 2 - indent) as string[];
    const lineHeight = options.size * 1.38;
    for (const line of lines) {
      if (this.y + lineHeight > height - MARGIN) this.page(A4, "portrait");
      this.y += lineHeight;
      this.doc.text(line, MARGIN + indent, this.y - options.size * 0.32);
    }
    this.y += options.gap ?? options.size * 0.55;
  }

  /** Turns the page when `height` more points would not fit. */
  room(height: number) {
    if (this.y + height > this.doc.internal.pageSize.getHeight() - MARGIN) this.page(A4, "portrait");
  }

  /** Draws a picture across at most the text width (or `share` of it), on a new page when it would not fit. */
  image(picture: Picture, indent = 0, share = 1) {
    const pdf = this.doc;
    const room = pdf.internal.pageSize.getWidth() - MARGIN * 2 - indent;
    const tallest = pdf.internal.pageSize.getHeight() - MARGIN * 2;
    let width = Math.min(room * Math.min(1, Math.max(0.1, share)), picture.width * 0.75);
    let height = (width * picture.height) / Math.max(1, picture.width);
    if (height > tallest) {
      width *= tallest / height;
      height = tallest;
    }
    this.room(height + 8);
    this.doc.addImage(picture.data, "JPEG", MARGIN + indent + (room - width) / 2, this.y + 4, width, height, undefined, "FAST");
    this.y += height + 14;
  }

  /** One row of a table: each value cut to its column, a line under the heading row. */
  row(values: readonly string[], options: { bold?: boolean; size: number }) {
    const pdf = this.doc;
    const room = pdf.internal.pageSize.getWidth() - MARGIN * 2;
    const column = room / Math.max(1, values.length);
    const lineHeight = options.size * 1.5;
    this.room(lineHeight);
    pdf.setFont("helvetica", options.bold ? "bold" : "normal");
    pdf.setFontSize(options.size);
    pdf.setTextColor(20);
    this.y += lineHeight;
    values.forEach((value, index) => {
      let text = value.replace(/\s+/g, " ").trim();
      if (pdf.getTextWidth(text) > column - 6) {
        while (text && pdf.getTextWidth(`${text}…`) > column - 6) text = text.slice(0, -1);
        text = `${text}…`;
      }
      pdf.text(text, MARGIN + index * column, this.y - options.size * 0.45);
    });
    if (options.bold) {
      pdf.setDrawColor(190);
      pdf.line(MARGIN, this.y - 1, MARGIN + room, this.y - 1);
    }
  }

  rule() {
    const pdf = this.doc;
    pdf.setDrawColor(200);
    pdf.line(MARGIN, this.y + 4, pdf.internal.pageSize.getWidth() - MARGIN, this.y + 4);
    this.y += 14;
  }

  output() {
    return this.doc.output("blob");
  }
}

function plainText(node: Json): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "inlineEquation" || node.type === "equation") return String(node.attrs?.latex ?? "");
  if (node.type === "mention") return `@${String(node.attrs?.label ?? node.attrs?.id ?? "")}`;
  return (node.content ?? []).map(plainText).join("");
}

const HEADING_SIZE: Record<number, number> = { 1: 20, 2: 16, 3: 13.5 };

type Picture = { data: string; width: number; height: number };

/** A picture as a JPEG the PDF can hold, read as the page shows it; `null` when it can't be read (another site refuses). */
async function pictureOf(src: string): Promise<Picture | null> {
  if (!src || typeof document === "undefined") return null;
  let url = src;
  let made: string | null = null;
  try {
    if (!src.startsWith("data:")) {
      const response = await fetch(src, { credentials: src.startsWith("/") || src.startsWith(window.location.origin) ? "include" : "omit" });
      if (!response.ok) return null;
      made = URL.createObjectURL(await response.blob());
      url = made;
    }
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1_800 / Math.max(1, image.naturalWidth));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    // A PDF's JPEG has no see-through parts: the page shows white behind it.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { data: canvas.toDataURL("image/jpeg", 0.9), width: image.naturalWidth * scale, height: image.naturalHeight * scale };
  } catch {
    return null;
  } finally {
    if (made) URL.revokeObjectURL(made);
  }
}

/** An SVG drawing (a document visual) as a picture. */
function svgSource(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function writeBlocks(book: PdfBook, blocks: readonly Json[], indent = 0, marker?: (index: number) => string): Promise<void> {
  for (const [index, block] of blocks.entries()) {
    const prefix = marker ? marker(index) : "";
    switch (block.type) {
      case "heading": {
        const level = Number(block.attrs?.level ?? 1);
        book.text(plainText(block), { size: HEADING_SIZE[level] ?? 12, bold: true, indent, gap: 6 });
        break;
      }
      case "bulletList":
      case "taskList":
        await writeBlocks(book, block.content ?? [], indent + 14, () => "•  ");
        break;
      case "orderedList": {
        const start = Number(block.attrs?.start ?? 1);
        await writeBlocks(book, block.content ?? [], indent + 14, (at) => `${start + at}.  `);
        break;
      }
      case "listItem":
      case "taskItem": {
        const [first, ...rest] = block.content ?? [];
        const done = block.type === "taskItem" ? (block.attrs?.checked ? "☑ " : "☐ ") : "";
        if (first) book.text(`${prefix}${done}${plainText(first)}`, { size: 11, indent, gap: 3 });
        await writeBlocks(book, rest, indent + 12);
        break;
      }
      case "codeBlock":
        book.text(plainText(block), { size: 9.5, mono: true, indent: indent + 8 });
        break;
      case "blockquote":
      case "callout":
      case "details":
      case "detailsContent":
      case "column":
      case "columns":
        await writeBlocks(book, block.content ?? [], indent + (block.type === "blockquote" ? 14 : 0));
        break;
      case "horizontalRule":
        book.rule();
        break;
      case "table":
        for (const row of block.content ?? [])
          book.text((row.content ?? []).map((cell) => plainText(cell).replace(/\s+/g, " ").trim()).join("   |   "), { size: 10, indent, gap: 4 });
        book.text("", { size: 4 });
        break;
      case "chart": {
        const chart = documentChartOf(block.attrs?.data);
        const picture = chart ? await pictureOf(svgSource(documentChartSvg(chart, 576, 336))) : undefined;
        if (picture) book.image(picture, indent, 1);
        break;
      }
      case "image":
      case "visual": {
        const attrs = block.attrs ?? {};
        // A visual drawn as one plain SVG prints as it shows; one that needs the app (scripts, theme colours) keeps its title.
        const html = typeof attrs.html === "string" ? attrs.html.trim() : "";
        const svg = block.type === "visual" && /^<svg[\s>]/i.test(html) && html.endsWith("</svg>") && !/var\(|<script/i.test(html) ? html : "";
        const picture = await pictureOf(svg ? svgSource(svg) : String(attrs.src ?? ""));
        const share = Number(attrs.widthPercent) > 0 ? Number(attrs.widthPercent) / 100 : 1;
        if (picture) book.image(picture, indent, share);
        const caption = String(attrs.caption ?? "") || (picture ? "" : String(attrs.alt || attrs.title || ""));
        if (caption) book.text(caption, { size: 9.5, indent, color: 110 });
        break;
      }
      case "artifactEmbed":
        if (block.attrs?.alt || block.attrs?.title) book.text(String(block.attrs.alt || block.attrs.title), { size: 9.5, indent, color: 110 });
        break;
      default: {
        const text = plainText(block);
        if (text.trim() || block.type === "paragraph") book.text(`${prefix}${text}`, { size: 11, indent });
      }
    }
  }
}

async function pdfSection(book: PdfBook, loaded: Loaded, notes: string[] = []) {
  const kind = loaded.work.kind as ExportKind;
  const title = loaded.artifact.title || loaded.work.title || "Untitled";
  if (kind === "presentation") {
    const [{ deck, assets }, { deckPictures, slidePageHeight, unseenWords }] = await Promise.all([loadedDeck(loaded), import("./deck-pages")]);
    const height = slidePageHeight(deck);
    await deckPictures(deck, assets, 2, ({ canvas, words }) => {
      const pdf = book.page([1_000, height], "landscape");
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 1_000, height, undefined, "FAST");
      unseenWords(pdf, words);
    });
    return;
  }
  book.page(A4, "portrait");
  book.text(title, { size: 22, bold: true, gap: 14 });
  if (kind === "document") {
    const json = await documentJson(loaded);
    // The document's own first heading repeats its title; it is drawn once.
    const blocks = json.content ?? [];
    const first = blocks[0];
    const repeats = first?.type === "heading" && plainText(first).trim() === title.trim();
    await writeBlocks(book, repeats ? blocks.slice(1) : blocks);
    return;
  }
  const { normalizeSheetsContent, calculateWorkbook, formatCalculatedCell, parseAddress, coordinateToAddress, columnName } = await import("../sheets/model");
  const workbook = normalizeSheetsContent(loaded.artifact.content);
  const calculated = calculateWorkbook(workbook);
  for (const sheet of workbook.sheets) {
    let rows = 0;
    const used = new Set<number>();
    for (const address of Object.keys(sheet.cells)) {
      const at = parseAddress(address);
      if (!at) continue;
      rows = Math.max(rows, at.row + 1);
      used.add(at.column);
    }
    // Columns with nothing in them are left out, so no band prints blank pages.
    const filled = [...used].sort((left, right) => left - right);
    const columns = filled.length;
    if (workbook.sheets.length > 1) book.text(sheet.name, { size: 14, bold: true, gap: 6 });
    if (!rows) {
      book.text("Empty", { size: 10, color: 120 });
      continue;
    }
    const shown = Math.min(rows, PDF_SHEET_ROWS);
    // Wide sheets print in bands of columns, each band with every row, so nothing runs off the page.
    for (let first = 0; first < columns; first += PDF_SHEET_COLUMNS) {
      const band = filled.slice(first, first + PDF_SHEET_COLUMNS);
      if (columns > PDF_SHEET_COLUMNS) {
        if (first > 0) book.page(A4, "portrait");
        book.text(`Columns ${columnName(band[0]!)}–${columnName(band.at(-1)!)}`, { size: 10, bold: true, gap: 4, color: 90 });
      }
      for (let row = 0; row < shown; row += 1) {
        const values: string[] = [];
        for (const column of band) {
          const address = coordinateToAddress({ row, column });
          values.push(formatCalculatedCell(sheet.cells[address], calculated.get(`${sheet.id}:${address}`), workbook.workbook.locale, workbook.workbook.date1904));
        }
        book.row(values, { size: 8.5, bold: row === 0 });
      }
    }
    if (rows > shown) {
      const left = `${(rows - shown).toLocaleString()} more rows of ${sheet.name} are in the sheet itself; a PDF holds the first ${shown.toLocaleString()}.`;
      book.text(left, { size: 9.5, color: 110, gap: 4 });
      notes.push(left);
    }
    book.text("", { size: 8 });
  }
}

/* ------------------------------------------------------------------ export */

export async function exportWorks(
  works: readonly ExportWork[],
  options: { format: ExportFormat; packing: ExportPacking; name: string; onProgress?: (done: number, total: number) => void },
): Promise<ExportResult> {
  const plan = exportPlan(works, options.format);
  const total = plan.ready.length;
  if (!total) throw new Error("None of these can be exported yet.");
  const packing = plan.canBeOne ? options.packing : "zip";
  let done = 0;
  const step = () => options.onProgress?.(++done, total);
  options.onProgress?.(0, total);

  if (options.format === "pdf" && (packing === "one" || total === 1)) {
    const { jsPDF } = await import("jspdf");
    const book = new PdfBook(jsPDF);
    const notes: string[] = [];
    for (const work of plan.ready) {
      await pdfSection(book, await load(work), notes);
      step();
    }
    const [name] = exportFileNames([total === 1 ? plan.ready[0]!.title : options.name], "pdf");
    return { name: name!, blob: book.output(), count: total, ...(notes.length ? { notes } : {}) };
  }

  if (options.format === "office" && (packing === "one" || total === 1)) {
    if (total === 1) {
      const loaded = await load(plan.ready[0]!);
      const kind = loaded.work.kind as ExportKind;
      const bytes = await officeBytes(loaded);
      step();
      const [name] = exportFileNames([loaded.artifact.title || loaded.work.title], OFFICE_EXTENSION[kind]);
      return { name: name!, blob: new Blob([bytes as BlobPart], { type: OFFICE_TYPES[kind] }), count: 1 };
    }
    // Documents only (the plan says so): one Word file in the first one's look, each starting on a new page.
    const content: Json[] = [];
    let first: Loaded | undefined;
    for (const work of plan.ready) {
      const loaded = await load(work);
      first ??= loaded;
      const json = await documentJson(loaded);
      if (content.length) content.push({ type: "pageBreak" });
      content.push(...(json.content ?? []));
      step();
    }
    const [name] = exportFileNames([options.name], "docx");
    return { name: name!, blob: new Blob([(await wordBytes({ type: "doc", content }, first!)) as BlobPart], { type: OFFICE_TYPES.document }), count: total };
  }

  const { zipSync } = await import("fflate");
  const files: { title: string; extension: string; bytes: Uint8Array }[] = [];
  const { jsPDF } = options.format === "pdf" ? await import("jspdf") : { jsPDF: null };
  const notes: string[] = [];
  for (const work of plan.ready) {
    const loaded = await load(work);
    const title = loaded.artifact.title || work.title;
    if (jsPDF) {
      const book = new PdfBook(jsPDF);
      await pdfSection(book, loaded, notes);
      files.push({ title, extension: "pdf", bytes: await bytesOf(book.output()) });
    } else {
      files.push({ title, extension: OFFICE_EXTENSION[work.kind as ExportKind], bytes: await officeBytes(loaded) });
    }
    step();
  }
  const names = new Map<string, Uint8Array>();
  const used = new Set<string>();
  files.forEach((file) => {
    const [base] = exportFileNames([file.title], file.extension);
    let name = base!;
    for (let copy = 2; used.has(name.toLowerCase()); copy += 1) name = base!.replace(/(\.[a-z]+)$/, ` (${copy})$1`);
    used.add(name.toLowerCase());
    names.set(name, file.bytes);
  });
  // Office files and PDFs are compressed already; the zip only holds them.
  const zipped = zipSync(Object.fromEntries(names), { level: 0 });
  const [name] = exportFileNames([options.name], "zip");
  return { name: name!, blob: new Blob([zipped as BlobPart], { type: "application/zip" }), count: total, ...(notes.length ? { notes } : {}) };
}
