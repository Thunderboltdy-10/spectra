import type { DocumentChart } from "./document-chart";

/** What the graph shows, for someone who has it read to them. */
export function chartDescription(chart: DocumentChart) {
  const kind = { column: "Column graph", bar: "Bar graph", line: "Line graph", area: "Area graph", pie: "Pie graph", scatter: "Scatter graph" }[chart.type];
  const axes = chart.yTitle && chart.xTitle ? `${chart.yTitle} against ${chart.xTitle}` : chart.series.map((series) => series.name).join(", ");
  return `${kind}: ${chart.title ?? axes}`;
}
