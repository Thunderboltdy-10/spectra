/* eslint-disable spectra/no-raw-hex-in-styles -- Native PowerPoint fixture colors, not UI styles. */
import { describe, expect, it } from "vitest";
import { chartGrid, gridChart, wholeTable } from "../presentation/chart-grid";
import { changeTable, emptyCellLook, tableArrangement, withCellParagraphs } from "../presentation/table";
import type { PresentationObject, PresentationTableCell } from "../presentation/model";

const cell = (text: string, run: Record<string, unknown> = {}): PresentationTableCell => ({ text, paragraphs: text ? [{ runs: [{ text, ...run }] }] : [] });

describe("a table on a slide", () => {
  const table = (): { object: PresentationObject; rows: PresentationTableCell[][] } => {
    const rows = [[cell("Temp", { bold: true }), cell("Rate", { bold: true })], [cell("10", { fontSizePt: 12 }), cell("1", { fontSizePt: 14 })]];
    return { rows, object: { id: "t", type: "table", x: 0, y: 0, width: 400, height: 100, rotation: 0, content: { rows, nativeLook: { columns: [0.75, 0.25], rows: [0.4, 0.6] } } } };
  };

  it("grows by a row like the one it stands by", () => {
    const { object, rows } = table();
    rows[1]![0]!.style = { fill: "#eeeeee" };
    expect(changeTable(object, rows, { line: "row", add: "after", at: { row: 1, column: 1 } })).toEqual({ row: 2, column: 1 });
    expect(rows[2]).toEqual([{ text: "", style: { fill: "#eeeeee" } }, { text: "" }]);
    expect(object.height).toBe(160);
    expect((object.content as { nativeLook: { rows: number[] } }).nativeLook.rows.map((share) => Math.round(share * 1000))).toEqual([250, 375, 375]);
  });

  it("shares its width with a new column, and gives it back", () => {
    const { object, rows } = table();
    changeTable(object, rows, { line: "column", add: "before", at: { row: 0, column: 1 } });
    expect(rows.map((row) => row.map(({ text }) => text))).toEqual([["Temp", "", "Rate"], ["10", "", "1"]]);
    expect(object.width).toBe(400);
    expect((object.content as { nativeLook: { columns: number[] } }).nativeLook.columns).toEqual([0.6, 0.2, 0.2]);
    expect(changeTable(object, rows, { line: "column", at: { row: 0, column: 1 } })).toEqual({ row: 0, column: 1 });
    expect((object.content as { nativeLook: { columns: number[] } }).nativeLook.columns).toEqual([0.75, 0.25]);
  });

  it("keeps its last row, and a merged table as it is", () => {
    const { object, rows } = table();
    rows.pop();
    expect(changeTable(object, rows, { line: "row", at: { row: 0, column: 0 } })).toBeUndefined();
    rows[0]![0]!.colSpan = 2;
    expect(changeTable(object, rows, { line: "row", add: "after", at: { row: 0, column: 0 } })).toBeUndefined();
  });

  it("gives an empty cell the look of its column before its row, and never the heading's", () => {
    const { rows } = table();
    rows.push([cell(""), cell("")]);
    expect(emptyCellLook(rows, { row: 2, column: 1 })).toEqual({ fontSizePt: 14 });
    rows[1]![1] = cell("");
    expect(emptyCellLook(rows, { row: 1, column: 1 })).toEqual({ fontSizePt: 12 });
    rows[0]!.push(cell(""));
    expect(emptyCellLook(rows, { row: 0, column: 2 })).toEqual({ bold: true });
  });

  it("holds words until they are formatted", () => {
    expect(withCellParagraphs({ text: "a" }, [{ runs: [{ text: "b" }] }, { runs: [{ text: "c" }] }])).toEqual({ text: "b\nc" });
    expect(withCellParagraphs({ text: "a" }, [{ runs: [{ text: "b", bold: true }] }])).toEqual({ text: "b", paragraphs: [{ runs: [{ text: "b", bold: true }] }] });
    expect(withCellParagraphs(cell("a"), [{ runs: [] }])).toEqual({ text: "", paragraphs: [] });
  });

  it("knows which rows and columns are the old ones", () => {
    const old = [["Temp", "Rate"], ["10", "1"], ["20", "4"]];
    expect(tableArrangement(old, [["Temp", "Rate"], ["10", "1"], ["", ""], ["20", "4"]])).toEqual({ columns: [{ from: 0 }, { from: 1 }], rows: [{ from: 0 }, { from: 1 }, { from: 1, fresh: true }, { from: 2 }] });
    expect(tableArrangement(old, [["Temp", "Trial", "Rate"], ["10", "", "1"], ["20", "", "4"]])!.columns).toEqual([{ from: 0 }, { from: 0, fresh: true }, { from: 1 }]);
    expect(tableArrangement(old, [["Temp", "Rate"], ["20", "4"]])!.rows).toEqual([{ from: 0 }, { from: 2 }]);
    expect(tableArrangement(old, [["Temp", "Rate"], ["10", "2"], ["20", "4"]])).toBeUndefined();
    expect(tableArrangement(old, [[{ text: "Both", colSpan: 2 }], ["10", "1"]])).toBeUndefined();
  });
});

describe("a graph's numbers", () => {
  const chart = { chartType: "column" as const, title: "By pH", categories: ["5", "6"], series: [{ id: "s", name: "Rate", categories: ["5", "6"], values: [2, 4] }] };

  it("are a grid and come back the same", () => {
    expect(chartGrid(chart)).toEqual([["", "Rate"], ["5", "2"], ["6", "4"]]);
    expect(gridChart(chartGrid(chart), chart)).toEqual(chart);
  });

  it("take a pasted table, a comma for a point, and leave out what is empty", () => {
    const next = gridChart([["", "Trial 1", "Trial 2", ""], ["5", "2,5", "3", ""], ["", "", "", ""], ["7", "-1", "x", ""]], chart);
    expect(next).toEqual({ ...chart, categories: ["5", "7"], series: [{ id: "s", name: "Trial 1", categories: ["5", "7"], values: [2.5, -1] }, { name: "Trial 2", categories: ["5", "7"], values: [3, 0] }] });
  });

  it("know a copied table with its headings from a run of numbers", () => {
    expect(wholeTable([["pH", "Rate"], ["5", "2,4"]])).toBe(true);
    expect(wholeTable([["", "Trial 1", "Trial 2"], ["5", "2.4", ""]])).toBe(true);
    expect(wholeTable([["5", "2.4"], ["6", "5.1"]])).toBe(false);
    expect(wholeTable([["5"], ["6"]])).toBe(false);
    expect(wholeTable([["pH", "Rate"], ["low", "slow"]])).toBe(false);
  });

  it("keep the sets a pie doesn't draw", () => {
    const pie = { ...chart, chartType: "pie" as const, series: [...chart.series, { name: "Again", categories: ["5", "6"], values: [7, 8] }] };
    expect(chartGrid(pie)[0]).toEqual(["", "Rate"]);
    expect(gridChart([["", "Rate"], ["5", "2"], ["6", "4"], ["7", "9"]], pie).series[1]!.values).toEqual([7, 8, 0]);
  });
});
