/* eslint-disable spectra/no-raw-hex-in-styles -- Native workbook fixture colors, not UI styles. */
import { writeFileSync } from "node:fs";
import { Workbook } from "@ariadng/office/xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { xlsxArtifactContent, xlsxProjectionFromContent } from "../lenses/office-content";
import type { XlsxProjection } from "../lenses/projection-contracts";
import { xlsxLens } from "../lenses/xlsx-lens";
import type { SheetsContent } from "../sheets/model";
import { officeFileProblems } from "./support/office-validity";

/** A sheet as a small program writes it: only the cells, the margins and the settings behind them, and no word about what `r:` means. */
async function bareWorkbook() {
  const workbook = Workbook.create();
  const sheet = workbook.sheets()[0]!;
  [["Mass (g)", "Time (s)", "Group"], [1, 2.1, "A"], [2, 3.9, "B"], [3, 6.2, "A"]].forEach((row, r) => row.forEach((value, c) => sheet.setCell(`${"ABC"[c]}${r + 1}`, value)));
  const files = unzipSync(await workbook.save());
  const name = Object.keys(files).find((path) => /worksheets\/sheet1\.xml$/.test(path))!;
  const data = strFromU8(files[name]!).match(/<sheetData>[\s\S]*<\/sheetData>/)![0];
  const xml = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr/></sheetPr><dimension ref="A1"/><sheetFormatPr defaultRowHeight="15"/>${data}<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><headerFooter/></worksheet>`;
  return zipSync({ ...files, [name]: strToU8(xml) });
}

/** For a look at the files themselves, with Excel or against the official schemas. */
const OUT = process.env.SPECTRA_OFFICE_OUT;
function keep(name: string, payload: Uint8Array) {
  if (OUT) writeFileSync(`${OUT}/${name}.xlsx`, payload);
  return payload;
}

async function edited(payload: Uint8Array, change: (sheet: SheetsContent["sheets"][number], content: SheetsContent) => void) {
  const opened = await xlsxLens.open(payload);
  const content = xlsxArtifactContent(opened.projection as XlsxProjection);
  change(content.sheets[0]!, content);
  return xlsxLens.materialize({ projection: xlsxProjectionFromContent(content, opened.projection as XlsxProjection), carry: opened.preservedCarry });
}

const edits: Record<string, (sheet: SheetsContent["sheets"][number], content: SheetsContent) => void> = {
  chart: (sheet) => { sheet.charts.push({ id: "c", type: "scatter", sourceRange: "A1:B4", title: "Time against mass", xTitle: "Mass (g)", trendline: true, position: { x: 400, y: 10, width: 480, height: 300 } }); },
  histogram: (sheet) => { sheet.charts.push({ id: "h", type: "histogram", sourceRange: "B1:B4", title: "Times", position: { x: 400, y: 400, width: 480, height: 300 } }); },
  table: (sheet) => { sheet.tables.push({ id: "t", name: "Trials", range: "A1:C4", filters: [{ column: 2, allowedValues: ["A"] }], sort: { column: 0, direction: "desc" } }); },
  merge: (sheet) => { sheet.mergedRanges = ["A6:C6"]; },
  frozen: (sheet) => { sheet.frozenRows = 1; sheet.frozenColumns = 1; },
  sizes: (sheet) => { sheet.columnWidths = { "0": 200, "4": 60 }; sheet.rowHeights = { "1": 60 }; sheet.hiddenRows = [2]; sheet.hiddenColumns = [1]; },
  colour: (sheet) => { sheet.tabColor = "#169b69"; },
  view: (sheet) => { sheet.showGridlines = false; sheet.showHeadings = false; },
  rule: (sheet) => { sheet.conditionalFormats = [{ id: "r", range: "B2:B4", kind: "cell_is", operator: "greater_than", value: 3, fillColor: "#ffcc00" }, { id: "s", range: "A2:A4", kind: "color_scale", minimumColor: "#ffffff", maximumColor: "#169b69" }]; },
  list: (sheet) => { sheet.cells.C2 = { ...sheet.cells.C2, validation: { kind: "list", options: ["A", "B"], rejectInvalid: true } }; },
  note: (sheet) => { sheet.cells.A1 = { ...sheet.cells.A1, note: "Weighed twice" }; },
  format: (sheet) => { sheet.cells.B2 = { ...sheet.cells.B2, format: { bold: true, numberFormat: "percent", fillColor: "#eeeeee", align: "center", wrap: true } }; },
  far: (sheet) => { sheet.cells.H40 = { formula: "=SUM(B2:B4)" }; },
  names: (_, content) => { content.workbook.namedRanges = { Times: "Sheet1!B2:B4" }; },
  sheet: (sheet, content) => { content.sheets.push({ ...sheet, id: "second", name: "Second", cells: { A1: { value: 1 } }, tables: [], charts: [{ id: "c2", type: "column", sourceRange: "Sheet1!A1:B4", title: "Elsewhere", position: { x: 40, y: 40, width: 480, height: 300 } }] }); },
};

describe("an Excel file Spectra has written to", () => {
  it("is one Excel opens without repairing it, whatever was changed", async () => {
    const start = await bareWorkbook();
    expect(officeFileProblems(start)).toEqual([]);
    const problems: Record<string, string[]> = {};
    for (const [name, change] of Object.entries(edits)) {
      const found = officeFileProblems(keep(name, await edited(start, change)));
      if (found.length) problems[name] = found;
    }
    expect(problems).toEqual({});
  });

  it("stays so when everything is changed, one save after another and all at once", async () => {
    let payload: Uint8Array = await bareWorkbook();
    for (const [name, change] of Object.entries(edits).reverse()) {
      payload = await edited(payload, change);
      expect([name, officeFileProblems(payload)]).toEqual([name, []]);
    }
    const together = await edited(await bareWorkbook(), (sheet, content) => { for (const change of Object.values(edits)) change(sheet, content); });
    expect(officeFileProblems(keep("together", together))).toEqual([]);
  });

  it("sorts and filters a table that is there, and keeps the formula its column fills down", async () => {
    const files = unzipSync(await edited(await bareWorkbook(), edits.table!));
    const part = Object.keys(files).find((path) => /tables\/table\d+\.xml$/.test(path))!;
    const before = zipSync({ ...files, [part]: strToU8(strFromU8(files[part]!).replace(/(<tableColumn id="2"[^>]*?)\/>/, "$1><calculatedColumnFormula>A2*2</calculatedColumnFormula></tableColumn>")) });
    const after = await edited(before, (sheet) => { sheet.tables[0] = { ...sheet.tables[0]!, sort: { column: 1, direction: "desc" }, filters: [{ column: 2, allowedValues: ["B"] }] }; });
    expect(officeFileProblems(keep("sorted", after))).toEqual([]);
    const xml = strFromU8(unzipSync(after)[part]!);
    expect(xml).toContain('<sortState ref="A2:C4"><sortCondition descending="1" ref="B2:B4"/></sortState>');
    expect(xml).toContain("<calculatedColumnFormula>A2*2</calculatedColumnFormula>");
    const table = ((await xlsxLens.open(after)).projection as XlsxProjection).sheets[0]!.tables![0]!;
    expect(table).toMatchObject({ sort: { column: 1, direction: "desc" }, filters: [{ column: 2, allowedValues: ["B"] }] });
  });

  it("gives a colour rule the colour Excel paints", async () => {
    const styles = strFromU8(unzipSync(await edited(await bareWorkbook(), edits.rule!))["xl/styles.xml"]!);
    expect(styles).toMatch(/<bgColor rgb="FFFFCC00"\/>/);
  });

  it("says how far the sheet reaches once cells are written further out", async () => {
    const sheet = strFromU8(unzipSync(await edited(await bareWorkbook(), edits.far!))["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<dimension ref="A1:H40"/>');
  });

  it("puts right a file an earlier Spectra left without saying what r: means", async () => {
    const files = unzipSync(await edited(await bareWorkbook(), edits.chart!));
    const broken = zipSync({ ...files, "xl/worksheets/sheet1.xml": strToU8(strFromU8(files["xl/worksheets/sheet1.xml"]!).replace(/ xmlns:r="[^"]*"/, "")) });
    expect(officeFileProblems(broken)).not.toEqual([]);
    const after = await edited(broken, (sheet) => { sheet.cells.A2 = { value: 5 }; });
    expect(officeFileProblems(after)).toEqual([]);
    expect(((await xlsxLens.open(after)).projection as XlsxProjection).sheets[0]!.charts).toHaveLength(1);
  });

  it("keeps a table's columns named after their headers when one is renamed, emptied, or a column is added", async () => {
    const table = await edited(await bareWorkbook(), edits.table!);
    const columns = (payload: Uint8Array) => {
      const files = unzipSync(payload);
      const xml = strFromU8(files[Object.keys(files).find((path) => /tables\/table\d+\.xml$/.test(path))!]!);
      return { ref: xml.match(/ ref="([^"]*)"/)![1], count: xml.match(/<tableColumns count="(\d+)"/)![1], names: [...xml.matchAll(/<tableColumn [^>]*name="([^"]*)"/g)].map((match) => match[1]) };
    };
    const header = async (payload: Uint8Array) => ((await xlsxLens.open(payload)).projection as XlsxProjection).sheets[0]!.cells.filter((cell) => /^[A-D]1$/.test(cell.ref)).map((cell) => cell.value);
    const renamed = await edited(table, (sheet) => { sheet.cells.B1 = { value: "Fall time" }; });
    expect(columns(renamed).names).toEqual(["Mass (g)", "Fall time", "Group"]);
    const emptied = await edited(table, (sheet) => { delete sheet.cells.B1; });
    expect(columns(emptied).names).toEqual(["Mass (g)", "Column2", "Group"]);
    expect(await header(emptied)).toEqual(["Mass (g)", "Column2", "Group"]);
    const wider = await edited(table, (sheet) => { sheet.cells.D1 = { value: 2001 }; sheet.cells.D2 = { value: 7 }; sheet.tables[0]!.range = "A1:D4"; });
    expect(columns(wider)).toEqual({ ref: "A1:D4", count: "4", names: ["Mass (g)", "Time (s)", "Group", "2001"] });
    expect(await header(wider)).toEqual(["Mass (g)", "Time (s)", "Group", "2001"]);
  });

  it("leaves a table's own Excel style alone", async () => {
    const files = unzipSync(await edited(await bareWorkbook(), (sheet) => { edits.table!(sheet, {} as SheetsContent); sheet.tables[0]!.style = "striped"; }));
    const part = Object.keys(files).find((path) => /tables\/table\d+\.xml$/.test(path))!;
    const styled = zipSync({ ...files, [part]: strToU8(strFromU8(files[part]!).replace("TableStyleMedium2", "TableStyleDark9")) });
    const after = await edited(styled, (sheet) => { sheet.cells.A2 = { value: 5 }; sheet.tables[0]!.sort = { column: 0, direction: "asc" }; });
    expect(strFromU8(unzipSync(after)[part]!)).toContain("TableStyleDark9");
  });
});
