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
import { decodeIsf, HIMETRIC_PER_POINT } from "./isf";
import { linesMarkdown, outlineLines, pageStyles } from "./outline";
import { blobOf, type FamilyPackage, type FamilyPage } from "./package";
import { child, elements, textOf, type XmlElement } from "./xml";

export const PX_PER_PT = 4 / 3;
/** Strokes closer than this (18 pt) are one drawing. */
const TOUCH_PX = 24;
const MAX_GROUP_STROKES = 400;
const MAX_GROUP_PX = { width: 1600, height: 1070 };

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

/** Strokes that touch are one drawing, within a size a person would move as one. */
export function groupStrokes(strokes: NativeStroke[]) {
  const parent = strokes.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index]!)));
  const bounds = strokes.map((stroke) => boundsOf(stroke.points));
  const groups = strokes.map((_, index) => ({ ...bounds[index]!, count: 1 }));
  const order = strokes.map((_, index) => index).sort((a, b) => bounds[a]!.x - bounds[b]!.x);
  for (let a = 0; a < order.length; a += 1) {
    const i = order[a]!;
    const bi = bounds[i]!;
    for (let b = a + 1; b < order.length; b += 1) {
      const j = order[b]!;
      const bj = bounds[j]!;
      if (bj.x > bi.x + bi.width + TOUCH_PX) break;
      if (bj.y > bi.y + bi.height + TOUCH_PX || bi.y > bj.y + bj.height + TOUCH_PX) continue;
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
    byRoot.set(root, [...(byRoot.get(root) ?? []), stroke]);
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

function fileName(element: XmlElement) {
  return element.attrs.preferredName || element.attrs.pathSource?.split(/[\\/]/).pop() || "File";
}

export function openPage(pkg: FamilyPackage, page: FamilyPage, readOnly: boolean) {
  const boardId = pageIdFor(page.id);
  const layerId = nativeLayerId(boardId);
  const styles = pageStyles(page.xml);
  const nodes: WhiteboardNode[] = [];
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
      nodes.push({
        id: nodeIdFor(id), type: "text", pageId: boardId, layerId,
        x: box.x, y: box.y,
        width: Math.max(40, box.width || 320),
        height: Math.max(28, box.height || lines * 22),
        rotation: 0, zIndex: box.z,
        content: { text: markdown },
        style: { color: "var(--text-primary)", fontSize: 15, fontWeight: 400 },
        semanticLabel: "Text",
        provenance: provenance(key),
      });
    } else if (element.name === "one:Image") {
      const blob = blobOf(pkg, element);
      nodes.push({
        id: nodeIdFor(id), type: "image", pageId: boardId, layerId,
        x: box.x, y: box.y, width: Math.max(20, box.width || 160), height: Math.max(20, box.height || 120),
        rotation: 0, zIndex: box.z,
        content: blob ? { nativeBlob: blob.sha, name: element.attrs.alt || "Picture" } : { nativeUnavailable: true, name: element.attrs.alt || "Picture" },
        semanticLabel: element.attrs.alt || "Picture",
        provenance: provenance(key),
      });
    } else if (element.name === "one:InsertedFile" || element.name === "one:MediaFile") {
      nodes.push({
        id: nodeIdFor(id), type: "card", pageId: boardId, layerId,
        x: box.x, y: box.y, width: 240, height: 96, rotation: 0, zIndex: box.z,
        content: { title: fileName(element), text: element.name === "one:MediaFile" ? "Recording in OneNote" : "File in OneNote" },
        style: { fill: "var(--card-paper)", stroke: "var(--card-border)" },
        semanticLabel: fileName(element),
        locked: true,
        provenance: provenance(key),
      });
    }
  }
  const strokes = nativeStrokes(pkg, page);
  for (const group of groupStrokes([...strokes.values()])) {
    const first = group.map((stroke) => stroke.key).sort()[0]!;
    nodes.push({
      ...inkNode(group.map((stroke) => ({ key: stroke.key, id: `k_${stroke.key}`, points: stroke.points, tool: stroke.tool, color: stroke.color, width: stroke.width })),
        boardId, layerId, Math.max(...group.map((stroke) => stroke.z)), `on_${first}`),
      provenance: provenance(`ink:${first}`),
    });
  }
  const title = textOf(child(page.xml, "one:Title") ?? page.xml).trim() || page.title || "Untitled page";
  return {
    opened: { page, boardId, objects, strokes } satisfies OpenedPage,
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
      // A OneNote page is white paper; this is stored board data, not a style.
      // eslint-disable-next-line spectra/no-raw-hex-in-styles
      settings: { gridSize: 24, snapToGrid: false, showGrid: false, canvasColor: "#ffffff" },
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
