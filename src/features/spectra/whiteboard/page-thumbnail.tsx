import type { CSSProperties } from "react";
import { inkContent, inkScale, strokePath, strokePoints } from "./ink";
import { drawingsOnPictures, HIGHLIGHTER_OPACITY, isDarkInk } from "./ink-view";
import { whiteboardNodeText, type WhiteboardEdge, type WhiteboardNode } from "./model";
import { shapeKind, shapePath } from "./shapes";

/** Above this many objects a thumbnail draws a fair sample, not every one. */
const MOST = 240;
const PAD = 40;
/** The least a thumbnail frames: about a page of a OneNote notebook across. */
const PAGE_WIDTH = 900;

/**
 * A board page as the rail shows it: its objects drawn as blocks in their
 * places — notes in their paper colour, shapes as outlines, text as lines of
 * type, connectors as strokes — framed to the work on the page, so pages are
 * told apart at a glance the way slides are.
 */
export function PageThumbnail({
  nodes,
  edges,
  className = "spectra-item-rail-preview",
  pictureUrl,
}: {
  nodes: readonly WhiteboardNode[];
  edges: readonly WhiteboardEdge[];
  /** Where it sits: the page rail by default, or a card's face. */
  className?: string;
  /** Where a picture on the page can be read, so a printout shows as itself. */
  pictureUrl?: (node: WhiteboardNode) => string | undefined;
}) {
  // A text box not yet written holds nothing to draw; its placeholder is not
  // on the page.
  const shown = nodes.filter((node) => !node.hidden && (node.type !== "text" || whiteboardNodeText(node).trim()));
  // Pictures are kept whole: a printout is what tells a page apart, and
  // sampling it away would leave only the ink written on it.
  const pictures = shown.filter((node) => node.type === "image");
  const rest = shown.filter((node) => node.type !== "image");
  const room = Math.max(1, MOST - pictures.length);
  const sample = shown.length > MOST ? [...pictures, ...rest.filter((_, index) => index % Math.ceil(rest.length / room) === 0)] : shown;
  if (!sample.length)
    return <div className={`${className} rail-thumb`} data-thumb="page" data-empty />;
  const left = Math.min(...sample.map((node) => node.x)) - PAD;
  const top = Math.min(...sample.map((node) => node.y)) - PAD;
  const right = Math.max(...sample.map((node) => node.x + node.width)) + PAD;
  const bottom = Math.max(...sample.map((node) => node.y + node.height)) + PAD;
  // Keep the page's proportion: a lone note sits in the middle of a page,
  // not stretched across the thumbnail.
  // A page far taller than wide (a OneNote page of printouts) shows its top
  // at full width, as it opens, rather than the whole of it as a sliver.
  const tall = bottom - top > ((right - left) * 10 / 16) * 1.8;
  // A page with only a few lines on it is still a page: framed at least a
  // page wide, its words sit at the top left at their size, not blown up.
  // (A OneNote page starts at its top left; a board keeps its work centred.)
  const narrow = !tall && Math.max(right - left, ((bottom - top) * 16) / 10) < PAGE_WIDTH &&
    sample.some((node) => node.provenance?.source === "onenote");
  const width = tall ? right - left : Math.max(PAGE_WIDTH, right - left, ((bottom - top) * 16) / 10);
  const height = tall ? (width * 10) / 16 : Math.max(bottom - top, (width * 10) / 16);
  const x = narrow ? left : left - (width - (right - left)) / 2;
  const y = tall || narrow ? top : top - (height - (bottom - top)) / 2;
  const byId = new Map(sample.map((node) => [node.id, node]));
  const visible = tall ? sample.filter((node) => node.y <= y + height && node.y + node.height >= y) : sample;
  const onPaper = drawingsOnPictures(visible);
  return (
    <svg
      className={`${className} rail-thumb`}
      data-thumb="page"
      viewBox={`${x} ${y} ${width} ${height}`}
      preserveAspectRatio={tall ? "xMidYMin slice" : "xMidYMid meet"}
      aria-hidden
    >
      {edges.map((edge) => {
        const from = byId.get(edge.from);
        const to = byId.get(edge.to);
        if (!from || !to) return null;
        return (
          <line
            key={edge.id}
            className="rail-thumb-edge"
            x1={from.x + from.width / 2}
            y1={from.y + from.height / 2}
            x2={to.x + to.width / 2}
            y2={to.y + to.height / 2}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
      {[...visible].sort((a, b) => a.zIndex - b.zIndex).map((node) => (
        <ThumbnailNode key={node.id} node={node} picture={pictureUrl?.(node)} onPaper={onPaper.has(node.id)} />
      ))}
    </svg>
  );
}

function fillOf(node: WhiteboardNode) {
  const content = node.content && typeof node.content === "object" ? (node.content as Record<string, unknown>) : {};
  const fill = node.style?.fill ?? node.style?.background ?? content.fill ?? content.color;
  return typeof fill === "string" ? fill : undefined;
}

function ThumbnailNode({ node, picture, onPaper }: { node: WhiteboardNode; picture?: string; onPaper: boolean }) {
  const box = { x: node.x, y: node.y, width: node.width, height: node.height };
  if (node.type === "text") return <TypeLines node={node} inset={0} />;
  if (node.type === "drawing") return <ThumbnailInk node={node} onPaper={onPaper} />;
  if (picture) return <image className="rail-thumb-picture" href={picture} {...box} preserveAspectRatio="none" />;
  const fill = fillOf(node);
  const shape = node.type === "shape" ? shapeKind((node.content as { shape?: string } | null)?.shape ?? node.style?.shape) : undefined;
  const kind = node.type === "note" || node.type === "card" ? "note" : node.type === "frame" || node.type === "group" ? "frame" : node.type === "image" || node.type === "embed" ? "picture" : "shape";
  const style = fill && kind !== "frame" ? { fill } : undefined;
  return (
    <>
      {shape ? (
        <path className="rail-thumb-node" data-kind={kind} transform={`translate(${box.x} ${box.y})`} d={shapePath(shape, box.width, box.height)} style={style} vectorEffect="non-scaling-stroke" />
      ) : (
        <rect className="rail-thumb-node" data-kind={kind} {...box} rx={Math.min(12, box.width / 8)} style={style} vectorEffect="non-scaling-stroke" />
      )}
      {kind !== "picture" && whiteboardNodeText(node).trim() ? <TypeLines node={node} inset={shape ? Math.min(node.width, node.height) * 0.18 : 16} centered={Boolean(shape)} /> : null}
    </>
  );
}

/**
 * Words as lines of type at their own size, as many as they would run to
 * across the box (and the box holds), the last one short.
 */
function TypeLines({ node, inset, centered = false }: { node: WhiteboardNode; inset: number; centered?: boolean }) {
  const size = typeof node.style?.fontSize === "number" ? node.style.fontSize : inset ? 16 : 18;
  const measure = Math.max(1, node.width - inset * 2);
  const reach = whiteboardNodeText(node).trim().length * size * 0.5;
  const room = Math.max(1, Math.floor((node.height - inset * 2) / (size * 1.25)));
  const lines = Math.max(1, Math.min(4, room, Math.ceil(reach / measure)));
  const bar = size * 0.6;
  // A shape centres its words, as the board does; a box starts at its top.
  const top = centered ? node.y + (node.height - lines * size * 1.25) / 2 : node.y + inset;
  return (
    <g className="rail-thumb-text">
      {Array.from({ length: lines }, (_, index) => {
        const width = index === lines - 1 ? Math.min(measure, reach - index * measure) || measure : measure;
        return (
          <rect
            key={index}
            x={centered ? node.x + (node.width - width) / 2 : node.x + inset}
            y={top + size * 0.2 + index * size * 1.25}
            width={width}
            height={bar}
            rx={bar / 2}
          />
        );
      })}
    </g>
  );
}

/** Ink as its strokes, so handwriting reads as handwriting in the rail. */
function ThumbnailInk({ node, onPaper }: { node: WhiteboardNode; onPaper: boolean }) {
  const ink = inkContent(node.content);
  const sx = node.width / ink.box[0], sy = node.height / ink.box[1];
  const scale = inkScale({ width: node.width, height: node.height }, ink.box);
  return (
    <g className="rail-thumb-ink" data-on-paper={onPaper || undefined} transform={`translate(${node.x} ${node.y})`}>
      {ink.strokes.map((stroke) => {
        const points = strokePoints(stroke);
        return (
          <path
            key={stroke.id}
            d={strokePath(points.x.map((value) => value * sx), points.y.map((value) => value * sy))}
            stroke={stroke.color}
            strokeWidth={Math.max(1, stroke.width * scale)}
            style={{ "--ink": stroke.color } as CSSProperties}
            data-dark-ink={stroke.tool === "pen" && isDarkInk(stroke.color) ? "" : undefined}
            opacity={stroke.tool === "highlighter" ? HIGHLIGHTER_OPACITY : undefined}
          />
        );
      })}
    </g>
  );
}
