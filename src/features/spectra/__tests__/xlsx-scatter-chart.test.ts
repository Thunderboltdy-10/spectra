import { mkdirSync, writeFileSync } from "node:fs";
import { Workbook } from "@ariadng/office/xlsx";
import { childOrderIndex } from "@ariadng/office/schema";
import { parseXml, type XmlElement } from "@ariadng/office/xml";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { xlsxArtifactContent, xlsxOperationsBetween, xlsxProjectionFromContent } from "../lenses/office-content";
import type { XlsxProjection } from "../lenses/projection-contracts";
import { xlsxLens } from "../lenses/xlsx-lens";
import type { SheetChart, SheetsContent } from "../sheets/model";

const CHART_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const OUT = process.env.SPECTRA_CHART_OUT;

async function results() {
  const workbook = Workbook.create();
  const sheet = workbook.sheets()[0] ?? workbook.addSheet("Sheet1");
  [["Mass (g)", "Time (s)", "SD (s)"], [1, 2.1, 0.1], [2, 3.9, 0.2], [3, 6.2, 0.15], [4, 7.8, 0.3]].forEach((row, r) =>
    row.forEach((value, c) => sheet.setCell(`${"ABC"[c]}${r + 1}`, value)));
  return workbook.save();
}

/** The chart in a saved file, after checking that it is XML Excel accepts: every element known where it stands, and in order. */
function chartPart(payload: Uint8Array) {
  const files = unzipSync(payload);
  const xml = strFromU8(files[Object.keys(files).find((name) => /^xl\/charts\/chart\d+\.xml$/.test(name))!]!);
  const problems: string[] = [];
  const check = (node: XmlElement) => {
    if (node.namespaceUri() !== CHART_NS) return problems.push(`<${node.localName}> belongs to nothing`);
    let last = -1;
    for (const child of node.elements()) {
      if (child.namespaceUri() !== null && child.namespaceUri() !== CHART_NS) continue;
      const place = childOrderIndex(CHART_NS, node.localName, CHART_NS, child.localName);
      if (place === undefined) problems.push(`<${child.localName}> can't be in <${node.localName}>`);
      else if (place < last) problems.push(`<${child.localName}> comes too late in <${node.localName}>`);
      last = Math.max(last, place ?? last);
      check(child);
    }
  };
  const root = parseXml(xml).root;
  check(root);
  expect(problems).toEqual([]);
  const plotArea = root.find(CHART_NS, "chart")!.find(CHART_NS, "plotArea")!;
  const plots = plotArea.elements().filter((node) => node.localName.endsWith("Chart"));
  const axes = plotArea.elements().filter((node) => node.localName.endsWith("Ax")).map((node) => node.find(CHART_NS, "axId")!.getAttribute("val"));
  expect(new Set(axes).size).toBe(axes.length);
  for (const plot of plots) {
    const ids = plot.findAll(CHART_NS, "axId").map((node) => node.getAttribute("val"));
    expect(ids).toHaveLength(plot.localName === "pieChart" ? 0 : 2);
    expect(axes).toEqual(expect.arrayContaining(ids));
    const scatter = plot.localName === "scatterChart";
    for (const series of plot.findAll(CHART_NS, "ser"))
      expect(series.elements().map((node) => node.localName).filter((name) => ["cat", "val", "xVal", "yVal"].includes(name))).toEqual(scatter ? ["xVal", "yVal"] : ["cat", "val"]);
  }
  return xml;
}

/** Changes the open workbook the way the page does, saves, and opens the file again. */
async function edit(payload: Uint8Array, change: (content: SheetsContent) => void) {
  const opened = await xlsxLens.open(payload);
  const content = xlsxArtifactContent(opened.projection as XlsxProjection);
  change(content);
  const saved = await xlsxLens.materialize({ projection: xlsxProjectionFromContent(content, opened.projection as XlsxProjection), carry: opened.preservedCarry });
  const projection = (await xlsxLens.open(saved)).projection as XlsxProjection;
  // What the page holds and what the file now says are the same, so nothing is saved again.
  expect(xlsxOperationsBetween(projection, xlsxProjectionFromContent(content, projection))).toEqual([]);
  return { saved, content, chart: projection.sheets[0]!.charts![0]! };
}

const graph: SheetChart = {
  id: "chart-1", type: "scatter", sourceRange: "A1:B5", title: "Time against mass",
  xTitle: "Mass (g)", yTitle: "Time (s)", trendline: true, errorBars: "C2:C5", position: { x: 320, y: 40, width: 480, height: 300 },
};

function keep(name: string, payload: Uint8Array) {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/${name}.xlsx`, payload);
}

describe("graphs in Excel files", () => {
  it("writes a scatter graph with its axes, best-fit line and error bars, and reads it back", async () => {
    const { saved, chart } = await edit(await results(), (content) => { content.sheets[0]!.charts.push(graph); });
    keep("scatter", saved);
    const xml = chartPart(saved);
    expect(xml).toContain("<c:dispRSqr");
    expect(chart).toMatchObject({
      type: "scatter", title: "Time against mass", xTitle: "Mass (g)", yTitle: "Time (s)", trendline: true,
      errorBars: "'Sheet1'!$C$2:$C$5", sourceRange: "'Sheet1'!$A$1:$B$5",
      series: [{ name: "Time (s)", categories: "'Sheet1'!$A$2:$A$5", values: "'Sheet1'!$B$2:$B$5" }],
    });
    expect(chart.series![0]).not.toHaveProperty("axis");
  });

  it("follows every change to a graph, and keeps the file valid through each kind", async () => {
    let payload = (await edit(await results(), (content) => { content.sheets[0]!.charts.push(graph); })).saved;
    const details = { xTitle: "Mass (g)", yTitle: "Time (s)", trendline: true, errorBars: "'Sheet1'!$C$2:$C$5" };
    for (const type of ["line", "column", "bar", "area", "scatter", "pie", "scatter", "combo", "line", "scatter"] as const) {
      const next = await edit(payload, (content) => { Object.assign(content.sheets[0]!.charts[0]!, details, { type }); });
      keep(`as-${type}`, next.saved);
      chartPart(next.saved);
      // One series alone makes a combination a column chart, as Excel sees it.
      expect(next.chart.type).toBe(type === "combo" ? "column" : type);
      if (type !== "pie") expect(next.chart).toMatchObject(details);
      payload = next.saved;
    }
    const cleared = await edit(payload, (content) => { for (const key of ["xTitle", "yTitle", "trendline", "errorBars"] as const) delete content.sheets[0]!.charts[0]![key]; });
    chartPart(cleared.saved);
    for (const key of ["xTitle", "yTitle", "trendline", "errorBars"]) expect(cleared.chart).not.toHaveProperty(key);
  });

  it("points a graph at other cells", async () => {
    const first = await edit(await results(), (content) => { content.sheets[0]!.charts.push({ ...graph, errorBars: undefined }); });
    const { saved, chart } = await edit(first.saved, (content) => { content.sheets[0]!.charts[0]!.sourceRange = "A1:C4"; delete content.sheets[0]!.charts[0]!.series; });
    chartPart(saved);
    expect(chart.series!.map((series) => [series.name, series.values])).toEqual([["Time (s)", "'Sheet1'!$B$2:$B$4"], ["SD (s)", "'Sheet1'!$C$2:$C$4"]]);
  });

  /** The same graph as another program writes it: no prefix on its elements, its own colours, and a title in two pieces. */
  async function foreign() {
    const files = unzipSync((await edit(await results(), (content) => { content.sheets[0]!.charts.push(graph); })).saved);
    const name = Object.keys(files).find((path) => /^xl\/charts\/chart\d+\.xml$/.test(path))!;
    const xml = strFromU8(files[name]!)
      .replace(/(<\/?)c:/g, "$1").replace("xmlns:c=", "xmlns=")
      .replaceAll("169B69", "C00000").replaceAll('sz="1100"', 'sz="1700"')
      .replace("<a:t>Time against mass</a:t></a:r>", '<a:t>Time against </a:t></a:r><a:r><a:rPr i="1"/><a:t>mass</a:t></a:r>');
    return zipSync({ ...files, [name]: strToU8(xml) });
  }

  it("keeps another program's graph as it was when a number in the sheet changes", async () => {
    const before = await foreign();
    const xml = chartPart(before);
    const { saved, chart } = await edit(before, (content) => { content.sheets[0]!.cells.B3 = { value: 44 }; });
    expect(chart).toMatchObject({ type: "scatter", title: "Time against mass", xTitle: "Mass (g)", yTitle: "Time (s)", trendline: true, sourceRange: "'Sheet1'!$A$1:$B$5" });
    // Only the stored copy of that number is new.
    expect(chartPart(saved)).toBe(xml.replaceAll("<v>3.9</v>", "<v>44</v>"));
    keep("foreign", saved);
  });

  it("changes the words of a title and leaves its look, colours and axes alone", async () => {
    const { saved, chart } = await edit(await foreign(), (content) => { Object.assign(content.sheets[0]!.charts[0]!, { title: "Fall time", yTitle: "Time (ms)" }); });
    expect(chart).toMatchObject({ title: "Fall time", yTitle: "Time (ms)", xTitle: "Mass (g)", trendline: true });
    const xml = chartPart(saved);
    expect(xml).toContain('sz="1700"');
    expect(xml).toContain("C00000");
  });

  it("leaves an empty cell out of the graph instead of calling it zero", async () => {
    const { saved } = await edit(await results(), (content) => { content.sheets[0]!.charts.push(graph); delete content.sheets[0]!.cells.B3; });
    const stored = chartPart(saved).match(/<c:yVal>[\s\S]*?<\/c:yVal>/)![0];
    expect(stored).toContain('<c:ptCount val="4"/>');
    expect(stored.match(/<c:pt /g)).toHaveLength(3);
    expect(stored).not.toContain('idx="1"');
  });

  it("keeps a second graph apart from one deleted in the same go", async () => {
    const first = await edit(await results(), (content) => { content.sheets[0]!.charts.push(graph, { ...graph, id: "chart-2", title: "Kept" }); });
    const opened = await xlsxLens.open(first.saved);
    const content = xlsxArtifactContent(opened.projection as XlsxProjection);
    content.sheets[0]!.charts = [content.sheets[0]!.charts[1]!, { ...graph, id: "chart-3", title: "New" }];
    const saved = await xlsxLens.materialize({ projection: xlsxProjectionFromContent(content, opened.projection as XlsxProjection), carry: opened.preservedCarry });
    expect(((await xlsxLens.open(saved)).projection as XlsxProjection).sheets[0]!.charts!.map((chart) => chart.title).sort()).toEqual(["Kept", "New"]);
  });
});
