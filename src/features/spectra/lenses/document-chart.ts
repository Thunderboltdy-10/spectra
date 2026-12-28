import * as z from "zod";
import { CHART_COLORS } from "../sheets/chart-colors";
import { chartSvg, type ChartAxis, type DrawnChart } from "./chart-svg";
import { lazily } from "../../../lib/lazily";

/**
 * A graph in a document: its kind, its words and its numbers. The page draws
 * it from these; in Word it is a chart of Word's own, with its numbers in an
 * Excel sheet behind it (`docx-charts.ts`).
 */

const words = z.string().max(300);
export const documentChartSchema = lazily(() => z
  .object({
    type: z.enum(["column", "bar", "line", "area", "pie", "scatter"]),
    title: words.optional(),
    /** The axis the categories (or a scatter graph's x values) stand along. */
    xTitle: words.optional(),
    /** The axis the values are read on. */
    yTitle: words.optional(),
    categories: z.array(z.string().max(300)).max(1_000),
    series: z
      .array(
        z
          .object({
            name: words,
            values: z.array(z.number().finite().nullable()).min(1).max(1_000),
            /** How far each point's error bar reaches up and down. */
            errors: z.array(z.number().finite().nonnegative()).max(1_000).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    /** A straight line of best fit through each series, with its equation and R². */
    trendline: z.boolean().optional(),
    showLegend: z.boolean().optional(),
  })
  .strict());
export type DocumentChart = z.infer<typeof documentChartSchema>;

/** A graph as wide as a page's text and as tall as Word makes one. */
export const DOCUMENT_CHART_SIZE = { widthEmu: 5_486_400, heightEmu: 3_200_400 };

export const placedChartSchema = lazily(() => z
  .object({ data: documentChartSchema, widthEmu: z.number().int().min(100_000).max(20_000_000), heightEmu: z.number().int().min(100_000).max(20_000_000) })
  .strict());
export type PlacedChart = z.infer<typeof placedChartSchema>;

const PLAIN_AXIS: ChartAxis = { reversed: false, deleted: false, gridlines: false };

/** The x values of a scatter graph: its categories where they are numbers, else 1, 2, 3. */
export function chartXValues(chart: DocumentChart) {
  const numbers = chart.categories.map((category) => (category.trim() ? Number(category.replace(",", ".")) : NaN));
  const count = Math.max(chart.categories.length, ...chart.series.map((series) => series.values.length));
  return numbers.some(Number.isFinite)
    ? Array.from({ length: count }, (_, index) => (Number.isFinite(numbers[index]) ? numbers[index]! : null))
    : Array.from({ length: count }, (_, index) => index + 1);
}

/** The graph as it is drawn, in the look the Word file is given. */
export function drawnDocumentChart(chart: DocumentChart): DrawnChart {
  const scatter = chart.type === "scatter";
  const xs = scatter ? chartXValues(chart) : [];
  const legend = chart.showLegend !== false && (chart.type === "pie" || chart.series.length > 1);
  return {
    kind: chart.type,
    boldTitle: true,
    stacked: "none",
    ...(chart.title ? { title: chart.title } : {}),
    categories: scatter ? [] : chart.categories,
    x: { ...PLAIN_AXIS, ...(chart.xTitle ? { title: chart.xTitle } : {}), gridlines: false },
    y: { ...PLAIN_AXIS, ...(chart.yTitle ? { title: chart.yTitle } : {}), gridlines: true },
    ...(legend ? { legend: "b" as const } : {}),
    series: chart.series.map((series, index) => ({
      name: series.name,
      color: CHART_COLORS[index % CHART_COLORS.length]!,
      ...(chart.type === "pie" ? { slices: series.values.map((_, slice) => CHART_COLORS[slice % CHART_COLORS.length]!) } : {}),
      line: chart.type === "line",
      marker: scatter || chart.type === "line" ? ("circle" as const) : ("none" as const),
      markerSize: 6,
      smooth: false,
      x: series.values.map((_, point) => (scatter ? xs[point] ?? null : point)),
      y: [...series.values],
      errorBars: series.errors?.length && chart.type !== "pie"
        // eslint-disable-next-line spectra/no-raw-hex-in-styles -- a colour Word stores in the file
        ? [{ direction: "y" as const, type: "both" as const, color: "#404040", plus: (point: number) => series.errors![point] ?? 0, minus: (point: number) => series.errors![point] ?? 0 }]
        : [],
      // eslint-disable-next-line spectra/no-raw-hex-in-styles -- a colour Word stores in the file
      trendlines: chart.trendline && chart.type !== "pie" ? [{ kind: "linear" as const, order: 2, period: 2, color: "#595959", equation: true }] : [],
    })),
  };
}

export function documentChartSvg(chart: DocumentChart, width: number, height: number, ground = "#FFFFFF") {
  return chartSvg(drawnDocumentChart(chart), width, height, ground);
}

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** What a node or a stored block holds as a graph, or null where it isn't one. */
export function documentChartOf(value: unknown): DocumentChart | null {
  const parsed = documentChartSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const KINDS: Record<string, DocumentChart["type"]> = { column: "column", columns: "column", bar: "bar", line: "line", area: "area", pie: "pie", scatter: "scatter", xy: "scatter" };

/**
 * A graph as it is written by hand or by Spectra, in the words slides and
 * sheets use for one. Throws what is wrong with it, in a sentence.
 */
export function readDocumentChart(value: unknown): DocumentChart {
  if (!isRecord(value)) throw new Error("it must be one JSON object with type, categories and series.");
  const type = KINDS[String(value.type ?? value.chartType ?? "column").toLowerCase()];
  if (!type) throw new Error(`"${String(value.type ?? value.chartType)}" is no kind of graph. Use column, bar, line, area, pie or scatter.`);
  const word = (entry: unknown) => (typeof entry === "string" && entry.trim() ? entry.trim().slice(0, 300) : undefined);
  const numbers = (entry: unknown, where: string) => {
    if (!Array.isArray(entry) || !entry.length) throw new Error(`${where} needs a list of numbers.`);
    return entry.map((number) => {
      if (number === null || number === "") return null;
      const read = typeof number === "number" ? number : Number(String(number).trim().replace(",", "."));
      if (!Number.isFinite(read)) throw new Error(`${where} has "${String(number)}", which is not a number.`);
      return read;
    });
  };
  const listed = Array.isArray(value.series) ? value.series : value.values ? [{ name: value.title, values: value.values }] : [];
  if (!listed.length) throw new Error('it has no series. Give series: [{"name", "values": [numbers]}].');
  let xs: unknown = value.categories ?? value.labels ?? value.x;
  const series = listed.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`series ${index + 1} must be {"name", "values"}.`);
    const name = word(entry.name) ?? `Series ${index + 1}`;
    let values = entry.values ?? entry.data ?? entry.y;
    // Points written as pairs: [[20, 410], [30, 260]].
    if (Array.isArray(values) && values.length && values.every((point) => Array.isArray(point) && point.length === 2)) {
      xs ??= values.map((point) => (point as unknown[])[0]);
      values = values.map((point) => (point as unknown[])[1]);
    }
    const errors = entry.errors ?? entry.errorBars ?? (listed.length === 1 ? value.errors ?? value.errorBars : undefined);
    const read = numbers(values, `"${name}"`);
    const reach = typeof errors === "number" ? read.map(() => errors) : errors === undefined || errors === null ? undefined : numbers(errors, `"${name}" errors`).map((error) => Math.abs(error ?? 0));
    return { name, values: read, ...(reach?.some((error) => error > 0) ? { errors: reach } : {}) };
  });
  const categories = Array.isArray(xs) ? xs.map((category) => String(category ?? "").slice(0, 300)) : [];
  const longest = Math.max(...series.map((entry) => entry.values.length));
  if (categories.length && categories.length !== longest) throw new Error(`it has ${categories.length} categories and ${longest} values. Give one value for each category, null where there is none.`);
  if (type === "scatter" && categories.length && !categories.every((category) => Number.isFinite(Number(category.replace(",", "."))))) throw new Error("a scatter graph's categories are its x values, so they must be numbers.");
  const [xTitle, yTitle] = [word(value.xTitle ?? value.axisTitle), word(value.yTitle ?? value.valueAxisTitle)];
  return documentChartSchema.parse({
    type,
    ...(word(value.title) ? { title: word(value.title) } : {}),
    ...(xTitle ? { xTitle } : {}),
    ...(yTitle ? { yTitle } : {}),
    categories,
    series,
    ...(value.trendline ? { trendline: true } : {}),
    ...(typeof value.showLegend === "boolean" ? { showLegend: value.showLegend } : {}),
  });
}

const cellNumber = (cell: string) => {
  const words = cell.trim().replace(/[\u2212\u2013]/g, "-");
  const [value, reach] = words.split("±");
  const read = (part: string | undefined) => {
    const text = part?.trim().replace(/^[^\d+.-]+|[^\d.]+$/g, "").replace(/\s/g, "").replace(/,(?=\d{3}\b)(?=.*\.)/g, "").replace(",", ".") ?? "";
    return /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : undefined;
  };
  // A name with a number in it ("Trial 1", "Sample 2") is no measurement.
  if (/^[a-z]{2}/i.test(words)) return { value: undefined, reach: undefined };
  return { value: read(value), reach: read(reach) };
};

const SPREAD = /±|\b(?:sd|s\.d\.|se|sem|std|standard (?:deviation|error)|uncertainty|error|desviaci[oó]n)\b/i;

/**
 * The graph a table of results makes: its first column along the bottom, a
 * series for each column of numbers after it, and a column of spreads as the
 * error bars of the one before. Nothing where the table has no numbers.
 */
export function chartFromTable(rows: readonly string[][]): DocumentChart | null {
  const [head = [], ...body] = rows.map((row) => row.map((cell) => cell.replace(/\s+/g, " ").trim()));
  const kept = body.filter((row) => row.some(Boolean));
  if (!kept.length || head.length < 2) return null;
  const numbers = head.map((_, column) => kept.map((row) => cellNumber(row[column] ?? "")));
  const measured = (column: number) => numbers[column]!.filter((cell) => cell.value !== undefined).length > kept.length / 2;
  const series: DocumentChart["series"] = [];
  for (let column = 1; column < head.length; column += 1) {
    if (!measured(column)) continue;
    const last = series.at(-1);
    if (last && !last.errors && SPREAD.test(head[column]!)) {
      last.errors = numbers[column]!.map((cell) => Math.abs(cell.value ?? 0));
      continue;
    }
    const reaches = numbers[column]!.map((cell) => Math.abs(cell.reach ?? 0));
    series.push({ name: head[column]!.slice(0, 300) || `Series ${series.length + 1}`, values: numbers[column]!.map((cell) => cell.value ?? null), ...(reaches.some(Boolean) ? { errors: reaches } : {}) });
  }
  if (!series.length) return null;
  const across = numbers[0]!.every((cell) => cell.value !== undefined);
  return {
    type: across && kept.length > 2 ? "scatter" : "column",
    ...(head[0] ? { xTitle: head[0].slice(0, 300) } : {}),
    ...(series.length === 1 ? { yTitle: series[0]!.name } : {}),
    categories: kept.map((row, index) => (across ? String(numbers[0]![index]!.value) : (row[0] ?? "").slice(0, 300))),
    series: series.slice(0, 20),
  };
}

/** What a new graph shows until it has numbers of its own. */
export const NEW_DOCUMENT_CHART: DocumentChart = {
  type: "column",
  categories: ["A", "B", "C"],
  series: [{ name: "Series 1", values: [4, 7, 5] }],
};

/**
 * What a graph says, however it was written: two that come out the same here
 * are one graph, on the page and in the Word file.
 */
export function chartMeaning(value: unknown): string {
  const parsed = placedChartSchema.safeParse(value);
  if (!parsed.success) return "";
  const { data, widthEmu, heightEmu } = parsed.data;
  const said = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
  const count = Math.max(data.categories.length, ...data.series.map((series) => series.values.length));
  const each = <T,>(read: (index: number) => T) => Array.from({ length: count }, (_, index) => read(index));
  const pie = data.type === "pie";
  const xs = data.type === "scatter" ? chartXValues(data) : [];
  return JSON.stringify([
    data.type, said(data.title), pie ? "" : said(data.xTitle), pie ? "" : said(data.yTitle),
    data.type === "scatter" ? xs : each((index) => said(data.categories[index]) || (data.categories.some((name) => name.trim()) ? "" : String(index + 1))),
    data.series.map((series, index) => [said(series.name) || `Series ${index + 1}`, each((at) => series.values[at] ?? null), !pie && series.errors?.some((error) => error > 0) ? each((at) => series.errors![at] ?? 0) : null]),
    !pie && data.trendline === true, data.showLegend !== false && (pie || data.series.length > 1), widthEmu, heightEmu,
  ]);
}
