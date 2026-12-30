"use client";

import { useMemo, type CSSProperties } from "react";
import { SheetsChartPlot } from "../components/sheets-chart-view";
import { cellVisualStyle } from "../sheets/cell-style";
import { chartPlotData } from "../sheets/chart-dataset";
import { conditionalCellCss, conditionalFormatStyles } from "../sheets/conditional-format";
import { coordinateToAddress, formatCalculatedCell, normalizeRange, parseRange, type CellRange, type SheetChart, type SheetsCalculation, type SheetsContent, type WorkbookSheet } from "../sheets/model";
import { SHEET_PAPER, type SheetPage, type SheetPlan, type SheetTracks } from "./sheet-pages";

/*
 * A sheet drawn for paper: the cells as the grid draws them, with their
 * formats, merges, tables, colours by rule and graphs, and none of the app
 * around them.
 */

type Book = { book: SheetsContent; sheet: WorkbookSheet; calculated: SheetsCalculation };

function useCells({ sheet, calculated }: Book) {
  return useMemo(() => {
    const merges = new Map<string, { anchor: string; range: CellRange }>();
    for (const label of sheet.mergedRanges ?? []) {
      const range = parseRange(label);
      if (!range) continue;
      const whole = normalizeRange(range);
      const anchor = coordinateToAddress(whole.start);
      if ((whole.end.row - whole.start.row + 1) * (whole.end.column - whole.start.column + 1) > 10_000) continue;
      for (let row = whole.start.row; row <= whole.end.row; row += 1)
        for (let column = whole.start.column; column <= whole.end.column; column += 1) merges.set(coordinateToAddress({ row, column }), { anchor, range: whole });
    }
    const tables = sheet.tables.flatMap((table) => { const range = parseRange(table.range); return range ? [normalizeRange(range)] : []; });
    const rules = conditionalFormatStyles(sheet.conditionalFormats, (address) =>
      sheet.cells[address] === undefined ? undefined : (calculated.get(`${sheet.id}:${address}`)?.value ?? sheet.cells[address]?.value));
    return { merges, tables, rules };
  }, [calculated, sheet]);
}

/** One graph, with its title over it, as it lies on the sheet. */
export function PaperChart({ book, sheet, calculated, chart, style, titled = true }: Book & { chart: SheetChart; style?: CSSProperties; titled?: boolean }) {
  const plot = useMemo(() => chartPlotData(book.sheets, sheet, chart, calculated), [book, calculated, chart, sheet]);
  return (
    <figure className="paper-sheet-chart" style={style}>
      {titled && chart.title ? <figcaption>{chart.title}</figcaption> : null}
      <div className="sheets-chart-plot"><SheetsChartPlot chart={chart} plot={plot} /></div>
    </figure>
  );
}

/** Rows and columns of a sheet as one drawing. `head` rows and columns stand first. */
export function PaperCells({ page, tracks, scale = 1, charts = true, ...given }: Book & { page: SheetPage; tracks: SheetTracks; scale?: number; charts?: boolean }) {
  const { book, sheet, calculated } = given;
  const { merges, tables, rules } = useCells(given);
  const rows = [...page.headRows, ...page.rows];
  const columns = [...page.headColumns, ...page.columns];
  const lefts = new Map<number, number>(), tops = new Map<number, number>();
  let width = 0, height = 0;
  for (const column of columns) { lefts.set(column, width); width += tracks.width(column); }
  for (const row of rows) { tops.set(row, height); height += tracks.height(row); }
  // A merge that starts on another page still covers its part of this one.
  const drawn = new Set<string>();
  const cells = rows.flatMap((row) => columns.map((column) => {
    const address = coordinateToAddress({ row, column });
    const merge = merges.get(address);
    const own = merge?.anchor ?? address;
    if (drawn.has(own)) return null;
    drawn.add(own);
    const cell = sheet.cells[own];
    const result = calculated.get(`${sheet.id}:${own}`);
    const table = tables.find(({ start, end }) => row >= start.row && row <= end.row && column >= start.column && column <= end.column);
    const text = formatCalculatedCell(cell, result, book.workbook.locale, book.workbook.date1904);
    const across = merge ? columns.filter((at) => at >= merge.range.start.column && at <= merge.range.end.column) : [column];
    const down = merge ? rows.filter((at) => at >= merge.range.start.row && at <= merge.range.end.row) : [row];
    return (
      <div
        key={address}
        className="sheets-cell"
        data-table={Boolean(table) || undefined}
        data-table-header={(table && row === table.start.row) || undefined}
        style={{
          left: lefts.get(column),
          top: tops.get(row),
          width: across.reduce((total, at) => total + tracks.width(at), 0),
          height: down.reduce((total, at) => total + tracks.height(at), 0),
          ...cellVisualStyle(cell?.format, 1, typeof (result?.value ?? cell?.value) === "number"),
          color: cell?.format?.textColor,
          backgroundColor: cell?.format?.fillColor,
          ...conditionalCellCss(rules.get(own)),
        }}
      >
        <span className={result?.error ? "text-[var(--danger)]" : undefined}>{text}</span>
      </div>
    );
  }));
  // Graphs lie by their distance from the sheet's corner; on this page that corner is off to one side.
  const before = (list: readonly number[], size: (index: number) => number, first: number | undefined) => list.reduce((total, index) => (first !== undefined && index < first ? total + size(index) : total), 0);
  const all = { rows: tracks.rows, columns: tracks.columns };
  const fromLeft = before(all.columns, tracks.width, page.columns[0]) - page.headColumns.reduce((total, at) => total + tracks.width(at), 0);
  const fromTop = before(all.rows, tracks.height, page.rows[0]) - page.headRows.reduce((total, at) => total + tracks.height(at), 0);
  return (
    <div className="paper-sheet" style={{ width: width * scale, height: height * scale }}>
      <div className="paper-sheet-cells" data-gridlines={sheet.showGridlines !== false || undefined} style={{ width, height, transform: scale === 1 ? undefined : `scale(${scale})` }}>
        {cells}
        {charts ? sheet.charts.map((chart) => {
          const box = { left: chart.position.x - fromLeft, top: chart.position.y - fromTop, width: chart.position.width, height: chart.position.height };
          if (box.left >= width || box.top >= height || box.left + box.width <= 0 || box.top + box.height <= 0) return null;
          return <PaperChart key={chart.id} {...given} chart={chart} style={{ position: "absolute", ...box }} />;
        }) : null}
      </div>
    </div>
  );
}

/** One page of a sheet, with its name above and the page's number below. */
export function SheetPaperPage({ plan, page, number, total, tracks, ...given }: Book & { plan: SheetPlan; page: SheetPage; number: number; total: number; tracks: SheetTracks }) {
  const width = plan.landscape ? SHEET_PAPER.height : SHEET_PAPER.width;
  const height = plan.landscape ? SHEET_PAPER.width : SHEET_PAPER.height;
  return (
    <div className="paper-page paper-sheet-page" data-paper-page="" style={{ width, height, padding: SHEET_PAPER.margin }}>
      <header style={{ height: SHEET_PAPER.head }}>{given.sheet.name}</header>
      {page.rows.length ? <PaperCells {...given} page={page} tracks={tracks} scale={plan.scale} /> : <p className="paper-empty">Nothing in this sheet yet</p>}
      {total > 1 ? <footer style={{ bottom: SHEET_PAPER.margin - 12 }}>{number} of {total}</footer> : null}
    </div>
  );
}
