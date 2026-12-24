import {
  normalizePresentationContent,
  presentationObjectParagraphs,
  presentationObjectText,
  type PresentationObject,
  type PresentationSlide,
  type PresentationTableCell,
} from "./model";
import { LINE_SHAPE, lineLook } from "./lines";
import { cellParagraphs, changeTable, emptyCellLook, withCellParagraphs, type TableCellAt } from "./table";

/*
 * What is copied from a slide and pasted onto one. The objects travel whole
 * inside the clipboard's own HTML, so they paste into another deck, another
 * tab or another window; anywhere else the same HTML reads as their words, and
 * a table as a table.
 */

const MARK = "data-spectra-slide";
export type CarriedObjects = { from: string; objects: PresentationObject[] };

/** The objects chosen on a slide, a group with all it holds. */
export function pickedObjects(slide: PresentationSlide, ids: readonly string[]): PresentationObject[] {
  const picked = new Set(ids);
  for (let found = true; found; ) {
    found = false;
    for (const object of slide.objects)
      if (object.parentId && picked.has(object.parentId) && !picked.has(object.id)) { picked.add(object.id); found = true; }
  }
  return slide.objects.filter((object) => picked.has(object.id));
}

const escaped = (words: string) => words.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const cellText = (cell: PresentationTableCell | string) => typeof cell === "string" ? cell : cell.text;

function tableRowsOf(object: PresentationObject) {
  const rows = object.type === "table" ? (object.content as { rows?: unknown } | null)?.rows : undefined;
  return Array.isArray(rows) ? (rows as Array<Array<PresentationTableCell | string>>).map((row) => row.map(cellText)) : undefined;
}

export function clipboardOf(from: string, objects: readonly PresentationObject[]): { text: string; html: string } {
  const parts = objects.flatMap((object) => {
    const rows = tableRowsOf(object);
    if (rows) return [{
      text: rows.map((row) => row.map((cell) => cell.replaceAll("\n", " ")).join("\t")).join("\n"),
      html: `<table>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escaped(cell).replaceAll("\n", "<br>")}</td>`).join("")}</tr>`).join("")}</table>`,
    }];
    const chart = object.type === "chart" ? (object.content as { title?: string } | null)?.title : undefined;
    const words = object.type === "text" || object.type === "shape" ? presentationObjectText(object) : chart ?? object.altText ?? "";
    return words.trim() ? [{ text: words, html: words.split("\n").map((line) => `<p>${escaped(line)}</p>`).join("") }] : [];
  });
  return {
    // Never empty: a clipboard with no text would paste what was copied before.
    text: parts.map((part) => part.text).join("\n") || " ",
    html: `<div ${MARK}="${encodeURIComponent(JSON.stringify({ from, objects }))}">${parts.map((part) => part.html).join("") || "&nbsp;"}</div>`,
  };
}

/** The slide objects some pasted HTML brings. What came through the clipboard is read as any outside data is. */
export function carriedObjects(html: string): CarriedObjects | undefined {
  const held = new RegExp(`${MARK}="([^"]+)"`).exec(html)?.[1];
  if (!held) return undefined;
  try {
    const { from, objects } = JSON.parse(decodeURIComponent(held)) as { from?: unknown; objects?: unknown };
    if (typeof from !== "string" || !Array.isArray(objects)) return undefined;
    const read = normalizePresentationContent({ slides: [{ id: "carried", title: "", objects }] }).slides[0]!.objects;
    return read.length ? { from, objects: read } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Copies for a slide: their own ids, in front of what is there, and a step
 * aside where one would hide the very thing it was made from.
 */
export function copiesFor(slide: PresentationSlide, objects: readonly PresentationObject[], newId: () => string, canvasHeight = 562.5): PresentationObject[] {
  const ids = new Map(objects.map((object) => [object.id, newId()]));
  const lead = objects.filter((object) => !object.parentId || !ids.has(object.parentId));
  const hidden = (step: number) => lead.some((object) => slide.objects.some((other) => other.type === object.type && Math.abs(other.x - object.x - step) < 5 && Math.abs(other.y - object.y - step) < 5));
  let step = 0;
  while (step < 400 && hidden(step)) step += 20;
  // Kept on the slide, all together.
  const right = Math.max(...objects.map((object) => object.x + object.width)), bottom = Math.max(...objects.map((object) => object.y + object.height));
  const left = Math.min(...objects.map((object) => object.x)), top = Math.min(...objects.map((object) => object.y));
  const across = Math.max(-left, Math.min(step, 1_000 - right)), down = Math.max(-top, Math.min(step, canvasHeight - bottom));
  const front = Math.max(-1, ...slide.objects.map((object, index) => object.readingOrder ?? index)) + 1;
  const order = [...objects].sort((one, other) => (one.readingOrder ?? 0) - (other.readingOrder ?? 0));
  return objects.map((object) => {
    const { parentId, ...own } = structuredClone(object);
    const content = own.content as { childIds?: unknown } | null;
    return {
      ...own,
      id: ids.get(object.id)!,
      x: object.x + across,
      y: object.y + down,
      readingOrder: front + order.indexOf(object),
      ...(parentId && ids.has(parentId) ? { parentId: ids.get(parentId) } : {}),
      ...(content && Array.isArray(content.childIds) ? { content: { ...content, childIds: content.childIds.flatMap((id) => ids.get(String(id)) ?? []) } } : {}),
    };
  });
}

/** How a graph from a PowerPoint file is drawn, which goes with it wherever it is put. */
const DRAWN = new Set(["nativeColors", "nativeChart", "nativeHole", "nativeLegend", "nativeTextSize"]);

/**
 * An object as it stands without the PowerPoint file it was in: its words keep
 * the look the file gave them, a shape its fill and outline, and nothing points
 * back into a file the other deck doesn't have.
 */
export function apartFromFile(object: PresentationObject): PresentationObject {
  const content = object.content && typeof object.content === "object" && !Array.isArray(object.content) ? (object.content as Record<string, unknown>) : undefined;
  if (!content) return structuredClone(object);
  const look = content.nativeLook as { fontSize?: number; fontWeight?: number; color?: string; italic?: true; fontFamily?: string; align?: "center" | "right" | "justify" } | undefined;
  const appearance = content.nativeAppearance as { fill?: string; line?: string; lineWidth?: number } | undefined;
  const line = content.nativeAppearance ? lineLook(object) : undefined;
  if (line) {
    const { color, width, ...way } = line;
    return { ...structuredClone(object), type: "shape", content: { text: "" }, style: { ...object.style, shape: LINE_SHAPE, ...(color ? { stroke: color } : {}), strokeWidth: width, line: way } };
  }
  const kept = Object.fromEntries(Object.entries(content).filter(([key]) => !key.startsWith("native") || (object.type === "chart" && DRAWN.has(key))));
  const style = {
    ...(appearance?.fill && appearance.fill !== "none" ? { fill: appearance.fill } : {}),
    ...(appearance?.line && appearance.line !== "none" ? { stroke: appearance.line, strokeWidth: appearance.lineWidth ?? 1 } : {}),
    ...object.style,
  };
  const hyperlink = object.hyperlink && typeof object.hyperlink === "object" && object.hyperlink.kind === "slide" ? undefined : object.hyperlink;
  const apart: PresentationObject = { ...structuredClone(object), content: structuredClone(kept), ...(Object.keys(style).length ? { style } : {}) };
  if (hyperlink === undefined) delete apart.hyperlink;
  if (!look || object.type !== "text") return apart;
  const words = {
    ...(look.fontSize ? { fontSizePt: look.fontSize } : {}),
    ...(look.fontWeight && look.fontWeight >= 600 ? { bold: true } : {}),
    ...(look.italic ? { italic: true } : {}),
    ...(look.color ? { color: look.color } : {}),
    ...(look.fontFamily ? { fontFamily: look.fontFamily } : {}),
  };
  apart.content = { ...kept, paragraphs: presentationObjectParagraphs(object).map((paragraph) => ({ ...(look.align ? { alignment: look.align } : {}), ...paragraph, runs: paragraph.runs.map((run) => ({ ...words, ...run })) })) };
  return apart;
}

/** The cells of a table that was copied: from a sheet, a document or a page. */
export function pastedCells(text: string): string[][] | undefined {
  const lines = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").replace(/\n+$/, "").split("\n").map((line) => line.split("\t"));
  const columns = lines[0]!.length;
  // Lines that merely start with a tab, as code and lists do, are words.
  return columns > 1 && columns <= 40 && lines.length <= 200 && lines.every((line) => line.length === columns) && lines.some((line) => line[0]!.trim()) ? lines : undefined;
}

/** Writes copied cells into a table from one of its cells on, with more rows and columns where they need them. */
export function fillCells(object: PresentationObject, rows: PresentationTableCell[][], cells: readonly (readonly string[])[], at: TableCellAt) {
  const own = () => (object.content as { rows: PresentationTableCell[][] }).rows;
  object.content = { ...(object.content as Record<string, unknown>), rows };
  while (own().length < at.row + cells.length && changeTable(object, own(), { line: "row", add: "after", at: { row: own().length - 1, column: 0 } }));
  while (own()[0]!.length < at.column + cells[0]!.length && changeTable(object, own(), { line: "column", add: "after", at: { row: 0, column: own()[0]!.length - 1 } }));
  const before = own(), next = before.map((row) => [...row]);
  cells.forEach((line, down) => line.forEach((words, across) => {
    const row = at.row + down, column = at.column + across, cell = next[row]?.[column];
    if (!cell) return;
    // The new words look as the cell's did, or as those of the cells around an empty one.
    const said = cellParagraphs(cell).find((paragraph) => paragraph.runs.some((run) => run.text.trim()));
    const { text: _text, hyperlink: _link, ...own } = said?.runs.find((run) => run.text.trim()) ?? { text: "" };
    const { alignment, ...look } = said ? { ...own, alignment: said.alignment } : emptyCellLook(before, { row, column }) ?? {};
    next[row]![column] = withCellParagraphs(cell, words.split("\n").map((part) => ({ ...(alignment ? { alignment } : {}), runs: [{ ...look, text: part }] })));
  }));
  object.content = { ...(object.content as Record<string, unknown>), rows: next };
}
