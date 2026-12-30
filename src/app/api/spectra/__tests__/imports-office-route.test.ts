import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindDocxProjectionSource } from "@/features/spectra/lenses/document-projection";
import { docxLens, type DocxProjection } from "@/features/spectra/lenses/docx-lens";
import { pptxArtifactContent, xlsxArtifactContent } from "@/features/spectra/lenses/office-content";
import { openOfficeImport } from "@/features/spectra/lenses/office-import";
import { pptxLens } from "@/features/spectra/lenses/pptx-lens";
import { xlsxLens } from "@/features/spectra/lenses/xlsx-lens";
import { encodeArtifactContentForStorage } from "../../../../../shared/sheet-cells";

const store = vi.hoisted(() => vi.fn(async (_id: string, content: unknown) => content));
vi.mock("@/lib/auth-server", () => ({ requireActor: vi.fn(async () => ({ accountId: "a", clerkId: "c" })) }));
vi.mock("@/lib/convex-server", () => ({ convexQuery: vi.fn(async () => ({ content: {} })), storeArtifactContent: store }));

const { POST } = await import("../imports/office/route");

const FILES: Record<string, () => Promise<Uint8Array>> = {
  docx: async () => new Uint8Array(readFileSync("src/features/spectra/__tests__/fixtures/extended-essay.docx")),
  xlsx: async () => {
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Yeast");
    sheet.addRows([["Temperature", "Rate"], [20, 1.4], [30, { formula: "B2*2", result: 2.8 }]]);
    sheet.getCell("A1").font = { bold: true };
    sheet.mergeCells("A5:B5");
    return new Uint8Array(await book.xlsx.writeBuffer());
  },
  pptx: async () => {
    const { default: Deck } = await import("pptxgenjs");
    const deck = new Deck();
    const slide = deck.addSlide();
    slide.addText("Yeast and heat", { x: 1, y: 1, w: 5, h: 1, bold: true });
    slide.addTable([[{ text: "20" }, { text: "1.4" }]], { x: 1, y: 3, w: 4 });
    slide.addNotes("Say it slowly");
    return new Uint8Array((await deck.write({ outputType: "nodebuffer" })) as Buffer);
  },
};
const post = (body: unknown) => POST(new Request("http://localhost/api/spectra/imports/office", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

beforeEach(() => store.mockClear());

describe("an Office file opened on the device it came from", () => {
  it.each(Object.keys(FILES))("keeps a %s exactly as the server used to make it", async (format) => {
    const bytes = await FILES[format]!();
    const sha256 = hash(bytes);
    const opened = await openOfficeImport(format, bytes);
    const response = await post({ artifactId: "work", typeKey: opened.blueprintKey, sha256, projection: opened.projection });
    expect(response.status).toBe(200);
    const kept = ((await response.json()) as { content: unknown }).content;
    if (format === "docx") {
      expect(kept).toEqual(plain(bindDocxProjectionSource((await docxLens.open(bytes, "strict-native")).projection, "work", sha256)));
      return;
    }
    const lens = await (format === "xlsx" ? xlsxLens : pptxLens).open(bytes, "strict-native");
    lens.projection.nativeBinding.sourceArtifactId = "work";
    lens.projection.nativeBinding.sourcePayloadHash = sha256;
    const type = format === "xlsx" ? "sheets" : "presentation";
    const before = format === "xlsx" ? xlsxArtifactContent(lens.projection as Parameters<typeof xlsxArtifactContent>[0]) : pptxArtifactContent(lens.projection as Parameters<typeof pptxArtifactContent>[0]);
    expect(kept).toEqual(plain(encodeArtifactContentForStorage(type, before)));
  }, 40_000);

  it("is refused when what came out isn't an artifact's content", async () => {
    for (const [typeKey, projection] of [["document", { blocks: "none" } as unknown as DocxProjection], ["sheets", { sheets: 5 }], ["code", {}]] as const)
      expect((await post({ artifactId: "work", typeKey, sha256: "a".repeat(64), projection })).status).toBe(400);
    expect(store).not.toHaveBeenCalled();
  });
});

describe("a small Word file that opens to a great deal", () => {
  const document = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${"<w:p><w:r><w:t>a</w:t></w:r></w:p>".repeat(90_000)}</w:body></w:document>`;
  const bytes = zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "word/document.xml": strToU8(document) });

  it("is refused before any of it is built, on the server and on the way in", async () => {
    expect(bytes.length).toBeLessThan(20_000);
    const began = performance.now();
    await expect(docxLens.open(bytes, "strict-native")).rejects.toThrow("too much in this file");
    await expect(openOfficeImport("docx", bytes)).rejects.toThrow("too much in this file");
    expect(performance.now() - began).toBeLessThan(5_000);
  });

  it("and old formats aren't tried at all", async () => {
    await expect(openOfficeImport("doc", new Uint8Array([1, 2, 3]))).rejects.toThrow("IMPORT_OFFICE_FORMAT_UNSUPPORTED");
  });
});
