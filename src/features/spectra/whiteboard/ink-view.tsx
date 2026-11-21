"use client";
import { memo, useMemo, type CSSProperties } from "react";
import { inkContent, inkScale, strokePath, strokePoints, type InkTool } from "./ink";

/** How see-through a highlighter is: the words under it stay readable. */
export const HIGHLIGHTER_OPACITY = 0.45;

/**
 * Ink dark enough to vanish on a dark board. In dark mode it shows in the
 * text colour, as OneNote shows black ink; the stroke itself keeps its colour.
 */
export function isDarkInk(color: string) {
  const hex = /^#?([0-9a-f]{6})$/i.exec(color.trim())?.[1];
  if (!hex) return false;
  const [r, g, b] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! < 0.22;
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

/** A drawing node's ink, drawn at the node's size. */
export const InkDrawing = memo(function InkDrawing({ content, width, height, label }: {
  content: unknown;
  width: number;
  height: number;
  label?: string;
}) {
  const paths = useMemo(() => {
    const ink = inkContent(content);
    const sx = width / ink.box[0], sy = height / ink.box[1];
    const scale = inkScale({ width, height }, ink.box);
    return ink.strokes.map((stroke) => {
      const points = strokePoints(stroke);
      return {
        id: stroke.id,
        d: strokePath(points.x.map((value) => value * sx), points.y.map((value) => value * sy)),
        tool: stroke.tool,
        color: stroke.color,
        width: Math.max(0.5, stroke.width * scale),
      };
    });
  }, [content, width, height]);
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
          style={{ "--stroke-index": Math.min(index, 24) } as CSSProperties}
          stroke={path.color}
          strokeWidth={path.width}
          data-tool={path.tool}
          data-dark-ink={path.tool === "pen" && isDarkInk(path.color) ? "" : undefined}
          opacity={path.tool === "highlighter" ? HIGHLIGHTER_OPACITY : undefined}
        />
      ))}
    </svg>
  );
});

/** The stroke being drawn, in board coordinates, before it is let go. */
export function LiveStroke({ points, tool, color, width, pictures }: { points: number[]; tool: InkTool; color: string; width: number; pictures: readonly Box[] }) {
  const xs: number[] = [], ys: number[] = [];
  for (let index = 0; index + 1 < points.length; index += 2) {
    xs.push(points[index]!);
    ys.push(points[index + 1]!);
  }
  const onPaper = xs.filter((x, index) => pictures.some((picture) =>
    x >= picture.x && x <= picture.x + picture.width &&
    ys[index]! >= picture.y && ys[index]! <= picture.y + picture.height)).length * 2 >= xs.length;
  return (
    <svg className="whiteboard-ink whiteboard-ink-live" data-on-paper={onPaper || undefined} aria-hidden="true">
      <path d={strokePath(xs, ys)} stroke={color} strokeWidth={width} data-tool={tool} data-dark-ink={tool === "pen" && isDarkInk(color) ? "" : undefined} opacity={tool === "highlighter" ? HIGHLIGHTER_OPACITY : undefined} />
    </svg>
  );
}
