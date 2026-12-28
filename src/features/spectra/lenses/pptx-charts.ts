import type { OfficeDocument } from "@ariadng/office/document";
import type { Presentation } from "@ariadng/office/pptx";
import type { OpcPart } from "@ariadng/office/opc";
import { insertInSchemaOrder } from "@ariadng/office/schema";
import { Workbook } from "@ariadng/office/xlsx";
import { parseXml, serializeXml, type XmlElement } from "@ariadng/office/xml";
import { columnIndex, columnName } from "../sheets/model";
import { quoteSheetPrefix } from "../sheets/formula-refs";
import type { SlideChart } from "./pptx-authored";
import type { XlsxChartProjection } from "./projection-contracts";
import {
  CHART_NS, CHART_REL, CT_CHART, REL, SML, TABLE_REL,
  chartAxes, chartPlots, chartSeriesNodes, chartTitleText, chartTypeAndElement,
  firstDescendant, setChartHeading, setChartLegend, setChartTitle, setChartType, standardChartDocument, textOf, updateChartSeries,
} from "./xlsx-native";

const PACKAGE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/package";
const CT_WORKBOOK = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main";
/** Words a slide's graph is read at from the back of a room. */
const TEXT = `<c:txPr xmlns:c="${CHART_NS}" xmlns:a="${A_NS}"><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400"/></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;

/** One column of cells a graph reads: `Sheet1!$B$2:$B$5`. */
function columnRange(formula: string | undefined) {
  const match = formula?.match(/^(?:'((?:[^']|'')+)'|([^'!]+))!\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i);
  if (!match || (match[5] && match[5].toUpperCase() !== match[3]!.toUpperCase())) return undefined;
  return { sheet: match[1]?.replaceAll("''", "'") ?? match[2]!, column: columnIndex(match[3]!.toUpperCase()), first: Number(match[4]), last: Number(match[6] ?? match[4]) };
}

function seriesRange(series: XmlElement | undefined, part: "cat" | "val") {
  return columnRange((series?.find(CHART_NS, part) ?? series?.find(CHART_NS, part === "cat" ? "xVal" : "yVal"))?.elements()[0]?.find(CHART_NS, "f")?.text());
}

type ChartNumbers = { categories: ReadonlyArray<string | number | null>; series: ReadonlyArray<{ name: string; categories?: readonly string[]; values: ReadonlyArray<number | null> }> };

/**
 * Puts the graph's numbers in its own sheet, where it already reads them or,
 * for a new one, names across the top and categories down the side. Says
 * which cells each series reads.
 */
export async function writeChartNumbers(workbook: Workbook, chart: ChartNumbers, current: XmlElement[]) {
  const first = seriesRange(current[0], "val");
  const named = first ? workbook.sheet(first.sheet) : undefined;
  const sheet = named ?? workbook.sheets()[0]!;
  const top = named && first!.first > 1 ? first!.first : 2;
  const across = (named ? seriesRange(current[0], "cat")?.column : undefined) ?? 0;
  const columns = chart.series.map((_, index) => named ? seriesRange(current[index], "val")?.column : undefined);
  let next = Math.max(across, ...current.map((series) => seriesRange(series, "val")?.column ?? 0)) + 1;
  const places = columns.map((column) => column ?? next++);
  const categories = chart.categories.length ? chart.categories : chart.series[0]?.categories ?? [];
  const rows = Math.max(1, categories.length, ...chart.series.map((series) => series.values.length));
  const prefix = quoteSheetPrefix(sheet.name);
  const cells = (column: number) => `${prefix}$${columnName(column)}$${top}:$${columnName(column)}$${top + rows - 1}`;
  const fill = (column: number, values: ReadonlyArray<string | number | null>, old: number) => {
    for (let row = 0; row < Math.max(rows, old); row += 1) sheet.setCell(`${columnName(column)}${top + row}`, values[row] ?? null);
  };
  const height = (part: "cat" | "val", index: number) => { const range = named ? seriesRange(current[index], part) : undefined; return range ? range.last - range.first + 1 : 0; };
  fill(across, categories, height("cat", 0));
  chart.series.forEach((series, index) => {
    sheet.setCell(`${columnName(places[index]!)}${top - 1}`, series.name);
    fill(places[index]!, series.values, height("val", index));
  });
  await resizeTable(workbook, sheet, top - 1, top + rows - 1, Math.max(across, ...places));
  return {
    sheet: sheet.name,
    /** Its last column and its rows of numbers, for what is written beside them. */
    place: { last: Math.max(across, ...places), top, rows },
    range: `${prefix}$${columnName(across)}$${top - 1}:$${columnName(Math.max(across, ...places))}$${top + rows - 1}`,
    series: chart.series.map((series, index) => ({ name: series.name, categories: cells(across), values: cells(places[index]!) })),
  };
}

/** PowerPoint keeps a graph's numbers in a table. Its headings have to say what the cells say, or Excel calls the sheet damaged. */
async function resizeTable(workbook: Workbook, sheet: ReturnType<Workbook["sheets"]>[number], header: number, bottom: number, right: number) {
  const packageModel = workbook.office.package;
  const part = packageModel.getPart(sheet.partName);
  for (const relation of part?.relationships().byType(TABLE_REL) ?? []) {
    const table = packageModel.relatedPart(part!, relation.id);
    const root = table && (await workbook.office.xml(table.name)).root;
    const place = root?.getAttribute("ref")?.match(/^([A-Z]+)(\d+):/);
    const columns = root?.find(SML, "tableColumns");
    if (!root || !place || !columns || Number(place[2]) !== header) continue;
    const left = columnIndex(place[1]!);
    const last = Math.max(right, left);
    root.setAttribute("ref", `${place[1]}${header}:${columnName(last)}${Math.max(bottom, header + 1)}`);
    root.find(SML, "autoFilter")?.setAttribute("ref", root.getAttribute("ref")!);
    const old = columns.findAll(SML, "tableColumn");
    const ids = old.map((column) => Number(column.getAttribute("id")));
    const used = new Set<string>();
    for (let index = 0; index <= last - left; index += 1) {
      const column = old[index] ?? old.at(-1)!.clone();
      if (!old[index]) { column.setAttribute("id", String(Math.max(0, ...ids) + index - old.length + 1)); columns.appendChild(column); }
      const address = `${columnName(left + index)}${header}`;
      let name = String(sheet.getCell(address) ?? "") || (old[index]?.getAttribute("name") ?? " ");
      while (used.has(name.toLowerCase())) name = `${name}${index + 1}`;
      used.add(name.toLowerCase());
      column.setAttribute("name", name);
      if (sheet.getCell(address) !== name) sheet.setCell(address, name);
    }
    for (const column of old.slice(last - left + 1)) columns.removeChild(column);
    columns.setAttribute("count", String(last - left + 1));
    workbook.office.markDirty(table!.name);
  }
}

function asSheetChart(chart: SlideChart, numbers: Awaited<ReturnType<typeof writeChartNumbers>>) {
  return {
    id: "chart", type: chart.chartType ?? "bar", sourceRange: numbers.range, title: chart.title ?? "",
    ...(chart.axisTitle ? { xTitle: chart.axisTitle } : {}), ...(chart.valueAxisTitle ? { yTitle: chart.valueAxisTitle } : {}),
    ...(chart.showLegend !== undefined ? { showLegend: chart.showLegend } : {}),
    position: { x: 0, y: 0, width: 1, height: 1 }, series: numbers.series,
  } satisfies XlsxChartProjection;
}

/** A slide deck or a Word document: whatever holds the graph. */
type Owner = { office: OfficeDocument };

export function nextOfficePart(owner: Owner, name: (index: number) => string) {
  let index = 1;
  while (owner.office.package.getPart(name(index))) index += 1;
  return name(index);
}

/** Gives a graph a sheet of its own to be edited from in Office. */
export function attachWorkbook(owner: Owner, folder: "/ppt" | "/word", chartPart: OpcPart, root: XmlElement, payload: Uint8Array) {
  const name = nextOfficePart(owner, (index) => `${folder}/embeddings/Microsoft_Excel_Sheet${index}.xlsx`);
  owner.office.package.addPart(name, CT_WORKBOOK, payload);
  const relation = chartPart.relationships().add({ type: PACKAGE_REL, target: `../embeddings/${name.split("/").at(-1)}` });
  const old = root.find(CHART_NS, "externalData");
  if (old) root.removeChild(old);
  insertInSchemaOrder(root, parseXml(`<c:externalData xmlns:c="${CHART_NS}" xmlns:r="${REL}" r:id="${relation.id}"><c:autoUpdate val="0"/></c:externalData>`).root);
}

/** The sheet a graph keeps its numbers in, and how to put it back; a new one where there is none that opens. */
export async function chartWorkbook(owner: Owner, folder: "/ppt" | "/word", chartPart: OpcPart, root: XmlElement) {
  const relation = chartPart.relationships().byType(PACKAGE_REL).find((candidate) => candidate.targetMode !== "External");
  const part = relation && owner.office.package.relatedPart(chartPart, relation.id);
  let workbook: Workbook | undefined;
  if (part) try { workbook = await Workbook.open(await part.read()); } catch { /* A sheet that can't be opened is replaced by one that can. */ }
  // One written before the format was settled (an Office 2007 beta) opens with no sheets in it: nothing reads those cells any more.
  if (!workbook?.sheets().length) workbook = undefined;
  const known = Boolean(workbook);
  return {
    workbook: workbook ?? Workbook.create(),
    known,
    write: (payload: Uint8Array) => { if (part && (known || part.contentType === CT_WORKBOOK)) part.write(payload); else attachWorkbook(owner, folder, chartPart, root, payload); },
  };
}

/** Adds a new graph's parts to the file and links them to its slide. */
export async function createSlideChart(deck: Presentation, slidePartName: string, chart: SlideChart) {
  const workbook = Workbook.create();
  const numbers = await writeChartNumbers(workbook, chart, []);
  const document = standardChartDocument(workbook, asSheetChart(chart, numbers), numbers.sheet);
  insertInSchemaOrder(document.root, parseXml(TEXT).root);
  const name = nextOfficePart(deck, (index) => `/ppt/charts/chart${index}.xml`);
  const part = deck.office.package.addPart(name, CT_CHART, serializeXml(document));
  attachWorkbook(deck, "/ppt", part, (await deck.office.xml(name)).root, await workbook.save());
  deck.office.markDirty(name);
  return deck.office.package.getPart(slidePartName)!.relationships().add({ type: CHART_REL, target: `../charts/${name.split("/").at(-1)}` }).id;
}

async function writeData(deck: Presentation, chartPart: OpcPart, root: XmlElement, chart: SlideChart) {
  const { workbook, known, write } = await chartWorkbook(deck, "/ppt", chartPart, root);
  const type = chart.chartType ?? chartTypeAndElement(root).type;
  const numbers = await writeChartNumbers(workbook, chart, known ? chartSeriesNodes(root) : []);
  const asked = { ...asSheetChart(chart, numbers), type };
  if (type !== "histogram" && type !== chartTypeAndElement(root).type) setChartType(root, type);
  updateChartSeries(workbook, root, asked, numbers.sheet);
  write(await workbook.save());
}

/** What stands over a graph: its title or, unless the file says not to, the name of its only series. */
export function chartHeading(root: XmlElement) {
  const owner = root.find(CHART_NS, "chart");
  const title = owner?.find(CHART_NS, "title");
  const said = chartTitleText(title);
  const automatic = title || !/^(?:1|true)$/.test(owner?.find(CHART_NS, "autoTitleDeleted")?.getAttribute("val") ?? "0");
  const series = said || !automatic ? [] : chartSeriesNodes(root);
  const name = series.length === 1 ? series[0]!.find(CHART_NS, "tx") : undefined;
  return said || (name ? textOf(firstDescendant(name, CHART_NS, "v")).trim() : "");
}

/**
 * Changes a graph the file has, keeping what PowerPoint gave it that Spectra
 * doesn't show. `shown` is how the page last read it: a kind or numbers that
 * are still those stay exactly as PowerPoint wrote them.
 */
export async function updateSlideChart(deck: Presentation, chartPart: OpcPart, chart: SlideChart, shown?: SlideChart) {
  const root = (await deck.office.xml(chartPart.name)).root;
  const data = (value: SlideChart) => JSON.stringify([value.categories, value.series.map(({ name, categories, values }) => [name, categories.length ? categories : value.categories, values])]);
  const sameKind = !chart.chartType || chart.chartType === shown?.chartType;
  if (!shown || !sameKind || data(chart) !== data(shown)) await writeData(deck, chartPart, root, sameKind ? { ...chart, chartType: undefined } : chart);
  if (chart.showLegend !== undefined) setChartLegend(root, chart.showLegend);
  const owner = root.find(CHART_NS, "chart");
  if (owner && chart.title !== undefined && chartHeading(root) !== (chart.title ?? "")) setChartHeading(owner, chart.title ?? undefined);
  const { x, y } = chartAxes(root);
  const sideways = chartPlots(root).plots[0]?.find(CHART_NS, "barDir")?.getAttribute("val") === "bar";
  for (const [axis, title, turned] of [[x, chart.axisTitle, sideways], [y, chart.valueAxisTitle, !sideways]] as const)
    if (axis && title !== undefined && chartTitleText(axis.find(CHART_NS, "title")) !== (title ?? "")) setChartTitle(axis, title ?? undefined, turned ? "up" : "across");
  // Spectra once left an empty entry here, and PowerPoint calls the file damaged.
  const extensions = root.find(CHART_NS, "extLst");
  for (const extension of extensions?.elements() ?? []) if (!extension.elements().length) extensions!.removeChild(extension);
  if (extensions && !extensions.elements().length) root.removeChild(extensions);
  deck.office.markDirty(chartPart.name);
  return root;
}
