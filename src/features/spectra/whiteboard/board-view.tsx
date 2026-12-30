"use client";

import { boardPictureSource } from "./figures";
import dynamic from "next/dynamic";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { SpectraStoredText } from "../components/spectra-rich-content";
import { InkDrawing, paperUnderInk } from "./ink-view";
import { normalizeWhiteboardContent, whiteboardNodeText, type WhiteboardNode } from "./model";
import { BoardArtifactContext, onenoteMediaUrl, onenoteObjectMediaUrl, withOnenotePictures } from "./onenote-media";
import { shapeKind, shapePath, shapeTextInset } from "./shapes";
import { PaperEmbedSlot } from "../files/paper-stage";

const EmbedInBox = dynamic(() => import("../components/embed-in-box"), { ssr: false });

const PAD = 48;

/* The near-whites boards were saved with before the board was drawn on card
   paper. They mean "no colour chosen", so they get the paper. */
const PAPER_DEFAULTS = new Set(["#fbfbf8", "#fbfaf7"]);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The board studio's resolution order: the node's style, then its content, then the type default. */
function paint(node: WhiteboardNode, key: string, contentKeys: readonly string[], fallback: string | number) {
  const content = record(node.content);
  const own = node.style?.[key];
  if (typeof own === typeof fallback) return own as string | number;
  const fromContent = contentKeys.map((name) => content[name]).find((value) => typeof value === typeof fallback);
  return (fromContent as string | number | undefined) ?? fallback;
}

function colour(value: string | number) {
  const chosen = String(value);
  return PAPER_DEFAULTS.has(chosen.toLowerCase()) ? "var(--card-paper)" : chosen;
}

/** A OneNote outline keeps OneNote's own type, so its words wrap as they do there. */
function nativeType(node: WhiteboardNode) {
  const style = node.style ?? {};
  const named = typeof style.fontFamily === "string" && style.fontFamily ? style.fontFamily : undefined;
  if (node.type !== "text" || (!named && node.provenance?.source !== "onenote")) return undefined;
  const size = Number(style.fontSize);
  return { size: named && size > 0 ? size : 44 / 3, family: `"${named ?? "Calibri"}", Carlito, var(--font-sans)` };
}

function Words({ node, value, heading }: { node: WhiteboardNode; value: string; heading?: string }) {
  const artifactId = useContext(BoardArtifactContext);
  const content = record(node.content);
  const native = nativeType(node);
  const inset = node.type === "shape" ? shapeTextInset(shapeKind(content.shape)) : undefined;
  if (!value.trim() && !heading) return null;
  return (
    <div
      className="whiteboard-node-text"
      style={
        {
          "--prose-size": `${native?.size ?? Number(paint(node, "fontSize", ["fontSize"], node.type === "text" ? 20 : 14))}px`,
          ...(native ? { "--prose-font": native.family, "--prose-heading-font": native.family } : {}),
          fontWeight: paint(node, "fontWeight", ["fontWeight"], node.type === "text" ? 500 : 450),
          fontStyle: content.fontStyle === "italic" ? "italic" : undefined,
          textAlign: ["left", "right", "center"].includes(String(content.textAlign)) ? content.textAlign : node.type === "shape" ? "center" : undefined,
          ...(inset ? { position: "absolute", inset: `${inset.y * 100}% ${inset.x * 100}%`, width: "auto", height: "auto" } : {}),
        } as CSSProperties
      }
    >
      {heading ? <strong className="whiteboard-card-heading">{heading}</strong> : null}
      <SpectraStoredText value={withOnenotePictures(value, artifactId)} />
    </div>
  );
}

function Picture({ node }: { node: WhiteboardNode }) {
  const artifactId = useContext(BoardArtifactContext);
  const content = record(node.content);
  const sha = typeof content.nativeBlob === "string" ? content.nativeBlob : undefined;
  const object = node.provenance?.source === "onenote" ? node.provenance.sourceId : undefined;
  const assetId = typeof content.assetId === "string" ? content.assetId : undefined;
  const candidates = [
    boardPictureSource(content),
    artifactId && sha ? onenoteMediaUrl(artifactId, sha) : undefined,
    artifactId && object ? onenoteObjectMediaUrl(artifactId, object) : undefined,
    assetId ? `/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}` : undefined,
  ].filter((url): url is string => Boolean(url));
  const key = candidates.join(" ");
  const [failed, setFailed] = useState<readonly string[]>([]);
  useEffect(() => setFailed([]), [key]);
  const src = candidates.find((url) => !failed.includes(url));
  if (!src) return <span className="board-view-placeholder">{node.semanticLabel || "Picture"}</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={node.semanticLabel ?? ""} draggable={false} loading="lazy" onError={() => setFailed((current) => [...current, src])} />;
}

/** The embed itself, usable where the board is read, and drawn whole where it is drawn for paper. */
function EmbedPlace({ node }: { node: WhiteboardNode }) {
  const onPaper = useContext(PaperEmbedSlot);
  const { embedId } = record(node.content);
  if (onPaper && typeof embedId === "string" && embedId) return onPaper(embedId, node);
  if (typeof embedId === "string" && embedId) return <EmbedInBox embedId={embedId} width={node.width} height={node.height} life="alive" label={node.semanticLabel} />;
  return <span className="board-view-placeholder">{node.semanticLabel || "Embedded artifact"}</span>;
}

function Body({ node, paper }: { node: WhiteboardNode; paper?: string }) {
  const content = record(node.content);
  switch (node.type) {
    case "drawing":
      return <InkDrawing content={node.content} width={node.width} height={node.height} label={node.semanticLabel} paper={paper} />;
    case "image":
      return <Picture node={node} />;
    case "table": {
      const rows = Array.isArray(content.rows) ? (content.rows as unknown[]).filter(Array.isArray) as unknown[][] : [];
      return (
        <table className="board-view-table">
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, column) => (
                  <td key={column}>{typeof cell === "string" || typeof cell === "number" ? cell : ""}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    }
    case "group":
      return null;
    case "embed":
      return <EmbedPlace node={node} />;
    case "frame":
      return <span className="board-view-frame-title">{typeof content.title === "string" ? content.title : ""}</span>;
    case "shape": {
      const kind = shapeKind(content.shape);
      const strokeWidth = Number(paint(node, "strokeWidth", ["strokeWidth"], 1.5));
      return (
        <>
          <svg className="whiteboard-shape" viewBox={`0 0 ${node.width} ${node.height}`} preserveAspectRatio="none" aria-hidden="true">
            <path
              d={shapePath(kind, node.width, node.height, strokeWidth / 2)}
              style={{
                fill: colour(paint(node, "fill", ["fill"], "var(--card-paper)")),
                stroke: String(paint(node, "stroke", ["stroke"], "var(--text-secondary)")),
                strokeWidth,
              }}
            />
          </svg>
          <Words node={node} value={whiteboardNodeText(node)} />
        </>
      );
    }
    case "card":
      return content.kind === "file" || content.kind === "onenote-attachment" ? (
        <span className="board-view-placeholder">{String(content.name ?? content.title ?? "File")}</span>
      ) : (
        <Words
          node={node}
          heading={typeof content.title === "string" ? content.title : typeof content.header === "string" ? content.header : undefined}
          value={typeof content.body === "string" ? content.body : typeof content.title === "string" ? (typeof content.text === "string" ? content.text : "") : whiteboardNodeText(node)}
        />
      );
    default:
      return <Words node={node} value={whiteboardNodeText(node)} />;
  }
}

function nodeStyle(node: WhiteboardNode): CSSProperties {
  const note = node.type === "note";
  const shape = node.type === "shape";
  return {
    left: node.x,
    top: node.y,
    width: node.width,
    height: node.height,
    zIndex: node.zIndex,
    transform: node.rotation ? `rotate(${node.rotation}deg)` : undefined,
    background: shape
      ? "transparent"
      : colour(paint(node, "fill", ["fill"], note ? "color-mix(in oklab, var(--accent-gold) 28%, var(--card-paper))" : "var(--card-paper)")),
    borderColor: colour(paint(node, "stroke", ["stroke"], note ? "transparent" : "var(--card-border)")),
    borderWidth: shape ? 0 : Number(paint(node, "strokeWidth", ["strokeWidth"], 1)),
    borderRadius: Number(paint(node, "borderRadius", ["borderRadius", "radius"], note ? 3 : 10)),
    color: String(paint(node, "color", ["textColor", "color"], "var(--text-primary)")),
  };
}

/**
 * A board as a reader sees it outside the studio: one page (the one named, or
 * the board's own) with every object at its own place, size and colour, its
 * ink and its pictures, scaled to the width it is given, and nothing that
 * edits. Embeds, public links and other read-only views draw this.
 */
export function BoardView({ content: raw, pageId: wanted, artifactId, mostHeight }: {
  content: unknown;
  pageId?: string;
  /** The board's own id, for pictures read from its OneNote page. */
  artifactId?: string;
  /** Drawn whole within this height, in the middle, where there is no room to scroll. */
  mostHeight?: number;
}) {
  const content = useMemo(() => normalizeWhiteboardContent(raw), [raw]);
  const pageId = [wanted, content.viewport.pageId].find((id) => content.pages.some((page) => page.id === id)) ?? content.pages[0]?.id;
  const nodes = useMemo(
    () =>
      content.nodes
        // An empty text box holds nothing to show.
        .filter((node) => node.pageId === pageId && !node.hidden && (node.type !== "text" || whiteboardNodeText(node).trim()))
        .sort((a, b) => a.zIndex - b.zIndex),
    [content, pageId],
  );
  const paper = useMemo(() => paperUnderInk(nodes), [nodes]);
  const edges = content.edges.filter((edge) => edge.pageId === pageId);
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  if (!nodes.length) return <p className="text-ui text-[var(--text-secondary)]">{content.pages.length > 1 ? "This page is empty." : "This board is empty."}</p>;
  const left = Math.min(...nodes.map((node) => node.x)) - PAD;
  const top = Math.min(...nodes.map((node) => node.y)) - PAD;
  const boardWidth = Math.max(...nodes.map((node) => node.x + node.width)) + PAD - left;
  const boardHeight = Math.max(...nodes.map((node) => node.y + node.height)) + PAD - top;
  // Never blow a small board up past its own size; shrink a wide one to fit.
  const scale = width ? Math.min(1, width / boardWidth, (mostHeight ?? Infinity) / boardHeight) : 0;
  const aside = Math.max(0, (width - boardWidth * scale) / 2);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const canvasColor = content.settings?.canvasColor;

  return (
    <div
      ref={frame}
      className="board-view"
      role="img"
      aria-label={`Whiteboard with ${nodes.length} ${nodes.length === 1 ? "object" : "objects"}`}
      style={{
        height: scale ? boardHeight * scale : 320,
        background: canvasColor && !PAPER_DEFAULTS.has(canvasColor.toLowerCase()) ? canvasColor : undefined,
      }}
    >
      {scale ? (
        <div
          className="board-view-plane"
          style={{
            width: boardWidth,
            height: boardHeight,
            transform: `translateX(${mostHeight ? aside : 0}px) scale(${scale}) translate(${-left}px, ${-top}px)`,
          }}
        >
          <svg className="board-view-edges" style={{ left, top, width: boardWidth, height: boardHeight }} viewBox={`${left} ${top} ${boardWidth} ${boardHeight}`} aria-hidden>
            {edges.map((edge) => {
              const from = byId.get(edge.from);
              const to = byId.get(edge.to);
              if (!from || !to) return null;
              const x1 = from.x + from.width / 2;
              const y1 = from.y + from.height / 2;
              const x2 = to.x + to.width / 2;
              const y2 = to.y + to.height / 2;
              return (
                <g key={edge.id}>
                  <line x1={x1} y1={y1} x2={x2} y2={y2} />
                  {edge.label ? (
                    <text x={(x1 + x2) / 2} y={(y1 + y2) / 2} textAnchor="middle">
                      {edge.label}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
          <BoardArtifactContext.Provider value={artifactId}>
            {nodes.map((node) => (
              <div
                key={node.id}
                className="whiteboard-node board-view-node"
                data-type={node.type}
                data-native={node.provenance?.source === "onenote" || Boolean(nativeType(node)) || undefined}
                style={nodeStyle(node)}
              >
                <Body node={node} paper={paper.get(node.id)} />
              </div>
            ))}
          </BoardArtifactContext.Provider>
        </div>
      ) : null}
    </div>
  );
}
