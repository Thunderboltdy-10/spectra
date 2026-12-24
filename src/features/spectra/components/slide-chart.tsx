import { useMemo } from "react";
import { slideChartSvg, type SlideChartLook } from "../lenses/chart-svg";
import type { SlideChart as SlideChartData } from "../lenses/pptx-authored";
import { CHART_COLORS } from "../sheets/chart-dataset";

/** A slide's words on a graph, in the slide's own points: the sizes the PowerPoint file gives them. */
const LABEL = 14;
const TITLE = 17;
/** A letter's width beside its height, near enough to leave room for a word. */
const LETTER = 0.54;

/** Round steps from below the smallest value to above the largest, as PowerPoint picks them. */
export function chartTicks(values: readonly number[], count = 6) {
  const low = Math.min(0, ...values), high = Math.max(0, ...values);
  const span = high - low || 1;
  const rough = span / (count - 1), power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((size) => size * power).find((size) => size >= rough * 0.999)!;
  const digits = Math.max(0, -Math.floor(Math.log10(step)) + 1);
  const at = (index: number) => Number((index * step).toFixed(digits));
  const first = Math.floor(low / step + 1e-9), last = Math.max(Math.ceil(high / step - 1e-9), first + 1);
  return Array.from({ length: last - first + 1 }, (_, index) => at(first + index));
}

const shown = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 6 });
const fitted = (word: string, width: number) => {
  const letters = Math.max(2, Math.floor(width / (LABEL * LETTER)));
  return word.length > letters ? `${word.slice(0, letters - 1).trimEnd()}…` : word;
};

/** A graph on a slide, drawn as PowerPoint draws the one in the file. Its colours are the file's own where it has them. */
export function SlideChart({ chart, colors, hole, beside, look, width, height }: { chart: SlideChartData; colors?: readonly string[]; /** A pie with its middle left out. */ hole?: boolean; /** Its legend stands on the right, not underneath. */ beside?: boolean; /** What PowerPoint draws beyond the page's own graphs. */ look?: SlideChartLook; width: number; height: number }) {
  // As a picture: nothing written in a file reaches the page itself.
  const picture = useMemo(() => look && `data:image/svg+xml;charset=utf-8,${encodeURIComponent(slideChartSvg(chart, look, width * (12 / LABEL), height * (12 / LABEL)))}`, [chart, look, width, height]);
  // eslint-disable-next-line @next/next/no-img-element -- a drawing made here, not a file
  if (picture) return <img className="presentation-chart" src={picture} alt="" draggable={false} />;
  const type = chart.chartType ?? "column";
  const series = type === "pie" ? chart.series.slice(0, 1) : chart.series;
  const categories = chart.categories.length ? chart.categories : series[0]?.categories ?? [];
  const count = Math.max(categories.length, ...series.map((entry) => entry.values.length), 0);
  const names = Array.from({ length: count }, (_, index) => categories[index] ?? String(index + 1));
  const color = (index: number) => colors?.[index] ?? CHART_COLORS[index % CHART_COLORS.length]!;
  const top = chart.title ? TITLE * 1.9 : 8;
  const keys = type === "pie" ? names : series.map((entry) => entry.name);
  const side = beside && chart.showLegend ? sideKeys(keys, width * 0.35, height - top - 16) : undefined;
  const legend = chart.showLegend && !side ? legendRows(keys, width - 24) : [];
  const legendHeight = legend.length * LABEL * 1.45 + (legend.length ? 8 : 0);
  const frame = { left: 12, right: width - 12 - (side ? side.width + 10 : 0), top, bottom: height - 8 - legendHeight };
  return (
    <svg className="presentation-chart" viewBox={`0 0 ${width} ${height}`} role="presentation" fontSize={LABEL}>
      {chart.title ? <text x={width / 2} y={TITLE * 1.25} fontSize={TITLE} textAnchor="middle">{fitted(chart.title, (width - 16) * (LABEL / TITLE))}</text> : null}
      {type === "pie"
        ? <Slices values={series[0]?.values ?? []} names={names} color={color} frame={frame} hole={hole} />
        : <Plot chart={{ ...chart, chartType: type }} series={series} names={names} color={color} frame={frame} />}
      {side ? (
        <g transform={`translate(${width - 8 - side.width} ${(top + height - side.names.length * LABEL * 1.6) / 2 + LABEL})`}>
          {side.names.map((name, index) => (
            <g key={index} transform={`translate(0 ${index * LABEL * 1.6})`}>
              <rect y={-LABEL * 0.62} width={LABEL * 0.62} height={LABEL * 0.62} fill={color(index)} />
              <text x={LABEL}>{name}</text>
            </g>
          ))}
        </g>
      ) : null}
      {legend.map((row, line) => (
        <g key={line} transform={`translate(${(width - row.width) / 2} ${height - legendHeight + LABEL * (1 + line * 1.45)})`}>
          {row.keys.map((key) => (
            <g key={key.index} transform={`translate(${key.x} 0)`}>
              <rect y={-LABEL * 0.62} width={LABEL * 0.62} height={LABEL * 0.62} fill={color(key.index)} />
              <text x={LABEL}>{key.name}</text>
            </g>
          ))}
        </g>
      ))}
    </svg>
  );
}

/** A legend down the side, as wide as its longest name and as long as there is room. */
function sideKeys(all: readonly string[], room: number, height: number) {
  const names = all.slice(0, Math.max(1, Math.floor(height / (LABEL * 1.6)))).map((name) => fitted(name, room - LABEL));
  return { names, width: LABEL + Math.max(...names.map((name) => name.length), 1) * LABEL * LETTER };
}

function legendRows(names: readonly string[], room: number) {
  const rows: Array<{ width: number; keys: Array<{ name: string; index: number; x: number }> }> = [];
  names.forEach((full, index) => {
    const name = fitted(full, Math.min(room - LABEL, 260));
    const size = LABEL * 2.2 + name.length * LABEL * LETTER;
    let row = rows.at(-1);
    if (!row || row.width + size > room) rows.push(row = { width: 0, keys: [] });
    row.keys.push({ name, index, x: row.width });
    row.width += size;
  });
  // A long list of slices is cut before it takes the graph's own room.
  return rows.slice(0, 3);
}

type Frame = { left: number; right: number; top: number; bottom: number };

function Slices({ values, names, color, frame, hole }: { hole?: boolean; values: readonly number[]; names: readonly string[]; color: (index: number) => string; frame: Frame }) {
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  const x = (frame.left + frame.right) / 2, y = (frame.top + frame.bottom) / 2;
  const radius = Math.max(4, Math.min(frame.right - frame.left, frame.bottom - frame.top) / 2 - 4);
  if (!total) return <circle cx={x} cy={y} r={radius} fill="none" stroke="currentColor" strokeOpacity={0.25} />;
  const edges = values.reduce<number[]>((all, value) => [...all, all.at(-1)! + Math.max(0, value) / total], [0]);
  const inner = hole ? radius / 2 : 0;
  const point = (share: number, far = radius) => `${x + far * Math.sin(share * 2 * Math.PI)} ${y - far * Math.cos(share * 2 * Math.PI)}`;
  return values.map((value, index) => {
    const share = edges[index + 1]! - edges[index]!;
    if (share <= 0) return null;
    const label = `${names[index]}: ${shown(value)} (${Math.round(share * 100)}%)`;
    const wide = share > 0.5 ? 1 : 0;
    const [from, to] = [edges[index]!, edges[index + 1]!];
    return share > 0.9999
      ? <circle key={index} cx={x} cy={y} r={hole ? radius * 0.75 : radius} {...(hole ? { fill: "none", stroke: color(index), strokeWidth: radius / 2 } : { fill: color(index) })}><title>{label}</title></circle>
      : <path key={index} d={hole ? `M${point(from)}A${radius} ${radius} 0 ${wide} 1 ${point(to)}L${point(to, inner)}A${inner} ${inner} 0 ${wide} 0 ${point(from, inner)}Z` : `M${x} ${y}L${point(from)}A${radius} ${radius} 0 ${wide} 1 ${point(to)}Z`} fill={color(index)} stroke="#fff" strokeWidth={1.5}><title>{label}</title></path>;
  });
}

function Plot({ chart, series, names, color, frame }: { chart: SlideChartData; series: SlideChartData["series"]; names: readonly string[]; color: (index: number) => string; frame: Frame }) {
  const sideways = chart.chartType === "bar";
  const values = series.flatMap((entry) => entry.values);
  const tall = frame.bottom - frame.top;
  const ticks = chartTicks(values, Math.max(3, Math.min(8, Math.round((sideways ? frame.right - frame.left : tall) / (sideways ? 70 : 42)))));
  const low = ticks[0]!, high = ticks.at(-1)!;
  const [below, beside] = sideways ? [chart.valueAxisTitle, chart.axisTitle] : [chart.axisTitle, chart.valueAxisTitle];
  const longest = Math.max(...(sideways ? names : ticks.map(shown)).map((word) => word.length), 1) * LABEL * LETTER;
  const margin = Math.min(longest, (frame.right - frame.left) * 0.35);
  const left = frame.left + (beside ? LABEL * 1.6 : 0) + margin + 8;
  const right = frame.right - (sideways ? LABEL : 0);
  const bottom = frame.bottom - LABEL * 1.5 - (below ? LABEL * 1.6 : 0);
  const top = frame.top + LABEL * 0.5;
  const along = (value: number) => sideways ? left + ((value - low) / (high - low)) * (right - left) : bottom - ((value - low) / (high - low)) * (bottom - top);
  const band = (sideways ? bottom - top : right - left) / Math.max(1, names.length);
  // A sideways graph counts its categories up from the bottom.
  const middle = (index: number) => sideways ? bottom - (index + 0.5) * band : left + (index + 0.5) * band;
  const bars = chart.chartType === "bar" || chart.chartType === "column";
  // An area runs edge to edge; a line's points stand over the middle of their names.
  const across = (index: number) => chart.chartType === "area" && names.length > 1 ? left + (index / (names.length - 1)) * (right - left) : middle(index);
  const bar = band / (series.length + 1.5);
  const every = Math.max(1, sideways ? Math.ceil((LABEL * 1.2) / band) : names.some((name) => name.length * LABEL * LETTER > band * 1.9) ? Math.ceil((LABEL * 3) / band) : Math.ceil((Math.max(...names.map((name) => name.length), 1) * LABEL * LETTER + 6) / band / 2));
  const zero = along(Math.max(low, Math.min(high, 0)));
  return (
    <>
      <g stroke="currentColor" strokeOpacity={0.16}>
        {ticks.map((tick) => sideways
          ? <line key={tick} x1={along(tick)} x2={along(tick)} y1={top} y2={bottom} />
          : <line key={tick} x1={left} x2={right} y1={along(tick)} y2={along(tick)} />)}
      </g>
      {ticks.map((tick) => sideways
        ? <text key={tick} x={along(tick)} y={bottom + LABEL * 1.25} textAnchor="middle">{shown(tick)}</text>
        : <text key={tick} x={left - 8} y={along(tick) + LABEL * 0.35} textAnchor="end">{shown(tick)}</text>)}
      {names.map((name, index) => index % every ? null : sideways
        ? <text key={index} x={left - 8} y={middle(index) + LABEL * 0.35} textAnchor="end">{fitted(name, margin + 4)}</text>
        : <text key={index} x={across(index)} y={bottom + LABEL * 1.25} textAnchor="middle">{fitted(name, band * every)}</text>)}
      {bars ? series.flatMap((entry, row) => entry.values.map((value, index) => {
        const start = middle(index) + (sideways ? -1 : 1) * (row - series.length / 2) * bar - (sideways ? bar : 0);
        const end = along(value), size = Math.abs(end - zero);
        return (
          <rect key={`${row}:${index}`} fill={color(row)} {...(sideways ? { x: Math.min(end, zero), y: start, width: size, height: bar } : { x: start, y: Math.min(end, zero), width: bar, height: size })}>
            <title>{`${names[index]}, ${entry.name}: ${shown(value)}`}</title>
          </rect>
        );
      })) : series.map((entry, row) => {
        const line = entry.values.map((value, index) => `${across(index)} ${along(value)}`);
        if (!line.length) return null;
        return chart.chartType === "area"
          ? <path key={row} fill={color(row)} d={`M${across(0)} ${zero}L${line.join("L")}L${across(line.length - 1)} ${zero}Z`}><title>{entry.name}</title></path>
          : (
            <g key={row} fill={color(row)}>
              <path d={`M${line.join("L")}`} fill="none" stroke={color(row)} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
              {entry.values.map((value, index) => <circle key={index} cx={across(index)} cy={along(value)} r={3}><title>{`${names[index]}, ${entry.name}: ${shown(value)}`}</title></circle>)}
            </g>
          );
      })}
      <line {...(sideways ? { x1: zero, x2: zero, y1: top, y2: bottom } : { x1: left, x2: right, y1: zero, y2: zero })} stroke="currentColor" strokeOpacity={0.45} />
      {below ? <text x={(left + right) / 2} y={frame.bottom - 3} textAnchor="middle">{fitted(below, right - left)}</text> : null}
      {beside ? <text transform={`translate(${frame.left + LABEL * 0.8} ${(top + bottom) / 2}) rotate(-90)`} textAnchor="middle">{fitted(beside, bottom - top)}</text> : null}
    </>
  );
}
