import type { Document } from "@ariadng/office/docx";
import type { OpcPart } from "@ariadng/office/opc";
import { insertInSchemaOrder } from "@ariadng/office/schema";
import { Workbook } from "@ariadng/office/xlsx";
import { XmlElement, parseXml, serializeXml } from "@ariadng/office/xml";
import { columnName } from "../sheets/model";
import { quoteSheetPrefix } from "../sheets/formula-refs";
import type { DrawnChart } from "./chart-svg";
import { chartXValues, documentChartOf, type DocumentChart, type PlacedChart } from "./document-chart";
import { chartDescription } from "./document-chart-words";
import { parseWordChart } from "./docx-chart-svg";
import { attachWorkbook, chartWorkbook, nextOfficePart, writeChartNumbers } from "./pptx-charts";
import type { XlsxChartProjection } from "./projection-contracts";
import { CHART_NS, CHART_REL, CT_CHART, chartSeriesNodes, chartTypeAndElement, setChartLegend, setChartType, standardChartDocument, updateChartSeries, writeChartDetails } from "./xlsx-native";

/*
 * A document's graph as a chart of Word's own: its part, the Excel sheet its
 * numbers are edited in, and the drawing that shows it in the text.
 */

const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
const WP_NS = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const WML_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/** What a graph made in Spectra is called in the file: only those are read back as numbers. */
const NAME = "Spectra graph";
/** Word's own size and grey for the words around a chart. */
const TEXT = `<c:txPr xmlns:c="${CHART_NS}" xmlns:a="${A_NS}"><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="595959"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
const PLAIN = `<c:spPr xmlns:c="${CHART_NS}" xmlns:a="${A_NS}"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>`;

/** Puts the graph's numbers, and how far its error bars reach, into its sheet. */
async function writeNumbers(workbook: Workbook, chart: DocumentChart, current: XmlElement[]): Promise<{ asked: XlsxChartProjection; sheet: string }> {
  const points = Math.max(chart.categories.length, ...chart.series.map((series) => series.values.length));
  const categories = chart.type === "scatter" ? chartXValues(chart) : Array.from({ length: points }, (_, index) => chart.categories[index] ?? (chart.categories.length ? "" : String(index + 1)));
  const numbers = await writeChartNumbers(workbook, { categories, series: chart.series.map((series) => ({ name: series.name, values: series.values })) }, current);
  const sheet = workbook.sheet(numbers.sheet)!;
  const { last, top, rows } = numbers.place;
  const spare = (at: number) => { const name = sheet.getCell(`${columnName(at)}${top - 1}`); return typeof name === "string" && name.endsWith(" ±"); };
  for (let at = last + 1; spare(at); at += 1) for (let row = top - 1; row < top + 1_000 && sheet.getCell(`${columnName(at)}${row}`) != null; row += 1) sheet.setCell(`${columnName(at)}${row}`, null);
  let errorBars: string | undefined;
  if (chart.type !== "pie" && chart.series.some((series) => series.errors?.length)) {
    const column = (index: number) => columnName(last + 1 + index);
    chart.series.forEach((series, index) => {
      sheet.setCell(`${column(index)}${top - 1}`, `${series.name} ±`);
      for (let row = 0; row < rows; row += 1) sheet.setCell(`${column(index)}${top + row}`, series.errors?.[row] ?? 0);
    });
    errorBars = `${quoteSheetPrefix(sheet.name)}${column(0)}${top}:${column(chart.series.length - 1)}${top + rows - 1}`;
  }
  return {
    sheet: sheet.name,
    asked: {
      id: "chart", type: chart.type, sourceRange: numbers.range, title: chart.title ?? "",
      ...(chart.xTitle ? { xTitle: chart.xTitle } : {}), ...(chart.yTitle ? { yTitle: chart.yTitle } : {}),
      ...(chart.trendline ? { trendline: true } : {}), ...(errorBars ? { errorBars } : {}),
      ...(chart.showLegend !== undefined ? { showLegend: chart.showLegend } : {}),
      position: { x: 0, y: 0, width: 1, height: 1 }, series: numbers.series,
    },
  };
}

/** Error bars that reach nowhere say nothing, and Word would draw their caps. */
function dropEmptyErrorBars(root: XmlElement, chart: DocumentChart) {
  chartSeriesNodes(root).forEach((node, index) => {
    if (chart.series[index]?.errors?.some((error) => error > 0)) return;
    for (const bars of node.findAll(CHART_NS, "errBars")) node.removeChild(bars);
  });
}

function drawingId(document: Document) {
  let highest = 0;
  const visit = (node: XmlElement) => {
    if (node.localName === "docPr") highest = Math.max(highest, Number(node.getAttribute("id")) || 0);
    node.elements().forEach(visit);
  };
  visit(document.body());
  return highest + 1;
}

const attribute = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** Adds the graph's parts to the file and draws it at the end of the paragraph. */
export async function appendDocxChart(document: Document, paragraph: XmlElement, placed: PlacedChart) {
  const { data: chart } = placed;
  const workbook = Workbook.create();
  const { asked, sheet } = await writeNumbers(workbook, chart, []);
  const drawn = standardChartDocument(workbook, { ...asked, type: chart.type }, sheet);
  dropEmptyErrorBars(drawn.root, chart);
  insertInSchemaOrder(drawn.root, parseXml(PLAIN).root);
  insertInSchemaOrder(drawn.root, parseXml(TEXT).root);
  const name = nextOfficePart(document, (index) => `/word/charts/chart${index}.xml`);
  const part = document.office.package.addPart(name, CT_CHART, serializeXml(drawn));
  attachWorkbook(document, "/word", part, (await document.office.xml(name)).root, await workbook.save());
  document.office.markDirty(name);
  const relation = document.office.mainPart.relationships().add({ type: CHART_REL, target: `charts/${name.split("/").at(-1)}` });
  const id = drawingId(document);
  paragraph.appendChild(parseXml(
    `<w:r xmlns:w="${WML_NS}"><w:drawing><wp:inline xmlns:wp="${WP_NS}" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${placed.widthEmu}" cy="${placed.heightEmu}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${id}" name="${NAME} ${id}" descr="${attribute(chartDescription(chart))}"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic xmlns:a="${A_NS}"><a:graphicData uri="${CHART_NS}"><c:chart xmlns:c="${CHART_NS}" xmlns:r="${R_NS}" r:id="${relation.id}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
  ).root);
}

type Found = { part: OpcPart; inline: XmlElement };

/** The graph made in Spectra that a paragraph is, or nothing where it holds anything else as well. */
function ownChartIn(document: Document, paragraph: XmlElement): Found | undefined {
  const parts = paragraph.elements().filter((element) => !["pPr", "bookmarkStart", "bookmarkEnd", "proofErr"].includes(element.localName));
  if (parts.length !== 1 || parts[0]!.localName !== "r") return undefined;
  const run = parts[0]!.elements().filter((element) => element.localName !== "rPr" && element.localName !== "lastRenderedPageBreak");
  const inline = run.length === 1 && run[0]!.localName === "drawing" ? run[0]!.elements()[0] : undefined;
  if (inline?.localName !== "inline" || !inline.elements().some((element) => element.localName === "docPr" && element.getAttribute("name")?.startsWith(NAME))) return undefined;
  const chart = inline.elements().find((element) => element.localName === "graphic")?.elements()[0]?.elements()[0];
  const id = chart?.namespaceUri() === CHART_NS ? chart.getAttributeNs(R_NS, "id") : undefined;
  const part = id ? document.office.package.relatedPart(document.office.mainPart, id) : undefined;
  return part ? { part, inline } : undefined;
}

function sizeOf(inline: XmlElement) {
  const extent = inline.elements().find((element) => element.localName === "extent");
  return { widthEmu: Number(extent?.getAttribute("cx")), heightEmu: Number(extent?.getAttribute("cy")) };
}

/** A drawn chart back as its numbers, or nothing where Word has made it something they can't say. */
function chartData(drawn: DrawnChart | null): DocumentChart | null {
  if (!drawn || drawn.stacked !== "none") return null;
  const scatter = drawn.kind === "scatter";
  const xs = drawn.series[0]?.x ?? [];
  if (scatter && drawn.series.some((series) => JSON.stringify(series.x) !== JSON.stringify(xs))) return null;
  const trends = drawn.series.map((series) => series.trendlines);
  const trendline = trends.some((lines) => lines.length);
  if (trendline && !trends.every((lines) => lines.length === 1 && lines[0]!.kind === "linear")) return null;
  const series = drawn.series.map((entry) => {
    if (entry.errorBars.length > 1 || entry.errorBars.some((bars) => bars.direction !== "y" || bars.type !== "both")) return null;
    const bars = entry.errorBars[0];
    const errors = bars ? entry.y.map((value, index) => bars.plus(index, value ?? 0)) : [];
    if (bars && entry.y.some((value, index) => bars.minus(index, value ?? 0) !== errors[index])) return null;
    return { name: entry.name, values: entry.y, ...(errors.some((error) => error > 0) ? { errors } : {}) };
  });
  const numbered = scatter ? xs.every((x, index) => x === index + 1) : drawn.categories.every((name, index) => name === String(index + 1));
  const several = drawn.kind === "pie" || drawn.series.length > 1;
  return documentChartOf({
    type: drawn.kind,
    ...(drawn.title ? { title: drawn.title } : {}),
    ...(drawn.x.title ? { xTitle: drawn.x.title } : {}),
    ...(drawn.y.title ? { yTitle: drawn.y.title } : {}),
    categories: numbered ? [] : scatter ? xs.map((x) => (x === null ? "" : String(x))) : drawn.categories,
    series,
    ...(trendline ? { trendline: true } : {}),
    // Said only where it isn't what the graph would do by itself.
    ...(several && !drawn.legend ? { showLegend: false } : {}),
  });
}

/** The graph a paragraph is, read as its numbers. */
export async function docxChartIn(document: Document, paragraph: XmlElement): Promise<PlacedChart | undefined> {
  const found = ownChartIn(document, paragraph);
  if (!found) return undefined;
  const { widthEmu, heightEmu } = sizeOf(found.inline);
  const data = chartData(parseWordChart(new TextDecoder().decode(serializeXml(await document.office.xml(found.part.name)))));
  return data && Number.isInteger(widthEmu) && Number.isInteger(heightEmu) ? { data, widthEmu, heightEmu } : undefined;
}

/** Gives a graph in the file other numbers, words or size. What Word was used to change about its look stays. */
export async function updateDocxChart(document: Document, paragraph: XmlElement, placed: PlacedChart) {
  const found = ownChartIn(document, paragraph);
  if (!found) return false;
  const { data: chart } = placed;
  const root = (await document.office.xml(found.part.name)).root;
  const { workbook, known, write } = await chartWorkbook(document, "/word", found.part, root);
  if (chart.type !== chartTypeAndElement(root).type) setChartType(root, chart.type);
  const { asked, sheet } = await writeNumbers(workbook, chart, known ? chartSeriesNodes(root) : []);
  updateChartSeries(workbook, root, asked, sheet);
  writeChartDetails(workbook, root, asked, sheet);
  dropEmptyErrorBars(root, chart);
  setChartLegend(root, chart.showLegend !== false && (chart.type === "pie" || chart.series.length > 1));
  write(await workbook.save());
  document.office.markDirty(found.part.name);
  for (const element of found.inline.elements()) {
    if (element.localName === "extent") { element.setAttribute("cx", String(placed.widthEmu)); element.setAttribute("cy", String(placed.heightEmu)); }
    if (element.localName === "docPr") element.setAttribute("descr", chartDescription(chart));
  }
  return true;
}
