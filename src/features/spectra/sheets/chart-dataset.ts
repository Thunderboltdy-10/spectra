import {
  columnName, coordinateToAddress, formatCalculatedCell, normalizeRange, parseRange,
  type CellCoordinate, type CellRange, type WorkbookSheet, type SheetChart, type SheetsCalculation,
} from "./model";

/** The colours a chart's series take, on the page and in the file. */
export const CHART_COLORS = ["#169b69", "#7066ed", "#db7b27", "#2f8fd2", "#b85d7a"];

function chartCellValue(
  sheet: WorkbookSheet,
  calculated: SheetsCalculation,
  row: number,
  column: number,
) {
  const address = coordinateToAddress({ row, column });
  return (
    calculated.get(`${sheet.id}:${address}`)?.value ??
    sheet.cells[address]?.value ??
    null
  );
}

export function chartFirstRowIsHeader(
  sheet: WorkbookSheet,
  range: CellRange,
  calculated: SheetsCalculation,
) {
  for (
    let column = range.start.column;
    column <= range.end.column;
    column += 1
  ) {
    const value = chartCellValue(sheet, calculated, range.start.row, column);
    if (typeof value === "number") continue;
    if (value !== null && value !== undefined && String(value).trim() !== "")
      return true;
  }
  return false;
}

export function chartDataset(
  sheet: WorkbookSheet,
  chart: SheetChart,
  calculated: SheetsCalculation,
) {
  const range = parseRange(chart.sourceRange.split("!").at(-1) ?? "");
  if (!range) return { data: [], keys: [] as string[], category: "Category" };
  const normalized = normalizeRange(range);
  const hasHeader = chartFirstRowIsHeader(sheet, normalized, calculated);
  const headers: string[] = [];
  for (
    let column = normalized.start.column;
    column <= normalized.end.column;
    column += 1
  ) {
    if (hasHeader) {
      const address = coordinateToAddress({
        row: normalized.start.row,
        column,
      });
      headers.push(
        formatCalculatedCell(
          sheet.cells[address],
          calculated.get(`${sheet.id}:${address}`),
          "en-US",
        ) || columnName(column),
      );
    } else {
      headers.push(
        normalized.end.column === normalized.start.column
          ? "Value"
          : columnName(column),
      );
    }
  }
  const singleSeries = headers.length === 1;
  const data = [];
  const dataStart = hasHeader ? normalized.start.row + 1 : normalized.start.row;
  const rowCount = Math.max(0, normalized.end.row - dataStart + 1);
  let labelColumn = -1;
  if ((singleSeries || !hasHeader) && rowCount) {
    for (let column = normalized.start.column - 1; column >= 0; column -= 1) {
      let textCount = 0;
      for (let row = dataStart; row <= normalized.end.row; row += 1) {
        const value = chartCellValue(sheet, calculated, row, column);
        if (typeof value === "string" && value.trim() !== "") textCount += 1;
      }
      if (textCount >= Math.ceil(rowCount / 2)) {
        labelColumn = column;
        break;
      }
    }
  }
  for (let row = dataStart; row <= normalized.end.row; row += 1) {
    const side =
      labelColumn >= 0
        ? chartCellValue(sheet, calculated, row, labelColumn)
        : null;
    const categoryLabel =
      typeof side === "string" && side.trim()
        ? side
        : String(row - dataStart + 1);
    const entry: Record<string, string | number> =
      singleSeries || !hasHeader ? { Category: categoryLabel } : {};
    for (
      let column = normalized.start.column;
      column <= normalized.end.column;
      column += 1
    ) {
      const address = coordinateToAddress({ row, column });
      const cell = sheet.cells[address];
      const value = column === normalized.start.column && isDateCell(cell)
        ? formatCalculatedCell(cell, calculated.get(`${sheet.id}:${address}`), "en-US")
        : chartCellValue(sheet, calculated, row, column);
      // An empty cell is a gap in the chart, not a zero.
      if (value === null || value === "") continue;
      entry[headers[column - normalized.start.column]!] =
        typeof value === "number" ? value : String(value);
    }
    data.push(entry);
  }
  if (singleSeries) return { data, category: "Category", keys: headers };
  if (hasHeader)
    return {
      data,
      category: headers[0] ?? "Category",
      keys: headers.slice(1),
    };
  // A scatter chart takes its first column as x, named or not.
  if (chart.type === "scatter")
    return { data, category: headers[0]!, keys: headers.slice(1) };
  return { data, category: "Category", keys: headers };
}

function isDateCell(cell: WorkbookSheet["cells"][string] | undefined) {
  return cell?.format?.numberFormat === "date" || cell?.format?.numberFormat === "time";
}

/** What a column of uncertainties is called, in the languages students write in. */
const UNCERTAINTY = /^(?:±|\+\/-|(?:standard|std\.?|absolute|abs\.?)\s*(?:dev|err|uncert)|s\.?d\.?\b|sem\b|st\.?\s?dev|uncertaint|error\b|desviaci[oó]n|incertidumbre|incertitude|[eé]cart)/i;

/** A quantity without its unit: "Time (s)" is "Time". */
function quantity(header: string) {
  return header.replace(/\s*[([/].*$/, "").trim();
}

/**
 * The chart a person most likely wants from the cells they picked: a graph of
 * one measurement against another when the first column holds numbers, with the
 * axes named from the headers and a column of uncertainties as error bars.
 */
export function suggestChart(sheet: WorkbookSheet, selection: CellRange, calculated: SheetsCalculation): Pick<SheetChart, "type" | "sourceRange" | "xTitle" | "yTitle" | "errorBars"> & { title?: string } {
  const range = normalizeRange(selection);
  const label = (to: CellRange) => `${coordinateToAddress(to.start)}:${coordinateToAddress(to.end)}`;
  const header = range.end.row > range.start.row && chartFirstRowIsHeader(sheet, range, calculated);
  const first = range.start.row + (header ? 1 : 0);
  const name = (column: number) => header ? String(chartCellValue(sheet, calculated, range.start.row, column) ?? "").trim() : "";
  const values = (column: number) => Array.from({ length: range.end.row - first + 1 }, (_, index) => chartCellValue(sheet, calculated, first + index, column))
    .filter((value) => value !== null && value !== "");
  const measured = (column: number) => {
    const found = values(column);
    return found.length > 1 && found.every((value) => typeof value === "number");
  };
  const across = range.start.column;
  if (range.end.column === across) return { type: "line", sourceRange: label(range), ...(name(across) ? { title: name(across), yTitle: name(across) } : {}) };

  let last = range.end.column;
  while (last > across + 1 && UNCERTAINTY.test(name(last)) && measured(last)) last -= 1;
  const spreads = range.end.column - last;
  const series = last - across;
  // Uncertainties that don't pair up with the measurements stay ordinary columns.
  const paired = spreads === 1 || spreads === series;
  if (!paired) last = range.end.column;
  const dates = isDateCell(sheet.cells[coordinateToAddress({ row: first, column: across })]);
  const years = values(across).every((value) => typeof value === "number" && Number.isInteger(value) && value >= 1500 && value <= 2200);
  const type = !measured(across) ? "column" as const : years || dates ? "line" as const : "scatter" as const;
  const x = name(across);
  const y = last === across + 1 ? name(last) : "";
  const xQuantity = quantity(x);
  const lower = /^[A-Z][a-z]/.test(xQuantity) ? xQuantity[0]!.toLowerCase() + xQuantity.slice(1) : xQuantity;
  return {
    type,
    sourceRange: label({ start: range.start, end: { row: range.end.row, column: last } }),
    ...(x && quantity(y) ? { title: `${quantity(y)} ${type === "scatter" ? "against" : "by"} ${lower}` } : {}),
    ...(x ? { xTitle: x } : {}),
    ...(y ? { yTitle: y } : {}),
    ...(paired && spreads ? { errorBars: label({ start: { row: first, column: last + 1 }, end: range.end }) } : {}),
  };
}

/** The cells of a range that hold uncertainties: a header above them isn't one. */
export function errorBarCells(sheet: WorkbookSheet, range: CellRange, calculated: SheetsCalculation): string {
  const { start, end } = normalizeRange(range);
  const from: CellCoordinate = end.row > start.row && typeof chartCellValue(sheet, calculated, start.row, start.column) === "string" ? { ...start, row: start.row + 1 } : start;
  return `${coordinateToAddress(from)}:${coordinateToAddress(end)}`;
}

/** Whether a chart of this kind has axes to name and points to fit a line through. */
export function chartHasAxes(type: SheetChart["type"]) {
  return type !== "pie" && type !== "histogram";
}

export function chartSummary(
  sheet: WorkbookSheet,
  chart: SheetChart,
  calculated: SheetsCalculation,
) {
  const dataset = chartDataset(sheet, chart, calculated);
  const values =
    chart.type === "histogram"
      ? numericValuesForRange(sheet, chart, calculated)
      : dataset.data.flatMap((entry) =>
          dataset.keys.flatMap((key) =>
            typeof entry[key] === "number" ? [entry[key] as number] : [],
          ),
        );
  const series = chart.type === "histogram" ? 1 : dataset.keys.length;
  const count = chart.type === "histogram" ? values.length : dataset.data.filter((entry) => dataset.keys.some((key) => typeof entry[key] === "number")).length;
  if (!values.length)
    return {
      count: dataset.data.length,
      series,
      mean: null,
      min: null,
      max: null,
      standardDeviation: null,
    };
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    count,
    series,
    mean,
    min: Math.min(...values),
    max: Math.max(...values),
    standardDeviation: Math.sqrt(
      values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) /
        values.length,
    ),
  };
}

function numericValuesForRange(
  sheet: WorkbookSheet,
  chart: SheetChart,
  calculated: SheetsCalculation,
) {
  const range = parseRange(chart.sourceRange.split("!").at(-1) ?? "");
  if (!range) return [];
  const normalized = normalizeRange(range);
  const hasHeader = chartFirstRowIsHeader(sheet, normalized, calculated);
  const values: number[] = [];
  for (
    let row = hasHeader ? normalized.start.row + 1 : normalized.start.row;
    row <= normalized.end.row;
    row += 1
  ) {
    for (
      let column = normalized.start.column;
      column <= normalized.end.column;
      column += 1
    ) {
      const address = coordinateToAddress({ row, column });
      const value =
        calculated.get(`${sheet.id}:${address}`)?.value ??
        sheet.cells[address]?.value;
      if (typeof value === "number" && Number.isFinite(value))
        values.push(value);
    }
  }
  return values;
}

export function histogramDataset(
  sheet: WorkbookSheet,
  chart: SheetChart,
  calculated: SheetsCalculation,
) {
  const values = numericValuesForRange(sheet, chart, calculated);
  if (!values.length) return [];
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  if (minimum === maximum)
    return [{ bucket: String(minimum), count: values.length }];
  const binCount = Math.max(
    3,
    Math.min(30, Math.ceil(Math.sqrt(values.length))),
  );
  const width = (maximum - minimum) / binCount;
  const bins = Array.from({ length: binCount }, (_, index) => ({
    lower: minimum + index * width,
    upper: index === binCount - 1 ? maximum : minimum + (index + 1) * width,
    count: 0,
  }));
  values.forEach((value) => {
    const index = Math.min(binCount - 1, Math.floor((value - minimum) / width));
    bins[index]!.count += 1;
  });
  const precision = Math.max(
    0,
    Math.min(6, Math.ceil(-Math.log10(Math.abs(width))) + 1),
  );
  return bins.map((bin) => ({
    bucket: `${bin.lower.toFixed(precision)} to ${bin.upper.toFixed(precision)}`,
    count: bin.count,
  }));
}


/** Everything a chart needs to draw, computed away from the page that draws it. */
export type ChartPlotData = {
  data: Array<Record<string, string | number>>;
  keys: string[];
  category: string;
  /** A histogram's buckets, when the chart is one. */
  histogram?: Array<{ bucket: string; count: number }>;
  /** Each series' uncertainties, point by point. */
  errors?: Array<Array<number | null>>;
  /** Each series' line of best fit. */
  fits?: Array<ChartFit | null>;
};

export type ChartFit = { slope: number; intercept: number; rSquared: number; from: number; to: number };

/** The straight line that fits the points best, as Excel's linear trendline works it out. */
export function bestFit(points: ReadonlyArray<readonly [number, number]>): ChartFit | null {
  const n = points.length;
  if (n < 2) return null;
  const meanX = points.reduce((sum, [x]) => sum + x, 0) / n;
  const meanY = points.reduce((sum, [, y]) => sum + y, 0) / n;
  let xx = 0, xy = 0, yy = 0;
  for (const [x, y] of points) {
    xx += (x - meanX) ** 2;
    xy += (x - meanX) * (y - meanY);
    yy += (y - meanY) ** 2;
  }
  if (!xx) return null;
  const slope = xy / xx;
  return {
    slope,
    intercept: meanY - slope * meanX,
    rSquared: yy ? (xy * xy) / (xx * yy) : 1,
    from: Math.min(...points.map(([x]) => x)),
    to: Math.max(...points.map(([x]) => x)),
  };
}

/** Adds what a report's graph shows besides its points. */
function withFitAndErrors(
  plot: ChartPlotData,
  sheets: readonly WorkbookSheet[],
  owner: WorkbookSheet,
  chart: SheetChart,
  calculated: SheetsCalculation,
): ChartPlotData {
  const bars = referenceRange(chart.errorBars);
  const barsSheet = sheetForReference(sheets, chart.errorBars, owner);
  const each = bars !== null && bars.end.column - bars.start.column + 1 === plot.keys.length;
  return {
    ...plot,
    ...(bars ? {
      errors: plot.keys.map((_, series) => plot.data.map((_, index) => {
        const row = bars.start.row + index;
        const value = row > bars.end.row ? null : chartCellValue(barsSheet, calculated, row, bars.start.column + (each ? series : 0));
        return typeof value === "number" && Number.isFinite(value) ? Math.abs(value) : null;
      })),
    } : {}),
    ...(chart.trendline ? {
      fits: plot.keys.map((key) => bestFit(plot.data.flatMap((entry, index) => {
        // Along named categories, points stand at 1, 2, 3… as they do in Excel.
        const x = chart.type === "scatter" ? entry[plot.category] : index + 1;
        const y = entry[key];
        return typeof x === "number" && typeof y === "number" ? [[x, y] as const] : [];
      }))),
    } : {}),
  };
}

function referenceSheetName(reference: string) {
  const bang = reference.lastIndexOf("!");
  if (bang < 0) return undefined;
  return reference.slice(0, bang).replace(/^'|'$/g, "").replaceAll("''", "'");
}

function referenceRange(reference: string | undefined) {
  if (!reference) return null;
  const range = parseRange((reference.split("!").at(-1) ?? "").replaceAll("$", ""));
  return range ? normalizeRange(range) : null;
}

/** The sheet a reference such as `'Sales 2024'!$B$2:$B$9` reads, or `fallback`. */
export function sheetForReference(
  sheets: readonly WorkbookSheet[],
  reference: string | undefined,
  fallback: WorkbookSheet,
) {
  const name = reference ? referenceSheetName(reference) : undefined;
  if (!name) return fallback;
  return sheets.find((sheet) => sheet.name.toLowerCase() === name.toLowerCase()) ?? fallback;
}

/** The cells of a one-row or one-column reference, in order. */
function referenceCells(reference: string | undefined) {
  const range = referenceRange(reference);
  if (!range) return [];
  const cells: Array<{ row: number; column: number }> = [];
  for (let row = range.start.row; row <= range.end.row; row += 1)
    for (let column = range.start.column; column <= range.end.column; column += 1)
      cells.push({ row, column });
  return cells.slice(0, 2_000);
}

/**
 * A chart's data from its own series, as Excel draws it: each series reads
 * its values (and the first series its categories) from wherever the file
 * points, on any sheet. Charts without series fall back to their source range.
 */
export function chartPlotData(
  sheets: readonly WorkbookSheet[],
  owner: WorkbookSheet,
  chart: SheetChart,
  calculated: SheetsCalculation,
  locale = "en-US",
): ChartPlotData {
  const source = sheetForReference(sheets, chart.sourceRange, owner);
  if (chart.type === "histogram") {
    const values = chart.series?.[0]?.values;
    const target = values ? { ...chart, sourceRange: values } : chart;
    const sheet = sheetForReference(sheets, target.sourceRange, owner);
    return { data: [], keys: [], category: "Category", histogram: histogramDataset(sheet, target, calculated) };
  }
  const series = (chart.series ?? []).filter((entry) => referenceCells(entry.values).length);
  if (!series.length) return withFitAndErrors(chartDataset(source, chart, calculated), sheets, source, chart, calculated);
  const text = (sheet: WorkbookSheet, row: number, column: number) => {
    const address = coordinateToAddress({ row, column });
    return formatCalculatedCell(sheet.cells[address], calculated.get(`${sheet.id}:${address}`), locale);
  };
  const categoryReference = series.find((entry) => entry.categories)?.categories;
  const categorySheet = sheetForReference(sheets, categoryReference, owner);
  const categories = referenceCells(categoryReference).map(({ row, column }) => {
    const value = chart.type === "scatter" ? chartCellValue(categorySheet, calculated, row, column) : null;
    return typeof value === "number" ? value : text(categorySheet, row, column);
  });
  const used = new Set<string>(["Category"]);
  const keys = series.map((entry, index) => {
    const base = entry.name?.trim() || `Series ${index + 1}`;
    let key = base;
    for (let suffix = 2; used.has(key); suffix += 1) key = `${base} (${suffix})`;
    used.add(key);
    return key;
  });
  const columns = series.map((entry) => {
    const sheet = sheetForReference(sheets, entry.values, owner);
    return referenceCells(entry.values).map(({ row, column }) => {
      const value = chartCellValue(sheet, calculated, row, column);
      return typeof value === "number" && Number.isFinite(value) ? value : null;
    });
  });
  const length = Math.max(categories.length, ...columns.map((values) => values.length));
  const data = Array.from({ length }, (_, index) => {
    const entry: Record<string, string | number> = { Category: categories[index] === 0 ? 0 : categories[index] || (chart.type === "scatter" ? index + 1 : String(index + 1)) };
    keys.forEach((key, seriesIndex) => {
      const value = columns[seriesIndex]![index];
      if (typeof value === "number") entry[key] = value;
    });
    return entry;
  });
  return withFitAndErrors({ data, keys, category: "Category" }, sheets, owner, chart, calculated);
}
