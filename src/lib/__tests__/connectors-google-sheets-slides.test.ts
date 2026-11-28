/* eslint-disable @typescript-eslint/no-explicit-any, spectra/no-raw-hex-in-styles -- Fixtures: wire JSON walked loosely, and document colours rather than UI styles. */
import { describe, expect, it } from "vitest";
import { presentationContentSchema, sheetsContentSchema } from "@/features/spectra/artifacts/schemas";
import {
  mergeSheets, readSpreadsheet, sheetFromSpectra, sheetsRequests, spectraWorkbook,
  type GoogleSpreadsheet, type SheetsBase, type SpectraSheet,
} from "../connectors/google/sheets-lens";
import {
  geometryOf, mergeSlides, prepareTarget, readPresentation, slidesFromSpectra, slidesRequests, spectraDeck, transformFor,
  type GPresentation, type SlidesBase,
} from "../connectors/google/slides-lens";

const cell = (value: Record<string, unknown>) => value;

const spreadsheet: GoogleSpreadsheet = {
  spreadsheetId: "sheet-file-1",
  properties: { title: "Grades" },
  sheets: [
    {
      properties: { sheetId: 0, title: "Term 1", index: 0, gridProperties: { rowCount: 1000, columnCount: 26, frozenRowCount: 1 } },
      merges: [{ startRowIndex: 3, endRowIndex: 4, startColumnIndex: 0, endColumnIndex: 2 }],
      data: [{
        startRow: 0, startColumn: 0,
        rowData: [
          { values: [
            cell({ userEnteredValue: { stringValue: "Name" }, userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 1, green: 0.9, blue: 0.6 } } }),
            cell({ userEnteredValue: { stringValue: "Score" }, userEnteredFormat: { textFormat: { bold: true }, horizontalAlignment: "CENTER" } }),
          ] },
          { values: [cell({ userEnteredValue: { stringValue: "Ana" } }), cell({ userEnteredValue: { numberValue: 0.92 }, userEnteredFormat: { numberFormat: { type: "PERCENT", pattern: "0%" } } })] },
          { values: [cell({ userEnteredValue: { stringValue: "Ben" }, note: "Late" }), cell({ userEnteredValue: { numberValue: 0.81 } })] },
          { values: [cell({ userEnteredValue: { stringValue: "Average" } }), cell({}), cell({ userEnteredValue: { formulaValue: "=AVERAGE(B2:B3)" }, effectiveValue: { numberValue: 0.865 } })] },
        ],
        columnMetadata: [{ pixelSize: 180 }, { pixelSize: 100 }, { pixelSize: 100, hiddenByUser: true }],
        rowMetadata: [{ pixelSize: 21 }, { pixelSize: 21 }, { pixelSize: 30 }, { pixelSize: 21 }],
      }],
    },
    { properties: { sheetId: 77, title: "Notes", index: 1, gridProperties: { rowCount: 100, columnCount: 10 } }, data: [{ rowData: [] }] },
  ],
};

function imported() {
  const sheets = readSpreadsheet(spreadsheet, null, new Set());
  const base: SheetsBase = { version: 1, kind: "sheets", title: "Grades", sheets };
  const content = spectraWorkbook({}, sheets) as Record<string, unknown>;
  const local = () => ((content.sheets as SpectraSheet[]).map((sheet) =>
    sheetFromSpectra(sheet, base.sheets.find((other) => other.id === sheet.id)?.gid)));
  return { sheets, base, content, local };
}

describe("Google Sheets lens", () => {
  it("imports values, formulas, formats, notes, merges and sizes as valid Spectra sheets", () => {
    const { content, sheets } = imported();
    expect(sheetsContentSchema.safeParse(content).success).toBe(true);
    const first = (content.sheets as SpectraSheet[])[0]!;
    expect(first.id).toBe("g0");
    expect(first.cells.A1).toMatchObject({ value: "Name", format: { bold: true, fillColor: "#ffe699" } });
    expect(first.cells.B2).toMatchObject({ value: 0.92, format: { numberFormat: "percent", customFormat: "0%" } });
    expect(first.cells.A3).toMatchObject({ note: "Late" });
    expect(first.cells.C4).toMatchObject({ formula: "=AVERAGE(B2:B3)", value: 0.865 });
    expect(first.mergedRanges).toEqual(["A4:B4"]);
    expect(first.columnWidths).toEqual({ "0": 180 });
    expect(first.rowHeights).toEqual({ "2": 30 });
    expect(first.hiddenColumns).toEqual([2]);
    expect(first.frozenRows).toBe(1);
    expect(sheets[1]!.id).toBe("g77");
  });

  it("finds nothing to send right after an import", () => {
    const { base, local } = imported();
    const merged = mergeSheets(base.sheets, local(), base.sheets);
    expect(merged.localChanged).toBe(false);
    expect(merged.conflicts).toBe(0);
  });

  it("merges cell by cell: different cells both stay, one cell changed twice keeps Google's", () => {
    const { base, local } = imported();
    const mine = local();
    mine[0]!.cells.A2 = { v: "Ana María" };
    mine[0]!.cells.B3 = { v: 0.85 };
    const remote = structuredClone(base.sheets);
    remote[0]!.cells.B2 = { v: 0.95, fmt: { numberFormat: "percent", customFormat: "0%" } };
    remote[0]!.cells.B3 = { v: 0.83 };
    const merged = mergeSheets(base.sheets, mine, remote);
    expect(merged.sheets[0]!.cells.A2).toEqual({ v: "Ana María" });
    expect(merged.sheets[0]!.cells.B2!.v).toBe(0.95);
    expect(merged.sheets[0]!.cells.B3).toEqual({ v: 0.83 });
    expect(merged.conflicts).toBe(1);
  });

  it("keeps a sheet edited in Spectra that Google deleted, as a new Google sheet", () => {
    const { base, local } = imported();
    const mine = local();
    mine[1]!.cells.A1 = { v: "keep me" };
    const remote = base.sheets.slice(0, 1);
    const merged = mergeSheets(base.sheets, mine, remote);
    expect(merged.sheets.map((sheet) => sheet.id)).toEqual(["g0", "g77"]);
    expect(merged.sheets[1]!.gid).toBeUndefined();
    const { requests, pairing } = sheetsRequests(remote, merged.sheets, new Map([[0, { rows: 1000, columns: 26 }]]));
    const added = requests.find((request) => "addSheet" in request) as { addSheet: { properties: { sheetId: number; title: string } } };
    expect(added.addSheet.properties.title).toBe("Notes");
    expect(pairing.get("g77")).toBe(added.addSheet.properties.sheetId);
  });

  it("writes changed cells in runs, grows the grid and changes merges and sizes", () => {
    const { base } = imported();
    const target = structuredClone(base.sheets);
    target[0]!.cells.A2 = { v: "Ana" , fmt: { italic: true } };
    target[0]!.cells.B2 = { v: 1 };
    target[0]!.cells.AB1500 = { v: "far" };
    target[0]!.merges = [];
    target[0]!.columnWidths = { "0": 200 };
    const { requests } = sheetsRequests(base.sheets, target, new Map([[0, { rows: 1000, columns: 26 }], [77, { rows: 100, columns: 10 }]]));
    const kinds = requests.map((request) => Object.keys(request)[0]);
    expect(kinds).toContain("unmergeCells");
    const grow = requests.find((request) => "updateSheetProperties" in request) as { updateSheetProperties: { properties: { gridProperties: Record<string, number> } } };
    expect(grow.updateSheetProperties.properties.gridProperties).toMatchObject({ rowCount: 1500, columnCount: 28 });
    const run = requests.find((request) => "updateCells" in request &&
      (request.updateCells as { start: { rowIndex: number } }).start.rowIndex === 1) as { updateCells: { rows: Array<{ values: unknown[] }> } };
    expect(run.updateCells.rows[0]!.values).toHaveLength(2);
    expect(requests.some((request) => "updateDimensionProperties" in request)).toBe(true);
  });

  it("keeps Spectra's tables and charts when Google's cells come back", () => {
    const { base, content } = imported();
    const withChart = { ...content, sheets: (content.sheets as SpectraSheet[]).map((sheet, index) =>
      index === 0 ? { ...sheet, charts: [{ id: "c1", type: "bar", title: "Scores", range: "A1:B3", position: { x: 0, y: 0, width: 300, height: 200 } }] } : sheet) };
    const next = spectraWorkbook(withChart, base.sheets) as { sheets: SpectraSheet[] };
    expect(next.sheets[0]!.charts).toHaveLength(1);
  });
});

// ----------------------------------------------------------------- slides

const emuBox = (x: number, y: number, w: number, h: number) => ({
  size: { width: { magnitude: w, unit: "EMU" }, height: { magnitude: h, unit: "EMU" } },
  transform: { scaleX: 1, scaleY: 1, translateX: x, translateY: y, unit: "EMU" },
});
const run = (content: string, style: Record<string, unknown> = {}) => ({ textRun: { content, style } });

const presentation: GPresentation = {
  presentationId: "deck-file-1", title: "Biology", revisionId: "rev-1",
  pageSize: { width: { magnitude: 9_144_000, unit: "EMU" }, height: { magnitude: 5_143_500, unit: "EMU" } },
  slides: [
    {
      objectId: "slide_a1",
      pageElements: [
        { objectId: "title_a1", ...emuBox(457_200, 300_000, 8_229_600, 800_000),
          shape: { shapeType: "TEXT_BOX", placeholder: { type: "TITLE" },
            text: { textElements: [{ paragraphMarker: { style: {} } }, run("Photosynthesis\n", { bold: true, fontSize: { magnitude: 36, unit: "PT" } })] } } },
        { objectId: "body_a1", ...emuBox(457_200, 1_300_000, 8_229_600, 3_000_000),
          shape: { shapeType: "TEXT_BOX", text: { textElements: [
            { paragraphMarker: { style: { alignment: "START" }, bullet: { listId: "l1", glyph: "●" } } }, run("Light\n"),
            { paragraphMarker: { style: {}, bullet: { listId: "l1", nestingLevel: 1, glyph: "○" } } }, run("Photons\n", { italic: true }),
            { paragraphMarker: { style: { alignment: "CENTER" } } }, run("See "), run("NASA", { link: { url: "https://nasa.gov" } }), run("\n"),
          ] } } },
        { objectId: "shape_a1", ...emuBox(6_000_000, 3_500_000, 1_000_000, 1_000_000),
          shape: { shapeType: "ELLIPSE", shapeProperties: { shapeBackgroundFill: { solidFill: { color: { rgbColor: { red: 1, green: 0, blue: 0 } } } } },
            text: { textElements: [{ paragraphMarker: {} }, run("Sun\n", { bold: true })] } } },
        { objectId: "pic_a1", ...emuBox(100_000, 100_000, 914_400, 914_400), image: { contentUrl: "https://lh3.googleusercontent.com/x" } },
        { objectId: "vid_a1", ...emuBox(-200_000, 4_000_000, 914_400, 600_000), video: {} },
      ],
      slideProperties: { notesPage: { notesProperties: { speakerNotesObjectId: "notes_a1" },
        pageElements: [{ objectId: "notes_a1", shape: { shapeType: "TEXT_BOX", text: { textElements: [{ paragraphMarker: {} }, run("Say hello\n")] } } }] } },
    },
    { objectId: "slide_b2", pageElements: [
      { objectId: "table_b2", ...emuBox(457_200, 457_200, 4_000_000, 1_000_000),
        table: { rows: 2, columns: 2, tableRows: [
          { tableCells: [{ text: { textElements: [{ paragraphMarker: {} }, run("In\n")] } }, { text: { textElements: [{ paragraphMarker: {} }, run("Out\n")] } }] },
          { tableCells: [{ text: { textElements: [{ paragraphMarker: {} }, run("CO2\n")] } }, {}] },
        ] } },
    ], slideProperties: { isSkipped: true } },
  ],
};

const media = (objectId: string) => `/api/spectra/connectors/google/media?object=${objectId}`;

function deck() {
  const read = readPresentation(presentation, media);
  const base: SlidesBase = { version: 1, kind: "slides", title: "Biology", page: read.page, slides: read.slides };
  const content = spectraDeck({}, read.slides, null, read.page) as Record<string, unknown>;
  return { read, base, content };
}

describe("Google Slides lens", () => {
  it("imports text, shapes, tables, images and placeholders as a valid Spectra deck", () => {
    const { content } = deck();
    const parsed = presentationContentSchema.safeParse(content);
    expect(parsed.success, JSON.stringify(parsed.error?.issues?.slice(0, 3))).toBe(true);
    const slides = content.slides as Array<{ title: string; hidden?: boolean; speakerNotes?: string; objects: Array<Record<string, any>> }>;
    expect(slides[0]!.title).toBe("Photosynthesis");
    expect(slides[0]!.speakerNotes).toBe("Say hello");
    expect(slides[1]!.hidden).toBe(true);
    const [title, body, shape, picture, video] = slides[0]!.objects;
    expect(title!.content.paragraphs[0].runs[0]).toMatchObject({ text: "Photosynthesis", bold: true, fontSizePt: 36 });
    expect(body!.content.paragraphs).toMatchObject([
      { bullet: "bullet", runs: [{ text: "Light" }] },
      { bullet: "bullet", level: 1, runs: [{ text: "Photons", italic: true }] },
      { alignment: "center", runs: [{ text: "See " }, { text: "NASA", hyperlink: { kind: "external", url: "https://nasa.gov" } }] },
    ]);
    expect(shape).toMatchObject({ type: "shape", style: { shape: "ellipse", fill: "#ff0000" }, content: { text: "Sun" } });
    expect(picture).toMatchObject({ type: "image", content: { remoteUrl: media("slide_a1/pic_a1") } });
    expect(video).toMatchObject({ type: "shape", locked: true, x: 0 });
    expect(slides[1]!.objects[0]!.content.rows).toEqual([["In", "Out"], ["CO2", ""]]);
  });

  it("finds nothing to send right after an import, even for objects hanging off the slide", () => {
    const { base, content } = deck();
    const local = slidesFromSpectra(content, base);
    expect(local).toEqual(base.slides);
    expect(mergeSlides(base.slides, local, base.slides).localChanged).toBe(false);
  });

  it("keeps a move in Spectra and a retype in Slides of the same box", () => {
    const { base, content } = deck();
    const moved = structuredClone(content) as { slides: Array<{ objects: Array<Record<string, any>> }> };
    moved.slides[0]!.objects[1]!.x = 120;
    const local = slidesFromSpectra(moved, base);
    const remote = structuredClone(base.slides);
    remote[0]!.objects[1]!.paragraphs = [{ runs: [{ text: "Chlorophyll" }] }];
    const merged = mergeSlides(base.slides, local, remote);
    const body = merged.slides[0]!.objects.find((object) => object.id === "body_a1")!;
    expect(body.x).toBe(120);
    expect(body.paragraphs).toEqual([{ runs: [{ text: "Chlorophyll" }] }]);
    expect(merged.conflicts).toBe(0);
  });

  it("puts a box back where Spectra drew it, rotated or not", () => {
    for (const rotation of [0, 30, -90, 180]) {
      const box = { x: 100, y: 50, w: 300, h: 120, rotation };
      const scale = 1_000 / 9_144_000;
      const transform = transformFor(box, scale, 2_000_000, 500_000);
      const back = geometryOf({ objectId: "x", size: { width: { magnitude: 2_000_000 }, height: { magnitude: 500_000 } }, transform }, scale);
      expect(back.x).toBeCloseTo(100, 0);
      expect(back.y).toBeCloseTo(50, 0);
      expect(back.w).toBeCloseTo(300, 0);
      expect(back.h).toBeCloseTo(120, 0);
      expect(back.rotation).toBeCloseTo(rotation === 180 ? 180 : rotation, 0);
    }
  });

  it("creates a new Spectra slide and text box with styled runs and bullets, and keeps Spectra's chart to itself", () => {
    const { read, base, content } = deck();
    const next = structuredClone(content) as { slides: Array<Record<string, any>> };
    next.slides.push({
      id: "s-new", title: "Summary", speakerNotes: "Wrap up",
      objects: [
        { id: "t", type: "text", x: 50, y: 50, width: 400, height: 100, rotation: 0, style: { fontSize: 24 },
          content: { text: "Done\nNext", paragraphs: [{ runs: [{ text: "Done", bold: true }] }, { bullet: "numbered", level: 1, runs: [{ text: "Next" }] }] } },
        { id: "chart-1", type: "chart", x: 500, y: 50, width: 300, height: 200, rotation: 0, content: { chartType: "bar", categories: [], series: [] } },
      ],
    });
    const local = slidesFromSpectra(next, base);
    expect(local.at(-1)!.objects.map((object) => object.id)).toEqual(["t"]);
    const merged = mergeSlides(base.slides, local, base.slides);
    expect(merged.localChanged).toBe(true);
    const { slides: target, ids } = prepareTarget(merged.slides, read);
    expect(ids.get("t")).toMatch(/^sp/);
    const requests = slidesRequests(read, target);
    const kinds = requests.map((request) => Object.keys(request)[0]);
    expect(kinds.slice(0, 2)).toEqual(["createSlide", "createShape"]);
    expect(kinds).toContain("createParagraphBullets");
    const insert = requests.find((request) => "insertText" in request) as { insertText: { text: string } };
    expect(insert.insertText.text).toBe("Done\n\tNext");
    const style = requests.find((request) => "updateTextStyle" in request) as { updateTextStyle: { style: Record<string, unknown> } };
    expect(style.updateTextStyle.style).toMatchObject({ bold: true, fontSize: { magnitude: 24, unit: "PT" } });
    const back = spectraDeck(next, merged.slides, base, read.page) as { slides: Array<{ objects: Array<{ id: string }> }> };
    expect(back.slides.at(-1)!.objects.map((object) => object.id)).toEqual(["t", "chart-1"]);
  });

  it("deletes, moves and restyles what Spectra changed, and leaves Google-only objects in place", () => {
    const { read, base, content } = deck();
    const next = structuredClone(content) as { slides: Array<Record<string, any>> };
    next.slides[0]!.objects = next.slides[0]!.objects.filter((object: { id: string }) => object.id !== "shape_a1");
    next.slides[0]!.objects.find((object: { id: string }) => object.id === "pic_a1").x = 400;
    next.slides[0]!.speakerNotes = "Say goodbye";
    const merged = mergeSlides(base.slides, slidesFromSpectra(next, base), base.slides);
    const requests = slidesRequests(read, prepareTarget(merged.slides, read).slides);
    expect(requests).toContainEqual({ deleteObject: { objectId: "shape_a1" } });
    expect(requests.some((request) => "updatePageElementTransform" in request &&
      (request.updatePageElementTransform as { objectId: string }).objectId === "pic_a1")).toBe(true);
    expect(requests).toContainEqual({ insertText: { objectId: "notes_a1", insertionIndex: 0, text: "Say goodbye" } });
    expect(requests.some((request) => JSON.stringify(request).includes("vid_a1"))).toBe(false);
  });
});
