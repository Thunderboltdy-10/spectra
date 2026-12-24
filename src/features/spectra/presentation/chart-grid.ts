import type { SlideChart } from "../lenses/pptx-authored";

export const SLIDE_CHART_TYPES = [
  { value: "column", label: "Columns" },
  { value: "bar", label: "Bars" },
  { value: "line", label: "Line" },
  { value: "area", label: "Area" },
  { value: "pie", label: "Pie" },
] as const;

/** Names across the top and down the side, numbers between, as they are typed. The corner is empty. */
export type ChartGrid = string[][];

export function chartGrid(chart: SlideChart): ChartGrid {
  const series = chart.chartType === "pie" ? chart.series.slice(0, 1) : chart.series;
  const names = chart.categories.length ? chart.categories : series[0]?.categories ?? [];
  const count = Math.max(names.length, ...series.map(({ values }) => values.length));
  return [
    ["", ...series.map(({ name }) => name)],
    ...Array.from({ length: count }, (_, row) => [names[row] ?? "", ...series.map(({ values }) => values[row] === undefined || values[row] === null ? "" : String(values[row]))]),
  ];
}

/** A copied table with its headings: all there is to a graph, corner and all. */
export function wholeTable(cells: string[][]) {
  const number = (cell: string | undefined) => Boolean(cell?.trim()) && Number.isFinite(Number(cell!.trim().replace(",", ".")));
  const [head = [], first = []] = cells;
  return head.length > 1 && cells.length > 1 && head.slice(1).every((cell) => cell.trim() && !number(cell)) && first.slice(1).some(number);
}

/** A typed number: a comma counts as a decimal point, as it does in half of Europe. */
const numberIn = (cell: string | undefined) => {
  const value = Number((cell ?? "").trim().replace(",", "."));
  return Number.isFinite(value) ? value : 0;
};

/** The graph these cells say. Empty lines at the end, and lines emptied by hand, are left out. */
export function gridChart(grid: ChartGrid, chart: SlideChart, blank: 0 | null = 0): SlideChart {
  const written = (cell: string | undefined) => Boolean(cell?.trim());
  const [head = [], ...body] = grid;
  const rows = body.filter((row) => row.some(written));
  const columns = head.flatMap((name, column) => column && (written(name) || body.some((row) => written(row[column]))) ? [column] : []);
  const categories = rows.map((row, index) => row[0]?.trim() || String(index + 1));
  const rest = chart.chartType === "pie" ? chart.series.slice(1) : [];
  // Each set keeps what it is known by, so its colour stays with it.
  const series = columns.map((column) => ({
    ...(chart.series[column - 1]?.id ? { id: chart.series[column - 1]!.id } : {}),
    name: head[column]!.trim() || `Series ${column}`,
    categories,
    values: rows.map((row) => (written(row[column]) ? numberIn(row[column]) : blank)) as number[],
  }));
  return { ...chart, categories, series: [...series, ...rest.map((entry) => ({ ...entry, categories, values: categories.map((_, index) => entry.values[index] ?? 0) }))] };
}
