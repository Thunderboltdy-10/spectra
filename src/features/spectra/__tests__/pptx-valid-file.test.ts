/* eslint-disable spectra/no-raw-hex-in-styles -- Native PowerPoint fixture colors, not UI styles. */
import { writeFileSync } from "node:fs";
import { DRAWINGML_NAMESPACE, PML_NAMESPACE, Presentation } from "@ariadng/office/pptx";
import { parseXml, serializeNode, type XmlElement } from "@ariadng/office/xml";
import { align, group, restack, ungroup } from "../presentation/arrange";
import { apartFromFile } from "../presentation/clipboard";
import { LINE_FRAME, LINE_SHAPE, setLineArrows, setLineEnds } from "../presentation/lines";
import { holdsWords, listBox, restyleBox } from "../presentation/text-look";
import { describe, expect, it } from "vitest";
import { canonicalSemanticValue } from "../../../../shared/canonical-json";
import { pptxArtifactContent, pptxProjectionUpdateFromContent } from "../lenses/office-content";
import type { PptxProjection } from "../lenses/projection-contracts";
import { authoredObject } from "../lenses/pptx-authored";
import { pptxLens } from "../lenses/pptx-lens";
import { officeReadbackLoss } from "../lenses/office-save";
import { buildPresentationPptx } from "../presentation/io";
import { newSlideFor, placeOnSlide, presentationObjectText, type PresentationContent, type PresentationObject } from "../presentation/model";
import { comparePackageVerdicts } from "../lenses/package-verdicts";
import { assertNativePreservationKept } from "../lenses/preservation-proof";
import { officeFileProblems } from "./support/office-validity";

const object = (id: string, type: PresentationObject["type"], y: number, content: unknown, more: Partial<PresentationObject> = {}): PresentationObject =>
  ({ id, type, x: 60, y, width: 400, height: 80, rotation: 0, content, ...more });

/** A deck as Spectra makes a new one: a title, some points, a shape, a table and a graph. */
async function deck() {
  const chart = { chartType: "column", title: "Rate", categories: ["10", "20", "30"], series: [{ name: "Rate", categories: ["10", "20", "30"], values: [1, 3, 2] }], showLegend: false };
  const content: PresentationContent = {
    theme: { id: "t", fonts: { heading: "Georgia", body: "Calibri" } },
    slides: [
      { id: "one", title: "Enzymes", speakerNotes: "Say hello", objects: [
        object("title", "text", 30, { text: "Enzymes" }),
        object("points", "text", 130, { text: "Fast\nSpecific", paragraphs: [{ runs: [{ text: "Fast", bold: true }], bullet: "bullet" }, { runs: [{ text: "Specific" }], bullet: "bullet" }] }),
        object("box", "shape", 240, { text: "Active site", shape: "rect" }, { style: { fill: "#169b69" } }),
      ] },
      { id: "two", title: "Results", objects: [
        object("table", "table", 60, { rows: [["Temp", "Rate"], ["10", "1"]] }),
        object("graph", "chart", 260, chart, { height: 220 }),
      ] },
    ],
  };
  return new Uint8Array(await (await buildPresentationPptx(content, [])).arrayBuffer());
}

/** For a look at the files themselves, with PowerPoint or against the official schemas. */
const OUT = process.env.SPECTRA_OFFICE_OUT;
function keep(name: string, payload: Uint8Array) {
  if (OUT) writeFileSync(`${OUT}/${name}.pptx`, payload);
  return payload;
}

/** Saves a change, then hands back what the page still holds, what the file now says and what a second save would write. */
async function saved(payload: Uint8Array, change: (content: PresentationContent) => void) {
  const opened = await pptxLens.open(payload);
  const content = pptxArtifactContent(opened.projection as PptxProjection) as PresentationContent;
  change(content);
  const update = pptxProjectionUpdateFromContent(content, opened.projection as PptxProjection, { objectLists: "complete" });
  const file = await pptxLens.materialize({ projection: update.projection, carry: opened.preservedCarry });
  const read = (await pptxLens.open(file)).projection as PptxProjection;
  return { payload: file, content, requested: update.projection, read, again: pptxProjectionUpdateFromContent(content, read, { objectLists: "complete" }).operations };
}

async function edited(payload: Uint8Array, change: (content: PresentationContent) => void) {
  const opened = await pptxLens.open(payload);
  const content = pptxArtifactContent(opened.projection as PptxProjection) as PresentationContent;
  change(content);
  return written(payload, opened, content);
}

/** Writes the page's changes the way a save does, and makes sure the save would not be turned away. */
async function written(payload: Uint8Array, opened: Awaited<ReturnType<typeof pptxLens.open>>, content: PresentationContent) {
  const base = opened.projection as PptxProjection;
  const update = pptxProjectionUpdateFromContent(content, base, { objectLists: "complete" });
  const after = await pptxLens.materialize({ projection: update.projection, carry: opened.preservedCarry });
  await assertNativePreservationKept({ entries: opened.fidelityMap.entries, parts: (await comparePackageVerdicts(payload, after)).parts, before: payload, after, intent: { format: "pptx", projection: base, operations: update.operations } });
  await tablesFillTheirFrames(after);
  return after;
}

/** PowerPoint draws a table by its columns, so they have to add up to the frame the page gave it. */
async function tablesFillTheirFrames(payload: Uint8Array) {
  const office = await Presentation.open(payload);
  const within = (node: XmlElement, name: string): XmlElement[] => node.elements().flatMap((child) => [...(child.localName === name ? [child] : []), ...within(child, name)]);
  for (const frame of office.slides().flatMap((slide) => within(slide.root(), "graphicFrame"))) {
    const columns = within(frame, "gridCol").map((column) => Number(column.getAttribute("w")));
    if (columns.length) expect(columns.reduce((sum, width) => sum + width, 0) / Number(within(within(frame, "xfrm")[0]!, "ext")[0]!.getAttribute("cx"))).toBeCloseTo(1, 1);
  }
}

/** Spelling the file settles its own way, or data only the page's drawing needs. */
function plain(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((entry) => plain(entry, key));
  if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) return value.toUpperCase();
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([name, entry]) => name !== "nativeAppearance" && !(name === "paragraphs" && key === "rows") && !(name === "id" && key === "series") && !(name === "bullet" && entry === "none")).map(([name, entry]) => [name, plain(entry, name)]));
}

const of = (content: PresentationContent, type: PresentationObject["type"], slide = 0) => content.slides[slide]!.objects.filter((item) => item.type === type);
const text = (item: PresentationObject) => item.content as { text: string; paragraphs?: Array<{ runs: Array<Record<string, unknown>>; [key: string]: unknown }> };

const edits: Record<string, (content: PresentationContent) => void> = {
  words: (content) => { const item = of(content, "text")[0]!; item.content = { ...text(item), text: "Enzymes at work", paragraphs: [{ runs: [{ text: "Enzymes at work" }] }] }; content.slides[0]!.title = "Enzymes at work"; },
  runs: (content) => { const item = of(content, "text")[1]!; item.content = { ...text(item), text: "Fast\nSpecific", paragraphs: [{ runs: [{ text: "Fa", bold: true, color: "#cc0000", fontSizePt: 30 }, { text: "st", hyperlink: { kind: "external", url: "https://example.com/" } }], bullet: "numbered", level: 1, alignment: "center" }, { runs: [{ text: "Specific", italic: true, underline: true, strike: true, fontFamily: "Georgia" }], bullet: "none" }] }; },
  place: (content) => { Object.assign(of(content, "text")[1]!, { x: 100, y: 200, width: 300, height: 100, rotation: 12 }); },
  look: (content) => { const item = of(content, "shape")[0] ?? of(content, "text")[2]!; item.style = { ...item.style, fill: "#ffcc00", stroke: "#111111", strokeWidth: 3, opacity: 0.6 }; },
  boxLook: (content) => { for (const item of content.slides[0]!.objects.filter(holdsWords)) restyleBox(item, { fontWeight: 430, italic: true, textDecoration: "line-through", align: "center", lineHeight: 1.5 }); },
  boxList: (content) => { listBox(of(content, "text")[1]!, "numbered"); },
  link: (content) => { of(content, "text")[0]!.hyperlink = { kind: "slide", slideId: content.slides[1]!.id }; },
  words2: (content) => { of(content, "text")[1]!.altText = "Two facts"; },
  text: (content) => { content.slides[0]!.objects.push(object("new-text", "text", 400, { text: "A new line", paragraphs: [{ runs: [{ text: "A new line", bold: true }] }] }, { hyperlink: { kind: "external", url: "https://example.org/" } })); },
  shape: (content) => { content.slides[0]!.objects.push(object("new-shape", "shape", 420, { text: "Substrate", shape: "ellipse" }, { style: { fill: "#3366ff", stroke: "#000000", strokeWidth: 2 } })); },
  table: (content) => { content.slides[0]!.objects.push(object("new-table", "table", 300, { rows: [["pH", "Rate"], ["5", "2"], ["7", "6"]] })); },
  chart: (content) => { content.slides[0]!.objects.push(object("new-chart", "chart", 300, { chartType: "line", title: "By pH", categories: ["5", "6", "7"], series: [{ id: "s", name: "Rate", categories: ["5", "6", "7"], values: [2, 4, 6] }], axisTitle: "pH", valueAxisTitle: "Rate", showLegend: true }, { height: 200 })); },
  cell: (content) => { const item = of(content, "table", 1)[0]!; const value = item.content as { rows: Array<Array<{ text: string } | string>> }; const cell = value.rows[1]![1]!; value.rows[1]![1] = typeof cell === "string" ? { text: "9", style: { bold: true, fill: "#ddffee" } } as never : { ...cell, text: "9", paragraphs: undefined, style: { bold: true, fill: "#ddffee" } } as never; },
  data: (content) => { const item = of(content, "chart", 1)[0]!; const value = item.content as Record<string, unknown> & { series: Array<Record<string, unknown>> }; item.content = { ...value, chartType: "line", title: "Rate by temperature", axisTitle: "Temperature", valueAxisTitle: "Rate", showLegend: true, categories: ["10", "20", "30", "40"], series: [{ ...value.series[0], categories: ["10", "20", "30", "40"], values: [1, 3, 2, 1] }, { id: "again", name: "Again", categories: ["10", "20", "30", "40"], values: [2, 3, 4, 5] }] }; },
  notes: (content) => { content.slides[0]!.speakerNotes = "Say hello, then the plan"; content.slides[1]!.speakerNotes = "Point at the peak"; },
  hidden: (content) => { content.slides[1]!.hidden = true; of(content, "text")[1]!.hidden = true; },
  move: (content) => { content.slides[0]!.transition = { kind: "push", durationMs: 700 }; content.slides[1]!.transition = { kind: "fade" }; },
  fonts: (content) => { content.theme = { ...content.theme, fonts: { heading: "Verdana", body: "Arial" } }; },
  slide: (content) => { content.slides.splice(1, 0, { id: "new", title: "Method", speakerNotes: "", objects: [object("m1", "text", 40, { text: "Method" }), object("m2", "text", 160, { text: "One\nTwo", paragraphs: [{ runs: [{ text: "One" }], bullet: "bullet" }, { runs: [{ text: "Two" }], bullet: "bullet" }] })] }); },
  copy: (content) => { content.slides.push({ ...structuredClone(content.slides[0]!), id: "copied", objects: structuredClone(content.slides[0]!.objects).map((item) => ({ ...item, id: `${item.id}-copy` })) }); },
  copyAndWrite: (content) => {
    // As the page copies a slide, and the first thing anyone then does to it.
    const copy = structuredClone(content.slides[1]!);
    copy.id = "slide-copy"; copy.title = `${copy.title} copy`;
    copy.objects = copy.objects.map((item, index) => ({ ...item, id: `object-copy-${index}` }));
    const table = copy.objects.find((item) => item.type === "table");
    if (!table) return;
    (table.content as { rows: Array<Array<{ text: string; paragraphs?: unknown }>> }).rows[1]![1] = { text: "12" };
    const graph = copy.objects.find((item) => item.type === "chart")!;
    graph.content = { ...(graph.content as object), title: "Again" };
    copy.objects.push(object("note", "text", 480, { text: "From the second try" }));
    content.slides.splice(2, 0, copy);
  },
  twins: (content) => {
    // A shape, a table and a graph PowerPoint made, each copied on its slide.
    const [first, second] = content.slides;
    const box = first!.objects.find((item) => (item.content as { nativeAppearance?: unknown }).nativeAppearance);
    if (box) first!.objects.push({ ...structuredClone(box), id: "box-twin", x: 500, y: 300, readingOrder: 9 });
    second!.objects.push(...second!.objects.map((item, index) => ({ ...structuredClone(item), id: `twin-${index}`, x: 520, readingOrder: 10 + index })));
  },
  group: (content) => {
    const slide = content.slides[0]!;
    slide.objects.push(object("dot", "shape", 60, { text: "", shape: "ellipse" }, { x: 700, readingOrder: 20 }), object("dot-name", "text", 160, { text: "A dot" }, { x: 700, readingOrder: 21 }));
    slide.objects.forEach((item) => { if (item.id.startsWith("dot")) item.parentId = "group-1"; });
    slide.objects.push({ id: "group-1", type: "group", x: 700, y: 60, width: 400, height: 180, rotation: 0, content: { childIds: ["dot", "dot-name"] }, readingOrder: 19 });
  },
  layers: (content) => { const [back, front] = content.slides[0]!.objects; const order = back!.readingOrder; back!.readingOrder = front!.readingOrder; front!.readingOrder = order; },
  nested: (content) => { const slide = content.slides[0]!; const [first, second, third] = slide.objects.filter((item) => item.type !== "group" && !item.parentId); if (!third) return; group(slide, [first!.id, second!.id], "inner"); group(slide, ["inner", third.id], "outer"); restack(slide, [first!.id], "front"); },
  groupBack: (content) => { const slide = content.slides[0]!; const lead = slide.objects.find((item) => item.type === "group" && !item.parentId); if (lead) restack(slide, [lead.id], "back"); else restack(slide, [slide.objects[2]!.id], "back"); },
  lines: (content) => { ([["level", 0, 0], ["plumb", 0, 200], ["down", 200, 120], ["up", 200, -120], ["back", -200, 60]] as const).forEach(([name, across, down], index) => {
    const line = lineObject(`line-${name}`, index);
    setLineEnds(line, { x: 400, y: 260 }, name === "level" ? { x: 700, y: 260 } : { x: 400 + across, y: 260 + down });
    setLineArrows(line, index % 2 ? "end" : index ? "both" : "none");
    content.slides[1]!.objects.push(line);
  }); },
  noFill: (content) => { content.slides[0]!.objects.push(object("hollow", "shape", 300, { text: "Hollow" }, { style: { shape: "ellipse", fill: "none", stroke: "none", fontSize: 20 } }), object("box", "text", 360, { text: "Boxed" }, { style: { fill: "#FFEECC", stroke: "#2B59C3", strokeWidth: 2, fontSize: 20 } })); },
  apart: (content) => { const slide = content.slides[0]!; const lead = slide.objects.find((item) => item.type === "group" && !item.parentId); if (lead) ungroup(slide, lead.id); align(slide, [slide.objects[0]!.id], "center", 562.5); },
  behind: (content) => { content.slides[0]!.objects.forEach((item) => { item.readingOrder = (item.readingOrder ?? 0) + 1; }); content.slides[0]!.objects.push(object("backdrop", "shape", 0, { text: "", shape: "rectangle" }, { width: 900, height: 500, readingOrder: 0 })); },
  bigger: (content) => { const table = of(content, "table", 1)[0]; if (!table) return; const { rows } = table.content as { rows: Array<Array<{ text: string }>> }; rows.push([{ text: "20" }, { text: "3" }]); rows.forEach((row, index) => row.push({ text: index ? "ok" : "Note" })); },
  row: (content) => { const table = of(content, "table", 1)[0]; if (!table) return; const { rows } = table.content as { rows: unknown[][] }; rows.splice(1, 0, [{ text: "5" }, { text: "0.4", paragraphs: [{ runs: [{ text: "0.4", bold: true, color: "#CC0000" }] }] }]); table.height *= 1.5; },
  column: (content) => { const table = of(content, "table", 1)[0]; if (!table) return; const { rows } = table.content as { rows: unknown[][] }; rows.forEach((row, index) => row.splice(1, 0, { text: index ? "" : "Trial" })); },
  less: (content) => { const table = of(content, "table", 1)[0]; if (!table) return; const { rows } = table.content as { rows: unknown[][] }; rows.splice(1, 1); rows.forEach((row) => row.splice(1, 1)); table.height /= 2; },
  cellLook: (content) => { const table = of(content, "table", 1)[0]; if (!table) return; const { rows } = table.content as { rows: Array<Array<{ text: string; paragraphs?: unknown }>> }; rows[1]![0] = { ...rows[1]![0]!, text: "10 °C\nto start", paragraphs: [{ runs: [{ text: "10 " }, { text: "°C", italic: true }] }, { runs: [{ text: "to start", bold: true }], alignment: "center" }] }; },
  clearCell: (content) => { const table = of(content, "table", 1)[0]; if (!table) return; const { rows } = table.content as { rows: Array<Array<{ text: string; paragraphs?: unknown }>> }; rows[1]![0] = { ...rows[1]![0]!, text: "", paragraphs: [{ runs: [{ text: "" }] }] }; },
  tableSize: (content) => { const table = of(content, "table", 1)[0]; if (table) Object.assign(table, { width: 700, height: 200 }); },
  waiting: (content) => { content.slides[0]!.objects.push(object("not-yet", "text", 300, { text: "" })); content.slides[0]!.objects.push(object("beside", "text", 400, { text: "Beside it" })); },
  todo: (content) => { content.slides[0]!.objects.push(object("todo", "text", 380, { text: "Plan\nWrite\nFirst line\nsecond line\nx = 1", paragraphs: [{ runs: [{ text: "Plan" }], checked: true }, { runs: [{ text: "Write" }], checked: false }, { runs: [{ text: "First line\nsecond line" }] }, { runs: [{ text: "x = 1", code: true }] }] }, { style: { fontSize: 20, fontWeight: 400 } })); },
  shapes: (content) => { ["rounded-rectangle", "rectangle", "ellipse", "pill", "triangle", "diamond", "chevron", "arrow-right", "callout", "line"].forEach((shape, index) => content.slides[1]!.objects.push(object(`shape-${shape}`, "shape", 40 + 45 * index, { text: shape === "line" ? "" : shape, shape }, { height: shape === "line" ? 10 : 40, style: { fill: "#E9EEF8", stroke: "#2B59C3", radius: 12, opacity: index % 2 ? 0.5 : 1, shadow: index === 2 } }))); },
  merged: (content) => { content.slides[0]!.objects.push(object("merged", "table", 300, { rows: [[{ text: "Both", colSpan: 2 }], [{ text: "Left", rowSpan: 2, style: { bold: true, fill: "#FFEECC" } }, "1"], ["2"]] })); },
  pointer: (content) => {
    content.slides.push({ id: "end", title: "Sources", objects: [object("end-title", "text", 40, { text: "Sources" })] });
    content.slides[0]!.objects.push(object("go", "text", 500, { text: "See sources", paragraphs: [{ runs: [{ text: "See " }, { text: "sources", hyperlink: { kind: "slide", slideId: "end" } }] }] }));
    of(content, "text")[1]!.hyperlink = { kind: "slide", slideId: "end" };
  },
  ground: (content) => { content.slides[0]!.background = "#123456"; delete content.slides[1]!.background; },
  shadow: (content) => { const box = content.slides[0]!.objects[2]; if (box) box.style = { ...box.style, shadow: true, cornerRadius: 10 }; },
  lock: (content) => { content.slides[1]!.objects.forEach((item) => { item.locked = true; }); content.slides[0]!.objects.at(-1)!.locked = true; },
  named: (content) => { content.slides[1]!.title = "What we found"; },
  order: (content) => { content.slides.reverse(); },
  gone: (content) => { content.slides[0]!.objects.splice(1, 1); },
  fewer: (content) => { content.slides.splice(1, 1); },
};

/** The same deck with the title-and-text layout most decks have. */
async function deckWithLayout() {
  const office = await Presentation.open(await deck());
  const box = (id: number, held: string, y: number, height: number, list: string) => parseXml(`<p:sp xmlns:p="${PML_NAMESPACE}" xmlns:a="${DRAWINGML_NAMESPACE}"><p:nvSpPr><p:cNvPr id="${id}" name="Box ${id}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${held}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="457200" y="${y}"/><a:ext cx="8229600" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle><a:lvl1pPr>${list}</a:lvl1pPr></a:lstStyle><a:p><a:r><a:rPr/><a:t>Click to add</a:t></a:r></a:p></p:txBody></p:sp>`).root;
  for (const name of office.layouts()) {
    const { root } = await office.office.xml(name);
    const tree = root.find(PML_NAMESPACE, "cSld")!.find(PML_NAMESPACE, "spTree")!;
    tree.appendChild(box(90, 'type="title"', 274638, 1143000, '<a:buNone/><a:defRPr sz="4400"/>'));
    tree.appendChild(box(91, 'idx="1"', 1600200, 3000000, '<a:buChar char="•"/><a:defRPr sz="3200"/>'));
    office.office.markDirty(name);
  }
  return new Uint8Array(await office.save());
}

const lineObject = (id: string, readingOrder = 30): PresentationObject => ({ id, type: "shape", x: 0, y: 0, width: 200, height: LINE_FRAME, rotation: 0, readingOrder, content: { text: "" }, style: { shape: LINE_SHAPE, stroke: "#2B59C3", strokeWidth: 2, line: { straight: "horizontal" } } });

describe("a PowerPoint file Spectra has written to", () => {
  it("draws lines as PowerPoint's own, and keeps those of the file straight", async () => {
    const start = await deck();
    const connector = (payload: Uint8Array, at = 0) => Presentation.open(payload).then((office) => {
      const found = serializeNode(office.slides()[1]!.root()).match(/<p:cxnSp[ >][^]*?<\/p:cxnSp>/g) ?? [];
      return found[at]!.match(/<a:xfrm[^]*?<\/a:xfrm>|<a:prstGeom prst="[^"]+"|<a:(?:head|tail)End [^>]+>/g)!.join("");
    });
    const drawn = await saved(start, (content) => { content.slides[1]!.objects.push(lineObject("line")); setLineArrows(content.slides[1]!.objects.at(-1)!, "end"); });
    expect(await connector(drawn.payload)).toBe('<a:xfrm><a:off x="0" y="0"/><a:ext cx="2438400" cy="0"/></a:xfrm><a:prstGeom prst="straightConnector1"<a:tailEnd type="triangle"/>');
    // As a line of the file's own: moved it stays level, and its end can be aimed.
    const plain = await Presentation.open(drawn.payload);
    const line = plain.slides()[1]!.root().find(PML_NAMESPACE, "cSld")!.find(PML_NAMESPACE, "spTree")!.find(PML_NAMESPACE, "cxnSp")!;
    const properties = line.find(PML_NAMESPACE, "nvCxnSpPr")!.find(PML_NAMESPACE, "cNvPr")!;
    properties.elements().forEach((node) => properties.removeChild(node));
    plain.office.markDirty(plain.slides()[1]!.partName);
    const own = new Uint8Array(await plain.office.save());
    const theirs = (content: PresentationContent) => content.slides[1]!.objects.find((item) => (item.content as { nativeAppearance?: { arrowEnd?: true } }).nativeAppearance?.arrowEnd)!;
    const moved = await saved(own, (content) => { theirs(content).x += 100; theirs(content).y += 50; });
    expect(await connector(moved.payload)).toContain('<a:off x="1219200" y="609600"/><a:ext cx="2438400" cy="0"/>');
    const aimed = await saved(own, (content) => setLineEnds(theirs(content), { x: 300, y: 300 }, { x: 100, y: 200 }));
    expect(await connector(aimed.payload)).toContain('<a:xfrm flipH="1" flipV="1"><a:off x="1219200" y="2438400"/><a:ext cx="2438400" cy="1219200"/>');
    const plumb = await saved(aimed.payload, (content) => setLineEnds(theirs(content), { x: 300, y: 300 }, { x: 302, y: 100 }));
    expect(await connector(plumb.payload)).toContain('<a:xfrm flipV="1"><a:off x="3657600" y="1219200"/><a:ext cx="0" cy="2438400"/>');
    // Copied to another deck, it is drawn there the same.
    const copied = apartFromFile(theirs(pptxArtifactContent((await pptxLens.open(plumb.payload)).projection as PptxProjection) as PresentationContent));
    expect(await connector((await saved(start, (content) => { content.slides[1]!.objects.push({ ...copied, id: "copied" }); })).payload)).toBe(await connector(plumb.payload));
    for (const { requested, read, again } of [drawn, moved, aimed, plumb]) expect({ loss: await officeReadbackLoss(requested, read, false), again }).toEqual({ loss: null, again: [] });
  }, 30_000);


  it("gives a new slide the deck's own empty boxes, and writes only what was put in them", async () => {
    const start = await deckWithLayout();
    const opened = await pptxLens.open(start);
    const page = pptxArtifactContent(opened.projection as PptxProjection) as PresentationContent;
    const made = newSlideFor(page);
    expect(made.objects.map((item) => (item.content as { nativePlaceholder: string }).nativePlaceholder)).toEqual(["title:0", "body:1"]);
    expect(made.objects.map((item) => presentationObjectText(item))).toEqual(["", ""]);
    const add = (change: (slide: PresentationContent["slides"][number]) => void) => saved(start, (content) => {
      const slide = structuredClone(made);
      change(slide);
      content.slides.push(slide);
    });
    const cases = {
      empty: await add(() => undefined),
      written: await add((slide) => {
        slide.objects[0]!.content = { ...text(slide.objects[0]!), text: "Method", paragraphs: [{ runs: [{ text: "Method" }] }] };
        slide.title = "Method";
        slide.objects[1]!.content = { ...text(slide.objects[1]!), text: "Heat\nTime", paragraphs: [{ runs: [{ text: "Heat" }], bullet: "bullet" }, { runs: [{ text: "Time" }], bullet: "bullet" }] };
      }),
      table: await add((slide) => placeOnSlide(slide, object("rows", "table", 0, { rows: [["pH", "Rate"], ["5", "2"]] }))),
    };
    const problems: Record<string, unknown> = {};
    for (const [name, { requested, read, again }] of Object.entries(cases)) {
      const loss = await officeReadbackLoss(requested, read, false);
      if (loss || again.length) problems[name] = { loss, again };
    }
    expect(problems).toEqual({});
    const slide = (name: keyof typeof cases) => cases[name].read.slides[2]!;
    expect(slide("empty").objects.map((item) => [(item.content as { nativePlaceholder?: string }).nativePlaceholder, presentationObjectText(item as PresentationObject)])).toEqual([["title:0", ""], ["body:1", ""]]);
    expect(slide("written").title).toBe("Method");
    expect(slide("table").objects.map((item) => item.type)).toEqual(["text", "table"]);
    // The words are all the file holds of them: how they look stays the layout's to say.
    const payload = keep("new-slide", await edited(start, (content) => {
      const next = structuredClone(made);
      next.objects[0]!.content = { ...text(next.objects[0]!), text: "Method", paragraphs: [{ runs: [{ text: "Method" }] }] };
      content.slides.push(next);
    }));
    const written = serializeNode((await Presentation.open(payload)).slides()[2]!.root());
    expect([...officeFileProblems(payload)].filter((problem) => ![...officeFileProblems(start)].includes(problem))).toEqual([]);
    expect(written).not.toMatch(/sz=|<a:off/);
  }, 30_000);

  it("holds what the page says, and has nothing left to save", async () => {
    const start = await deck();
    const failures: Record<string, unknown> = {};
    for (const [name, change] of Object.entries(edits)) {
      try {
        const { content, requested, read, again } = await saved(start, change);
        const back = pptxArtifactContent(read) as PresentationContent;
        const said = (slides: PresentationContent["slides"]) => slides.map((slide) => ({ id: slide.id, title: slide.title, hidden: Boolean(slide.hidden), background: slide.background?.toUpperCase(), notes: slide.speakerNotes ?? "", objects: [...slide.objects].sort((left, right) => left.id < right.id ? -1 : 1).map((item) => ({
          ...canonicalSemanticValue(plain(authoredObject(item))) as object, id: item.id, altText: item.altText ?? "", hidden: Boolean(item.hidden), locked: Boolean(item.locked),
          at: [item.x, item.y, item.width, item.height, item.rotation].map((value) => Math.round(value * 100) / 100),
        })) }));
        const lost = officeReadbackLoss(requested, read, false);
        const wrong = { ...(lost ? { lost } : {}), ...(again.length ? { again } : {}) };
        const page = JSON.stringify(said(content.slides), null, 1).split("\n"), file = JSON.stringify(said(back.slides), null, 1).split("\n");
        const differs = page.findIndex((line, index) => line !== file[index]);
        if (differs >= 0 || Object.keys(wrong).length) failures[name] = { ...wrong, ...(differs >= 0 ? { page: page.slice(Math.max(0, differs - 6), differs + 4), file: file.slice(Math.max(0, differs - 6), differs + 4) } : {}) };
      } catch (error) { failures[name] = String((error as Error).stack).slice(0, 900); }
    }
    if (OUT) writeFileSync(`${OUT}/failures.json`, JSON.stringify(failures, null, 1));
    expect(failures).toEqual({});
  }, 60_000);

  it("keeps what an older page never knew was there", async () => {
    const opened = await pptxLens.open(await edited(await deck(), (content) => {
      content.slides[0]!.background = "#102030";
      const points = of(content, "text")[1]!;
      points.content = { ...text(points), paragraphs: [{ runs: [{ text: "One\ntwo", color: "#ff0000", fontFamily: "Georgia" }] }, { runs: [{ text: "" }] }, { runs: [{ text: "Three", color: "#00ff00" }] }] };
    }));
    const base = opened.projection as PptxProjection;
    const older = pptxArtifactContent(base) as PresentationContent;
    delete older.nativeBinding!.reading;
    for (const slide of older.slides) {
      delete slide.background;
      for (const item of slide.objects) {
        item.locked = !item.locked;
        const value = item.content as Record<string, unknown>;
        for (const key of ["nativeLook", "nativeColors"]) delete value[key];
        const paragraphs = value.paragraphs as Array<{ runs: Array<Record<string, unknown>> }> | undefined;
        if (paragraphs) value.paragraphs = paragraphs.filter((paragraph) => paragraph.runs.some((run) => run.text)).map((paragraph) => ({ ...paragraph, runs: paragraph.runs.map((run) => ({ text: String(run.text).replaceAll("\n", ""), ...(run.bold ? { bold: true } : {}), ...(run.fontFamily ? { fontFamily: run.fontFamily } : {}), ...(run.fontSizePt ? { fontSizePt: run.fontSizePt } : {}) })) }));
      }
    }
    expect(pptxProjectionUpdateFromContent(older, base, { objectLists: "complete" }).operations.filter((operation) => operation.kind !== "format-rich-text" || JSON.stringify(operation).includes("One"))).toEqual([]);
    const title = of(older, "text")[0]!;
    title.content = { text: "Enzymes now", paragraphs: [{ runs: [{ text: "Enzymes now" }] }] };
    const { operations } = pptxProjectionUpdateFromContent(older, base, { objectLists: "complete" });
    expect(operations).toEqual([expect.objectContaining({ kind: "format-rich-text", paragraphs: [{ runs: [expect.objectContaining({ text: "Enzymes now", color: "#23322D" })] }] })]);
  });

  it("goes on being the page's own, one save after another", async () => {
    let payload: Uint8Array = await deck();
    const left: Record<string, unknown> = {};
    for (const [name, change] of Object.entries(edits)) {
      if (["gone", "fewer", "order"].includes(name)) continue;
      const opened = await pptxLens.open(payload);
      const content = pptxArtifactContent(opened.projection as PptxProjection) as PresentationContent;
      // The same kind of edit again would make the same things twice.
      try { change(content); } catch { continue; }
      const seen = new Set<string>();
      for (const slide of content.slides) {
        while (seen.has(slide.id)) slide.id += "+";
        seen.add(slide.id);
        for (const item of slide.objects) { const id = item.id; while (seen.has(item.id)) item.id += "+"; seen.add(item.id); if (id !== item.id) for (const child of slide.objects) if (child.parentId === id) child.parentId = item.id; }
      }
      const update = pptxProjectionUpdateFromContent(content, opened.projection as PptxProjection, { objectLists: "complete" });
      payload = await pptxLens.materialize({ projection: update.projection, carry: opened.preservedCarry });
      const read = (await pptxLens.open(payload)).projection as PptxProjection;
      const again = pptxProjectionUpdateFromContent(content, read, { objectLists: "complete" }).operations;
      const lost = officeReadbackLoss(update.projection, read, false);
      if (again.length || lost) left[name] = { lost, again };
    }
    if (OUT) writeFileSync(`${OUT}/left.json`, JSON.stringify(left, null, 1));
    expect(left).toEqual({});
  }, 60_000);

  it("is one PowerPoint opens without repairing it, whatever was changed", async () => {
    const start = keep("start", await deck());
    const problems: Record<string, string[]> = {};
    const base = new Set(officeFileProblems(start));
    for (const [name, change] of Object.entries(edits)) {
      try {
        const found = officeFileProblems(keep(name, await edited(start, change))).filter((item) => !base.has(item));
        if (found.length) problems[name] = found;
      } catch (error) { problems[name] = [String(error).slice(0, 300)]; }
    }
    expect(problems).toEqual({});
  });

  it("stays so when everything is changed, one save after another", async () => {
    let payload: Uint8Array = await deck();
    // The library that makes a new deck puts one harmless thing out of order itself.
    const base = new Set(officeFileProblems(payload));
    for (const [name, change] of Object.entries(edits)) {
      payload = await edited(payload, change);
      expect([name, officeFileProblems(payload).filter((item) => !base.has(item))]).toEqual([name, []]);
    }
    keep("one-after-another", payload);
  });
});
