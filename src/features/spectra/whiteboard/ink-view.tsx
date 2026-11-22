"use client";
import { memo, useMemo, type CSSProperties, type Ref } from "react";
import { inkContent, inkScale, pressureOutline, strokePath, strokePoints, type InkTool } from "./ink";

/** How see-through a highlighter is: the words under it stay readable. */
export const HIGHLIGHTER_OPACITY = 0.45;

/**
 * Ink dark enough to lighten on a dark board. The stored stroke keeps its colour.
 */
export function isDarkInk(color: string) {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return false;
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.5;
}

type Box = { id: string; type: string; x: number; y: number; width: number; height: number };

/**
 * Drawings lying mostly on a picture. A printout stays white in dark mode, so
 * ink written on it keeps its own colour instead of turning light and vanishing.
 */
export function drawingsOnPictures(nodes: readonly Box[]) {
  const pictures = nodes.filter((node) => node.type === "image");
  const onPaper = new Set<string>();
  if (!pictures.length) return onPaper;
  for (const node of nodes) {
    if (node.type !== "drawing") continue;
    let covered = 0;
    for (const picture of pictures) {
      const w = Math.min(node.x + node.width, picture.x + picture.width) - Math.max(node.x, picture.x);
      const h = Math.min(node.y + node.height, picture.y + picture.height) - Math.max(node.y, picture.y);
      if (w > 0 && h > 0) covered += w * h;
    }
    if (covered * 2 >= Math.max(1, node.width * node.height)) onPaper.add(node.id);
  }
  return onPaper;
}

/**
 * The pictures under each drawing that overlaps one, in the drawing's own
 * coordinates (as "x y w h;…"), so each stroke can tell whether it was
 * written on the printout or beside it.
 */
export function paperUnderInk(nodes: readonly Box[]) {
  const pictures = nodes.filter((node) => node.type === "image");
  const out = new Map<string, string>();
  if (!pictures.length) return out;
  for (const node of nodes) {
    if (node.type !== "drawing") continue;
    const rects: string[] = [];
    for (const picture of pictures) {
      if (picture.x > node.x + node.width || picture.y > node.y + node.height || picture.x + picture.width < node.x || picture.y + picture.height < node.y) continue;
      rects.push([picture.x - node.x, picture.y - node.y, picture.width, picture.height].map((value) => Math.round(value)).join(" "));
    }
    if (rects.length) out.set(node.id, rects.join(";"));
  }
  return out;
}

/** A drawing node's ink, drawn at the node's size. */
export const InkDrawing = memo(function InkDrawing({ content, width, height, label, paper }: {
  content: unknown;
  width: number;
  height: number;
  label?: string;
  /** Pictures under the drawing, from `paperUnderInk`. */
  paper?: string;
}) {
  const paths = useMemo(() => {
    const rects = paper ? paper.split(";").map((rect) => rect.split(" ").map(Number) as [number, number, number, number]) : [];
    const ink = inkContent(content);
    const sx = width / ink.box[0], sy = height / ink.box[1];
    const scale = inkScale({ width, height }, ink.box);
    return ink.strokes.map((stroke) => {
      const points = strokePoints(stroke);
      const xs = points.x.map((value) => value * sx), ys = points.y.map((value) => value * sy);
      const width = Math.max(0.5, stroke.width * scale);
      // Pen strokes written with pressure keep its thick and thin.
      const outline = stroke.tool === "pen" && points.pressure ? pressureOutline(xs, ys, points.pressure, width) : undefined;
      let onPaper = false;
      if (rects.length) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let index = 0; index < xs.length; index += 1) {
          minX = Math.min(minX, xs[index]!); maxX = Math.max(maxX, xs[index]!);
          minY = Math.min(minY, ys[index]!); maxY = Math.max(maxY, ys[index]!);
        }
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
        onPaper = rects.some(([x, y, w, h]) => cx >= x && cx <= x + w && cy >= y && cy <= y + h);
      }
      return {
        id: stroke.id,
        onPaper,
        d: outline ?? strokePath(xs, ys),
        filled: Boolean(outline),
        tool: stroke.tool,
        color: stroke.color,
        width,
      };
    });
  }, [content, width, height, paper]);
  // Highlighter first, so pen strokes stay crisp on top of it.
  const ordered = [...paths.filter((path) => path.tool === "highlighter"), ...paths.filter((path) => path.tool === "pen")];
  return (
    <svg className="whiteboard-ink" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label ?? "Ink"}>
      {ordered.map((path, index) => (
        <path
          key={path.id}
          d={path.d}
          // A unit length lets a stroke the assistant writes draw itself in.
          pathLength={1}
          style={{ "--stroke-index": Math.min(index, 24), "--ink": path.color } as CSSProperties}
          stroke={path.filled ? undefined : path.color}
          strokeWidth={path.filled ? undefined : path.width}
          fill={path.filled ? path.color : undefined}
          data-tool={path.tool}
          data-on-paper={path.onPaper || undefined}
          data-dark-ink={path.tool === "pen" && isDarkInk(path.color) ? "" : undefined}
          opacity={path.tool === "highlighter" ? HIGHLIGHTER_OPACITY : undefined}
        />
      ))}
    </svg>
  );
});

/**
 * The stroke being drawn, in board coordinates, before it is let go. Its
 * outline is written straight to `pathRef` on each pointer move, without
 * React: a pen reports far faster than a board this size can re-render.
 */
export function LiveStroke({ pathRef, tool, color, width }: { pathRef: Ref<SVGPathElement>; tool: InkTool; color: string; width: number }) {
  return (
    <svg className="whiteboard-ink whiteboard-ink-live" aria-hidden="true">
      <path ref={pathRef} stroke={color} strokeWidth={width} style={{ "--ink": color } as CSSProperties} data-tool={tool} data-dark-ink={tool === "pen" && isDarkInk(color) ? "" : undefined} opacity={tool === "highlighter" ? HIGHLIGHTER_OPACITY : undefined} />
    </svg>
  );
}

/** The live stroke's path: pressure shapes a pen line once there is enough of it. */
export function livePath(x: ArrayLike<number>, y: ArrayLike<number>, pressure: ArrayLike<number> | undefined, width: number, tool: InkTool) {
  const outline = tool === "pen" && pressure ? pressureOutline(x, y, pressure, width) : undefined;
  return outline ? { d: outline, filled: true } : { d: strokePath(x, y), filled: false };
}

/** Whether most of a stroke lies on a picture, so it keeps its colour in dark mode. */
export function strokeOnPaper(x: number, y: number, pictures: readonly Box[]) {
  return pictures.some((picture) => x >= picture.x && x <= picture.x + picture.width && y >= picture.y && y <= picture.y + picture.height);
}
