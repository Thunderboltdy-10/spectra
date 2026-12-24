"use client";

import { useMemo } from "react";
import { Switch } from "@/components/ui/switch";
import type { SlideChart } from "../lenses/pptx-authored";
import type { DocumentChart } from "../lenses/document-chart";
import { SLIDE_CHART_TYPES } from "../presentation/chart-grid";
import { SlideChartData } from "./slide-chart-data";

const TYPES = [...SLIDE_CHART_TYPES, { value: "scatter", label: "Scatter" }];
const SPREAD = "±";

/** The graph as the numbers' own table: a column headed ± is how far the bars of the one before it reach. */
function asTable(chart: DocumentChart): SlideChart {
  const spread = chart.series.some((series) => series.errors);
  return {
    chartType: chart.type as SlideChart["chartType"],
    ...(chart.title ? { title: chart.title } : {}),
    ...(chart.xTitle ? { axisTitle: chart.xTitle } : {}),
    ...(chart.yTitle ? { valueAxisTitle: chart.yTitle } : {}),
    showLegend: chart.showLegend !== false && (chart.type === "pie" || chart.series.length > 1),
    categories: chart.categories,
    series: chart.series.flatMap((series, index) => [
      { id: `s${index}`, name: series.name, categories: chart.categories, values: series.values as number[] },
      ...(spread && chart.type !== "pie" ? [{ id: `e${index}`, name: SPREAD, categories: chart.categories, values: series.values.map((_, point) => series.errors?.[point] ?? 0) }] : []),
    ]),
  };
}

function fromTable(table: SlideChart, before: DocumentChart): DocumentChart {
  const series: DocumentChart["series"] = [];
  for (const entry of table.series) {
    const last = series.at(-1);
    if (last && entry.name.trim() === SPREAD) last.errors = entry.values.map((value) => Math.abs(value ?? 0));
    else series.push({ name: entry.name, values: entry.values });
  }
  if (!series.length) series.push({ name: "Series 1", values: table.categories.length ? table.categories.map(() => null) : [null] });
  const many = before.type === "pie" || series.length > 1;
  return {
    type: before.type,
    ...(table.title ? { title: table.title } : {}),
    ...(table.axisTitle ? { xTitle: table.axisTitle } : {}),
    ...(table.valueAxisTitle ? { yTitle: table.valueAxisTitle } : {}),
    categories: table.categories,
    series,
    ...(before.trendline ? { trendline: true } : {}),
    ...(many && table.showLegend === false ? { showLegend: false } : {}),
  };
}

/** A graph's numbers and words beside it, as on a slide, with what a results section needs: error bars and a best-fit line. */
export function DocumentChartData({ chart, anchor, onChange, onClose, onClosed }: {
  chart: DocumentChart;
  anchor: () => Element | null;
  onChange: (chart: DocumentChart) => void;
  onClose: () => void;
  onClosed: () => void;
}) {
  const table = useMemo(() => asTable(chart), [chart]);
  const spread = chart.series.some((series) => series.errors);
  return (
    <SlideChartData
      chart={table}
      types={TYPES}
      blank={null}
      anchor={anchor}
      canChangeType
      onChange={(next) => onChange(fromTable(next, chart))}
      onType={(type) => onChange({ ...chart, type: type as DocumentChart["type"] })}
      onUnlink={() => undefined}
      onClose={onClose}
      onClosed={onClosed}
      onFocus={() => undefined}
      onBlur={() => undefined}
    >
      {chart.type === "pie" ? null : (
        <div className="slide-chart-data-more">
          <label>
            <Switch checked={spread} onCheckedChange={(on) => onChange({ ...chart, series: chart.series.map(({ errors, ...series }) => (on ? { ...series, errors: errors ?? series.values.map(() => 0) } : series)) })} aria-label="Error bars" />
            Error bars
          </label>
          <label>
            <Switch checked={chart.trendline ?? false} onCheckedChange={(on) => { const { trendline: _trendline, ...rest } = chart; onChange(on ? { ...rest, trendline: true } : rest); }} aria-label="Line of best fit" />
            Line of best fit
          </label>
        </div>
      )}
    </SlideChartData>
  );
}
