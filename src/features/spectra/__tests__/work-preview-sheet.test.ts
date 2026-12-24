import { describe, expect, it } from "vitest";
import { sheetFace, workPreview } from "../artifacts/work-preview";

/* A sheet is saved with its cells packed in chunks. Its card reads that saved
   copy, and must show the corner rather than an empty sheet. */
describe("a sheet's card", () => {
  const cells: Array<[string, unknown]> = [
    ["A1", { value: "Item" }],
    ["B1", { value: "Due" }],
    ["A2", { value: "Rent" }],
    ["B2", { value: 46027, format: { numberFormat: "date" } }],
  ];
  const sheet = (stored: unknown) => ({ activeSheetId: "s", sheets: [{ id: "s", cells: stored }] });

  it("shows the corner of a saved sheet, with dates as dates", () => {
    const saved = workPreview("sheets", sheet({ encoding: "spectra-sheet-cells-v1", chunks: [cells.slice(0, 3), cells.slice(3)] }));
    expect(saved).toMatchObject({ kind: "grid", rows: [["Item", "Due", "", ""], ["Rent", expect.stringMatching(/2026/), "", ""]] });
    expect(workPreview("sheets", sheet(Object.fromEntries(cells)))).toEqual(saved);
  });

  it("has no face when nothing is written", () => {
    expect(workPreview("sheets", sheet({ encoding: "spectra-sheet-cells-v1", chunks: [] }))).toBeNull();
  });

  it("shows what a formula comes to, not the empty result an edited file keeps", async () => {
    const numbers = { A1: { value: "Rate" }, A2: { value: 1.2 }, A3: { value: 9.9 }, B1: { value: "Mean" },
      B2: { value: 0, formula: "=AVERAGE(A2:A3)", nativeFormulaSupport: "recognized" }, B3: { value: 0, formula: "=B2/0" } };
    expect(await sheetFace(sheet(numbers))).toEqual({ kind: "grid", rows: [["Rate", "Mean", "", ""], ["1.2", "5.55", "", ""], ["9.9", "#DIV/0!", "", ""]] });
    expect(await sheetFace(sheet(Object.fromEntries(cells)))).toEqual(workPreview("sheets", sheet(Object.fromEntries(cells))));
  });
});
