import { coordinateToAddress, normalizeRange, parseAddress, parseRange, type CellRange, type SheetsCalculation, type WorkbookSheet } from "../sheets/model";

/*
 * Where a sheet's cells fall on paper, worked out from the sheet alone. A page
 * holds whole rows and columns; a sheet a little too wide is drawn smaller,
 * a far wider one runs on over more pages, left to right and then down; frozen
 * rows and columns stand on each; and a graph is kept on one page when a page
 * can hold it.
 */

/** A row and a column nobody has sized, as the grid draws them: graphs are placed by these. */
const ROW_PIXELS = 31;
const COLUMN_PIXELS = 122;

export type SheetTracks = { rows: number[]; columns: number[]; height: (row: number) => number; width: (column: number) => number };
export type SheetPage = { rows: number[]; columns: number[]; /** Rows and columns repeated from the start of the sheet. */ headRows: number[]; headColumns: number[] };
export type SheetPlan = { landscape: boolean; scale: number; pages: SheetPage[] };

/** The paper a sheet is printed on, in CSS pixels: A4, with the margins Excel calls narrow. */
export const SHEET_PAPER = { width: 794, height: 1123, margin: 38, head: 26, foot: 22 };
/** No smaller than this to fit a page's width: below it a cell's words can't be read on paper. */
const SMALLEST = 0.6;

const sum = (list: readonly number[], size: (index: number) => number) => list.reduce((total, index) => total + size(index), 0);

/** Rows hidden by hand or by a table's filter, as the grid hides them. */
function hiddenRows(sheet: WorkbookSheet, calculated: SheetsCalculation) {
  const hidden = new Set(sheet.hiddenRows ?? []);
  for (const table of sheet.tables) {
    const range = table.filters?.length ? parseRange(table.range) : null;
    if (!range) continue;
    const { start, end } = normalizeRange(range);
    for (let row = start.row + 1; row <= end.row; row += 1)
      if (!table.filters!.every((filter) => {
        const address = coordinateToAddress({ row, column: filter.column });
        const value = calculated.get(`${sheet.id}:${address}`)?.value ?? sheet.cells[address]?.value ?? null;
        return filter.allowedValues.some((allowed) => allowed === value);
      })) hidden.add(row);
  }
  return hidden;
}

const shown = (cell: WorkbookSheet["cells"][string] | undefined) =>
  Boolean(cell && ((cell.value !== undefined && cell.value !== null && cell.value !== "") || cell.formula || cell.format?.fillColor || Object.values(cell.format?.borders ?? {}).some(Boolean)));

/** The rows and columns a sheet (or a range of it) shows, in order; empty when it holds nothing. */
export function sheetTracks(sheet: WorkbookSheet, calculated: SheetsCalculation, range?: CellRange | null): SheetTracks {
  const height = (row: number) => sheet.rowHeights?.[String(row)] ?? ROW_PIXELS;
  const width = (column: number) => sheet.columnWidths?.[String(column)] ?? COLUMN_PIXELS;
  let last = { row: -1, column: -1 };
  const reach = (row: number, column: number) => { last = { row: Math.max(last.row, row), column: Math.max(last.column, column) }; };
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const at = shown(cell) ? parseAddress(address) : null;
    if (at) reach(at.row, at.column);
  }
  for (const label of sheet.mergedRanges ?? []) {
    const merged = parseRange(label);
    if (merged && merged.start.row <= last.row && merged.start.column <= last.column) reach(Math.min(merged.end.row, last.row + 200), Math.min(merged.end.column, last.column + 50));
  }
  const hidden = hiddenRows(sheet, calculated);
  const hiddenColumns = new Set(sheet.hiddenColumns ?? []);
  if (!range) {
    for (const { position } of sheet.charts) {
      let row = 0, column = 0;
      for (let y = 0; y < position.y + position.height; row += 1) if (!hidden.has(row)) y += height(row);
      for (let x = 0; x < position.x + position.width; column += 1) if (!hiddenColumns.has(column)) x += width(column);
      reach(row - 1, column - 1);
    }
  }
  const start = range?.start ?? { row: 0, column: 0 };
  const end = range ? { row: Math.min(range.end.row, Math.max(last.row, range.start.row)), column: Math.min(range.end.column, Math.max(last.column, range.start.column)) } : last;
  const rows: number[] = [], columns: number[] = [];
  for (let row = start.row; row <= end.row; row += 1) if (!hidden.has(row)) rows.push(row);
  for (let column = start.column; column <= end.column; column += 1) if (!hiddenColumns.has(column)) columns.push(column);
  return rows.length && columns.length ? { rows, columns, height, width } : { rows: [], columns: [], height, width };
}

/** Splits a run of rows or columns into pages of at most `room`, never inside what `kept` holds together. */
function runs(list: readonly number[], size: (index: number) => number, room: number, kept: ReadonlyArray<{ from: number; to: number }>) {
  const pages: number[][] = [];
  let page: number[] = [];
  let used = 0;
  // Where each track starts, counted along the whole run.
  const starts: number[] = [];
  let at = 0;
  for (const index of list) { starts.push(at); at += size(index); }
  for (const [position, index] of list.entries()) {
    const whole = kept.find((box) => starts[position]! >= box.from - 0.5 && starts[position]! < box.to && (position === 0 || starts[position - 1]! < box.from - 0.5));
    const wanted = Math.max(size(index), whole && whole.to - starts[position]! <= room ? whole.to - starts[position]! : 0);
    if (page.length && used + wanted > room + 0.5) { pages.push(page); page = []; used = 0; }
    page.push(index);
    used += size(index);
  }
  if (page.length) pages.push(page);
  return pages;
}

export function planSheet(sheet: WorkbookSheet, tracks: SheetTracks): SheetPlan {
  const { rows, columns, height, width } = tracks;
  if (!rows.length) return { landscape: false, scale: 1, pages: [{ rows: [], columns: [], headRows: [], headColumns: [] }] };
  const wide = sum(columns, width);
  const across = (landscape: boolean) => (landscape ? SHEET_PAPER.height : SHEET_PAPER.width) - SHEET_PAPER.margin * 2;
  const landscape = wide > across(false);
  const fits = across(landscape) / wide;
  const scale = fits >= 1 ? 1 : fits >= SMALLEST ? fits : 1;
  const roomAcross = across(landscape) / scale;
  const roomDown = ((landscape ? SHEET_PAPER.width : SHEET_PAPER.height) - SHEET_PAPER.margin * 2 - SHEET_PAPER.head - SHEET_PAPER.foot) / scale;
  const frozenRows = rows.filter((row) => row < (sheet.frozenRows ?? 0));
  const frozenColumns = columns.filter((column) => column < (sheet.frozenColumns ?? 0));
  // Frozen parts that would fill half a page are a layout, not headings.
  const headRows = sum(frozenRows, height) < roomDown / 3 ? frozenRows : [];
  const headColumns = sum(frozenColumns, width) < roomAcross / 3 ? frozenColumns : [];
  const charts = sheet.charts.map(({ position }) => position);
  const down = runs(rows, height, roomDown - sum(headRows, height), charts.map((box) => ({ from: box.y, to: box.y + box.height })));
  const side = fits >= SMALLEST ? [columns] : runs(columns, width, roomAcross - sum(headColumns, width), charts.map((box) => ({ from: box.x, to: box.x + box.width })));
  return {
    landscape,
    scale,
    pages: side.flatMap((band, atSide) => down.map((page, atDown) => ({ rows: page, columns: band, headRows: atDown ? headRows : [], headColumns: atSide ? headColumns : [] }))),
  };
}
