import { describe, expect, it } from "vitest";
import { artifactContentSchemas } from "../artifacts/schemas";
import { applySheetsEdits, sheetRangeText, sheetsFromSpec, type CellInput, type SheetsEditOp } from "../ai/harness/authoring/sheets";
import { bestFit, chartPlotData, errorBarCells, suggestChart } from "../sheets/chart-dataset";
import { parseRange, sheetsCalculation } from "../sheets/model";

function sheet(rows: CellInput[][]) {
  const { content } = sheetsFromSpec({ sheets: [{ name: "Data", rows }] });
  return { content, sheet: content.sheets[0]!, calculated: sheetsCalculation(content) };
}
const suggest = (rows: CellInput[][], range: string) => {
  const book = sheet(rows);
  return suggestChart(book.sheet, parseRange(range)!, book.calculated);
};

const lab = [["Mass (g)", "Mean time (s)", "SD (s)"], [1, 2.1, 0.1], [2, 3.9, 0.2], [3, 6.2, 0.15], [4, 7.8, 0.3]];

describe("the chart made from a selection", () => {
  it("graphs one measurement against another, with units on the axes and the spread as error bars", () => {
    expect(suggest(lab, "A1:C5")).toEqual({
      type: "scatter", sourceRange: "A1:B5", title: "Mean time against mass", xTitle: "Mass (g)", yTitle: "Mean time (s)", errorBars: "C2:C5",
    });
  });
  it("compares named groups in columns and follows years in a line", () => {
    expect(suggest([["Group", "Mean"], ["Control", 4], ["Treated", 7]], "A1:B3")).toMatchObject({ type: "column", title: "Mean by group", sourceRange: "A1:B3" });
    expect(suggest([["Year", "Population"], [2001, 4], [2002, 7]], "A1:B3")).toMatchObject({ type: "line", title: "Population by year" });
  });
  it("gives each series its own spread, and keeps a spread that pairs with none as a column", () => {
    expect(suggest([["x", "A", "B", "SD A", "SD B"], [1, 2, 3, 0.1, 0.2], [2, 3, 5, 0.1, 0.2]], "A1:E3")).toMatchObject({ sourceRange: "A1:C3", errorBars: "D2:E3" });
    expect(suggest([["x", "A", "B", "C", "SD A", "SD B"], [1, 2, 3, 4, 0.1, 0.2], [2, 3, 5, 6, 0.1, 0.2]], "A1:F3").errorBars).toBeUndefined();
  });
  it("never takes a header for an uncertainty", () => {
    const book = sheet(lab);
    expect(errorBarCells(book.sheet, parseRange("C1:C5")!, book.calculated)).toBe("C2:C5");
    expect(errorBarCells(book.sheet, parseRange("C2:C5")!, book.calculated)).toBe("C2:C5");
  });
});

describe("the best-fit line", () => {
  it("matches Excel's SLOPE, INTERCEPT and RSQ", () => {
    const { content } = sheetsFromSpec({ sheets: [{ name: "Data", rows: [...lab, ["=SLOPE(B2:B5,A2:A5)", "=INTERCEPT(B2:B5,A2:A5)", "=RSQ(B2:B5,A2:A5)"]] }] });
    const calculated = sheetsCalculation(content);
    const value = (address: string) => Number(calculated.get(`${content.sheets[0]!.id}:${address}`)!.value);
    const fit = bestFit([[1, 2.1], [2, 3.9], [3, 6.2], [4, 7.8]])!;
    expect(fit.slope).toBeCloseTo(value("A6"), 10);
    expect(fit.intercept).toBeCloseTo(value("B6"), 10);
    expect(fit.rSquared).toBeCloseTo(value("C6"), 10);
  });
  it("needs two different x values", () => {
    expect(bestFit([[1, 2]])).toBeNull();
    expect(bestFit([[1, 2], [1, 3]])).toBeNull();
  });
});

describe("charts the AI makes", () => {
  const edit = (content: unknown, ...ops: SheetsEditOp[]) => applySheetsEdits(content, ops).content;

  it("stands beside the data, names its axes and reads back the line", () => {
    const { content } = sheet(lab);
    const made = edit(content, { op: "add_chart", type: "scatter", range: "A1:B5", title: "Time against mass", trendline: true, errorBars: "C1:C5" });
    const [chart] = made.sheets[0]!.charts;
    expect(chart).toMatchObject({ xTitle: "Mass (g)", yTitle: "Mean time (s)", trendline: true, errorBars: "C2:C5" });
    expect(chart!.position.x).toBeGreaterThanOrEqual(3 * 122);
    expect(sheetRangeText(made)).toContain('1. "Time against mass" scatter of A1:B5, x axis "Mass (g)", y axis "Mean time (s)", error bars C2:C5, best fit y = 1.94x + 0.15, R² = 0.9957');
    // What the page and the AI may set is what a workbook may hold.
    expect(artifactContentSchemas.sheets.parse(made).sheets[0]!.charts[0]).toEqual(chart);
    const plot = chartPlotData(made.sheets, made.sheets[0]!, chart!, sheetsCalculation(made));
    expect(plot.errors).toEqual([[0.1, 0.2, 0.15, 0.3]]);
  });
  it("puts a second chart clear of the first, and changes or deletes one by its title or number", () => {
    const { content } = sheet(lab);
    const add = (title: string): SheetsEditOp => ({ op: "add_chart", type: "line", range: "A1:B5", title });
    const two = edit(content, add("One"), add("Two"));
    const [one, second] = two.sheets[0]!.charts;
    expect(second!.position.y).toBeGreaterThanOrEqual(one!.position.y + one!.position.height);
    const changed = edit(two, { op: "edit_chart", chart: "two", type: "scatter", yTitle: null, range: "A1:C5" }, { op: "delete_chart", chart: 1 });
    expect(changed.sheets[0]!.charts).toHaveLength(1);
    expect(changed.sheets[0]!.charts[0]).toMatchObject({ title: "Two", type: "scatter", sourceRange: "A1:C5", xTitle: "Mass (g)" });
    expect(changed.sheets[0]!.charts[0]!.yTitle).toBeUndefined();
    expect(() => edit(two, { op: "delete_chart", chart: "Three" })).toThrow(/1\. "One", 2\. "Two"/);
  });
});
