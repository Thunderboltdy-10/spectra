import { Workbook } from "@ariadng/office/xlsx";
import { XmlText } from "@ariadng/office/xml";
import { describe, expect, it } from "vitest";
import { xlsxArtifactContent, xlsxProjectionFromContent } from "../lenses/office-content";
import { xlsxLens } from "../lenses/xlsx-lens";

const SML = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

/** Means filled down a column, stored the way Excel stores them: one shared formula, written in the top cell only. */
async function filledDown() {
  const workbook = Workbook.create();
  const sheet = workbook.sheet("Sheet1")!;
  sheet.setCell("A1", "Trial 1");
  sheet.setCell("B1", "Trial 2");
  sheet.setCell("C1", "Mean");
  for (const [row, a, b] of [[2, 310, 320], [3, 205, 195], [4, 121, 119]] as const) {
    sheet.setCell(`A${row}`, a);
    sheet.setCell(`B${row}`, b);
    sheet.setFormula(`C${row}`, `=AVERAGE(A${row}:B${row})`);
  }
  const reopened = await Workbook.open(await workbook.save());
  const part = reopened.sheet("Sheet1")!.partName;
  const xml = await reopened.office.xml(part);
  const cells = xml.root.elements().flatMap((node) => node.elements()).flatMap((node) => node.elements());
  for (const row of [2, 3, 4]) {
    const formula = cells.find((node) => node.getAttribute("r") === `C${row}`)!.find(SML, "f")!;
    for (const child of [...formula.children]) formula.removeChild(child);
    formula.setAttribute("t", "shared");
    formula.setAttribute("si", "0");
    if (row === 2) {
      formula.setAttribute("ref", "C2:C4");
      formula.appendChild(new XmlText("AVERAGE(A2:B2)"));
    }
  }
  reopened.office.markDirty(part);
  return reopened.office.save();
}

type Cells = Record<string, Record<string, unknown>>;

async function edited(change: (cells: Cells) => void) {
  const opened = await xlsxLens.open(await filledDown());
  const content = xlsxArtifactContent(opened.projection);
  change(content.sheets[0]!.cells as unknown as Cells);
  const saved = await xlsxLens.materialize({ projection: xlsxProjectionFromContent(content, opened.projection), carry: opened.preservedCarry });
  const sheet = (await Workbook.open(saved)).sheet("Sheet1")!;
  return Object.fromEntries(["C2", "C3", "C4"].map((ref) => [ref, sheet.getFormula(ref) ?? sheet.getCell(ref) ?? null]));
}

const REST = { C3: "AVERAGE(A3:B3)", C4: "AVERAGE(A4:B4)" };

describe("replacing a formula in an Excel file", () => {
  it("puts a number a person typed where the formula was", async () => {
    expect(await edited((cells) => { cells.C3 = { value: 200 }; })).toEqual({ C2: "AVERAGE(A2:B2)", C3: 200, C4: "AVERAGE(A4:B4)" });
  });

  it("keeps the cells below when the top of a filled-down column gets a number", async () => {
    expect(await edited((cells) => { cells.C2 = { value: 300 }; })).toEqual({ C2: 300, ...REST });
  });

  it("keeps the cells below when the top of a filled-down column gets another formula", async () => {
    expect(await edited((cells) => { cells.C2 = { ...cells.C2, formula: "=MAX(A2:B2)" }; })).toEqual({ C2: "MAX(A2:B2)", ...REST });
  });

  it("keeps the cells below when the top of a filled-down column is emptied", async () => {
    expect(await edited((cells) => { delete cells.C2; })).toEqual({ C2: null, ...REST });
  });

  it("keeps the other means when the row at the top of a filled-down column is deleted", async () => {
    const opened = await xlsxLens.open(await filledDown());
    const saved = await xlsxLens.mutate(opened.preservedCarry, { kind: "ai-edit", operations: [{ kind: "mutate-sheet-axis", sheetId: opened.projection.sheets[0]!.id, axis: "row", at: 1, delta: -1 }] });
    const sheet = (await Workbook.open(saved)).sheet("Sheet1")!;
    expect([sheet.getCell("A2"), sheet.getFormula("C2"), sheet.getFormula("C3"), sheet.getFormula("C4")]).toEqual([205, "AVERAGE(A2:B2)", "AVERAGE(A3:B3)", null]);
  });

  it("turns a formula into its own result when the page shows only the number", async () => {
    expect(await edited((cells) => { cells.C3 = { value: 0 }; })).toEqual({ C2: "AVERAGE(A2:B2)", C3: 0, C4: "AVERAGE(A4:B4)" });
  });

  it("empties a cell whose contents were deleted but which keeps its look", async () => {
    const opened = await xlsxLens.open(await filledDown());
    const content = xlsxArtifactContent(opened.projection);
    const cells = content.sheets[0]!.cells;
    cells.A3 = { format: { bold: true } };
    cells.C4 = { format: { bold: true } };
    const saved = await xlsxLens.materialize({ projection: xlsxProjectionFromContent(content, opened.projection), carry: opened.preservedCarry });
    const sheet = (await Workbook.open(saved)).sheet("Sheet1")!;
    expect([sheet.getCell("A3"), sheet.getCell("C4"), sheet.getFormula("C4")]).toEqual([null, null, null]);
    expect(sheet.getCellStyle("A3").font.bold).toBe(true);
  });
});
