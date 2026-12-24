import { parseXml, type XmlElement } from "@ariadng/office/xml";
import { chartPlaceholderSvg, chartSvg, type ChartAxis, type ChartSeries, type DrawnChart, type ErrorBars, type Marker, type SlideChartLook, type Trendline } from "./chart-svg";

export { formatChartNumber } from "./chart-svg";

/**
 * A Word chart drawn from the values Word cached in its chart part.
 *
 * Spectra never edits a chart: the part stays exactly as Word wrote it. This
 * turns its cached series into an SVG picture so the chart shows where it sits
 * in the document. Scatter, line, area, pie, column and bar charts are drawn with their
 * axis titles, legend, error bars and trendlines; anything else is a frame at
 * the chart's own size that says to edit it in Word.
 */

const MAX_POINTS = 20_000;
const PALETTE = ["#4472C4", "#ED7D31", "#A5A5A5", "#FFC000", "#5B9BD5", "#70AD47", "#264478", "#9E480E", "#636363", "#997300"];
const SCHEME: Record<string, string> = {
  accent1: "#4472C4", accent2: "#ED7D31", accent3: "#A5A5A5", accent4: "#FFC000", accent5: "#5B9BD5", accent6: "#70AD47",
  tx1: "#000000", dk1: "#000000", tx2: "#44546A", dk2: "#44546A", bg1: "#FFFFFF", lt1: "#FFFFFF", bg2: "#E7E6E6", lt2: "#E7E6E6",
};

const isChart = (element: XmlElement, name: string) => element.localName === name;
const child = (element: XmlElement | undefined, name: string) => element?.elements().find((candidate) => candidate.localName === name);
const children = (element: XmlElement | undefined, name: string) => element?.elements().filter((candidate) => candidate.localName === name) ?? [];
const value = (element: XmlElement | undefined, name: string) => child(element, name)?.getAttribute("val") ?? undefined;
const numberValue = (element: XmlElement | undefined, name: string) => {
  const raw = value(element, name);
  const parsed = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
};

function descendants(element: XmlElement): XmlElement[] {
  return element.elements().flatMap((candidate) => [candidate, ...descendants(candidate)]);
}

/** The words of a rich title: every `a:t` in order. */
function richText(element: XmlElement | undefined) {
  if (!element) return undefined;
  const paragraphs = descendants(element).filter((candidate) => candidate.localName === "p");
  const text = (paragraphs.length ? paragraphs : [element])
    .map((paragraph) => descendants(paragraph).filter((candidate) => candidate.localName === "t").map((t) => t.text()).join(""))
    .join(" ")
    .trim();
  return text || undefined;
}

function titleText(title: XmlElement | undefined) {
  const tx = child(title, "tx");
  return richText(child(tx, "rich")) ?? cachedStrings(child(tx, "strRef"))[0];
}

/** Cached point values, placed at their own index. */
function cachedPoints(cache: XmlElement | undefined) {
  if (!cache) return [] as string[];
  const count = Math.min(numberValue(cache, "ptCount") ?? 0, MAX_POINTS);
  const points: string[] = Array.from({ length: count }, () => "");
  for (const point of children(cache, "pt")) {
    const index = Number(point.getAttribute("idx"));
    if (!Number.isInteger(index) || index < 0 || index >= MAX_POINTS) continue;
    points[index] = child(point, "v")?.text() ?? "";
  }
  return points;
}

function cachedStrings(source: XmlElement | undefined) {
  if (!source) return [];
  const cache = child(source, "strCache") ?? child(source, "numCache") ?? (["strLit", "numLit"].includes(source.localName) ? source : undefined);
  return cachedPoints(cache);
}

function cachedNumbers(source: XmlElement | undefined) {
  if (!source) return [] as Array<number | null>;
  const reference = child(source, "numRef") ?? child(source, "strRef") ?? child(source, "numLit") ?? child(source, "strLit");
  const cache = reference && (child(reference, "numCache") ?? child(reference, "strCache") ?? (reference.localName.endsWith("Lit") ? reference : undefined));
  return cachedPoints(cache).map((text) => {
    if (text === "") return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  });
}

function categoryLabels(source: XmlElement | undefined) {
  if (!source) return [];
  const reference = child(source, "strRef") ?? child(source, "numRef") ?? child(source, "multiLvlStrRef") ?? child(source, "strLit") ?? child(source, "numLit");
  if (!reference) return [];
  if (reference.localName === "multiLvlStrRef") {
    const level = child(child(reference, "multiLvlStrCache"), "lvl");
    return cachedPoints(level);
  }
  return cachedStrings(reference);
}

function colorOf(fill: XmlElement | undefined): string | undefined {
  if (!fill) return undefined;
  const rgb = child(fill, "srgbClr")?.getAttribute("val");
  if (rgb && /^[0-9a-f]{6}$/iu.test(rgb)) return `#${rgb.toUpperCase()}`;
  const scheme = child(fill, "schemeClr")?.getAttribute("val");
  if (scheme && SCHEME[scheme]) return SCHEME[scheme];
  const preset = child(fill, "prstClr")?.getAttribute("val");
  if (preset && /^[a-z]+$/iu.test(preset)) return preset;
  return undefined;
}

function shapeLine(shape: XmlElement | undefined) {
  const line = child(shape, "ln");
  if (!line) return { shown: undefined as boolean | undefined, color: undefined as string | undefined };
  if (child(line, "noFill")) return { shown: false, color: undefined };
  return { shown: true, color: colorOf(child(line, "solidFill")) };
}

function errorBarsOf(series: XmlElement, scatter: boolean): ErrorBars[] {
  return children(series, "errBars").flatMap((bars) => {
    const direction = value(bars, "errDir") === "x" && scatter ? "x" : "y";
    const type = (value(bars, "errBarType") ?? "both") as ErrorBars["type"];
    const kind = value(bars, "errValType") ?? "fixedVal";
    const amount = numberValue(bars, "val") ?? 1;
    const drawn = shapeLine(child(bars, "spPr")).color;
    const color = drawn ? { color: drawn } : {};
    if (kind === "cust") {
      const plus = cachedNumbers(child(bars, "plus"));
      const minus = cachedNumbers(child(bars, "minus"));
      return [{ direction, type, ...color, plus: (index) => plus[index] ?? 0, minus: (index) => minus[index] ?? 0 }];
    }
    if (kind === "fixedVal") return [{ direction, type, ...color, plus: () => amount, minus: () => amount }];
    if (kind === "percentage") return [{ direction, type, ...color, plus: (_index, point) => Math.abs(point) * amount / 100, minus: (_index, point) => Math.abs(point) * amount / 100 }];
    return [];
  });
}

function trendlinesOf(series: XmlElement): Trendline[] {
  return children(series, "trendline").flatMap((trendline) => {
    const kind = value(trendline, "trendlineType") as Trendline["kind"] | undefined;
    if (!kind || !["linear", "exp", "log", "poly", "power", "movingAvg"].includes(kind)) return [];
    const name = child(trendline, "name")?.text().trim();
    return [{
      kind,
      order: Math.max(2, Math.min(6, numberValue(trendline, "order") ?? 2)),
      period: Math.max(2, Math.min(255, numberValue(trendline, "period") ?? 2)),
      ...(shapeLine(child(trendline, "spPr")).color ? { color: shapeLine(child(trendline, "spPr")).color } : {}),
      ...(name ? { name } : {}),
      ...(value(trendline, "dispEq") === "1" ? { equation: true } : {}),
    }];
  });
}

function axisOf(element: XmlElement | undefined): ChartAxis {
  const scaling = child(element, "scaling");
  const title = titleText(child(element, "title"));
  const format = child(element, "numFmt")?.getAttribute("formatCode") ?? undefined;
  const log = numberValue(scaling, "logBase");
  return {
    ...(title ? { title } : {}),
    ...(numberValue(scaling, "min") !== undefined ? { min: numberValue(scaling, "min") } : {}),
    ...(numberValue(scaling, "max") !== undefined ? { max: numberValue(scaling, "max") } : {}),
    ...(numberValue(element, "majorUnit") ? { majorUnit: numberValue(element, "majorUnit") } : {}),
    ...(format ? { format } : {}),
    ...(log && log > 1 ? { log } : {}),
    reversed: value(scaling, "orientation") === "maxMin",
    deleted: value(element, "delete") === "1" || value(element, "delete") === "true",
    gridlines: Boolean(child(element, "majorGridlines")),
  };
}

const MARKERS = new Set<Marker>(["none", "circle", "square", "diamond", "triangle", "x", "plus", "star", "dash", "dot"]);

/** Reads a chart part. `null` when it is not a chart this renderer draws. */
export function parseWordChart(xml: string, palette: readonly string[] = PALETTE): DrawnChart | null {
  let root: XmlElement;
  try {
    root = parseXml(xml).root;
  } catch {
    return null;
  }
  if (root.localName !== "chartSpace") return null;
  const chart = child(root, "chart");
  const plotArea = child(chart, "plotArea");
  if (!plotArea) return null;
  const groups = plotArea.elements().filter((element) => element.localName.endsWith("Chart"));
  const supported = groups.filter((group) => ["scatterChart", "lineChart", "areaChart", "pieChart", "barChart"].some((name) => isChart(group, name)));
  if (!supported.length || supported.length !== groups.length) return null;
  const kinds = new Set(supported.map((group) => group.localName));
  if (kinds.size > 1 && !(kinds.size === 2 && kinds.has("scatterChart") && kinds.has("lineChart"))) return null;
  const first = supported[0]!;
  const scatter = isChart(first, "scatterChart");
  const bar = isChart(first, "barChart");
  const grouping = value(first, "grouping");
  const pie = isChart(first, "pieChart");
  const area = isChart(first, "areaChart");
  const kind: DrawnChart["kind"] = scatter ? "scatter" : pie ? "pie" : area ? "area" : bar ? (value(first, "barDir") === "bar" ? "bar" : "column") : "line";
  let categories: string[] = [];
  const series: ChartSeries[] = [];
  for (const group of supported) {
    const groupScatter = isChart(group, "scatterChart");
    const style = value(group, "scatterStyle");
    for (const element of children(group, "ser")) {
      const index = numberValue(element, "idx") ?? series.length;
      const shape = child(element, "spPr");
      const line = shapeLine(shape);
      const fill = colorOf(child(shape, "solidFill"));
      const markerElement = child(element, "marker");
      const symbol = value(markerElement, "symbol") as Marker | undefined;
      const markerColor = colorOf(child(child(markerElement, "spPr"), "solidFill")) ?? shapeLine(child(markerElement, "spPr")).color;
      const color = (bar || area ? fill : line.color) ?? fill ?? markerColor ?? palette[index % palette.length]!;
      const name = cachedStrings(child(child(element, "tx"), "strRef"))[0] ?? child(child(element, "tx"), "v")?.text() ?? `Series ${index + 1}`;
      const ySource = groupScatter ? child(element, "yVal") : child(element, "val");
      const xSource = groupScatter ? child(element, "xVal") : child(element, "cat");
      const y = cachedNumbers(ySource);
      let x: Array<number | null>;
      if (groupScatter) {
        const numeric = cachedNumbers(xSource);
        x = numeric.length && numeric.some((point) => point !== null) ? numeric : y.map((_point, point) => point + 1);
      } else {
        const labels = categoryLabels(xSource);
        if (labels.length > categories.length) categories = labels;
        x = y.map((_point, point) => point);
      }
      const defaultLine = groupScatter ? !["marker", "none"].includes(style ?? "") : !bar;
      const slices = new Map(pie ? children(element, "dPt").map((point) => [numberValue(point, "idx"), colorOf(child(child(point, "spPr"), "solidFill"))]) : []);
      series.push({
        name,
        color,
        ...(pie ? { slices: y.map((_point, point) => slices.get(point) ?? palette[point % palette.length]!) } : {}),
        line: !bar && !pie && !area && (line.shown ?? defaultLine),
        marker: bar || pie || area ? "none" : symbol && MARKERS.has(symbol) ? symbol : groupScatter ? "circle" : "none",
        markerSize: Math.max(2, Math.min(72, numberValue(markerElement, "size") ?? 5)),
        smooth: value(element, "smooth") === "1" || (groupScatter && style?.startsWith("smooth") === true),
        x,
        y,
        errorBars: errorBarsOf(element, groupScatter),
        trendlines: trendlinesOf(element),
      });
    }
  }
  if (!series.length) return null;
  const axes = plotArea.elements().filter((element) => ["valAx", "catAx", "dateAx"].includes(element.localName));
  const horizontal = (element: XmlElement) => ["b", "t"].includes(value(element, "axPos") ?? "");
  let xAxis = axes.find(horizontal);
  let yAxis = axes.find((element) => !horizontal(element));
  if (kind === "bar") [xAxis, yAxis] = [axes.find((element) => element.localName !== "valAx"), axes.find((element) => element.localName === "valAx")];
  const legend = child(chart, "legend");
  const legendPosition = value(legend, "legendPos") as DrawnChart["legend"];
  // A title Word writes itself is the only series' name.
  const title = titleText(child(chart, "title")) ?? (child(chart, "title") && series.length === 1 ? series[0]!.name : undefined);
  return {
    kind,
    ...(bar && numberValue(first, "gapWidth") !== undefined ? { gap: numberValue(first, "gapWidth")! / 100 } : {}),
    stacked: grouping === "percentStacked" ? "percent" : grouping === "stacked" ? "stacked" : "none",
    ...(title ? { title } : {}),
    categories,
    series,
    x: axisOf(xAxis),
    y: axisOf(yAxis),
    ...(legend ? { legend: legendPosition && ["b", "t", "r", "l", "tr"].includes(legendPosition) ? legendPosition : "r" } : {}),
  };
}

/** The chart part as an SVG picture at the given size, or a frame saying to edit it in Word. */
export function renderWordChartSvg(xml: string, width: number, height: number) {
  const chart = parseWordChart(xml);
  return chart ? chartSvg(chart, width, height) : chartPlaceholderSvg(width, height);
}

/** The colours a deck's theme names, spelt out, so a graph is drawn in them. */
function inThemeColors(xml: string, color: (name: string) => string | undefined) {
  let left = false;
  const named = xml.replace(/<((?:\w+:)?)schemeClr(\s[^>]*?)val="(\w+)"/g, (whole, prefix: string, more: string, name: string) => {
    const hex = color(name)?.replace("#", "");
    if (!hex) left = true;
    return hex ? `<${prefix}srgbClr${more}val="${hex}"` : whole;
  });
  return left ? xml : named.replace(/<\/((?:\w+:)?)schemeClr>/g, "</$1srgbClr>");
}

/**
 * How a PowerPoint graph the page has no fields for is drawn (scatter,
 * stacked, with error bars or a trend line). What it says stays the page's.
 */
export function slideChartLook(xml: string, color: (name: string) => string | undefined): SlideChartLook | undefined {
  const accents = [1, 2, 3, 4, 5, 6].map((slot) => { const named = color(`accent${slot}`)?.replace("#", ""); return named ? `#${named}` : PALETTE[slot - 1]!; });
  const chart = parseWordChart(inThemeColors(xml, color), accents);
  // The page's own pies and areas already look like PowerPoint's.
  if (!chart || chart.kind === "pie" || chart.kind === "area" || chart.series.some((series) => series.y.length > 500)) return undefined;
  const axis = ({ title: _title, ...rest }: ChartAxis) => rest;
  return {
    kind: chart.kind,
    stacked: chart.stacked,
    x: axis(chart.x),
    y: axis(chart.y),
    ...(chart.legend ? { legend: chart.legend } : {}),
    series: chart.series.map(({ name: _name, x, y, errorBars, trendlines, ...look }) => ({
      ...look,
      ...(errorBars.length ? { errorBars: errorBars.map(({ direction, type, color, plus, minus }) => {
        const values = (direction === "x" ? x : y).map((value) => value ?? 0);
        return { direction, type, ...(color ? { color } : {}), plus: values.map((value, index) => plus(index, value)), minus: values.map((value, index) => minus(index, value)) };
      }) } : {}),
      ...(trendlines.length ? { trendlines } : {}),
    })),
  };
}
