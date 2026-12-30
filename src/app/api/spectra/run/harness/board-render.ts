/* eslint-disable spectra/no-raw-hex-in-styles -- A server-side canvas picture for the model: no CSS, so the board's own colours are written out. */
import { withoutTags } from "../../../../../../shared/markup";
import { createCanvas, GlobalFonts, loadImage, Path2D, type SKRSContext2D } from "@napi-rs/canvas";
import { isSvg } from "@/features/spectra/compute/files/image-kind";
import { packageFolder } from "@/lib/package-folder";
import { inkContent, inkScale, pressureOutline, strokePath, strokePoints } from "@/features/spectra/whiteboard/ink";
import { normalizeWhiteboardContent, whiteboardNodeText, type WhiteboardContent, type WhiteboardNode } from "@/features/spectra/whiteboard/model";
import { shapeKind, shapePath, shapeTextInset } from "@/features/spectra/whiteboard/shapes";

/*
 * A board drawn as a picture, for the assistant to look at: what is on a page
 * (or a part of it) the way the board shows it, ink and highlights, arrows,
 * shapes, notes and printouts included, with board coordinates along the top
 * and left edges so it can ask for a closer look at any part.
 *
 * Drawn from the stored board on the server, so it needs no open window and
 * reads the same for every runtime.
 */

export type BoardRegion = { x: number; y: number; width: number; height: number };
export type PictureBytes = (node: WhiteboardNode) => Promise<Uint8Array | undefined>;

/** The longest side of the picture handed to the model, in pixels. */
const MOST_PX = 1568;
/** No closer than this: past it a zoom only blurs. */
const MOST_ZOOM = 4;
const RULER = 26;
const PAD = 40;
const FONT = "Board Sans";
/** As the board shows a highlighter (ink-view.tsx, a client module). */
const HIGHLIGHTER_OPACITY = 0.45;

let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  fontsReady = true;
  try {
    GlobalFonts.registerFromPath(packageFolder("pdfjs-dist", "standard_fonts", "LiberationSans-Regular.ttf"), FONT);
    GlobalFonts.registerFromPath(packageFolder("pdfjs-dist", "standard_fonts", "LiberationSans-Bold.ttf"), FONT);
  } catch {
    // The system's own sans serif is used instead.
  }
}

const TOKENS: Record<string, string> = {
  "--brand-primary": "#6a4de8",
  "--accent-cyan": "#2e8fd4",
  "--accent-violet": "#6a4de8",
  "--accent-gold": "#d89a28",
  "--accent-orange": "#e8703c",
  "--accent-coral": "#ef684f",
  "--accent-mint": "#159b76",
  "--bg-elevated": "#ffffff",
  "--bg-primary": "#ffffff",
  "--bg-secondary": "#f6f5f2",
  "--text-primary": "#1f1f1f",
  "--text-secondary": "#55534e",
  "--text-tertiary": "#85827b",
  "--border-default": "#c9c6bf",
  "--border-subtle": "#e2dfd8",
};

function hexRgb(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = match[1]!.length === 3 ? [...match[1]!].map((digit) => digit + digit).join("") : match[1]!;
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
}

/** A board colour as the canvas can paint it: theme tokens and colour mixes resolved for a light page. */
export function paintable(value: unknown, fallback: string): string {
  if (typeof value !== "string" || !value.trim()) return fallback;
  const text = value.trim();
  const token = /^var\((--[a-z0-9-]+)(?:\s*,\s*([^)]+))?\)$/i.exec(text);
  if (token) return TOKENS[token[1]!] ?? paintable(token[2], fallback);
  const mix = /^color-mix\(in [a-z]+,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+)\)$/i.exec(text);
  if (mix) {
    const a = hexRgb(paintable(mix[1], "#888888")), b = hexRgb(paintable(mix[3], "#ffffff"));
    if (!a || !b) return fallback;
    const share = Number(mix[2]) / 100;
    return `rgb(${a.map((channel, index) => Math.round(channel * share + b[index]! * (1 - share))).join(",")})`;
  }
  return /^(#|rgb|hsl|[a-z]+$)/i.test(text) ? text : fallback;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Text for the picture: markup and math fences reduced to the words. */
function plain(text: string) {
  return withoutTags(text, " ")
    .replace(/!\[[^[\]]*\]\([^)]{0,2000}\)/g, "")
    .replace(/\[([^[\]]+)\]\([^)]{0,2000}\)/g, "$1")
    .replace(/[*_`#>]+/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function wrap(ctx: SKRSContext2D, text: string, width: number) {
  const lines: string[] = [];
  for (const paragraph of plain(text).split(/\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

function writeText(
  ctx: SKRSContext2D,
  text: string,
  box: { x: number; y: number; width: number; height: number },
  style: { size: number; weight?: number | string; color: string; align?: "left" | "center"; middle?: boolean },
) {
  if (!text.trim()) return;
  ctx.save();
  ctx.font = `${Number(style.weight) >= 600 ? "bold " : ""}${style.size}px "${FONT}", sans-serif`;
  ctx.fillStyle = style.color;
  ctx.textBaseline = "top";
  ctx.textAlign = style.align === "center" ? "center" : "left";
  const lineHeight = style.size * 1.3;
  const lines = wrap(ctx, text, Math.max(8, box.width));
  const room = Math.max(1, Math.floor(box.height / lineHeight) || 1);
  const shown = lines.slice(0, Math.max(room, 1));
  const top = style.middle ? box.y + Math.max(0, (box.height - shown.length * lineHeight) / 2) : box.y;
  const x = style.align === "center" ? box.x + box.width / 2 : box.x;
  ctx.beginPath();
  ctx.rect(box.x - 2, box.y - 2, box.width + 4, box.height + 4);
  ctx.clip();
  shown.forEach((line, index) => ctx.fillText(line, x, top + index * lineHeight));
  ctx.restore();
}

function roundedRect(ctx: SKRSContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function fillOf(node: WhiteboardNode) {
  const content = record(node.content);
  return node.style?.fill ?? node.style?.background ?? content.fill ?? content.color;
}

function drawInk(ctx: SKRSContext2D, node: WhiteboardNode) {
  const ink = inkContent(node.content);
  const sx = node.width / ink.box[0], sy = node.height / ink.box[1];
  const scale = inkScale(node, ink.box);
  ctx.save();
  ctx.translate(node.x, node.y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of ink.strokes) {
    const points = strokePoints(stroke);
    const x = points.x.map((value) => value * sx), y = points.y.map((value) => value * sy);
    const width = Math.max(1, stroke.width * scale);
    ctx.globalAlpha = stroke.tool === "highlighter" ? HIGHLIGHTER_OPACITY : 1;
    const outline = stroke.tool === "pen" && points.pressure ? pressureOutline(x, y, points.pressure, width) : undefined;
    if (outline) {
      ctx.fillStyle = stroke.color;
      ctx.fill(new Path2D(outline));
    } else {
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = width;
      ctx.stroke(new Path2D(strokePath(x, y)));
    }
  }
  ctx.restore();
}

/** Pixels a picture may open to as it is: a file of a few hundred KB can hold a picture of several GB. */
const MOST_OPENED = 12_000_000;

/** The picture, made smaller first when it is a large one. A drawing (SVG) is drawn in a process of its own; anything else that isn't a picture is refused. */
async function smallEnough(bytes: Uint8Array) {
  if (isSvg(bytes)) return (await import("@/features/spectra/widgets/draw-svg-server")).drawSvg(bytes, { side: MOST_PX, clear: true });
  const { default: sharp } = await import("sharp");
  const picture = sharp(bytes);
  const { format, width = 0, height = 0 } = await picture.metadata();
  if (!["png", "jpeg", "gif", "webp", "heif", "avif"].includes(format ?? "")) throw new Error("PICTURE_KIND_UNKNOWN");
  if (width * height <= MOST_OPENED) return Buffer.from(bytes);
  return picture.resize({ width: MOST_PX * 2, height: MOST_PX * 2, fit: "inside", withoutEnlargement: true }).png().toBuffer();
}

async function drawPicture(ctx: SKRSContext2D, node: WhiteboardNode, pictureBytes: PictureBytes | undefined) {
  const bytes = await pictureBytes?.(node).catch(() => undefined);
  if (bytes) {
    try {
      const image = await loadImage(await smallEnough(bytes));
      ctx.drawImage(image, node.x, node.y, node.width, node.height);
      return;
    } catch {
      // A kind of picture the canvas can't decode: shown as its place.
    }
  }
  ctx.save();
  ctx.fillStyle = "#eeece7";
  ctx.strokeStyle = "#c9c6bf";
  ctx.lineWidth = 1;
  ctx.fillRect(node.x, node.y, node.width, node.height);
  ctx.strokeRect(node.x, node.y, node.width, node.height);
  ctx.restore();
  const name = String(record(node.content).name ?? node.semanticLabel ?? "picture");
  writeText(ctx, `[picture: ${name}]`, { x: node.x + 8, y: node.y + 8, width: node.width - 16, height: node.height - 16 }, { size: 14, color: "#85827b" });
}

function drawTable(ctx: SKRSContext2D, node: WhiteboardNode) {
  const rows = (Array.isArray(record(node.content).rows) ? (record(node.content).rows as unknown[]) : []).filter(Array.isArray) as unknown[][];
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const cellWidth = node.width / columns, cellHeight = node.height / Math.max(1, rows.length);
  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(node.x, node.y, node.width, node.height);
  ctx.strokeStyle = "#c9c6bf";
  ctx.lineWidth = 1;
  rows.forEach((row, rowIndex) =>
    row.forEach((cell, columnIndex) => {
      const box = { x: node.x + columnIndex * cellWidth, y: node.y + rowIndex * cellHeight, width: cellWidth, height: cellHeight };
      ctx.strokeRect(box.x, box.y, box.width, box.height);
      writeText(ctx, String(cell ?? ""), { x: box.x + 6, y: box.y + 5, width: box.width - 12, height: box.height - 10 }, { size: 14, color: "#1f1f1f", weight: rowIndex === 0 ? 700 : 400 });
    }),
  );
  ctx.restore();
}

async function drawNode(ctx: SKRSContext2D, node: WhiteboardNode, pictureBytes: PictureBytes | undefined) {
  const style = node.style ?? {};
  const text = whiteboardNodeText(node);
  const color = paintable(style.color, "#1f1f1f");
  const size = typeof style.fontSize === "number" ? style.fontSize : node.type === "text" ? 18 : 16;
  ctx.save();
  if (node.rotation) {
    ctx.translate(node.x + node.width / 2, node.y + node.height / 2);
    ctx.rotate((node.rotation * Math.PI) / 180);
    ctx.translate(-(node.x + node.width / 2), -(node.y + node.height / 2));
  }
  switch (node.type) {
    case "drawing":
      drawInk(ctx, node);
      break;
    case "image":
      await drawPicture(ctx, node, pictureBytes);
      break;
    case "table":
      drawTable(ctx, node);
      break;
    case "text":
      writeText(ctx, text, node, { size, weight: style.fontWeight as number | undefined, color, align: record(node.content).textAlign === "center" ? "center" : "left" });
      break;
    case "frame":
    case "group": {
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = paintable(style.stroke, "#a9a59c");
      ctx.lineWidth = 1.5;
      roundedRect(ctx, node.x, node.y, node.width, node.height, 10);
      ctx.stroke();
      ctx.setLineDash([]);
      writeText(ctx, text || node.semanticLabel || "", { x: node.x + 10, y: node.y - 22, width: node.width - 20, height: 20 }, { size: 14, color: "#55534e", weight: 700 });
      break;
    }
    case "shape": {
      const kind = shapeKind(record(node.content).shape ?? style.shape);
      const path = new Path2D(shapePath(kind, node.width, node.height));
      ctx.translate(node.x, node.y);
      const fill = fillOf(node);
      if (fill) {
        ctx.fillStyle = paintable(fill, "#ffffff");
        ctx.fill(path);
      }
      ctx.strokeStyle = paintable(style.stroke, "#55534e");
      ctx.lineWidth = typeof style.strokeWidth === "number" ? style.strokeWidth : 2;
      ctx.stroke(path);
      ctx.translate(-node.x, -node.y);
      const inset = shapeTextInset(kind);
      writeText(ctx, text, { x: node.x + node.width * inset.x, y: node.y + node.height * inset.y, width: node.width * (1 - inset.x * 2), height: node.height * (1 - inset.y * 2) }, { size, color, align: "center", middle: true });
      break;
    }
    default: {
      // Notes, cards, embeds and anything else: a box with its words.
      const note = node.type === "note" || node.type === "card";
      ctx.fillStyle = paintable(fillOf(node), note ? "#fbe7b5" : "#ffffff");
      roundedRect(ctx, node.x, node.y, node.width, node.height, 10);
      ctx.fill();
      ctx.strokeStyle = paintable(style.stroke, note ? "#d8b867" : "#c9c6bf");
      ctx.lineWidth = 1.2;
      ctx.stroke();
      const content = record(node.content);
      const heading = typeof content.title === "string" && content.title !== text ? content.title : "";
      writeText(ctx, heading ? `${heading}\n${text}` : text, { x: node.x + 14, y: node.y + 12, width: node.width - 28, height: node.height - 24 }, { size, color });
    }
  }
  ctx.restore();
}

/** Where a line from a box's centre towards a point leaves the box. */
function edgeOf(node: WhiteboardNode, toward: { x: number; y: number }) {
  const cx = node.x + node.width / 2, cy = node.y + node.height / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const scale = Math.min(dx ? node.width / 2 / Math.abs(dx) : Infinity, dy ? node.height / 2 / Math.abs(dy) : Infinity);
  return { x: cx + dx * scale, y: cy + dy * scale };
}

function drawEdges(ctx: SKRSContext2D, board: WhiteboardContent, byId: Map<string, WhiteboardNode>, pageId: string) {
  ctx.save();
  ctx.strokeStyle = "#55534e";
  ctx.fillStyle = "#55534e";
  ctx.lineWidth = 2;
  for (const edge of board.edges) {
    if (edge.pageId !== pageId) continue;
    const from = byId.get(edge.from), to = byId.get(edge.to);
    if (!from || !to) continue;
    const start = edgeOf(from, { x: to.x + to.width / 2, y: to.y + to.height / 2 });
    const end = edgeOf(to, { x: from.x + from.width / 2, y: from.y + from.height / 2 });
    ctx.strokeStyle = ctx.fillStyle = paintable(edge.style?.stroke, "#55534e");
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(end.x, end.y);
    ctx.stroke();
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    ctx.beginPath();
    ctx.moveTo(end.x, end.y);
    ctx.lineTo(end.x - 12 * Math.cos(angle - 0.45), end.y - 12 * Math.sin(angle - 0.45));
    ctx.lineTo(end.x - 12 * Math.cos(angle + 0.45), end.y - 12 * Math.sin(angle + 0.45));
    ctx.closePath();
    ctx.fill();
    if (edge.label) {
      const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      ctx.font = `13px "${FONT}", sans-serif`;
      const width = ctx.measureText(edge.label).width + 10;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(mid.x - width / 2, mid.y - 10, width, 20);
      ctx.fillStyle = "#1f1f1f";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(edge.label, mid.x, mid.y);
    }
  }
  ctx.restore();
}

/** A round step for the ruler: about eight marks across. */
function rulerStep(span: number) {
  const raw = span / 8;
  const power = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
  return [1, 2, 5, 10].map((factor) => factor * power).find((step) => step >= raw) ?? power * 10;
}

/** Counted, not added up: far enough out, adding a step to a number leaves it the same. */
function marks(from: number, span: number, step: number) {
  const first = Math.ceil(from / step);
  return Array.from({ length: Math.min(40, Math.max(0, Math.floor((from + span) / step) - first + 1)) }, (_, index) => (first + index) * step);
}

function drawRulers(ctx: SKRSContext2D, frame: BoardRegion, scale: number, width: number, height: number) {
  ctx.save();
  ctx.fillStyle = "#f1efea";
  ctx.fillRect(0, 0, width, RULER);
  ctx.fillRect(0, 0, RULER, height);
  ctx.strokeStyle = "#b9b5ac";
  ctx.fillStyle = "#55534e";
  ctx.lineWidth = 1;
  ctx.font = `11px "${FONT}", sans-serif`;
  const step = rulerStep(Math.max(frame.width, frame.height));
  for (const value of marks(frame.x, frame.width, step)) {
    const at = RULER + (value - frame.x) * scale;
    ctx.beginPath();
    ctx.moveTo(at, RULER - 7);
    ctx.lineTo(at, RULER);
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(String(Math.round(value)), at, 3);
  }
  for (const value of marks(frame.y, frame.height, step)) {
    const at = RULER + (value - frame.y) * scale;
    ctx.beginPath();
    ctx.moveTo(RULER - 7, at);
    ctx.lineTo(RULER, at);
    ctx.stroke();
    ctx.save();
    ctx.translate(12, at);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(Math.round(value)), 0, 0);
    ctx.restore();
  }
  ctx.restore();
}

export type BoardPage = { index: number; id: string; name: string };

export function boardPage(content: unknown, ref: string | number | undefined): BoardPage | null {
  const board = normalizeWhiteboardContent(content);
  const pages = board.pages.length ? board.pages : [{ id: board.nodes[0]?.pageId ?? "page", name: "Page 1" }];
  const index =
    ref === undefined || ref === ""
      ? 0
      : typeof ref === "number" || /^\d+$/.test(String(ref))
        ? Number(ref) - 1
        : pages.findIndex((page) => page.id === ref || page.name.toLowerCase() === String(ref).toLowerCase());
  const page = pages[index];
  return page ? { index, id: page.id, name: page.name } : null;
}

export function pageBounds(board: WhiteboardContent, pageId: string): BoardRegion | null {
  const nodes = board.nodes.filter((node) => node.pageId === pageId && !node.hidden);
  if (!nodes.length) return null;
  const left = Math.min(...nodes.map((node) => node.x)), top = Math.min(...nodes.map((node) => node.y));
  const right = Math.max(...nodes.map((node) => node.x + node.width)), bottom = Math.max(...nodes.map((node) => node.y + node.height));
  return { x: left - PAD, y: top - PAD, width: right - left + PAD * 2, height: bottom - top + PAD * 2 };
}

export async function renderBoardPicture(
  content: unknown,
  input: { pageId: string; region?: BoardRegion; pictureBytes?: PictureBytes },
) {
  registerFonts();
  const board = normalizeWhiteboardContent(content);
  const whole = pageBounds(board, input.pageId);
  const frame = input.region ?? whole ?? { x: 0, y: 0, width: 800, height: 500 };
  const scale = Math.min(MOST_ZOOM, (MOST_PX - RULER) / Math.max(frame.width, frame.height));
  const width = Math.max(64, Math.round(frame.width * scale) + RULER);
  const height = Math.max(64, Math.round(frame.height * scale) + RULER);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(RULER, RULER, width - RULER, height - RULER);
  ctx.clip();
  ctx.translate(RULER, RULER);
  ctx.scale(scale, scale);
  ctx.translate(-frame.x, -frame.y);
  const inView = (node: WhiteboardNode) =>
    node.x <= frame.x + frame.width && node.x + node.width >= frame.x && node.y <= frame.y + frame.height && node.y + node.height >= frame.y;
  const onPage = board.nodes.filter((node) => node.pageId === input.pageId && !node.hidden);
  const byId = new Map(onPage.map((node) => [node.id, node]));
  drawEdges(ctx, board, byId, input.pageId);
  const shown = onPage.filter(inView).sort((left, right) => left.zIndex - right.zIndex);
  // Pictures first among equals would hide ink drawn over them; the board's own order decides.
  for (const node of shown) await drawNode(ctx, node, input.pictureBytes);
  ctx.restore();
  drawRulers(ctx, frame, scale, width, height);
  const png = await canvas.encode("png");
  const large = png.byteLength > 3_500_000;
  const bytes = large ? await canvas.encode("jpeg", 85) : png;
  return {
    bytes,
    mime: large ? "image/jpeg" : "image/png",
    frame,
    whole,
    scale,
    width,
    height,
    shown: shown.length,
    ink: shown.filter((node) => node.type === "drawing").length,
  };
}
