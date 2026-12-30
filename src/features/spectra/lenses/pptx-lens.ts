import { Presentation, DRAWINGML_NAMESPACE, PML_NAMESPACE } from "@ariadng/office/pptx";
import { resolveRelationshipTarget, type OpcPart } from "@ariadng/office/opc";
import { comparePackageVerdicts as comparePackages } from "./package-verdicts";
import { insertInSchemaOrder } from "@ariadng/office/schema";
import { parseXml, serializeXml, XmlElement, XmlText } from "@ariadng/office/xml";
import { canonicalSemanticValue } from "../../../../shared/canonical-json";
import { OFFICE_ARCHIVE_LIMITS, prepareBoundedArchiveBytes } from "../../../../shared/parser-limits";
import { normalizePresentationHyperlink, presentationObjectText } from "../presentation/model";
import type {
  PresentationChartContent,
  PresentationObject,
  PresentationParagraph,
  PresentationTableCell,
  PresentationHyperlink,
  PresentationTextRun,
} from "../presentation/model";
import { sha256Payload } from "./docx-lens";
import { pptxOperationsBetween } from "./office-content";
import type { LensCapabilitySet, LensCompatibilityProfile, LensExternalDiff, LensFidelityEntry, LensFidelityMap, LensOpenResult, LensPreservedCarry, SpectraLens } from "./types";
import { PPTX_READING, pptxProjectionSchema, type PptxProjection, type PptxSemanticDelta } from "./projection-contracts";
import { normalizePptxProjectionForReadback, pptxSemanticContent } from "./pptx-readback";
import { colorIn, drawingColor, drawingFill, drawingPalette, withColorMapOverride, type DrawingPalette } from "./drawingml-colors";
import { pixelSize } from "./onenote/board";
import { readPptxTransition, writePptxTransition } from "./pptx-transition";
import { pptxImageObjectId, readPptxImageAsset, renamePptxImage, writePptxImage, type PptxMediaWriteOptions, type PptxMediaReadCache } from "./pptx-media";
import { authoredObject, nativeColor, slideChart, type SlideChart } from "./pptx-authored";
import { LINE_FRAME, type LineCourse } from "../presentation/lines";
import type { TableArrangement, TableLine } from "../presentation/table";
import type { SlideChartLook } from "./chart-svg";
import { slideChartLook } from "./docx-chart-svg";
import { chartHeading, createSlideChart, updateSlideChart } from "./pptx-charts";
import { drawnDigest, drawObject, objectShadow, readObjectMark, readSlideMark, writeObjectMark, writeSlideMark } from "./pptx-objects";

export type { PptxProjection, PptxSemanticDelta, PptxSlideProjection } from "./projection-contracts";

export class PptxLensError extends Error { constructor(public readonly code: string, message: string) { super(message); this.name = "PptxLensError"; } }

export function pptxProjectionSemanticDigest(projection: PptxProjection, before?: PptxProjection) {
  const requested = before ? normalizePptxProjectionForReadback(projection, before) : projection;
  return sha256Payload(new TextEncoder().encode(JSON.stringify(pptxSemanticContent(requested))));
}

function descendants(root: XmlElement): XmlElement[] { const result: XmlElement[] = []; const pending = [...root.elements()].reverse(); while (pending.length) { const child = pending.pop()!; result.push(child); const nested = child.elements(); for (let index = nested.length - 1; index >= 0; index -= 1) pending.push(nested[index]!); } return result; }
function semanticNode(root: XmlElement, localName: string) { return descendants(root).find((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === localName); }
function firstText(root: XmlElement) { return descendants(root).find((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "t")?.text() ?? ""; }
function textNodes(root: XmlElement) { return descendants(root).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "t"); }
function titleShape(root: XmlElement) { return descendants(root).find((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "sp" && descendants(node).some((child) => child.namespaceUri() === PML_NAMESPACE && child.localName === "ph" && ["title", "ctrTitle"].includes(child.getAttribute("type") ?? ""))); }
function firstDescendant(root: XmlElement, namespace: string, localName: string) { return descendants(root).find((node) => node.namespaceUri() === namespace && node.localName === localName); }
function shapeId(root: XmlElement) { return firstDescendant(root, PML_NAMESPACE, "cNvPr")?.getAttribute("id") ?? undefined; }
function shapeText(root: XmlElement) {
  return descendants(root)
    .filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "p")
    .map((paragraph) => descendants(paragraph).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && ["t", "br"].includes(node.localName))
      .map((node) => node.localName === "br" ? "\n" : node.text()).join(""))
    .filter((value) => value.trim().length > 0)
    .join("\n")
    .trim();
}
function emu(value: string | undefined, fallback = 0) { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : fallback; }
function placeholderKey(root: XmlElement) {
  const placeholder = firstDescendant(root, PML_NAMESPACE, "ph");
  if (!placeholder) return undefined;
  return `${placeholder.getAttribute("type") ?? "body"}:${placeholder.getAttribute("idx") ?? "0"}`;
}

/** Every element a slide draws: shapes, pictures, frames, groups and connectors. */
const SCENE_ELEMENTS = ["sp", "pic", "graphicFrame", "grpSp", "cxnSp"];

/**
 * A shape's own transform and nothing else's. Graphic frames hold `p:xfrm`;
 * shapes, pictures and connectors hold `a:xfrm` in `p:spPr`; groups in
 * `p:grpSpPr`. A group's first descendant transform is a child's, never its own.
 */
function ownXfrm(shape: XmlElement | undefined) {
  if (!shape) return undefined;
  if (shape.localName === "graphicFrame") return child(shape, PML_NAMESPACE, "xfrm");
  const properties = child(shape, PML_NAMESPACE, shape.localName === "grpSp" ? "grpSpPr" : "spPr");
  return properties ? child(properties, DRAWINGML_NAMESPACE, "xfrm") : undefined;
}

/** `slide = t + s × child`, per axis: how a group places its children. */
type Affine = { sx: number; sy: number; tx: number; ty: number };
const IDENTITY: Affine = { sx: 1, sy: 1, tx: 0, ty: 0 };

/**
 * A group's children live in its own coordinate space (`chOff`/`chExt`),
 * which the group stretches onto its frame (`off`/`ext`).
 */
function groupAffine(group: XmlElement): Affine {
  const xfrm = ownXfrm(group);
  if (!xfrm) return IDENTITY;
  const part = (name: string) => child(xfrm, DRAWINGML_NAMESPACE, name);
  const scale = (outer: string | undefined, inner: string | undefined) => {
    const size = emu(outer, 0);
    const space = emu(inner, 0);
    return size > 0 && space > 0 ? size / space : 1;
  };
  const sx = scale(part("ext")?.getAttribute("cx"), part("chExt")?.getAttribute("cx"));
  const sy = scale(part("ext")?.getAttribute("cy"), part("chExt")?.getAttribute("cy"));
  return {
    sx,
    sy,
    tx: emu(part("off")?.getAttribute("x")) - emu(part("chOff")?.getAttribute("x")) * sx,
    ty: emu(part("off")?.getAttribute("y")) - emu(part("chOff")?.getAttribute("y")) * sy,
  };
}

/** Child space to slide space, through every group the shape sits in. */
function slideAffine(shape: XmlElement): Affine {
  let affine = IDENTITY;
  for (let parent = shape.parent; parent && parent.localName !== "spTree"; parent = parent.parent) {
    if (parent.namespaceUri() !== PML_NAMESPACE || parent.localName !== "grpSp") continue;
    const outer = groupAffine(parent);
    affine = { sx: outer.sx * affine.sx, sy: outer.sy * affine.sy, tx: outer.sx * affine.tx + outer.tx, ty: outer.sy * affine.ty + outer.ty };
  }
  return affine;
}

function shapeGeometry(
  root: XmlElement,
  inherited: ReadonlyArray<XmlElement | undefined> = [],
  canvas = { width: 12192000, height: 6858000 },
) {
  // A placeholder with no transform of its own takes its layout's, and a
  // layout placeholder with none takes its master's: PowerPoint's inheritance.
  const own = ownXfrm(root);
  const sourceXfrm = own ?? inherited.map(ownXfrm).find(Boolean);
  const off = sourceXfrm ? child(sourceXfrm, DRAWINGML_NAMESPACE, "off") : undefined;
  const ext = sourceXfrm ? child(sourceXfrm, DRAWINGML_NAMESPACE, "ext") : undefined;
  const affine = own ? slideAffine(root) : IDENTITY;
  const x = affine.tx + emu(off?.getAttribute("x")) * affine.sx;
  const y = affine.ty + emu(off?.getAttribute("y")) * affine.sy;
  const cx = emu(ext?.getAttribute("cx"), 914400) * affine.sx;
  const cy = emu(ext?.getAttribute("cy"), 457200) * affine.sy;
  const canvasHeight = (canvas.height / canvas.width) * 1000;
  return {
    x: Math.max(0, Math.min(1000, (x / canvas.width) * 1000)),
    y: Math.max(0, Math.min(canvasHeight, (y / canvas.height) * canvasHeight)),
    width: Math.max(10, Math.min(1000, (cx / canvas.width) * 1000)),
    height: Math.max(10, Math.min(canvasHeight, (cy / canvas.height) * canvasHeight)),
    rotation: emu(sourceXfrm?.getAttribute("rot")) / 60000,
  };
}

/** The master placeholder type a layout or slide placeholder inherits from. */
function masterPlaceholderType(type: string) {
  if (type === "title" || type === "ctrTitle") return "title";
  if (type === "dt" || type === "ftr" || type === "sldNum") return type;
  return "body";
}

function placeholdersIn(root: XmlElement | undefined) {
  if (!root) return [];
  return descendants(root).filter((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "sp" && firstDescendant(node, PML_NAMESPACE, "ph"));
}

/**
 * The layout placeholder a slide placeholder inherits from, then the master
 * placeholder that one inherits from. Slides match their layout by `idx`
 * (then type); layouts match their master by type, as PowerPoint does.
 */
function placeholderChain(shape: XmlElement, context: SlideContext): XmlElement[] {
  const placeholder = firstDescendant(shape, PML_NAMESPACE, "ph");
  if (!placeholder) return [];
  const type = placeholder.getAttribute("type") ?? "body";
  const index = placeholder.getAttribute("idx");
  const sameType = (candidate: XmlElement) => {
    const candidateType = firstDescendant(candidate, PML_NAMESPACE, "ph")?.getAttribute("type") ?? "body";
    return candidateType === type || masterPlaceholderType(candidateType) === "title" && masterPlaceholderType(type) === "title";
  };
  const key = placeholderKey(shape);
  const layout = context.layoutPlaceholders.find((candidate) => placeholderKey(candidate) === key) ??
    (index !== undefined ? context.layoutPlaceholders.find((candidate) => firstDescendant(candidate, PML_NAMESPACE, "ph")?.getAttribute("idx") === index) : undefined) ??
    context.layoutPlaceholders.find(sameType);
  const layoutType = layout ? firstDescendant(layout, PML_NAMESPACE, "ph")?.getAttribute("type") ?? "body" : type;
  const masterType = masterPlaceholderType(layoutType);
  const master = context.masterPlaceholders.find((candidate) => masterPlaceholderType(firstDescendant(candidate, PML_NAMESPACE, "ph")?.getAttribute("type") ?? "body") === masterType);
  return [layout, master].filter((entry): entry is XmlElement => Boolean(entry));
}

/** What a slide inherits: its layout's and master's placeholders and colours. */
type Slide = ReturnType<Presentation["slides"]>[number];

type SlideContext = {
  layoutPlaceholders: XmlElement[];
  masterPlaceholders: XmlElement[];
  /** The master's body text style (`p:txStyles/p:bodyStyle`): bullets by level. */
  masterBodyStyle?: XmlElement;
  /** The master's text styles for titles, body text and everything else. */
  masterTextStyles?: Partial<Record<"titleStyle" | "bodyStyle" | "otherStyle", XmlElement>>;
  /** The deck's own defaults (`p:defaultTextStyle`), under everything else. */
  defaultTextStyle?: XmlElement;
  palette: DrawingPalette;
  canvas: { width: number; height: number };
};

/**
 * How PowerPoint paints a shape itself, apart from its text: its fill, its
 * outline, its preset geometry, how its text sits, and the arrowheads of a
 * line. Read from the shape's own properties first, then from its theme
 * style references (`p:style`), then from the placeholders it inherits.
 * Drawn by the canvas; never written back, so it stays out of every edit.
 */
export type PptxNativeAppearance = {
  fill?: string;
  line?: string;
  /** In the canvas's thousandths of the slide width. */
  lineWidth?: number;
  dashed?: true;
  geometry?: string;
  straight?: "horizontal" | "vertical";
  flipH?: true;
  flipV?: true;
  anchor?: "middle" | "bottom";
  arrowStart?: true;
  arrowEnd?: true;
};

function shapeAppearance(shape: XmlElement, inherited: readonly XmlElement[], context: SlideContext): PptxNativeAppearance | undefined {
  const chain = [shape, ...inherited];
  const properties = chain.map((node) => child(node, PML_NAMESPACE, "spPr"));
  const style = child(shape, PML_NAMESPACE, "style");
  const reference = (name: string) => (style ? child(style, DRAWINGML_NAMESPACE, name) : undefined);
  const referenceIndex = (name: string) => Number(reference(name)?.getAttribute("idx") ?? 0);
  const referenceColor = (name: string) => drawingColor(colorIn(reference(name)), context.palette);
  const fill = properties.map((entry) => drawingFill(entry, context.palette)).find(Boolean) ??
    (referenceIndex("fillRef") > 0 ? referenceColor("fillRef") : undefined);
  const line = properties.map((entry) => (entry ? child(entry, DRAWINGML_NAMESPACE, "ln") : undefined)).find(Boolean);
  const lineColor = drawingFill(line, context.palette, referenceColor("lnRef")) ??
    (referenceIndex("lnRef") > 0 ? referenceColor("lnRef") : undefined);
  const lineEmu = Number(line?.getAttribute("w") ?? (referenceIndex("lnRef") > 0 ? context.palette.lineWidths[referenceIndex("lnRef") - 1] ?? 9525 : 9525));
  const geometry = properties.map((entry) => (entry ? child(entry, DRAWINGML_NAMESPACE, "prstGeom")?.getAttribute("prst") ?? (child(entry, DRAWINGML_NAMESPACE, "custGeom") ? "custom" : undefined) : undefined)).find(Boolean);
  const xfrm = ownXfrm(shape);
  const bodyProperties = chain.map((node) => {
    const body = child(node, PML_NAMESPACE, "txBody");
    return body ? child(body, DRAWINGML_NAMESPACE, "bodyPr") : undefined;
  }).find((entry) => entry?.getAttribute("anchor"));
  const anchor = bodyProperties?.getAttribute("anchor");
  const dash = line ? child(line, DRAWINGML_NAMESPACE, "prstDash")?.getAttribute("val") : undefined;
  const arrow = (name: string) => {
    const end = line ? child(line, DRAWINGML_NAMESPACE, name) : undefined;
    return Boolean(end?.getAttribute("type") && end.getAttribute("type") !== "none");
  };
  const appearance: PptxNativeAppearance = {
    ...(fill && fill !== "none" ? { fill } : {}),
    ...(lineColor && lineColor !== "none"
      ? { line: lineColor, lineWidth: Math.max(0.1, ((Number.isFinite(lineEmu) ? lineEmu : 9525) / context.canvas.width) * 1000) }
      : {}),
    ...(lineColor && lineColor !== "none" && dash && dash !== "solid" ? { dashed: true as const } : {}),
    ...(geometry && geometry !== "rect" ? { geometry } : {}),
    // A level or plumb line has no height or width; its frame is widened to
    // stay selectable, so the line says which edge it runs along.
    ...(xfrm && emu(child(xfrm, DRAWINGML_NAMESPACE, "ext")?.getAttribute("cy"), 1) === 0 ? { straight: "horizontal" as const } : {}),
    ...(xfrm && emu(child(xfrm, DRAWINGML_NAMESPACE, "ext")?.getAttribute("cx"), 1) === 0 ? { straight: "vertical" as const } : {}),
    ...(xfrm?.getAttribute("flipH") === "1" ? { flipH: true as const } : {}),
    ...(xfrm?.getAttribute("flipV") === "1" ? { flipV: true as const } : {}),
    ...(anchor === "ctr" ? { anchor: "middle" as const } : anchor === "b" ? { anchor: "bottom" as const } : {}),
    ...(lineColor && lineColor !== "none" && arrow("headEnd") ? { arrowStart: true as const } : {}),
    ...(lineColor && lineColor !== "none" && arrow("tailEnd") ? { arrowEnd: true as const } : {}),
  };
  return Object.keys(appearance).length ? appearance : undefined;
}

const GRAPHIC_TABLE_URI = "http://schemas.openxmlformats.org/drawingml/2006/table";
const GRAPHIC_DIAGRAM_URI = "http://schemas.openxmlformats.org/drawingml/2006/diagram";
const GRAPHIC_OLE_URI = "http://schemas.openxmlformats.org/presentationml/2006/ole";

/** What kind of thing an embedded object holds, in the reader's words. */
function oleLabel(progId: string | undefined) {
  const id = (progId ?? "").toLowerCase();
  if (id.startsWith("msgraph.chart")) return "chart";
  if (id.startsWith("excel.chart")) return "Excel chart";
  if (id.startsWith("excel.")) return "Excel workbook";
  if (id.startsWith("word.")) return "Word document";
  if (id.startsWith("powerpoint.")) return "PowerPoint slide";
  if (id.startsWith("equation.")) return "equation";
  if (id.startsWith("acroexch.") || id.includes("pdf")) return "PDF";
  if (id.startsWith("package")) return "attached file";
  if (id.startsWith("visio.")) return "Visio drawing";
  return "embedded object";
}

/**
 * A graphic frame that is neither a table nor a chart: an OLE object or a
 * SmartArt diagram. It keeps its part untouched; the projection says what it
 * is, its fallback picture when PowerPoint saved one, and a SmartArt's words.
 */
const DIAGRAM_DRAWING_RELATIONSHIP = "http://schemas.microsoft.com/office/2007/relationships/diagramDrawing";
const DIAGRAM_DRAWING_NAMESPACE = "http://schemas.microsoft.com/office/drawing/2008/diagram";

/** One box of a SmartArt as PowerPoint last laid it out, in fractions of its frame. */
export type PptxSmartArtShape = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  fill?: string;
  line?: string;
  geometry?: string;
  text?: string;
  fontSizePt?: number;
  color?: string;
  align?: "left" | "center" | "right";
};

/**
 * PowerPoint saves every SmartArt's last layout as plain shapes beside its
 * data (`dsp:drawing`). Drawing those is what makes the diagram look as it
 * does in PowerPoint; the diagram parts themselves stay untouched.
 */
async function smartArtDrawing(
  deck: Presentation,
  slidePartName: string,
  frame: XmlElement,
  dataRoot: XmlElement | undefined,
  palette: DrawingPalette,
): Promise<PptxSmartArtShape[]> {
  const slidePart = deck.office.package.getPart(slidePartName);
  if (!slidePart) return [];
  const drawingIds = slidePart.relationships().byType(DIAGRAM_DRAWING_RELATIONSHIP).map((relationship) => relationship.id);
  const modelId = dataRoot ? descendants(dataRoot).find((node) => node.localName === "dataModelExt")?.getAttribute("relId") : undefined;
  const drawingId = modelId && drawingIds.includes(modelId) ? modelId : drawingIds.length === 1 ? drawingIds[0] : undefined;
  const drawingPart = drawingId ? deck.office.package.relatedPart(slidePart, drawingId) : undefined;
  if (!drawingPart) return [];
  const frameExt = descendants(frame).find((node) => node.localName === "xfrm")?.elements().find((node) => node.localName === "ext");
  const frameWidth = emu(frameExt?.getAttribute("cx"), 0);
  const frameHeight = emu(frameExt?.getAttribute("cy"), 0);
  if (frameWidth <= 0 || frameHeight <= 0) return [];
  let root: XmlElement;
  try {
    root = (await deck.office.xml(drawingPart.name)).root;
  } catch {
    return [];
  }
  const clamp = (value: number) => Math.max(-0.5, Math.min(1.5, value));
  return descendants(root)
    .filter((node) => node.namespaceUri() === DIAGRAM_DRAWING_NAMESPACE && node.localName === "sp")
    .slice(0, 80)
    .flatMap((sp): PptxSmartArtShape[] => {
      const properties = child(sp, DIAGRAM_DRAWING_NAMESPACE, "spPr");
      const xfrm = properties ? child(properties, DRAWINGML_NAMESPACE, "xfrm") : undefined;
      const off = xfrm ? child(xfrm, DRAWINGML_NAMESPACE, "off") : undefined;
      const ext = xfrm ? child(xfrm, DRAWINGML_NAMESPACE, "ext") : undefined;
      if (!off || !ext) return [];
      const style = child(sp, DIAGRAM_DRAWING_NAMESPACE, "style");
      const fontColor = style ? drawingColor(colorIn(child(style, DRAWINGML_NAMESPACE, "fontRef")), palette) : undefined;
      const fill = drawingFill(properties, palette);
      const line = properties ? child(properties, DRAWINGML_NAMESPACE, "ln") : undefined;
      const lineColor = line ? drawingFill(line, palette) : undefined;
      const geometry = properties ? child(properties, DRAWINGML_NAMESPACE, "prstGeom")?.getAttribute("prst") : undefined;
      const body = child(sp, DIAGRAM_DRAWING_NAMESPACE, "txBody");
      const paragraphs = body ? body.elements().filter((node) => node.localName === "p") : [];
      const text = paragraphs.map((paragraph) => textNodes(paragraph).map((node) => node.text()).join("")).join("\n").trim();
      const firstRun = body ? descendants(body).find((node) => node.localName === "rPr") : undefined;
      const size = Number(firstRun?.getAttribute("sz"));
      const runColor = firstRun ? drawingFill(firstRun, palette) : undefined;
      const algn = body ? descendants(body).find((node) => node.localName === "pPr")?.getAttribute("algn") : undefined;
      const rotation = emu(xfrm?.getAttribute("rot")) / 60000;
      return [{
        x: clamp(emu(off.getAttribute("x")) / frameWidth),
        y: clamp(emu(off.getAttribute("y")) / frameHeight),
        width: clamp(emu(ext.getAttribute("cx")) / frameWidth),
        height: clamp(emu(ext.getAttribute("cy")) / frameHeight),
        ...(rotation ? { rotation } : {}),
        ...(fill && fill !== "none" ? { fill } : {}),
        ...(lineColor && lineColor !== "none" ? { line: lineColor } : {}),
        ...(geometry && geometry !== "rect" ? { geometry } : {}),
        ...(text ? { text: text.slice(0, 2_000) } : {}),
        ...(Number.isFinite(size) && size > 0 ? { fontSizePt: size / 100 } : {}),
        ...((runColor && runColor !== "none") || fontColor ? { color: runColor && runColor !== "none" ? runColor : fontColor } : {}),
        ...(algn === "ctr" ? { align: "center" as const } : algn === "r" ? { align: "right" as const } : algn === "l" ? { align: "left" as const } : {}),
      }];
    });
}

async function nativeObjectFor(deck: Presentation, slidePartName: string, shape: XmlElement, palette: DrawingPalette) {
  const uri = firstDescendant(shape, DRAWINGML_NAMESPACE, "graphicData")?.getAttribute("uri") ?? "";
  if (uri === GRAPHIC_OLE_URI) {
    const ole = descendants(shape).find((node) => node.localName === "oleObj");
    const name = ole?.getAttribute("name")?.trim();
    return { kind: "ole" as const, label: oleLabel(ole?.getAttribute("progId")), ...(name ? { name } : {}) };
  }
  if (uri === GRAPHIC_DIAGRAM_URI) {
    const relIds = descendants(shape).find((node) => node.localName === "relIds");
    const dataId = relIds?.getAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "dm");
    const slidePart = deck.office.package.getPart(slidePartName);
    const dataPart = dataId && slidePart ? deck.office.package.relatedPart(slidePart, dataId) : undefined;
    let items: string[] = [];
    let data: XmlElement | undefined;
    if (dataPart) {
      try {
        data = (await deck.office.xml(dataPart.name)).root;
        items = descendants(data)
          .filter((node) => node.localName === "pt" && (node.getAttribute("type") ?? "node") === "node")
          .map((point) => textNodes(point).map((node) => node.text()).join("").trim())
          .filter(Boolean)
          .slice(0, 12);
      } catch {
        items = [];
      }
    }
    const drawing = await smartArtDrawing(deck, slidePartName, shape, data, palette);
    return { kind: "smartArt" as const, label: "SmartArt", ...(items.length ? { items } : {}), ...(drawing.length ? { drawing } : {}) };
  }
  return { kind: "other" as const, label: "embedded object" };
}
function pictureMedia(
  deck: Presentation,
  slidePartName: string,
  shape: XmlElement,
) {
  const blip = firstDescendant(shape, DRAWINGML_NAMESPACE, "blip");
  if (!blip) return {};
  const relationshipId = blip.getAttributeNs(
    OFFICE_RELATIONSHIPS_NAMESPACE,
    "embed",
  );
  if (!relationshipId) return {};
  const slidePart = deck.office.package.getPart(slidePartName);
  if (!slidePart) return {};
  const part = deck.office.package.relatedPart(slidePart, relationshipId);
  if (!part || !/^\/ppt\/media\//i.test(part.name)) return {};
  return {
    nativeMediaPart: part.name,
    nativeMediaType: part.contentType.toLowerCase(),
  };
}

/** A face the theme names ("+mj-lt") is a heading or body font; the page needs its real name. */
function themeFace(face: string, fonts: ThemeFonts) {
  return face.startsWith("+mj") ? fonts?.heading ?? face : face.startsWith("+mn") ? fonts?.body ?? face : face;
}

function runFormat(runProperties: XmlElement | undefined, palette?: DrawingPalette, fonts?: ThemeFonts) {
  if (!runProperties) return {};
  const face = child(runProperties, DRAWINGML_NAMESPACE, "latin")?.getAttribute("typeface");
  const size = Number(runProperties.getAttribute("sz"));
  const underline = runProperties.getAttribute("u");
  const color = palette
    ? drawingFill(runProperties, palette)
    : child(runProperties, DRAWINGML_NAMESPACE, "solidFill")?.elements().find((node) => node.localName === "srgbClr")?.getAttribute("val")?.replace(/^/, "#");
  return {
    ...(face ? { fontFamily: themeFace(face, fonts) } : {}),
    ...(Number.isFinite(size) && size > 0 ? { fontSizePt: size / 100 } : {}),
    ...(["1", "true"].includes(runProperties.getAttribute("b") ?? "") ? { bold: true } : {}),
    ...(["1", "true"].includes(runProperties.getAttribute("i") ?? "") ? { italic: true } : {}),
    ...(underline && underline !== "none" ? { underline: true } : {}),
    ...(runProperties.getAttribute("strike") === "sngStrike" || runProperties.getAttribute("strike") === "dblStrike" ? { strike: true } : {}),
    ...(color && color !== "none" ? { color } : {}),
  };
}

/** The bullet a paragraph properties element declares, if it declares one. */
function declaredBullet(properties: XmlElement | undefined): "bullet" | "numbered" | "none" | undefined {
  if (!properties) return undefined;
  for (const node of properties.elements()) {
    if (node.namespaceUri() !== DRAWINGML_NAMESPACE) continue;
    if (node.localName === "buNone") return "none";
    if (node.localName === "buAutoNum") return "numbered";
    if (node.localName === "buChar" || node.localName === "buBlip") return "bullet";
  }
  return undefined;
}

/**
 * The bullets a body placeholder's text inherits by level: its layout's and
 * master's placeholder list styles, then the master's body style. PowerPoint
 * draws these bullets though the slide itself names none.
 */
function inheritedBullets(shape: XmlElement, inherited: readonly XmlElement[], context: SlideContext) {
  const type = firstDescendant(shape, PML_NAMESPACE, "ph")?.getAttribute("type") ?? (firstDescendant(shape, PML_NAMESPACE, "ph") ? "body" : undefined);
  if (!type || !["body", "obj"].includes(type)) return undefined;
  const listStyles = inherited.flatMap((node) => {
    const body = child(node, PML_NAMESPACE, "txBody");
    const list = body ? child(body, DRAWINGML_NAMESPACE, "lstStyle") : undefined;
    return list ? [list] : [];
  });
  const sources = [...listStyles, ...(context.masterBodyStyle ? [context.masterBodyStyle] : [])];
  return (level: number) => {
    for (const source of sources) {
      const declared = declaredBullet(child(source, DRAWINGML_NAMESPACE, `lvl${level + 1}pPr`));
      if (declared) return declared;
    }
    return undefined;
  };
}

/**
 * How a box's words look before any of them says otherwise: PowerPoint takes
 * that from the box's own list style, its layout and master, the shape's
 * theme style and the deck's defaults. Spelt as the page spells a style and
 * drawn by it; never written back.
 */
export type PptxNativeLook = {
  /** Points, before the box shrinks its text to fit. */
  fontSize: number;
  fontWeight: number;
  color?: string;
  italic?: true;
  fontFamily?: string;
  /** Or which of the deck's two fonts, whatever they are now. */
  themeFont?: "heading" | "body";
  align?: "center" | "right" | "justify";
  /** Sizes of the levels under the first, in points. */
  levels?: number[];
  /** The share PowerPoint shrinks the text to so it fits. */
  shrink?: number;
  /** Of the text's size: 1.2 is PowerPoint's single spacing. */
  lineHeight?: number;
  /** Before each paragraph, in points. */
  gap?: number;
  /** Top, right, bottom and left, in thousandths of the slide width. */
  inset?: [number, number, number, number];
  /** What its first line starts with. */
  bullet?: "bullet" | "numbered";
};

function textLook(shape: XmlElement, inherited: readonly XmlElement[], context: SlideContext): PptxNativeLook {
  const chain = [shape, ...inherited];
  const bodies = chain.map((node) => child(node, PML_NAMESPACE, "txBody"));
  const lists = bodies.flatMap((body) => {
    const list = body && child(body, DRAWINGML_NAMESPACE, "lstStyle");
    return list ? [list] : [];
  });
  const held = firstDescendant(shape, PML_NAMESPACE, "ph");
  const kind = held && masterPlaceholderType(held.getAttribute("type") ?? "body");
  const master = context.masterTextStyles?.[kind === "title" ? "titleStyle" : kind === "body" ? "bodyStyle" : "otherStyle"];
  const styled = child(shape, PML_NAMESPACE, "style");
  const reference = styled && child(styled, DRAWINGML_NAMESPACE, "fontRef");
  const sources = [...lists, ...(reference ? [reference] : []), ...(master ? [master] : []), ...(context.defaultTextStyle ? [context.defaultTextStyle] : [])];
  const said = <T>(level: number, read: (paragraph: XmlElement | undefined, run: XmlElement | undefined, source: XmlElement) => T | undefined): T | undefined => {
    for (const source of sources) {
      const paragraph = child(source, DRAWINGML_NAMESPACE, `lvl${level + 1}pPr`);
      const value = read(paragraph, paragraph && child(paragraph, DRAWINGML_NAMESPACE, "defRPr"), source);
      if (value !== undefined) return value;
    }
    return undefined;
  };
  const sizeAt = (level: number) => said(level, (_, run) => Number(run?.getAttribute("sz")) / 100 || undefined) ?? 18;
  const flag = (name: string) => said(0, (_, run) => run?.getAttribute(name) === undefined ? undefined : ["1", "true"].includes(run.getAttribute(name)!)) ?? false;
  const color = said(0, (_, run, source) => source === reference ? drawingColor(colorIn(reference), context.palette) : drawingFill(run, context.palette));
  const face = said(0, (_, run, source) => source === reference
    ? ({ major: "+mj-lt", minor: "+mn-lt" } as Record<string, string>)[reference.getAttribute("idx") ?? ""]
    : run && child(run, DRAWINGML_NAMESPACE, "latin")?.getAttribute("typeface"));
  const align = ({ ctr: "center", r: "right", just: "justify" } as const)[said(0, (paragraph) => paragraph?.getAttribute("algn") ?? undefined) ?? ""];
  const spacing = (name: string) => said(0, (paragraph) => {
    const node = paragraph && child(paragraph, DRAWINGML_NAMESPACE, name);
    return node ? { percent: Number(child(node, DRAWINGML_NAMESPACE, "spcPct")?.getAttribute("val")?.replace("%", "000")) / 100_000 || undefined, points: Number(child(node, DRAWINGML_NAMESPACE, "spcPts")?.getAttribute("val")) / 100 || undefined } : undefined;
  });
  const frames = bodies.map((body) => body && child(body, DRAWINGML_NAMESPACE, "bodyPr"));
  const inset = (name: string, fallback: number) => (emu(frames.map((frame) => frame?.getAttribute(name)).find((value) => value !== undefined), fallback) / context.canvas.width) * 1000;
  const fit = frames[0] && child(frames[0], DRAWINGML_NAMESPACE, "normAutofit");
  const share = (name: string) => Number(fit?.getAttribute(name)?.replace("%", "000")) / 100_000 || undefined;
  const size = sizeAt(0);
  const line = (spacing("lnSpc")?.percent ?? 1) - (share("lnSpcReduction") ?? 0);
  const before = spacing("spcBef");
  const levels = [1, 2, 3, 4].map(sizeAt);
  return {
    fontSize: size,
    fontWeight: flag("b") ? 700 : 400,
    ...(color && color !== "none" ? { color } : {}),
    ...(flag("i") ? { italic: true as const } : {}),
    ...(face && !face.startsWith("+") ? { fontFamily: face } : { themeFont: face?.startsWith("+mj") ? "heading" as const : "body" as const }),
    ...(align ? { align } : {}),
    ...(levels.some((entry) => entry !== size) ? { levels } : {}),
    ...(share("fontScale") ? { shrink: share("fontScale")! } : {}),
    lineHeight: Math.round(line * 120) / 100,
    ...(before?.points || before?.percent ? { gap: before.points ?? before.percent! * size } : {}),
    inset: [inset("tIns", 45_720), inset("rIns", 91_440), inset("bIns", 45_720), inset("lIns", 91_440)].map((value) => Math.round(value * 100) / 100) as [number, number, number, number],
  };
}

/** The style PowerPoint gives a new table, by the name it is known by in every file. */
const MEDIUM_STYLE_2 = /^\{([0-9A-F-]+)\}$/;
const MEDIUM_STYLE_2_ACCENTS: Record<string, string> = {
  "073A0DAA-6AF3-43AB-8588-CEC1D06C72B9": "tx1", "5C22544A-7EE6-4342-B048-85BDC9FD1C3A": "accent1", "21E4AEA4-8DFA-4A89-87EB-49C32662AFE0": "accent2",
  "F5AB1C69-6EDB-4FF4-983F-18BD219EF322": "accent3", "00A15C55-8517-42AA-B614-E9B94910E393": "accent4", "7DF18680-E054-41AD-8BC1-D1AEF772440D": "accent5",
  "93296810-A885-4BE3-A3E7-6D5BEEA58F35": "accent6",
};

export type PptxTableLook = {
  fontSize: number;
  fontWeight: number;
  /** Each column's and row's share of the table. */
  columns: number[];
  rows: number[];
  rule?: string;
  fill?: string;
  header?: string;
  headerColor?: string;
  band?: string;
};

/** What a table's PowerPoint style paints, for the one nearly every deck uses. */
function tableLook(shape: XmlElement, palette: DrawingPalette): PptxTableLook {
  const properties = firstDescendant(shape, DRAWINGML_NAMESPACE, "tblPr");
  const accent = MEDIUM_STYLE_2_ACCENTS[MEDIUM_STYLE_2.exec(properties && child(properties, DRAWINGML_NAMESPACE, "tableStyleId")?.text().trim().toUpperCase() || "")?.[1] ?? ""];
  const on = (name: string) => ["1", "true"].includes(properties?.getAttribute(name) ?? "");
  const shares = (name: string, size: string) => {
    const sizes = descendants(shape).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === name).map((node) => Math.max(0, emu(node.getAttribute(size))));
    const total = sizes.reduce((sum, value) => sum + value, 0);
    return total ? sizes.map((value) => Math.round((value / total) * 10_000) / 10_000) : [];
  };
  const plain = { fontSize: 18, fontWeight: 400, columns: shares("gridCol", "w"), rows: shares("tr", "h") };
  if (!accent) return plain;
  const paint = (value: string, tint?: number) => {
    const node = new XmlElement("schemeClr", "a");
    node.setAttribute("val", value);
    if (tint) { const shade = new XmlElement("tint", "a"); shade.setAttribute("val", String(tint)); node.appendChild(shade); }
    return drawingColor(node, palette);
  };
  return {
    ...plain, rule: paint("bg1"), fill: paint(accent, 20_000),
    ...(on("firstRow") ? { header: paint(accent), headerColor: paint("bg1") } : {}),
    ...(on("bandRow") ? { band: paint(accent, 40_000) } : {}),
  };
}

type ThemeFonts = { heading?: string; body?: string } | undefined;
type InheritedBullet = ((level: number) => "bullet" | "numbered" | "none" | undefined) | undefined;
/** What colours and faces mean on this slide. */
type Looks = { palette?: DrawingPalette; fonts?: ThemeFonts; bullets?: InheritedBullet };

/** A paragraph's runs, each beside the element it is written in. A line break belongs to the run it ends. */
function paragraphRuns(deck: Presentation, slidePartName: string, paragraph: XmlElement, looks: Looks) {
  const runs: Array<{ node: XmlElement; run: PresentationTextRun }> = [];
  for (const node of descendants(paragraph)) {
    if (node.namespaceUri() !== DRAWINGML_NAMESPACE) continue;
    const properties = child(node, DRAWINGML_NAMESPACE, "rPr");
    if (node.localName === "br") {
      const last = runs.at(-1);
      if (last) last.run.text += "\n";
      else runs.push({ node, run: { text: "\n", ...runFormat(properties, looks.palette, looks.fonts) } });
    } else if (["r", "fld"].includes(node.localName)) {
      const text = firstDescendant(node, DRAWINGML_NAMESPACE, "t");
      const hyperlink = hyperlinkFor(deck, slidePartName, properties);
      if (text) runs.push({ node, run: { text: text.text(), ...runFormat(properties, looks.palette, looks.fonts), ...(hyperlink ? { hyperlink } : {}) } });
    }
  }
  return runs;
}

/** Everything about a paragraph but its words. */
function paragraphLook(paragraph: XmlElement, looks: Looks): Omit<PresentationParagraph, "runs"> {
  const properties = child(paragraph, DRAWINGML_NAMESPACE, "pPr");
  const level = Number(properties?.getAttribute("lvl"));
  const bullet = declaredBullet(properties) ?? looks.bullets?.(Number.isFinite(level) && level >= 0 ? Math.min(8, level) : 0) ?? "none";
  const alignment = ({ ctr: "center", r: "right", just: "justify" } as const)[properties?.getAttribute("algn") ?? ""];
  const tick = properties && child(properties, DRAWINGML_NAMESPACE, "buChar")?.getAttribute("char");
  return {
    ...(alignment ? { alignment } : {}),
    ...(Number.isFinite(level) && level >= 0 ? { level } : {}),
    ...(tick === "☑" || tick === "☐" ? { checked: tick === "☑" } : bullet !== "none" ? { bullet } : {}),
  };
}

function richParagraphs(deck: Presentation, slidePartName: string, root: XmlElement, looks: Looks = {}): PresentationParagraph[] {
  const paragraphs = descendants(root)
    .filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "p")
    .map((paragraph) => ({ runs: paragraphRuns(deck, slidePartName, paragraph, looks).map(({ run }) => run), ...paragraphLook(paragraph, looks) }));
  // Blank lines between words are part of how a slide reads; a box of nothing but blank lines is an empty box.
  return paragraphs.some((paragraph) => paragraph.runs.length) ? paragraphs : [];
}

function cropFor(shape: XmlElement) {
  const source = descendants(shape).find((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "srcRect");
  if (!source) return undefined;
  const number = (key: string) => {
    const value = Number(source.getAttribute(key));
    return Number.isFinite(value) ? value / 1000 : 0;
  };
  return { left: number("l"), top: number("t"), right: number("r"), bottom: number("b") };
}

function tableCells(deck: Presentation, slidePartName: string, shape: XmlElement, { palette, fonts }: Looks): Array<Array<PresentationTableCell>> {
  return descendants(shape)
    .filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "tr")
    .map((row) => descendants(row)
      .filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "tc")
      .map((cell) => ({
        text: shapeText(cell),
        paragraphs: richParagraphs(deck, slidePartName, cell, { palette, fonts }),
        style: (() => {
          const properties = child(cell, DRAWINGML_NAMESPACE, "tcPr");
          // Theme colours resolve through the deck's palette; without one only
          // an explicit RGB fill can be named.
          const fill = palette
            ? drawingFill(properties, palette)
            : (() => {
                const value = properties && child(properties, DRAWINGML_NAMESPACE, "solidFill")?.elements().find((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "srgbClr")?.getAttribute("val");
                return value ? `#${value}` : undefined;
              })();
          return fill && fill !== "none" ? { fill } : undefined;
        })(),
        ...(Number(cell.getAttribute("rowSpan")) > 1 ? { rowSpan: Number(cell.getAttribute("rowSpan")) } : {}),
        ...(Number(cell.getAttribute("gridSpan")) > 1 ? { colSpan: Number(cell.getAttribute("gridSpan")) } : {}),
      })));
}

const SPECTRA_CHART_SOURCE_NAMESPACE = "urn:spectra:office-bridge";
const CHART_NAMESPACE = "http://schemas.openxmlformats.org/drawingml/2006/chart";

function chartText(root: XmlElement) {
  return descendants(root)
    .filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "t")
    .map((node) => node.text())
    .join("")
    .trim();
}

function cachedValues(root: XmlElement, cacheName: "strCache" | "numCache") {
  const cache = descendants(root).find((node) => node.localName === cacheName) ??
    (cacheName === "strCache" ? descendants(root).find((node) => node.localName === "multiLvlStrCache") : undefined);
  if (!cache) return [];
  const points = descendants(cache).filter((node) => node.localName === "pt");
  const at = new Map(points.map((point) => [Number(point.getAttribute("idx")), descendants(point).find((node) => node.localName === "v")?.text() ?? ""]));
  // An empty cell has no point. Its place is kept, so what follows stays beside its own category.
  const count = Math.max(0, ...[...at.keys()].map((index) => index + 1));
  return Array.from({ length: Math.min(count, 10_000) }, (_, index) => at.get(index) || (cacheName === "numCache" ? "0" : ""));
}

async function chartFor(
  deck: Presentation,
  slidePartName: string,
  shape: XmlElement,
  { palette }: Pick<SlideContext, "palette">,
): Promise<PresentationChartContent & { nativeChartPart?: string; nativeColors?: string[]; nativeChart?: SlideChartLook; nativeHole?: true; nativeLegend?: "r"; nativeTextSize?: number }> {
  const chartReference = firstDescendant(shape, "http://schemas.openxmlformats.org/drawingml/2006/chart", "chart");
  const relationshipId = chartReference?.getAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id");
  const slidePart = deck.office.package.getPart(slidePartName);
  const chartPart = relationshipId && slidePart ? deck.office.package.relatedPart(slidePart, relationshipId) : undefined;
  if (!chartPart) return { chartType: "bar", categories: [], series: [], showLegend: false };
  const chart = (await deck.office.xml(chartPart.name)).root;
  const series = descendants(chart)
    .filter((node) => node.localName === "ser")
    .map((ser, index) => {
      const tx = child(ser, "http://schemas.openxmlformats.org/drawingml/2006/chart", "tx");
      const nameCache = tx ? child(tx, "http://schemas.openxmlformats.org/drawingml/2006/chart", "strRef") : undefined;
      const name = nameCache ? cachedValues(nameCache, "strCache")[0] ?? `Series ${index + 1}` : `Series ${index + 1}`;
      // The series name also owns a c:strRef, so searching the whole series
      // would accidentally project the name cache as the category cache.
      // A scatter graph's sideways numbers stand where other graphs have names.
      const category = child(ser, CHART_NAMESPACE, "cat") ?? child(ser, CHART_NAMESPACE, "xVal");
      const value = child(ser, CHART_NAMESPACE, "val") ?? child(ser, CHART_NAMESPACE, "yVal");
      const categoryReference = category ? descendants(category).find((node) => ["strRef", "multiLvlStrRef", "numRef"].includes(node.localName)) : undefined;
      const valueReference = value ? descendants(value).find((node) => node.localName === "numRef") : undefined;
      const categories = categoryReference ? cachedValues(categoryReference, categoryReference.localName === "numRef" ? "numCache" : "strCache") : [];
      const values = valueReference ? cachedValues(valueReference, "numCache").map(Number).filter(Number.isFinite) : [];
      return { name, categories, values, id: descendants(ser).find((node) => node.localName === "idx")?.getAttribute("val") ?? undefined };
    });
  const categories = series[0]?.categories ?? [];
  const chartType = descendants(chart).some((node) => node.localName === "lineChart") ? "line" : descendants(chart).some((node) => ["pieChart", "pie3DChart", "ofPieChart", "doughnutChart"].includes(node.localName)) ? "pie" : descendants(chart).some((node) => node.localName === "areaChart") ? "area" : descendants(chart).some((node) => node.localName === "barChart" && descendants(node).some((child) => child.localName === "barDir" && child.getAttribute("val") === "col")) ? "column" : "bar";
  const chartRoot = child(chart, "http://schemas.openxmlformats.org/drawingml/2006/chart", "chart");
  const axes = chartRoot ? descendants(chartRoot).filter((node) => /^(?:cat|date|val)Ax$/.test(node.localName)) : [];
  // Names or dates run along the first axis; a scatter graph has numbers on both.
  const along = axes.find((node) => node.localName !== "valAx") ?? axes.find((node) => ["b", "t"].includes(child(node, CHART_NAMESPACE, "axPos")?.getAttribute("val") ?? ""));
  const axisTitle = (axis: XmlElement | undefined) => { const own = axis && child(axis, CHART_NAMESPACE, "title"); return own ? chartText(own) : ""; };
  const axisTitles = [axisTitle(along), axisTitle(axes.find((node) => node !== along))];
  // PowerPoint heads a graph of one series with its name, unless the file says not to.
  const heading = chartHeading(chart);
  const legend = chartRoot && child(chartRoot, CHART_NAMESPACE, "legend");
  const plots = descendants(chart).filter((node) => node.namespaceUri() === CHART_NAMESPACE && node.localName.endsWith("Chart"));
  const textSize = Number(chart.elements().find((node) => node.localName === "txPr") && firstDescendant(child(chart, CHART_NAMESPACE, "txPr")!, DRAWINGML_NAMESPACE, "defRPr")?.getAttribute("sz")) / 100 || 18;
  const beyond = plots.length > 1 || plots.some((node) => !["barChart", "lineChart", "areaChart", "pieChart", "doughnutChart"].includes(node.localName)) ||
    descendants(chart).some((node) => ["errBars", "trendline"].includes(node.localName) || (node.localName === "grouping" && /stacked/i.test(node.getAttribute("val") ?? "")));
  const drawn = beyond ? slideChartLook(new TextDecoder().decode(serializeXml(await deck.office.xml(chartPart.name))), (name) => palette.scheme[palette.map[name] ?? name]) : undefined;
  const source = descendants(chart).find((node) => node.namespaceUri() === SPECTRA_CHART_SOURCE_NAMESPACE && node.localName === "source");
  return {
    chartType,
    ...(heading ? { title: heading } : {}),
    categories,
    series,
    showLegend: Boolean(legend),
    ...(axisTitles[0] ? { axisTitle: axisTitles[0] } : {}),
    ...(axisTitles[1] ? { valueAxisTitle: axisTitles[1] } : {}),
    ...(source?.getAttribute("artifactId") ? { sourceArtifactId: source.getAttribute("artifactId")! } : {}),
    ...(source?.getAttribute("chartId") ? { sourceChartId: source.getAttribute("chartId")! } : {}),
    ...(source?.getAttribute("revision") ? { sourceRevision: source.getAttribute("revision")! } : {}),
    ...(source?.getAttribute("kind") === "sheets_range" ? { sourceKind: "sheets_range" as const } : {}),
    ...(source?.getAttribute("range") ? { sourceRange: source.getAttribute("range")! } : {}),
    ...(source?.getAttribute("live") === "1" ? { sourceLive: true } : source?.getAttribute("live") === "0" ? { sourceLive: false } : {}),
    nativeChartPart: chartPart.name,
    nativeColors: chartColors(chart, chartType === "pie", palette),
    ...(drawn ? { nativeChart: drawn } : {}),
    ...(plots.some((node) => node.localName === "doughnutChart") ? { nativeHole: true as const } : {}),
    // Beside the graph, where PowerPoint puts it unless told otherwise.
    ...(legend && (child(legend, CHART_NAMESPACE, "legendPos")?.getAttribute("val") ?? "r") === "r" ? { nativeLegend: "r" as const } : {}),
    ...(textSize !== 14 ? { nativeTextSize: textSize } : {}),
  };
}

/** The colours a graph's series (a pie's slices) are drawn in: their own, or the theme's in turn. */
function chartColors(chart: XmlElement, slices: boolean, palette: DrawingPalette) {
  const own = (node: XmlElement | undefined) => {
    const properties = node && child(node, CHART_NAMESPACE, "spPr");
    const line = properties && child(properties, DRAWINGML_NAMESPACE, "ln");
    return [drawingFill(properties, palette), drawingFill(line, palette)].find((color) => color && color !== "none");
  };
  const theme = (index: number) => `#${palette.scheme[`accent${(index % 6) + 1}`]}`;
  const series = descendants(chart).filter((node) => node.localName === "ser");
  if (!slices) return series.map((node, index) => own(node) ?? theme(index));
  const points = series[0]?.elements().filter((node) => node.localName === "dPt") ?? [];
  const count = Math.max(6, points.length);
  return Array.from({ length: count }, (_, index) => own(points.find((node) => Number(child(node, CHART_NAMESPACE, "idx")?.getAttribute("val")) === index)) ?? theme(index));
}

function sceneNodes(root: XmlElement) {
  const tree = descendants(root).find((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "spTree");
  const result: Array<{ node: XmlElement; group?: XmlElement }> = [];
  const walk = (parent: XmlElement, group?: XmlElement) => {
    for (const node of parent.elements()) {
      if (node.namespaceUri() !== PML_NAMESPACE || !SCENE_ELEMENTS.includes(node.localName)) continue;
      result.push({ node, group });
      if (node.localName === "grpSp") walk(node, node);
    }
  };
  if (tree) walk(tree);
  return result;
}

const NATIVE_SLIDE = "pptx:slide:";

/**
 * Which of the page's slides each slide in the file is: the one its mark
 * names, or the part it stands in. PowerPoint copies a mark along with its
 * slide, so only the first slide that carries one is meant by it.
 */
function slideIdentities(deck: Presentation) {
  const slides = deck.slides();
  const natives = new Set(slides.map((slide) => `${NATIVE_SLIDE}${slide.partName}`));
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  for (const slide of slides) {
    const marked = readSlideMark(slide.root())?.id;
    const id = marked && !natives.has(marked) && !taken.has(marked) ? marked : `${NATIVE_SLIDE}${slide.partName}`;
    taken.add(id);
    ids.set(slide.partName, id);
  }
  return ids;
}

/** The same for every object, across the whole deck. */
function objectIdentities(deck: Presentation, slideIds: ReadonlyMap<string, string>) {
  const scenes = deck.slides().flatMap((slide) => sceneNodes(slide.root()).flatMap(({ node }) => {
    const nativeId = shapeId(node);
    return nativeId ? [{ node, native: `${slideIds.get(slide.partName)}:shape:${nativeId}` }] : [];
  }));
  const natives = new Set(scenes.map(({ native }) => native));
  const ids = new Map<XmlElement, string>();
  const taken = new Set<string>();
  for (const { node, native } of scenes) {
    const marked = readObjectMark(node)?.id ?? pptxImageObjectId(node);
    const id = marked && !taken.has(marked) && (marked === native || !natives.has(marked)) ? marked : native;
    taken.add(id);
    ids.set(node, id);
  }
  return ids;
}

/** What one drawing in the file is, read from the drawing alone. */
async function nativeReading(
  deck: Presentation,
  slidePartName: string,
  shape: XmlElement,
  context: SlideContext,
  fonts?: ThemeFonts,
  mediaCache?: PptxMediaReadCache,
): Promise<{ type: PresentationObject["type"]; content: Record<string, unknown> }> {
  const nativeShapeId = shapeId(shape);
  const isTitle = ["title", "ctrTitle"].includes(firstDescendant(shape, PML_NAMESPACE, "ph")?.getAttribute("type") ?? "");
  const inherited = placeholderChain(shape, context);
  const looks: Looks = { palette: context.palette, fonts, bullets: inheritedBullets(shape, inherited, context) };
  const graphicUri = shape.localName === "graphicFrame" ? firstDescendant(shape, DRAWINGML_NAMESPACE, "graphicData")?.getAttribute("uri") ?? "" : "";
  if (shape.localName === "graphicFrame") {
    if (descendants(shape).some((node) => node.localName === "chart"))
      return { type: "chart", content: { ...(await chartFor(deck, slidePartName, shape, context)), nativeShapeId } };
    if (graphicUri === GRAPHIC_TABLE_URI || firstDescendant(shape, DRAWINGML_NAMESPACE, "tbl"))
      return { type: "table", content: { rows: tableCells(deck, slidePartName, shape, looks), nativeTable: true, nativeShapeId, nativeLook: tableLook(shape, context.palette) } };
    return { type: "embed", content: { nativeShapeId, nativeObject: await nativeObjectFor(deck, slidePartName, shape, context.palette), ...pictureMedia(deck, slidePartName, shape) } };
  }
  const appearance = shape.localName === "pic" ? undefined : shapeAppearance(shape, inherited, context);
  if (shape.localName === "cxnSp")
    return { type: "shape", content: { nativeShapeId, nativeShapeKind: "shape", ...(appearance ? { nativeAppearance: appearance } : {}) } };
  const type = shape.localName === "pic" ? "image" as const : "text" as const;
  const asset = type === "image" ? (await readPptxImageAsset(deck, slidePartName, shape, mediaCache))?.image : undefined;
  // A picture the page placed is shown whole unless it says otherwise, and room around one is just that.
  const cut = type === "image" ? cropFor(shape) : undefined;
  const crop = cut && !(asset && Object.values(cut).every((value) => value <= 0)) ? cut : undefined;
  return {
    type,
    content: {
      text: shapeText(shape),
      paragraphs: richParagraphs(deck, slidePartName, shape, looks),
      nativeShapeId,
      nativeParagraphIndex: 0,
      nativeShapeKind: isTitle ? "placeholder" : "shape",
      ...(type === "image" ? { ...pictureMedia(deck, slidePartName, shape), ...(crop ? { crop } : {}) } : {}),
      ...(asset ? { ...asset, nativeMediaSha256: asset.sha256 } : {}),
      ...(appearance ? { nativeAppearance: appearance } : {}),
      ...(type === "text" ? { nativeLook: { ...textLook(shape, inherited, context), ...(["bullet", "numbered"].includes(looks.bullets?.(0) ?? "") ? { bullet: looks.bullets!(0) } : {}) } } : {}),
      ...(type === "text" && placeholderKey(shape) ? { nativePlaceholder: placeholderKey(shape) } : {}),
    },
  };
}

async function slideObjects(
  deck: Presentation,
  slidePartName: string,
  root: XmlElement,
  ids: ReadonlyMap<XmlElement, string>,
  context: SlideContext,
  fonts: ThemeFonts,
  mediaCache?: PptxMediaReadCache,
): Promise<PresentationObject[]> {
  const objects: PresentationObject[] = [];
  const scenes = sceneNodes(root).filter(({ node }) => ids.has(node));
  const members = (group: XmlElement) => scenes.filter((candidate) => candidate.group === group).map(({ node }) => ids.get(node)!);
  for (const { node: shape, group } of scenes) {
    const id = ids.get(shape)!;
    // Nested groups use the same object-id parent reference as every other child.
    const parentId = group && members(group).length >= 2 ? ids.get(group) : undefined;
    const properties = firstDescendant(shape, PML_NAMESPACE, "cNvPr");
    if (shape.localName === "grpSp") {
      const childIds = members(shape);
      if (childIds.length < 2) continue;
      objects.push({
        id,
        type: "group",
        ...shapeGeometry(shape, [], context.canvas),
        content: { nativeShapeId: shapeId(shape), childIds },
        ...(parentId ? { parentId } : {}),
        readingOrder: objects.length,
      });
      continue;
    }
    const mark = readObjectMark(shape);
    const drawn = mark?.authored && mark.digest ? await nativeReading(deck, slidePartName, shape, context, undefined, mediaCache) : undefined;
    // Still as Spectra left it: the page gets its own object back, with where it stands in the file.
    const authored = drawn && await drawnDigest(drawn.type, drawn.content) === mark!.digest ? mark!.authored : undefined;
    const native = drawn && authored ? drawn : await nativeReading(deck, slidePartName, shape, context, fonts, mediaCache);
    const locators = Object.fromEntries(Object.entries(native.content).filter(([key]) => key.startsWith("native") && !(mark?.made && ["nativeAppearance", "nativeLook"].includes(key))));
    const content = authored ? { ...(authored.content as object), ...locators, ...(mark!.made ? { nativeAuthored: true } : {}) } : native.content;
    // `descr` is PowerPoint's own alt text, so reading it here is what lets a
    // Spectra description round-trip instead of being invented alongside one.
    const descr = properties?.getAttribute("descr")?.trim();
    const objectLink = hyperlinkFor(deck, slidePartName, properties);
    const uniformTextLink = !(authored && mark!.made) && native.type === "text"
      ? (() => {
          const links = (native.content.paragraphs as PresentationParagraph[])
            .flatMap((paragraph) => paragraph.runs.map((run) => normalizePresentationHyperlink(run.hyperlink)))
            .filter((link): link is PresentationHyperlink => Boolean(link));
          return links.length && links.every((link) => JSON.stringify(link) === JSON.stringify(links[0])) ? links[0] : undefined;
        })()
      : undefined;
    const hyperlink = objectLink ?? uniformTextLink;
    const chart = native.type === "chart" ? native.content as PresentationChartContent : undefined;
    objects.push({
      id,
      type: authored?.type ?? native.type,
      ...shapeGeometry(shape, placeholderChain(shape, context), context.canvas),
      content,
      ...(authored
        ? {
            ...(authored.style ? { style: authored.style } : {}),
            ...(authored.sourceBinding ? { sourceBinding: authored.sourceBinding } : {}),
            ...(authored.componentId ? { componentId: authored.componentId } : {}),
            ...(authored.animation ? { animation: authored.animation } : {}),
          }
        : chart?.sourceArtifactId ? {
            sourceBinding: {
              artifactId: chart.sourceArtifactId,
              kind: chart.sourceKind ?? "artifact",
              ...(chart.sourceRange ? { range: chart.sourceRange } : {}),
              ...(chart.sourceRevision ? { versionId: chart.sourceRevision } : {}),
              ...(chart.sourceLive !== undefined ? { live: chart.sourceLive } : {}),
            },
          } : {}),
      ...(["1", "true", "on"].includes((properties?.getAttribute("hidden") ?? "").toLowerCase()) ? { hidden: true } : {}),
      ...(descr ? { altText: descr } : {}),
      ...(hyperlink ? { hyperlink } : {}),
      ...(parentId ? { parentId } : {}),
      locked: isLocked(shape),
      readingOrder: objects.length,
    } satisfies PresentationObject);
  }
  return objects;
}

const SLIDE_MASTER_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster";

/** A layout, its master and the master's theme: what every slide on that layout inherits. */
type InheritedParts = { layoutRoot?: XmlElement; masterRoot?: XmlElement; themeRoot?: XmlElement };

function inheritedParts(deck: Presentation, layoutPartName: string | undefined, cache: Map<string, Promise<InheritedParts>>) {
  const key = layoutPartName ?? "";
  let entry = cache.get(key);
  if (!entry) {
    entry = (async (): Promise<InheritedParts> => {
      if (!layoutPartName) return {};
      const pkg = deck.office.package;
      const layoutPart = pkg.getPart(layoutPartName);
      const layoutRoot = (await deck.office.xml(layoutPartName)).root;
      const masterRelationship = layoutPart?.relationships().byType(SLIDE_MASTER_RELATIONSHIP)[0];
      const masterPart = layoutPart && masterRelationship ? pkg.relatedPart(layoutPart, masterRelationship.id) : undefined;
      const masterRoot = masterPart ? (await deck.office.xml(masterPart.name)).root : undefined;
      const themeRelationship = masterPart?.relationships().byType(THEME_RELATIONSHIP)[0];
      const themePart = masterPart && themeRelationship ? pkg.relatedPart(masterPart, themeRelationship.id) : undefined;
      const themeRoot = themePart ? (await deck.office.xml(themePart.name)).root : undefined;
      return { layoutRoot, masterRoot, themeRoot };
    })();
    cache.set(key, entry);
  }
  return entry;
}

async function presentationThemeFonts(deck: Presentation) {
  const presentationPart = deck.office.package.getPart("/ppt/presentation.xml");
  const relationship = presentationPart?.relationships().byType(THEME_RELATIONSHIP)[0];
  const themePart = relationship && presentationPart
    ? deck.office.package.relatedPart(presentationPart, relationship.id)
    : undefined;
  if (!themePart) return undefined;
  const root = (await deck.office.xml(themePart.name)).root;
  const font = (slot: string) => {
    const element = descendants(root).find((node) => node.localName === slot);
    return element?.elements().find((child) => child.localName === "latin")?.getAttribute("typeface");
  };
  const heading = font("majorFont");
  const body = font("minorFont");
  return heading || body
    ? { ...(heading ? { heading } : {}), ...(body ? { body } : {}) }
    : undefined;
}

function nativeSlideTitle(slide: Slide) {
  const title = titleShape(slide.root());
  return title ? firstText(title) : slide.text()[0] ?? "";
}

/** The page's own name for a slide, until PowerPoint retitles it. */
function shownSlideTitle(slide: Slide) {
  const native = nativeSlideTitle(slide);
  const mark = readSlideMark(slide.root());
  return mark?.title !== undefined && mark.nativeTitle === native ? mark.title : native;
}

async function slideContext(deck: Presentation, slide: Pick<Slide, "layoutPartName" | "root">, canvas: SlideContext["canvas"], cache: Map<string, Promise<InheritedParts>>): Promise<SlideContext> {
  const inherited = await inheritedParts(deck, slide.layoutPartName, cache);
  const styles = inherited.masterRoot ? child(inherited.masterRoot, PML_NAMESPACE, "txStyles") : undefined;
  return {
    layoutPlaceholders: placeholdersIn(inherited.layoutRoot),
    masterPlaceholders: placeholdersIn(inherited.masterRoot),
    masterBodyStyle: styles ? child(styles, PML_NAMESPACE, "bodyStyle") : undefined,
    masterTextStyles: styles ? Object.fromEntries(styles.elements().map((node) => [node.localName, node])) : undefined,
    defaultTextStyle: child((await deck.office.xml("/ppt/presentation.xml")).root, PML_NAMESPACE, "defaultTextStyle"),
    palette: withColorMapOverride(
      withColorMapOverride(
        drawingPalette(inherited.themeRoot, inherited.masterRoot ? child(inherited.masterRoot, PML_NAMESPACE, "clrMap") : undefined),
        inherited.layoutRoot ? child(inherited.layoutRoot, PML_NAMESPACE, "clrMapOvr") : undefined,
      ),
      child(slide.root(), PML_NAMESPACE, "clrMapOvr"),
    ),
    canvas,
  };
}

/** The empty title and text boxes PowerPoint puts on a new slide of this deck, from its title-and-text layout. */
async function newSlideOf(deck: Presentation, canvas: SlideContext["canvas"], cache: Map<string, Promise<InheritedParts>>, fonts: ThemeFonts): Promise<PptxProjection["nativeBinding"]["newSlide"]> {
  const kindOf = (box: XmlElement) => firstDescendant(box, PML_NAMESPACE, "ph")!.getAttribute("type") ?? "obj";
  let best: { rank: number; layoutPartName: string; root: XmlElement; boxes: XmlElement[] } | undefined;
  for (const layoutPartName of deck.layouts()) {
    const { root } = await deck.office.xml(layoutPartName);
    const type = root.getAttribute("type") ?? "";
    const boxes = placeholdersIn(root).filter((box) => !["dt", "ftr", "sldNum"].includes(kindOf(box)));
    const others = boxes.filter((box) => kindOf(box) !== "title").map(kindOf);
    if (boxes.length !== others.length + 1 || others.length > 1 || others.some((kind) => !["obj", "body"].includes(kind)) || /^(?:title|secHead|vert.*)$/.test(type)) continue;
    const rank = type === "obj" ? 4 : type === "tx" ? 3 : others.length ? 2 : 1;
    if (rank > (best?.rank ?? 0)) best = { rank, layoutPartName, root, boxes };
  }
  if (!best) return undefined;
  const { layoutPartName, root } = best;
  const context = await slideContext(deck, { layoutPartName, root: () => root }, canvas, cache);
  const objects = await Promise.all(best.boxes.map(async (box, readingOrder) => {
    const held = firstDescendant(box, PML_NAMESPACE, "ph")!;
    const shape = parseXml(`<p:sp xmlns:p="${PML_NAMESPACE}" xmlns:a="${DRAWINGML_NAMESPACE}"><p:nvSpPr><p:cNvPr id="0" name=""/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>`).root;
    firstDescendant(shape, PML_NAMESPACE, "nvPr")!.appendChild(held.clone());
    const { nativeShapeId: _none, ...content } = (await nativeReading(deck, layoutPartName, shape, context, fonts)).content;
    return { id: placeholderKey(shape)!, type: "text" as const, ...shapeGeometry(shape, placeholderChain(shape, context), canvas), content, readingOrder };
  }));
  return { layoutPartName, objects };
}

/** A new slide with those boxes on it, each under the page's name for it. */
function addLayoutSlide(deck: Presentation, layoutPartName: string, boxes: Record<string, string>) {
  const slide = deck.addSlide({ layoutPartName });
  const tree = shapeTree(slide.root());
  for (const node of tree.elements()) {
    if (!SCENE_ELEMENTS.includes(node.localName)) continue;
    const id = boxes[placeholderKey(node) ?? ""];
    if (id) nameObject(node, id);
    else tree.removeChild(node);
  }
  deck.office.markDirty(slide.partName);
  return slide;
}

/** The colour behind a slide: its own, or the one its layout or master gives it. White is how a slide is anyway. */
function slideBackground(slide: Slide, inherited: InheritedParts, palette: DrawingPalette): { background?: string; ownBackground?: true } {
  const colorOf = (root: XmlElement | undefined) => {
    const frame = root && child(root, PML_NAMESPACE, "cSld");
    const ground = frame && child(frame, PML_NAMESPACE, "bg");
    if (!ground) return undefined;
    const color = drawingFill(child(ground, PML_NAMESPACE, "bgPr"), palette) ?? drawingColor(colorIn(child(ground, PML_NAMESPACE, "bgRef")), palette);
    return color === "none" ? undefined : color;
  };
  const own = colorOf(slide.root());
  if (own) return { background: own, ownBackground: true };
  const color = colorOf(inherited.layoutRoot) ?? colorOf(inherited.masterRoot);
  return color && !/^#f{6}$/i.test(color) ? { background: color } : {};
}

function setSlideBackground(root: XmlElement, color: string | null) {
  const frame = child(root, PML_NAMESPACE, "cSld")!;
  const old = child(frame, PML_NAMESPACE, "bg");
  if (old) frame.removeChild(old);
  const value = color === null ? undefined : nativeColor(color);
  if (!value) return;
  const ground = new XmlElement("bg", frame.ensurePrefix(PML_NAMESPACE, "p"));
  insertInSchemaOrder(frame, ground);
  const properties = ensureChild(ground, PML_NAMESPACE, "p", "bgPr");
  setFill(properties, value);
  properties.appendChild(new XmlElement("effectLst", properties.ensurePrefix(DRAWINGML_NAMESPACE, "a")));
}

function slideCanvas(root: XmlElement) {
  const size = firstDescendant(root, PML_NAMESPACE, "sldSz");
  return { width: emu(size?.getAttribute("cx"), 12192000), height: emu(size?.getAttribute("cy"), 6858000) };
}

async function projectPresentation(deck: Presentation, profile: LensCompatibilityProfile) {
  const entries: LensFidelityEntry[] = [];
  const mediaCache: PptxMediaReadCache = new Map();
  const inheritedCache = new Map<string, Promise<InheritedParts>>();
  const presentationXml = await deck.office.xml("/ppt/presentation.xml");
  const canvas = slideCanvas(presentationXml.root);
  const themeFonts = await presentationThemeFonts(deck);
  const slideIds = slideIdentities(deck);
  const objectIds = objectIdentities(deck, slideIds);
  const slides = await Promise.all(deck.slides().map(async (slide, index) => {
    const root = slide.root();
    const transition = semanticNode(root, "transition");
    const modeledTransition = transition && transition.parent !== root ? undefined : readPptxTransition(root).transition;
    const timing = semanticNode(root, "timing");
    const id = slideIds.get(slide.partName)!;
    entries.push({ regionId: id, feature: "slide", class: "NATIVE", partName: slide.partName });
    if (transition) {
      const claim = {
        regionId: `${id}:transition`, feature: "native-transition", class: "PRESERVED" as const,
        partName: slide.partName, pathPattern: "transition", namespaceUri: PML_NAMESPACE, readOnly: true,
        ...(modeledTransition ? { scopeMode: "pptx-transition-remainder" as const } : {}),
        reason: modeledTransition ? "Native advance, sound and extension settings are preserved while the supported effect and duration remain editable." : "This native transition is preserved because its effect is not fully modeled.",
      };
      entries.push(claim);
    }
    if (timing) entries.push({ regionId: `${id}:animation`, feature: "animation", class: "PRESERVED", partName: slide.partName, pathPattern: "timing", namespaceUri: PML_NAMESPACE, readOnly: true });
    const context = await slideContext(deck, slide, canvas, inheritedCache);
    const notesPartName = notesPartNameFor(deck, slide.partName);
    const speakerNotes = notesPartName ? notesText((await deck.office.xml(notesPartName)).root) : "";
    const hidden = ["0", "false", "off"].includes(
      (root.getAttribute("show") ?? "").toLowerCase(),
    );
    return { id, index, title: shownSlideTitle(slide), ...slideBackground(slide, await inheritedParts(deck, slide.layoutPartName, inheritedCache), context.palette), ...(id === `${NATIVE_SLIDE}${slide.partName}` ? {} : { partName: slide.partName }), text: [...slide.text()], objects: await slideObjects(deck, slide.partName, root, objectIds, context, themeFonts, mediaCache), ...(slide.layoutPartName ? { layoutPartName: slide.layoutPartName } : {}), hasTransition: Boolean(transition), ...(modeledTransition ? { transition: modeledTransition } : {}), hasTiming: Boolean(timing), ...(hidden ? { hidden: true } : {}), speakerNotes, ...(notesPartName ? { notesPartName } : {}) };
  }));
  const partNames = deck.office.package.parts().map((part) => part.name);
  for (const [feature, pattern] of [["master", /\/slideMasters\//i], ["layout", /\/slideLayouts\//i], ["media", /\/media\//i], ["ole", /\/embeddings\//i], ["macro", /\/vbaProject\.bin$/i], ["smartArt", /\/diagrams\//i], ["chart", /\/charts\//i], ["notes", /\/notesSlides\//i], ["unknown-extension", /unknown|future|extension/i]] as const) {
    for (const [index, partName] of partNames.filter((name) => pattern.test(name)).entries())
      entries.push({ regionId: `pptx:feature:${feature}${index ? `:${partName}` : ""}`, feature, class: feature === "notes" ? "EQUIVALENT" : "PRESERVED", partName, ...(feature === "notes" ? {} : { readOnly: true }) });
  }
  const fidelityMap: LensFidelityMap = { version: 1, profile, entries };
  // A second pass, keyed the way the command registry keys its `touches`
  // declarations. The entries above are what the harness and the capability
  // report read; these are what decide whether a control in the bar is live, so
  // both have to exist and they have to agree.
  //
  // Every class here is one of the four the contract defines. There is no
  // UNSUPPORTED row: a fifth name would be dropped by every reader on the way
  // to the bar, so the reason would never be shown and the control would look
  // live. Speaker notes are EQUIVALENT for every conforming deck because an
  // absent notes page is created with its native master and relationships.
  const regionClasses: Array<[string, LensFidelityEntry["class"], string?]> = [
    ["slides", "NATIVE"],
    ["shapes", "NATIVE"],
    ["speakerNotes", "EQUIVALENT", "Speaker notes are written into native PowerPoint notes pages, creating the page and master when needed."],
    ["transitions", "NATIVE", "Supported native transitions are editable; unmodeled transitions are protected on their own slides."],
    ["animations", slides.some((slide) => slide.hasTiming) ? "PRESERVED" : "NATIVE", "PowerPoint animation timing is preserved exactly rather than approximated."],
    ["masters", partNames.some((name) => /\/slideMasters\//i.test(name)) ? "PRESERVED" : "NATIVE", "Slide masters are preserved exactly as PowerPoint saved them."],
    ["layouts", partNames.some((name) => /\/slideLayouts\//i.test(name)) ? "PRESERVED" : "NATIVE", "Slide layouts come from this file's own masters and are preserved."],
    ["media", partNames.some((name) => /\/media\//i.test(name)) ? "PRESERVED" : "NATIVE", "Media parts are copied through byte for byte."],
    ["images", "NATIVE", "Pictures keep their embedded bytes while crop and alt text edits write native DrawingML."],
    ["hyperlinks", "NATIVE", "External URLs and links to another slide are written as native PowerPoint relationships."],
    ["charts", "NATIVE", "Charts write native chart parts, caches, and embedded workbook values."],
    ["tables", "NATIVE", "Table cell text and formatting stay in the native DrawingML table."],
    ["ole", partNames.some((name) => /\/embeddings\//i.test(name)) ? "PRESERVED" : "NATIVE", "Embedded objects are preserved untouched."],
    ["smartArt", partNames.some((name) => /\/diagrams\//i.test(name)) ? "PRESERVED" : "NATIVE", "SmartArt diagrams are preserved untouched."],
    ["equations", "PRESERVED", "Equations already in the file are preserved; Spectra does not author new ones."],
  ];
  for (const [feature, cls, reason] of regionClasses) {
    entries.push({ regionId: `pptx:region:${feature}`, feature, class: cls, ...(cls === "PRESERVED" ? { readOnly: true } : {}), ...(reason && cls !== "NATIVE" ? { reason } : {}) });
  }
  const newSlide = await newSlideOf(deck, canvas, inheritedCache, themeFonts);
  const projection = pptxProjectionSchema.parse({ slides, nativeBinding: { version: 1, reading: PPTX_READING, ...(newSlide ? { newSlide } : {}), format: deck.office.format.extension as PptxProjection["nativeBinding"]["format"], profile, macroEnabled: deck.office.format.macroEnabled, semanticDigest: "0".repeat(64), canvasWidthEmu: canvas.width, canvasHeightEmu: canvas.height, ...(themeFonts ? { themeFonts } : {}) } });
  projection.nativeBinding.semanticDigest = await pptxProjectionSemanticDigest(projection);
  return { projection, fidelityMap };
}

function slideFor(deck: Presentation, slideId: string) {
  const ids = slideIdentities(deck);
  const slides = deck.slides();
  const slide = slides.find((candidate) => ids.get(candidate.partName) === slideId) ?? slides.find((candidate) => `${NATIVE_SLIDE}${candidate.partName}` === slideId);
  if (!slide) throw new PptxLensError("PPTX_SLIDE_MISSING", "The target PowerPoint slide no longer exists.");
  return slide;
}

const NOTES_SLIDE_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide";
const NOTES_MASTER_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster";
const SLIDE_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide";
const HYPERLINK_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const THEME_RELATIONSHIP = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme";
const OFFICE_RELATIONSHIPS_NAMESPACE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NOTES_SLIDE_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml";
const NOTES_MASTER_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml";

function hyperlinkClick(owner: XmlElement) {
  return owner.elements().find((node) =>
    node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "hlinkClick",
  );
}

function hyperlinkFor(
  deck: Presentation,
  slidePartName: string,
  owner: XmlElement | undefined,
): PresentationHyperlink | undefined {
  const click = owner && hyperlinkClick(owner);
  const relationshipId = click?.getAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id");
  const slidePart = deck.office.package.getPart(slidePartName);
  const relationship = relationshipId && slidePart?.relationships().byId(relationshipId);
  if (!relationship) return undefined;
  if (relationship.type === HYPERLINK_RELATIONSHIP && relationship.targetMode === "External")
    return { kind: "external", url: relationship.target };
  if (relationship.type === SLIDE_RELATIONSHIP && relationship.targetMode !== "External") {
    const target = deck.office.package.relatedPart(slidePart ?? null, relationship.id);
    return target ? { kind: "slide", slideId: slideIdentities(deck).get(target.name) ?? `${NATIVE_SLIDE}${target.name}` } : undefined;
  }
  return undefined;
}

function externalHyperlink(value: PresentationHyperlink) {
  if (value.kind !== "external") return undefined;
  if (!/^(?:https?:|mailto:)/i.test(value.url))
    throw new PptxLensError("PPTX_HYPERLINK_INVALID", "PowerPoint external links must use http(s) or mailto URLs.");
  return value.url;
}

function setHyperlink(
  deck: Presentation,
  slidePartName: string,
  owner: XmlElement,
  value: PresentationHyperlink | null | undefined,
) {
  const slidePart = deck.office.package.getPart(slidePartName);
  if (!slidePart) throw new PptxLensError("PPTX_SLIDE_MISSING", "The slide owning this link no longer exists.");
  const old = hyperlinkClick(owner);
  if (old) owner.removeChild(old);
  if (value) {
    const click = new XmlElement("hlinkClick", "a");
    let relationship = value.kind === "external"
      ? slidePart.relationships().all().find((candidate) =>
          candidate.type === HYPERLINK_RELATIONSHIP &&
          candidate.targetMode === "External" &&
          candidate.target === externalHyperlink(value),
        )
      : (() => {
          const target = slideFor(deck, value.slideId);
          return slidePart.relationships().all().find((candidate) => {
            if (candidate.type !== SLIDE_RELATIONSHIP || candidate.targetMode === "External") return false;
            return deck.office.package.relatedPart(slidePart, candidate.id)?.name === target.partName;
          });
        })();
    if (!relationship) {
      relationship = value.kind === "external"
        ? slidePart.relationships().add({
            type: HYPERLINK_RELATIONSHIP,
            target: externalHyperlink(value)!,
            targetMode: "External",
          })
        : slidePart.relationships().add({
            type: SLIDE_RELATIONSHIP,
            target: relativePartTarget(slidePart.name, slideFor(deck, value.slideId).partName),
          });
    }
    click.setAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id", relationship.id);
    if (value.kind === "slide") click.setAttribute("action", "ppaction://hlinksldjump");
    insertInSchemaOrder(owner, click);
  }
}

function cleanupSlideHyperlinkRelationships(deck: Presentation, slidePartName: string, root: XmlElement) {
  const slidePart = deck.office.package.getPart(slidePartName);
  if (!slidePart) return;
  const used = new Set(
    descendants(root)
      .filter((node) => node.localName === "hlinkClick")
      .map((node) => node.getAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id"))
      .filter((id): id is string => Boolean(id)),
  );
  for (const relation of slidePart.relationships().all()) {
    if ((relation.type === HYPERLINK_RELATIONSHIP || relation.type === SLIDE_RELATIONSHIP) && !used.has(relation.id))
      slidePart.relationships().remove(relation.id);
  }
}

/**
 * The notes page a slide points at, resolved through its own relationship
 * rather than guessed from the slide number: PowerPoint numbers notes parts
 * independently, so `slide7.xml` does not always mean `notesSlide7.xml`.
 */
function notesPartNameFor(deck: Presentation, slidePartName: string) {
  const part = deck.office.package.getPart(slidePartName);
  const relationship = part?.relationships().byType(NOTES_SLIDE_RELATIONSHIP)[0];
  if (!relationship || relationship.targetMode === "External") return undefined;
  return resolveRelationshipTarget(slidePartName, relationship.target);
}

/** The body placeholder of a notes page, which is where the speaking goes. */
function notesBody(root: XmlElement) {
  return descendants(root).find((node) =>
    node.namespaceUri() === PML_NAMESPACE &&
    node.localName === "sp" &&
    descendants(node).some((child) => child.namespaceUri() === PML_NAMESPACE && child.localName === "ph" && (child.getAttribute("type") ?? "body") === "body"));
}

function notesText(root: XmlElement) {
  const body = notesBody(root);
  if (!body) return "";
  const txBody = firstDescendant(body, PML_NAMESPACE, "txBody");
  if (!txBody) return "";
  return txBody.elements()
    .filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "p")
    .map((paragraph) => textNodes(paragraph).map((node) => node.text()).join(""))
    .join("\n")
    .trim();
}

/**
 * Writes speaker notes into the notes page, one DrawingML paragraph per line,
 * reusing the run properties PowerPoint already had so the notes keep the type
 * they were written in. Only the notes part is touched.
 */
function setNotesText(root: XmlElement, text: string) {
  const body = notesBody(root);
  if (!body) throw new PptxLensError("PPTX_NOTES_BODY_MISSING", "This slide's notes page has no body placeholder to write into.");
  const txBody = firstDescendant(body, PML_NAMESPACE, "txBody");
  if (!txBody) throw new PptxLensError("PPTX_NOTES_BODY_MISSING", "This slide's notes page has no notes text body.");
  const existing = txBody.elements().filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "p");
  const templateRun = existing.length ? firstDescendant(existing[0]!, DRAWINGML_NAMESPACE, "r") : undefined;
  const templateProps = templateRun ? firstDescendant(templateRun, DRAWINGML_NAMESPACE, "rPr") : undefined;
  const templateParagraphProps = existing.length ? firstDescendant(existing[0]!, DRAWINGML_NAMESPACE, "pPr") : undefined;
  existing.forEach((paragraph) => txBody.removeChild(paragraph));
  for (const line of text.split(/\r?\n/)) {
    const p = new XmlElement("p", "a");
    if (templateParagraphProps) p.appendChild(templateParagraphProps.clone());
    const r = new XmlElement("r", "a");
    r.appendChild(templateProps ? templateProps.clone() : new XmlElement("rPr", "a"));
    const t = new XmlElement("t", "a");
    t.appendChild(new XmlText(line));
    r.appendChild(t);
    p.appendChild(r);
    txBody.appendChild(p);
  }
}

const MINIMAL_NOTES_SLIDE = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder 1"/><p:cNvSpPr txBox="1"/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;

const MINIMAL_NOTES_MASTER = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld name=""><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr><p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes Placeholder 1"/><p:cNvSpPr txBox="1"/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMap accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" bg1="lt1" bg2="lt2" folHlink="folHlink" hlink="hlink" tx1="dk1" tx2="dk2"/><p:hf hdr="1" ftr="1" dt="1" sldNum="1"/><p:notesStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"/></a:lvl1pPr></p:notesStyle></p:notesMaster>`;

function relativePartTarget(sourcePartName: string, targetPartName: string) {
  const source = sourcePartName.replace(/^\//, "").split("/");
  source.pop();
  const target = targetPartName.replace(/^\//, "").split("/");
  while (source.length && target.length && source[0] === target[0]) {
    source.shift();
    target.shift();
  }
  return `${"../".repeat(source.length)}${target.join("/")}`;
}

function relationshipsPartName(partName: string) {
  const separator = partName.lastIndexOf("/");
  return `${partName.slice(0, separator)}/_rels/${partName.slice(separator + 1)}.rels`;
}

function nextPartName(deck: Presentation, folder: string, stem: string) {
  const used = new Set(deck.office.package.parts().map((part) => part.name.toLocaleLowerCase()));
  let index = 1;
  while (used.has(`${folder}/${stem}${index}.xml`.toLocaleLowerCase())) index += 1;
  return `${folder}/${stem}${index}.xml`;
}

const PRESENTATION_CHILD_ORDER = [
  "sldMasterIdLst", "notesMasterIdLst", "handoutMasterIdLst", "sldIdLst", "sldSz",
  "notesSz", "smartTags", "embeddedFontLst", "custShowLst", "photoAlbum", "custDataLst",
  "kinsoku", "defaultTextStyle", "modifyVerifier", "extLst",
];

function insertPresentationChild(root: XmlElement, child: XmlElement) {
  const wanted = PRESENTATION_CHILD_ORDER.indexOf(child.localName);
  const reference = root.elements().find((candidate) => {
    const index = PRESENTATION_CHILD_ORDER.indexOf(candidate.localName);
    return index >= 0 && index > wanted;
  });
  root.insertBefore(child, reference ?? null);
}

async function ensureNotesMaster(deck: Presentation) {
  const pkg = deck.office.package;
  const presentationPart = pkg.getPart("/ppt/presentation.xml");
  if (!presentationPart)
    throw new PptxLensError("PPTX_PRESENTATION_PART_MISSING", "This deck has no presentation part to own speaker notes.");
  let relationship = presentationPart.relationships().byType(NOTES_MASTER_RELATIONSHIP)
    .find((candidate) => candidate.targetMode === "Internal");
  let masterPart = relationship ? pkg.relatedPart(presentationPart, relationship.id) : undefined;
  masterPart ??= pkg.parts().find((part) => /\/ppt\/notesMasters\/notesMaster\d+\.xml$/i.test(part.name));
  if (!masterPart) {
    const name = nextPartName(deck, "/ppt/notesMasters", "notesMaster");
    masterPart = pkg.addPart(name, NOTES_MASTER_CONTENT_TYPE, new TextEncoder().encode(MINIMAL_NOTES_MASTER));
  }
  if (!relationship || pkg.relatedPart(presentationPart, relationship.id)?.name !== masterPart.name) {
    relationship = presentationPart.relationships().add({
      type: NOTES_MASTER_RELATIONSHIP,
      target: relativePartTarget(presentationPart.name, masterPart.name),
    });
  }
  const presentation = await deck.office.xml(presentationPart.name);
  let presentationChanged = false;
  let list = firstDescendant(presentation.root, PML_NAMESPACE, "notesMasterIdLst");
  if (!list) {
    list = new XmlElement("notesMasterIdLst", presentation.root.lookupPrefix(PML_NAMESPACE) ?? null);
    insertPresentationChild(presentation.root, list);
    presentationChanged = true;
  }
  const existingIds = list.elements().filter((element) => element.namespaceUri() === PML_NAMESPACE && element.localName === "notesMasterId");
  if (!existingIds.some((element) => element.getAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id") === relationship.id)) {
    if (existingIds.length)
      throw new PptxLensError("PPTX_NOTES_MASTER_AMBIGUOUS", "This deck has an unresolved notes-master reference, so Spectra will not add a competing one.");
    const id = new XmlElement("notesMasterId", presentation.root.lookupPrefix(PML_NAMESPACE) ?? null);
    id.setAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id", relationship.id);
    list.appendChild(id);
    presentationChanged = true;
  }
  if (!firstDescendant(presentation.root, PML_NAMESPACE, "notesSz")) {
    const size = new XmlElement("notesSz", presentation.root.lookupPrefix(PML_NAMESPACE) ?? null);
    size.setAttribute("cx", "6858000");
    size.setAttribute("cy", "9144000");
    insertPresentationChild(presentation.root, size);
    presentationChanged = true;
  }
  if (presentationChanged) deck.office.markDirty(presentationPart.name);
  if (!masterPart.relationships().byType(THEME_RELATIONSHIP).length) {
    const theme = pkg.parts().find((part) => /\/ppt\/theme\/theme\d+\.xml$/i.test(part.name));
    if (!theme)
      throw new PptxLensError("PPTX_THEME_MISSING", "This deck has no theme for a native notes master.");
    masterPart.relationships().add({
      type: THEME_RELATIONSHIP,
      target: relativePartTarget(masterPart.name, theme.name),
    });
  }
  return masterPart;
}

async function ensureNotesPage(deck: Presentation, slidePartName: string) {
  const existing = notesPartNameFor(deck, slidePartName);
  if (existing) return existing;
  const pkg = deck.office.package;
  const slidePart = pkg.getPart(slidePartName);
  if (!slidePart)
    throw new PptxLensError("PPTX_SLIDE_MISSING", "The slide being annotated no longer exists.");
  const masterPart = await ensureNotesMaster(deck);
  const template = pkg.parts().find((part) => /\/ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(part.name));
  const notesName = nextPartName(deck, "/ppt/notesSlides", "notesSlide");
  const notesPart = pkg.addPart(
    notesName,
    NOTES_SLIDE_CONTENT_TYPE,
    template ? await template.read() : new TextEncoder().encode(MINIMAL_NOTES_SLIDE),
  );
  notesPart.relationships().add({
    type: NOTES_MASTER_RELATIONSHIP,
    target: relativePartTarget(notesPart.name, masterPart.name),
  });
  notesPart.relationships().add({
    type: SLIDE_RELATIONSHIP,
    target: relativePartTarget(notesPart.name, slidePart.name),
  });
  slidePart.relationships().add({
    type: NOTES_SLIDE_RELATIONSHIP,
    target: relativePartTarget(slidePart.name, notesPart.name),
  });
  return notesPart.name;
}

/** A shape by PowerPoint's number for it, or by the page's id for one the page made. */
export function shapeIn(root: XmlElement, id: string) {
  const shapes = descendants(root).filter((node) => node.namespaceUri() === PML_NAMESPACE && SCENE_ELEMENTS.includes(node.localName));
  return shapes.find((node) => shapeId(node) === id) ?? shapes.find((node) => (readObjectMark(node)?.id ?? pptxImageObjectId(node)) === id);
}

/** PowerPoint's own alt text lives on `p:cNvPr/@descr`, so that is what moves. */
function setAltText(shape: XmlElement, text: string) {
  const cNvPr = firstDescendant(shape, PML_NAMESPACE, "cNvPr");
  if (!cNvPr) throw new PptxLensError("PPTX_SHAPE_PROPS_MISSING", "This shape has no non-visual properties to describe.");
  if (text.trim()) cNvPr.setAttribute("descr", text.trim().slice(0, 500));
  else cNvPr.removeAttribute("descr");
}

/**
 * Moves and resizes a shape by writing its own `a:xfrm`, in EMU, on the shape
 * rather than anywhere shared. A placeholder that inherited its geometry from a
 * layout gets an explicit `a:xfrm` the first time it is moved, which is exactly
 * what PowerPoint itself writes in that case.
 */
function setShapeGeometry(shape: XmlElement, geometry: { x: number; y: number; width: number; height: number; rotation: number; course?: LineCourse }, canvas = { width: 12192000, height: 6858000 }) {
  // The shape's own transform only: a group's first descendant transform is a
  // child's, and moving the group must never move one member instead.
  const container = shape.localName === "graphicFrame"
    ? shape
    : child(shape, PML_NAMESPACE, shape.localName === "grpSp" ? "grpSpPr" : "spPr");
  if (!container) throw new PptxLensError("PPTX_SHAPE_PROPS_MISSING", "This shape has no properties element to hold its position.");
  let xfrm = ownXfrm(shape);
  if (!xfrm) {
    if (shape.localName === "graphicFrame") {
      xfrm = new XmlElement("xfrm", "p");
      container.insertBefore(xfrm, child(shape, DRAWINGML_NAMESPACE, "graphic") ?? null);
    } else {
      xfrm = new XmlElement("xfrm", "a");
      container.insertBefore(xfrm, container.elements()[0] ?? null);
    }
  }
  let off = child(xfrm, DRAWINGML_NAMESPACE, "off");
  if (!off) { off = new XmlElement("off", "a"); xfrm.insertBefore(off, xfrm.elements()[0] ?? null); }
  let ext = child(xfrm, DRAWINGML_NAMESPACE, "ext");
  if (!ext) { ext = new XmlElement("ext", "a"); xfrm.insertBefore(ext, off ? xfrm.elements()[xfrm.elements().indexOf(off) + 1] ?? null : null); }
  // Geometry arrives in slide space; a grouped shape stores it in its
  // group's child space, so it goes back through every enclosing group.
  const affine = slideAffine(shape);
  const canvasHeight = (canvas.height / canvas.width) * 1000;
  const x = (geometry.x / 1000) * canvas.width;
  const y = (geometry.y / canvasHeight) * canvas.height;
  off.setAttribute("x", String(Math.round((x - affine.tx) / affine.sx)));
  off.setAttribute("y", String(Math.round((y - affine.ty) / affine.sy)));
  // The page shows nothing thinner than a line's frame, so that it can be
  // pressed: what is thinner in the file stays so, or a level line would tilt.
  const thin = (LINE_FRAME / 1000) * canvas.width, { course } = geometry;
  const side = (name: "cx" | "cy", size: number, scale: number, flat: boolean) => {
    const held = ext!.getAttribute(name) === undefined ? NaN : emu(ext!.getAttribute(name));
    if (flat) return 0;
    return !course && size <= thin && held * scale < thin ? held : Math.max(1, Math.round(size / scale));
  };
  const wide = side("cx", (geometry.width / 1000) * canvas.width, affine.sx, course?.straight === "vertical");
  const high = side("cy", (geometry.height / canvasHeight) * canvas.height, affine.sy, course?.straight === "horizontal");
  if (course) for (const flip of ["flipH", "flipV"] as const) {
    if (course[flip]) xfrm.setAttribute(flip, "1");
    else xfrm.removeAttribute(flip);
  }
  // PowerPoint draws a table by its rows and columns, whatever its frame says.
  const table = shape.localName === "graphicFrame" ? firstDescendant(shape, DRAWINGML_NAMESPACE, "tbl") : undefined;
  if (table) {
    stretch(drawingParts(child(table, DRAWINGML_NAMESPACE, "tblGrid"), "gridCol"), "w", wide / emu(ext.getAttribute("cx")));
    stretch(drawingParts(table, "tr"), "h", high / emu(ext.getAttribute("cy")));
  }
  ext.setAttribute("cx", String(wide));
  ext.setAttribute("cy", String(high));
  const rotation = Math.round(geometry.rotation * 60000);
  if (rotation) xfrm.setAttribute("rot", String(rotation));
  else xfrm.removeAttribute("rot");
}

/**
 * Put the deck in a given order by moving `p:sldId` entries inside
 * `p:sldIdLst`. Reordering is a presentation-level fact, so only
 * presentation.xml is touched: every slide part, with its transition, its
 * timing and its media, is still raw-copied at save.
 */
async function reorderSlides(deck: Presentation, partNames: string[]) {
  const refs = new Map(deck._slideRefs().map((ref) => [ref.partName, ref.el]));
  const wanted = partNames.map((partName) => refs.get(partName)).filter((element): element is XmlElement => Boolean(element));
  if (wanted.length !== refs.size) throw new PptxLensError("PPTX_REORDER_INCOMPLETE", "A slide order has to name every slide in the deck exactly once.");
  const presentation = await deck.office.xml("/ppt/presentation.xml");
  const list = firstDescendant(presentation.root, PML_NAMESPACE, "sldIdLst");
  if (!list) throw new PptxLensError("PPTX_SLDIDLST_MISSING", "This file has no slide list, so its order cannot be changed.");
  const current = list.elements().filter((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "sldId");
  if (current.length === wanted.length && current.every((node, index) => node === wanted[index])) return;
  for (const node of current) list.removeChild(node);
  for (const node of wanted) list.appendChild(node);
  deck.office.markDirty("/ppt/presentation.xml");
}

/**
 * Add a slide on an existing layout of this file. The layout is chosen from the
 * deck's own `layouts()` — Spectra never writes a new master or layout, which is
 * why masters stay preserved even when the deck grows.
 */
function addNativeSlide(deck: Presentation, layoutPartName: string | undefined, title: string | undefined, text: string[] | undefined, objects?: PresentationObject[]) {
  if (objects?.some((object) => object.type !== "text"))
    throw new PptxLensError(
      "PPTX_ADD_SLIDE_OBJECT_UNSUPPORTED",
      "This native slide writer can add text objects only. Remove unsupported objects from the request or add them with a supported slide operation.",
    );
  const layouts = deck.layouts();
  const layoutIndex = layoutPartName ? layouts.indexOf(layoutPartName) : -1;
  const slide = deck.addSlide(layoutIndex >= 0 ? { layoutPartName } : layouts.length ? { layoutIndex: 0 } : {});
  if (title) {
    // A layout without a title placeholder is a real layout, so a missing title
    // becomes a text box rather than an error a person cannot act on.
    try {
      slide.setTitle(title);
    } catch {
      addTextBox(slide.root(), title);
      deck.office.markDirty(slide.partName);
    }
  }
  const addedText = new Set((text ?? []).map((line) => line.trim()).filter(Boolean));
  for (const line of text ?? []) if (line.trim()) { addTextBox(slide.root(), line); deck.office.markDirty(slide.partName); }
  for (const object of objects ?? []) {
    if (object.type !== "text") continue;
    const value = presentationObjectText(object);
    if (typeof value === "string" && value.trim() && value.trim() !== title?.trim() && !addedText.has(value.trim())) {
      const added = addTextBox(slide.root(), value);
      const paragraphs = object.content && typeof object.content === "object" ? (object.content as { paragraphs?: PresentationParagraph[] }).paragraphs : undefined;
      if (paragraphs?.length) setRichText({ deck, slidePartName: slide.partName, looks: {}, resolveSlideId: (id) => id }, added, paragraphs);
      const objectLink = normalizePresentationHyperlink(object.hyperlink);
      if (objectLink) {
        const owner = firstDescendant(added, PML_NAMESPACE, "cNvPr");
        if (owner) setHyperlink(deck, slide.partName, owner, objectLink);
      }
      addedText.add(value.trim());
      deck.office.markDirty(slide.partName);
    }
  }
  return slide;
}

/**
 * An empty slide for the page's own objects to be drawn on. After a title
 * slide it takes the look of the slides that follow one.
 */
async function addBlankSlide(deck: Presentation, layoutPartName: string | undefined) {
  const layouts = deck.layouts();
  const kinds = await Promise.all(layouts.map(async (name) => (await deck.office.xml(name)).root.getAttribute("type") ?? ""));
  const near = layoutPartName ? layouts.indexOf(layoutPartName) : -1;
  const plain = ["titleOnly", "obj", "blank"].map((kind) => kinds.indexOf(kind)).find((index) => index >= 0);
  const index = near >= 0 && !["title", "secHead"].includes(kinds[near]!) ? near : plain ?? Math.max(0, near);
  const slide = deck.addSlide(layouts.length ? { layoutPartName: layouts[index]! } : {});
  const tree = shapeTree(slide.root());
  for (const node of tree.elements()) if (SCENE_ELEMENTS.includes(node.localName)) tree.removeChild(node);
  deck.office.markDirty(slide.partName);
  return slide;
}

function shapeTree(root: XmlElement) {
  const tree = descendants(root).find((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "spTree");
  if (!tree) throw new PptxLensError("PPTX_SHAPE_TREE_MISSING", "The slide has no editable shape tree.");
  return tree;
}

function nextShapeId(root: XmlElement) {
  return Math.max(1, ...descendants(root).filter((node) => node.localName === "cNvPr").map((node) => emu(node.getAttribute("id")))) + 1;
}

async function removeHyperlinksToSlide(deck: Presentation, targetPartName: string) {
  for (const slide of deck.slides()) {
    if (slide.partName === targetPartName) continue;
    const slidePart = deck.office.package.getPart(slide.partName);
    if (!slidePart) continue;
    const root = (await deck.office.xml(slide.partName)).root;
    let changed = false;
    for (const click of descendants(root).filter((node) =>
      node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "hlinkClick",
    )) {
      const relationshipId = click.getAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id");
      const relationship = relationshipId && slidePart.relationships().byId(relationshipId);
      if (
        !relationship ||
        relationship.type !== SLIDE_RELATIONSHIP ||
        relationship.targetMode === "External" ||
        deck.office.package.relatedPart(slidePart, relationship.id)?.name !== targetPartName
      )
        continue;
      click.parent?.removeChild(click);
      changed = true;
    }
    if (!changed) continue;
    const stillUsed = new Set(
      descendants(root)
        .filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "hlinkClick")
        .map((node) => node.getAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id"))
        .filter((id): id is string => Boolean(id)),
    );
    for (const relationship of slidePart.relationships().all())
      if (
        relationship.type === SLIDE_RELATIONSHIP &&
        relationship.targetMode !== "External" &&
        deck.office.package.relatedPart(slidePart, relationship.id)?.name === targetPartName &&
        !stillUsed.has(relationship.id)
      )
        slidePart.relationships().remove(relationship.id);
    deck.office.markDirty(slide.partName);
  }
}

function replaceNodeText(node: XmlElement, text: string) { node._children.slice().forEach((child) => node.removeChild(child)); node.appendChild(new XmlText(text)); }
function addTextBox(root: XmlElement, text: string) {
  const spTree = descendants(root).find((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "spTree");
  if (!spTree) throw new PptxLensError("PPTX_SHAPE_TREE_MISSING", "The slide has no editable shape tree.");
  const ids = descendants(spTree).filter((node) => node.localName === "cNvPr").map((node) => Number(node.getAttribute("id") ?? 0));
  const id = Math.max(1, ...ids) + 1;
  const sp = new XmlElement("sp", "p");
  const nvSpPr = new XmlElement("nvSpPr", "p"); const cNvPr = new XmlElement("cNvPr", "p"); cNvPr.setAttribute("id", String(id)); cNvPr.setAttribute("name", `Spectra Text ${id}`); nvSpPr.appendChild(cNvPr); nvSpPr.appendChild(new XmlElement("cNvSpPr", "p")); nvSpPr.appendChild(new XmlElement("nvPr", "p"));
  const spPr = new XmlElement("spPr", "p"); const xfrm = new XmlElement("xfrm", "a"); const off = new XmlElement("off", "a"); off.setAttribute("x", "914400"); off.setAttribute("y", "4572000"); const ext = new XmlElement("ext", "a"); ext.setAttribute("cx", "7315200"); ext.setAttribute("cy", "685800"); xfrm.appendChild(off); xfrm.appendChild(ext); spPr.appendChild(xfrm); const geom = new XmlElement("prstGeom", "a"); geom.setAttribute("prst", "rect"); geom.appendChild(new XmlElement("avLst", "a")); spPr.appendChild(geom); sp.appendChild(nvSpPr); sp.appendChild(spPr);
  const txBody = new XmlElement("txBody", "p"); txBody.appendChild(new XmlElement("bodyPr", "a")); txBody.appendChild(new XmlElement("lstStyle", "a")); const p = new XmlElement("p", "a"); const r = new XmlElement("r", "a"); r.appendChild(new XmlElement("rPr", "a")); const t = new XmlElement("t", "a"); t.appendChild(new XmlText(text)); r.appendChild(t); p.appendChild(r); p.appendChild(new XmlElement("endParaRPr", "a")); txBody.appendChild(p); sp.appendChild(txBody); insertInSchemaOrder(spTree, sp);
  return sp;
}

function replaceShapeText(shape: XmlElement, value: string) {
  const txBody = descendants(shape).find((node) => [PML_NAMESPACE, DRAWINGML_NAMESPACE].includes(node.namespaceUri() ?? "") && node.localName === "txBody");
  if (!txBody) throw new PptxLensError("PPTX_TEXT_MISSING", "The target PowerPoint object has no text body.");
  const paragraphs = txBody.elements().filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "p");
  const lines = value.split(/\r?\n/);
  if (paragraphs.length === lines.length && paragraphs.length > 0) {
    paragraphs.forEach((paragraph, index) => {
      const textNodesInParagraph = textNodes(paragraph);
      if (textNodesInParagraph.length) {
        replaceNodeText(textNodesInParagraph[0]!, lines[index] ?? "");
        const redundantRuns = new Set<XmlElement>();
        textNodesInParagraph.slice(1).forEach((node) => {
          const parent = node.parent;
          if (parent?.localName === "r" && parent.parent === paragraph) redundantRuns.add(parent);
          else if (parent) parent.removeChild(node);
        });
        redundantRuns.forEach((run) => run.parent?.removeChild(run));
      } else {
        const run = new XmlElement("r", "a");
        run.appendChild(wordsLikeEnd(paragraph));
        const textNode = new XmlElement("t", "a");
        textNode.appendChild(new XmlText(lines[index] ?? ""));
        run.appendChild(textNode);
        paragraph.insertBefore(run, paragraph.elements().find((node) => node.localName !== "pPr") ?? null);
      }
    });
    return;
  }
  paragraphs.forEach((paragraph) => txBody.removeChild(paragraph));
  const template = paragraphs[0];
  const templateParagraphProps = template?.elements().find((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "pPr");
  const templateRun = template ? descendants(template).find((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "r") : undefined;
  const templateRunProps = templateRun ? child(templateRun, DRAWINGML_NAMESPACE, "rPr") : undefined;
  for (const line of lines) {
    const paragraph = new XmlElement("p", "a");
    if (templateParagraphProps) paragraph.appendChild(templateParagraphProps.clone());
    const run = new XmlElement("r", "a");
    run.appendChild(templateRunProps?.clone() ?? new XmlElement("rPr", "a"));
    const textNode = new XmlElement("t", "a");
    textNode.appendChild(new XmlText(line));
    run.appendChild(textNode);
    paragraph.appendChild(run);
    paragraph.appendChild(new XmlElement("endParaRPr", "a"));
    txBody.appendChild(paragraph);
  }
}

function moveShapeToOrder(root: XmlElement, shapeIdValue: string, order: number) {
  const tree = descendants(root).find((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "spTree");
  const shape = tree?.elements().find((node) => SCENE_ELEMENTS.includes(node.localName) && shapeId(node) === shapeIdValue);
  if (!tree || !shape) return;
  // `order` is the shape's final index. Resolve it among the other shapes so a
  // later target lands after the shape currently holding that index.
  const others = tree.elements().filter((node) => node !== shape && SCENE_ELEMENTS.includes(node.localName));
  const bounded = Math.max(0, Math.min(others.length, order));
  tree.removeChild(shape);
  // After the last shape, stay before any trailing spTree extension element.
  const siblings = tree.elements();
  const last = others[others.length - 1];
  const reference = others[bounded] ?? (last ? siblings[siblings.indexOf(last) + 1] : undefined) ?? null;
  tree.insertBefore(shape, reference);
}

/** Carries a frame from a group's own space into the space around it. */
function placeThrough(shape: XmlElement, affine: Affine) {
  const xfrm = ownXfrm(shape);
  const off = xfrm ? child(xfrm, DRAWINGML_NAMESPACE, "off") : undefined;
  const ext = xfrm ? child(xfrm, DRAWINGML_NAMESPACE, "ext") : undefined;
  if (off) {
    off.setAttribute("x", String(Math.round(affine.tx + emu(off.getAttribute("x")) * affine.sx)));
    off.setAttribute("y", String(Math.round(affine.ty + emu(off.getAttribute("y")) * affine.sy)));
  }
  if (ext) {
    ext.setAttribute("cx", String(Math.max(1, Math.round(emu(ext.getAttribute("cx")) * affine.sx))));
    ext.setAttribute("cy", String(Math.max(1, Math.round(emu(ext.getAttribute("cy")) * affine.sy))));
  }
}

/** Takes a shape out of the slide, or out of the group it was in, at the size and place it is drawn. */
function liftOut(shape: XmlElement) {
  if (shape.parent?.localName === "grpSp") placeThrough(shape, slideAffine(shape));
  shape.parent?.removeChild(shape);
}

/** Says which of the page's objects a drawing is; without a name, it goes by its number again. */
function nameObject(shape: XmlElement, id: string | undefined) {
  const mark = readObjectMark(shape);
  if (id || mark) writeObjectMark(shape, { ...mark, id });
  if (id) renamePptxImage(shape, id);
}

/** Puts a slide's drawings, inside each group too, in the order the page draws them. Anything the page doesn't know keeps its place. */
function orderObjects(root: XmlElement, ids: readonly string[]) {
  const ranks = new Map(ids.flatMap((id, index) => { const node = shapeIn(root, id); return node ? [[node, index] as const] : []; }));
  const containers = [shapeTree(root), ...descendants(root).filter((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "grpSp")];
  for (const container of containers) {
    const nodes = container.elements().filter((node) => node.namespaceUri() === PML_NAMESPACE && SCENE_ELEMENTS.includes(node.localName));
    const known = nodes.filter((node) => ranks.has(node));
    const sorted = [...known].sort((left, right) => ranks.get(left)! - ranks.get(right)!);
    if (sorted.every((node, index) => node === known[index])) continue;
    const places = known.map((node) => { const place = new XmlElement("place", "p"); container.insertBefore(place, node); return place; });
    for (const node of known) container.removeChild(node);
    places.forEach((place, index) => { container.insertBefore(sorted[index]!, place); container.removeChild(place); });
  }
}

function removeShape(root: XmlElement, shapeIdValue: string) {
  const shape = shapeIn(root, shapeIdValue);
  if (!shape || !shape.parent) throw new PptxLensError("PPTX_SHAPE_MISSING", "The object being deleted no longer exists on this slide.");
  if (shape.localName === "grpSp") {
    // The editor's delete and ungroup affordances both remove the group node
    // while keeping its members. Moving the native children out first gives
    // those two actions the same semantics in PowerPoint and in Spectra, and
    // each lands where it was drawn.
    for (const node of shape.elements().filter((candidate) => SCENE_ELEMENTS.includes(candidate.localName))) {
      const affine = groupAffine(shape);
      placeThrough(node, affine);
      shape.removeChild(node);
      shape.parent.insertBefore(node, shape);
    }
  }
  shape.parent.removeChild(shape);
}

const LOCKS: Record<string, [holder: string, element: string]> = {
  sp: ["cNvSpPr", "spLocks"], cxnSp: ["cNvCxnSpPr", "cxnSpLocks"], pic: ["cNvPicPr", "picLocks"], graphicFrame: ["cNvGraphicFramePr", "graphicFrameLocks"], grpSp: ["cNvGrpSpPr", "grpSpLocks"],
};
/** The marks PowerPoint's own Lock leaves on an object. */
function objectLocks(shape: XmlElement) {
  const [holder, element] = LOCKS[shape.localName] ?? [];
  const owner = holder && firstDescendant(shape, PML_NAMESPACE, holder);
  return owner ? { owner, element: element!, locks: child(owner, DRAWINGML_NAMESPACE, element!) } : undefined;
}

function isLocked(shape: XmlElement) {
  return ["1", "true"].includes(objectLocks(shape)?.locks?.getAttribute("noMove") ?? "");
}

function setObjectLocked(shape: XmlElement, locked: boolean) {
  const held = objectLocks(shape);
  if (!held || (!locked && !held.locks)) return;
  const locks = held.locks ?? ensureChild(held.owner, DRAWINGML_NAMESPACE, "a", held.element);
  for (const name of ["noMove", "noResize"]) {
    if (locked) locks.setAttribute(name, "1");
    else locks.removeAttribute(name);
  }
  if (!locks.attributes.length && !locks.elements().length) held.owner.removeChild(locks);
}

function setObjectHidden(shape: XmlElement, hidden: boolean) {
  const properties = firstDescendant(shape, PML_NAMESPACE, "cNvPr");
  if (!properties) throw new PptxLensError("PPTX_SHAPE_PROPS_MISSING", "This PowerPoint object has no visibility properties.");
  if (hidden) properties.setAttribute("hidden", "1");
  else properties.removeAttribute("hidden");
}

function addNativeGroup(root: XmlElement, operation: {
  groupId?: string;
  childShapeIds: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  readingOrder?: number;
}, canvas = { width: 12192000, height: 6858000 }) {
  const tree = descendants(root).find((node) => node.namespaceUri() === PML_NAMESPACE && node.localName === "spTree");
  if (!tree) throw new PptxLensError("PPTX_SHAPE_TREE_MISSING", "The slide has no editable shape tree.");
  const children = operation.childShapeIds.map((id) => shapeIn(root, id));
  if (children.some((node) => !node)) throw new PptxLensError("PPTX_SHAPE_MISSING", "A grouped PowerPoint object no longer exists on this slide.");
  const ids = descendants(tree).filter((node) => node.localName === "cNvPr").map((node) => Number(node.getAttribute("id") ?? 0));
  const id = Math.max(1, ...ids) + 1;
  const group = new XmlElement("grpSp", "p");
  const nv = new XmlElement("nvGrpSpPr", "p");
  const cNvPr = new XmlElement("cNvPr", "p");
  cNvPr.setAttribute("id", String(id));
  cNvPr.setAttribute("name", `Spectra Group ${id}`);
  nv.appendChild(cNvPr);
  nv.appendChild(new XmlElement("cNvGrpSpPr", "p"));
  nv.appendChild(new XmlElement("nvPr", "p"));
  group.appendChild(nv);
  const grpSpPr = new XmlElement("grpSpPr", "p");
  const xfrm = new XmlElement("xfrm", "a");
  const off = new XmlElement("off", "a");
  off.setAttribute("x", "0"); off.setAttribute("y", "0");
  const ext = new XmlElement("ext", "a");
  ext.setAttribute("cx", "1"); ext.setAttribute("cy", "1");
  const childOff = new XmlElement("chOff", "a");
  childOff.setAttribute("x", "0"); childOff.setAttribute("y", "0");
  const childExt = new XmlElement("chExt", "a");
  childExt.setAttribute("cx", "1"); childExt.setAttribute("cy", "1");
  xfrm.appendChild(off); xfrm.appendChild(ext); xfrm.appendChild(childOff); xfrm.appendChild(childExt);
  grpSpPr.appendChild(xfrm);
  group.appendChild(grpSpPr);
  for (const childNode of children as XmlElement[]) {
    liftOut(childNode);
    group.appendChild(childNode);
  }
  insertInSchemaOrder(tree, group);
  if (operation.groupId) nameObject(group, operation.groupId);
  setShapeGeometry(group, operation, canvas);
  // The members stay in slide space, so the group's child space is its frame.
  childOff.setAttribute("x", off.getAttribute("x") ?? "0");
  childOff.setAttribute("y", off.getAttribute("y") ?? "0");
  childExt.setAttribute("cx", ext.getAttribute("cx") ?? "1");
  childExt.setAttribute("cy", ext.getAttribute("cy") ?? "1");
  if (operation.readingOrder !== undefined) moveShapeToOrder(root, String(id), operation.readingOrder);
  return group;
}

async function setThemeFonts(deck: Presentation, fonts: { heading?: string; body?: string }) {
  const presentationPart = deck.office.package.getPart("/ppt/presentation.xml");
  const relationship = presentationPart?.relationships().byType(THEME_RELATIONSHIP)[0];
  const themePart = relationship && presentationPart ? deck.office.package.relatedPart(presentationPart, relationship.id) : undefined;
  if (!themePart) throw new PptxLensError("PPTX_THEME_MISSING", "This PowerPoint file has no theme part to update.");
  const root = (await deck.office.xml(themePart.name)).root;
  const update = (slot: string, value: string | undefined) => {
    if (!value) return;
    const family = descendants(root).find((node) => node.localName === slot)?.elements().find((node) => node.localName === "latin");
    if (family) family.setAttribute("typeface", value);
  };
  update("majorFont", fonts.heading);
  update("minorFont", fonts.body);
  deck.office.markDirty(themePart.name);
}

async function duplicateNativeSlide(deck: Presentation, sourceSlideId: string, title: string | undefined, objectIds: Record<string, string> = {}) {
  const source = slideFor(deck, sourceSlideId);
  const copy = deck.addSlide(source.layoutPartName ? { layoutPartName: source.layoutPartName } : {});
  const sourcePart = deck.office.package.getPart(source.partName);
  const copyPart = deck.office.package.getPart(copy.partName);
  if (!sourcePart || !copyPart) throw new PptxLensError("PPTX_SLIDE_MISSING", "The slide could not be duplicated safely.");
  const root = copy.root();
  for (const node of [...root.children]) root.removeChild(node);
  for (const attribute of [...root.attributes]) root.removeAttribute(attribute.prefix ? `${attribute.prefix}:${attribute.localName}` : attribute.localName);
  for (const attribute of source.root().attributes) root.setAttribute(attribute.prefix ? `${attribute.prefix}:${attribute.localName}` : attribute.localName, attribute.value);
  for (const node of source.root().elements()) root.appendChild(node.clone());
  const originalRelationships = sourcePart.relationships().all();
  copyPart.relationships().all().forEach((relation) => copyPart.relationships().remove(relation.id));
  const mapping = new Map<string, OpcPart>([[sourcePart.name.toLowerCase(), copyPart]]);
  for (const relation of originalRelationships) {
    const target = relation.targetMode === "External" ? undefined : deck.office.package.relatedPart(sourcePart, relation.id);
    if (relation.type === NOTES_SLIDE_RELATIONSHIP) {
      const sourceNotes = target;
      if (!sourceNotes) continue;
      const note = await cloneOwnedPartGraph(deck, sourceNotes, mapping, clonePartName(deck, sourceNotes.name));
      copyPart.relationships().add({ id: relation.id, type: relation.type, target: relativePartTarget(copy.partName, note.name) });
      continue;
    }
    if (relation.targetMode === "External") {
      copyPart.relationships().add({ id: relation.id, type: relation.type, target: relation.target, targetMode: "External" });
      continue;
    }
    const targetPart = target && relation.type !== SLIDE_RELATIONSHIP && !isSharedPptxPart(target)
      ? await cloneOwnedPartGraph(deck, target, mapping)
      : target;
    copyPart.relationships().add({
      id: relation.id,
      type: relation.type,
      target: targetPart ? relativePartTarget(copyPart.name, targetPart.name) : relation.target,
    });
  }
  // The copy's objects are the page's new ones, not a second set of the old.
  for (const { node } of sceneNodes(root)) nameObject(node, objectIds[shapeId(node) ?? ""]);
  deck.office.markDirty(copy.partName);
  if (title) {
    const titleShapeRoot = titleShape(root);
    if (titleShapeRoot) replaceShapeText(titleShapeRoot, title);
    else addTextBox(root, title);
    deck.office.markDirty(copy.partName);
  }
  return copy;
}

function child(root: XmlElement, namespace: string, localName: string) {
  return root.elements().find((node) => node.namespaceUri() === namespace && node.localName === localName);
}

function ensureChild(root: XmlElement, namespace: string, prefix: string, localName: string) {
  return child(root, namespace, localName) ?? (() => {
    const element = new XmlElement(localName, root.ensurePrefix(namespace, prefix));
    insertInSchemaOrder(root, element);
    return element;
  })();
}

function clearChildren(root: XmlElement) {
  root.elements().slice().forEach((element) => root.removeChild(element));
  root.children
    .filter((node): node is XmlText => node.kind === "text")
    .slice()
    .forEach((node) => root.removeChild(node));
}

function ensureRunProperties(run: XmlElement) {
  return child(run, DRAWINGML_NAMESPACE, "rPr") ?? (() => {
    const properties = new XmlElement("rPr", "a");
    run.insertBefore(properties, run.elements()[0] ?? null);
    return properties;
  })();
}

const FILLS = new Set(["noFill", "solidFill", "gradFill", "blipFill", "pattFill", "grpFill"]);

/** Paints a shape, line, cell or run in one colour, or in none at all, in place of whatever painted it. */
function setFill(owner: XmlElement, color: string | undefined, opacity?: number) {
  const old = child(owner, DRAWINGML_NAMESPACE, "solidFill");
  const kept = opacity ?? (old ? emu(firstDescendant(old, DRAWINGML_NAMESPACE, "alpha")?.getAttribute("val"), 100_000) / 100_000 : 1);
  for (const node of owner.elements()) if (node.namespaceUri() === DRAWINGML_NAMESPACE && FILLS.has(node.localName)) owner.removeChild(node);
  const prefix = owner.ensurePrefix(DRAWINGML_NAMESPACE, "a");
  const fill = new XmlElement(color ? "solidFill" : "noFill", prefix);
  if (color) {
    const rgb = new XmlElement("srgbClr", prefix);
    rgb.setAttribute("val", color);
    if (kept < 1) {
      const alpha = new XmlElement("alpha", prefix);
      alpha.setAttribute("val", String(Math.round(Math.max(0, kept) * 100_000)));
      rgb.appendChild(alpha);
    }
    fill.appendChild(rgb);
  }
  insertInSchemaOrder(owner, fill);
}

/** Lets a shape, line or run take its colour from its style again. */
function clearFill(owner: XmlElement) {
  for (const node of owner.elements()) if (node.namespaceUri() === DRAWINGML_NAMESPACE && FILLS.has(node.localName)) owner.removeChild(node);
}

function setTextFormat(shape: XmlElement, format: {
  fontFamily?: string | null;
  fontSizePt?: number | null;
  bold?: boolean | null;
  italic?: boolean | null;
  underline?: boolean | null;
  strike?: boolean | null;
  color?: string | null;
  align?: "left" | "center" | "right" | "justify" | null;
  /** Of single spacing. */
  lineHeight?: number | null;
  level?: number | null;
}) {
  const paragraphs = descendants(shape).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "p");
  for (const paragraph of paragraphs) {
    const paragraphProperties = ensureChild(paragraph, DRAWINGML_NAMESPACE, "a", "pPr");
    if (format.align !== undefined) {
      if (format.align === null) paragraphProperties.removeAttribute("algn");
      else paragraphProperties.setAttribute("algn", format.align === "center" ? "ctr" : format.align === "right" ? "r" : format.align === "justify" ? "just" : "l");
    }
    if (format.lineHeight !== undefined) {
      const line = child(paragraphProperties, DRAWINGML_NAMESPACE, "lnSpc");
      if (line) paragraphProperties.removeChild(line);
      if (format.lineHeight !== null)
        ensureChild(ensureChild(paragraphProperties, DRAWINGML_NAMESPACE, "a", "lnSpc"), DRAWINGML_NAMESPACE, "a", "spcPct").setAttribute("val", String(Math.round(format.lineHeight * 100_000)));
    }
    if (format.level !== undefined) {
      if (format.level === null) paragraphProperties.removeAttribute("lvl");
      else paragraphProperties.setAttribute("lvl", String(format.level));
    }
    for (const run of descendants(paragraph).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && ["r", "fld"].includes(node.localName))) {
      const properties = ensureRunProperties(run);
      if (format.fontSizePt !== undefined) {
        if (format.fontSizePt === null) properties.removeAttribute("sz");
        else properties.setAttribute("sz", String(Math.round(format.fontSizePt * 100)));
      }
      if (format.bold !== undefined) {
        // Off is said out loud: a title is bold by its layout otherwise.
        if (format.bold === null) properties.removeAttribute("b");
        else properties.setAttribute("b", format.bold ? "1" : "0");
      }
      if (format.italic !== undefined) {
        if (format.italic === null) properties.removeAttribute("i");
        else properties.setAttribute("i", format.italic ? "1" : "0");
      }
      if (format.underline !== undefined) {
        if (format.underline === null) properties.removeAttribute("u");
        else properties.setAttribute("u", format.underline ? "sng" : "none");
      }
      if (format.strike !== undefined) {
        if (format.strike === null) properties.removeAttribute("strike");
        else properties.setAttribute("strike", format.strike ? "sngStrike" : "noStrike");
      }
      if (format.fontFamily !== undefined && format.fontFamily !== null) {
        const latin = ensureChild(properties, DRAWINGML_NAMESPACE, "a", "latin");
        latin.setAttribute("typeface", format.fontFamily);
      } else if (format.fontFamily === null) {
        const latin = child(properties, DRAWINGML_NAMESPACE, "latin");
        if (latin) properties.removeChild(latin);
      }
      if (format.color !== undefined) {
        const color = nativeColor(format.color);
        if (color) setFill(properties, color, 1);
        else if (format.color === null) clearFill(properties);
      }
    }
    if (!paragraph.elements().some((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "endParaRPr")) paragraph.appendChild(new XmlElement("endParaRPr", "a"));
  }
}

/** What writing words needs to know about where they go. */
type WriteContext = {
  deck: Presentation;
  slidePartName: string;
  looks: Looks;
  /** A slide added in this save has no part the page knows about. */
  resolveSlideId: (slideId: string) => string;
};

/** Changes a run's properties by what the page says differently from what they said. */
function setRunLook(at: WriteContext, properties: XmlElement, was: Omit<PresentationTextRun, "text">, wanted: Omit<PresentationTextRun, "text">) {
  const flag = (name: string, value: boolean | undefined, on = "1", off = "0") =>
    value === undefined ? properties.removeAttribute(name) : properties.setAttribute(name, value ? on : off);
  if (wanted.fontSizePt !== was.fontSizePt) {
    if (wanted.fontSizePt === undefined) properties.removeAttribute("sz");
    else properties.setAttribute("sz", String(Math.round(wanted.fontSizePt * 100)));
  }
  if (wanted.bold !== was.bold) flag("b", wanted.bold);
  if (wanted.italic !== was.italic) flag("i", wanted.italic);
  if (wanted.underline !== was.underline) flag("u", wanted.underline, "sng", "none");
  if (wanted.strike !== was.strike) flag("strike", wanted.strike, "sngStrike", "noStrike");
  if (wanted.color !== was.color) {
    const color = nativeColor(wanted.color);
    if (color) setFill(properties, color, 1);
    else clearFill(properties);
  }
  if (wanted.fontFamily !== was.fontFamily) {
    if (wanted.fontFamily) ensureChild(properties, DRAWINGML_NAMESPACE, "a", "latin").setAttribute("typeface", wanted.fontFamily);
    else { const latin = child(properties, DRAWINGML_NAMESPACE, "latin"); if (latin) properties.removeChild(latin); }
  }
  const link = normalizePresentationHyperlink(wanted.hyperlink);
  if (sameLook(link, normalizePresentationHyperlink(was.hyperlink))) return;
  setHyperlink(at.deck, at.slidePartName, properties, link?.kind === "slide" ? { kind: "slide", slideId: at.resolveSlideId(link.slideId) } : link);
}

function sameLook(left: unknown, right: unknown) {
  return JSON.stringify(canonicalSemanticValue(left)) === JSON.stringify(canonicalSemanticValue(right));
}

const BULLETS = new Set(["buNone", "buChar", "buAutoNum", "buBlip", "buFont", "buFontTx", "buSzPct", "buSzPts", "buSzTx", "buClr", "buClrTx"]);

function setBullet(properties: XmlElement, paragraph: PresentationParagraph, sizePt: number) {
  for (const node of properties.elements()) if (node.namespaceUri() === DRAWINGML_NAMESPACE && BULLETS.has(node.localName)) properties.removeChild(node);
  const prefix = properties.ensurePrefix(DRAWINGML_NAMESPACE, "a");
  const add = (name: string, attributes: Record<string, string>) => {
    const node = new XmlElement(name, prefix);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    insertInSchemaOrder(properties, node);
  };
  const marked = paragraph.checked !== undefined || Boolean(paragraph.bullet && paragraph.bullet !== "none");
  if (paragraph.checked !== undefined) {
    add("buFont", { typeface: "Segoe UI Symbol" });
    add("buChar", { char: paragraph.checked ? "☑" : "☐" });
  } else if (paragraph.bullet === "numbered") {
    add("buFont", { typeface: "+mj-lt" });
    add("buAutoNum", { type: "arabicPeriod" });
  } else if (marked) {
    add("buFont", { typeface: "Arial" });
    add("buChar", { char: "•" });
  } else add("buNone", {});
  // The words of a list line up beside its marks, a step further in for each level.
  const hang = marked ? Math.round(sizePt * 12_700 * (paragraph.bullet === "numbered" || paragraph.checked !== undefined ? 1.3 : 0.9)) : 0;
  properties.setAttribute("marL", String(hang * ((paragraph.level ?? 0) + 1)));
  properties.setAttribute("indent", String(-hang));
}

/**
 * Writes a text body's paragraphs over the ones it has. A paragraph that says
 * what it said keeps its own element, and a changed one is built from the
 * nearest old one, so spacing, theme colours and everything else Spectra
 * doesn't show stay. `whole` is for words Spectra wrote itself: they say all
 * of their look, so nothing the slide's layout says about text changes them.
 */
function writeParagraphs(at: WriteContext, body: XmlElement, paragraphs: PresentationParagraph[], { placeholder = false, whole = false, lineHeight = 0.9 } = {}) {
  const old = body.elements().filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "p").map((node) => {
    const runs = whole ? [] : paragraphRuns(at.deck, at.slidePartName, node, at.looks);
    return { node, runs, look: paragraphLook(node, at.looks) };
  });
  const free = new Set(old);
  const kept = paragraphs.map((paragraph) => {
    const same = [...free].find((candidate) => !whole && sameLook({ ...candidate.look, runs: candidate.runs.map(({ run }) => run) }, paragraph));
    if (same) free.delete(same);
    return same;
  });
  const prefix = body.ensurePrefix(DRAWINGML_NAMESPACE, "a");
  paragraphs.forEach((paragraph, index) => {
    if (kept[index]) { body.removeChild(kept[index].node); body.appendChild(kept[index].node); return; }
    const { runs, ...look } = paragraph;
    const template = whole ? undefined : (free.has(old[index]!) ? old[index] : undefined) ?? kept[index - 1] ?? old[Math.min(index, old.length - 1)];
    const was = template?.look ?? {};
    const node = new XmlElement("p", prefix);
    node.appendChild((template && child(template.node, DRAWINGML_NAMESPACE, "pPr")?.clone()) ?? new XmlElement("pPr", prefix));
    body.appendChild(node);
    const properties = child(node, DRAWINGML_NAMESPACE, "pPr")!;
    if (look.level !== was.level) {
      if (look.level === undefined) properties.removeAttribute("lvl");
      else properties.setAttribute("lvl", String(Math.min(8, look.level)));
    }
    if (whole || (look.alignment ?? "left") !== (was.alignment ?? "left"))
      properties.setAttribute("algn", look.alignment === "center" ? "ctr" : look.alignment === "right" ? "r" : look.alignment === "justify" ? "just" : "l");
    const marked = (value: typeof look) => value.checked ?? value.bullet ?? "none";
    if (whole || marked(look) !== marked(was) || (!template && placeholder) || (look.level !== was.level && marked(look) !== "none"))
      setBullet(properties, paragraph, runs.find((run) => run.fontSizePt)?.fontSizePt ?? 18);
    if (whole) {
      for (const [name, unit, value] of [["lnSpc", "spcPct", String(Math.round(lineHeight * 100_000))], ["spcBef", "spcPts", "0"], ["spcAft", "spcPts", "0"]] as const)
        ensureChild(ensureChild(properties, DRAWINGML_NAMESPACE, "a", name), DRAWINGML_NAMESPACE, "a", unit).setAttribute("val", value);
    }
    if (!properties.attributes.length && !properties.elements().length) node.removeChild(properties);
    let last: XmlElement | undefined;
    runs.forEach((run, position) => {
      const { text, ...wanted } = run;
      const looksLike = (candidate: { run: PresentationTextRun }) => { const { text: _text, ...own } = candidate.run; return sameLook(own, wanted); };
      const source = template && (template.runs.find(looksLike) ?? old.flatMap((candidate) => candidate.runs).find(looksLike) ?? template.runs[Math.min(position, template.runs.length - 1)]);
      if (source && source.node.localName === "fld" && sameLook(source.run, run)) { node.appendChild(source.node.clone()); return; }
      const holder = new XmlElement("r", prefix);
      node.appendChild(holder);
      holder.appendChild((source && child(source.node, DRAWINGML_NAMESPACE, "rPr")?.clone()) ?? new XmlElement("rPr", prefix));
      const own = child(holder, DRAWINGML_NAMESPACE, "rPr")!;
      own.removeAttribute("err");
      const { text: _text, ...before } = source?.run ?? { text: "" };
      setRunLook(at, own, before, wanted);
      if (whole) { own.setAttribute("cap", "none"); own.setAttribute("spc", "0"); }
      last = own;
      node.removeChild(holder);
      text.split(/\r?\n|\v/).forEach((line, lineIndex) => {
        if (lineIndex) { const lineBreak = new XmlElement("br", prefix); lineBreak.appendChild(own.clone()); node.appendChild(lineBreak); }
        if (!line) return;
        const piece = new XmlElement("r", prefix);
        piece.appendChild(own.clone());
        const words = new XmlElement("t", prefix);
        words.appendChild(new XmlText(line));
        piece.appendChild(words);
        node.appendChild(piece);
      });
    });
    // What the next words typed here look like, and how tall an empty line stands.
    const end = new XmlElement("endParaRPr", prefix);
    const like = last ?? (template && child(template.node, DRAWINGML_NAMESPACE, "endParaRPr"));
    for (const attribute of like?.attributes ?? []) if (!attribute.prefix) end.setAttribute(attribute.localName, attribute.value);
    for (const node of like?.elements() ?? []) if (!["hlinkClick", "hlinkMouseOver", "extLst"].includes(node.localName)) end.appendChild(node.clone());
    node.appendChild(end);
  });
  for (const { node } of old) if (!kept.some((candidate) => candidate?.node === node)) body.removeChild(node);
  if (!paragraphs.length) body.appendChild(new XmlElement("p", prefix));
}

function setRichText(at: WriteContext, shape: XmlElement, paragraphs: PresentationParagraph[]) {
  const body = descendants(shape).find((node) => [PML_NAMESPACE, DRAWINGML_NAMESPACE].includes(node.namespaceUri() ?? "") && node.localName === "txBody");
  if (!body) throw new PptxLensError("PPTX_TEXT_MISSING", "The target PowerPoint object has no editable text body.");
  // A placeholder inherits bullets from its layout and master, so a paragraph
  // without one has to say so or PowerPoint draws the inherited bullet.
  writeParagraphs(at, body, paragraphs, { placeholder: Boolean(firstDescendant(shape, PML_NAMESPACE, "ph")) });
}

function clonePartName(deck: Presentation, sourceName: string) {
  const slash = sourceName.lastIndexOf("/");
  const folder = sourceName.slice(0, slash);
  const file = sourceName.slice(slash + 1);
  const extension = file.includes(".") ? file.slice(file.lastIndexOf(".")) : "";
  const stem = extension ? file.slice(0, -extension.length) : file;
  const numeric = stem.match(/^(|.*\D)(\d+)$/);
  const prefix = numeric?.[1] ?? `${stem}-copy`;
  let index = numeric ? Number(numeric[2]) + 1 : 1;
  const used = new Set(deck.office.package.parts().map((part) => part.name.toLowerCase()));
  let candidate = `${folder}/${prefix}${index}${extension}`;
  while (used.has(candidate.toLowerCase())) {
    index += 1;
    candidate = `${folder}/${prefix}${index}${extension}`;
  }
  return candidate;
}

function isSharedPptxPart(part: OpcPart) {
  return (
    /\/ppt\/(?:slideLayouts|slideMasters|theme|media|notesMasters)\//i.test(part.name) ||
    /image\//i.test(part.contentType)
  );
}

async function cloneOwnedPartGraph(
  deck: Presentation,
  source: OpcPart,
  mapping: Map<string, OpcPart>,
  forcedName?: string,
): Promise<OpcPart> {
  const key = source.name.toLowerCase();
  const existing = mapping.get(key);
  if (existing) return existing;
  const copy = deck.office.package.addPart(
    forcedName ?? clonePartName(deck, source.name),
    source.contentType,
    await source.read(),
  );
  mapping.set(key, copy);
  for (const relation of source.relationships().all()) {
    if (relation.targetMode === "External") {
      copy.relationships().add({ id: relation.id, type: relation.type, target: relation.target, targetMode: "External" });
      continue;
    }
    const target = deck.office.package.relatedPart(source, relation.id);
    const mappedTarget = target && mapping.get(target.name.toLowerCase());
    const shouldClone = Boolean(target && relation.type !== SLIDE_RELATIONSHIP && !isSharedPptxPart(target));
    const targetPart = mappedTarget ?? (target && shouldClone
      ? await cloneOwnedPartGraph(deck, target, mapping)
      : target);
    copy.relationships().add({
      id: relation.id,
      type: relation.type,
      target: targetPart ? relativePartTarget(copy.name, targetPart.name) : relation.target,
      ...(relation.targetMode ? { targetMode: relation.targetMode } : {}),
    });
  }
  return copy;
}

/** Copies a shape PowerPoint drew, with every part it needs, onto a slide. */
async function copyNativeShape(deck: Presentation, from: Slide, to: Slide, id: string, objectId: string) {
  const source = shapeIn((await deck.office.xml(from.partName)).root, id);
  const fromPart = deck.office.package.getPart(from.partName);
  const toPart = deck.office.package.getPart(to.partName);
  if (!source || !fromPart || !toPart) throw new PptxLensError("PPTX_SHAPE_MISSING", "The shape being copied no longer exists.");
  const root = (await deck.office.xml(to.partName)).root;
  const affine = slideAffine(source);
  const copy = source.clone();
  insertInSchemaOrder(shapeTree(root), copy);
  placeThrough(copy, affine);
  const mapping = new Map<string, OpcPart>();
  const linked = async (relationId: string) => {
    const relation = fromPart.relationships().byId(relationId);
    if (!relation) return relationId;
    if (relation.targetMode === "External") return toPart.relationships().add({ type: relation.type, target: relation.target, targetMode: "External" }).id;
    const target = deck.office.package.relatedPart(fromPart, relationId);
    if (!target) return relationId;
    const part = relation.type === SLIDE_RELATIONSHIP || isSharedPptxPart(target) ? target : await cloneOwnedPartGraph(deck, target, mapping);
    return toPart.relationships().add({ type: relation.type, target: relativePartTarget(toPart.name, part.name) }).id;
  };
  for (const node of [copy, ...descendants(copy)])
    for (const attribute of [...node.attributes])
      if (attribute.prefix && node.resolvePrefix(attribute.prefix) === OFFICE_RELATIONSHIPS_NAMESPACE && attribute.value)
        node.setAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, attribute.localName, await linked(attribute.value));
  // A SmartArt's data names the relation of its last drawing in words.
  for (const part of mapping.values()) {
    if (!/\/diagrams\/data/i.test(part.name)) continue;
    const model = descendants((await deck.office.xml(part.name)).root).find((node) => node.localName === "dataModelExt");
    const drawing = model?.getAttribute("relId");
    if (!model || !drawing) continue;
    model.setAttribute("relId", await linked(drawing));
    deck.office.markDirty(part.name);
  }
  let next = nextShapeId(root);
  for (const node of descendants(copy)) if (node.namespaceUri() === PML_NAMESPACE && node.localName === "cNvPr") node.setAttribute("id", String(next++));
  nameObject(copy, objectId);
  deck.office.markDirty(to.partName);
  return copy;
}

function exclusiveDependencyRoots(deck: Presentation, part: OpcPart) {
  return part.relationships().all()
    .filter((relation) => relation.targetMode !== "External" && relation.type !== SLIDE_RELATIONSHIP && relation.type !== NOTES_SLIDE_RELATIONSHIP)
    .map((relation) => deck.office.package.relatedPart(part, relation.id))
    .filter((target): target is OpcPart => target !== undefined && !isSharedPptxPart(target));
}

function releaseUnreferencedOwnedParts(deck: Presentation, roots: OpcPart[]) {
  const packageParts = () => deck.office.package.parts();
  const referenced = (name: string) => packageParts().some((part) =>
    part.name !== name && part.relationships().all().some((relation) =>
      relation.targetMode !== "External" && resolveRelationshipTarget(part.name, relation.target).toLowerCase() === name.toLowerCase(),
    ),
  );
  const visited = new Set<string>();
  const visit = (part: OpcPart) => {
    const key = part.name.toLowerCase();
    if (visited.has(key) || isSharedPptxPart(part) || referenced(part.name)) return;
    visited.add(key);
    const children = exclusiveDependencyRoots(deck, part);
    deck.office.package.removePart(part.name);
    children.forEach(visit);
  };
  roots.forEach(visit);
}

function setShapeStyle(shape: XmlElement, style: Record<string, unknown>) {
  const properties = firstDescendant(shape, PML_NAMESPACE, "spPr");
  if (!properties) throw new PptxLensError("PPTX_SHAPE_PROPS_MISSING", "This PowerPoint object has no editable shape properties.");
  const says = (key: string) => Object.prototype.hasOwnProperty.call(style, key);
  const opacity = typeof style.opacity === "number" ? Math.max(0, Math.min(1, style.opacity)) : undefined;
  if (says("fill")) setFill(properties, nativeColor(style.fill), opacity);
  else if (opacity !== undefined) {
    const color = firstDescendant(child(properties, DRAWINGML_NAMESPACE, "solidFill") ?? properties, DRAWINGML_NAMESPACE, "srgbClr");
    if (color?.parent?.localName === "solidFill" && color.parent.parent === properties) setFill(properties, color.getAttribute("val"), opacity);
  }
  if (says("stroke") || typeof style.strokeWidth === "number") {
    const line = ensureChild(properties, DRAWINGML_NAMESPACE, "a", "ln");
    if (says("stroke")) setFill(line, nativeColor(style.stroke));
    if (typeof style.strokeWidth === "number") line.setAttribute("w", String(Math.max(0, Math.round(style.strokeWidth * 12700))));
  }
  if (says("shadow")) {
    const effects = child(properties, DRAWINGML_NAMESPACE, "effectLst");
    if (effects) properties.removeChild(effects);
    if (style.shadow === true) insertInSchemaOrder(properties, objectShadow());
  }
  const radius = typeof style.cornerRadius === "number" ? style.cornerRadius : style.radius;
  const geometry = child(properties, DRAWINGML_NAMESPACE, "prstGeom");
  if (typeof radius === "number" && geometry && ["rect", "roundRect"].includes(geometry.getAttribute("prst") ?? "")) {
    geometry.setAttribute("prst", radius > 0 ? "roundRect" : "rect");
    const guides = ensureChild(geometry, DRAWINGML_NAMESPACE, "a", "avLst");
    clearChildren(guides);
    const extent = child(ownXfrm(shape) ?? geometry, DRAWINGML_NAMESPACE, "ext");
    const shortest = Math.min(emu(extent?.getAttribute("cx")), emu(extent?.getAttribute("cy")));
    if (radius > 0 && shortest > 0) {
      const guide = new XmlElement("gd", guides.ensurePrefix(DRAWINGML_NAMESPACE, "a"));
      guide.setAttribute("name", "adj");
      guide.setAttribute("fmla", `val ${Math.min(50_000, Math.round((radius * 12_192 / shortest) * 100_000))}`);
      guides.appendChild(guide);
    }
  }
}

function setImageCrop(shape: XmlElement, crop: { left: number; top: number; right: number; bottom: number }) {
  const blipFill = firstDescendant(shape, PML_NAMESPACE, "blipFill");
  if (!blipFill) throw new PptxLensError("PPTX_IMAGE_MISSING", "This picture has no editable fill to crop.");
  const source = ensureChild(blipFill, DRAWINGML_NAMESPACE, "a", "srcRect");
  for (const [key, value] of Object.entries({ l: crop.left, t: crop.top, r: crop.right, b: crop.bottom })) {
    const amount = Math.max(-1_000_000, Math.min(100_000, Math.round(value * 1000)));
    if (amount) source.setAttribute(key, String(amount));
    else source.removeAttribute(key);
  }
}

/**
 * A picture in its frame as the page shows it: whole, or filling the frame
 * around the point that matters. PowerPoint stretches a picture to its frame
 * unless it is told how much of it to show.
 */
async function fitPicture(deck: Presentation, slidePartName: string, shape: XmlElement, look: { fit: "contain" | "cover"; focalX?: number; focalY?: number; mask?: string }) {
  const { nativeMediaPart } = pictureMedia(deck, slidePartName, shape);
  const size = pixelSize(nativeMediaPart ? await deck.office.package.getPart(nativeMediaPart)?.read() : undefined);
  const extent = child(ownXfrm(shape) ?? shape, DRAWINGML_NAMESPACE, "ext");
  const width = emu(extent?.getAttribute("cx")), height = emu(extent?.getAttribute("cy"));
  if (size?.width && size.height && width && height) {
    const wider = (size.width / size.height) / (width / height);
    // The share of the picture left out across and down; below zero is room around it.
    const cut = look.fit === "cover" ? { across: Math.max(0, 1 - 1 / wider), down: Math.max(0, 1 - wider) } : { across: Math.min(0, 1 - 1 / wider), down: Math.min(0, 1 - wider) };
    const focal = (value: number | undefined) => look.fit === "cover" ? Math.max(0, Math.min(100, value ?? 50)) / 100 : 0.5;
    const near = (value: number) => Math.abs(value) < 0.002 ? 0 : value * 100;
    setImageCrop(shape, { left: near(cut.across * focal(look.focalX)), right: near(cut.across * (1 - focal(look.focalX))), top: near(cut.down * focal(look.focalY)), bottom: near(cut.down * (1 - focal(look.focalY))) });
  }
  const geometry = firstDescendant(shape, DRAWINGML_NAMESPACE, "prstGeom");
  if (geometry && look.mask !== undefined) {
    geometry.setAttribute("prst", look.mask === "circle" ? "ellipse" : look.mask === "rounded" ? "roundRect" : "rect");
    clearChildren(ensureChild(geometry, DRAWINGML_NAMESPACE, "a", "avLst"));
  }
}

function setTableCellFormat(shape: XmlElement, rowIndex: number, columnIndex: number, format: Record<string, unknown>) {
  const row = descendants(shape).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "tr")[rowIndex];
  const cell = row ? descendants(row).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "tc")[columnIndex] : undefined;
  if (!cell) throw new PptxLensError("PPTX_TABLE_CELL_MISSING", "The target PowerPoint table cell no longer exists.");
  const properties = ensureChild(cell, DRAWINGML_NAMESPACE, "a", "tcPr");
  const fillColor = nativeColor(format.fill ?? format.fillColor);
  if (fillColor) setFill(properties, fillColor);
  else if (format.fill === null) clearFill(properties);
  setTextFormat(cell, {
    ...(typeof format.fontFamily === "string" ? { fontFamily: format.fontFamily } : {}),
    ...(typeof format.fontSizePt === "number" ? { fontSizePt: format.fontSizePt } : {}),
    ...(typeof format.bold === "boolean" ? { bold: format.bold } : {}),
    ...(typeof format.italic === "boolean" ? { italic: format.italic } : {}),
    ...(typeof format.underline === "boolean" ? { underline: format.underline } : {}),
    ...(typeof format.color === "string" ? { color: format.color } : {}),
    ...(["left", "center", "right", "justify"].includes(String(format.align)) ? { align: format.align as "left" } : {}),
  });
}

const drawingParts = (owner: XmlElement | undefined, name: string) => owner?.elements().filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === name) ?? [];

/** Makes every row or column longer or shorter together. */
function stretch(lines: readonly XmlElement[], size: "w" | "h", by: number) {
  if (!Number.isFinite(by) || by <= 0 || Math.abs(by - 1) < 0.0005) return;
  for (const line of lines) line.setAttribute(size, String(Math.max(1, Math.round(emu(line.getAttribute(size)) * by))));
}

/** Leaves a copied row, column or cell its look and none of its words. It must already stand in the slide. */
function blankLine(copy: XmlElement) {
  for (const extension of drawingParts(copy, "extLst")) copy.removeChild(extension);
  for (const cell of copy.localName === "tc" ? [copy] : drawingParts(copy, "tc")) {
    const body = child(cell, DRAWINGML_NAMESPACE, "txBody");
    const [first, ...rest] = drawingParts(body, "p");
    if (!body || !first) continue;
    for (const paragraph of rest) body.removeChild(paragraph);
    const words = drawingParts(first, "r").map((run) => child(run, DRAWINGML_NAMESPACE, "rPr")).find(Boolean) ?? child(first, DRAWINGML_NAMESPACE, "endParaRPr");
    const end = new XmlElement("endParaRPr", first.prefix);
    for (const attribute of words?.attributes ?? []) if (!attribute.prefix && attribute.localName !== "err") end.setAttribute(attribute.localName, attribute.value);
    for (const look of words?.elements() ?? []) if (!["hlinkClick", "hlinkMouseOver", "extLst"].includes(look.localName)) end.appendChild(look.clone());
    for (const element of first.elements()) if (element.localName !== "pPr") first.removeChild(element);
    first.appendChild(end);
  }
}

/**
 * Gives a table the rows and columns asked for. Each is one it has, or a new
 * one like the one it stands by, so heights, fills and lines stay as
 * PowerPoint drew them. Columns share the width there was; rows add to it.
 */
function arrangeTable(shape: XmlElement, { rows, columns }: TableArrangement) {
  const table = firstDescendant(shape, DRAWINGML_NAMESPACE, "tbl");
  const grid = table && child(table, DRAWINGML_NAMESPACE, "tblGrid");
  if (!table || !grid) throw new PptxLensError("PPTX_TABLE_MISSING", "The table being changed no longer exists on this slide.");
  const total = (lines: readonly XmlElement[], size: string) => lines.reduce((sum, line) => sum + emu(line.getAttribute(size)), 0);
  const place = (owner: XmlElement, name: string, lines: readonly TableLine[]) => {
    const old = drawingParts(owner, name);
    if (lines.some((line) => !old[line.from])) throw new PptxLensError("PPTX_TABLE_CELL_MISSING", "The target PowerPoint table no longer has that row or column.");
    const next = lines.map((line) => line.fresh ? old[line.from]!.clone() : old[line.from]!);
    for (const node of old) owner.removeChild(node);
    for (const node of next) insertInSchemaOrder(owner, node);
    lines.forEach((line, index) => { if (line.fresh) blankLine(next[index]!); });
    return next;
  };
  const wide = total(drawingParts(grid, "gridCol"), "w"), high = total(drawingParts(table, "tr"), "h");
  if (columns.some((line, index) => line.fresh || line.from !== index) || columns.length !== drawingParts(grid, "gridCol").length) {
    stretch(place(grid, "gridCol", columns), "w", wide / Math.max(1, total(drawingParts(grid, "gridCol"), "w")));
    for (const row of drawingParts(table, "tr")) place(row, "tc", columns);
  }
  const taller = total(place(table, "tr", rows), "h") - high;
  const frame = child(ownXfrm(shape) ?? shape, DRAWINGML_NAMESPACE, "ext");
  frame?.setAttribute("cy", String(Math.max(1, Math.round(emu(frame.getAttribute("cy")) + taller))));
}

/** Words with the look the empty line was waiting with. */
function wordsLikeEnd(paragraph: XmlElement) {
  const look = new XmlElement("rPr", "a"), end = child(paragraph, DRAWINGML_NAMESPACE, "endParaRPr");
  for (const attribute of end?.attributes ?? []) if (!attribute.prefix) look.setAttribute(attribute.localName, attribute.value);
  for (const node of end?.elements() ?? []) if (node.localName !== "extLst") look.appendChild(node.clone());
  return look;
}

function setTableCellText(shape: XmlElement, rowIndex: number, columnIndex: number, value: string) {
  const row = descendants(shape).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "tr")[rowIndex];
  const cell = row ? descendants(row).filter((node) => node.namespaceUri() === DRAWINGML_NAMESPACE && node.localName === "tc")[columnIndex] : undefined;
  if (!cell) throw new PptxLensError("PPTX_TABLE_CELL_MISSING", "The target PowerPoint table cell no longer exists.");
  replaceShapeText(cell, value);
}

function tableCellAt(shape: XmlElement, rowIndex: number, columnIndex: number) {
  const cell = drawingParts(drawingParts(firstDescendant(shape, DRAWINGML_NAMESPACE, "tbl"), "tr")[rowIndex], "tc")[columnIndex];
  if (!cell) throw new PptxLensError("PPTX_TABLE_CELL_MISSING", "The target PowerPoint table cell no longer exists.");
  return cell;
}

async function setChartContent(deck: Presentation, slidePartName: string, shape: XmlElement, input: SlideChart & {
  sourceArtifactId?: string;
  sourceChartId?: string;
  sourceRevision?: string;
  sourceKind?: "artifact" | "sheets_range";
  sourceRange?: string;
  sourceLive?: boolean;
}) {
  const slidePart = deck.office.package.getPart(slidePartName);
  const rid = firstDescendant(shape, CHART_NAMESPACE, "chart")?.getAttributeNs(OFFICE_RELATIONSHIPS_NAMESPACE, "id");
  const chartPart = rid && slidePart ? deck.office.package.relatedPart(slidePart, rid) : undefined;
  if (!chartPart) throw new PptxLensError("PPTX_CHART_MISSING", "The chart has no native chart part to update.");
  if (!input.series.length) throw new PptxLensError("PPTX_CHART_EMPTY", "A native PowerPoint chart needs at least one series.");
  const root = await updateSlideChart(deck, chartPart, input, slideChart(await chartFor(deck, slidePartName, shape, { palette: drawingPalette(undefined, undefined) })));
  // Which of the student's sheets the numbers came from. Nothing is left behind once it is unbound.
  const uri = "{7C2F2D16-5F5B-4D07-9EA9-SPECTRA-BRIDGE}";
  const bound = Object.entries({ artifactId: input.sourceArtifactId, chartId: input.sourceChartId, revision: input.sourceRevision, kind: input.sourceKind, range: input.sourceRange, live: input.sourceLive === undefined ? undefined : input.sourceLive ? "1" : "0" })
    .filter((entry): entry is [string, string] => entry[1] !== undefined);
  let list = child(root, CHART_NAMESPACE, "extLst");
  const old = list?.elements().find((node) => node.getAttribute("uri") === uri);
  if (old) list!.removeChild(old);
  if (bound.length) {
    list ??= ensureChild(root, CHART_NAMESPACE, "c", "extLst");
    const extension = new XmlElement("ext", list.ensurePrefix(CHART_NAMESPACE, "c"));
    extension.setAttribute("uri", uri);
    list.appendChild(extension);
    const source = new XmlElement("source", extension.ensurePrefix(SPECTRA_CHART_SOURCE_NAMESPACE, "spectra"));
    for (const [name, value] of bound) source.setAttribute(name, value);
    extension.appendChild(source);
  }
  if (list && !list.elements().length) root.removeChild(list);
}

/** Draws one of the page's objects on a slide, or draws it again where it stood. */
async function writeObject(at: WriteContext, slide: Slide, object: PresentationObject, canvas: SlideContext["canvas"], fonts: ThemeFonts, options: { shapeId?: string; title?: boolean }) {
  const { deck } = at;
  const root = slide.root();
  const old = options.shapeId ? shapeIn(root, options.shapeId) : undefined;
  if (options.shapeId && !old) throw new PptxLensError("PPTX_SHAPE_MISSING", "The object being changed no longer exists on this slide.");
  const chart = object.type === "chart" ? slideChart(object.content) : undefined;
  let shape: XmlElement;
  if (old && chart && firstDescendant(old, CHART_NAMESPACE, "chart")) {
    await setChartContent(deck, slide.partName, old, { ...chart, title: chart.title ?? null, axisTitle: chart.axisTitle ?? null, valueAxisTitle: chart.valueAxisTitle ?? null });
    shape = old;
  } else {
    if (chart && !chart.series.length) throw new PptxLensError("PPTX_CHART_EMPTY", "A native PowerPoint chart needs at least one series.");
    const held = old && firstDescendant(old, PML_NAMESPACE, "ph");
    const drawn = drawObject(object, {
      id: old ? emu(shapeId(old)) : nextShapeId(root),
      ...(old ? { name: firstDescendant(old, PML_NAMESPACE, "cNvPr")?.getAttribute("name") } : {}),
      width: Math.round((object.width / 1000) * canvas.width),
      height: Math.round((object.height / 1000) * canvas.width),
    }, fonts, {
      placeholder: held ? { type: held.getAttribute("type") ?? "body", idx: held.getAttribute("idx") } : options.title ? await layoutTitle(deck, slide) : undefined,
      ...(chart ? { chartId: await createSlideChart(deck, slide.partName, chart) } : {}),
      tableStyle: old && !readObjectMark(old)?.made ? firstDescendant(old, DRAWINGML_NAMESPACE, "tblPr") : undefined,
    });
    shape = drawn.node;
    if (old?.parent) { old.parent.insertBefore(shape, old); old.parent.removeChild(old); }
    else insertInSchemaOrder(shapeTree(root), shape);
    const styled = object.type === "table" && old && !readObjectMark(old)?.made;
    for (const { body, paragraphs, lineHeight } of drawn.words) writeParagraphs(at, body, paragraphs, { whole: !styled, lineHeight });
  }
  setShapeGeometry(shape, object, canvas);
  setAltText(shape, object.altText ?? "");
  setObjectHidden(shape, object.hidden === true);
  setObjectLocked(shape, object.locked === true);
  const link = normalizePresentationHyperlink(object.hyperlink);
  setHyperlink(deck, slide.partName, firstDescendant(shape, PML_NAMESPACE, "cNvPr")!, link?.kind === "slide" ? { kind: "slide", slideId: at.resolveSlideId(link.slideId) } : link);
  return shape;
}

/** The title box a slide's layout has, so PowerPoint knows the slide's title by it. */
async function layoutTitle(deck: Presentation, slide: Slide) {
  if (!slide.layoutPartName || titleShape(slide.root())) return undefined;
  const title = titleShape((await deck.office.xml(slide.layoutPartName)).root);
  const held = title && firstDescendant(title, PML_NAMESPACE, "ph");
  return held ? { type: held.getAttribute("type") ?? "title", ...(held.getAttribute("idx") ? { idx: held.getAttribute("idx") } : {}) } : undefined;
}

async function applyDelta(carry: LensPreservedCarry<PptxProjection>, delta: PptxSemanticDelta, options?: PptxMediaWriteOptions) {
  const deck = await Presentation.open(carry.safePayload ?? carry.payload); const operations = delta.kind === "ai-edit" ? delta.operations : [delta];
  // A slide added in this delta has no part until it exists, so its caller-side
  // id is mapped to the real one and every later operation in the same delta —
  // including the order — can still name it.
  const born = new Map<string, string>();
  const resolveSlideId = (slideId: string) => born.get(slideId) ?? slideId;
  const canvas = slideCanvas((await deck.office.xml("/ppt/presentation.xml")).root);
  const inheritedCache = new Map<string, Promise<InheritedParts>>();
  const fonts = await presentationThemeFonts(deck);
  const writing = async (slide: Slide, shape?: XmlElement): Promise<WriteContext> => {
    const context = await slideContext(deck, slide, canvas, inheritedCache);
    return { deck, slidePartName: slide.partName, resolveSlideId, looks: { palette: context.palette, fonts, bullets: shape && inheritedBullets(shape, placeholderChain(shape, context), context) } };
  };
  // What the page says about a slide or an object goes beside it last, once it
  // stands the way it will be read back.
  const named = new Map<string, { id?: string; title: string }>();
  const marked = new Map<XmlElement, { slide: Slide; object: PresentationObject; made: boolean }>();
  const requireShape = (slide: Slide, id: string, code = "PPTX_SHAPE_MISSING", message = "The object being changed no longer exists on this slide.") => {
    const shape = shapeIn(slide.root(), id);
    if (!shape) throw new PptxLensError(code, message);
    return shape;
  };
  const birth = (slide: Slide, slideId: string, title: string | undefined) => {
    born.set(slideId, `${NATIVE_SLIDE}${slide.partName}`);
    if (!slideId.startsWith(NATIVE_SLIDE)) named.set(slide.partName, { id: slideId, title: title ?? shownSlideTitle(slide) });
  };
  for (const operation of operations) {
    if (operation.kind === "set-theme-fonts") {
      await setThemeFonts(deck, operation);
      continue;
    }
    if (operation.kind === "add-slide") {
      const slide = operation.boxes && operation.layoutPartName ? addLayoutSlide(deck, operation.layoutPartName, operation.boxes) : operation.blank
        ? await addBlankSlide(deck, operation.layoutPartName)
        : addNativeSlide(deck, operation.layoutPartName, operation.title, operation.text, operation.objects);
      birth(slide, operation.slideId, operation.title);
      continue;
    }
    if (operation.kind === "duplicate-slide") {
      const slide = await duplicateNativeSlide(deck, resolveSlideId(operation.slideId), operation.title, operation.objectIds);
      birth(slide, operation.newSlideId, operation.pageTitle ?? operation.title);
      continue;
    }
    if (operation.kind === "remove-slide") {
      const doomed = slideFor(deck, resolveSlideId(operation.slideId));
      const doomedPart = deck.office.package.getPart(doomed.partName);
      const ownedDependencies = doomedPart ? exclusiveDependencyRoots(deck, doomedPart) : [];
      const index = doomed.index;
      if (index < 0) throw new PptxLensError("PPTX_SLIDE_MISSING", "The slide being removed is no longer in this deck.");
      await removeHyperlinksToSlide(deck, doomed.partName);
      // The library deletes the slide part, its .rels, its content-type
      // override and its own notes page, and leaves shared targets — layouts,
      // masters, media — exactly where they were.
      deck.removeSlide(index);
      releaseUnreferencedOwnedParts(deck, ownedDependencies);
      continue;
    }
    if (operation.kind === "reorder-slides") {
      const ids = slideIdentities(deck);
      const parts = new Map([...ids].map(([partName, id]) => [id, partName]));
      await reorderSlides(deck, operation.order.map((id) => parts.get(resolveSlideId(id)) ?? resolveSlideId(id).replace(NATIVE_SLIDE, "")));
      continue;
    }
    const slide = slideFor(deck, resolveSlideId(operation.slideId));
    if (operation.kind === "insert-image") {
      const added = await writePptxImage(deck, slide.partName, slide.root(), operation.image, operation.objectId, options);
      setShapeGeometry(added, operation, canvas);
      await fitPicture(deck, slide.partName, added, { fit: "contain" });
      if (operation.altText !== undefined) setAltText(added, operation.altText);
      if (operation.readingOrder !== undefined) moveShapeToOrder(slide.root(), shapeId(added)!, operation.readingOrder);
    }
    else if (operation.kind === "replace-image") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_IMAGE_MISSING", "The picture being replaced no longer exists on this slide.");
      const prior = await readPptxImageAsset(deck, slide.partName, shape);
      await writePptxImage(deck, slide.partName, slide.root(), operation.image, prior?.objectId ?? readObjectMark(shape)?.id ?? `${slideIdentities(deck).get(slide.partName)}:shape:${shapeId(shape)}`, options, shape);
    }
    else if (operation.kind === "write-object") {
      const object = operation.object as PresentationObject;
      const shape = await writeObject(await writing(slide), slide, object, canvas, fonts, operation);
      marked.set(shape, { slide, object, made: true });
      if (!object.id.startsWith(NATIVE_SLIDE)) nameObject(shape, object.id);
      if (operation.shapeId) cleanupSlideHyperlinkRelationships(deck, slide.partName, slide.root());
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "copy-object") {
      await copyNativeShape(deck, slideFor(deck, resolveSlideId(operation.fromSlideId)), slide, operation.shapeId, operation.objectId);
    }
    else if (operation.kind === "mark-object") {
      marked.set(requireShape(slide, operation.shapeId), { slide, object: operation.object as PresentationObject, made: false });
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "order-objects") {
      orderObjects(slide.root(), operation.objectIds);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "name-slide") {
      named.set(slide.partName, { id: named.get(slide.partName)?.id ?? readSlideMark(slide.root())?.id, title: operation.title });
    }
    else if (operation.kind === "add-text-box") {
      const added = addTextBox(slide.root(), operation.text);
      const link = normalizePresentationHyperlink(operation.hyperlink);
      if (link) {
        const owner = firstDescendant(added, PML_NAMESPACE, "cNvPr");
        if (owner) setHyperlink(deck, slide.partName, owner, link);
      }
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "group-objects") {
      addNativeGroup((await deck.office.xml(slide.partName)).root, operation, canvas);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-title") {
      try {
        slide.setTitle(operation.text);
      } catch {
        // Picture-only layouts have no title placeholder. A text box is the
        // same native write add-slide already uses, so the title does not
        // surface as an uncoded library exception.
        addTextBox(slide.root(), operation.text);
        deck.office.markDirty(slide.partName);
      }
    }
    else if (operation.kind === "set-text") {
      const owner = operation.shapeId ? shapeIn(slide.root(), operation.shapeId) : undefined;
      if (owner) replaceShapeText(owner, operation.text);
      else {
        const node = textNodes(slide.root())[operation.paragraphIndex];
        if (!node) throw new PptxLensError("PPTX_TEXT_MISSING", "The target PowerPoint text run no longer exists.");
        replaceNodeText(node, operation.text);
      }
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-transition") {
      // AlternateContent and other non-direct transition encodings stay opaque.
      const existing = semanticNode(slide.root(), "transition");
      if (existing && existing.parent !== slide.root()) throw new PptxLensError("PPTX_TRANSITION_PRESERVED", "This native transition uses an unmodeled compatibility encoding.");
      writePptxTransition(slide.root(), operation.transition);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-notes") {
      // Only the notes part is marked dirty, so the slide itself — with its
      // transition, its timing and everything Spectra does not model — is still
      // raw-copied at save.
      const notesPartName = await ensureNotesPage(deck, slide.partName);
      setNotesText((await deck.office.xml(notesPartName)).root, operation.text);
      deck.office.markDirty(notesPartName);
    }
    else if (operation.kind === "set-background") {
      setSlideBackground(slide.root(), operation.color);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-slide-hidden") {
      // PowerPoint stores this on the slide root. Omitting `show` means shown;
      // the explicit false value is the native hidden-slide representation.
      if (operation.hidden) slide.root().setAttribute("show", "0");
      else slide.root().removeAttribute("show");
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-alt-text") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_SHAPE_MISSING", "The shape being described no longer exists on this slide.");
      setAltText(shape, operation.text);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-geometry") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_SHAPE_MISSING", "The shape being moved no longer exists on this slide.");
      setShapeGeometry(shape, operation, canvas);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "format-text") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_SHAPE_MISSING", "The text object being formatted no longer exists on this slide.");
      setTextFormat(shape, operation.format);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "format-rich-text") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_TEXT_MISSING", "The text object being formatted no longer exists on this slide.");
      setRichText(await writing(slide, shape), shape, operation.paragraphs as PresentationParagraph[]);
      cleanupSlideHyperlinkRelationships(deck, slide.partName, (await deck.office.xml(slide.partName)).root);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-object-link") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      const owner = shape && firstDescendant(shape, PML_NAMESPACE, "cNvPr");
      if (!owner) throw new PptxLensError("PPTX_SHAPE_MISSING", "The object receiving the link no longer exists on this slide.");
      const requestedLink = normalizePresentationHyperlink(operation.hyperlink);
      const nativeLink = requestedLink?.kind === "slide"
        ? { kind: "slide" as const, slideId: born.get(requestedLink.slideId) ?? requestedLink.slideId }
        : requestedLink;
      setHyperlink(deck, slide.partName, owner, nativeLink);
      cleanupSlideHyperlinkRelationships(deck, slide.partName, (await deck.office.xml(slide.partName)).root);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-shape-style") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_SHAPE_MISSING", "The shape being formatted no longer exists on this slide.");
      setShapeStyle(shape, operation.style);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "fit-image") {
      await fitPicture(deck, slide.partName, requireShape(slide, operation.shapeId, "PPTX_IMAGE_MISSING", "The picture being changed no longer exists on this slide."), operation);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-image-crop") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_IMAGE_MISSING", "The picture being cropped no longer exists on this slide.");
      setImageCrop(shape, operation.crop);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-table-cell-format") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_TABLE_MISSING", "The table being formatted no longer exists on this slide.");
      setTableCellFormat(shape, operation.row, operation.column, operation.format);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "arrange-table") {
      arrangeTable(requireShape(slide, operation.shapeId, "PPTX_TABLE_MISSING", "The table being changed no longer exists on this slide."), operation);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-table-cell-text") {
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (!shape) throw new PptxLensError("PPTX_TABLE_MISSING", "The table being edited no longer exists on this slide.");
      if (operation.paragraphs) setRichText(await writing(slide, shape), tableCellAt(shape, operation.row, operation.column), operation.paragraphs as PresentationParagraph[]);
      else setTableCellText(shape, operation.row, operation.column, operation.text);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "set-chart") {
      await setChartContent(deck, slide.partName, requireShape(slide, operation.shapeId, "PPTX_CHART_MISSING", "The chart being changed no longer exists on this slide."), operation);
    }
    else if (operation.kind === "set-object-state") {
      if (operation.readingOrder !== undefined) moveShapeToOrder(slide.root(), operation.shapeId, operation.readingOrder);
      const shape = shapeIn(slide.root(), operation.shapeId);
      if (shape && operation.hidden !== undefined) setObjectHidden(shape, operation.hidden);
      if (shape && operation.locked !== undefined) setObjectLocked(shape, operation.locked);
      deck.office.markDirty(slide.partName);
    }
    else if (operation.kind === "remove-object") {
      removeShape(slide.root(), operation.shapeId);
      cleanupSlideHyperlinkRelationships(deck, slide.partName, slide.root());
      deck.office.markDirty(slide.partName);
    }
    else { throw new PptxLensError("PPTX_OPERATION_UNSUPPORTED", `Unsupported PowerPoint operation ${(operation as { kind: string }).kind}.`); }
  }
  const slides = new Set(deck.slides().map((slide) => slide.partName));
  for (const [partName, { id, title }] of named) {
    if (!slides.has(partName)) continue;
    const slide = deck.slides().find((candidate) => candidate.partName === partName)!;
    writeSlideMark(slide.root(), { id, title, nativeTitle: nativeSlideTitle(slide) });
    deck.office.markDirty(partName);
  }
  for (const [shape, { slide, object, made }] of marked) {
    if (!slides.has(slide.partName) || !shape.parent) continue;
    const read = await nativeReading(deck, slide.partName, shape, await slideContext(deck, slide, canvas, inheritedCache));
    // One the file already numbers for the page needs no other name.
    const id = object.id.startsWith(NATIVE_SLIDE) ? undefined : object.id;
    writeObjectMark(shape, { id, digest: await drawnDigest(read.type, read.content), made, authored: authoredObject(object) });
  }
  return deck.save();
}

export const pptxLens: SpectraLens<PptxProjection, PptxSemanticDelta> = {
  format: "pptx",
  async open(payload, profile = "strict-native"): Promise<LensOpenResult<PptxProjection>> { let deck: Presentation; let safePayload: Uint8Array; try { safePayload = await prepareBoundedArchiveBytes(payload, OFFICE_ARCHIVE_LIMITS); deck = await Presentation.open(safePayload); } catch (error) { throw new PptxLensError("PPTX_CORRUPT", `This PowerPoint package could not be opened safely.${error instanceof Error ? ` (${error.message})` : ""}`); } const { projection, fidelityMap } = await projectPresentation(deck, profile); return { projection, fidelityMap, preservedCarry: { version: 1, format: projection.nativeBinding.format, profile, basePayloadHash: await sha256Payload(payload), payload, safePayload, projection }, capabilities: this.capabilities(profile, fidelityMap) }; },
  async mutate(carry, delta, options) { return applyDelta(carry, delta, options as PptxMediaWriteOptions | undefined); },
  async materialize({ projection, carry, options }) {
    const operations = pptxOperationsBetween(carry.projection, projection);
    return operations.length ? applyDelta(carry, { kind: "ai-edit", operations }, options as PptxMediaWriteOptions | undefined) : carry.payload; },
  async diffExternal(payloadA, payloadB): Promise<LensExternalDiff> { const [before, after, comparison] = await Promise.all([this.open(payloadA), this.open(payloadB), comparePackages(payloadA, payloadB)]); const previous = new Map(before.projection.slides.map((slide) => [slide.id, slide])); const changes: LensExternalDiff["changes"] = []; for (const slide of after.projection.slides) { const old = previous.get(slide.id); previous.delete(slide.id); if (!old) changes.push({ regionId: slide.id, kind: "insert", after: slide }); else if (JSON.stringify(old) !== JSON.stringify(slide)) changes.push({ regionId: slide.id, kind: "update", before: old, after: slide }); } for (const slide of previous.values()) changes.push({ regionId: slide.id, kind: "delete", before: slide }); const changedParts = comparison.parts.filter((part) => part.verdict !== "identical").map((part) => `/${part.name}`); const semanticParts = ["/ppt/presentation.xml", ...after.projection.slides.flatMap((slide) => [slide.partName ?? slide.id.replace(NATIVE_SLIDE, ""), ...(slide.notesPartName ? [slide.notesPartName] : [])])]; const modeled = new Set([...semanticParts, ...semanticParts.map(relationshipsPartName)]); const preservedPartChanges = changedParts.filter((part) => !modeled.has(part) && !/^\/ppt\/notesMasters\//i.test(part)); return { changes, changedParts, preservedPartChanges }; },
  capabilities(profile, _fidelityMap): LensCapabilitySet { const strict = profile === "strict-native"; return { profile, human: [{ id: "edit-slide-title", available: true }, { id: "edit-slide-text", available: true }, { id: "format-rich-text", available: true }, { id: "set-object-link", available: true }, { id: "format-shape", available: true }, { id: "format-table-cell", available: true }, { id: "edit-native-chart", available: true }, { id: "crop-image", available: true }, { id: "insert-image", available: true }, { id: "replace-image", available: true }, { id: "add-basic-text-box", available: true }, { id: "add-slide-on-existing-layout", available: true }, { id: "duplicate-slide", available: true }, { id: "remove-slide", available: true }, { id: "reorder-slides", available: true }, { id: "remove-object", available: true }, { id: "set-slide-hidden", available: true }, { id: "edit-speaker-notes", available: true }, { id: "describe-shape", available: true }, { id: "move-and-resize-shape", available: true }, { id: "edit-native-transition", available: true, reason: "Fade, leftward Push and Dissolve use native effects and exact durations. Unmodeled transitions stay protected on their own slides." }, strict ? { id: "apply-spectra-only-transition", available: false, reason: "This transition has no exact PowerPoint representation in strict native mode." } : { id: "apply-spectra-only-transition", available: true }], aiOperations: ["set_slide_title", "set_slide_text", "format_rich_text", "set_object_link", "set_shape_style", "set_table_cell_format", "set_chart", "crop_image", "insert_image", "replace_image", "add_text_box", "write_speaker_notes", "set_slide_hidden", "set_alt_text", "move_object", "resize_object", "set_transition", "add_slide", "duplicate_slide", "delete_slide", "delete_object", "reorder_slides"] }; },
};
