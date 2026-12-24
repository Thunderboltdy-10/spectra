// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { Presentation } from "@ariadng/office/pptx";
import { parseXml, serializeXml } from "@ariadng/office/xml";
import { describe, expect, it } from "vitest";
import { storedFidelityMap } from "../../../../shared/fidelity-map-storage";
import { fidelityRegionMap } from "../commands/office/fidelity-regions";
import { regionBlockedBy } from "../commands/registry";
import { SlideChart } from "../components/slide-chart";
import type { SlideChartLook } from "../lenses/chart-svg";
import { pptxArtifactContent, pptxProjectionUpdateFromContent } from "../lenses/office-content";
import type { SlideChart as SlideChartData } from "../lenses/pptx-authored";
import { pptxLens } from "../lenses/pptx-lens";
import type { PptxProjection } from "../lenses/projection-contracts";
import { buildPresentationPptx } from "../presentation/io";
import type { PresentationContent } from "../presentation/model";

const C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";

type Shown = SlideChartData & { nativeColors?: string[]; nativeChart?: SlideChartLook; nativeHole?: boolean };
type Change = (content: Shown) => void;

/** A deck with one graph of one series and no title, then its graph's XML as `write` leaves it. */
async function deck(write: (xml: string) => string = (xml) => xml, title?: string) {
  const categories = ["10", "20", "30"];
  const chart = { chartType: "column", categories, series: [{ name: "Rate", categories, values: [1, 3, 2] }], showLegend: false, ...(title ? { title } : {}) };
  const content: PresentationContent = {
    theme: { id: "t", fonts: { heading: "Georgia", body: "Calibri" } },
    slides: [{ id: "one", title: "Results", objects: [{ id: "graph", type: "chart", x: 60, y: 60, width: 600, height: 320, rotation: 0, content: chart }] }],
  };
  const opened = await Presentation.open(new Uint8Array(await (await buildPresentationPptx(content, [])).arrayBuffer()));
  const name = opened.office.package.parts().find((part) => part.name.startsWith("/ppt/charts/chart"))!.name;
  const document = await opened.office.xml(name);
  const next = parseXml(write(new TextDecoder().decode(serializeXml(document)))).root;
  for (const child of [...document.root.children]) document.root.removeChild(child);
  for (const child of [...next.children]) document.root.appendChild(child);
  opened.office.markDirty(name);
  return opened.save();
}

const graph = (projection: unknown) => (pptxArtifactContent(projection as PptxProjection) as PresentationContent).slides[0]!.objects.find((item) => item.type === "chart")!.content as Shown;

/** The graph as the page shows it, after a change is saved and the file read again. */
async function after(payload: Uint8Array, change: Change) {
  const opened = await pptxLens.open(payload);
  const content = pptxArtifactContent(opened.projection as PptxProjection) as PresentationContent;
  change(content.slides[0]!.objects.find((item) => item.type === "chart")!.content as Shown);
  const update = pptxProjectionUpdateFromContent(content, opened.projection as PptxProjection, { objectLists: "complete" });
  const saved = await pptxLens.materialize({ projection: update.projection, carry: opened.preservedCarry });
  const deckNow = await Presentation.open(saved);
  const part = deckNow.office.package.parts().find((candidate) => candidate.name.startsWith("/ppt/charts/chart"))!;
  return { shown: graph((await pptxLens.open(saved)).projection), xml: new TextDecoder().decode(await part.read()) };
}

const untitled = (deleted: 0 | 1) => (xml: string) => xml
  .replace(/<c:title>[\s\S]*?<\/c:title>/, "")
  .replace(/<c:autoTitleDeleted[^>]*\/>/, "")
  .replace("<c:chart>", `<c:chart><c:autoTitleDeleted val="${deleted}"/>`);

const cache = (values: number[]) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values.map((value, index) => `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`).join("")}</c:numCache>`;
const numbers = (tag: string, cells: string, values: number[]) => `<c:${tag}><c:numRef><c:f>Sheet1!${cells}</c:f>${cache(values)}</c:numRef></c:${tag}>`;
const axis = (id: number, across: number, place: string, title: string) => `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${place}"/><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr lang="en-GB"/><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:crossAx val="${across}"/></c:valAx>`;
/** An experiment's graph as a student draws it: points, a line of best fit and error bars. */
const experiment = (xml: string) => untitled(1)(xml).replace(/<c:plotArea>[\s\S]*<\/c:plotArea>/, `<c:plotArea><c:layout/><c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>
<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Sheet1!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>Rate</c:v></c:pt></c:strCache></c:strRef></c:tx>
<c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="diamond"/><c:size val="9"/><c:spPr><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></c:spPr></c:marker>
<c:trendline><c:trendlineType val="linear"/><c:dispRSqr val="0"/><c:dispEq val="0"/></c:trendline>
<c:errBars><c:errDir val="y"/><c:errBarType val="both"/><c:errValType val="fixedVal"/><c:noEndCap val="0"/><c:val val="0.25"/></c:errBars>
${numbers("xVal", "$A$2:$A$4", [10, 20, 30])}${numbers("yVal", "$B$2:$B$4", [1, 3, 2])}<c:smooth val="0"/></c:ser>
<c:axId val="1"/><c:axId val="2"/></c:scatterChart>${axis(1, 2, "b", "Temperature / °C")}${axis(2, 1, "l", "Rate / s")}</c:plotArea>`).replace("<c:chartSpace ", `<c:chartSpace xmlns:a="${A}" `).replace(/( xmlns:a="[^"]*")([^>]*)\1/, "$1$2");

const drawn = (shown: Shown) => {
  const { container } = render(<SlideChart chart={shown} colors={shown.nativeColors} hole={shown.nativeHole} look={shown.nativeChart} width={600} height={320} />);
  const picture = container.querySelector("img");
  return picture ? decodeURIComponent(picture.src.split(",").slice(1).join(",")) : container.innerHTML;
};

describe("a graph on a slide", () => {
  it("can be added to a deck that already has one", async () => {
    const { fidelityMap } = await pptxLens.open(await deck());
    expect(fidelityMap.entries.some((entry) => entry.regionId === "pptx:feature:chart" && entry.class === "PRESERVED")).toBe(true);
    for (const map of [fidelityMap, storedFidelityMap(fidelityMap) as typeof fidelityMap]) {
      expect(fidelityRegionMap(map.entries)).toMatchObject({ masters: "PRESERVED", layouts: "PRESERVED" });
      expect(regionBlockedBy(fidelityRegionMap(map.entries), ["charts"])).toBeUndefined();
    }
    expect(fidelityRegionMap([...fidelityMap.entries, { regionId: "pptx:feature:macro", feature: "macro", class: "PRESERVED" }])).toMatchObject({ macros: "PRESERVED" });
  });

  it("is headed by its only series' name where PowerPoint heads it so, and not where the file says not to", async () => {
    expect(graph((await pptxLens.open(await deck(untitled(0)))).projection).title).toBe("Rate");
    expect(graph((await pptxLens.open(await deck(untitled(1)))).projection).title).toBeUndefined();
  });

  it("keeps an automatic heading automatic when its numbers change", async () => {
    const { shown, xml } = await after(await deck(untitled(0)), (chart) => { chart.series = [{ ...chart.series[0]!, values: [4, 5, 6] }]; });
    expect(shown.series[0]!.values).toEqual([4, 5, 6]);
    expect(shown.title).toBe("Rate");
    expect(parseXml(xml).root.find(C, "chart")!.find(C, "title")).toBeUndefined();
  });

  it("takes a title, and gives it up", async () => {
    expect((await after(await deck(untitled(1)), (chart) => { chart.title = "Rates"; })).shown.title).toBe("Rates");
    const { shown, xml } = await after(await deck(undefined, "Rates"), (chart) => { chart.title = ""; });
    expect(shown.title).toBeUndefined();
    expect(xml).toMatch(/autoTitleDeleted val="1"/);
  });

  it("is read whole when it is a scatter graph, and drawn with its points, error bars and line of best fit", async () => {
    const shown = graph((await pptxLens.open(await deck(experiment))).projection);
    expect(shown).toMatchObject({ categories: ["10", "20", "30"], axisTitle: "Temperature / °C", valueAxisTitle: "Rate / s", nativeChart: { kind: "scatter" } });
    expect(shown.series[0]!.values).toEqual([1, 3, 2]);
    expect(shown.nativeChart!.series[0]).toMatchObject({ marker: "diamond", line: false, errorBars: [{ plus: [0.25, 0.25, 0.25] }], trendlines: [{ kind: "linear" }] });
    const picture = drawn(shown);
    expect(picture).toContain("Temperature / °C");
    expect(picture).toContain('stroke-dasharray="4 3"');
    expect(drawn({ ...shown, series: [{ ...shown.series[0]!, values: [1, 3, 20] }] })).not.toBe(picture);
  });

  it("stays a scatter graph when its numbers are changed on the page", async () => {
    const { shown, xml } = await after(await deck(experiment), (chart) => { chart.series = [{ ...chart.series[0]!, values: [1, 3, 5] }]; });
    expect(shown.series[0]!.values).toEqual([1, 3, 5]);
    expect(shown.nativeChart!.kind).toBe("scatter");
    expect(xml).toMatch(/scatterChart/);
    expect(xml).toMatch(/errBars/);
    expect(xml).toMatch(/trendline/);
  });

  it("is a ring where the file has a doughnut", async () => {
    const shown = graph((await pptxLens.open(await deck((xml) => xml.replace(/<c:plotArea>[\s\S]*<\/c:plotArea>/, `<c:plotArea><c:layout/><c:doughnutChart><c:varyColors val="1"/>${xml.match(/<c:ser>[\s\S]*?<\/c:ser>/)![0].replace(/<c:invertIfNegative[^>]*\/>/, "")}<c:holeSize val="50"/></c:doughnutChart></c:plotArea>`)))).projection);
    expect(shown).toMatchObject({ chartType: "pie", nativeHole: true });
    expect(drawn(shown)).toMatch(/<path/);
  });
});
