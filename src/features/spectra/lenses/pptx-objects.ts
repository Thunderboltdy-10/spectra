import { DRAWINGML_NAMESPACE, PML_NAMESPACE } from "@ariadng/office/pptx";
import { insertInSchemaOrder } from "@ariadng/office/schema";
import { parseXml, XmlElement, XmlText } from "@ariadng/office/xml";
import { canonicalJsonValue } from "../../../../shared/canonical-json";
import { normalizeNativeFontFamily } from "../office-fonts";
import { lineLook } from "../presentation/lines";
import { PRESENTATION_SHAPE_PRESETS, PRESENTATION_SHAPES_WITHOUT_EDGE } from "../presentation/shapes";
import { nativePresentationParagraph, presentationObjectParagraphs, type PresentationObject, type PresentationParagraph } from "../presentation/model";
import { sha256Payload } from "./docx-lens";
import { nativeColor, type AuthoredObject } from "./pptx-authored";
import type { PptxNativeAppearance } from "./pptx-lens";

/**
 * How an object or slide made in Spectra stands in a PowerPoint file: the
 * drawing PowerPoint shows, and a mark beside it saying which of the page's
 * objects it is and how the page describes it. While the drawing still reads
 * the way it did when it was written, the page gets its own object back. Once
 * PowerPoint has changed it, what PowerPoint drew counts.
 */
const MARK_NS = "urn:spectra:pptx:object:1";
const OBJECT_MARK = "{5C3E6A7B-1F0D-4B7E-9C55-7A1D1B8E2F40}";
const SLIDE_MARK = "{A0D1F5C2-6B3E-4E0B-8D27-3F9C5E4A7B18}";

const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CHART_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const TABLE_URI = "http://schemas.openxmlformats.org/drawingml/2006/table";
const NAMESPACES = `xmlns:p="${PML_NAMESPACE}" xmlns:a="${DRAWINGML_NAMESPACE}" xmlns:r="${REL_NS}"`;

export type ObjectMark = { id?: string; digest?: string; made?: boolean; authored?: AuthoredObject };
export type SlideMark = { id?: string; title?: string; nativeTitle?: string };

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function find(root: XmlElement, namespace: string, name: string): XmlElement | undefined {
  for (const node of root.elements()) {
    const found = node.namespaceUri() === namespace && node.localName === name ? node : find(node, namespace, name);
    if (found) return found;
  }
}

function extension(owner: XmlElement | undefined, namespace: string, uri: string) {
  return owner?.find(namespace, "extLst")?.elements().find((node) => node.localName === "ext" && node.getAttribute("uri") === uri);
}

function setMark(owner: XmlElement, namespace: string, prefix: string, uri: string, name: string, attributes: Record<string, string | undefined>, text?: string) {
  let list = owner.find(namespace, "extLst");
  if (!list) { list = new XmlElement("extLst", owner.ensurePrefix(namespace, prefix)); insertInSchemaOrder(owner, list); }
  const old = extension(owner, namespace, uri);
  if (old) list.removeChild(old);
  const ext = new XmlElement("ext", list.ensurePrefix(namespace, prefix));
  ext.setAttribute("uri", uri);
  list.appendChild(ext);
  const mark = new XmlElement(name, ext.ensurePrefix(MARK_NS, "spectra"));
  for (const [key, value] of Object.entries(attributes)) if (value !== undefined) mark.setAttribute(key, value);
  if (text !== undefined) mark.appendChild(new XmlText(text));
  ext.appendChild(mark);
}

const properties = (shape: XmlElement) => find(shape, PML_NAMESPACE, "cNvPr");

export function readObjectMark(shape: XmlElement): ObjectMark | undefined {
  const mark = extension(properties(shape), DRAWINGML_NAMESPACE, OBJECT_MARK)?.find(MARK_NS, "object");
  if (!mark) return undefined;
  const id = mark.getAttribute("id")?.slice(0, 500);
  let authored: AuthoredObject | undefined;
  try {
    const value = record(JSON.parse(mark.text() || "null"));
    if (typeof value.type === "string") authored = value as AuthoredObject;
  } catch { /* Read the drawing itself. */ }
  return { ...(id ? { id } : {}), digest: mark.getAttribute("digest"), made: mark.getAttribute("made") === "1", ...(authored ? { authored } : {}) };
}

export function writeObjectMark(shape: XmlElement, mark: ObjectMark) {
  const owner = properties(shape);
  if (!owner) return;
  setMark(owner, DRAWINGML_NAMESPACE, "a", OBJECT_MARK, "object",
    { id: mark.id, digest: mark.digest, made: mark.made ? "1" : undefined }, mark.authored ? JSON.stringify(mark.authored) : undefined);
}

export function readSlideMark(root: XmlElement): SlideMark | undefined {
  const mark = extension(root, PML_NAMESPACE, SLIDE_MARK)?.find(MARK_NS, "slide");
  return mark ? { id: mark.getAttribute("id"), title: mark.getAttribute("title"), nativeTitle: mark.getAttribute("nativeTitle") } : undefined;
}

export function writeSlideMark(root: XmlElement, mark: SlideMark) {
  setMark(root, PML_NAMESPACE, "p", SLIDE_MARK, "slide", { id: mark.id, title: mark.title, nativeTitle: mark.nativeTitle });
}

/** Whether the drawing still reads as it did. PowerPoint splits and joins runs of the same look as it pleases, so those count as one. */
export async function drawnDigest(type: string, content: unknown) {
  const joined = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(joined);
    if (!value || typeof value !== "object") return typeof value === "string" ? value.replace(/\u00a0/g, " ") : value;
    const entries = Object.entries(value).filter(([key, entry]) => entry !== undefined && (!key.startsWith("native") || key === "nativeAppearance"));
    return Object.fromEntries(entries.map(([key, entry]) => {
      if (key !== "runs" || !Array.isArray(entry)) return [key, joined(entry)];
      const runs: Array<Record<string, unknown>> = [];
      for (const run of entry as Array<Record<string, unknown>>) {
        const { text, ...look } = run, last = runs.at(-1);
        const { text: before, ...previous } = last ?? {};
        if (last && JSON.stringify(canonicalJsonValue(look)) === JSON.stringify(canonicalJsonValue(previous))) last.text = `${before}${text}`;
        else runs.push({ ...run });
      }
      return [key, runs];
    }));
  };
  return sha256Payload(new TextEncoder().encode(JSON.stringify(canonicalJsonValue([type, joined(content)]))));
}

const number = (value: unknown, fallback: number) => Number.isFinite(Number(value ?? undefined)) ? Number(value) : fallback;
const escape = (value: unknown) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

function paint(color: string | undefined, opacity: number) {
  if (!color) return "<a:noFill/>";
  return `<a:solidFill><a:srgbClr val="${color}">${opacity < 1 ? `<a:alpha val="${Math.round(opacity * 100_000)}"/>` : ""}</a:srgbClr></a:solidFill>`;
}

type ThemeFonts = { heading?: string; body?: string } | undefined;

/** The object's words, each run saying the whole of its look: the page's defaults with the box's style over them and its own on top. */
function writtenParagraphs(object: PresentationObject, fonts: ThemeFonts, defaults: { align?: "center" } = {}): PresentationParagraph[] {
  const style = object.style ?? {};
  const paragraphs = presentationObjectParagraphs(object);
  const sizes = paragraphs.flatMap((paragraph) => paragraph.runs.flatMap((run) => run.fontSizePt ? [run.fontSizePt] : []));
  const size = number(style.fontSize, sizes.length ? Math.min(...sizes) : 42);
  const align = ["left", "center", "right", "justify"].includes(String(style.align)) ? style.align as PresentationParagraph["alignment"] : defaults.align;
  return paragraphs.map((source) => {
    const paragraph = nativePresentationParagraph(source, "bullet");
    return {
      ...paragraph,
      ...(source.checked !== undefined ? { checked: source.checked } : {}),
      ...(paragraph.alignment ?? align ? { alignment: paragraph.alignment ?? align } : {}),
      runs: (paragraph.runs.length ? paragraph.runs : [{ text: "" }]).map((run) => {
        const fontSizePt = run.fontSizePt ?? size;
        const heading = fontSizePt >= 44;
        const family = run.fontFamily ?? (typeof style.fontFamily === "string" && style.fontFamily.trim() ? style.fontFamily : undefined);
        return {
          ...run, fontSizePt,
          bold: run.bold ?? number(style.fontWeight, 600) >= 600,
          ...(run.italic ?? style.italic ? { italic: run.italic ?? true } : {}),
          ...(run.underline ?? style.underline ? { underline: run.underline ?? true } : {}),
          ...(run.strike ?? style.textDecoration === "line-through" ? { strike: run.strike ?? true } : {}),
          fontFamily: family ? normalizeNativeFontFamily(family, (heading ? fonts?.heading : fonts?.body) ?? "Arial") : heading ? "+mj-lt" : "+mn-lt",
          color: run.color ?? (typeof style.color === "string" ? style.color : "#000000"),
        };
      }),
    };
  });
}

/** A border around a cell and a thin rule between them, as the page draws tables. */
const CELL_EDGES = ["lnL", "lnR", "lnT", "lnB"].map((side) => `<a:${side} w="9525"><a:solidFill><a:srgbClr val="BFC4C2"/></a:solidFill></a:${side}>`).join("");

type Cell = { cell: Record<string, unknown>; colSpan: number; rowSpan: number };

/** Which cell stands where, with merged ones covering the places PowerPoint wants spelt out. */
function tableGrid(rows: unknown[]) {
  const grid: Array<Array<Cell | { over: "h" | "v" | "both" }>> = rows.map(() => []);
  rows.forEach((row, rowIndex) => {
    let column = 0;
    for (const value of Array.isArray(row) ? row : []) {
      const cell = value && typeof value === "object" ? value as Record<string, unknown> : { text: String(value ?? "") };
      while (grid[rowIndex]![column]) column += 1;
      const colSpan = Math.max(1, number(cell.colSpan, 1)), rowSpan = Math.min(rows.length - rowIndex, Math.max(1, number(cell.rowSpan, 1)));
      for (let down = 0; down < rowSpan; down += 1) for (let across = 0; across < colSpan; across += 1)
        grid[rowIndex + down]![column + across] = down || across ? { over: down && across ? "both" : down ? "v" : "h" } : { cell, colSpan, rowSpan };
      column += colSpan;
    }
  });
  const width = Math.max(1, ...grid.map((row) => row.length));
  for (const row of grid) for (let column = 0; column < width; column += 1) row[column] ??= { cell: { text: "" }, colSpan: 1, rowSpan: 1 };
  return { grid, width };
}

export type WrittenObject = {
  node: XmlElement;
  /** Bodies still to be given their words, once the object stands on its slide and can hold links. */
  words: Array<{ body: XmlElement; paragraphs: PresentationParagraph[]; lineHeight?: number }>;
};

export type ObjectPlace = { id: number; name?: string; width: number; height: number };

const body = (tag: string, attributes: string, inside = "") => `<${tag}><a:bodyPr ${attributes}>${inside}</a:bodyPr><a:lstStyle/></${tag}>`;

/** The shadow the page draws under an object. */
const SHADOW = `<a:effectLst><a:outerShdw blurRad="243840" dist="146304" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="17221E"><a:alpha val="26000"/></a:srgbClr></a:outerShdw></a:effectLst>`;
export const objectShadow = () => parseXml(SHADOW.replace("<a:effectLst>", `<a:effectLst xmlns:a="${DRAWINGML_NAMESPACE}">`)).root;

/** A page object as PowerPoint draws it. `place` is its size in the file's units; where it stands is set once it is on its slide. */
export function drawObject(object: PresentationObject, place: ObjectPlace, fonts: ThemeFonts, more: { placeholder?: { type: string; idx?: string }; chartId?: string; tableStyle?: XmlElement } = {}): WrittenObject {
  const style = object.style ?? {};
  const content = record(object.content);
  const opacity = Math.max(0, Math.min(1, number(style.opacity, 1)));
  const appearance = record(content.nativeAppearance) as PptxNativeAppearance;
  const frame = `<a:off x="0" y="0"/><a:ext cx="${Math.max(1, Math.round(place.width))}" cy="${Math.max(1, Math.round(place.height))}"/>`;
  const named = (kind: string) => `<p:cNvPr id="${place.id}" name="${escape(place.name ?? `${kind} ${place.id}`)}"/>`;
  if (object.type === "chart" || object.type === "table") {
    const kind = object.type === "chart" ? "Chart" : "Table";
    const wrap = (inside: string) => parseXml(`<p:graphicFrame ${NAMESPACES}><p:nvGraphicFramePr>${named(kind)}<p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm>${frame}</p:xfrm><a:graphic>${inside}</a:graphic></p:graphicFrame>`).root;
    if (object.type === "chart") return { node: wrap(`<a:graphicData uri="${CHART_NS}"><c:chart xmlns:c="${CHART_NS}" r:id="${more.chartId}"/></a:graphicData>`), words: [] };
    const { grid, width } = tableGrid(Array.isArray(content.rows) ? content.rows : []);
    const size = number(style.fontSize, 21);
    const cellXml = (entry: (typeof grid)[number][number]) => {
      if ("over" in entry) return `<a:tc${entry.over === "v" ? "" : ' hMerge="1"'}${entry.over === "h" ? "" : ' vMerge="1"'}>${body("a:txBody", "")}<a:tcPr/></a:tc>`;
      const look = record(entry.cell.style);
      const inset = Math.round(size * 0.35 * 12_192), side = Math.round(size * 0.6 * 12_192);
      return `<a:tc${entry.rowSpan > 1 ? ` rowSpan="${entry.rowSpan}"` : ""}${entry.colSpan > 1 ? ` gridSpan="${entry.colSpan}"` : ""}>${body("a:txBody", "")}<a:tcPr marL="${side}" marR="${side}" marT="${inset}" marB="${inset}" anchor="ctr">${more.tableStyle ? "" : CELL_EDGES}${more.tableStyle && !nativeColor(look.fill ?? look.fillColor) ? "" : paint(nativeColor(look.fill ?? look.fillColor), opacity)}</a:tcPr></a:tc>`;
    };
    const node = wrap(`<a:graphicData uri="${TABLE_URI}"><a:tbl><a:tblPr/><a:tblGrid>${`<a:gridCol w="${Math.round(place.width / width)}"/>`.repeat(width)}</a:tblGrid>${grid.map((row) =>
      `<a:tr h="${Math.round(place.height / grid.length)}">${row.map(cellXml).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData>`);
    const table = find(node, DRAWINGML_NAMESPACE, "tbl")!;
    if (more.tableStyle) {
      const plain = table.find(DRAWINGML_NAMESPACE, "tblPr")!;
      table.insertBefore(more.tableStyle.clone(), plain);
      table.removeChild(plain);
    }
    const words = table.findAll(DRAWINGML_NAMESPACE, "tr").flatMap((row, rowIndex) => row.findAll(DRAWINGML_NAMESPACE, "tc").map((cell, column) => {
      const entry = grid[rowIndex]![column]!;
      const value = "cell" in entry ? entry.cell : { text: "" };
      const look = record(value.style);
      // A table PowerPoint styled keeps its colours and weights from that style.
      if (more.tableStyle) return {
        body: cell.find(DRAWINGML_NAMESPACE, "txBody")!,
        paragraphs: presentationObjectParagraphs({ ...object, type: "text", content: { text: String(value.text ?? value.value ?? ""), ...(Array.isArray(value.paragraphs) ? { paragraphs: value.paragraphs } : {}) } }),
      };
      return {
        body: cell.find(DRAWINGML_NAMESPACE, "txBody")!,
        paragraphs: writtenParagraphs({
          ...object, type: "text", content: { text: String(value.text ?? value.value ?? ""), ...(Array.isArray(value.paragraphs) ? { paragraphs: value.paragraphs } : {}) },
          style: {
            fontSize: number(look.fontSizePt, size), fontWeight: look.bold === true ? 700 : number(style.fontWeight, 400), italic: look.italic === true, underline: look.underline === true,
            color: look.color ?? style.color, fontFamily: look.fontFamily ?? style.fontFamily, align: look.align ?? style.align,
          },
        }, fonts),
      };
    }));
    return { node, words };
  }
  const course = lineLook(object);
  if (course) {
    // A real PowerPoint line, whose ends can be dragged and glued there.
    const { flipH, flipV, straight } = course, says = (name: string, on?: true) => on ? ` ${name}="1"` : "";
    const flat = `<a:off x="0" y="0"/><a:ext cx="${straight === "vertical" ? 0 : Math.round(place.width)}" cy="${straight === "horizontal" ? 0 : Math.round(place.height)}"/>`;
    const node = parseXml(`<p:cxnSp ${NAMESPACES}><p:nvCxnSpPr>${named("Line")}<p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>` +
      `<p:spPr><a:xfrm${says("flipH", flipH)}${says("flipV", flipV)}>${flat}</a:xfrm><a:prstGeom prst="${course.arrowStart || course.arrowEnd ? "straightConnector1" : "line"}"><a:avLst/></a:prstGeom>` +
      `<a:ln w="${Math.round(course.width * 12_700)}">${paint(nativeColor(course.color) ?? "2B59C3", opacity)}${course.dashed ? '<a:prstDash val="dash"/>' : ""}` +
      `${course.arrowStart ? '<a:headEnd type="triangle"/>' : ""}${course.arrowEnd ? '<a:tailEnd type="triangle"/>' : ""}</a:ln>${style.shadow === true ? SHADOW : ""}</p:spPr></p:cxnSp>`).root;
    return { node, words: [] };
  }
  const shape = String(style.shape ?? content.shape ?? "rounded-rectangle");
  const drawn = object.type === "shape" && !appearance.geometry && !appearance.fill && !appearance.line;
  const preset = drawn ? PRESENTATION_SHAPE_PRESETS[shape] ?? "roundRect" : appearance.geometry && appearance.geometry !== "custom" ? appearance.geometry : "rect";
  const shortest = Math.max(1, Math.min(object.width, object.height));
  const corner = shape === "pill" ? 50_000 : Math.min(50_000, Math.round((number(style.cornerRadius, number(style.radius, 24)) / shortest) * 100_000));
  const guides = !drawn ? "" : preset === "roundRect" ? `<a:gd name="adj" fmla="val ${corner}"/>`
    // The page's own outlines of these: how deep the point is cut, where the tail hangs.
    : preset === "chevron" ? `<a:gd name="adj" fmla="val ${Math.min(100_000, Math.round((object.width * 0.25 / shortest) * 100_000))}"/>`
      : preset === "rightArrow" ? `<a:gd name="adj1" fmla="val 44000"/><a:gd name="adj2" fmla="val ${Math.round((object.width * 0.38 / shortest) * 100_000)}"/>` : "";
  const fill = style.fill === "none" ? undefined : nativeColor(style.fill) ?? (drawn ? "DFEEE4" : nativeColor(appearance.fill));
  const edge = style.stroke === "none" || (drawn && PRESENTATION_SHAPES_WITHOUT_EDGE.has(shape)) ? undefined : nativeColor(style.stroke) ?? (drawn ? "82B79B" : nativeColor(appearance.line));
  const thickness = Math.max(0, Math.round(number(style.strokeWidth, appearance.lineWidth ?? 1) * 12_700));
  const line = edge && thickness ? `<a:ln w="${thickness}">${paint(edge, opacity)}${appearance.dashed ? `<a:prstDash val="dash"/>` : ""}</a:ln>` : drawn ? "<a:ln><a:noFill/></a:ln>" : "";
  const shadow = style.shadow === true ? SHADOW : "";
  const placeholder = more.placeholder ? `<p:nvPr><p:ph type="${escape(more.placeholder.type)}"${more.placeholder.idx ? ` idx="${escape(more.placeholder.idx)}"` : ""}/></p:nvPr>` : "<p:nvPr/>";
  const inset = object.type === "shape" ? 195_072 : 0;
  const anchor = object.type === "shape" || appearance.anchor === "middle" ? "ctr" : appearance.anchor === "bottom" ? "b" : "t";
  const node = parseXml(`<p:sp ${NAMESPACES}><p:nvSpPr>${named(more.placeholder ? "Title" : object.type === "shape" ? "Shape" : "TextBox")}<p:cNvSpPr${object.type === "text" && !more.placeholder ? ' txBox="1"' : ""}/>${placeholder}</p:nvSpPr>` +
    `<p:spPr><a:xfrm>${frame}</a:xfrm><a:prstGeom prst="${escape(preset)}"><a:avLst>${guides}</a:avLst></a:prstGeom>${paint(fill, opacity)}${line}${shadow}</p:spPr>` +
    `${body("p:txBody", `wrap="square" lIns="${inset}" tIns="${inset}" rIns="${inset}" bIns="${inset}" anchor="${anchor}"`, "<a:normAutofit/>")}</p:sp>`).root;
  return { node, words: [{ body: node.find(PML_NAMESPACE, "txBody")!, paragraphs: writtenParagraphs(object, fonts, object.type === "shape" ? { align: "center" } : {}), ...(typeof style.lineHeight === "number" ? { lineHeight: style.lineHeight } : {}) }] };
}
