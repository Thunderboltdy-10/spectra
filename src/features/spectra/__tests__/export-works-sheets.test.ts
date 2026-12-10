// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

const cells: Record<string, { value: string | number }> = {};
for (let row = 1; row <= 20_050; row += 1) cells[`A${row}`] = { value: row };
cells.AD1 = { value: "Far right" };

vi.mock("../data/api", () => ({
  getSpectraArtifact: async () => ({
    artifact: {
      title: "Long sheet",
      content: {
        workbook: { calculationMode: "automatic", locale: "en-GB" },
        activeSheetId: "s",
        sheets: [{ id: "s", name: "Data", cells, tables: [], charts: [], rowCount: 20_100, columnCount: 30, hiddenRows: [], hiddenColumns: [], columnWidths: {}, rowHeights: {}, mergedRanges: [], conditionalFormats: [] }],
      },
    },
  }),
  getArtifactAssets: async () => ({ assets: [] }),
}));

describe("a sheet exported as PDF", () => {
  it("prints every column in bands and says which rows a PDF can't hold", async () => {
    const { exportWorks, PDF_SHEET_ROWS } = await import("../files/export-works");
    const result = await exportWorks([{ artifactId: "a", title: "Long sheet", kind: "sheets" } as never], { format: "pdf", packing: "one", name: "Long sheet" });
    expect(result.notes).toEqual([`50 more rows of Data are in the sheet itself; a PDF holds the first ${PDF_SHEET_ROWS.toLocaleString()}.`]);
    expect(result.blob.size).toBeGreaterThan(1_000);
  }, 120_000);
});
