import { Workbook } from "@ariadng/office/xlsx";
import { describe, expect, it } from "vitest";
import { sheetGraphs } from "../../../../shared/embed-sections";
import { calculateWorkbook, normalizeSheetsContent, parseRange } from "../sheets/model";
import { chartDataset } from "../sheets/chart-dataset";
import { hasOlderXlsxReading, xlsxArtifactContent, xlsxContentReadAgain, xlsxProjectionUpdateFromContent } from "./office-content";
import { xlsxLens } from "./xlsx-lens";

async function fileWithGraph() {
  const book = Workbook.create();
  const sheet = book.sheet("Sheet1")!;
  for (const [cell, value] of [["A1", "Month"], ["B1", "Rain"], ["A2", "Jan"], ["B2", 52], ["A3", "Feb"], ["B3", 41]] as const) sheet.setCell(cell, value);
  const opened = await xlsxLens.open(await book.save());
  const bytes = await xlsxLens.mutate(opened.preservedCarry, { kind: "ai-edit", operations: [
    { kind: "upsert-chart", sheetId: opened.projection.sheets[0]!.id, chart: { id: "rain", type: "column", sourceRange: "Sheet1!$A$1:$B$3", title: "Rain by month", position: { x: 200, y: 40, width: 400, height: 240 } } },
  ] });
  return xlsxLens.open(bytes);
}

describe("an Excel file's graphs", () => {
  it("reads cells Excel names with $", () => {
    expect(parseRange("$A$1:$B$3")).toEqual(parseRange("A1:B3"));
    expect(parseRange("$C5")).toEqual(parseRange("C5"));
    expect(parseRange("A$$1")).toBeNull();
  });

  it("are on the page, with their numbers, and can be chosen to show elsewhere", async () => {
    const { projection } = await fileWithGraph();
    const page = normalizeSheetsContent(xlsxArtifactContent(projection));
    expect(sheetGraphs(page).map(({ name }) => name)).toEqual(["Rain by month"]);
    expect(chartDataset(page.sheets[0]!, page.sheets[0]!.charts[0]!, calculateWorkbook(page)).data).toEqual([{ Month: "Jan", Rain: 52 }, { Month: "Feb", Rain: 41 }]);
    expect(hasOlderXlsxReading(page)).toBe(false);
  });

  it("stay in the file and come back to a page made when they were left out", async () => {
    const { projection } = await fileWithGraph();
    const page = normalizeSheetsContent(xlsxArtifactContent(projection));
    const { reading: _reading, ...binding } = page.nativeBinding!;
    const older = { ...page, nativeBinding: binding, sheets: page.sheets.map((sheet) => ({ ...sheet, charts: [], cells: { ...sheet.cells, B2: { value: 60 } } })) };
    const removes = (content: unknown) => xlsxProjectionUpdateFromContent(content, projection).operations.filter(({ kind }) => kind === "remove-chart").length;
    expect(hasOlderXlsxReading(older)).toBe(true);
    expect(removes(older)).toBe(0);
    const again = xlsxContentReadAgain(older, projection);
    expect(hasOlderXlsxReading(again)).toBe(false);
    expect(sheetGraphs(again)).toHaveLength(1);
    expect((again.sheets[0] as unknown as typeof page.sheets[number]).cells.B2).toEqual({ value: 60 });
    // Taken away on a page that shows it, it goes from the file too.
    expect(removes({ ...page, sheets: page.sheets.map((sheet) => ({ ...sheet, charts: [] })) })).toBe(1);
  });
});
