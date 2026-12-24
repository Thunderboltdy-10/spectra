"use client";

import { memo, type ReactElement } from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell as ChartCell,
  ComposedChart,
  Customized,
  ErrorBar,
  Legend,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { WorkbookSheet, SheetChart, SheetsCalculation } from "../sheets/model";
import { CHART_COLORS, chartPlotData, type ChartFit, type ChartPlotData } from "../sheets/chart-dataset";

const TICK = { fontSize: 10, fill: "var(--text-secondary)", fontFamily: "inherit" };
const AXIS = { stroke: "var(--border-default)" };
const GRID = "color-mix(in oklab, var(--text-primary) 14%, transparent)";
const ERROR_KEY = "± ";
const FIT_KEY = "best fit ";

function formatChartTick(value: string | number) {
  if (typeof value === "number" && Number.isFinite(value)) {
    // Small measurements keep their digits instead of all reading 0.
    return value.toLocaleString("en-US", Math.abs(value) < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 2 });
  }
  const text = String(value ?? "");
  return text.length > 10 ? `${text.slice(0, 9)}…` : text;
}

function fitNumber(value: number) {
  const size = Math.abs(value);
  return size && (size < 0.001 || size >= 1e6) ? value.toExponential(2).replace("e+", "e") : String(Number(value.toPrecision(4)));
}

/** The best-fit line as it is written under a graph: y = 1.94x + 0.15, R² = 0.996. */
export function fitEquation(fit: ChartFit) {
  const intercept = fitNumber(Math.abs(fit.intercept));
  return `y = ${fitNumber(fit.slope)}x${intercept === "0" ? "" : ` ${fit.intercept < 0 ? "−" : "+"} ${intercept}`}, R² = ${Number(fit.rSquared.toFixed(4))}`;
}

/** A chart on the page. It is drawn again only when the chart or a cell changes, not while a selection moves. */
export const SheetsChartView = memo(function SheetsChartView({
  sheets,
  sheet,
  chart,
  calculated,
}: {
  sheets: readonly WorkbookSheet[];
  sheet: WorkbookSheet;
  chart: SheetChart;
  calculated: SheetsCalculation;
}) {
  return <SheetsChartPlot chart={chart} plot={chartPlotData(sheets, sheet, chart, calculated)} />;
});

/** The equations of the best-fit lines, in the corner a rising or falling line leaves empty. */
function equations(plot: ChartPlotData) {
  const fits = (plot.fits ?? []).flatMap((fit, index) => (fit ? [{ fit, index }] : []));
  if (!fits.length) return null;
  const falling = fits[0]!.fit.slope < 0;
  return (
    <Customized
      key="equations"
      component={({ offset }: { offset?: { left?: number; top?: number; width?: number } }) => (
        <g>
          {fits.map(({ fit, index }, line) => (
            <text
              key={index}
              x={(offset?.left ?? 0) + (falling ? (offset?.width ?? 0) - 6 : 6)}
              y={(offset?.top ?? 0) + 12 + line * 14}
              textAnchor={falling ? "end" : "start"}
              fontSize={11}
              fill={fits.length > 1 ? CHART_COLORS[index % CHART_COLORS.length] : "var(--text-primary)"}
            >
              {fitEquation(fit)}
            </text>
          ))}
        </g>
      )}
    />
  );
}

/**
 * A chart drawn from data already worked out. The editor computes it on the
 * page; the Office viewer computes it in its worker and sends it over.
 */
export function SheetsChartPlot({
  chart,
  plot,
}: {
  chart: Pick<SheetChart, "type" | "title" | "xTitle" | "yTitle" | "showLegend">;
  plot: ChartPlotData;
}) {
  const margin = { top: 8, right: 12, left: 2, bottom: 4 };
  const legend = chart.showLegend !== false && plot.keys.length > 1
    ? <Legend key="legend" iconSize={8} wrapperStyle={{ fontSize: 10, paddingTop: 4 }} /> : null;
  const tooltip = (
    <ChartTooltip
      key="tip"
      cursor={chart.type === "scatter" ? { strokeDasharray: "3 3" } : undefined}
      formatter={(value) => (typeof value === "number" ? formatChartTick(value) : value)}
    />
  );
  const across = (label: string | undefined) => label
    ? { value: label, position: "insideBottom" as const, offset: 0, fontSize: 11, fill: "var(--text-primary)" } : undefined;
  const up = (label: string | undefined) => label
    ? { value: label, angle: -90, position: "insideLeft" as const, offset: 6, fontSize: 11, fill: "var(--text-primary)", style: { textAnchor: "middle" as const } } : undefined;
  const errorBar = (index: number, direction: "x" | "y" = "y") => plot.errors?.[index]?.some((size) => size !== null)
    ? <ErrorBar dataKey={`${ERROR_KEY}${index}`} direction={direction} width={4} strokeWidth={1.25} stroke="var(--text-primary)" /> : null;
  const wrap = (drawing: ReactElement) => <ResponsiveContainer width="100%" height="100%">{drawing}</ResponsiveContainer>;

  if (chart.type === "histogram") {
    const histogram = plot.histogram ?? [];
    const crowded = histogram.length > 6;
    return wrap(
      <BarChart data={histogram} margin={margin} barCategoryGap={1}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis
          dataKey="bucket"
          tick={TICK}
          tickLine={AXIS}
          axisLine={AXIS}
          interval={0}
          angle={crowded ? -24 : 0}
          textAnchor={crowded ? "end" : "middle"}
          height={(crowded ? 40 : 28) + (chart.xTitle ? 16 : 0)}
          label={across(chart.xTitle)}
        />
        <YAxis width={chart.yTitle ? 52 : 36} allowDecimals={false} tick={TICK} tickLine={AXIS} axisLine={AXIS} label={up(chart.yTitle)} />
        {tooltip}
        <Bar dataKey="count" name="Frequency" fill={CHART_COLORS[0]} />
      </BarChart>,
    );
  }

  if (chart.type === "pie") {
    return wrap(
      <PieChart>
        <Pie data={plot.data} dataKey={plot.keys[0] ?? ""} nameKey={plot.category} innerRadius="36%" outerRadius="72%" paddingAngle={2}>
          {plot.data.map((_, index) => (
            <ChartCell key={index} fill={CHART_COLORS[index % CHART_COLORS.length]} />
          ))}
        </Pie>
        {tooltip}
        {chart.showLegend !== false ? <Legend wrapperStyle={{ fontSize: 10 }} /> : null}
      </PieChart>,
    );
  }

  const numberAxis = { tick: TICK, tickFormatter: formatChartTick, tickLine: AXIS, axisLine: AXIS, allowDecimals: true };
  if (chart.type === "scatter") {
    return wrap(
      <ScatterChart margin={margin}>
        <CartesianGrid stroke={GRID} />
        <XAxis {...numberAxis} type="number" dataKey="x" name={chart.xTitle ?? plot.category} domain={["auto", "auto"]} height={chart.xTitle ? 44 : 28} label={across(chart.xTitle)} />
        <YAxis {...numberAxis} type="number" dataKey="y" name={chart.yTitle ?? (plot.keys.length === 1 ? plot.keys[0] : undefined)} domain={["auto", "auto"]} width={chart.yTitle ? 60 : 44} label={up(chart.yTitle)} />
        {tooltip}
        {legend}
        {plot.keys.map((key, index) => (
          <Scatter
            key={key}
            name={key || chart.title}
            isAnimationActive={false}
            data={plot.data.flatMap((entry, point) => typeof entry[plot.category] === "number" && typeof entry[key] === "number"
              ? [{ x: entry[plot.category], y: entry[key], ...(plot.errors?.[index]?.[point] != null ? { [`${ERROR_KEY}${index}`]: plot.errors[index]![point] } : {}) }] : [])}
            fill={CHART_COLORS[index % CHART_COLORS.length]}
          >
            {errorBar(index)}
          </Scatter>
        ))}
        {plot.fits?.map((fit, index) => fit ? (
          <ReferenceLine
            key={`fit-${index}`}
            segment={[{ x: fit.from, y: fit.intercept + fit.slope * fit.from }, { x: fit.to, y: fit.intercept + fit.slope * fit.to }]}
            stroke={plot.keys.length > 1 ? CHART_COLORS[index % CHART_COLORS.length] : "var(--text-secondary)"}
            strokeWidth={1.5}
            strokeDasharray="5 4"
          />
        ) : null)}
        {equations(plot)}
      </ScatterChart>,
    );
  }

  const sideways = chart.type === "bar";
  const kinds = plot.keys.map((_, index) => chart.type === "combo" ? (index ? "line" : "column") : chart.type);
  const data = plot.data.map((entry, point) => {
    const extra: Record<string, number> = {};
    plot.keys.forEach((_, index) => {
      const size = plot.errors?.[index]?.[point];
      const fit = plot.fits?.[index];
      if (size != null) extra[`${ERROR_KEY}${index}`] = size;
      if (fit && point + 1 >= fit.from && point + 1 <= fit.to) extra[`${FIT_KEY}${index}`] = fit.intercept + fit.slope * (point + 1);
    });
    return { ...entry, ...extra };
  });
  const longest = Math.max(0, ...plot.data.map((entry) => formatChartTick(entry[plot.category] ?? "").length));
  const slanted = !sideways && plot.data.length > 5 && longest > 4;
  // Columns, bars and areas are compared by size, so they start at zero.
  const domain: [number | string | ((least: number) => number), string] = chart.type === "line" ? ["auto", "auto"] : [(least) => Math.min(0, least), "auto"];
  return wrap(
    <ComposedChart data={data} margin={margin} layout={sideways ? "vertical" : "horizontal"}>
      <CartesianGrid stroke={GRID} vertical={sideways} horizontal={!sideways} />
      {sideways ? (
        <XAxis {...numberAxis} type="number" domain={domain} height={chart.yTitle ? 44 : 28} label={across(chart.yTitle)} />
      ) : (
        <XAxis
          dataKey={plot.category}
          tick={TICK}
          tickFormatter={formatChartTick}
          tickLine={AXIS}
          axisLine={AXIS}
          interval="preserveStartEnd"
          angle={slanted ? -36 : 0}
          textAnchor={slanted ? "end" : "middle"}
          height={(slanted ? 48 : 28) + (chart.xTitle ? 16 : 0)}
          minTickGap={12}
          label={across(chart.xTitle)}
        />
      )}
      {sideways ? (
        <YAxis type="category" dataKey={plot.category} tick={TICK} tickFormatter={formatChartTick} tickLine={AXIS} axisLine={AXIS} width={(longest > 5 ? 68 : 44) + (chart.xTitle ? 16 : 0)} label={up(chart.xTitle)} reversed={false} />
      ) : (
        <YAxis {...numberAxis} width={chart.yTitle ? 60 : 44} domain={domain} label={up(chart.yTitle)} />
      )}
      {tooltip}
      {legend}
      {plot.keys.map((key, index) => {
        const color = CHART_COLORS[index % CHART_COLORS.length];
        if (kinds[index] === "line")
          return <Line key={key} type="linear" dataKey={key} stroke={color} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }}>{errorBar(index)}</Line>;
        if (kinds[index] === "area")
          return <Area key={key} type="linear" dataKey={key} stroke={color} fill={color} fillOpacity={0.12}>{errorBar(index)}</Area>;
        return (
          <Bar key={key} dataKey={key} fill={color} fillOpacity={chart.type === "combo" ? 0.3 : 1} radius={sideways ? [0, 3, 3, 0] : [3, 3, 0, 0]}>
            {errorBar(index, sideways ? "x" : "y")}
          </Bar>
        );
      })}
      {plot.fits?.map((fit, index) => fit ? (
        <Line
          key={`${FIT_KEY}${index}`}
          type="linear"
          dataKey={`${FIT_KEY}${index}`}
          stroke={plot.keys.length > 1 ? CHART_COLORS[index % CHART_COLORS.length] : "var(--text-secondary)"}
          strokeWidth={1.5}
          strokeDasharray="5 4"
          dot={false}
          activeDot={false}
          legendType="none"
          tooltipType="none"
          isAnimationActive={false}
        />
      ) : null)}
      {equations(plot)}
    </ComposedChart>,
  );
}
