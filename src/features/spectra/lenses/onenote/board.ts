/**
 * A OneNote family as a board: each page a board page, each outline a text
 * note in Markdown, each picture an image, files a locked card, and the
 * handwriting as ink, grouped into drawings of strokes that touch.
 *
 * Identity never leaves as an id: pages are `pg_<key>`, objects `on_<key>`
 * with `provenance.sourceId = key`, strokes carry `n = key` (hash.ts).
 * OneNote places a stroke by its Position and Size; the stroke's own points
 * are mapped into that box (spike run 4), so a stroke moved in OneNote opens
 * where OneNote shows it.
 */
import { boundsOf, inkNodeFrame, packInto, type InkPoints, type InkStroke } from "../../whiteboard/ink";
import type { WhiteboardContent, WhiteboardNode } from "../../whiteboard/model";
import { nativeKey, nodeIdFor, ONENOTE_SOURCE, pageIdFor } from "./hash";
import type { InkShape } from "./ink-identity";
import { decodeIsf, HIMETRIC_PER_POINT } from "./isf";
import { linesMarkdown, outlineLines, pageStyles } from "./outline";
import { blobOf, type FamilyPackage, type FamilyPage } from "./package";
import { child, elements, textOf, walk, type XmlElement } from "./xml";

export const PX_PER_PT = 4 / 3;
/** Strokes closer than this (18 pt) are one drawing. */
const INK_GAP = { x: 12, y: 8 };
const MAX_GROUP_STROKES = 80;
const MAX_GROUP_PX = { width: 360, height: 96 };

export type OnenoteBoardPage = WhiteboardContent["pages"][number] & { level?: number };
export type OnenoteLayer = WhiteboardContent["layers"][number] & { origin?: "native" };
export type OnenoteBoard = Omit<WhiteboardContent, "pages" | "layers"> & { pages: OnenoteBoardPage[]; layers: OnenoteLayer[] };

export const nativeLayerId = (pageId: string) => `ly_${pageId.slice(3)}`;
export const notesLayerId = (pageId: string) => `ly_${pageId.slice(3)}_mine`;

export type NativeStroke = {
  key: string;
  element: XmlElement;
  points: InkPoints;
  tool: "pen" | "highlighter";
  color: string;
  width: number;
  z: number;
};

export type OpenedPage = {
  page: FamilyPage;
  boardId: string;
  /** Native objects on the page by key. */
  objects: Map<string, XmlElement>;
  strokes: Map<string, NativeStroke>;
  /** Handwriting OneNote keeps inside its notes: what it looks like, not where it is. */
  textInk: InkShape[];
};

function num(value: string | undefined, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function placement(element: XmlElement) {
  const position = child(element, "one:Position");
  const size = child(element, "one:Size");
  return {
    x: num(position?.attrs.x) * PX_PER_PT,
    y: num(position?.attrs.y) * PX_PER_PT,
    z: num(position?.attrs.z),
    width: num(size?.attrs.width) * PX_PER_PT,
    height: num(size?.attrs.height) * PX_PER_PT,
    hasSize: Boolean(size),
  };
}

/** A stroke's points on the board, placed by its Position and Size. */
export function nativeStrokes(pkg: FamilyPackage, page: FamilyPage): Map<string, NativeStroke> {
  const out = new Map<string, NativeStroke>();
  for (const element of elements(page.xml, "one:InkDrawing")) {
    const id = element.attrs.objectID;
    const blob = blobOf(pkg, element);
    if (!id || !blob) continue;
    let decoded;
    try {
      decoded = decodeIsf(blob.bytes);
    } catch {
      continue;
    }
    if (decoded.length !== 1) continue;
    const stroke = decoded[0]!;
    const box = placement(element);
    const bounds = boundsOf(stroke);
    const sx = box.hasSize && bounds.width > 0 ? box.width / bounds.width : PX_PER_PT / HIMETRIC_PER_POINT;
    const sy = box.hasSize && bounds.height > 0 ? box.height / bounds.height : PX_PER_PT / HIMETRIC_PER_POINT;
    const x = stroke.x.map((value) => box.x + (value - bounds.x) * sx);
    const y = stroke.y.map((value) => box.y + (value - bounds.y) * sy);
    const key = nativeKey(id);
    out.set(key, {
      key,
      element,
      points: { x, y, ...(stroke.pressure && !stroke.attrs.ignorePressure ? { pressure: stroke.pressure } : {}) },
      tool: stroke.attrs.highlighter ? "highlighter" : "pen",
      color: stroke.attrs.color,
      width: Math.max(0.5, (stroke.attrs.width / HIMETRIC_PER_POINT) * PX_PER_PT),
      z: box.z,
    });
  }
  return out;
}

/** The strokes of the handwriting inside a page's notes. */
function inkInNotes(pkg: FamilyPackage, page: FamilyPage, boardId: string): InkShape[] {
  const out: InkShape[] = [];
  const scale = PX_PER_PT / HIMETRIC_PER_POINT;
  for (const outline of elements(page.xml, "one:Outline")) walk(outline, (element) => {
    if (element.name !== "one:InkWord") return;
    const blob = blobOf(pkg, element);
    if (!blob) return;
    let strokes: ReturnType<typeof decodeIsf>;
    try {
      strokes = decodeIsf(blob.bytes);
    } catch {
      return;
    }
    for (const stroke of strokes) out.push({
      pageId: boardId, tool: stroke.attrs.highlighter ? "highlighter" : "pen", color: stroke.attrs.color.toLowerCase(),
      points: { x: stroke.x.map((value) => value * scale), y: stroke.y.map((value) => value * scale) },
    });
  });
  return out;
}

/** Strokes that touch are one drawing, within a size a person would move as one. */
export function groupStrokes(strokes: NativeStroke[], printouts: readonly { x: number; y: number; width: number; height: number }[] = []) {
  const parent = strokes.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index]!)));
  const bounds = strokes.map((stroke) => boundsOf(stroke.points));
  const paper = bounds.map((box) => {
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    return printouts.findIndex((rect) => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height);
  });
  const groups = strokes.map((_, index) => ({ ...bounds[index]!, count: 1 }));
  const order = strokes.map((_, index) => index).sort((a, b) => bounds[a]!.x - bounds[b]!.x);
  for (let a = 0; a < order.length; a += 1) {
    const i = order[a]!;
    const bi = bounds[i]!;
    for (let b = a + 1; b < order.length; b += 1) {
      const j = order[b]!;
      const bj = bounds[j]!;
      if (bj.x > bi.x + bi.width + INK_GAP.x) break;
      if (paper[i] !== paper[j] || strokes[i]!.tool !== strokes[j]!.tool) continue;
      if (bj.y > bi.y + bi.height + INK_GAP.y || bi.y > bj.y + bj.height + INK_GAP.y) continue;
      const ri = find(i), rj = find(j);
      if (ri === rj) continue;
      const gi = groups[ri]!, gj = groups[rj]!;
      const x = Math.min(gi.x, gj.x), y = Math.min(gi.y, gj.y);
      const width = Math.max(gi.x + gi.width, gj.x + gj.width) - x;
      const height = Math.max(gi.y + gi.height, gj.y + gj.height) - y;
      if (gi.count + gj.count > MAX_GROUP_STROKES || width > MAX_GROUP_PX.width || height > MAX_GROUP_PX.height) continue;
      parent[rj] = ri;
      groups[ri] = { x, y, width, height, count: gi.count + gj.count };
    }
  }
  const byRoot = new Map<number, NativeStroke[]>();
  strokes.forEach((stroke, index) => {
    const root = find(index);
    const group = byRoot.get(root);
    if (group) group.push(stroke);
    else byRoot.set(root, [stroke]);
  });
  return [...byRoot.values()];
}

export function inkNode(strokes: Array<{ key?: string; id: string; points: InkPoints; tool: InkStroke["tool"]; color: string; width: number }>, pageId: string, layerId: string, z: number, id: string): WhiteboardNode {
  const frame = inkNodeFrame(strokes);
  const content = packInto(frame, strokes.map(({ key, id: strokeId, points, tool, color, width }) => ({
    id: strokeId, ...(key ? { n: key } : {}), tool, color, width: Math.round(width * 100) / 100, points,
  })));
  return {
    id,
    type: "drawing",
    pageId,
    layerId,
    ...frame,
    rotation: 0,
    zIndex: z,
    content,
    semanticLabel: "Ink",
  };
}

/** A PNG, JPEG, GIF or BMP's size in pixels, read from its header. */
export function pixelSize(bytes: Uint8Array | undefined): { width: number; height: number } | undefined {
  if (!bytes || bytes.length < 26) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return { width: view.getUint32(16), height: view.getUint32(20) };
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return { width: Math.abs(view.getInt32(18, true)), height: Math.abs(view.getInt32(22, true)) };
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let at = 2; at + 9 < bytes.length;) {
      if (bytes[at] !== 0xff) return undefined;
      const marker = bytes[at + 1]!;
      const length = view.getUint16(at + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
      at += 2 + length;
    }
  }
  return undefined;
}

/** One line of the words OneNote read in a picture, its box a share of the picture's (x, y, width, height). */
export type PrintoutLine = { text: string; box: [number, number, number, number] };

const share = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;

/**
 * The words OneNote recognised in a picture or printout, line by line, each
 * with where it sits. They let the board, search and Spectra's AI read a
 * printed poem and mark one of its lines, as a person would with a pen.
 */
export function printoutLines(image: XmlElement, pkg?: FamilyPackage): PrintoutLine[] | undefined {
  const ocr = child(image, "one:OCRData");
  const size = child(image, "one:Size");
  // OneNote reads the words in the picture's own points (its pixels at 96
  // dpi), whatever size the picture is shown at on the page.
  const blob = pkg ? blobOf(pkg, image) : undefined;
  const natural = blob ? pixelSize(pkg!.blobs.get(blob.sha)) : undefined;
  const width = natural ? natural.width * 0.75 : num(size?.attrs.width);
  const height = natural ? natural.height * 0.75 : num(size?.attrs.height);
  if (!ocr || !(width > 0) || !(height > 0)) return undefined;
  const words = textOf(child(ocr, "one:OCRText") ?? { name: "", attrs: {}, children: [] });
  const tokens = elements(ocr, "one:OCRToken")
    .map((token) => ({ start: num(token.attrs.startPos, -1), line: token.attrs.line ?? "0",
      x: num(token.attrs.x), y: num(token.attrs.y), w: num(token.attrs.width), h: num(token.attrs.height) }))
    .filter((token) => token.start >= 0)
    .sort((a, b) => a.start - b.start);
  if (!tokens.length || !words) return undefined;
  const lines = new Map<string, { text: string[]; left: number; top: number; right: number; bottom: number }>();
  tokens.forEach((token, index) => {
    const text = words.slice(token.start, tokens[index + 1]?.start ?? words.length).trim();
    if (!text) return;
    const line = lines.get(token.line) ?? { text: [], left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    line.text.push(text);
    line.left = Math.min(line.left, token.x);
    line.top = Math.min(line.top, token.y);
    line.right = Math.max(line.right, token.x + token.w);
    line.bottom = Math.max(line.bottom, token.y + token.h);
    lines.set(token.line, line);
  });
  const out = [...lines.values()].slice(0, 400).map((line) => ({
    text: line.text.join(" ").replace(/\s+/g, " ").slice(0, 400),
    box: [share(line.left / width), share(line.top / height), share((line.right - line.left) / width), share((line.bottom - line.top) / height)] as PrintoutLine["box"],
  }));
  return out.length ? out : undefined;
}

/**
 * The words read in the printouts inside an outline (a printout dropped into
 * a note sits in one). When the first thing in the note is that one picture,
 * its frame in the note is known too, so its words can be marked in place.
 */
function outlinePrintout(outline: XmlElement, width: number, height: number, pkg: FamilyPackage) {
  const images: XmlElement[] = [];
  walk(outline, (element) => { if (element.name === "one:Image" && child(element, "one:OCRData")) images.push(element); });
  const lines = images.flatMap((image) => printoutLines(image, pkg) ?? []).slice(0, 400);
  if (!lines.length) return undefined;
  const firstOe = elements(child(outline, "one:OEChildren") ?? { name: "", attrs: {}, children: [] }, "one:OE")[0];
  const first = images.length === 1 && firstOe && elements(firstOe, "one:Image")[0] === images[0] ? images[0] : undefined;
  const size = first && child(first, "one:Size");
  const frame = size && num(size.attrs.width) > 0 && num(size.attrs.height) > 0
    ? [0, 0, share(num(size.attrs.width) * PX_PER_PT / width), share(num(size.attrs.height) * PX_PER_PT / height)] as PrintoutLine["box"]
    : undefined;
  return { printoutLines: lines, ...(frame ? { printoutFrame: frame } : {}) };
}

function fileName(element: XmlElement) {
  return element.attrs.preferredName || element.attrs.pathSource?.split(/[\\/]/).pop() || "File";
}

/** The page's body type (its "p" style), so outlines wrap where OneNote wraps them. */
function bodyType(page: XmlElement) {
  const def = elements(page, "one:QuickStyleDef").find((candidate) => candidate.attrs.name?.toLowerCase() === "p");
  const points = Number(def?.attrs.fontSize);
  const family = def?.attrs.font?.replace(/[^\w \-]/g, "").trim();
  return { fontSize: Math.round((points > 0 && points < 200 ? points : 11) * PX_PER_PT * 100) / 100, fontFamily: family || "Calibri" };
}

export function openPage(pkg: FamilyPackage, page: FamilyPage, readOnly: boolean) {
  const boardId = pageIdFor(page.id);
  const layerId = nativeLayerId(boardId);
  const styles = pageStyles(page.xml);
  const body = bodyType(page.xml);
  const nodes: WhiteboardNode[] = [];
  const printouts: Array<{ x: number; y: number; width: number; height: number }> = [];
  const objects = new Map<string, XmlElement>();
  const provenance = (key: string) => ({ source: ONENOTE_SOURCE, sourceId: key });
  const text: string[] = [];
  for (const element of elements(page.xml)) {
    const id = element.attrs.objectID;
    if (!id) continue;
    const key = nativeKey(id);
    objects.set(key, element);
    const box = placement(element);
    if (element.name === "one:Outline") {
      const markdown = linesMarkdown(outlineLines(element, styles));
      text.push(markdown);
      const lines = Math.max(1, markdown.split("\n").length);
      const width = Math.max(40, box.width || 320), height = Math.max(28, box.height || lines * 22);
      const printed = outlinePrintout(element, width, height, pkg);
      if (printed) text.push(printed.printoutLines.map((line) => line.text).join(" "));
      if (printed?.printoutFrame) {
        const [x, y, w, h] = printed.printoutFrame;
        printouts.push({ x: box.x + x * width, y: box.y + y * height, width: w * width, height: h * height });
      }
      nodes.push({
        id: nodeIdFor(id), type: "text", pageId: boardId, layerId,
        x: box.x, y: box.y,
        width, height,
        rotation: 0, zIndex: box.z,
        content: { text: markdown, ...(printed ?? {}) },
        style: { color: "var(--text-primary)", fontSize: body.fontSize, fontFamily: body.fontFamily, fontWeight: 400 },
        semanticLabel: "Text",
        provenance: provenance(key),
      });
    } else if (element.name === "one:Image") {
      const blob = blobOf(pkg, element);
      const lines = printoutLines(element, pkg);
      if (lines) text.push(lines.map((line) => line.text).join(" "));
      printouts.push({ x: box.x, y: box.y, width: Math.max(20, box.width || 160), height: Math.max(20, box.height || 120) });
      nodes.push({
        id: nodeIdFor(id), type: "image", pageId: boardId, layerId,
        x: box.x, y: box.y, width: Math.max(20, box.width || 160), height: Math.max(20, box.height || 120),
        rotation: 0, zIndex: box.z,
        content: {
          ...(blob ? { nativeBlob: blob.sha } : { nativeUnavailable: true }),
          name: element.attrs.alt || "Picture",
          ...(lines ? { printoutLines: lines } : {}),
        },
        semanticLabel: element.attrs.alt || "Picture",
        provenance: provenance(key),
      });
    } else if (element.name === "one:InsertedFile" || element.name === "one:MediaFile") {
      nodes.push({
        id: nodeIdFor(id), type: "card", pageId: boardId, layerId,
        x: box.x, y: box.y, width: 240, height: 96, rotation: 0, zIndex: box.z,
        content: { kind: "onenote-attachment", title: fileName(element), text: element.name === "one:MediaFile" ? "Recording in OneNote" : "File in OneNote" },
        style: { fill: "var(--card-paper)", stroke: "var(--card-border)" },
        semanticLabel: fileName(element),
        locked: true,
        provenance: provenance(key),
      });
    }
  }
  const strokes = nativeStrokes(pkg, page);
  for (const group of groupStrokes([...strokes.values()], printouts)) {
    const first = group.map((stroke) => stroke.key).sort()[0]!;
    nodes.push({
      ...inkNode(group.map((stroke) => ({ key: stroke.key, id: `k_${stroke.key}`, points: stroke.points, tool: stroke.tool, color: stroke.color, width: stroke.width })),
        boardId, layerId, Math.max(...group.map((stroke) => stroke.z)), `on_${first}`),
      provenance: provenance(`ink:${first}`),
    });
  }
  const title = textOf(child(page.xml, "one:Title") ?? page.xml).trim() || page.title || "Untitled page";
  return {
    opened: { page, boardId, objects, strokes, textInk: inkInNotes(pkg, page, boardId) } satisfies OpenedPage,
    page: { id: boardId, name: title.slice(0, 120), ...(page.level > 1 ? { level: page.level } : {}) } satisfies OnenoteBoardPage,
    layers: [
      { id: layerId, pageId: boardId, name: "OneNote", visible: true, locked: readOnly, origin: "native" as const },
      ...(readOnly ? [{ id: notesLayerId(boardId), pageId: boardId, name: "My notes", visible: true, locked: false }] : []),
    ] satisfies OnenoteLayer[],
    nodes,
    text: [title, ...text].join("\n"),
  };
}

export type OpenedFamily = {
  content: OnenoteBoard;
  pages: OpenedPage[];
  readOnly: boolean;
  textIndex: string;
  stats: { pages: number; outlines: number; images: number; strokes: number; files: number; unavailable: number };
};

export function openFamily(pkg: FamilyPackage): OpenedFamily {
  const readOnly = pkg.manifest.access === "read-only";
  const opened = pkg.pages.map((page) => openPage(pkg, page, readOnly));
  const nodes = opened.flatMap((page) => page.nodes);
  const zOrder = nodes.slice().sort((a, b) => a.zIndex - b.zIndex).map((node) => node.id);
  const count = (type: string) => nodes.filter((node) => node.type === type).length;
  return {
    content: {
      viewport: { x: 0, y: 0, zoom: 1, pageId: opened[0]!.page.id },
      pages: opened.map((page) => page.page),
      nodes,
      edges: [],
      layers: opened.flatMap((page) => page.layers),
      zOrder,
      // OneNote's "automatic" page colour: the board's own paper, light or dark.
      settings: { gridSize: 24, snapToGrid: false, showGrid: false },
    },
    pages: opened.map((page) => page.opened),
    readOnly,
    textIndex: opened.map((page) => page.text).join("\n\n").slice(0, 200_000),
    stats: {
      pages: opened.length,
      outlines: count("text"),
      images: count("image"),
      strokes: opened.reduce((total, page) => total + page.opened.strokes.size, 0),
      files: count("card"),
      unavailable: nodes.filter((node) => node.type === "image" && (node.content as { nativeUnavailable?: boolean }).nativeUnavailable).length,
    },
  };
}
