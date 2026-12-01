"use client";

import { getArtifactAssets, getSpectraArtifact, type SpectraArtifact } from "../data/api";
import { requestSpectra } from "../data/request";
import type { DocumentJsonNode } from "../lenses/document-projection";
import { exportFileNames, exportPlan, OFFICE_EXTENSION, type ExportFormat, type ExportKind, type ExportPacking, type ExportWork } from "./export-plan";

/*
 * The writers behind "Export" in the Library. Each work is read once, then
 * written with the same writers its own studio uses for Word, PowerPoint and
 * Excel. A PDF is laid out here: documents as text pages, decks as their
 * drawn slides, workbooks as tables. Everything runs in the browser.
 */

type Json = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Json[] };
type Loaded = { work: ExportWork; artifact: SpectraArtifact };
export type ExportResult = { name: string; blob: Blob; count: number };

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

async function wordBytes(json: Json) {
  const { exportDocxCopy } = await import("../lenses/docx-adapter");
  const copy = await exportDocxCopy(json as DocumentJsonNode, { resolveAsset });
  return new Uint8Array(copy.bytes);
}

async function officeBytes(loaded: Loaded): Promise<Uint8Array> {
  const kind = loaded.work.kind as ExportKind;
  if (kind === "document") return wordBytes(await documentJson(loaded));
  if (kind === "presentation") {
    const [{ normalizePresentationContent }, { buildPresentationPptx }, { assets }] = await Promise.all([
      import("../presentation/model"),
      import("../presentation/io"),
      getArtifactAssets(loaded.work.artifactId).catch(() => ({ assets: [] })),
    ]);
    return bytesOf(await buildPresentationPptx(normalizePresentationContent(loaded.artifact.content), assets));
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

function writeBlocks(book: PdfBook, blocks: readonly Json[], indent = 0, marker?: (index: number) => string) {
  blocks.forEach((block, index) => {
    const prefix = marker ? marker(index) : "";
    switch (block.type) {
      case "heading": {
        const level = Number(block.attrs?.level ?? 1);
        book.text(plainText(block), { size: HEADING_SIZE[level] ?? 12, bold: true, indent, gap: 6 });
        break;
      }
      case "bulletList":
      case "taskList":
        writeBlocks(book, block.content ?? [], indent + 14, () => "•  ");
        break;
      case "orderedList": {
        const start = Number(block.attrs?.start ?? 1);
        writeBlocks(book, block.content ?? [], indent + 14, (at) => `${start + at}.  `);
        break;
      }
      case "listItem":
      case "taskItem": {
        const [first, ...rest] = block.content ?? [];
        const done = block.type === "taskItem" ? (block.attrs?.checked ? "☑ " : "☐ ") : "";
        if (first) book.text(`${prefix}${done}${plainText(first)}`, { size: 11, indent, gap: 3 });
        writeBlocks(book, rest, indent + 12);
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
        writeBlocks(book, block.content ?? [], indent + (block.type === "blockquote" ? 14 : 0));
        break;
      case "horizontalRule":
        book.rule();
        break;
      case "table":
        for (const row of block.content ?? [])
          book.text((row.content ?? []).map((cell) => plainText(cell).replace(/\s+/g, " ").trim()).join("   |   "), { size: 10, indent, gap: 4 });
        book.text("", { size: 4 });
        break;
      case "image":
      case "visual":
      case "artifactEmbed":
        if (block.attrs?.alt || block.attrs?.title) book.text(String(block.attrs.alt || block.attrs.title), { size: 9.5, indent, color: 110 });
        break;
      default: {
        const text = plainText(block);
        if (text.trim() || block.type === "paragraph") book.text(`${prefix}${text}`, { size: 11, indent });
      }
    }
  });
}

async function pdfSection(book: PdfBook, loaded: Loaded) {
  const kind = loaded.work.kind as ExportKind;
  const title = loaded.artifact.title || loaded.work.title || "Untitled";
  if (kind === "presentation") {
    const [{ normalizePresentationContent }, { renderPresentationSlide }, { assets }] = await Promise.all([
      import("../presentation/model"),
      import("../presentation/io"),
      getArtifactAssets(loaded.work.artifactId).catch(() => ({ assets: [] })),
    ]);
    const deck = normalizePresentationContent(loaded.artifact.content);
    const height = deck.settings?.aspectRatio === "4:3" ? 750 : 562.5;
    for (const slide of deck.slides) {
      const canvas = await renderPresentationSlide(slide, deck, assets, 1.5);
      book.page([1_000, height], "landscape").addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 1_000, height, undefined, "FAST");
    }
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
    writeBlocks(book, repeats ? blocks.slice(1) : blocks);
    return;
  }
  const { normalizeSheetsContent, calculateWorkbook, formatCalculatedCell, parseAddress, coordinateToAddress } = await import("../sheets/model");
  const workbook = normalizeSheetsContent(loaded.artifact.content);
  const calculated = calculateWorkbook(workbook);
  for (const sheet of workbook.sheets) {
    let rows = 0;
    let columns = 0;
    for (const address of Object.keys(sheet.cells)) {
      const at = parseAddress(address);
      if (!at) continue;
      rows = Math.max(rows, at.row + 1);
      columns = Math.max(columns, at.column + 1);
    }
    if (workbook.sheets.length > 1) book.text(sheet.name, { size: 14, bold: true, gap: 6 });
    if (!rows) {
      book.text("Empty", { size: 10, color: 120 });
      continue;
    }
    for (let row = 0; row < Math.min(rows, 2_000); row += 1) {
      const values: string[] = [];
      for (let column = 0; column < Math.min(columns, 26); column += 1) {
        const address = coordinateToAddress({ row, column });
        values.push(formatCalculatedCell(sheet.cells[address], calculated.get(`${sheet.id}:${address}`), workbook.workbook.locale, workbook.workbook.date1904));
      }
      book.text(values.join("   |   "), { size: 9.5, gap: 2, bold: row === 0 });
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
    for (const work of plan.ready) {
      await pdfSection(book, await load(work));
      step();
    }
    const [name] = exportFileNames([total === 1 ? plan.ready[0]!.title : options.name], "pdf");
    return { name: name!, blob: book.output(), count: total };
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
    // Documents only (the plan says so): one Word file, each starting on a new page.
    const content: Json[] = [];
    for (const work of plan.ready) {
      const json = await documentJson(await load(work));
      if (content.length) content.push({ type: "pageBreak" });
      content.push(...(json.content ?? []));
      step();
    }
    const [name] = exportFileNames([options.name], "docx");
    return { name: name!, blob: new Blob([(await wordBytes({ type: "doc", content })) as BlobPart], { type: OFFICE_TYPES.document }), count: total };
  }

  const { zipSync } = await import("fflate");
  const files: { title: string; extension: string; bytes: Uint8Array }[] = [];
  const { jsPDF } = options.format === "pdf" ? await import("jspdf") : { jsPDF: null };
  for (const work of plan.ready) {
    const loaded = await load(work);
    const title = loaded.artifact.title || work.title;
    if (jsPDF) {
      const book = new PdfBook(jsPDF);
      await pdfSection(book, loaded);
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
  return { name: name!, blob: new Blob([zipped as BlobPart], { type: "application/zip" }), count: total };
}
