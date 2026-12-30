import { normalizeCodeContent } from "../code/model";
import { documentChartOf, type DocumentChart } from "../lenses/document-chart";
import { chartPlotData } from "../sheets/chart-dataset";
import { conditionalFormatStyles } from "../sheets/conditional-format";
import { coordinateToAddress, formatCalculatedCell, normalizeRange, parseRange, type SheetChart, type SheetsCalculation, type SheetsContent, type WorkbookSheet } from "../sheets/model";
import type { EmbedSection } from "../../../../shared/embed-sections";
import type { ReadyEmbed } from "./embed-loads";
import type { ExportNotes } from "./export-notes";
import { codeKey, embedBlocks, embeddedSheet, type Stills } from "./paper-embed";
import { sheetTracks } from "./sheet-pages";

/*
 * What an embed becomes in an Office file: the thing itself where Office has
 * it (cells a table, a graph a chart, text text, code styled text), a sharp
 * picture where it hasn't.
 */

type Json = Record<string, unknown>;
export type OfficeCell = { text: string; bold?: boolean; italic?: boolean; color?: string; fill?: string; align?: string; rowSpan?: number; colSpan?: number };
export type OfficeTable = { kind: "table"; rows: OfficeCell[][]; /** In the sheet's own pixels. */ widths: number[]; lines: boolean };
export type OfficeChart = { kind: "chart"; chart: DocumentChart; width: number; height: number };
export type OfficePiece =
  | OfficeTable
  | OfficeChart
  | { kind: "blocks"; blocks: Json[] }
  | { kind: "code"; source: string; language?: string }
  | { kind: "missing"; title: string; why: string }
  /** Drawn: see `withLoneParts`. */
  | { kind: "picture" };

/** More columns than this are too narrow to read as a table on a page. */
const MOST_COLUMNS = 14;
const hex = (value: unknown) => (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined);

/** A sheet's graph as its numbers, or nothing where Office's plain graphs can't say it. */
export function sheetChartData({ book, sheet, calculated, chart }: { book: SheetsContent; sheet: WorkbookSheet; calculated: SheetsCalculation; chart: SheetChart }): DocumentChart | null {
  if (chart.type === "combo") return null;
  const plot = chartPlotData(book.sheets, sheet, chart, calculated, book.workbook.locale);
  const named = { ...(chart.title ? { title: chart.title } : {}), ...(chart.xTitle ? { xTitle: chart.xTitle } : {}), ...(chart.yTitle ? { yTitle: chart.yTitle } : {}) };
  if (plot.histogram)
    return documentChartOf({ type: "column", ...named, categories: plot.histogram.map(({ bucket }) => bucket), series: [{ name: chart.title || "Count", values: plot.histogram.map(({ count }) => count) }], showLegend: false });
  const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  return documentChartOf({
    type: chart.type,
    ...named,
    categories: plot.data.map((row) => String(row[plot.category] ?? "").slice(0, 300)),
    series: plot.keys.map((key, index) => {
      const errors = plot.errors?.[index]?.map((error) => Math.abs(error ?? 0));
      return { name: key.slice(0, 300), values: plot.data.map((row) => number(row[key])), ...(errors?.some(Boolean) ? { errors } : {}) };
    }),
    ...(chart.trendline ? { trendline: true } : {}),
    ...(typeof chart.showLegend === "boolean" ? { showLegend: chart.showLegend } : {}),
  });
}

type Shown = { book: SheetsContent; sheet: WorkbookSheet; calculated: SheetsCalculation; tracks: NonNullable<ReturnType<typeof sheetTracks>>; rows: number[] };

/** Cells as a table, with what each shows, its colours and its merges. */
export function cellsTable({ book, sheet, calculated, tracks, rows }: Shown): OfficeTable {
  const merged = new Map<string, { row: number; column: number; rowSpan: number; colSpan: number } | null>();
  const first = (list: readonly number[], from: number, to: number) => list.filter((at) => at >= from && at <= to);
  for (const label of sheet.mergedRanges ?? []) {
    const range = parseRange(label);
    if (!range) continue;
    const { start, end } = normalizeRange(range);
    const down = first(rows, start.row, end.row), across = first(tracks.columns, start.column, end.column);
    for (const row of down) for (const column of across) merged.set(`${row}:${column}`, row === down[0] && column === across[0] ? { row: start.row, column: start.column, rowSpan: down.length, colSpan: across.length } : null);
  }
  const rules = conditionalFormatStyles(sheet.conditionalFormats, (address) =>
    sheet.cells[address] === undefined ? undefined : (calculated.get(`${sheet.id}:${address}`)?.value ?? sheet.cells[address]?.value));
  const headers = sheet.tables.flatMap((table) => { const range = parseRange(table.range); return range ? [normalizeRange(range)] : []; });
  return {
    kind: "table",
    lines: sheet.showGridlines !== false,
    widths: tracks.columns.map((column) => tracks.width(column)),
    rows: rows.map((row) => tracks.columns.flatMap((column) => {
      const merge = merged.get(`${row}:${column}`);
      if (merge === null) return [];
      const address = coordinateToAddress(merge ? { row: merge.row, column: merge.column } : { row, column });
      const cell = sheet.cells[address], result = calculated.get(`${sheet.id}:${address}`), format = cell?.format;
      const rule = rules.get(address);
      const heads = headers.some(({ start, end }) => row === start.row && column >= start.column && column <= end.column);
      const color = hex(rule?.color) ?? hex(format?.textColor), fill = hex(rule?.backgroundColor) ?? hex(format?.fillColor);
      const align = format?.align ?? (typeof (result?.value ?? cell?.value) === "number" ? "right" : undefined);
      return [{
        text: formatCalculatedCell(cell, result, book.workbook.locale, book.workbook.date1904),
        ...(format?.bold || heads ? { bold: true } : {}),
        ...(format?.italic ? { italic: true } : {}),
        ...(color ? { color } : {}),
        ...(fill ? { fill } : {}),
        ...(align ? { align } : {}),
        ...(merge && merge.rowSpan > 1 ? { rowSpan: merge.rowSpan } : {}),
        ...(merge && merge.colSpan > 1 ? { colSpan: merge.colSpan } : {}),
      }];
    })),
  };
}

function sheetPieces(ready: ReadyEmbed, section: EmbedSection | undefined, notes: ExportNotes): OfficePiece[] {
  const shown = embeddedSheet(ready, section);
  if (!shown) return [];
  const asChart = (chart: SheetChart): OfficePiece => {
    const data = sheetChartData({ ...shown, chart });
    return data ? { kind: "chart", chart: data, width: ready.part.width ?? chart.position.width, height: ready.part.height ?? chart.position.height } : { kind: "picture" };
  };
  if ("chart" in shown && shown.chart) return [asChart(shown.chart)];
  const { tracks, rows, left, ranged } = shown as Shown & { left: number; ranged: boolean };
  if (tracks.columns.length > MOST_COLUMNS || rows.length * tracks.columns.length > 2_000) return [{ kind: "picture" }];
  // Graphs over the cells follow the table: a table holds nothing that floats.
  const charts = ranged ? [] : shown.sheet.charts.map(asChart);
  if (charts.some(({ kind }) => kind === "picture")) return [{ kind: "picture" }];
  if (left > 0) notes.say(`${ready.embed.source?.title ?? "An embedded sheet"} shows its first ${rows.length} rows; the other ${left.toLocaleString("en")} are in the sheet itself.`);
  return [...(rows.length && tracks.columns.length ? [cellsTable(shown as Shown)] : []), ...charts];
}

/** What an embed is made of in an Office file, in order. */
export function officePieces(ready: ReadyEmbed | undefined, stills: Stills, notes: ExportNotes): OfficePiece[] {
  const source = ready?.embed.source;
  if (!ready || !source || ready.missing) return [{ kind: "missing", title: source?.title ?? "Embed", why: ready?.missing ?? "It couldn't be read." }];
  switch (source.blueprintKey) {
    case "sheets": {
      const sections = ready.part.range || ready.part.chart || !ready.part.sections.length ? [undefined] : ready.part.sections;
      const pieces = sections.map((section) => sheetPieces(ready, section, notes));
      if (pieces.some((some) => some.some(({ kind }) => kind === "picture"))) return [{ kind: "picture" }];
      if (ready.part.stepped > 1) notes.say(`${source.title ?? "An embedded sheet"} shows the first of its ${ready.part.stepped} sheets. To have more on the page, choose them in the embed's menu.`);
      return pieces.flat();
    }
    case "document":
      return [{ kind: "blocks", blocks: embedBlocks(ready) as unknown as Json[] }];
    case "code": {
      const sections = ready.part.sections.length ? ready.part.sections : [undefined];
      if (sections.some((section) => { const still = stills.get(codeKey(ready.embed.embedId, section?.id)); return still && "svg" in still; })) return [{ kind: "picture" }];
      const code = normalizeCodeContent(ready.content);
      return sections.flatMap((section) => {
        const file = code.files.find((candidate) => candidate.id === (section?.id ?? code.entryFileId)) ?? code.files[0];
        return file ? [{ kind: "code" as const, source: file.source, language: file.language }] : [];
      });
    }
    default:
      return [{ kind: "picture" }];
  }
}
