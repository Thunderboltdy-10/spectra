"use client";

import { boardPictureSource } from "@/features/spectra/whiteboard/figures";
import { pinchAsWheel } from "@/lib/pinch-as-wheel";
import { IslandMark } from "@/components/ui/island-marks";
import { StudioNote } from "./studio-note";
import { isDefaultView, openingView } from "../whiteboard/view";
import { registerPanned } from "../hand/pan";
import { useBeingWritten } from "../collaboration/local-only";
import { getFollowedAiActorId, isFollowingAi } from "../collaboration/follow-ai";
import { loadPdfjs, pdfParts } from "@/lib/pdfjs";
import { EMBEDDED, placedSize } from "../presentation/embed-object";
import { embedOfRegion } from "../references/embed-region";
import { useLatest, useStudioContextItems } from "./studio-context-menu";
import { exportNow } from "../files/export-now";
import { StudioToolPane } from "./studio-pane";
import { describeFailure } from "@/components/ui/truthful-state";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BoxSelect,
  CircleDot,
  Eye,
  EyeOff,
  FileCode,
  FileText,
  FileUp,
  Frame,
  Group,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  Grid3X3,
  Layers3,
  LayoutTemplate,
  Link2,
  ListTree,
  Loader2,
  Lock,
  Magnet,
  MousePointer2,
  LassoSelect,
  Package,
  PanelLeft,
  Plus,
  Presentation,
  Redo2,
  Repeat2,
  Scan,
  Search,
  StickyNote,
  Table2,
  TextCursorInput,
  Trash2,
  Undo2,
  Ungroup,
  Unlock,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
  type LucideProps,
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  Eraser,
  Highlighter,
  Paperclip,
  PenLine,
  Shapes,
  PaintBucket,
  Square,
  Map as MapIcon,
} from "lucide-react";
import { createPortal, flushSync } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { useMutation } from "convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { api } from "../../../../convex/_generated/api";
import {
  forwardRef,
  memo,
  useContext,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type FocusEvent as ReactFocusEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ColorField } from "@/components/ui/color-picker";
import { useModalFocus } from "@/components/ui/use-modal-focus";
import {
  abortArtifactImportUpload,
  beginArtifactImportOriginal,
  completeArtifactImport,
  getArtifactAssets,
  uploadArtifactImportOriginal,
  uploadArtifactAsset,
  type SpectraArtifact,
  type SpectraArtifactAsset,
} from "../data/api";
import {
  createWhiteboardNode,
  normalizeWhiteboardContent,
  whiteboardNodeText,
  withWhiteboardNodeText,
  type WhiteboardContent,
  type WhiteboardEdge,
  type WhiteboardNode,
  type WhiteboardNodeType,
} from "../whiteboard/model";
import {
  buildWhiteboardPackage,
  buildWhiteboardSvg,
  importWhiteboardFile,
} from "../whiteboard/io";
import { uniqueToken } from "@/lib/unique-token";
import { getWorkDefinition } from "../work/registry";
import { isArtifactTypeKey } from "../artifacts/identity";
import { suggestedEmbedInteraction } from "../capabilities";
import { spectraBus } from "../events";
import { bestByExcerpt, type WorkRegion } from "../anchors/locate";
import { regionElement, useOpenAnchor, type AnchorLanding } from "../anchors/use-open-anchor";
import { collectText } from "../../../../shared/semantic-chunks";
import type { ReferenceNode } from "../references";
import { aiRegionAttr, pathTouches } from "./ai-region-path";
import { targetAttrs } from "../collaboration/target-attributes";
import { useStudioContract } from "./studio-contract";
import {
  applyStudioHistory,
  commitStudioGesture,
  studioValuesEqual,
  type StudioHistoryEntry,
} from "./artifact-studio-value-utils";
import { StudioItemRail } from "./studio-item-rail";
import { PageThumbnail } from "../whiteboard/page-thumbnail";
import {
  ArtifactWorkbar,
  WorkbarItemSelector,
  type CommandBinding,
} from "./artifact-workbar";
import { projectBindingsFromIr } from "../capabilities";
import { enforcePdfInput } from "../../../../shared/parser-limits";
import { ArtifactEmbedById } from "./artifact-embed-host";
import { freePlace } from "../whiteboard/free-place";
import { ArtifactRichTextEditor } from "./artifact-rich-text-editor";
import { SpectraStoredText } from "./spectra-rich-content";
import {
  artifactBlobSha256,
  downloadDocumentBlob,
} from "./artifact-studio-file-utils";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { cleanOfficeHtml, pastedFiles } from "../rich-content/clipboard";
import { useCopiedEmbeds, withOwnEmbeds } from "./use-copied-embeds";
import { generateJSON } from "@tiptap/core";
import { richContentFromProseMirror, richContentFromStored, richContentToMarkdown, richContentToPlainText } from "../rich-content";
import { fieldExtensions } from "../editor/field-extensions";
import { isSafeIntakeMediaType, SAFE_INTAKE_MEDIA_TYPES } from "../../../../shared/intake-integrity";
import { paperUnderInk, HIGHLIGHTER_OPACITY, isDarkInk, InkDrawing, LiveStroke, livePath, strokeOnPaper } from "../whiteboard/ink-view";
import { BoardArtifactContext, nativePictureUrl, onenoteMediaUrl, onenoteObjectMediaUrl, onenotePictureSrc, withOnenotePictures } from "../whiteboard/onenote-media";
import { lassoPick, type LassoPoint } from "../whiteboard/lasso";
import { addInkStroke, eraseInkAt, HIGHLIGHTER_COLORS, PEN_COLORS, PEN_WIDTHS, type EraserMode } from "../whiteboard/ink-edit";
import { SHAPE_DEFAULT_SIZE, SHAPE_KINDS, SHAPE_NAMES, shapeKind, shapePath, shapeTextInset, type ShapeKind } from "../whiteboard/shapes";
import { BOX_HANDLES, handleCursor, resizeRotatedBox, type BoxHandle } from "../whiteboard/resize";
import { simplifyPoints, type InkTool } from "../whiteboard/ink";

type Tool = "select" | "lasso" | "hand" | "connector" | "pen" | "highlighter" | "eraser" | WhiteboardNodeType;
function isInkTool(tool: Tool): tool is InkTool | "eraser" {
  return tool === "pen" || tool === "highlighter" || tool === "eraser";
}
/** Screen px the eraser reaches around the pointer, whatever the zoom. */
const ERASER_RANGE = { min: 2, max: 48, step: 1 } as const;
/** How thick each pen can be, in board px at 100%. */
const INK_RANGE = { pen: { min: 0.5, max: 12, step: 0.5 }, highlighter: { min: 4, max: 40, step: 1 } } as const;
/** The tools that put an object down where the board is clicked or dragged across. */
const PLACING_TOOLS = new Set<string>(["note", "text", "shape", "frame", "card", "table"]);
function isPlacingTool(tool: Tool): tool is WhiteboardNodeType {
  return PLACING_TOOLS.has(tool);
}
/** Objects whose picture would be distorted by stretching keep their proportions. */
function keepsAspect(node: WhiteboardNode) {
  return node.type === "image" || node.type === "drawing";
}
/** Objects whose words decide their height while they are written in. */
/**
 * How tall the words in a text field are, whatever box holds them: from the
 * top of the first block to the bottom of the last, with their margins and
 * the field's own padding. (An editor stretches to fill its box, so its own
 * height only ever reports the box.) Blocks share an offset parent, so their
 * offsets compare directly.
 */
function wordsHeight(host: HTMLElement) {
  const field = host.querySelector<HTMLElement>(".ProseMirror, :scope > .spectra-prose") ?? host;
  const blocks = [...field.children].filter((child): child is HTMLElement => child instanceof HTMLElement);
  if (!blocks.length) return 0;
  const first = blocks[0]!;
  const last = blocks[blocks.length - 1]!;
  // Layout offsets, so neither the board's zoom nor a turned object skews it.
  const margins = field === host ? 0 : parseFloat(getComputedStyle(first).marginTop || "0") + parseFloat(getComputedStyle(last).marginBottom || "0");
  const fieldStyle = getComputedStyle(field);
  const fieldPadding = field === host ? 0 : parseFloat(fieldStyle.paddingTop) + parseFloat(fieldStyle.paddingBottom);
  return last.offsetTop + last.offsetHeight - first.offsetTop + margins + fieldPadding;
}

function fitsText(node: WhiteboardNode) {
  return node.type === "text" || node.type === "note" || node.type === "shape";
}

/** A shape's outline as an icon, so the picker shows the shape it puts down. */
function shapeIcon(kind: ShapeKind): LucideIcon {
  const Icon = forwardRef<SVGSVGElement, LucideProps>(function ShapeIcon({ className, size }, ref) {
    const box = kind === "arrow" ? [20, 13] : kind === "ellipse" || kind === "rectangle" || kind === "rounded" ? [20, 15] : [20, 20];
    return (
      <svg ref={ref} viewBox="0 0 20 20" width={size ?? 16} height={size ?? 16} className={className} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" aria-hidden="true">
        <path d={shapePath(kind, box[0]!, box[1]!, 1.5)} transform={`translate(0 ${(20 - box[1]!) / 2})`} />
      </svg>
    );
  });
  Icon.displayName = `ShapeIcon(${kind})`;
  return Icon as unknown as LucideIcon;
}
const SHAPE_ICONS = Object.fromEntries(SHAPE_KINDS.map((kind) => [kind, shapeIcon(kind)])) as Record<ShapeKind, LucideIcon>;
/** What a file is, in words, from its type or its name. */
function fileKindName(mediaType: string, name: string) {
  const known: Record<string, string> = {
    "application/pdf": "PDF",
    "text/plain": "Text",
    "text/csv": "CSV",
    "text/markdown": "Markdown",
    "application/json": "JSON",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "Word document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "Excel workbook",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PowerPoint deck",
  };
  if (known[mediaType]) return known[mediaType];
  if (mediaType.startsWith("audio/")) return "Audio";
  if (mediaType.startsWith("video/")) return "Video";
  return name.match(/\.([a-z0-9]{1,6})$/i)?.[1]?.toUpperCase() ?? "File";
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** Objects with a fill a person would choose. */
const FILLABLE = new Set<WhiteboardNodeType>(["note", "shape", "card", "frame", "table"]);
/** Quiet fills that keep dark words readable, in both themes. */
const FILL_SWATCHES = [
  "var(--card-paper)",
  "#fff1a8",
  "#ffd8b8",
  "#f9cfd8",
  "#e3d6f6",
  "#cfe3fb",
  "#cdeedd",
  "#e7e5df",
  "transparent",
] as const;

type InkCase = Record<InkTool, { color: string; width: number }>;
const INK_CASE_KEY = "spectra:ink-case:v1";

/** The pens as this person last left them, on any board on this device. */
function readInkCase(): InkCase {
  const plain: InkCase = {
    pen: { color: PEN_COLORS[0], width: PEN_WIDTHS.pen[1] },
    highlighter: { color: HIGHLIGHTER_COLORS[0], width: PEN_WIDTHS.highlighter[1] },
  };
  if (typeof window === "undefined") return plain;
  try {
    const kept = JSON.parse(window.localStorage.getItem(INK_CASE_KEY) ?? "{}") as Partial<Record<InkTool, { color?: unknown; width?: unknown }>>;
    for (const tool of ["pen", "highlighter"] as const) {
      const { color, width } = kept[tool] ?? {};
      if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) plain[tool].color = color;
      if (typeof width === "number" && Number.isFinite(width)) plain[tool].width = clampTo(width, INK_RANGE[tool]);
    }
  } catch {
    // Unreadable: the pens start plain.
  }
  return plain;
}

function keepInkCase(value: InkCase) {
  try {
    window.localStorage.setItem(INK_CASE_KEY, JSON.stringify(value));
  } catch {
    // Kept for this board only.
  }
}

function clampTo(value: number, range: { min: number; max: number; step: number }) {
  const stepped = Math.round(value / range.step) * range.step;
  return Math.min(range.max, Math.max(range.min, stepped));
}

/** One key per tool, as in every drawing app; held off while typing. */
const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  l: "lasso",
  h: "hand",
  n: "note",
  t: "text",
  s: "shape",
  c: "connector",
  p: "pen",
  m: "highlighter",
  e: "eraser",
  f: "frame",
};

/** A picture's own size, or nothing when the browser cannot read it. */
async function pictureSize(file: Blob) {
  try {
    const bitmap = await createImageBitmap(file);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    return undefined;
  }
}

/** A picture's proportions, no larger than a comfortable 480 px on its long side. */
function fitPicture(size: { width: number; height: number }) {
  const scale = Math.min(1, 480 / Math.max(1, size.width), 480 / Math.max(1, size.height));
  return {
    width: Math.max(24, Math.round(size.width * scale)),
    height: Math.max(24, Math.round(size.height * scale)),
  };
}

/** Room for pasted words: a short line as wide as it reads, a longer text as a note. */
function pastedTextSize(text: string, note: boolean) {
  const lines = text.split("\n");
  if (note) {
    const width = 260;
    const rows = lines.reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 30)), 0);
    return { width, height: Math.min(520, Math.max(150, 28 + rows * 21)) };
  }
  const longest = Math.max(...lines.map((line) => line.length));
  const width = Math.min(520, Math.max(120, 24 + longest * 10.5));
  const rows = lines.reduce((total, line) => total + Math.max(1, Math.ceil((line.length * 10.5) / (width - 24))), 0);
  return { width: Math.round(width), height: Math.round(26 + rows * 30) };
}

type Drag = {
  mode: "node" | "pan" | "resize" | "rotate" | "marquee" | "lasso" | "ink" | "erase" | "create";
  /** The handle a resize pulls. */
  handle?: BoxHandle;
  pointerId: number;
  usingPen?: boolean;
  nodeId?: string;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  startWidth?: number;
  startHeight?: number;
  nodeStarts?: Record<string, { x: number; y: number }>;
  /** Several picked objects resized together: each one's box at the start. */
  groupStarts?: Record<string, Marquee>;
  snapshot: WhiteboardContent;
  boxes?: ReadonlyMap<string, GestureBox>;
  /** A rotation: the angle of the pointer about the object's centre at the press. */
  startAngle?: number;
  erased?: WhiteboardContent;
  initialSelection?: string[];
  /** True once a node drag has actually moved, so a click is not a no-op edit. */
  moved?: boolean;
};
/** Live alignment guides in world coordinates, shown only while dragging. */
type Guides = { x?: number; y?: number };
type Marquee = { x: number; y: number; width: number; height: number };
/** What a live gesture changes on an object until it is let go. */
type GestureBox = Partial<Marquee & { rotation: number }>;
type NodeHandle = BoxHandle | "rotate";

/**
 * User-facing nouns for the object types. The type key is a schema key, and
 * printing it at a reader is exactly what D13 rules out ("embed", "planner_task").
 */
const NODE_NOUNS: Record<WhiteboardNodeType, string> = {
  text: "Text",
  note: "Sticky note",
  shape: "Shape",
  image: "Image",
  embed: "Linked work",
  frame: "Frame",
  group: "Group",
  table: "Table",
  card: "Card",
  drawing: "Ink",
};

/** How close, in screen pixels, an edge or centre has to be to snap. */

const SNAP_PIXELS = 7;

/** The ink tools again, side by side in the tray, so changing pen never means a menu. */
const INK_TRAY_TOOLS = [
  ["pen", PenLine, "Pen"],
  ["highlighter", Highlighter, "Highlighter"],
  ["eraser", Eraser, "Eraser"],
] as const satisfies readonly (readonly [Tool, LucideIcon, string])[];
const INK_COLOR_NAMES: Record<string, string> = {
  "#1f1f1f": "Black", "#2f5fb3": "Blue", "#c23b3b": "Red", "#2e7d4f": "Green", "#7a4fb5": "Purple",
  "#ffe066": "Yellow", "#8be08b": "Green", "#7fd3f7": "Blue", "#ffa3d1": "Pink",
};

/** Object tools that always live in the overflow menu. */
const BOARD_OBJECTS = [
  ["frame", Frame, "Frame"],
  ["card", BoxSelect, "Card"],
  ["table", Table2, "Table"],
] as const satisfies readonly (readonly [Tool, LucideIcon, string])[];

/** The side panels, in the order the menu lists them. `true` means it edits. */
const BOARD_PANELS = [
  ["layers", Layers3, "Pages and layers", false],
  ["templates", LayoutTemplate, "Templates", true],
  ["search", Search, "Find on board", false],
  ["outline", ListTree, "Accessible outline", false],
] as const satisfies readonly (readonly [
  "layers" | "templates" | "search" | "outline",
  LucideIcon,
  string,
  boolean,
])[];

/** One icon per format, so the export group is readable at a glance (D16). */

const BOARD_EXPORTS = [
  ["png", ImageIcon, "Export PNG image"],
  ["svg", FileCode, "Export editable SVG"],
  ["pdf", FileText, "Export PDF"],
  ["package", Package, "Export portable board"],
] as const satisfies readonly (readonly [
  "png" | "svg" | "pdf" | "package",
  LucideIcon,
  string,
])[];

/** Clipboards rewrite line endings and may add a trailing newline. */
function normalizeBoardClipboardText(value: string) {
  return value.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function centerX(node: WhiteboardNode) {
  return node.x + node.width / 2;
}
function centerY(node: WhiteboardNode) {
  return node.y + node.height / 2;
}

/**
 * Where a connector leaves one object and meets the other: on their edges, a
 * little off them, so both ends and the arrow show instead of running under
 * the objects to their centres. Overlapping objects fall back to the centres.
 */
function connectorEnds(from: WhiteboardNode, to: WhiteboardNode) {
  const cx1 = centerX(from), cy1 = centerY(from), cx2 = centerX(to), cy2 = centerY(to);
  const dx = cx2 - cx1, dy = cy2 - cy1;
  const length = Math.hypot(dx, dy);
  if (length < 1) return { x1: cx1, y1: cy1, x2: cx2, y2: cy2 };
  // How far along the centre line the line leaves a box of this size.
  const exit = (node: WhiteboardNode) =>
    Math.min(
      dx ? node.width / 2 / Math.abs(dx) : Infinity,
      dy ? node.height / 2 / Math.abs(dy) : Infinity,
    );
  const gap = 6 / length;
  const start = exit(from) + gap;
  const end = 1 - exit(to) - gap;
  if (start >= end) return { x1: cx1, y1: cy1, x2: cx2, y2: cy2 };
  return { x1: cx1 + dx * start, y1: cy1 + dy * start, x2: cx1 + dx * end, y2: cy1 + dy * end };
}

/**
 * The bounding box of a set of objects, in world coordinates. Used by fit,
 * by the minimap and by export scoping, so all three agree on where the work is.
 */
function boundsOf(nodes: readonly WhiteboardNode[]) {
  if (!nodes.length) return undefined;
  return {
    left: Math.min(...nodes.map((node) => node.x)),
    top: Math.min(...nodes.map((node) => node.y)),
    right: Math.max(...nodes.map((node) => node.x + node.width)),
    bottom: Math.max(...nodes.map((node) => node.y + node.height)),
  };
}

function objectCount(count: number) {
  return `${count} ${count === 1 ? "object" : "objects"}`;
}

function styleValue(
  node: WhiteboardNode,
  key: string,
  fallback: string | number,
) {
  const value = node.style?.[key];
  return typeof value === "string" || typeof value === "number"
    ? value
    : fallback;
}

/**
 * One resolution order for every painted property: the node's `style` wins,
 * then a matching key on its own content, then the type default. Imported
 * boards carry appearance on `content`, native ones on `style`, and both have
 * to render the same way.
 */
/* The near-whites boards were saved with before the board was drawn on card
   paper. They mean "no colour chosen", so they get the paper, not a flat
   white that ignores the theme. */
// Plain paper, as older boards and OneNote pages stored it: the board shows
// its own surface, which follows light and dark, instead of a white slab.
const PAPER_DEFAULTS = new Set(["#fbfbf8", "#fbfaf7", "#ffffff", "#fff", "white"]);

function boardColor(chosen: string | undefined) {
  return chosen && !PAPER_DEFAULTS.has(chosen.toLowerCase()) ? chosen : undefined;
}

/**
 * The dot grid as drawn at a zoom: the dots grow and shrink with the board,
 * and once they would crowd into a haze the grid shows every second step, then
 * every fourth, as a map drops its finer lines when zoomed out.
 */
function worldTransform({ x, y, zoom }: WhiteboardContent["viewport"]) {
  return `translate3d(${-x * zoom}px, ${-y * zoom}px, 0) scale(${zoom})`;
}

function dotGrid(gridSize: number, zoom: number) {
  let step = gridSize * zoom;
  while (step < 14) step *= 2;
  const dot = Math.min(2.25, Math.max(0.75, 1.25 * zoom));
  return { "--board-grid": `${step}px`, "--board-dot-size": `${dot}px` };
}

function visual(
  node: WhiteboardNode,
  content: Record<string, unknown>,
  key: string,
  contentKeys: readonly string[],
  fallback: string | number,
) {
  const fromContent = contentKeys
    .map((name) => content[name])
    .find((value) => typeof value === typeof fallback) as
    string | number | undefined;
  return styleValue(node, key, fromContent ?? fallback);
}

/**
 * The registry's one user-facing type name. A board that embeds other work must
 * never print a raw blueprint key at the reader (`planner_task`, "flashcard
 * deck"): D13, and D15 for the word "artifact".
 */
function workTypeName(artifact?: SpectraArtifact) {
  if (!artifact) return undefined;
  return getWorkDefinition(
    artifact.blueprintKey as Parameters<typeof getWorkDefinition>[0],
  )?.userFacingName;
}

function nodeFontWeight(
  node: WhiteboardNode,
  content: Record<string, unknown>,
): CSSProperties["fontWeight"] {
  const fallback = node.type === "text" ? 400 : 500;
  const contentWeight = content.fontWeight;
  const value = styleValue(
    node,
    "fontWeight",
    typeof contentWeight === "string" || typeof contentWeight === "number"
      ? contentWeight
      : fallback,
  );
  if (
    value === "normal" ||
    value === "bold" ||
    value === "bolder" ||
    value === "lighter"
  ) {
    return value;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 1 && numeric <= 1000
    ? numeric
    : fallback;
}

/** Focuses a native text control with the caret after its last character. */
function focusTextControlAtEnd(control: Element) {
  if (
    !(control instanceof HTMLInputElement) &&
    !(control instanceof HTMLTextAreaElement)
  )
    return;
  window.requestAnimationFrame(() => {
    control.focus();
    control.setSelectionRange(control.value.length, control.value.length);
  });
}

/**
 * A note's, shape's or card's words. At rest they are drawn by the shared
 * renderer (lists, checklists, math and links read as themselves); a
 * double-click opens the same field every other text uses, writing Markdown.
 */
function WhiteboardText({
  path,
  value,
  editing,
  label,
  heading,
  placeholder,
  style,
  onChange,
  onFocus,
  onPointerDown,
  onDoubleClick,
}: {
  path?: string;
  value: string;
  editing: boolean;
  label: string;
  heading?: string;
  /** Shown, quietly, where an empty field would otherwise be nothing at all. */
  placeholder?: string;
  style: CSSProperties;
  onChange: (value: string) => void;
  onFocus: () => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const artifactId = useContext(BoardArtifactContext);
  const pictureSrc = useMemo(() => onenotePictureSrc(artifactId), [artifactId]);
  return (
    <div
      className="whiteboard-node-text"
      {...(path ? targetAttrs(path) : {})}
      data-editing={editing || undefined}
      data-empty={!value.trim() || undefined}
      data-wheel-scroll={heading ? "" : undefined}
      {...(editing ? {} : { role: "group", "aria-label": label })}
      style={style}
      onPointerDown={onPointerDown}
      onDoubleClick={editing ? undefined : onDoubleClick}
    >
      {heading ? <strong className="whiteboard-card-heading">{heading}</strong> : null}
      {editing ? (
        <ArtifactRichTextEditor
          value={value}
          format="markdown"
          variant="bare"
          resolveImageSrc={pictureSrc}
          styles
          autoFocus
          label={label}
          placeholder={placeholder ?? "Write something"}
          onFocus={onFocus}
          onChange={onChange}
        />
      ) : !value.trim() && placeholder ? (
        <p className="whiteboard-node-placeholder">{placeholder}</p>
      ) : (
        <BoardStoredText value={value} />
      )}
    </div>
  );
}

/**
 * A OneNote outline in OneNote's own type, so its words wrap inside the width
 * OneNote gave it. Pages opened before the font was kept read 15px: that is
 * OneNote's 11pt Calibri, the default for a page.
 */
function oneNoteType(node: WhiteboardNode) {
  const style = node.style ?? {};
  const family = typeof style.fontFamily === "string" && style.fontFamily ? style.fontFamily : "Calibri";
  const stored = Number(style.fontSize);
  const size = typeof style.fontFamily === "string" && stored > 0 ? stored : 44 / 3;
  return { size, name: family, family: `"${family}", Carlito, var(--font-sans)` };
}

/** Stored text, with OneNote's pictures shown where its paragraphs hold them. */
function BoardStoredText({ value }: { value: string }) {
  const artifactId = useContext(BoardArtifactContext);
  return <SpectraStoredText value={withOnenotePictures(value, artifactId)} />;
}

/** A picture that lives in the OneNote page, read from the family Spectra keeps. */
function NativePicture({ node, sha }: { node: WhiteboardNode; sha?: string }) {
  const artifactId = useContext(BoardArtifactContext);
  // Try the picture by hash, then by object (OneNote may hold a newer copy
  // than the board knows of). Failure belongs to an address: a hash arriving
  // later tries again.
  const [failed, setFailed] = useState<readonly string[]>([]);
  const object = node.provenance?.source === "onenote" ? node.provenance.sourceId : undefined;
  const candidates = artifactId
    ? [sha ? onenoteMediaUrl(artifactId, sha) : undefined, object ? onenoteObjectMediaUrl(artifactId, object) : undefined].filter((url): url is string => Boolean(url))
    : [];
  const src = candidates.find((url) => !failed.includes(url));
  useEffect(() => {
    if (src || !failed.length) return;
    // Object URLs can start working as soon as the Bridge fetches the picture.
    const timer = window.setTimeout(() => setFailed([]), 30_000);
    return () => window.clearTimeout(timer);
  }, [src, failed.length]);
  if (!src)
    return (
      <div className="whiteboard-empty-media" title="OneNote has not downloaded this picture yet. Spectra for desktop asks for it again every few minutes while OneNote is online.">
        <ImagePlus className="h-5 w-5" />
        Picture on its way
        <small>It arrives once OneNote is online</small>
      </div>
    );
  return (
    // Served from the kept family, by content hash.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={node.semanticLabel ?? ""} draggable={false} onError={() => setFailed((current) => [...current, src])} />
  );
}

function BoardNode({
  node,
  artifact,
  asset,
  assetsLoading,
  selected,
  aiActive,
  readOnly,
  compact,
  onSelect,
  onPointerDown,
  onResizePointerDown,
  onTextChange,
  onContentChange,
  onFit,
  path,
  startEditing,
  editNonce,
  onDiscard,
  resizable,
  paper,
  handleZoom,
  onOpenOnenotePage,
  previewing,
  rotatable,
}: {
  /** Pictures under a drawing: ink written on them keeps its colour in dark mode. */
  paper?: string;
  node: WhiteboardNode;
  artifact?: SpectraArtifact;
  asset?: SpectraArtifactAsset;
  /** Board media is still being fetched, so "unavailable" would be a lie. */
  assetsLoading: boolean;
  selected: boolean;
  aiActive: boolean;
  readOnly: boolean;
  compact: boolean;
  /** `focus` when a field inside took focus, which is not a press of its own. */
  onSelect: (additive: boolean, focus?: boolean) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onResizePointerDown: (event: ReactPointerEvent<HTMLButtonElement>, handle: NodeHandle) => void;
  onTextChange: (value: string) => void;
  onContentChange: (change: Record<string, unknown>) => void;
  /** The height the words being written need, so the object grows with them. */
  onFit: (height: number) => void;
  /** Canonical pointer for this node, e.g. `/nodes/3`. */
  path?: string;
  /** A text or note just put down opens ready to write in. */
  startEditing?: boolean;
  /** Changes when the board asks this object to start editing (Enter). */
  editNonce?: number;
  /** Takes away a text box whose writing ended with no words. */
  onDiscard?: () => void;
  /** The one object picked: it shows its eight handles. */
  resizable: boolean;
  handleZoom?: number;
  onOpenOnenotePage?: (pageKey: string) => void;
  previewing?: boolean;
  /** Shows the knob that turns it. OneNote keeps no rotation, so only Spectra's own objects turn. */
  rotatable?: boolean;
}) {
  const [editingText, setEditingText] = useState(Boolean(startEditing));
  const nodeElementRef = useRef<HTMLDivElement>(null);
  // Writing ended with no words: a text box is nothing without them.
  const wasEditingRef = useRef(editingText);
  const emptyText = node.type === "text" && !whiteboardNodeText(node).trim();
  useEffect(() => {
    const ended = wasEditingRef.current && !editingText;
    wasEditingRef.current = editingText;
    if (ended && emptyText && !readOnly) onDiscard?.();
  }, [editingText, emptyText, readOnly, onDiscard]);
  useEffect(() => {
    if (!selected) setEditingText(false);
  }, [selected]);
  // While words are typed, the format bar stays where it can be reached:
  // when the object's top is scrolled above the board, the bar comes down
  // to the board's top edge, as a sticky header would.
  useEffect(() => {
    const element = nodeElementRef.current;
    if (!editingText || !element) return;
    let frame = 0;
    let last = 0;
    let lastShift = 0;
    const place = () => {
      frame = window.requestAnimationFrame(place);
      const canvas = element.closest(".whiteboard-canvas");
      const bar = element.querySelector<HTMLElement>('[role="toolbar"]');
      if (!canvas || !bar) return;
      const frameRect = canvas.getBoundingClientRect();
      const objectRect = element.getBoundingClientRect();
      const room = frameRect.top + 8;
      const natural = objectRect.top - bar.offsetHeight - 14;
      // No room above: below the object when it fits there, so the bar never
      // sits on the words being written; otherwise down to the board's edge,
      // never past the object's own end.
      const below = objectRect.bottom + 14;
      const drop = natural >= room
        ? 0
        : below + bar.offsetHeight <= frameRect.bottom - 8
          ? below - natural
          : Math.max(0, Math.min(room - natural, objectRect.bottom - natural - bar.offsetHeight));
      // Sideways, it slides back inside the board rather than running off it.
      const left = objectRect.left - 15;
      const over = left + bar.offsetWidth - (frameRect.right - 8);
      const shift = over > 0 ? Math.max(frameRect.left + 8 - left, -over) : Math.max(0, frameRect.left + 8 - left);
      if (Math.abs(drop - last) + Math.abs(shift - lastShift) < 0.5) return;
      last = drop;
      lastShift = shift;
      element.style.setProperty("--bar-drop", `${drop}px`);
      element.style.setProperty("--bar-shift", `${shift}px`);
    };
    place();
    return () => {
      window.cancelAnimationFrame(frame);
      element.style.removeProperty("--bar-drop");
      element.style.removeProperty("--bar-shift");
    };
  }, [editingText]);
  useEffect(() => {
    if (!editNonce || readOnly || node.locked || compact) return;
    setEditingText(true);
    // The rich field focuses itself; a card title or table cell is an input.
    window.requestAnimationFrame(() => {
      const control = nodeElementRef.current?.querySelector("input, textarea");
      if (control) focusTextControlAtEnd(control);
    });
  }, [editNonce, readOnly, node.locked, compact]);
  // The object takes the height its words need: text follows them both ways
  // (narrowing it wraps them taller), a note or shape only grows, so nothing
  // is ever clipped, whether the words were typed, pasted, or written by AI.
  // OneNote sizes its own outlines, so opening a page never resizes them (that
  // would be an edit nobody made, written back): they follow only while typed in.
  const nativeAtRest = node.provenance?.source === "onenote" && !editingText;
  const fitHeight = !readOnly && !compact && !node.locked && !nativeAtRest && !previewing && fitsText(node) ? node.height : undefined;
  const fitKind = node.type;
  // A OneNote outline only grows, and only once its words change: opening it
  // to type must not write a new size back to OneNote.
  const fitNative = node.provenance?.source === "onenote";
  // The field that holds the words changes when editing starts or ends, so the
  // watch is set again on the one that is there now.
  const fitSource = editingText ? "editing" : whiteboardNodeText(node);
  useEffect(() => {
    if (fitHeight === undefined) return;
    const host = nodeElementRef.current?.querySelector<HTMLElement>(".whiteboard-node-text");
    if (!host) return;
    const measure = () => {
      const style = getComputedStyle(host);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const inner = wordsHeight(host);
      const outer = nodeElementRef.current;
      const border = outer ? outer.offsetHeight - outer.clientHeight : 0;
      // A shape's words sit inset by a share of its height, so the share is
      // taken out of the whole rather than added on: one step, no creeping.
      const share = fitKind === "shape" && fitHeight > 0 ? Math.min(0.4, (host.offsetTop * 2) / fitHeight) : 0;
      const needed = Math.ceil((inner + padding + border) / (1 - share));
      if (fitKind === "text" && !fitNative ? Math.abs(needed - fitHeight) > 1 : needed > fitHeight + 1) onFit(Math.max(fitKind === "text" ? 32 : 40, needed));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    for (const child of host.children) observer.observe(child);
    // The editor fills its box, so its size says nothing when words are taken
    // away: what was typed is watched instead.
    const typed = new MutationObserver(measure);
    typed.observe(host, { childList: true, characterData: true, subtree: true });
    if (!fitNative) measure();
    return () => {
      observer.disconnect();
      typed.disconnect();
    };
  }, [fitHeight, fitKind, fitNative, fitSource, onFit]);
  if (node.hidden) return null;
  const nativeType = node.type === "text" && (node.provenance?.source === "onenote" || typeof node.style?.fontFamily === "string")
    ? oneNoteType(node) : undefined;
  const shape = node.type === "shape" ? shapeKind(objectRecord(node.content).shape) : undefined;
  const shapeInset = shape ? shapeTextInset(shape) : undefined;
  const content =
    node.content &&
    typeof node.content === "object" &&
    !Array.isArray(node.content)
      ? (node.content as Record<string, unknown>)
      : {};
  const nativeFile = node.provenance?.source === "onenote" && (
    content.kind === "onenote-attachment" ||
    (node.locked && (content.text === "File in OneNote" || content.text === "Recording in OneNote"))
  );
  const fileName = String(content.name ?? (nativeFile ? content.title : undefined) ?? "File");
  const beginTextEditing = (event: ReactMouseEvent<HTMLElement>) => {
    if (readOnly || node.locked || compact) return;
    event.preventDefault();
    event.stopPropagation();
    flushSync(() => setEditingText(true));
    focusTextControlAtEnd(event.currentTarget);
  };
  const textPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    // Select-mode follows the familiar canvas contract: drag anywhere on an
    // object to move it; double-click its text to enter editing. Once editing,
    // pointer gestures belong to the native input for caret/selection.
    if (editingText) event.stopPropagation();
  };
  return (
    <div
      ref={nodeElementRef}
      className="whiteboard-node"
      data-anchor-region={compact ? undefined : node.id}
      data-ai-region={aiRegionAttr(aiActive)}
      {...(path ? targetAttrs(path) : {})}
      data-type={node.type}
      data-native={node.provenance?.source === "onenote" || Boolean(nativeType) || undefined}
      data-selected={selected || undefined}
      data-locked={node.locked || undefined}
      style={{
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        zIndex: node.zIndex,
        transform: `rotate(${node.rotation}deg)`,
        ...(shape
          ? ({
              "--shape-fill": String(visual(node, content, "fill", ["fill"], "var(--card-paper)")),
              "--shape-stroke": String(visual(node, content, "stroke", ["stroke"], "var(--text-secondary)")),
            } as CSSProperties)
          : {}),
        background: shape ? "transparent" : String(
          visual(
            node,
            content,
            "fill",
            ["fill"],
            node.type === "note" ? "color-mix(in oklab, var(--accent-gold) 28%, var(--card-paper))" : "var(--card-paper)",
          ),
        ),
        borderColor: String(
          visual(
            node,
            content,
            "stroke",
            ["stroke"],
            node.type === "note" ? "transparent" : "var(--card-border)",
          ),
        ),
        borderWidth: shape ? 0 : Number(
          visual(node, content, "strokeWidth", ["strokeWidth"], 1),
        ),
        borderRadius: Number(
          visual(
            node,
            content,
            "borderRadius",
            ["borderRadius"],
            node.type === "note" ? 3 : 10,
          ),
        ),
        color: String(
          visual(
            node,
            content,
            "color",
            ["textColor", "color"],
            "var(--text-primary)",
          ),
        ),
      }}
      onKeyDown={(event) => {
        // Escape puts the pen down: the words stay, the object stays picked,
        // and the board's own keys (Delete, arrows) answer again.
        // (ProseMirror marks every Escape handled, so `defaultPrevented` says nothing;
        // the floating format bar stops the ones it uses.)
        if (event.key !== "Escape" || !editingText) return;
        event.preventDefault();
        event.stopPropagation();
        setEditingText(false);
        nodeElementRef.current?.closest<HTMLElement>(".whiteboard-canvas")?.focus({ preventScroll: true });
      }}
      onClick={(event) => {
        event.stopPropagation();
        // A press holds the pointer on the object, so the click lands on the
        // object itself rather than its words: then its own words are meant.
        const textControl =
          (event.target as Element).closest("input, textarea, .whiteboard-node-text") ??
          (event.target === event.currentTarget
            ? event.currentTarget.querySelector(".whiteboard-node-text, input, textarea")
            : null);
        if (
          selected &&
          event.detail >= 2 &&
          textControl &&
          event.currentTarget.contains(textControl) &&
          !readOnly &&
          !node.locked &&
          !compact
        ) {
          setEditingText(true);
          focusTextControlAtEnd(textControl);
        }
        onSelect(event.shiftKey);
      }}
      onDoubleClick={(event) => {
        // A double-click anywhere on an object with words opens them, not only
        // on the words' own box: a OneNote line's box is wider than its text.
        // Objects without words let it through, to start a text box there.
        if (editingText || readOnly || node.locked || compact) return;
        const textControl = event.currentTarget.querySelector<HTMLElement>(".whiteboard-node-text, input, textarea");
        if (!textControl) return;
        event.preventDefault();
        event.stopPropagation();
        flushSync(() => setEditingText(true));
        focusTextControlAtEnd(textControl);
      }}
      onPointerDown={onPointerDown}
    >
      {node.type === "frame" ? (
        <span className="whiteboard-frame-title">
          {String(content.title ?? "Frame")}
        </span>
      ) : node.type === "embed" && typeof content.embedId === "string" ? (
        <div className="h-full w-full overflow-auto rounded-card">
          <ArtifactEmbedById embedId={content.embedId} editInPlace={!readOnly && !compact} seamless boxed held={!readOnly && !compact && !selected} className="h-full" />
        </div>
      ) : node.type === "embed" ? (
        <div
          className="whiteboard-embed-node"
          data-unavailable={!artifact || undefined}
        >
          <Link2 className="h-4 w-4" />
          <strong>{artifact?.title ?? "Access unavailable"}</strong>
          <small>{workTypeName(artifact) ?? "Source permission changed"}</small>
        </div>
      ) : node.type === "table" ? (
        <table>
          <tbody>
            {(Array.isArray(content.rows) ? content.rows : []).map(
              (row, rowIndex) => (
                <tr key={rowIndex}>
                  {(Array.isArray(row) ? row : []).map((cell, cellIndex) => (
                    <td key={cellIndex}>
                      <input
                        value={String(cell ?? "")}
                        readOnly={
                          readOnly || node.locked || compact || !editingText
                        }
                        aria-label={`Row ${rowIndex + 1}, column ${cellIndex + 1}`}
                        onPointerDown={textPointerDown}
                        onDoubleClick={beginTextEditing}
                        onFocus={() => onSelect(false, true)}
                        onChange={(event) => {
                          const rows = (
                            Array.isArray(content.rows) ? content.rows : []
                          ).map((currentRow, currentRowIndex) =>
                            currentRowIndex !== rowIndex ||
                            !Array.isArray(currentRow)
                              ? currentRow
                              : currentRow.map(
                                  (currentCell, currentCellIndex) =>
                                    currentCellIndex === cellIndex
                                      ? event.target.value
                                      : currentCell,
                                ),
                          );
                          onContentChange({ rows });
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ),
            )}
          </tbody>
        </table>
      ) : node.type === "drawing" ? (
        <InkDrawing content={node.content} width={node.width} height={node.height} label={node.semanticLabel} paper={paper} />
      ) : node.type === "image" && (typeof content.nativeBlob === "string" || content.nativeUnavailable === true) ? (
        <NativePicture node={node} sha={typeof content.nativeBlob === "string" ? content.nativeBlob : undefined} />
      ) : node.type === "image" && boardPictureSource(content) ? (
        // A figure the AI drew, or a picture from the web: shown as an image, whole.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={boardPictureSource(content)}
          alt={node.semanticLabel ?? ""}
          data-figure=""
          draggable={false}
          referrerPolicy="no-referrer"
        />
      ) : node.type === "image" ? (
        asset?.downloadUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={asset.downloadUrl}
            alt={node.semanticLabel ?? ""}
            draggable={false}
          />
        ) : (
          <div className="whiteboard-empty-media">
            {assetsLoading ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                Loading image
              </>
            ) : (
              <>
                <ImagePlus className="h-5 w-5" />
                Image unavailable
              </>
            )}
          </div>
        )
      ) : node.type === "group" ? (
        <span className="whiteboard-group-label">Group</span>
      ) : node.type === "card" && (content.kind === "file" || nativeFile) ? (
        <div className="whiteboard-file-node" data-unavailable={!asset?.downloadUrl && !(nativeFile && onOpenOnenotePage) || undefined} data-open-onenote={Boolean(nativeFile && onOpenOnenotePage) || undefined}>
          <span className="whiteboard-file-icon" aria-hidden="true">
            <Paperclip className="h-4 w-4" />
          </span>
          <span className="whiteboard-file-text">
            <strong title={fileName}>{fileName}</strong>
            <small>
              {nativeFile
                ? String(content.text ?? "In OneNote")
                : [fileKindName(String(content.mediaType ?? ""), fileName), typeof content.size === "number" ? formatBytes(content.size) : undefined]
                    .filter(Boolean)
                    .join(", ")}
            </small>
          </span>
          {asset?.downloadUrl && !compact ? (
            <a
              className="whiteboard-file-open"
              href={asset.downloadUrl}
              target="_blank"
              rel="noreferrer"
              download={String(content.name ?? "")}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              Open
            </a>
          ) : nativeFile && onOpenOnenotePage ? (
            <button
              type="button"
              className="whiteboard-file-open"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onOpenOnenotePage(node.pageId.slice(3));
              }}
            >
              Open in OneNote
            </button>
          ) : assetsLoading && !nativeFile ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : null}
        </div>
      ) : node.type === "card" &&
        (typeof content.header === "string" ||
          typeof content.body === "string") ? (
        <div className="whiteboard-card-node">
          <input
            {...(path ? targetAttrs(`${path}/content/header`) : {})}
            value={String(content.header ?? "")}
            readOnly={readOnly || node.locked || compact || !editingText}
            aria-label={`${node.semanticLabel || "Card"} title`}
            onPointerDown={textPointerDown}
            onDoubleClick={beginTextEditing}
            onFocus={() => onSelect(false, true)}
            onChange={(event) =>
              onContentChange({ header: event.target.value })
            }
            style={{
              background:
                typeof content.headerBg === "string"
                  ? content.headerBg
                  : "#3f5f72",
              color:
                typeof content.headerColor === "string"
                  ? content.headerColor
                  : "var(--bg-elevated)",
            }}
          />
          <WhiteboardText
            path={path ? `${path}/content/body` : undefined}
            value={String(content.body ?? "")}
            editing={editingText && !readOnly && !node.locked && !compact}
            label={`${node.semanticLabel || "Card"} body`}
            onPointerDown={textPointerDown}
            onDoubleClick={beginTextEditing}
            onFocus={() => onSelect(false, true)}
            onChange={(body) => onContentChange({ body })}
            style={{
              color:
                typeof content.bodyColor === "string"
                  ? content.bodyColor
                  : "inherit",
              "--prose-size": `${typeof content.fontSize === "number" ? content.fontSize : 13}px`,
            } as CSSProperties}
          />
        </div>
      ) : (
        <>
        {shape ? (
          <svg className="whiteboard-shape" viewBox={`0 0 ${node.width} ${node.height}`} preserveAspectRatio="none" aria-hidden="true">
            <path
              d={shapePath(shape, node.width, node.height, Number(visual(node, content, "strokeWidth", ["strokeWidth"], 1.5)) / 2)}
              style={{ fill: "var(--shape-fill)", stroke: "var(--shape-stroke)", strokeWidth: Number(visual(node, content, "strokeWidth", ["strokeWidth"], 1.5)) }}
            />
          </svg>
        ) : null}
        <WhiteboardText
          path={path ? `${path}/content/text` : undefined}
          value={whiteboardNodeText(node)}
          heading={node.type === "card" && typeof content.title === "string" ? content.title : undefined}
          editing={editingText && !readOnly && !node.locked && !compact}
          label={node.semanticLabel || `${node.type} text`}
          placeholder={
            // An empty box says what goes in it once it is chosen; until then
            // its words would sit on whatever is under it.
            readOnly || compact || ((node.type === "text" || node.type === "card") && !selected)
              ? undefined
              : node.type === "note"
                ? "Write a thought"
                : node.type === "shape"
                  ? undefined
                  : "Write here"
          }
          onPointerDown={textPointerDown}
          onDoubleClick={beginTextEditing}
          onFocus={() => onSelect(false, true)}
          onChange={onTextChange}
          style={{
            "--prose-size": `${nativeType ? nativeType.size : Number(
              visual(
                node,
                content,
                "fontSize",
                ["fontSize"],
                node.type === "text" ? 20 : 14,
              ),
            )}px`,
            ...(nativeType ? { "--prose-font": nativeType.family, "--prose-heading-font": nativeType.family } : {}),
            fontWeight: nodeFontWeight(node, content),
            fontStyle: content.fontStyle === "italic" ? "italic" : undefined,
            textAlign:
              content.textAlign === "left" ||
              content.textAlign === "right" ||
              content.textAlign === "center"
                ? content.textAlign
                : node.type === "shape"
                  ? "center"
                  : undefined,
            ...(shapeInset ? { position: "absolute", inset: `${shapeInset.y * 100}% ${shapeInset.x * 100}%`, width: "auto", height: "auto" } : {}),
          } as CSSProperties}
        />
        </>
      )}
      {resizable && selected && !readOnly && !compact && !node.locked && node.type !== "group"
        ? BOX_HANDLES.filter((handle) => {
            if (node.type !== "drawing" || handle.length === 2) return true;
            const span = handle === "n" || handle === "s" ? node.width : node.height;
            return span * (handleZoom ?? 1) >= 54;
          }).map((handle) => (
            <button
              key={handle}
              type="button"
              tabIndex={-1}
              className="whiteboard-node-handle"
              data-handle={handle}
              aria-label={`Resize from the ${HANDLE_NAMES[handle]}`}
              style={{ cursor: handleCursor(handle, node.rotation) }}
              {...(path ? targetAttrs(path, `handle:${handle}`) : {})}
              onPointerDown={(event) => onResizePointerDown(event, handle)}
              onClick={(event) => event.stopPropagation()}
            />
          ))
        : null}
      {rotatable && resizable && selected && !readOnly && !compact && !node.locked ? (
        <button
          type="button"
          tabIndex={-1}
          className="whiteboard-node-rotate"
          aria-label="Rotate"
          title="Rotate (Shift snaps to 15°)"
          {...(path ? targetAttrs(path, "handle:rotate") : {})}
          onPointerDown={(event) => onResizePointerDown(event, "rotate")}
          onClick={(event) => event.stopPropagation()}
        />
      ) : null}
    </div>
  );
}

const HANDLE_NAMES: Record<BoxHandle, string> = {
  nw: "top left corner", n: "top edge", ne: "top right corner", e: "right edge",
  se: "bottom right corner", s: "bottom edge", sw: "bottom left corner", w: "left edge",
};

/** What a board node asks of the studio, by node id, so the functions never change. */
type BoardNodeActions = {
  /** A compact canvas is a preview: its nodes neither select nor drag. */
  select: (nodeId: string, additive: boolean, compact: boolean, focus?: boolean) => void;
  pointerDown: (nodeId: string, event: ReactPointerEvent<HTMLDivElement>, compact: boolean) => void;
  resize: (nodeId: string, event: ReactPointerEvent<HTMLButtonElement>, handle: NodeHandle) => void;
  text: (nodeId: string, value: string) => void;
  content: (nodeId: string, change: Record<string, unknown>) => void;
  fit: (nodeId: string, height: number) => void;
  /** A text box left with no words when writing ends is taken away. */
  discard: (nodeId: string) => void;
};

type BoardNodeProps = Parameters<typeof BoardNode>[0];

/**
 * One board node that renders again only when its own node, media or state
 * changes: a peer's or Spectra's edit to one object leaves the others alone.
 */
const BoardNodeItem = memo(function BoardNodeItem({
  actions,
  ...props
}: Omit<BoardNodeProps, "onSelect" | "onPointerDown" | "onResizePointerDown" | "onTextChange" | "onContentChange" | "onFit" | "onDiscard"> & {
  actions: BoardNodeActions;
}) {
  const { compact } = props;
  const id = props.node.id;
  const onSelect = useCallback((additive: boolean, focus?: boolean) => actions.select(id, additive, compact, focus), [actions, id, compact]);
  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => actions.pointerDown(id, event, compact),
    [actions, id, compact],
  );
  const onResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, handle: NodeHandle) => actions.resize(id, event, handle),
    [actions, id],
  );
  const onFit = useCallback((height: number) => actions.fit(id, height), [actions, id]);
  const onDiscard = useCallback(() => actions.discard(id), [actions, id]);
  const onTextChange = useCallback((value: string) => actions.text(id, value), [actions, id]);
  const onContentChange = useCallback(
    (change: Record<string, unknown>) => actions.content(id, change),
    [actions, id],
  );
  return (
    <BoardNode
      {...props}
      onSelect={onSelect}
      onPointerDown={onPointerDown}
      onResizePointerDown={onResizePointerDown}
      onTextChange={onTextChange}
      onContentChange={onContentChange}
      onFit={onFit}
      onDiscard={onDiscard}
    />
  );
});

export function WhiteboardStudio({
  artifactId,
  artifacts,
  content,
  committedContent,
  onChange,
  aiChangedPaths = [],
  readOnly: readOnlyProp,
  synchronizationReady: _synchronizationReady = true,
  onActiveRegionChange,
  onOpenOnenotePage,
}: {
  artifactId: string;
  artifacts: SpectraArtifact[];
  content: unknown;
  /** The editable draft when content is showing the assistant's staged animation. */
  committedContent?: unknown;
  onChange: (content: unknown) => void;
  aiChangedPaths?: string[];
  readOnly: boolean;
  synchronizationReady?: boolean;
  onActiveRegionChange?: (regionId: string) => void;
  onOpenOnenotePage?: (pageKey: string) => void;
}) {
  // Registry truth, resolved once by the shell: what this viewer may do, how
  // wide the pane actually is, and which inspectors exist. A studio that
  // re-derives any of these is how nine editors ended up disagreeing.
  const contract = useStudioContract();
  // CANON D1/D4: read-only means the viewer genuinely lacks `edit`. It is never
  // a consequence of pane width, so a split panel edits like fullscreen.
  const readOnly = readOnlyProp || contract.readOnly;
  const canEdit = contract.can("edit") && !readOnlyProp;
  const referencePointRef = useRef<{ x: number; y: number } | null>(null);
  // The registry grants `present` from the type's own capabilities, so presenting
  // is not something reaching the bar implies. The state is gated too, not just
  // the control: an ungranted role must not be able to be in Present at all.
  const canPresent = contract.can("present");
  const createReference = useMutation(api.artifactEmbeds.create);
  const updateReference = useMutation(api.artifactEmbeds.update);
  const removeReference = useMutation(api.artifactEmbeds.remove);
  const removeReferences = useMutation(api.artifactEmbeds.removeMany);
  const restoreReference = useMutation(api.artifactEmbeds.restore);
  const copyEmbeds = useCopiedEmbeds(artifactId);
  const board = useMemo(() => normalizeWhiteboardContent(content), [content]);
  const committedBoard = useMemo(
    () => committedContent === undefined ? null : normalizeWhiteboardContent(committedContent),
    [committedContent],
  );
  const committedBoardRef = useRef(committedBoard);
  committedBoardRef.current = committedBoard;
  // The board an edit applies to. Async work (an upload, an import) edits it
  // after an await, when the render that started it holds a stale board;
  // applying there would silently revert everything since, peers included.
  const boardRef = useRef(board);
  boardRef.current = board;
  // Viewport is personal presence, never shared artifact content. Panning or
  // zooming in one differently-sized pane must not move every collaborator.
  const [viewport, setRenderedViewport] = useState(board.viewport);
  const camera = useRef(viewport);
  const lastRenderedCamera = useRef(viewport);
  const cameraTimer = useRef<number | undefined>(undefined);
  const localPageView = useRef<{ id: string; name: string } | null>(null);
  const [tool, setTool] = useState<Tool>("select");
  /** Each pen keeps its own colour and width, as a pencil case does. */
  const [inkStyle, setInkStyle] = useState(readInkCase);
  useEffect(() => keepInkCase(inkStyle), [inkStyle]);
  /** The shape the Shape tool draws next. */
  const [shapeChoice, setShapeChoice] = useState<ShapeKind>("rounded");
  /** Stroke rubs out whole strokes; area cuts away only what it passes over. */
  const [eraser, setEraser] = useState<{ mode: EraserMode; size: number }>({ mode: "stroke", size: 12 });
  /** Where the eraser's ring is drawn, in board px, while it is over the board. */
  const [eraserRing, setEraserRing] = useState<{ x: number; y: number }>();
  /** The box a placing tool is being dragged out to, in board px. */
  const [creating, setCreating] = useState<Marquee>();
  /** Asks the picked object to start editing its words (Enter). */
  const [editRequest, setEditRequest] = useState<{ id: string; nonce: number }>();
  /** The last board point under the pointer: where a paste lands. */
  const lastPointerRef = useRef<{ x: number; y: number } | undefined>(undefined);
  const livePathRef = useRef<SVGPathElement>(null);
  const liveFrameRef = useRef(0);
  /** A pen has been used here: from then on a finger or palm moves the page instead of drawing. */
  const penSeenRef = useRef(false);
  /** The stroke under the pen, as x,y pairs in board px, until it is let go. */
  const inkRef = useRef<{ x: number[]; y: number[]; pressure: number[]; pen: boolean; predicted?: { x: number[]; y: number[] } }>(undefined);
  /** Draws the stroke in progress on the next frame, with where the pen is about to be. */
  const drawLiveStroke = useCallback(() => {
    if (liveFrameRef.current) return;
    liveFrameRef.current = window.requestAnimationFrame(() => {
      liveFrameRef.current = 0;
      const ink = inkRef.current;
      const path = livePathRef.current;
      if (!ink || !path) return;
      const extra = ink.predicted ?? { x: [], y: [] };
      const x = extra.x.length ? [...ink.x, ...extra.x] : ink.x;
      const y = extra.y.length ? [...ink.y, ...extra.y] : ink.y;
      const pressure = ink.pen ? (extra.x.length ? [...ink.pressure, ...extra.x.map(() => ink.pressure[ink.pressure.length - 1]!)] : ink.pressure) : undefined;
      const style = inkStyleRef.current;
      const live = livePath(x, y, pressure, style.width, style.tool);
      path.setAttribute("d", live.d);
      if (live.filled) {
        path.setAttribute("fill", style.color);
        path.removeAttribute("stroke");
      } else {
        path.removeAttribute("fill");
        path.setAttribute("stroke", style.color);
      }
    });
  }, []);
  const inkStyleRef = useRef<{ tool: "pen" | "highlighter"; color: string; width: number }>({ tool: "pen", color: PEN_COLORS[0], width: PEN_WIDTHS.pen[1] });
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  /** The text or note just put down, which opens already being written. */
  const [freshNodeId, setFreshNodeId] = useState<string>();
  useEffect(() => {
    if (!freshNodeId || selectedNodeIds.includes(freshNodeId)) return;
    // Put down and left without a word (a click elsewhere, another page):
    // the box goes, as it does when writing in it ends empty.
    nodeActionsRef.current?.discard(freshNodeId);
    setFreshNodeId(undefined);
  }, [freshNodeId, selectedNodeIds]);
  const selectedNodeId = selectedNodeIds.at(-1);
  const setSelectedNodeId = useCallback((nodeId?: string) => {
    setSelectedNodeIds(nodeId ? [nodeId] : []);
  }, []);
  // A connector is an object too: it can be selected, labelled and deleted.
  const [selectedEdgeId, setSelectedEdgeId] = useState<string>();
  // A pen in hand and something picked never go together: taking the pen lets go of what was picked, and
  // picking something (from the rail, by pasting) puts the pen down.
  const toolBefore = useRef(tool);
  const picked = selectedNodeIds.length > 0 || Boolean(selectedEdgeId);
  useEffect(() => {
    const taken = toolBefore.current !== tool;
    toolBefore.current = tool;
    if (!isInkTool(tool) || !picked) return;
    if (taken) {
      setSelectedNodeIds([]);
      setSelectedEdgeId(undefined);
    } else setTool("select");
  }, [picked, tool]);
  const [connectorFrom, setConnectorFrom] = useState<string>();
  const [panel, setPanel] = useState<
    "none" | "layers" | "outline" | "templates" | "search"
  >("none");
  const [pageRailCollapsed, setPageRailCollapsedState] = useState(false);
  // The page list stays as it was left, remembered apart for a phone and a
  // wider screen. A phone starts with the page itself: the list would take
  // the whole width.
  const railKey = useRef("");
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 640px)").matches;
    railKey.current = `spectra.board.pages.${phone ? "phone" : "wide"}`;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(railKey.current);
    } catch {
      // Storage can be unavailable; the defaults stand.
    }
    setPageRailCollapsedState(stored ? stored === "hidden" : phone);
  }, []);
  const setPageRailCollapsed = useCallback((update: (collapsed: boolean) => boolean) => {
    setPageRailCollapsedState((collapsed) => {
      const next = update(collapsed);
      try {
        if (railKey.current) window.localStorage.setItem(railKey.current, next ? "hidden" : "shown");
      } catch {
        // Not remembered this time.
      }
      return next;
    });
  }, []);
  const [search, setSearch] = useState("");
  const [undo, setUndo] = useState<StudioHistoryEntry<WhiteboardContent>[]>(
    [],
  );
  const [redo, setRedo] = useState<StudioHistoryEntry<WhiteboardContent>[]>(
    [],
  );
  /**
   * Typing in an object's text (focus to blur) commits every keystroke but is
   * one undo step. `after` gathers only this person's edits, so undoing it
   * never reverts what a collaborator changed meanwhile.
   */
  const typingSessionRef = useRef<
    StudioHistoryEntry<WhiteboardContent> | undefined
  >(undefined);
  const [presenting, setPresenting] = useState(false);
  const presenterRef = useRef<HTMLDivElement>(null);
  useModalFocus(presenterRef, {
    open: presenting && canPresent,
    onClose: () => setPresenting(false),
  });
  // A connector's words are written on the line itself, where they will show.
  const [labelingEdge, setLabelingEdge] = useState(false);
  const [assets, setAssets] = useState<SpectraArtifactAsset[]>([]);
  const [assetsLoading, setAssetsLoading] = useState(true);
  const [assetError, setAssetError] = useState<string>();
  const [uploadingImage, setUploadingImage] = useState(false);
  const [linkingEmbed, setLinkingEmbed] = useState(false);
  const [ioNotice, setIoNotice] = useState<string>();
  const [ioBusy, setIoBusy] = useState<string>();
  const [canvasSize, setCanvasSize] = useState({ width: 1280, height: 800 });
  const canvasSizeRef = useRef(canvasSize);
  const [guides, setGuides] = useState<Guides>({});
  /** Objects are being carried: they lift while they move. */
  const [moving, setMoving] = useState(false);
  const [gestureBoxes, setGestureBoxes] = useState<Drag["boxes"]>();
  const [eraserPreview, setEraserPreview] = useState<WhiteboardContent["nodes"]>();
  const [marquee, setMarquee] = useState<Marquee>();
  /** The loop being drawn, kept off React state: it changes every pointer move. */
  const lassoRef = useRef<LassoPoint[]>([]);
  const lassoPathRef = useRef<SVGPathElement>(null);
  const dragRef = useRef<Drag | undefined>(undefined);
  const canvasRef = useRef<HTMLDivElement>(null);
  function clearLiveStroke() {
    window.cancelAnimationFrame(liveFrameRef.current);
    liveFrameRef.current = 0;
    livePathRef.current?.removeAttribute("d");
    canvasRef.current?.removeAttribute("data-drawing");
  }
  const worldRef = useRef<HTMLDivElement>(null);
  const paintCamera = useCallback((view: WhiteboardContent["viewport"]) => {
    const world = worldRef.current;
    if (world) world.style.transform = worldTransform(view);
    const style = canvasRef.current?.style;
    if (!style) return;
    const zoom = String(view.zoom);
    if (style.getPropertyValue("--board-zoom") === zoom) return;
    style.setProperty("--board-zoom", zoom);
    const grid = dotGrid(boardRef.current.settings?.gridSize ?? 24, view.zoom);
    style.setProperty("--board-grid", grid["--board-grid"]);
    style.setProperty("--board-dot-size", grid["--board-dot-size"]);
  }, []);
  const setViewport = useCallback((update: WhiteboardContent["viewport"] | ((current: WhiteboardContent["viewport"]) => WhiteboardContent["viewport"])) => {
    window.clearTimeout(cameraTimer.current);
    const next = typeof update === "function" ? update(camera.current) : update;
    camera.current = next;
    lastRenderedCamera.current = next;
    setRenderedViewport(next);
  }, []);
  function previewCamera(view: WhiteboardContent["viewport"]) {
    camera.current = view;
    paintCamera(view);
    // Keep objects rendered beyond the visible area as the transform moves.
    // Short pan and zoom gestures can reuse the same objects throughout.
    const previous = lastRenderedCamera.current;
    const size = canvasSizeRef.current;
    const shift = Math.max(Math.abs(view.x - previous.x), Math.abs(view.y - previous.y)) * previous.zoom;
    const zoomedOutBy = Math.max(0, previous.zoom / view.zoom - 1) * Math.max(size.width, size.height);
    if (shift + zoomedOutBy > 260) {
      lastRenderedCamera.current = view;
      setRenderedViewport(view);
    }
    window.clearTimeout(cameraTimer.current);
    cameraTimer.current = window.setTimeout(() => setViewport(camera.current), 120);
  }
  useEffect(() => () => window.clearTimeout(cameraTimer.current), []);
  useEffect(() => {
    if (camera.current !== viewport) paintCamera(camera.current);
  });
  const boardClipboardRef = useRef<{
    text: string;
    nodes: WhiteboardNode[];
    edges: WhiteboardEdge[];
    pastes: number;
  } | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** True while files are dragged over the board, to show where they will land. */
  const [dropping, setDropping] = useState(false);
  const boardInputRef = useRef<HTMLInputElement>(null);
  const selectionHandledRef = useRef(false);
  const viewPage = board.pages.find((candidate) => candidate.id === viewport.pageId);
  const page = viewPage ?? board.pages[0]!;
  const layers = useMemo(() => board.layers.filter((layer) => layer.pageId === page.id), [board.layers, page.id]);
  const layerById = useMemo(() => new Map(layers.map((layer) => [layer.id, layer])), [layers]);
  // A OneNote page OneNote will not let Spectra write to (a class Content
  // Library, a shared read-only notebook) opens with its own "My notes" layer.
  // Say so where the student writes, or their notes look lost in OneNote.
  const oneNoteReadOnly =
    layers.some((layer) => layer.origin === "native" && layer.locked) &&
    layers.some((layer) => layer.origin !== "native" && layer.id.endsWith("_mine"));
  const nodes = useMemo(() => board.nodes.filter((node) =>
    node.pageId === page.id && !node.hidden && layerById.get(node.layerId)?.visible,
  ), [board.nodes, page.id, layerById]);
  const edges = useMemo(() => board.edges.filter((edge) =>
    edge.pageId === page.id && layerById.get(edge.layerId)?.visible,
  ), [board.edges, page.id, layerById]);
  const previewNodes = useMemo(() => eraserPreview
    ? eraserPreview.filter((node) => node.pageId === page.id && !node.hidden && layerById.get(node.layerId)?.visible)
    : nodes,
  [eraserPreview, layerById, nodes, page.id]);
  // While it is being written all of it is there: what is written next may be anywhere on it.
  const beingWritten = useBeingWritten();
  const renderedNodes = useMemo(() => {
    const margin = beingWritten ? Number.POSITIVE_INFINITY : 520 / Math.max(viewport.zoom, 0.05);
    const left = viewport.x - margin;
    const top = viewport.y - margin;
    const right = viewport.x + canvasSize.width / viewport.zoom + margin;
    const bottom = viewport.y + canvasSize.height / viewport.zoom + margin;
    const visible: WhiteboardNode[] = [];
    for (const base of previewNodes) {
      const box = gestureBoxes?.get(base.id);
      const node = box ? { ...base, ...box } : base;
      if (box ||
        (node.x + node.width >= left &&
        node.y + node.height >= top &&
        node.x <= right &&
        node.y <= bottom)) visible.push(node);
    }
    return visible.sort((a, b) => a.zIndex - b.zIndex);
  }, [
    viewport.x,
    viewport.y,
    viewport.zoom,
    canvasSize.height,
    canvasSize.width,
    previewNodes,
    gestureBoxes,
    beingWritten,
  ]);
  const inkOnPaper = useMemo(() => paperUnderInk(renderedNodes), [renderedNodes]);
  const inkPictures = useMemo(() => renderedNodes.filter((node) => node.type === "image"), [renderedNodes]);
  const renderedNodeIds = useMemo(
    () => new Set(renderedNodes.map((node) => node.id)),
    [renderedNodes],
  );
  const renderedEdges = useMemo(
    () =>
      edges.filter(
        (edge) =>
          renderedNodeIds.has(edge.from) || renderedNodeIds.has(edge.to),
      ),
    [edges, renderedNodeIds],
  );
  const nodeIndexById = useMemo(
    () => new Map(board.nodes.map((node, index) => [node.id, index])),
    [board.nodes],
  );
  const edgeIndexById = useMemo(
    () => new Map(board.edges.map((edge, index) => [edge.id, index])),
    [board.edges],
  );
  const selectedIds = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
  const selectedNodes = useMemo(() => board.nodes.filter((node) => selectedIds.has(node.id)), [board.nodes, selectedIds]);
  const selectedNode = selectedNodes.find((node) => node.id === selectedNodeId);
  const selectedEdge = board.edges.find((edge) => edge.id === selectedEdgeId);
  /** The frame around several picked objects, whose corners resize them all. */
  const groupBounds = !readOnly && selectedNodes.length > 1
    ? boundsOf(selectedNodes.filter((node) => node.pageId === page.id && !node.locked && !layerById.get(node.layerId)?.locked)
      .map((node) => ({ ...node, ...gestureBoxes?.get(node.id) })))
    : undefined;
  const groupFrame = groupBounds && { x: groupBounds.left, y: groupBounds.top, width: groupBounds.right - groupBounds.left, height: groupBounds.bottom - groupBounds.top };
  const nodeById = useMemo(
    () => new Map(board.nodes.map((node) => [node.id, node])),
    [board.nodes],
  );
  const artifactMap = new Map(
    artifacts.map((artifact) => [artifact._id, artifact]),
  );
  const assetMap = new Map(assets.map((asset) => [asset.assetId, asset]));

  useEffect(() => {
    setLabelingEdge(false);
  }, [selectedEdgeId]);

  // The saved view is taken up when it really changes, not whenever an edit
  // copies the board: otherwise every edit threw the reader back to the saved
  // page and zoom.
  const savedView = board.viewport;
  const savedViewKey = `${savedView.pageId}:${savedView.x}:${savedView.y}:${savedView.zoom}`;
  const viewportStorageKey = artifactId ? `spectra.board.viewport:${artifactId}` : undefined;
  const restoringViewport = useRef<WhiteboardContent["viewport"] | null>(null);
  // A view nobody chose opens on the page's content, read from its top, once
  // the canvas has its real size: a OneNote page rarely starts at the origin.
  const [canvasReady, setCanvasReady] = useState(false);
  useEffect(() => {
    if (!canvasReady) return;
    if (viewportStorageKey) {
      try {
        const stored = JSON.parse(sessionStorage.getItem(viewportStorageKey) ?? "null") as Partial<WhiteboardContent["viewport"]> | null;
        if (stored && typeof stored.x === "number" && typeof stored.y === "number" && typeof stored.zoom === "number" &&
          stored.zoom >= 0.05 && stored.zoom <= 8 && typeof stored.pageId === "string" && board.pages.some((page) => page.id === stored.pageId)) {
          const restored = { x: stored.x, y: stored.y, zoom: stored.zoom, pageId: stored.pageId };
          restoringViewport.current = restored;
          setViewport(restored);
          return;
        }
      } catch {
        // Storage can be unavailable in a private window.
      }
    }
    const pageId = savedView.pageId;
    const initial = isDefaultView(savedView) ? {
      pageId,
      ...openingView(boundsOf(board.nodes.filter((node) => node.pageId === pageId)), canvasSizeRef.current),
    } : savedView;
    restoringViewport.current = initial;
    setViewport(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the saved view's value
  }, [artifactId, savedViewKey, canvasReady, viewportStorageKey]);

  useEffect(() => {
    if (!canvasReady) return;
    if (restoringViewport.current) {
      if (restoringViewport.current === viewport) restoringViewport.current = null;
      return;
    }
    if (!viewportStorageKey) return;
    try {
      sessionStorage.setItem(viewportStorageKey, JSON.stringify(viewport));
    } catch {
      // The board still pans and zooms when browser storage is unavailable.
    }
  }, [canvasReady, viewport, viewportStorageKey]);

  useLayoutEffect(() => {
    if (viewPage) {
      localPageView.current = /^pg_[a-f0-9]{16}$/.test(viewPage.id) ? null : viewPage;
      return;
    }
    const local = localPageView.current;
    if (!local || viewport.pageId !== local.id) return;
    const matches = board.pages.filter((page) => /^pg_[a-f0-9]{16}$/.test(page.id) && page.name === local.name);
    if (matches.length !== 1) return;
    localPageView.current = null;
    setViewport((view) => ({ ...view, pageId: matches[0]!.id }));
  }, [board.pages, setViewport, viewPage, viewport.pageId]);

  // Page previews use the saved objects. A pan or an in-progress drag has
  // no effect on them and should not decode their ink again.
  const pageRailItems = useMemo(() => {
    if (contract.surface !== "full") return [];
    const pictureUrl = artifactId ? nativePictureUrl(artifactId) : undefined;
    return board.pages.map((candidate) => {
      const pageNodes = board.nodes.filter((node) => node.pageId === candidate.id);
      const pageEdges = board.edges.filter((edge) => edge.pageId === candidate.id);
      return {
        id: candidate.id,
        title: candidate.name,
        subtitle: objectCount(pageNodes.length),
        preview: <PageThumbnail nodes={pageNodes} edges={pageEdges} pictureUrl={pictureUrl} />,
      };
    });
  }, [artifactId, board.edges, board.nodes, board.pages, contract.surface]);

  /** Turns to a page, framed on its content. */
  const showPage = (pageId: string) =>
    setViewport({
      pageId,
      ...openingView(boundsOf(board.nodes.filter((node) => node.pageId === pageId)), canvasSizeRef.current),
    });

  useEffect(() => {
    let active = true;
    setAssetsLoading(true);
    void getArtifactAssets(artifactId)
      .then((result) => {
        if (active) setAssets(result.assets);
      })
      .catch((error: unknown) => {
        if (active)
          setAssetError(
            readConvexError(error).message || "Board media is unavailable.",
          );
      })
      .finally(() => {
        if (active) setAssetsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [artifactId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const update = () => {
      const size = {
        width: Math.max(1, canvas.clientWidth),
        height: Math.max(1, canvas.clientHeight),
      };
      canvasSizeRef.current = size;
      setCanvasSize(size);
      setCanvasReady(true);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const publishBoard = useCallback((before: WhiteboardContent, next: WhiteboardContent) => {
    const committed = committedBoardRef.current;
    if (!committed) {
      onChange(next);
      return;
    }
    // Replay the user's gesture on the editable draft. Ink that is still
    // being animated can be absent from both visual snapshots.
    const edited = commitStudioGesture(before, next, committed);
    if (edited === committed) return;
    committedBoardRef.current = edited;
    onChange(edited);
  }, [onChange]);
  const emit = useCallback(
    (next: WhiteboardContent, record = true) => {
      if (readOnly) return;
      const before = boardRef.current;
      const session = typingSessionRef.current;
      if (record && session) {
        session.after = commitStudioGesture(before, next, session.after);
      } else if (record) {
        setUndo((stack) => [...stack.slice(-79), { before, after: next }]);
        setRedo([]);
      }
      // Re-normalize so zOrder/settings match the collaborative projection
      // before onChange dirties the studio (sticky create/edit path).
      const normalized = normalizeWhiteboardContent(next);
      boardRef.current = normalized;
      publishBoard(before, normalized);
    },
    [publishBoard, readOnly],
  );
  const mutate = useCallback(
    (recipe: (draft: WhiteboardContent) => void, record = true) => {
      const next = clone(boardRef.current);
      recipe(next);
      emit(next, record);
    },
    [emit],
  );
  function previewBoxes(drag: Drag, boxes: ReadonlyMap<string, GestureBox>) {
    drag.boxes = boxes;
    drag.moved = true;
    setGestureBoxes(boxes);
  }
  // Board nodes are memoised, so they get one set of functions for life; each
  // call reads the studio's handlers as of the latest render.
  const nodeActionsRef = useRef<BoardNodeActions | null>(null);
  const fitsRef = useRef<Map<string, number> | null>(null);
  useEffect(() => {
    nodeActionsRef.current = {
      select: (nodeId, additive, compact, focus) => {
        // A field taking focus (a box just put down opening to be written in)
        // is not a press: it must not use up the note that the gesture before
        // it was already handled, or that gesture's click clears the box.
        if (focus) {
          const node = nodeById.get(nodeId);
          if (node && !compact && !selectedNodeIds.includes(nodeId)) selectNode(node, additive);
          return;
        }
        if (selectionHandledRef.current) {
          selectionHandledRef.current = false;
          return;
        }
        const node = nodeById.get(nodeId);
        // A palm resting on something, or a dot drawn on it, is not choosing it.
        if (node && !compact && !isInkTool(tool)) selectNode(node, additive);
      },
      pointerDown: (nodeId, event, compact) => {
        const node = nodeById.get(nodeId);
        if (node && !compact) beginNodeDrag(node, event);
      },
      resize: (nodeId, event, handle) => {
        const node = nodeById.get(nodeId);
        if (node && handle === "rotate") beginRotate(node, event);
        else if (node && handle !== "rotate") beginResize(node, event, handle);
      },
      // Following the words is geometry, not an edit of its own: it rides
      // with the typing it answers instead of taking an undo step.
      fit: (nodeId, height) => {
        if (dragRef.current?.boxes?.has(nodeId)) return;
        // A board that opens fits every box it draws: they are one change to the board, not one each.
        if (fitsRef.current) return void fitsRef.current.set(nodeId, height);
        const fits = new Map([[nodeId, height]]);
        fitsRef.current = fits;
        queueMicrotask(() => {
          fitsRef.current = null;
          const taller = (node: WhiteboardNode) => Math.abs(node.height - (fits.get(node.id) ?? node.height)) > 1;
          if (!boardRef.current.nodes.some(taller)) return;
          mutate((draft) => {
            for (const node of draft.nodes) if (taller(node)) node.height = fits.get(node.id)!;
          }, false);
        });
      },
      text: (nodeId, value) =>
        mutate((draft) => {
          const candidate = draft.nodes.find((item) => item.id === nodeId);
          if (candidate)
            Object.assign(candidate, withWhiteboardNodeText(candidate, value));
        }),
      // Not an undo step of its own: undoing goes back past the empty box.
      discard: (nodeId) => {
        const placed = boardRef.current.nodes.find((item) => item.id === nodeId);
        if (placed?.type !== "text" || whiteboardNodeText(placed).trim()) return;
        mutate((draft) => {
          const candidate = draft.nodes.find((item) => item.id === nodeId);
          if (candidate?.type !== "text" || whiteboardNodeText(candidate).trim()) return;
          draft.nodes = draft.nodes.filter((item) => item.id !== nodeId);
          draft.edges = draft.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId);
        }, false);
        setSelectedNodeIds((current) => current.filter((id) => id !== nodeId));
      },
      content: (nodeId, change) =>
        mutate((draft) => {
          const candidate = draft.nodes.find((item) => item.id === nodeId);
          if (!candidate) return;
          const current =
            candidate.content &&
            typeof candidate.content === "object" &&
            !Array.isArray(candidate.content)
              ? (candidate.content as Record<string, unknown>)
              : {};
          candidate.content = { ...current, ...change };
        }),
    };
  });
  const boardNodeActions = useMemo<BoardNodeActions>(
    () => ({
      select: (nodeId, additive, compact, focus) => nodeActionsRef.current?.select(nodeId, additive, compact, focus),
      pointerDown: (nodeId, event, compact) =>
        nodeActionsRef.current?.pointerDown(nodeId, event, compact),
      resize: (nodeId, event, handle) => nodeActionsRef.current?.resize(nodeId, event, handle),
      fit: (nodeId, height) => nodeActionsRef.current?.fit(nodeId, height),
      discard: (nodeId) => nodeActionsRef.current?.discard(nodeId),
      text: (nodeId, value) => nodeActionsRef.current?.text(nodeId, value),
      content: (nodeId, change) => nodeActionsRef.current?.content(nodeId, change),
    }),
    [],
  );

  useEffect(
    () =>
      spectraBus.handle(
        "reference.insert",
        async ({ hostWorkId, target, reference: suppliedReference, source, place: dropped }) => {
          if (hostWorkId !== artifactId) return;
          if (readOnly)
            throw new Error(
              "This board is read-only, so nothing was embedded.",
            );
          if (!suppliedReference && !target)
            throw new Error(
              "Choose the artifact to embed first.",
            );
          const layer = layers.find(
            (candidate) => !candidate.locked && candidate.visible,
          );
          if (!layer)
            throw new Error(
              "Unlock a visible board layer before embedding another artifact.",
            );
          // Added by right-clicking the board or dropped on it, it lands where that was.
          const pointed = dropped && dropped !== "end" ? boardVerbs.current.worldPoint(dropped.x, dropped.y) : referencePointRef.current;
          const center = pointed
            ? { x: pointed.x + 200, y: pointed.y + 150 }
            : {
                x:
                  viewport.x +
                  (canvasRef.current?.clientWidth ?? 800) / viewport.zoom / 2,
                y:
                  viewport.y +
                  (canvasRef.current?.clientHeight ?? 600) / viewport.zoom / 2,
              };
          referencePointRef.current = null;
          const gridSize = board.settings?.gridSize ?? 24;
          const place = (value: number) =>
            board.settings?.snapToGrid === false
              ? value
              : Math.round(value / gridSize) * gridSize;
          const node = createWhiteboardNode(
            "embed",
            page.id,
            layer.id,
            place(center.x - 200),
            place(center.y - 150),
            board.nodes.length + 1,
          );
          let reference = suppliedReference;
          if (!reference) {
            const interaction = suggestedEmbedInteraction(target!.workType);
            const result = await createReference({
              containerType: "artifact",
              containerId: artifactId,
              containerRegionId: node.id,
              sourceArtifactId: target!.workId as Id<"spectraArtifacts">,
              mode: "compact",
              interaction,
              versionPolicy: "live",
              contextPolicy: "summary",
              displayPreferences: {
                sourceWorkType: target!.workType,
                anchorKind: target!.kind,
                sourceAnchor: target,
              },
            });
            reference = {
              embedId: result.embedId,
              containerType: "artifact",
              containerId: artifactId,
              containerRegionId: node.id,
              sourceArtifactId: target!.workId,
              mode: "compact",
              interaction,
              versionPolicy: "live",
              contextPolicy: "summary",
              displayPreferences: {
                sourceWorkType: target!.workType,
                anchorKind: target!.kind,
                sourceAnchor: target,
              },
              state: "ready",
            };
          } else if (reference.containerRegionId !== node.id) {
            await updateReference({
              embedId: reference.embedId as Id<"artifactEmbeds">,
              containerRegionId: node.id,
            });
            reference = { ...reference, containerRegionId: node.id };
          }
          node.content = reference;
          const size = placedSize(source?.type ?? target?.workType, reference.displayPreferences);
          const spot = pointed
            ? { x: center.x - size.width / 2, y: center.y - size.height / 2 }
            : freePlace(board.nodes.filter((other) => other.pageId === page.id && !other.hidden), size, center);
          Object.assign(node, size, { x: place(spot.x), y: place(spot.y) });
          node.semanticLabel = EMBEDDED;
          mutate((draft) => draft.nodes.push(node));
          boardVerbs.current.revealNode(node);
          setTool("select");
          return { status: "completed", message: "Embedded." };
        },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `boardVerbs` is a ref, made further down
    [
      artifactId,
      board.nodes,
      board.settings?.gridSize,
      board.settings?.snapToGrid,
      createReference,
      layers,
      mutate,
      onActiveRegionChange,
      page.id,
      readOnly,
      setSelectedNodeId,
      updateReference,
      viewport.x,
      viewport.y,
      viewport.zoom,
    ],
  );

  useEffect(
    () =>
      spectraBus.handle("reference.remove", async ({ hostWorkId, embedId }) => {
        if (hostWorkId !== artifactId) return;
        if (readOnly)
          throw new Error("This board is read-only, so the embed was not removed.");
        const removedIds = new Set(
          board.nodes
            .filter(
              (node) =>
                node.type === "embed" &&
                objectRecord(node.content).embedId === embedId,
            )
            .map((node) => node.id),
        );
        if (!removedIds.size)
          throw new Error("The embed is no longer on this board.");
        mutate((draft) => {
          draft.nodes = draft.nodes.filter((node) => !removedIds.has(node.id));
          draft.edges = draft.edges.filter(
            (edge) => !removedIds.has(edge.from) && !removedIds.has(edge.to),
          );
        });
        setSelectedNodeIds((current) =>
          current.filter((id) =>
            board.nodes.some(
              (node) =>
                node.id === id &&
                objectRecord(node.content).embedId !== embedId,
            ),
          ),
        );
        return { status: "completed", message: "Embed removed." };
      }),
    [artifactId, board.nodes, mutate, readOnly],
  );

  async function linkSelectedEmbed(sourceArtifactId: string) {
    if (!selectedNode || selectedNode.type !== "embed" || readOnly) return;
    const current =
      selectedNode.content &&
      typeof selectedNode.content === "object" &&
      !Array.isArray(selectedNode.content)
        ? (selectedNode.content as Partial<ReferenceNode> & {
            artifactId?: string;
          })
        : {};
    setLinkingEmbed(true);
    try {
      if (sourceArtifactId === "none") {
        if (current.embedId)
          await removeReference({
            embedId: current.embedId as Id<"artifactEmbeds">,
          });
        mutate((draft) => {
          const node = draft.nodes.find(
            (entry) => entry.id === selectedNode.id,
          );
          if (node) node.content = {};
        });
        return;
      }
      const source = artifactMap.get(sourceArtifactId);
      if (!source || !isArtifactTypeKey(source.blueprintKey))
        throw new Error("The selected artifact is unavailable.");
      const interaction = suggestedEmbedInteraction(source.blueprintKey);
      const result = await createReference({
        containerType: "artifact",
        containerId: artifactId,
        containerRegionId: selectedNode.id,
        sourceArtifactId: sourceArtifactId as Id<"spectraArtifacts">,
        mode: "compact",
        interaction,
        versionPolicy: "live",
        contextPolicy: "summary",
      });
      const reference: ReferenceNode = {
        embedId: result.embedId,
        containerType: "artifact",
        containerId: artifactId,
        containerRegionId: selectedNode.id,
        sourceArtifactId,
        mode: "compact",
        interaction,
        versionPolicy: "live",
        contextPolicy: "summary",
        state: "ready",
      };
      if (current.embedId) {
        try {
          await removeReference({
            embedId: current.embedId as Id<"artifactEmbeds">,
          });
        } catch (error) {
          await removeReference({
            embedId: result.embedId as Id<"artifactEmbeds">,
          }).catch(() => undefined);
          throw error;
        }
      }
      mutate((draft) => {
        const node = draft.nodes.find((entry) => entry.id === selectedNode.id);
        if (node) node.content = reference;
      });
    } catch (error) {
      setIoNotice(
        describeFailure(error, { fallback: "The embed could not be changed." }).message,
      );
    } finally {
      setLinkingEmbed(false);
    }
  }
  const worldPoint = (clientX: number, clientY: number) => {
    const bounds = canvasRef.current?.getBoundingClientRect();
    const view = camera.current;
    return {
      x: (clientX - (bounds?.left ?? 0)) / view.zoom + view.x,
      y: (clientY - (bounds?.top ?? 0)) / view.zoom + view.y,
    };
  };
  const gridSize = board.settings?.gridSize ?? 24;
  const snapToGrid = board.settings?.snapToGrid !== false;
  const snap = (value: number) =>
    snapToGrid ? Math.round(value / gridSize) * gridSize : value;

  /**
   * Object-aware snapping. A grid cannot line a note up with the note beside it,
   * which is the alignment a board actually needs, so a drag is also pulled onto
   * the edges and centres of the objects it is not moving, and reports the guide
   * to draw. Tolerance is screen pixels converted to world units, so the pull
   * feels identical at every zoom instead of getting stickier as you zoom out.
   */
  function alignDrag(
    starts: Record<string, { x: number; y: number }>,
    deltaX: number,
    deltaY: number,
  ) {
    const moving = Object.entries(starts).flatMap(([id, start]) => {
      const node = nodeById.get(id);
      return node ? [{ ...node, x: start.x, y: start.y }] : [];
    });
    const box = boundsOf(moving);
    if (!box) return { deltaX, deltaY, guides: {} as Guides };
    const tolerance = SNAP_PIXELS / viewport.zoom;
    const edgesX = [box.left + deltaX, box.right + deltaX];
    edgesX.push((edgesX[0]! + edgesX[1]!) / 2);
    const edgesY = [box.top + deltaY, box.bottom + deltaY];
    edgesY.push((edgesY[0]! + edgesY[1]!) / 2);
    const guides: Guides = {};
    let adjustX = 0;
    let adjustY = 0;
    let bestX = tolerance;
    let bestY = tolerance;
    for (const other of nodes) {
      if (starts[other.id]) continue;
      for (const target of [other.x, centerX(other), other.x + other.width])
        for (const edge of edgesX) {
          const distance = Math.abs(target - edge);
          if (distance < bestX) {
            bestX = distance;
            adjustX = target - edge;
            guides.x = target;
          }
        }
      for (const target of [other.y, centerY(other), other.y + other.height])
        for (const edge of edgesY) {
          const distance = Math.abs(target - edge);
          if (distance < bestY) {
            bestY = distance;
            adjustY = target - edge;
            guides.y = target;
          }
        }
    }
    return {
      deltaX: deltaX + adjustX,
      deltaY: deltaY + adjustY,
      guides,
      lockedX: guides.x !== undefined,
      lockedY: guides.y !== undefined,
    };
  }

  /**
   * The overview map, in the same coordinates the board is actually in. It used
   * to place every dot at `50% + x/100` and draw a hardcoded `inset: 20% 22%`
   * rectangle, so it agreed with the canvas only by accident: the box never moved
   * when you panned. Now both come from real geometry, and clicking it moves the
   * view, which is the only reason to draw a map at all.
   */
  // The overview shows while the view moves, the way overlay scrollbars do,
  // then fades: at rest it would sit over the work at the page's edge.
  const [overviewAwake, setOverviewAwake] = useState(false);
  // Whether the map shows at all is the viewer's own choice, kept on this device.
  const [overviewShown, setOverviewShown] = useState(() => {
    try {
      return window.localStorage.getItem("spectra.board.overview") !== "hidden";
    } catch {
      return true;
    }
  });
  const toggleOverview = () =>
    setOverviewShown((shown) => {
      try {
        window.localStorage.setItem("spectra.board.overview", shown ? "hidden" : "shown");
      } catch {
        // Private windows keep the choice for this visit only.
      }
      return !shown;
    });
  const viewKey = `${viewport.pageId}:${Math.round(viewport.x)}:${Math.round(viewport.y)}:${viewport.zoom.toFixed(3)}`;
  const firstViewRef = useRef(viewKey);
  useEffect(() => {
    if (firstViewRef.current === viewKey) return;
    firstViewRef.current = "";
    setOverviewAwake(true);
    const timer = window.setTimeout(() => setOverviewAwake(false), 1600);
    return () => window.clearTimeout(timer);
  }, [viewKey]);
  const minimap = useMemo(() => {
    const box = boundsOf(nodes);
    if (!box) return undefined;
    const width = Math.max(1, canvasSize.width / viewport.zoom);
    const height = Math.max(1, canvasSize.height / viewport.zoom);
    // Union with the viewport so the frame is always inside the map, even after
    // panning off into empty space.
    const left = Math.min(box.left, viewport.x) - 60;
    const top = Math.min(box.top, viewport.y) - 60;
    const right = Math.max(box.right, viewport.x + width) + 60;
    const bottom = Math.max(box.bottom, viewport.y + height) + 60;
    // The map takes the board's shape: a tall OneNote page of printouts is a
    // slim strip down the side, like a scrollbar that shows what is where.
    const scale = Math.min(132 / (right - left), 132 / (bottom - top));
    const size = { width: Math.max(40, (right - left) * scale), height: Math.max(40, (bottom - top) * scale) };
    const project = (x: number, y: number) => ({
      x: (x - left) * scale,
      y: (y - top) * scale,
    });
    const selected = new Set(selectedNodeIds);
    return {
      size,
      view: {
        ...project(viewport.x, viewport.y),
        width: width * scale,
        height: height * scale,
      },
      toWorld: (x: number, y: number) => ({
        x: left + x / scale,
        y: top + y / scale,
      }),
      dots: nodes
        .filter(
          (_node, index) =>
            nodes.length <= 400 || index % Math.ceil(nodes.length / 400) === 0,
        )
        .map((node) => ({
          id: node.id,
          ...project(node.x, node.y),
          width: Math.max(2, node.width * scale),
          height: Math.max(2, node.height * scale),
          selected: selected.has(node.id),
        })),
    };
  }, [
    canvasSize.height,
    canvasSize.width,
    nodes,
    selectedNodeIds,
    viewport.x,
    viewport.y,
    viewport.zoom,
  ]);

  /** Moves the viewport so a rectangle of the board is centred and in frame. */
  const frameBox = useCallback(
    (
      box: { left: number; top: number; right: number; bottom: number },
      options?: { zoom?: boolean },
    ) => {
      const width = Math.max(1, canvasSize.width);
      const height = Math.max(1, canvasSize.height);
      setViewport((current) => {
        const zoom = options?.zoom
          ? Math.max(
              0.1,
              Math.min(
                1.5,
                Math.min(
                  width / Math.max(1, box.right - box.left + 160),
                  height / Math.max(1, box.bottom - box.top + 160),
                ),
              ),
            )
          : current.zoom;
        return {
          ...current,
          zoom,
          x: (box.left + box.right) / 2 - width / zoom / 2,
          y: (box.top + box.bottom) / 2 - height / zoom / 2,
        };
      });
    },
    [canvasSize.height, canvasSize.width, setViewport],
  );

  /** `0` and the bar's Fit control: every object on the page, in frame, once.
   *  A page much taller than the view (a OneNote page of printouts) is fitted
   *  to its width from the top instead, as OneNote's page width does: the
   *  whole of it would be too small to read. Pressing again shows it all. */
  const fitToContent = useCallback(() => {
    const box = boundsOf(nodes);
    if (!box) return;
    const width = Math.max(1, canvasSize.width);
    const height = Math.max(1, canvasSize.height);
    const widthZoom = Math.max(0.1, Math.min(1.5, width / Math.max(1, box.right - box.left + 160)));
    const wholeZoom = Math.min(widthZoom, height / Math.max(1, box.bottom - box.top + 160));
    const atPageWidth = Math.abs(viewport.zoom - widthZoom) < 0.005 && Math.abs(viewport.y - (box.top - 48 / widthZoom)) < 2;
    if (wholeZoom >= widthZoom * 0.6 || atPageWidth) {
      frameBox(box, { zoom: true });
      return;
    }
    setViewport((current) => ({
      ...current,
      zoom: widthZoom,
      x: (box.left + box.right) / 2 - width / widthZoom / 2,
      y: box.top - 48 / widthZoom,
    }));
  }, [canvasSize.height, canvasSize.width, frameBox, nodes, setViewport, viewport.y, viewport.zoom]);

  // Watching Spectra: when it writes something out of view, the board
  // glides to it (and to its page), once per object, never while the person is holding something
  // or typing, and without a zoom unless what it wrote would not fit.
  const followedRef = useRef(new Set<string>());
  const glideRef = useRef(0);
  const aiTouchedKey = aiChangedPaths.join("|");
  useEffect(() => {
    if (!aiChangedPaths.length) {
      followedRef.current.clear();
      return;
    }
    // Only objects the AI named one by one: a change to the whole board (or
    // to every node) says nothing about where to look.
    const named = new Set(aiChangedPaths.flatMap((path) => /^\/?nodes\/([^/]+)/.exec(path)?.[1] ?? []));
    const all = board.nodes;
    const touched = all.filter((node, index) =>
      !node.hidden && !followedRef.current.has(node.id) && (named.has(node.id) || named.has(String(index))));
    if (!touched.length || touched.length > 12) return;
    // The view is the person's unless they watch.
    if (!isFollowingAi() && !getFollowedAiActorId()) return;
    for (const node of touched) followedRef.current.add(node.id);
    if (dragRef.current || document.activeElement?.closest?.(".whiteboard-node-text[data-editing='true'], .ProseMirror")) return;
    const pageId = touched.some((node) => node.pageId === viewport.pageId) ? viewport.pageId : touched[0]!.pageId;
    // Near enough to be drawn, its cursor brings the board along (hand/pan.ts).
    if (pageId === viewport.pageId && touched.some((node) => renderedNodeIds.has(node.id))) return;
    const box = boundsOf(touched.filter((node) => node.pageId === pageId));
    if (!box) return;
    const width = Math.max(1, canvasSize.width), height = Math.max(1, canvasSize.height);
    const seen = pageId === viewport.pageId &&
      box.left >= viewport.x && box.top >= viewport.y &&
      box.right <= viewport.x + width / viewport.zoom && box.bottom <= viewport.y + height / viewport.zoom;
    if (seen) return;
    // The composer and its reply float over the bottom of the board, so what
    // the AI wrote is framed in the clear part above them, and brought up to
    // a size that can be read when the board is zoomed far out.
    // Measured, since a long reply can stand much taller than the composer.
    const canvasBox = canvasRef.current?.getBoundingClientRect();
    const island = document.querySelector<HTMLElement>("[data-island-root]")?.getBoundingClientRect();
    const covered = canvasBox && island && island.height && island.left < canvasBox.right && island.right > canvasBox.left
      ? Math.max(0, canvasBox.bottom - island.top) + 24
      : 150;
    const clear = Math.max(160, height - Math.min(height * 0.6, Math.max(110, covered)));
    const fitZoom = Math.min(width / (box.right - box.left + 160), clear / (box.bottom - box.top + 160));
    const zoom = Math.max(0.1, viewport.zoom > fitZoom ? fitZoom : viewport.zoom < 0.6 ? Math.min(0.8, fitZoom) : viewport.zoom);
    const target = { x: (box.left + box.right) / 2 - width / zoom / 2, y: (box.top + box.bottom) / 2 - clear / zoom / 2, zoom };
    window.cancelAnimationFrame(glideRef.current);
    if (pageId !== viewport.pageId || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setViewport((current) => ({ ...current, pageId, ...target }));
      return;
    }
    const from = { x: viewport.x, y: viewport.y, zoom: viewport.zoom };
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / 480);
      const eased = 1 - Math.pow(1 - t, 3);
      setViewport((current) => ({
        ...current,
        x: from.x + (target.x - from.x) * eased,
        y: from.y + (target.y - from.y) * eased,
        zoom: from.zoom + (target.zoom - from.zoom) * eased,
      }));
      if (t < 1) glideRef.current = window.requestAnimationFrame(step);
    };
    glideRef.current = window.requestAnimationFrame(step);
    // Only a new touch moves the view; the rest are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiTouchedKey]);
  useEffect(() => () => window.cancelAnimationFrame(glideRef.current), []);

  /** Reveals one object: selects it and brings it into view without a zoom jump. */
  const revealNode = useCallback(
    (node: WhiteboardNode) => {
      if (node.pageId !== viewport.pageId)
        setViewport((current) => ({ ...current, pageId: node.pageId }));
      setSelectedNodeIds([node.id]);
      setSelectedEdgeId(undefined);
      onActiveRegionChange?.(node.id);
      // Only move the view if the object is not already in it. Recentring on
      // something the user can already see is the jump that makes outline
      // navigation feel broken.
      const width = canvasSize.width / viewport.zoom;
      const height = canvasSize.height / viewport.zoom;
      if (
        node.x >= viewport.x &&
        node.y >= viewport.y &&
        node.x + node.width <= viewport.x + width &&
        node.y + node.height <= viewport.y + height
      )
        return;
      frameBox({
        left: node.x,
        top: node.y,
        right: node.x + node.width,
        bottom: node.y + node.height,
      });
    },
    [
      canvasSize.height,
      canvasSize.width,
      frameBox,
      onActiveRegionChange,
      setViewport,
      viewport.pageId,
      viewport.x,
      viewport.y,
      viewport.zoom,
    ],
  );

  // Opened at a frame or object (a search hit, a citation): select it and
  // frame it. The canvas pans rather than scrolls, so the landing only marks.
  const landOnNode = useCallback(
    (region: WorkRegion): AnchorLanding | null => {
      const embedId = embedOfRegion(region);
      const named =
        board.nodes.find((node) => (embedId ? node.type === "embed" && objectRecord(node.content).embedId === embedId : node.id === region.id) && !node.hidden) ??
        (() => {
          const edge = board.edges.find((candidate) => candidate.id === region.id);
          return edge ? board.nodes.find((node) => node.id === edge.from && !node.hidden) : undefined;
        })();
      if (!named) return null;
      const members = named.type === "frame"
        ? [named, ...board.nodes.filter((node) => node.frameId === named.id && !node.hidden)]
        : [named];
      const node =
        bestByExcerpt(members, (member) => [member.semanticLabel ?? "", collectText(member.content, 1_500)].join(" "), region.excerpt) ??
        named;
      return {
        select: () => revealNode(node),
        find: (root) => regionElement(root, node.id),
        scroll: false,
      };
    },
    [board.edges, board.nodes, revealNode],
  );
  useOpenAnchor(artifactId, landOnNode);

  const boardVerbs = useLatest({ addNode, deleteSelected, duplicateSelected, pasteTextNode, revealNode, worldPoint });
  useStudioContextItems(({ target, x, y }) => {
    referencePointRef.current = null;
    if (target.closest("[data-reference-id]")) return null;
    const nodeElement = target.closest(".whiteboard-node");
    if (nodeElement) {
      const id = nodeElement.getAttribute("data-anchor-region");
      if (!id || !canEdit) return null;
      setSelectedNodeIds((current) => (current.includes(id) ? current : [id]));
      return [[
        { key: "node-copy", label: "Duplicate", icon: Copy, onSelect: () => boardVerbs.current.duplicateSelected() },
        { key: "node-delete", label: "Delete", icon: Trash2, danger: true, onSelect: () => void boardVerbs.current.deleteSelected() },
      ]];
    }
    if (!canEdit || !target.closest(".whiteboard-canvas")) return null;
    const at = boardVerbs.current.worldPoint(x, y);
    referencePointRef.current = at;
    return [[
      { key: "add-note", label: "Add a note here", onSelect: () => boardVerbs.current.addNode("note", at.x, at.y) },
      { key: "add-text", label: "Add text here", onSelect: () => boardVerbs.current.addNode("text", at.x, at.y) },
      { key: "add-shape", label: "Add a shape here", onSelect: () => boardVerbs.current.addNode("shape", at.x, at.y) },
      { key: "add-embed", label: "Show an artifact here", onSelect: () => void spectraBus.command("reference.add", { hostWorkId: artifactId, at: { x, y } }) },
      {
        key: "paste-note",
        label: "Paste as a note",
        onSelect: () => void navigator.clipboard?.readText().then((text) => text && boardVerbs.current.pasteTextNode(text)),
      },
    ]];
  });
  function addNode(
    type: WhiteboardNodeType,
    x?: number,
    y?: number,
    box?: { width: number; height: number },
  ) {
    const layer = layers.find(
      (candidate) => !candidate.locked && candidate.visible,
    );
    if (!layer || readOnly) return;
    const center = worldPoint(
      (canvasRef.current?.getBoundingClientRect().left ?? 0) +
        (canvasRef.current?.clientWidth ?? 800) / 2,
      (canvasRef.current?.getBoundingClientRect().top ?? 0) +
        (canvasRef.current?.clientHeight ?? 600) / 2,
    );
    const node = createWhiteboardNode(
      type,
      page.id,
      layer.id,
      snap(x ?? center.x - 120),
      snap(y ?? center.y - 75),
      board.nodes.length + 1,
    );
    if (type === "shape") {
      node.content = { ...objectRecord(node.content), shape: shapeChoice };
      node.semanticLabel = SHAPE_NAMES[shapeChoice];
      Object.assign(node, SHAPE_DEFAULT_SIZE[shapeChoice]);
    }
    if (box) Object.assign(node, { width: Math.max(24, box.width), height: Math.max(24, box.height) });
    if (type === "text" && layer.origin === "native") {
      // Words put on a OneNote page start in the page's own type, as they
      // would in OneNote, not in the board's larger heading size.
      const sibling = board.nodes.find((other) => other.pageId === page.id && other.type === "text" && other.provenance?.source === "onenote");
      const type = sibling ? oneNoteType(sibling) : oneNoteType({ ...node, style: {} });
      node.style = { ...node.style, fontSize: type.size, fontFamily: type.name };
      node.height = Math.max(24, Math.ceil(type.size * 1.4));
    }
    mutate((draft) => draft.nodes.push(node));
    setSelectedNodeId(node.id);
    setFreshNodeId(type === "text" || type === "note" ? node.id : undefined);
    onActiveRegionChange?.(node.id);
    setTool("select");
  }
  function canvasClick(event: ReactPointerEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest(".whiteboard-node")) return;
    // A drag that moved already said what the user meant. Without this, letting
    // go of a rubber-band or a pan cleared the selection it had just made.
    if (selectionHandledRef.current) {
      selectionHandledRef.current = false;
      return;
    }
    if (isInkTool(tool)) return;
    if (tool === "select" || tool === "lasso" || tool === "hand" || tool === "connector") {
      setSelectedNodeId(undefined);
      setSelectedEdgeId(undefined);
      setConnectorFrom(undefined);
      return;
    }
    // Placing tools put their object down on press-and-release (see the
    // "create" gesture); a click only lands here from the keyboard.
    if (PLACING_TOOLS.has(tool)) return;
    const point = worldPoint(event.clientX, event.clientY);
    addNode(tool, point.x - 120, point.y - 75);
  }
  /** A double-click on bare board starts words there, as in a notebook margin. */
  function canvasDoubleClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (readOnly || tool !== "select") return;
    // A picture or ink has no words of its own: writing on a printout starts
    // a text box there, as it does on OneNote's page.
    const wordless = (element: HTMLElement | null | undefined) => element?.dataset.type === "image" || element?.dataset.type === "drawing";
    const hit = (event.target as HTMLElement).closest<HTMLElement>(".whiteboard-node, .whiteboard-edges text, button, input, textarea");
    if (hit && !(hit.matches(".whiteboard-node") && wordless(hit))) return;
    // A press on an object captures the pointer to the board, so its
    // double-click arrives here: what is under the pointer decides, and an
    // object there opens its words rather than a new text box opening on it.
    const under = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>(".whiteboard-node[data-anchor-region]");
    if (under && !wordless(under)) {
      const id = under.dataset.anchorRegion;
      if (id) flushSync(() => setEditRequest({ id, nonce: Date.now() }));
      return;
    }
    const point = worldPoint(event.clientX, event.clientY);
    // The caret lands where the pointer was: the box's padding to the left, half a line above.
    flushSync(() => addNode("text", point.x - 12, point.y - 24));
  }
  function selectNode(node: WhiteboardNode, additive = false) {
    if (tool === "connector") {
      if (!connectorFrom) {
        setConnectorFrom(node.id);
        return;
      }
      if (connectorFrom !== node.id) {
        const layer = layers.find(
          (candidate) => !candidate.locked && candidate.visible,
        );
        if (layer) {
          // `Date.now()` collided whenever two connectors were drawn inside the
          // same millisecond, which duplicated a React key and an RFC-6901 path.
          const edgeId = `edge-${uniqueToken()}`;
          mutate((draft) =>
            draft.edges.push({
              id: edgeId,
              pageId: page.id,
              layerId: layer.id,
              from: connectorFrom,
              to: node.id,
              zIndex: -1,
            }),
          );
          // A connector is drawn to say something, so it is selected with its
          // label field ready rather than left as an anonymous line.
          setSelectedNodeIds([]);
          setSelectedEdgeId(edgeId);
          window.requestAnimationFrame(() => setLabelingEdge(true));
        }
      }
      setConnectorFrom(undefined);
      setTool("select");
      return;
    }
    setSelectedEdgeId(undefined);
    setSelectedNodeIds((current) =>
      additive
        ? current.includes(node.id)
          ? current.filter((id) => id !== node.id)
          : [...current, node.id]
        : [node.id],
    );
    onActiveRegionChange?.(node.id);
  }
  /**
   * A group moves, duplicates and deletes with everything nested inside it,
   * however it was picked. One expansion, so dragging and deleting can never
   * disagree about what a group contains.
   */
  const withDescendants = useCallback(
    (ids: Iterable<string>) => {
      const result = new Set(ids);
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (const node of board.nodes)
          if (
            node.parentId &&
            result.has(node.parentId) &&
            !result.has(node.id)
          ) {
            result.add(node.id);
            expanded = true;
          }
      }
      return result;
    },
    [board.nodes],
  );

  function beginNodeDrag(
    node: WhiteboardNode,
    event: ReactPointerEvent<HTMLDivElement>,
  ) {
    if (
      readOnly ||
      event.button !== 0 ||
      // A finger pans the page, except on what is already picked: tap to
      // pick, then drag to move, as on a phone. Once a pen is in use, a
      // touch is a resting palm and never moves anything.
      (event.pointerType === "touch" && (penSeenRef.current || !selectedIds.has(node.id))) ||
      node.locked ||
      // The lasso carries what it picked; a press elsewhere draws a new loop.
      !(tool === "select" || (tool === "lasso" && selectedNodeIds.includes(node.id) && !event.shiftKey)) ||
      layers.find((layer) => layer.id === node.layerId)?.locked
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    // Preventing the press's default also prevents the focus it would give,
    // and the board's keys (Delete, arrows, copy) listen on the canvas.
    canvasRef.current?.focus({ preventScroll: true });
    selectionHandledRef.current = true;
    setSelectedEdgeId(undefined);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.shiftKey) {
      setSelectedNodeIds((current) =>
        current.includes(node.id)
          ? current.filter((id) => id !== node.id)
          : [...current, node.id],
      );
      return;
    }
    const movingIds = selectedNodeIds.includes(node.id)
      ? selectedNodeIds
      : [node.id];
    const movingNodeIds = withDescendants(movingIds);
    setSelectedNodeIds(movingIds);
    dragRef.current = {
      mode: "node",
      pointerId: event.pointerId,
      nodeId: node.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: node.x,
      startY: node.y,
      nodeStarts: Object.fromEntries(
        board.nodes
          .filter((candidate) => movingNodeIds.has(candidate.id) && !candidate.locked && !layerById.get(candidate.layerId)?.locked)
          .map((candidate) => [
            candidate.id,
            { x: candidate.x, y: candidate.y },
          ]),
      ),
      snapshot: board,
    };
  }
  function beginResize(
    node: WhiteboardNode,
    event: ReactPointerEvent<HTMLButtonElement>,
    handle: BoxHandle = "se",
  ) {
    if (
      readOnly ||
      node.locked ||
      layers.find((layer) => layer.id === node.layerId)?.locked
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    canvasRef.current?.focus({ preventScroll: true });
    selectionHandledRef.current = true;
    dragRef.current = {
      mode: "resize",
      handle,
      pointerId: event.pointerId,
      nodeId: node.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: node.x,
      startY: node.y,
      startWidth: node.width,
      startHeight: node.height,
      snapshot: board,
    };
  }
  /** Turns one object about its centre, from the knob above it. */
  function beginRotate(node: WhiteboardNode, event: ReactPointerEvent<HTMLButtonElement>) {
    if (readOnly || node.locked || layers.find((layer) => layer.id === node.layerId)?.locked) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    canvasRef.current?.focus({ preventScroll: true });
    selectionHandledRef.current = true;
    const centre = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
    const point = worldPoint(event.clientX, event.clientY);
    dragRef.current = {
      mode: "rotate",
      pointerId: event.pointerId,
      nodeId: node.id,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: centre.x,
      startY: centre.y,
      startWidth: node.rotation,
      startAngle: Math.atan2(point.y - centre.y, point.x - centre.x) * 180 / Math.PI,
      snapshot: board,
    };
  }
  /** Resizes everything picked as one, from a corner of the frame around it. */
  function beginGroupResize(event: ReactPointerEvent<HTMLButtonElement>, handle: BoxHandle) {
    if (readOnly || !groupFrame) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    canvasRef.current?.focus({ preventScroll: true });
    selectionHandledRef.current = true;
    const ids = withDescendants(selectedNodeIds);
    dragRef.current = {
      mode: "resize",
      handle,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: groupFrame.x,
      startY: groupFrame.y,
      startWidth: groupFrame.width,
      startHeight: groupFrame.height,
      groupStarts: Object.fromEntries(board.nodes.filter((node) => ids.has(node.id) && !node.locked && !layerById.get(node.layerId)?.locked)
        .map((node) => [node.id, { x: node.x, y: node.y, width: node.width, height: node.height }])),
      snapshot: board,
    };
  }
  /**
   * One pointer entry point for the empty canvas: hand tool or middle button
   * pans, the select tool rubber-bands. Both were missing, so the only way to
   * select several objects was to shift-click each one.
   */
  // Fingers on a touch screen: two move and pinch the view, as in OneNote,
  // and take over from whatever the first finger began.
  const touchesRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; zoom: number; anchor: { x: number; y: number } } | undefined>(undefined);
  function touchPinch(): { distance: number; midX: number; midY: number } | undefined {
    const [a, b] = [...touchesRef.current.values()];
    if (!a || !b) return undefined;
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), midX: (a.x + b.x) / 2, midY: (a.y + b.y) / 2 };
  }
  function touchDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "touch") return;
    if (dragRef.current?.usingPen) {
      event.stopPropagation();
      return;
    }
    touchesRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchesRef.current.size !== 2) return;
    const pinch = touchPinch()!;
    // Discard the first finger's edit preview when it becomes a pinch.
    const drag = dragRef.current;
    if (drag && (drag.mode === "ink" || drag.mode === "erase" || drag.mode === "create" || drag.mode === "marquee" || drag.mode === "pan" || drag.mode === "node")) {
      dragRef.current = undefined;
      inkRef.current = undefined;
      clearLiveStroke();
      setCreating(undefined);
      setMarquee(undefined);
      setEraserPreview(undefined);
      setEraserRing(undefined);
      setGestureBoxes(undefined);
      setMoving(false);
      setGuides({});
    }
    pinchRef.current = { distance: pinch.distance, zoom: camera.current.zoom, anchor: worldPoint(pinch.midX, pinch.midY) };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.stopPropagation();
    event.preventDefault();
  }
  function touchMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "touch" || !touchesRef.current.has(event.pointerId)) return;
    touchesRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const start = pinchRef.current;
    const pinch = start && touchPinch();
    if (!start || !pinch) return;
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    const zoom = Math.max(0.1, Math.min(4, start.zoom * (pinch.distance / start.distance)));
    previewCamera({
      ...camera.current,
      zoom,
      x: start.anchor.x - (pinch.midX - bounds.left) / zoom,
      y: start.anchor.y - (pinch.midY - bounds.top) / zoom,
    });
  }
  function touchUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "touch") return;
    touchesRef.current.delete(event.pointerId);
    if (!pinchRef.current) return;
    event.stopPropagation();
    // Lifting one finger ends the pinch; the other does nothing until it lifts too.
    if (touchesRef.current.size === 0) {
      pinchRef.current = undefined;
      setViewport(camera.current);
    }
    selectionHandledRef.current = true;
  }
  function beginCanvasPointer(event: ReactPointerEvent<HTMLDivElement>) {
    // Ink paths accept pointer events so they can be selected. A press on
    // that same path must reach the pen or eraser when an ink tool is active.
    const navigation = tool === "hand" || event.button === 1 || event.pointerType === "touch";
    if (!navigation && tool === "select" && (event.target as Element).closest(".whiteboard-node")) return;
    if (tool === "lasso" && dragRef.current) return;
    // Self-heal: a drag released outside the window never produces a click, so
    // the suppression flag from the last gesture is cleared on the next press
    // rather than swallowing it.
    selectionHandledRef.current = false;
    if (event.pointerType === "pen") penSeenRef.current = true;
    // Once a pen has written here, a finger or the side of a hand moves the
    // page and never leaves a mark, as in OneNote.
    const palm = event.pointerType === "touch" && penSeenRef.current;
    if (palm && dragRef.current) return;
    if (event.pointerType === "pen" && dragRef.current?.mode === "pan") dragRef.current = undefined;
    if (dragRef.current) return;
    // The pen's eraser end, or its eraser button, rubs out while drawing.
    const penEraser = event.pointerType === "pen" && (event.button === 5 || (event.buttons & 32) !== 0);
    if (isInkTool(tool) && (event.button === 0 || penEraser) && !palm) {
      if (readOnly) return;
      const usingPen = event.pointerType === "pen";
      if (usingPen) {
        // Palm contacts left over from a pan must not zoom under the pen or eraser.
        touchesRef.current.clear();
        pinchRef.current = undefined;
      }
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      const point = worldPoint(event.clientX, event.clientY);
      dragRef.current = {
        mode: tool === "eraser" || penEraser ? "erase" : "ink",
        pointerId: event.pointerId,
        usingPen,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: point.x,
        startY: point.y,
        snapshot: boardRef.current,
      };
      if (tool === "eraser" || penEraser) eraseAt(point.x, point.y);
      else {
        inkRef.current = { x: [point.x], y: [point.y], pressure: [usingPen ? event.pressure : 0.5], pen: usingPen };
        if (tool === "pen" || tool === "highlighter") inkStyleRef.current = { tool, color: inkStyle[tool].color, width: inkStyle[tool].width };
        livePathRef.current?.ownerSVGElement?.toggleAttribute("data-on-paper", strokeOnPaper(point.x, point.y, inkPictures));
        event.currentTarget.setAttribute("data-drawing", "");
        drawLiveStroke();
      }
      return;
    }
    if (PLACING_TOOLS.has(tool) && event.button === 0 && !palm) {
      if (readOnly) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      const point = worldPoint(event.clientX, event.clientY);
      dragRef.current = {
        mode: "create",
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: point.x,
        startY: point.y,
        snapshot: boardRef.current,
      };
      return;
    }
    if (tool === "lasso" && event.button === 0 && event.pointerType !== "touch") {
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      const point = worldPoint(event.clientX, event.clientY);
      lassoRef.current = [point];
      dragRef.current = {
        mode: "lasso",
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: point.x,
        startY: point.y,
        snapshot: boardRef.current,
      };
      return;
    }
    // A finger with Select moves the page, as it scrolls one in OneNote.
    const panning = tool === "hand" || event.button === 1 || palm || ((tool === "select" || tool === "lasso") && event.pointerType === "touch");
    if (!panning && (tool !== "select" || event.button !== 0)) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (panning) {
      dragRef.current = {
        mode: "pan",
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: camera.current.x,
        startY: camera.current.y,
        snapshot: board,
      };
      return;
    }
    const point = worldPoint(event.clientX, event.clientY);
    dragRef.current = {
      mode: "marquee",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: point.x,
      startY: point.y,
      snapshot: board,
      initialSelection: selectedNodeIds,
    };
  }
  /** Rub out the strokes under a board point; only a real erasure is an edit. */
  function eraseAt(x: number, y: number) {
    const drag = dragRef.current;
    if (!drag) return;
    const draft = drag.erased ?? { ...drag.snapshot };
    // The ring keeps its size on screen, so the board radius follows the zoom.
    if (!eraseInkAt(draft, page.id, x, y, eraser.size / Math.max(0.25, viewport.zoom), eraser.mode)) return;
    drag.erased = draft;
    drag.moved = true;
    setEraserPreview(draft.nodes);
  }
  /** The box a create drag describes: Shift makes it square, as everywhere. */
  function creatingBox(drag: Drag, x: number, y: number, square: boolean): Marquee {
    // With the grid on, both corners land on it, so what is drawn is what is placed.
    const startX = snap(drag.startX);
    const startY = snap(drag.startY);
    let width = Math.abs(snap(x) - startX);
    let height = Math.abs(snap(y) - startY);
    if (square) width = height = Math.max(width, height);
    return {
      x: x < startX ? startX - width : startX,
      y: y < startY ? startY - height : startY,
      width,
      height,
    };
  }
  function movePointer(event: ReactPointerEvent<HTMLDivElement>) {
    // A pen hovering has the page before it touches: the palm that lands first is already a palm.
    if (event.pointerType === "pen") penSeenRef.current = true;
    const here = worldPoint(event.clientX, event.clientY);
    lastPointerRef.current = here;
    if (tool === "eraser") setEraserRing(here);
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.mode === "create") {
      if (!drag.moved && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < 4) return;
      drag.moved = true;
      setCreating(creatingBox(drag, here.x, here.y, event.shiftKey));
      return;
    }
    if (drag.mode === "ink" || drag.mode === "erase") {
      // A pen reports far more often than frames are drawn; the coalesced
      // samples keep fast handwriting round instead of polygonal.
      const samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
      const events = samples.length ? samples : [event.nativeEvent];
      const ink = inkRef.current;
      const view = camera.current;
      const minimum = 0.5 / view.zoom;
      const box = canvasRef.current?.getBoundingClientRect();
      const toWorld = (sample: PointerEvent) => ({
        x: (sample.clientX - (box?.left ?? 0)) / view.zoom + view.x,
        y: (sample.clientY - (box?.top ?? 0)) / view.zoom + view.y,
      });
      for (const sample of events) {
        const point = toWorld(sample);
        if (drag.mode === "erase") {
          eraseAt(point.x, point.y);
          continue;
        }
        if (!ink) continue;
        const last = ink.x.length - 1;
        if (Math.hypot(point.x - ink.x[last]!, point.y - ink.y[last]!) < minimum) continue;
        ink.x.push(point.x);
        ink.y.push(point.y);
        ink.pressure.push(sample.pointerType === "pen" ? sample.pressure : 0.5);
        drag.moved = true;
      }
      if (drag.mode === "ink" && ink) {
        // Where the pen is predicted to be next frame, drawn but never kept,
        // so the line keeps up with the nib.
        const predicted = event.nativeEvent.getPredictedEvents?.() ?? [];
        const ahead = predicted.slice(0, 2).map(toWorld);
        ink.predicted = { x: ahead.map((point) => point.x), y: ahead.map((point) => point.y) };
        drawLiveStroke();
      }
      return;
    }
    if (drag.mode === "lasso") {
      const loop = lassoRef.current;
      const samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const sample of samples.length ? samples : [event.nativeEvent]) {
        const point = worldPoint(sample.clientX, sample.clientY);
        const last = loop[loop.length - 1];
        if (last && Math.hypot(point.x - last.x, point.y - last.y) < 2 / viewport.zoom) continue;
        loop.push(point);
      }
      if (!drag.moved && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < 4) return;
      drag.moved = true;
      lassoPathRef.current?.setAttribute("d", `M${loop.map((point) => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join("L")}Z`);
      return;
    }
    if (drag.mode === "pan") {
      const view = camera.current;
      previewCamera({
        ...view,
        x: drag.startX - (event.clientX - drag.startClientX) / view.zoom,
        y: drag.startY - (event.clientY - drag.startClientY) / view.zoom,
      });
    }
    else if (drag.mode === "marquee") {
      const point = worldPoint(event.clientX, event.clientY);
      const box = {
        x: Math.min(drag.startX, point.x),
        y: Math.min(drag.startY, point.y),
        width: Math.abs(point.x - drag.startX),
        height: Math.abs(point.y - drag.startY),
      };
      if (box.width < 3 && box.height < 3) return;
      drag.moved = true;
      setMarquee(box);
      // Selection follows the band live, so you can see what you are catching.
      const caught = nodes
          .filter(
            (node) =>
              node.x + node.width >= box.x &&
              node.y + node.height >= box.y &&
              node.x <= box.x + box.width &&
              node.y <= box.y + box.height,
          )
          .map((node) => node.id);
      setSelectedNodeIds(event.shiftKey ? [...new Set([...(drag.initialSelection ?? []), ...caught])] : caught);
      setSelectedEdgeId(undefined);
    } else if (drag.mode === "rotate" && drag.nodeId) {
      const point = worldPoint(event.clientX, event.clientY);
      const angle = Math.atan2(point.y - drag.startY, point.x - drag.startX) * 180 / Math.PI;
      let rotation = (drag.startWidth ?? 0) + angle - (drag.startAngle ?? 0);
      rotation = ((rotation % 360) + 540) % 360 - 180;
      // Shift turns in 15° steps; without it, square angles still catch.
      const square = Math.round(rotation / 90) * 90;
      rotation = event.shiftKey ? Math.round(rotation / 15) * 15 : Math.abs(rotation - square) < 4 ? square : Math.round(rotation * 10) / 10;
      if (rotation === -180) rotation = 180;
      if (!drag.moved) setMoving(true);
      previewBoxes(drag, new Map([[drag.nodeId, { rotation }]]));
    } else if (drag.mode === "resize" && drag.groupStarts) {
      // Corners scale the whole selection evenly about the opposite corner.
      const handle = drag.handle ?? "se";
      const width = drag.startWidth ?? 1, height = drag.startHeight ?? 1;
      const dx = (event.clientX - drag.startClientX) / viewport.zoom * (handle.includes("w") ? -1 : 1);
      const dy = (event.clientY - drag.startClientY) / viewport.zoom * (handle.includes("n") ? -1 : 1);
      const horizontal = dx / width, vertical = dy / height;
      const scale = Math.max(0.1, 1 + (Math.abs(horizontal) >= Math.abs(vertical) ? horizontal : vertical));
      const anchorX = handle.includes("w") ? drag.startX + width : drag.startX;
      const anchorY = handle.includes("n") ? drag.startY + height : drag.startY;
      const starts = drag.groupStarts;
      previewBoxes(drag, new Map(Object.entries(starts).map(([id, start]) => [id, {
        x: anchorX + (start.x - anchorX) * scale,
        y: anchorY + (start.y - anchorY) * scale,
        width: Math.max(20, start.width * scale),
        height: Math.max(20, start.height * scale),
      }])));
    } else if (drag.mode === "resize") {
        const node = drag.nodeId ? nodeById.get(drag.nodeId) : undefined;
        if (!node) return;
        const start = {
          x: drag.startX,
          y: drag.startY,
          width: drag.startWidth ?? node.width,
          height: drag.startHeight ?? node.height,
        };
        const handle = drag.handle ?? "se";
        // Pictures and ink keep their proportions unless Shift frees them;
        // everything else keeps them only while Shift is held.
        let box = resizeRotatedBox(
          start,
          node.rotation,
          handle,
          (event.clientX - drag.startClientX) / viewport.zoom,
          (event.clientY - drag.startClientY) / viewport.zoom,
          { minWidth: node.type === "text" ? 40 : 24, minHeight: node.type === "text" ? 28 : 24, keepAspect: keepsAspect(node) !== event.shiftKey },
        );
        // The pulled edges land on the grid; the opposite ones never move.
        if (snapToGrid && !node.rotation) {
          const right = box.x + box.width;
          const bottom = box.y + box.height;
          const left = handle.includes("w") ? snap(box.x) : box.x;
          const top = handle.includes("n") ? snap(box.y) : box.y;
          const snappedRight = handle.includes("e") ? snap(right) : right;
          const snappedBottom = handle.includes("s") ? snap(bottom) : bottom;
          if (snappedRight - left >= 24 && snappedBottom - top >= 24)
            box = { x: left, y: top, width: snappedRight - left, height: snappedBottom - top };
        }
        previewBoxes(drag, new Map([[node.id, box]]));
    } else {
      // A press that wobbles is still a click: nothing moves (or is written
      // back to OneNote) until the pointer has really travelled.
      if (!drag.moved && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < 3) return;
      if (!drag.moved) setMoving(true);
      const starts = drag.nodeStarts ?? {};
      const deltaX = (event.clientX - drag.startClientX) / viewport.zoom;
      const deltaY = (event.clientY - drag.startClientY) / viewport.zoom;
      // Alt moves freely: no guides, no grid.
      const aligned = event.altKey
        ? { deltaX, deltaY, guides: {} as Guides, lockedX: true, lockedY: true }
        : alignDrag(starts, deltaX, deltaY);
      setGuides(aligned.guides);
      const dx = aligned.lockedX ? aligned.deltaX : snap(drag.startX + aligned.deltaX) - drag.startX;
      const dy = aligned.lockedY ? aligned.deltaY : snap(drag.startY + aligned.deltaY) - drag.startY;
      previewBoxes(drag, new Map(Object.entries(starts).map(([id, start]) => [id, { x: start.x + dx, y: start.y + dy }])));
    }
  }
  function isTypingTarget(target: EventTarget) {
    return (
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement && target.type === "text")
    );
  }
  function beginTyping(event: ReactFocusEvent<HTMLDivElement>) {
    if (!isTypingTarget(event.target) || typingSessionRef.current) return;
    const origin = clone(boardRef.current);
    typingSessionRef.current = { before: origin, after: origin };
  }
  function finishTyping(event: ReactFocusEvent<HTMLDivElement>) {
    const session = typingSessionRef.current;
    if (!isTypingTarget(event.target) || !session) return;
    typingSessionRef.current = undefined;
    if (studioValuesEqual(session.before, session.after)) return;
    setUndo((stack) => [...stack.slice(-79), session]);
    setRedo([]);
  }
  function finishPointer(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = undefined;
    setGuides({});
    setMoving(false);
    setMarquee(undefined);
    setGestureBoxes(undefined);
    setEraserPreview(undefined);
    if (drag.mode === "pan") setViewport(camera.current);
    if (event.type === "pointercancel") {
      if (drag.mode === "marquee" && drag.initialSelection) setSelectedNodeIds(drag.initialSelection);
      if (drag.mode === "create") setCreating(undefined);
      if (drag.mode === "ink") {
        inkRef.current = undefined;
        clearLiveStroke();
      }
      if (drag.mode === "lasso") {
        lassoRef.current = [];
        lassoPathRef.current?.setAttribute("d", "");
      }
      return;
    }
    if (drag.moved) selectionHandledRef.current = true;
    if (drag.mode === "create") {
      setCreating(undefined);
      selectionHandledRef.current = true;
      if (!isPlacingTool(tool)) return;
      const end = worldPoint(event.clientX, event.clientY);
      if (drag.moved) {
        const box = creatingBox(drag, end.x, end.y, event.shiftKey);
        // A sliver is a slip, not a size: it falls back to the usual one.
        if (box.width >= 12 && box.height >= 12) {
          addNode(tool, box.x, box.y, { width: box.width, height: tool === "text" ? Math.max(40, box.height) : box.height });
          return;
        }
      }
      // A click puts the object down centred where it was pressed; words
      // start at the pointer, as a caret would.
      if (tool === "text") addNode("text", drag.startX - 12, drag.startY - 24);
      else {
        const size = tool === "shape" ? SHAPE_DEFAULT_SIZE[shapeChoice] : createWhiteboardNode(tool, page.id, "", 0, 0, 0);
        addNode(tool, drag.startX - size.width / 2, drag.startY - size.height / 2);
      }
      return;
    }
    if (drag.mode === "lasso") {
      const loop = lassoRef.current;
      lassoRef.current = [];
      lassoPathRef.current?.setAttribute("d", "");
      selectionHandledRef.current = true;
      setSelectedEdgeId(undefined);
      if (!drag.moved || loop.length < 3) {
        if (!event.shiftKey) setSelectedNodeIds([]);
        return;
      }
      const candidates = new Set(nodes.map((node) => node.id));
      const current = boardRef.current;
      const draft = { ...current, nodes: [...current.nodes] };
      const { ids, split } = lassoPick(draft, loop, candidates, !readOnly);
      if (split) emit(draft);
      const merged = event.shiftKey ? [...new Set([...selectedNodeIds, ...ids])] : ids;
      setSelectedNodeIds(merged);
      if (merged.length) canvasRef.current?.focus({ preventScroll: true });
      return;
    }
    if (drag.mode === "ink") {
      const ink = inkRef.current;
      inkRef.current = undefined;
      clearLiveStroke();
      // A tap is a dot, as on paper.
      selectionHandledRef.current = true;
      const layer = layers.find((candidate) => !candidate.locked && candidate.visible);
      if (!ink || !layer || (tool !== "pen" && tool !== "highlighter")) return;
      const style = inkStyle[tool];
      const usePressure = ink.pen && ink.pressure.some((value) => value !== 0.5);
      const end = worldPoint(event.clientX, event.clientY);
      const last = ink.x.length - 1;
      if (Math.hypot(end.x - ink.x[last]!, end.y - ink.y[last]!) >= 0.5 / viewport.zoom) {
        ink.x.push(end.x);
        ink.y.push(end.y);
        // Pointer up usually reports zero pressure even at the last contact.
        ink.pressure.push(ink.pressure[last]!);
      }
      if (ink.x.length === 1) {
        ink.x.push(ink.x[0]! + 0.01);
        ink.y.push(ink.y[0]!);
        ink.pressure.push(ink.pressure[0]!);
      }
      const points = simplifyPoints({
        x: Float64Array.from(ink.x),
        y: Float64Array.from(ink.y),
        ...(usePressure ? { pressure: Float32Array.from(ink.pressure) } : {}),
      }, 0.35 / viewport.zoom);
      const pageId = page.id;
      const current = boardRef.current;
      const draft = { ...current, nodes: [...current.nodes] };
      const nodeId = addInkStroke(draft, { pageId, layerId: layer.id, points, tool, color: style.color, width: style.width });
      emit(draft);
      onActiveRegionChange?.(nodeId);
      return;
    }
    if (drag.mode === "erase") {
      selectionHandledRef.current = true;
      if (drag.erased) emit(commitStudioGesture(drag.snapshot, drag.erased, boardRef.current));
      return;
    }
    // Panning and rubber-banding change what you are looking at, not the board,
    // so they must never consume an undo step. Neither must a click that moved
    // nothing: the bar's Undo used to walk back through identical states.
    if (drag.mode !== "node" && drag.mode !== "resize" && drag.mode !== "rotate") return;
    if (!drag.moved) {
      // A click on one of several picked objects picks it alone, once it is
      // clear the press was not the start of carrying them all.
      if (drag.mode === "node" && drag.nodeId && selectedNodeIds.length > 1) setSelectedNodeIds([drag.nodeId]);
      return;
    }
    const current = boardRef.current;
    const locked = new Set(current.layers.filter((layer) => layer.locked).map((layer) => layer.id));
    const changed = current.nodes.map((node) => {
      const box = drag.boxes?.get(node.id);
      if (!box || node.locked || locked.has(node.layerId)) return node;
      if (Object.entries(box).every(([key, value]) => node[key as keyof GestureBox] === value)) return node;
      return { ...node, ...box };
    });
    if (changed.some((node, index) => node !== current.nodes[index])) emit({ ...current, nodes: changed });
  }
  // Scrolling moves the board, as on a page; Ctrl or Cmd with the wheel, or
  // a pinch (which arrives as Ctrl), zooms around the pointer. Attached
  // without React so the page itself never zooms or scrolls instead.
  const wheel = useEffectEvent((event: WheelEvent) => {
    const target = event.currentTarget as HTMLElement;
    // Text being edited and lists inside an object scroll on their own.
    const scroller = (event.target as HTMLElement | null)?.closest?.("[data-wheel-scroll], .ProseMirror");
    if (scroller && target.contains(scroller) && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (!event.ctrlKey && !event.metaKey) {
      const lines = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? target.clientHeight : 1;
      const dx = (event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX) * lines;
      const dy = (event.shiftKey && !event.deltaX ? 0 : event.deltaY) * lines;
      const view = camera.current;
      previewCamera({ ...view, x: view.x + dx / view.zoom, y: view.y + dy / view.zoom });
      return;
    }
    const before = worldPoint(event.clientX, event.clientY);
    // A wheel notch is about 100; a pinch sends many small steps.
    const delta = event.deltaY * (event.deltaMode === 1 ? 33 : 1);
    const zoom = Math.max(0.1, Math.min(4, camera.current.zoom * Math.exp(-delta * (Math.abs(delta) < 40 ? 0.01 : 0.0015))));
    const bounds = target.getBoundingClientRect();
    previewCamera({
      ...camera.current,
      zoom,
      x: before.x - (event.clientX - bounds.left) / zoom,
      y: before.y - (event.clientY - bounds.top) / zoom,
    });
  });
  const [wheelTarget, setWheelTarget] = useState<HTMLDivElement | null>(null);
  const attachCanvas = useCallback((element: HTMLDivElement | null) => {
    canvasRef.current = element;
    setWheelTarget(element);
  }, []);
  // Someone watching is brought along by Spectra's cursor (hand/pan.ts).
  const pannedRef = useLatest({
    view: () => camera.current,
    paint: (view: { x: number; y: number; zoom: number }) => previewCamera({ ...camera.current, ...view }),
    whole: () => openingView(boundsOf(nodes), canvasSizeRef.current),
  });
  useEffect(() => {
    if (!wheelTarget) return;
    return registerPanned(wheelTarget, {
      view: () => pannedRef.current.view(),
      paint: (view) => pannedRef.current.paint(view),
      whole: () => pannedRef.current.whole(),
    });
  }, [pannedRef, wheelTarget]);
  useEffect(() => {
    if (!wheelTarget) return;
    const listener = (event: WheelEvent) => wheel(event);
    wheelTarget.addEventListener("wheel", listener, { passive: false });
    const stopPinch = pinchAsWheel(wheelTarget);
    return () => {
      wheelTarget.removeEventListener("wheel", listener);
      stopPinch();
    };
  }, [wheelTarget]);
  async function reconcileEmbedRows(next: WhiteboardContent) {
    const ids = (value: WhiteboardContent) =>
      new Set(
        value.nodes.flatMap((node) =>
          node.type === "embed" &&
          typeof objectRecord(node.content).embedId === "string"
            ? [String(objectRecord(node.content).embedId)]
            : [],
        ),
      );
    const before = ids(board);
    const after = ids(next);
    const added = [...after].filter((embedId) => !before.has(embedId));
    const removed = [...before].filter((embedId) => !after.has(embedId));
    const restored: Id<"artifactEmbeds">[] = [];
    try {
      for (const embedId of added) {
        const result = await restoreReference({
          embedId: embedId as Id<"artifactEmbeds">,
        });
        if (result.restored) restored.push(embedId as Id<"artifactEmbeds">);
      }
      if (removed.length)
        await removeReferences({
          embedIds: removed.map((embedId) => embedId as Id<"artifactEmbeds">),
        });
    } catch (error) {
      if (restored.length)
        await removeReferences({ embedIds: restored }).catch(() => undefined);
      throw error;
    }
  }
  // History replays one local edit onto the current board, so undoing your
  // sticky never reverts what a collaborator drew since.
  async function undoAction() {
    const entry = undo.at(-1);
    if (!entry || readOnly) return;
    const previous = applyStudioHistory(entry, "undo", board);
    try {
      await reconcileEmbedRows(previous);
    } catch (error) {
      setIoNotice(
        describeFailure(error, { fallback: "The board's embeds could not be restored." }).message,
      );
      return;
    }
    setUndo((stack) => stack.slice(0, -1));
    setRedo((stack) => [...stack.slice(-79), entry]);
    // Replay again on the board as it is now: it can have moved on while the
    // embed rows were reconciled.
    const before = boardRef.current;
    const settled = normalizeWhiteboardContent(applyStudioHistory(entry, "undo", before));
    boardRef.current = settled;
    publishBoard(before, settled);
  }
  async function redoAction() {
    const entry = redo.at(-1);
    if (!entry || readOnly) return;
    const next = applyStudioHistory(entry, "redo", board);
    try {
      await reconcileEmbedRows(next);
    } catch (error) {
      setIoNotice(
        describeFailure(error, { fallback: "The board's embeds could not be restored." }).message,
      );
      return;
    }
    setRedo((stack) => stack.slice(0, -1));
    setUndo((stack) => [...stack.slice(-79), entry]);
    // Replay again on the board as it is now: it can have moved on while the
    // embed rows were reconciled.
    const before = boardRef.current;
    const settled = normalizeWhiteboardContent(applyStudioHistory(entry, "redo", before));
    boardRef.current = settled;
    publishBoard(before, settled);
  }
  async function deleteSelected() {
    if (selectedEdgeId && !selectedNodeIds.length) {
      deleteEdge(selectedEdgeId);
      return;
    }
    if (!selectedNodeIds.length) return;
    // Locked objects and objects on a locked layer stay; the rest of the choice goes.
    const removable = selectedNodeIds.filter((nodeId) => {
      const node = board.nodes.find((entry) => entry.id === nodeId);
      return node && !node.locked && !layerById.get(node.layerId)?.locked;
    });
    if (!removable.length) {
      setIoNotice("That's locked. Unlock it, or its layer, to change it.");
      return;
    }
    const removing = withDescendants(removable);
    const removedEmbedIds = board.nodes.flatMap((node) =>
      removing.has(node.id) &&
      node.type === "embed" &&
      typeof objectRecord(node.content).embedId === "string"
        ? [String(objectRecord(node.content).embedId)]
        : [],
    );
    if (removedEmbedIds.length) {
      try {
        await removeReferences({
          embedIds: removedEmbedIds.map(
            (embedId) => embedId as Id<"artifactEmbeds">,
          ),
        });
      } catch (error) {
        setIoNotice(
          describeFailure(error, { fallback: "The linked artifact could not be removed." }).message,
        );
        return;
      }
    }
    mutate((draft) => {
      draft.nodes = draft.nodes.filter((node) => !removing.has(node.id));
      draft.edges = draft.edges.filter(
        (edge) => !removing.has(edge.from) && !removing.has(edge.to),
      );
    });
    setSelectedNodeIds([]);
  }

  function alignSelected(mode: "left" | "center" | "right") {
    const editable = selectedNodes.filter(
      (node) =>
        !node.locked &&
        !layers.find((layer) => layer.id === node.layerId)?.locked,
    );
    if (editable.length < 2) return;
    const left = Math.min(...editable.map((node) => node.x));
    const right = Math.max(...editable.map((node) => node.x + node.width));
    const center = (left + right) / 2;
    const ids = new Set(editable.map((node) => node.id));
    mutate((draft) => {
      for (const node of draft.nodes) {
        if (!ids.has(node.id)) continue;
        node.x =
          mode === "left"
            ? left
            : mode === "right"
              ? right - node.width
              : center - node.width / 2;
      }
    });
  }

  function distributeSelected() {
    const editable = selectedNodes
      .filter(
        (node) =>
          !node.locked &&
          !layers.find((layer) => layer.id === node.layerId)?.locked,
      )
      .sort((left, right) => left.x - right.x);
    if (editable.length < 3) return;
    const first = editable[0]!;
    const last = editable.at(-1)!;
    const totalWidth = editable.reduce((total, node) => total + node.width, 0);
    const gap =
      (last.x + last.width - first.x - totalWidth) / (editable.length - 1);
    const positions = new Map<string, number>();
    let cursor = first.x;
    editable.forEach((node) => {
      positions.set(node.id, cursor);
      cursor += node.width + gap;
    });
    mutate((draft) => {
      for (const node of draft.nodes) {
        const x = positions.get(node.id);
        if (x !== undefined) node.x = x;
      }
    });
  }

  function groupSelected() {
    const candidates = selectedNodes.filter(
      (node) => node.type !== "group" && !node.locked,
    );
    if (candidates.length < 2) return;
    const layerId = candidates[0]!.layerId;
    if (candidates.some((node) => node.layerId !== layerId)) {
      setAssetError("Move objects to one layer before grouping them.");
      return;
    }
    const x = Math.min(...candidates.map((node) => node.x)) - 12;
    const y = Math.min(...candidates.map((node) => node.y)) - 12;
    const right = Math.max(...candidates.map((node) => node.x + node.width));
    const bottom = Math.max(...candidates.map((node) => node.y + node.height));
    const groupId = `group-${crypto.randomUUID()}`;
    const selected = new Set(candidates.map((node) => node.id));
    mutate((draft) => {
      draft.nodes.push({
        id: groupId,
        type: "group",
        pageId: page.id,
        layerId,
        x,
        y,
        width: right - x + 12,
        height: bottom - y + 12,
        rotation: 0,
        zIndex: Math.min(...candidates.map((node) => node.zIndex)) - 1,
        content: { label: "Object group" },
        semanticLabel: "Grouped whiteboard objects",
        accessibilityOrder: Math.min(
          ...candidates.map((node) => node.accessibilityOrder ?? 0),
        ),
      });
      for (const node of draft.nodes)
        if (selected.has(node.id)) node.parentId = groupId;
    });
    setSelectedNodeIds([groupId]);
    onActiveRegionChange?.(groupId);
  }

  function ungroupSelected() {
    const groups = selectedNodes.filter((node) => node.type === "group");
    if (!groups.length) return;
    const groupIds = new Set(groups.map((node) => node.id));
    const childIds = board.nodes
      .filter((node) => node.parentId && groupIds.has(node.parentId))
      .map((node) => node.id);
    mutate((draft) => {
      draft.nodes = draft.nodes.filter((node) => !groupIds.has(node.id));
      for (const node of draft.nodes)
        if (node.parentId && groupIds.has(node.parentId))
          node.parentId = undefined;
    });
    setSelectedNodeIds(childIds);
  }
  /**
   * A connector is an object, not decoration: it can be relabelled, reversed and
   * deleted. Before this, an edge could only be created, and a mislabelled one
   * could only be fixed by deleting the notes it joined.
   */
  function updateEdge(edgeId: string, recipe: (edge: WhiteboardEdge) => void) {
    mutate((draft) => {
      const edge = draft.edges.find((candidate) => candidate.id === edgeId);
      if (edge) recipe(edge);
    });
  }
  function deleteEdge(edgeId: string) {
    mutate((draft) => {
      draft.edges = draft.edges.filter((edge) => edge.id !== edgeId);
    });
    setSelectedEdgeId(undefined);
  }

  /**
   * Duplicate: the copies land offset and selected, and connectors that ran
   * between the copied objects are copied too, so duplicating a labelled cluster
   * gives you a labelled cluster rather than loose notes.
   */
  function duplicateSelected() {
    const originals = board.nodes.filter((node) =>
      selectedNodeIds.includes(node.id),
    );
    void insertCopies(originals, board.edges, gridSize * 2);
  }

  async function insertCopies(
    copied: WhiteboardNode[],
    edges: readonly WhiteboardEdge[],
    offset: number,
  ) {
    if (!copied.length || readOnly) return;
    const idMap = new Map(
      copied.map((node) => [node.id, `${node.type}-${uniqueToken()}`]),
    );
    let originals = copied;
    try {
      originals = await withOwnEmbeds(
        copied,
        (node) => (node.type === "embed" && typeof objectRecord(node.content).embedId === "string" ? String(objectRecord(node.content).embedId) : null),
        (node) => idMap.get(node.id)!,
        (node, embedId) => ({ ...node, content: { ...objectRecord(node.content), embedId, containerId: artifactId, containerRegionId: idMap.get(node.id), placementOperationId: undefined } as WhiteboardNode["content"] }),
        copyEmbeds,
      );
    } catch (error) {
      setIoNotice(describeFailure(error, { fallback: "The embedded artifact could not be copied." }).message);
      return;
    }
    for (const node of copied) if (!originals.some((kept) => kept.id === node.id)) idMap.delete(node.id);
    if (!originals.length) return;
    const top = board.nodes.length + 1;
    // A copy is a new object: OneNote's ids stay with the original, or both
    // would write to the one object OneNote holds. It lands on a layer here.
    const landing = layers.find((candidate) => !candidate.locked && candidate.visible) ?? layers[0];
    const fresh = (node: WhiteboardNode): WhiteboardNode => {
      const copy = clone(node);
      if (copy.provenance?.source === "onenote") delete copy.provenance;
      if (copy.locked && copy.layerId.startsWith("ly_")) delete copy.locked;
      if (!layers.some((layer) => layer.id === copy.layerId && !layer.locked) && landing) copy.layerId = landing.id;
      const content = copy.content as { strokes?: Array<Record<string, unknown>> } | undefined;
      if (copy.type === "drawing" && Array.isArray(content?.strokes))
        content.strokes = content.strokes.map(({ n: _native, ...stroke }) => ({ ...stroke, id: `k-${uniqueToken()}` }));
      return copy;
    };
    mutate((draft) => {
      originals.forEach((node, index) => {
        draft.nodes.push({
          ...fresh(node),
          id: idMap.get(node.id)!,
          pageId: page.id,
          x: node.x + offset,
          y: node.y + offset,
          zIndex: top + index,
          parentId: node.parentId ? idMap.get(node.parentId) : undefined,
          frameId: node.frameId
            ? (idMap.get(node.frameId) ?? node.frameId)
            : undefined,
        });
      });
      for (const edge of edges.filter(
        (candidate) => idMap.has(candidate.from) && idMap.has(candidate.to),
      ))
        draft.edges.push({
          ...clone(edge),
          id: `edge-${uniqueToken()}`,
          pageId: page.id,
          from: idMap.get(edge.from)!,
          to: idMap.get(edge.to)!,
        });
    });
    setSelectedNodeIds([...idMap.values()]);
    setSelectedEdgeId(undefined);
  }

  const setZoom = (zoom: number) =>
    setViewport((current) => ({
      ...current,
      zoom: Math.max(0.1, Math.min(4, zoom)),
    }));

  /**
   * The page's objects in reading order: declared accessibility order first,
   * then top-to-bottom, left-to-right. The outline, keyboard traversal and the
   * screen-reader summary all use this one order, so what you hear, what you
   * read and what Tab reaches cannot disagree.
   */
  const outlineNodes = useMemo(
    () =>
      [...nodes].sort(
        (a, b) =>
          (a.accessibilityOrder ?? 0) - (b.accessibilityOrder ?? 0) ||
          a.y - b.y ||
          a.x - b.x,
      ),
    [nodes],
  );

  /** Reveals a connector: selects it and frames both objects it joins. */
  const revealEdge = useCallback(
    (edge: WhiteboardEdge) => {
      const from = nodeById.get(edge.from);
      const to = nodeById.get(edge.to);
      setSelectedNodeIds([]);
      setSelectedEdgeId(edge.id);
      const box = boundsOf([from, to].filter(Boolean) as WhiteboardNode[]);
      if (box) frameBox(box);
    },
    [frameBox, nodeById],
  );

  /** Arrow-key move. One pixel for precision, one grid step with Shift. */

  function nudgeSelected(deltaX: number, deltaY: number) {
    const movable = selectedNodes.filter(
      (node) =>
        !node.locked &&
        !layers.find((layer) => layer.id === node.layerId)?.locked,
    );
    if (!movable.length || readOnly) return false;
    const moving = withDescendants(movable.map((node) => node.id));
    mutate((draft) => {
      for (const node of draft.nodes)
        if (moving.has(node.id) && !node.locked && !layerById.get(node.layerId)?.locked) {
          node.x += deltaX;
          node.y += deltaY;
        }
    });
    return true;
  }

  /**
   * The board's keyboard layer. `work/registry` promises a pointer-free path
   * through this type, so every operation it declares is here: move, pan, zoom,
   * fit, select all, duplicate, group, delete, undo and redo.
   */
  function canvasKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (
      (event.target as Element).closest(
        // A work edited in place on the board answers its own keys.
        "input, textarea, select, button, a[href], [contenteditable='true'], [data-embed-editor]",
      )
    )
      return;
    const step = event.shiftKey ? gridSize : 1;
    const accel = event.ctrlKey || event.metaKey;
    const key = event.key;
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    const arrow = arrows[key];
    if (key === "Tab" && !accel) {
      // `spatial outline and keyboard node traversal` is the declared
      // accessibility model for this type, so Tab walks the objects in reading
      // order and reveals each one. It deliberately does not wrap: at either end
      // the selection is released and focus leaves the canvas normally, so this
      // is traversal rather than a keyboard trap.
      const at = outlineNodes.findIndex((node) => node.id === selectedNodeId);
      const next = event.shiftKey
        ? at < 0
          ? outlineNodes.length - 1
          : at - 1
        : at + 1;
      const target = outlineNodes[next];
      if (!target) {
        setSelectedNodeIds([]);
        return;
      }
      event.preventDefault();
      revealNode(target);
      return;
    }
    if (arrow && !accel) {
      event.preventDefault();
      // With nothing selected the same keys pan, so the canvas is reachable
      // without a pointer instead of trapping keyboard users at the origin.
      if (!nudgeSelected(arrow[0] * step, arrow[1] * step))
        setViewport((current) => ({
          ...current,
          x: current.x + (arrow[0] * 120) / current.zoom,
          y: current.y + (arrow[1] * 120) / current.zoom,
        }));
      return;
    }
    if (key === "Enter" && !accel && selectedNodeIds.length === 1 && selectedNodeId) {
      event.preventDefault();
      setEditRequest((current) => ({ id: selectedNodeId, nonce: (current?.nonce ?? 0) + 1 }));
      return;
    }
    if (event.target === event.currentTarget && !event.nativeEvent.isComposing && !accel && !event.altKey && !event.shiftKey && TOOL_KEYS[key.toLowerCase()]) {
      const next = TOOL_KEYS[key.toLowerCase()]!;
      if (readOnly && next !== "select" && next !== "lasso" && next !== "hand") return;
      event.preventDefault();
      setTool(next);
      return;
    }
    if (key === "Escape") {
      setSelectedNodeIds([]);
      setSelectedEdgeId(undefined);
      setConnectorFrom(undefined);
      setTool("select");
      return;
    }
    if (
      (key === "Delete" || key === "Backspace") &&
      (selectedNodeIds.length || selectedEdgeId)
    ) {
      event.preventDefault();
      void deleteSelected();
      return;
    }
    // Zoom keys stay off the modifier: Ctrl+Plus, Ctrl+Minus and Ctrl+0 are the
    // browser's own zoom, and a canvas has no business taking them.
    if ((key === "+" || key === "=") && !accel) {
      event.preventDefault();
      setZoom(viewport.zoom * 1.2);
      return;
    }
    if ((key === "-" || key === "_") && !accel) {
      event.preventDefault();
      setZoom(viewport.zoom / 1.2);
      return;
    }
    if (key === "0" && !accel) {
      event.preventDefault();
      fitToContent();
      return;
    }
    if (!accel) return;
    const letter = key.toLowerCase();
    if (letter === "g") {
      event.preventDefault();
      if (event.shiftKey) ungroupSelected();
      else groupSelected();
    } else if (letter === "d") {
      event.preventDefault();
      duplicateSelected();
    } else if (letter === "a") {
      event.preventDefault();
      setSelectedNodeIds(nodes.map((node) => node.id));
    } else if (letter === "z") {
      event.preventDefault();
      if (event.shiftKey) void redoAction();
      else void undoAction();
    } else if (letter === "y") {
      event.preventDefault();
      void redoAction();
    }
  }

  /**
   * Copy, cut and paste on the canvas. Copied objects travel as their text
   * (so a note pastes into a document or chat) and are also kept here with
   * their connectors, which answer a paste while the system clipboard still
   * holds that text. A pasted image is uploaded like an inserted one; pasted
   * text from anywhere else becomes a text object or, when long, a sticky.
   */
  function canvasClipboard(
    event: ReactClipboardEvent<HTMLDivElement>,
    action: "copy" | "cut" | "paste",
  ) {
    if (
      (event.target as HTMLElement).matches(
        "input, textarea, [contenteditable='true']",
      )
    )
      return;
    if (action === "paste") {
      if (readOnly) return;
      // A paste from Word carries a picture of its text too: the text wins.
      const files = pastedFiles(event.clipboardData);
      if (files.length) {
        event.preventDefault();
        void insertFiles(files);
        return;
      }
      const text = event.clipboardData.getData("text/plain");
      const copied = boardClipboardRef.current;
      if (
        copied &&
        normalizeBoardClipboardText(text) === normalizeBoardClipboardText(copied.text)
      ) {
        event.preventDefault();
        copied.pastes += 1;
        void insertCopies(copied.nodes, copied.edges, gridSize * 2 * copied.pastes);
        return;
      }
      // Text from a document or a page keeps its headings, lists, emphasis and colour.
      const html = event.clipboardData.getData("text/html");
      const rich = html && /<(b|strong|i|em|u|s|mark|h[1-6]|ul|ol|li|a|code|pre|table|span\b[^>]*\bstyle(?=\s*=))[\s=>]/i.test(html)
        ? richContentToMarkdown(richContentFromProseMirror(generateJSON(cleanOfficeHtml(html), fieldExtensions({ placeholder: "", host: () => null })))).trim()
        : "";
      if (!text.trim() && !rich) return;
      event.preventDefault();
      pasteTextNode(rich || text.trim(), text.trim() || undefined);
      return;
    }
    const originals = board.nodes.filter((node) =>
      selectedNodeIds.includes(node.id),
    );
    if (!originals.length) return;
    event.preventDefault();
    const ids = new Set(originals.map((node) => node.id));
    const text = originals
      .map((node) => {
        const content = (node.content ?? {}) as Record<string, unknown>;
        const label = [content.text, content.title, node.semanticLabel].find(
          (value): value is string => typeof value === "string" && Boolean(value.trim()),
        );
        // Words read elsewhere as words, not as the Markdown the board keeps.
        return label ? richContentToPlainText(richContentFromStored(label)).trim() || label : node.type;
      })
      .join("\n");
    boardClipboardRef.current = {
      text,
      nodes: clone(originals),
      edges: clone(
        board.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
      ),
      pastes: 0,
    };
    event.clipboardData.setData("text/plain", text);
    if (action === "cut" && !readOnly) void deleteSelected();
  }

  /** `words` is what the text reads as, to size it, when its Markdown says more. */
  function pasteTextNode(text: string, words = text) {
    const layer = layers.find(
      (candidate) => !candidate.locked && candidate.visible,
    );
    if (!layer || readOnly) return;
    const long = words.length > 60 || text.includes("\n");
    const at = landingPoint();
    const size = pastedTextSize(words, long);
    // A second paste at the same spot steps down and right, as a copy does,
    // rather than hiding under the first.
    let x = snap(at.x - size.width / 2);
    let y = snap(at.y - size.height / 2);
    const step = gridSize * 2;
    const taken = (left: number, top: number) =>
      board.nodes.some((other) => other.pageId === page.id && Math.abs(other.x - left) < step / 2 && Math.abs(other.y - top) < step / 2);
    for (let tries = 0; tries < 20 && taken(x, y); tries += 1) {
      x += step;
      y += step;
    }
    const node = createWhiteboardNode(long ? "note" : "text", page.id, layer.id, x, y, board.nodes.length + 1);
    Object.assign(node, size);
    node.content = { ...((node.content ?? {}) as Record<string, unknown>), text };
    mutate((draft) => draft.nodes.push(node));
    setSelectedNodeId(node.id);
    onActiveRegionChange?.(node.id);
  }

  /**
   * Where something pasted or inserted lands: under the pointer when it is
   * over the board, otherwise the middle of what is in view.
   */
  function landingPoint() {
    const bounds = canvasRef.current?.getBoundingClientRect();
    const center = worldPoint(
      (bounds?.left ?? 0) + (bounds?.width ?? 800) / 2,
      (bounds?.top ?? 0) + (bounds?.height ?? 600) / 2,
    );
    const pointer = lastPointerRef.current;
    if (!pointer || !bounds) return center;
    const inView =
      pointer.x >= viewport.x &&
      pointer.y >= viewport.y &&
      pointer.x <= viewport.x + bounds.width / viewport.zoom &&
      pointer.y <= viewport.y + bounds.height / viewport.zoom;
    return inView ? pointer : center;
  }

  /**
   * Pictures and files, from the Insert tab, a paste or a drop. A picture
   * comes in at its own proportions; any other file becomes a card that
   * opens it. Each lands a little below the one before.
   */
  async function insertFiles(files: File[], at?: { x: number; y: number }) {
    if (readOnly || !files.length) return;
    const layer = layers.find((candidate) => !candidate.locked && candidate.visible);
    if (!layer) {
      setAssetError("Unlock a visible layer before adding pictures or files.");
      return;
    }
    const origin = at ?? landingPoint();
    const refused: string[] = [];
    setAssetError(undefined);
    setUploadingImage(true);
    const placed: string[] = [];
    try {
      for (const [index, file] of files.entries()) {
        const mediaType = file.type || "application/octet-stream";
        if (file.type === "image/svg+xml" || /\.svgz?$/i.test(file.name)) {
          refused.push(`${file.name}: use Import board for SVG files, so anything unsafe in them is removed first.`);
          continue;
        }
        if (!isSafeIntakeMediaType(mediaType)) {
          refused.push(`${file.name}: this kind of file can't be added to a board.`);
          continue;
        }
        if (file.size > 100 * 1024 * 1024) {
          refused.push(`${file.name}: files over 100 MB can't be added.`);
          continue;
        }
        const picture = mediaType.startsWith("image/");
        const natural = picture ? await pictureSize(file) : undefined;
        const uploaded = await uploadArtifactAsset({
          artifactId,
          path: `whiteboard/${uniqueToken()}-${file.name}`,
          name: file.name,
          mediaType,
          sha256: await artifactBlobSha256(file),
          blob: file,
        });
        const size = picture
          ? fitPicture(natural ?? { width: 320, height: 220 })
          : { width: 280, height: 76 };
        const offset = index * 24;
        const node = createWhiteboardNode(
          picture ? "image" : "card",
          page.id,
          layer.id,
          origin.x - size.width / 2 + offset,
          origin.y - size.height / 2 + offset,
          board.nodes.length + 1 + index,
        );
        Object.assign(node, size);
        node.content = picture
          ? { assetId: uploaded.assetId, name: file.name }
          : { assetId: uploaded.assetId, name: file.name, size: file.size, mediaType, kind: "file" };
        node.style = picture ? undefined : { fill: "var(--card-paper)", stroke: "var(--card-border)" };
        node.semanticLabel = picture ? file.name.replace(/\.[^.]+$/, "") : file.name;
        mutate((draft) => draft.nodes.push(node));
        placed.push(node.id);
      }
      if (placed.length) {
        setSelectedNodeIds(placed);
        onActiveRegionChange?.(placed.at(-1)!);
        setAssets((await getArtifactAssets(artifactId)).assets);
      }
    } catch (error) {
      refused.push(error instanceof Error ? error.message : "The file could not be added.");
    } finally {
      setUploadingImage(false);
      if (imageInputRef.current) imageInputRef.current.value = "";
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (refused.length) setAssetError(refused.join(" "));
    }
  }

  function downloadBoard(name: string, type: string, body: string) {
    downloadDocumentBlob(name, new Blob([body], { type }));
  }

  function exportScope() {
    if (selectedNode?.type !== "frame") return undefined;
    return new Set([
      selectedNode.id,
      ...board.nodes
        .filter(
          (node) =>
            node.frameId === selectedNode.id ||
            node.parentId === selectedNode.id,
        )
        .map((node) => node.id),
    ]);
  }

  function exportName(extension: string) {
    const scopeName =
      selectedNode?.type === "frame"
        ? selectedNode.semanticLabel || "frame"
        : page.name || "whiteboard";
    return `${scopeName.replace(/[^a-z0-9_-]+/gi, "-") || "whiteboard"}.${extension}`;
  }

  function currentExportSvg() {
    return buildWhiteboardSvg(board, page.id, exportScope());
  }

  async function exportBoard(format: "package" | "svg" | "png" | "pdf") {
    if (format === "png" || format === "pdf") {
      const chosen = exportScope();
      // A picked frame goes on its own; otherwise every page does.
      return exportNow({
        artifactId,
        title: chosen ? selectedNode?.semanticLabel || "Frame" : "",
        kind: "whiteboard",
        ...(chosen ? { part: { ...board, pages: [page], nodes: board.nodes.filter((node) => chosen.has(node.id)), edges: board.edges.filter((edge) => chosen.has(edge.from) && chosen.has(edge.to)) } } : {}),
      }, format);
    }
    setIoNotice(undefined);
    setIoBusy(
      `Preparing ${format === "package" ? "portable package" : format.toUpperCase()}`,
    );
    try {
      if (format === "package") {
        downloadBoard(
          "spectra-whiteboard.spectra-board.json",
          "application/json;charset=utf-8",
          buildWhiteboardPackage(board),
        );
      } else {
        downloadBoard(
          exportName("svg"),
          "image/svg+xml;charset=utf-8",
          currentExportSvg(),
        );
      }
      setIoNotice(
        selectedNode?.type === "frame"
          ? `Exported the selected frame as ${format.toUpperCase()}.`
          : `Exported ${page.name} as ${format.toUpperCase()}.`,
      );
    } catch (error) {
      setIoNotice(
        error instanceof Error
          ? error.message
          : "The board could not be exported.",
      );
    } finally {
      setIoBusy(undefined);
    }
  }

  async function importPdfPages(
    file: File,
    content: WhiteboardContent,
    pageId: string,
    layerId: string,
    importJobId: string,
  ) {
    const pdfjs = await loadPdfjs();
    const bytes = new Uint8Array(await file.arrayBuffer());
    enforcePdfInput(bytes);
    const pdfOptions = {
      ...pdfParts(pdfjs.version),
      data: bytes,
      useWorkerFetch: false,
      disableFontFace: true,
      enableScripting: false,
    };
    const pdfDocument = await pdfjs.getDocument(pdfOptions).promise;
    if (pdfDocument.numPages > 100) {
      await pdfDocument.cleanup();
      throw new Error("PDF whiteboard imports are limited to 100 pages.");
    }
    const next = clone(content);
    const importedNodes: WhiteboardNode[] = [];
    try {
      for (
        let pageNumber = 1;
        pageNumber <= pdfDocument.numPages;
        pageNumber += 1
      ) {
        setIoBusy(
          `Rendering PDF page ${pageNumber} of ${pdfDocument.numPages}`,
        );
        const pdfPage = await pdfDocument.getPage(pageNumber);
        const naturalViewport = pdfPage.getViewport({ scale: 1 });
        const renderScale = Math.min(
          2,
          1600 / Math.max(1, naturalViewport.width),
        );
        const renderViewport = pdfPage.getViewport({ scale: renderScale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(renderViewport.width);
        canvas.height = Math.ceil(renderViewport.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("This browser cannot render PDF pages.");
        await pdfPage.render({
          canvas,
          canvasContext: context,
          viewport: renderViewport,
        }).promise;
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (value) =>
              value
                ? resolve(value)
                : reject(new Error("A PDF page could not be encoded.")),
            "image/png",
          ),
        );
        const name = `${file.name.replace(/\.pdf$/i, "")}-page-${pageNumber}.png`;
        const uploaded = await uploadArtifactAsset({
          artifactId,
          path: `imports/${importJobId}/pdf-pages/${name}`,
          name,
          mediaType: "image/png",
          sha256: await artifactBlobSha256(blob),
          blob,
        });
        const displayWidth = 480;
        const displayHeight = Math.max(
          180,
          Math.round(
            displayWidth * (renderViewport.height / renderViewport.width),
          ),
        );
        const column = (pageNumber - 1) % 3;
        const row = Math.floor((pageNumber - 1) / 3);
        const node = createWhiteboardNode(
          "image",
          pageId,
          layerId,
          80 + column * 540,
          80 + row * (displayHeight + 70),
          next.nodes.length + importedNodes.length + 1,
        );
        node.id = `pdf-${crypto.randomUUID()}`;
        node.width = displayWidth;
        node.height = displayHeight;
        node.content = { assetId: uploaded.assetId, name };
        node.semanticLabel = `${file.name}, page ${pageNumber}`;
        node.provenance = {
          source: "PDF page import",
          sourceId: importJobId,
          createdAt: Date.now(),
        };
        importedNodes.push(node);
      }
    } finally {
      await pdfDocument.cleanup();
    }
    next.nodes.push(...importedNodes);
    const refreshed = await getArtifactAssets(artifactId);
    setAssets(refreshed.assets);
    return {
      content: next,
      format: "pdf" as const,
      importedNodes: importedNodes.length,
      warnings: [
        "PDF pages were preserved visually as native board images; text, vectors, annotations, links, and layers are not independently editable.",
      ],
    };
  }

  async function importBoard(file: File) {
    if (readOnly) return;
    const layer = layers.find(
      (candidate) => candidate.visible && !candidate.locked,
    );
    if (!layer) {
      setIoNotice("Unlock a visible layer before importing board content.");
      return;
    }
    setIoNotice(undefined);
    setIoBusy("Retaining the original board");
    let jobId: string | undefined;
    try {
      if (file.size < 1 || file.size > 40 * 1024 * 1024)
        throw new Error("Board import must be between 1 byte and 40 MB.");
      const format = file.name.split(".").at(-1)?.toLowerCase() || "unknown";
      const beginning = await beginArtifactImportOriginal({
        artifactId,
        typeKey: "whiteboard",
        format,
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        bytes: file.size,
        sha256: await artifactBlobSha256(file),
      });
      jobId = beginning.jobId;
      try {
        await uploadArtifactImportOriginal(jobId, file);
      } catch (error) {
        await abortArtifactImportUpload(
          jobId,
          error instanceof Error ? error.message : "Original upload failed.",
        ).catch(() => undefined);
        throw error;
      }
      setIoBusy("Converting editable board objects");
      const imported =
        format === "pdf"
          ? await importPdfPages(file, board, page.id, layer.id, jobId)
          : await importWhiteboardFile(file, board, page.id, layer.id);
      const fidelityReport = imported.warnings.length
        ? imported.warnings.map((message) => ({
            scope: imported.format === "csv" ? "Sticky grid" : "Board objects",
            level: "adapted" as const,
            message,
          }))
        : [
            {
              scope: "Native board structure",
              level: "exact" as const,
              message:
                "Pages, layers, objects, connectors, and settings were retained as native Spectra data.",
            },
          ];
      const unsupportedFeatures =
        imported.format === "svg"
          ? [
              "SVG paths",
              "gradients",
              "masks",
              "external fonts",
              "connector semantics",
            ]
          : imported.format === "pdf"
            ? [
                "editable PDF text",
                "PDF vectors",
                "annotations",
                "links",
                "layers",
              ]
            : imported.format === "csv"
              ? ["connectors", "geometry", "comments", "styles"]
              : [];
      await completeArtifactImport({
        jobId,
        typeKey: "whiteboard",
        status: "imported",
        fidelityReport,
        unsupportedFeatures,
        importedContent: imported.content,
      });
      // The import was converted from the board as it was when it began; the
      // original's upload and the conversion take time. Replay it onto the
      // board as it is now, so an edit made meanwhile is not reverted.
      emit(commitStudioGesture(board, imported.content, boardRef.current));
      setSelectedNodeIds([]);
      setIoNotice(
        `Imported ${imported.importedNodes.toLocaleString()} native object${imported.importedNodes === 1 ? "" : "s"} from ${file.name}.${imported.warnings.length ? ` Fidelity report: ${imported.warnings.join(" ")}` : " Full native board structure was retained."}`,
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "The board file could not be read.";
      if (jobId)
        await completeArtifactImport({
          jobId,
          typeKey: "whiteboard",
          status: "quarantined",
          fidelityReport: [
            {
              scope: "Safety and conversion",
              level: "unsupported",
              message,
            },
          ],
          unsupportedFeatures: ["Unsafe or unsupported source content"],
          quarantineReason: message,
        }).catch(() => undefined);
      setIoNotice(
        `Import quarantined: ${message} The original was retained and the current board was left unchanged.`,
      );
    } finally {
      setIoBusy(undefined);
      if (boardInputRef.current) boardInputRef.current.value = "";
    }
  }

  function addPage() {
    const token = Date.now().toString(36);
    const pageId = `page-${token}`;
    const name = `Page ${boardRef.current.pages.length + 1}`;
    localPageView.current = { id: pageId, name };
    mutate((draft) => {
      draft.pages.push({ id: pageId, name });
      draft.layers.push({
        id: `layer-${token}`,
        pageId,
        name: "Canvas",
        visible: true,
        locked: false,
      });
    });
    showPage(pageId);
  }

  function addLayer() {
    const token = Date.now().toString(36);
    mutate((draft) =>
      draft.layers.push({
        id: `layer-${token}`,
        pageId: page.id,
        name: `Layer ${layers.length + 1}`,
        visible: true,
        locked: false,
      }),
    );
  }

  function applyTemplate(kind: "concept" | "study" | "retro") {
    const layer = layers.find(
      (candidate) => candidate.visible && !candidate.locked,
    );
    if (!layer || readOnly) return;
    const baseX = viewport.x + (kind === "concept" ? 72 : 180);
    const baseY = viewport.y + (kind === "concept" ? 34 : 120);
    mutate((draft) => {
      const specs =
        kind === "concept"
          ? ([
              ["shape", "Central idea", 400, 210, "#f0ecff", 240, 124],
              ["card", "Evidence", 0, 0, "#ecf7f1", 260, 132],
              ["note", "Key fact", 320, 12, "#fff1c7", 220, 104],
              ["card", "Implications", 680, 0, "#fff3dc", 280, 132],
              ["card", "Examples", 0, 230, "#fbecef", 260, 144],
              ["note", "Remember", 710, 230, "#eaf1ff", 250, 144],
              ["card", "Process", 70, 430, "#eef6ff", 250, 112],
              ["note", "Questions", 365, 430, "#fff1c7", 240, 112],
              ["card", "Connections", 650, 430, "#ecf7f1", 270, 112],
            ] as const)
          : kind === "study"
            ? ([
                ["text", "Study map", 220, 0, "transparent", 320, 80],
                ["card", "What I know", 0, 150, "#ecf7f1", 250, 180],
                ["card", "What to review", 280, 150, "#fff3dc", 250, 180],
                ["card", "Questions", 560, 150, "#f0ecff", 250, 180],
              ] as const)
            : ([
                ["note", "Went well", 0, 100, "#e6f6eb", 250, 180],
                ["note", "Learned", 280, 100, "#fff1c7", 250, 180],
                ["note", "Try next", 560, 100, "#eee9ff", 250, 180],
              ] as const);
      const created = specs.map(
        ([type, label, x, y, fill, width, height], index) => {
          const node = createWhiteboardNode(
            type,
            page.id,
            layer.id,
            snap(baseX + x),
            snap(baseY + y),
            draft.nodes.length + index + 1,
          );
          node.content = { text: label, title: label };
          node.semanticLabel = label;
          node.width = width;
          node.height = height;
          node.style = { ...node.style, fill };
          draft.nodes.push(node);
          return node;
        },
      );
      if (kind === "concept") {
        created.slice(1).forEach((node) =>
          draft.edges.push({
            id: `edge-${uniqueToken()}`,
            pageId: page.id,
            layerId: layer.id,
            from: created[0]!.id,
            to: node.id,
          }),
        );
      }
    });
    setPanel("none");
  }

  function renderCanvas(compact = false) {
    return (
      <div
        ref={compact ? undefined : attachCanvas}
        tabIndex={compact ? undefined : 0}
        className="whiteboard-canvas"
        data-tool={compact ? "present" : tool}
        data-compact={compact || undefined}
        // Escape first lets go of what is held here; only then does it close.
        data-escape-claim={
          !compact &&
          (selectedNodeIds.length > 0 || selectedEdgeId || connectorFrom || tool !== "select")
            ? ""
            : undefined
        }
        data-dots={board.settings?.showGrid === true || undefined}
        data-moving={moving || undefined}
        style={
          {
            ...dotGrid(board.settings?.gridSize ?? 24, viewport.zoom),
            "--board-zoom": viewport.zoom,
            backgroundColor: boardColor(
              page.background ?? board.settings?.canvasColor,
            ),
          } as CSSProperties
        }
        onClick={compact ? undefined : canvasClick}
        // A hand held still on the page while drawing is not asking for a menu.
        onContextMenuCapture={
          compact
            ? undefined
            : (event) => {
                if (!isInkTool(tool) || (event.nativeEvent as PointerEvent).pointerType === "mouse") return;
                event.preventDefault();
                event.stopPropagation();
              }
        }
        onDoubleClick={compact ? undefined : canvasDoubleClick}
        onPointerDownCapture={compact ? undefined : touchDown}
        onPointerMoveCapture={compact ? undefined : touchMove}
        onPointerUpCapture={compact ? undefined : touchUp}
        onPointerCancelCapture={compact ? undefined : touchUp}
        onPointerDown={compact ? undefined : beginCanvasPointer}
        onPointerMove={compact ? undefined : movePointer}
        onPointerUp={compact ? undefined : finishPointer}
        onPointerCancel={compact ? undefined : finishPointer}
        onFocus={compact ? undefined : beginTyping}
        onBlur={compact ? undefined : finishTyping}
        onKeyDown={compact ? undefined : canvasKeyDown}
        onCopy={compact ? undefined : (event) => canvasClipboard(event, "copy")}
        onCut={compact ? undefined : (event) => canvasClipboard(event, "cut")}
        onPaste={compact ? undefined : (event) => canvasClipboard(event, "paste")}
        onPointerLeave={compact ? undefined : () => setEraserRing(undefined)}
        data-dropping={dropping || undefined}
        onDragOver={
          compact || readOnly
            ? undefined
            : (event) => {
                if (!event.dataTransfer.types.includes("Files")) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
                setDropping(true);
              }
        }
        onDragLeave={compact ? undefined : (event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
        }}
        onDrop={
          compact || readOnly
            ? undefined
            : (event) => {
                setDropping(false);
                const files = [...event.dataTransfer.files];
                if (!files.length) return;
                event.preventDefault();
                void insertFiles(files, worldPoint(event.clientX, event.clientY));
              }
        }
      >
        <div ref={compact ? undefined : worldRef} className="whiteboard-world" style={{ transform: worldTransform(viewport) }}>
          <svg className="whiteboard-edges" aria-label="Connectors">
            {renderedEdges.map((edge) => {
              const fromNode = nodeById.get(edge.from);
              const toNode = nodeById.get(edge.to);
              const from = fromNode && { ...fromNode, ...gestureBoxes?.get(fromNode.id) };
              const to = toNode && { ...toNode, ...gestureBoxes?.get(toNode.id) };
              if (
                !from ||
                !to ||
                !layerById.get(from.layerId)?.visible ||
                !layerById.get(to.layerId)?.visible
              )
                return null;
              const index = edgeIndexById.get(edge.id) ?? -1;
              const changed =
                index >= 0 &&
                (pathTouches(aiChangedPaths, `/edges/${index}`) ||
                  pathTouches(aiChangedPaths, `/edges/${edge.id}`));
              // Both ends are read from the live nodes, so a connector follows
              // whatever it is attached to, and the label sits on the midpoint of
              // the line that is actually drawn rather than floating beside it.
              const { x1, y1, x2, y2 } = connectorEnds(from, to);
              const selected = !compact && selectedEdgeId === edge.id;
              const angle = Math.atan2(y2 - y1, x2 - x1);
              return (
                <g
                  key={edge.id}
                  data-ai-region={aiRegionAttr(changed)}
                  data-selected={selected || undefined}
                  {...(index >= 0 ? targetAttrs(`/edges/${index}`) : {})}
                >
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    style={
                      selected
                        ? { stroke: "var(--brand-primary)", strokeWidth: 2.5 }
                        : undefined
                    }
                  />
                  {/* The arrow says which way it reads. */}
                  <path
                    className="whiteboard-edge-arrow"
                    d={`M ${x2} ${y2} L ${x2 - 9 * Math.cos(angle - 0.42)} ${y2 - 9 * Math.sin(angle - 0.42)} L ${x2 - 9 * Math.cos(angle + 0.42)} ${y2 - 9 * Math.sin(angle + 0.42)} Z`}
                    style={
                      selected ? { fill: "var(--brand-primary)" } : undefined
                    }
                  />
                  {edge.label ? (
                    <text x={(x1 + x2) / 2} y={(y1 + y2) / 2}>
                      {edge.label}
                    </text>
                  ) : null}
                  {compact ? null : (
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      // A 1.35px line is not a pointer target. This invisible
                      // twin is what makes a connector selectable at all.
                      style={{
                        stroke: "transparent",
                        strokeWidth: 16,
                        vectorEffect: "non-scaling-stroke",
                        pointerEvents: "stroke",
                        cursor: "pointer",
                      }}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        selectionHandledRef.current = true;
                        setSelectedNodeIds([]);
                        setSelectedEdgeId(edge.id);
                      }}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        if (canEdit) setLabelingEdge(true);
                      }}
                    >
                      <title>
                        {edge.label
                          ? `Connector: ${edge.label}`
                          : `Connector from ${whiteboardNodeText(from) || "object"} to ${whiteboardNodeText(to) || "object"}`}
                      </title>
                    </line>
                  )}
                </g>
              );
            })}
            {guides.x !== undefined || guides.y !== undefined ? (
              <g
                style={{
                  stroke: "var(--brand-primary)",
                  strokeWidth: 1,
                  strokeDasharray: "5 4",
                  opacity: 0.9,
                }}
              >
                {guides.x !== undefined ? (
                  <line
                    x1={guides.x}
                    x2={guides.x}
                    y1={viewport.y}
                    y2={viewport.y + canvasSize.height / viewport.zoom}
                    style={{ stroke: "var(--brand-primary)" }}
                  />
                ) : null}
                {guides.y !== undefined ? (
                  <line
                    y1={guides.y}
                    y2={guides.y}
                    x1={viewport.x}
                    x2={viewport.x + canvasSize.width / viewport.zoom}
                    style={{ stroke: "var(--brand-primary)" }}
                  />
                ) : null}
              </g>
            ) : null}
            {tool === "lasso" ? <path ref={lassoPathRef} className="whiteboard-lasso" vectorEffect="non-scaling-stroke" /> : null}
            {marquee ? (
              <rect
                x={marquee.x}
                y={marquee.y}
                width={marquee.width}
                height={marquee.height}
                vectorEffect="non-scaling-stroke"
                style={{
                  fill: "color-mix(in srgb, var(--brand-primary) 10%, transparent)",
                  stroke: "var(--brand-primary)",
                  strokeWidth: 1,
                  strokeDasharray: "4 3",
                }}
              />
            ) : null}
            {!compact && creating ? (
              tool === "shape" ? (
                <path
                  className="whiteboard-creating"
                  transform={`translate(${creating.x} ${creating.y})`}
                  d={shapePath(shapeChoice, Math.max(1, creating.width), Math.max(1, creating.height))}
                  vectorEffect="non-scaling-stroke"
                />
              ) : (
                <rect
                  className="whiteboard-creating"
                  x={creating.x}
                  y={creating.y}
                  width={creating.width}
                  height={creating.height}
                  rx={tool === "note" ? 3 : 8}
                  vectorEffect="non-scaling-stroke"
                />
              )
            ) : null}
            {!compact && tool === "eraser" && eraserRing ? (
              <circle
                className="whiteboard-eraser-ring"
                data-mode={eraser.mode}
                cx={eraserRing.x}
                cy={eraserRing.y}
                r={eraser.size / Math.max(0.25, viewport.zoom)}
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
          {labelingEdge && selectedEdge && canEdit && !compact ? (() => {
            const from = nodeById.get(selectedEdge.from);
            const to = nodeById.get(selectedEdge.to);
            if (!from || !to) return null;
            return (
              <input
                key={selectedEdge.id}
                className="whiteboard-edge-label-input"
                aria-label="Connector label"
                placeholder="How these connect"
                autoFocus
                defaultValue={selectedEdge.label ?? ""}
                style={(({ x1, y1, x2, y2 }) => ({ left: (x1 + x2) / 2, top: (y1 + y2) / 2 }))(connectorEnds(from, to))}
                onPointerDown={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === "Enter" || event.key === "Escape") {
                    event.preventDefault();
                    if (event.key === "Escape") event.currentTarget.value = selectedEdge.label ?? "";
                    event.currentTarget.blur();
                  }
                }}
                onBlur={(event) => {
                  const label = event.currentTarget.value.trim();
                  if (label !== (selectedEdge.label ?? ""))
                    updateEdge(selectedEdge.id, (edge) => {
                      edge.label = label || undefined;
                    });
                  setLabelingEdge(false);
                }}
              />
            );
          })() : null}
          {renderedNodes.map((node) => {
              const index = nodeIndexById.get(node.id) ?? -1;
              const source =
                node.content &&
                typeof node.content === "object" &&
                !Array.isArray(node.content)
                  ? (node.content as Record<string, unknown>)
                  : {};
              const nodeAiActive =
                index >= 0 &&
                (pathTouches(aiChangedPaths, `/nodes/${index}`) ||
                  pathTouches(aiChangedPaths, `/nodes/${node.id}`));
              return (
                <BoardNodeItem
                  key={node.id}
                  node={node}
                  artifact={
                    typeof source.artifactId === "string"
                      ? artifactMap.get(source.artifactId)
                      : undefined
                  }
                  asset={
                    typeof source.assetId === "string"
                      ? (assetMap.get(source.assetId) ??
                        // Put in by somebody else since this page read the list: shown from its own address.
                        (node.type === "image" && !assetsLoading
                          ? { assetId: source.assetId, status: "active", downloadUrl: `/api/spectra/assets/content?assetId=${encodeURIComponent(source.assetId)}` }
                          : undefined))
                      : undefined
                  }
                  assetsLoading={assetsLoading}
                  selected={
                    !compact &&
                    (selectedIds.has(node.id) ||
                      connectorFrom === node.id)
                  }
                  // A locked layer (a OneNote handout, say) is read here: its words can't be typed over.
                  readOnly={readOnly || compact || Boolean(layerById.get(node.layerId)?.locked)}
                  compact={compact}
                  startEditing={!compact && freshNodeId === node.id}
                  editNonce={editRequest?.id === node.id ? editRequest.nonce : undefined}
                  resizable={!compact && selectedNodeIds.length === 1}
                  handleZoom={node.type === "drawing" && selectedNodeId === node.id ? viewport.zoom : undefined}
                  previewing={committedBoard !== null || gestureBoxes?.has(node.id)}
                  rotatable={node.type !== "group" && node.provenance?.source !== "onenote" && !/^pg_[a-f0-9]{16}$/.test(node.pageId)}
                  onOpenOnenotePage={!compact && node.type === "card" && /^pg_[a-f0-9]{16}$/.test(node.pageId) ? onOpenOnenotePage : undefined}
                  actions={boardNodeActions}
                  aiActive={nodeAiActive}
                  paper={inkOnPaper.get(node.id)}
                  path={index >= 0 ? `/nodes/${index}` : undefined}
                />
              );
            })}
          {groupFrame ? (
            <div
              className="whiteboard-group-frame"
              aria-hidden="true"
              style={{ left: groupFrame.x, top: groupFrame.y, width: groupFrame.width, height: groupFrame.height }}
            >
              {(["nw", "ne", "se", "sw"] as const).map((handle) => (
                <button
                  key={handle}
                  type="button"
                  tabIndex={-1}
                  className="whiteboard-node-handle"
                  data-handle={handle}
                  aria-label={`Resize the selection from the ${HANDLE_NAMES[handle]}`}
                  style={{ cursor: handleCursor(handle, 0) }}
                  onPointerDown={(event) => beginGroupResize(event, handle)}
                  onClick={(event) => event.stopPropagation()}
                />
              ))}
            </div>
          ) : null}
          {!compact && (tool === "pen" || tool === "highlighter") ? (
            <LiveStroke pathRef={livePathRef} tool={tool} color={inkStyle[tool].color} width={inkStyle[tool].width} />
          ) : null}
        </div>
        {!compact && !readOnly && nodes.length === 0 && !creating ? (
          <div className="whiteboard-invite" role="note">
            <p>Write, draw or paste to begin</p>
            <div>
              {([
                ["text", TextCursorInput, "Write", "T"],
                ["pen", PenLine, "Draw", "P"],
                ["note", StickyNote, "Note", "N"],
              ] as const).map(([id, Icon, label, key]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={tool === id}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation();
                    setTool(id);
                    canvasRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <Icon aria-hidden="true" />
                  {label}
                  <kbd>{key}</kbd>
                </button>
              ))}
            </div>
            <small>
              <span className="whiteboard-invite-mouse">Double-click anywhere to type. Pictures and text paste straight in.</span>
              <span className="whiteboard-invite-touch">Move the board with two fingers.</span>
            </small>
          </div>
        ) : null}
        {!compact && oneNoteReadOnly ? (
          <StudioNote artifactId={artifactId} identity="onenote-read-only" role="note" keep="device">
            OneNote has this page as read-only. What you add here stays in Spectra.
          </StudioNote>
        ) : null}
        {!compact && minimap && overviewShown ? (
          <button
            type="button"
            className="whiteboard-minimap"
            data-awake={overviewAwake || undefined}
            aria-label="Board overview"
            title="Click to move the view. Enter fits the whole board."
            style={{
              // The composer floats over the canvas, so a fixed 15px inset put
              // the overview underneath it. The shell publishes its height.
              bottom: "calc(15px + var(--spectra-composer-safe-area, 0px))",
              width: minimap.size.width + 2,
              height: minimap.size.height + 2,
              cursor: "pointer",
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              selectionHandledRef.current = true;
              // Keyboard activation has no coordinates, so Enter fits instead of
              // silently jumping the view to the top-left corner.
              if (event.detail === 0) {
                fitToContent();
                return;
              }
              const bounds = event.currentTarget.getBoundingClientRect();
              const point = minimap.toWorld(
                event.clientX - bounds.left,
                event.clientY - bounds.top,
              );
              frameBox({
                left: point.x,
                top: point.y,
                right: point.x,
                bottom: point.y,
              });
            }}
          >
            {minimap.dots.map((dot) => (
              <i
                key={dot.id}
                style={{
                  left: dot.x,
                  top: dot.y,
                  width: dot.width,
                  height: dot.height,
                  transform: "none",
                  background: dot.selected ? "var(--brand-primary)" : undefined,
                }}
              />
            ))}
            <span
              style={{
                inset: "auto",
                left: minimap.view.x,
                top: minimap.view.y,
                width: minimap.view.width,
                height: minimap.view.height,
              }}
            />
          </button>
        ) : null}
      </div>
    );
  }

  const openPanel = (next: typeof panel) =>
    setPanel(panel === next ? "none" : next);
  const toolBinding = (
    id: Tool,
    icon: LucideIcon,
    label: string,
    tab: string,
    group: string,
    extra: Partial<CommandBinding> = {},
  ): CommandBinding => ({
    id: `tool-${id}`,
    label,
    icon,
    tab,
    group,
    priority: "essential",
    active: tool === id,
    // Looking around is never an edit.
    ...(id === "select" || id === "lasso" || id === "hand" ? {} : { requires: "edit" as const, disabled: !canEdit }),
    hint: Object.entries(TOOL_KEYS).find(([, value]) => value === id)?.[0].toUpperCase(),
    onSelect: () => setTool(id),
    ...extra,
  });
  const pickedShape = selectedNode?.type === "shape" ? shapeKind(objectRecord(selectedNode.content).shape) : undefined;
  const editingSelection = canEdit && selectedNodes.length > 0 && selectedNodes.every((node) => !node.locked);
  /**
   * Every board control, declared once, each on the tab it belongs to:
   * General holds the tools a board is built with, Insert what comes from
   * elsewhere, Draw the pens' colours and sizes, View how the board is seen,
   * and Object answers whatever is picked.
   */
  const boardActions: CommandBinding[] = [
    {
      id: "undo",
      label: "Undo",
      icon: Undo2,
      priority: "essential",
      requires: "edit",
      disabled: !canEdit || !undo.length,
      hint: "Ctrl+Z",
      onSelect: undoAction,
    },
    {
      id: "redo",
      label: "Redo",
      icon: Redo2,
      priority: "essential",
      requires: "edit",
      disabled: !canEdit || !redo.length,
      hint: "Ctrl+Shift+Z",
      onSelect: redoAction,
    },
    // General
    toolBinding("select", MousePointer2, "Select", "General", "Pointer"),
    toolBinding("lasso", LassoSelect, "Lasso", "General", "Pointer"),
    toolBinding("hand", Hand, "Pan", "General", "Pointer"),
    toolBinding("note", StickyNote, "Note", "General", "Create"),
    toolBinding("text", TextCursorInput, "Text", "General", "Create"),
    toolBinding("shape", SHAPE_ICONS[shapeChoice], "Shape", "General", "Create", {
      control: {
        kind: "menu",
        value: shapeChoice,
        options: SHAPE_KINDS.map((kind) => ({ value: kind, label: SHAPE_NAMES[kind], icon: SHAPE_ICONS[kind] })),
      },
      onSelect: (value) => {
        if (typeof value === "string" && (SHAPE_KINDS as readonly string[]).includes(value)) setShapeChoice(value as ShapeKind);
        setTool("shape");
      },
    }),
    toolBinding("connector", CircleDot, "Connector", "General", "Create"),
    toolBinding("pen", PenLine, "Pen", "General", "Ink"),
    toolBinding("highlighter", Highlighter, "Highlighter", "General", "Ink"),
    toolBinding("eraser", Eraser, "Eraser", "General", "Ink"),
    ...(contract.surface === "full"
      ? [
          {
            id: "pages",
            label: pageRailCollapsed ? "Show pages" : "Hide pages",
            icon: PanelLeft,
            tab: "General",
            group: "Pages",
            priority: "essential" as const,
            active: !pageRailCollapsed,
            onSelect: () => setPageRailCollapsed((collapsed) => !collapsed),
          },
        ]
      : []),
    // Insert
    {
      id: "add-image",
      label: uploadingImage ? "Adding" : "Picture",
      icon: uploadingImage ? Upload : ImagePlus,
      tab: "Insert",
      group: "Media",
      priority: "essential",
      requires: "edit",
      disabled: !canEdit || uploadingImage,
      hint: "Or paste or drop a picture on the board",
      onSelect: () => imageInputRef.current?.click(),
    },
    {
      id: "add-file",
      label: "File",
      icon: Paperclip,
      tab: "Insert",
      group: "Media",
      priority: "essential",
      requires: "edit",
      disabled: !canEdit || uploadingImage,
      hint: "A PDF, document or other file, as a card that opens it",
      onSelect: () => fileInputRef.current?.click(),
    },
    ...BOARD_OBJECTS.map(([id, icon, label]) => toolBinding(id, icon, label, "Insert", "Objects")),
    // Chosen before it stands there, in the picker every page uses.
    toolBinding("embed", Link2, "Artifact", "Insert", "Objects", { active: false, onSelect: () => void spectraBus.command("reference.add", { hostWorkId: artifactId }) }),
    {
      id: "panel-templates",
      label: "Templates",
      icon: LayoutTemplate,
      tab: "Insert",
      group: "Board",
      priority: "secondary",
      requires: "edit",
      active: panel === "templates",
      disabled: !canEdit,
      onSelect: () => openPanel("templates"),
    },
    {
      id: "import",
      label: "Import board",
      icon: FileUp,
      tab: "Insert",
      group: "Board",
      priority: "advanced",
      requires: "edit",
      disabled: !canEdit,
      onSelect: () => boardInputRef.current?.click(),
    },
    // Draw
    {
      id: "pen-color",
      label: "Pen colour",
      icon: PenLine,
      tab: "Draw",
      group: "Pen",
      requires: "edit",
      disabled: !canEdit,
      control: { kind: "color", value: inkStyle.pen.color, swatches: PEN_COLORS },
      onSelect: (value) => {
        if (typeof value !== "string") return;
        setInkStyle((all) => ({ ...all, pen: { ...all.pen, color: value } }));
        setTool("pen");
      },
    },
    {
      id: "pen-width",
      label: "Pen size",
      tab: "Draw",
      group: "Pen",
      requires: "edit",
      disabled: !canEdit,
      control: { kind: "numeric", value: inkStyle.pen.width, ...INK_RANGE.pen, suffix: "px", presets: PEN_WIDTHS.pen },
      onSelect: (value) => {
        const width = Number(value);
        if (!Number.isFinite(width)) return;
        setInkStyle((all) => ({ ...all, pen: { ...all.pen, width: clampTo(width, INK_RANGE.pen) } }));
        setTool("pen");
      },
    },
    {
      id: "highlighter-color",
      label: "Highlighter colour",
      icon: Highlighter,
      tab: "Draw",
      group: "Highlighter",
      requires: "edit",
      disabled: !canEdit,
      control: { kind: "color", value: inkStyle.highlighter.color, swatches: HIGHLIGHTER_COLORS },
      onSelect: (value) => {
        if (typeof value !== "string") return;
        setInkStyle((all) => ({ ...all, highlighter: { ...all.highlighter, color: value } }));
        setTool("highlighter");
      },
    },
    {
      id: "highlighter-width",
      label: "Highlighter size",
      tab: "Draw",
      group: "Highlighter",
      requires: "edit",
      disabled: !canEdit,
      control: { kind: "numeric", value: inkStyle.highlighter.width, ...INK_RANGE.highlighter, suffix: "px", presets: PEN_WIDTHS.highlighter },
      onSelect: (value) => {
        const width = Number(value);
        if (!Number.isFinite(width)) return;
        setInkStyle((all) => ({ ...all, highlighter: { ...all.highlighter, width: clampTo(width, INK_RANGE.highlighter) } }));
        setTool("highlighter");
      },
    },
    // The eraser's own settings, so they are never mistaken for the pen's.
    ...(tool === "eraser" ? ([
    {
      id: "eraser-mode",
      label: "Rubs out",
      tab: "Draw",
      group: "Eraser",
      requires: "edit",
      disabled: !canEdit,
      control: {
        kind: "segmented",
        value: eraser.mode,
        options: [
          { value: "stroke", label: "Whole strokes", hint: "Rubs out every stroke it touches, whole" },
          { value: "area", label: "Only under it", hint: "Rubs out just the ink it passes over" },
        ],
      },
      onSelect: (value) => {
        if (value !== "stroke" && value !== "area") return;
        setEraser((current) => ({ ...current, mode: value }));
      },
    },
    {
      id: "eraser-size",
      label: "Eraser size",
      tab: "Draw",
      group: "Eraser",
      requires: "edit",
      disabled: !canEdit,
      control: { kind: "numeric", value: eraser.size, ...ERASER_RANGE, suffix: "px", presets: [4, 8, 16, 32] },
      onSelect: (value) => {
        const size = Number(value);
        if (!Number.isFinite(size)) return;
        setEraser((current) => ({ ...current, size: clampTo(size, ERASER_RANGE) }));
      },
    },
    ] satisfies CommandBinding[]) : []),
    // View
    {
      id: "zoom-out",
      label: "Zoom out",
      icon: ZoomOut,
      tab: "View",
      group: "Zoom",
      priority: "essential",
      hint: "Minus",
      onSelect: () => setZoom(viewport.zoom / 1.2),
    },
    {
      id: "zoom-in",
      label: "Zoom in",
      icon: ZoomIn,
      tab: "View",
      group: "Zoom",
      priority: "essential",
      hint: "Plus",
      onSelect: () => setZoom(viewport.zoom * 1.2),
    },
    {
      id: "fit",
      label: "Fit to content",
      icon: Scan,
      tab: "View",
      group: "Zoom",
      priority: "essential",
      disabled: !nodes.length,
      hint: "0",
      onSelect: fitToContent,
    },
    {
      id: "dots",
      label: "Dots",
      icon: Grid3X3,
      tab: "View",
      group: "Grid",
      requires: "edit",
      active: board.settings?.showGrid === true,
      disabled: !canEdit,
      hint: "Shows the board's grid as dots",
      onSelect: () =>
        mutate((draft) => {
          draft.settings = {
            ...draft.settings,
            showGrid: draft.settings?.showGrid !== true,
          };
        }),
    },
    {
      id: "snap",
      label: "Snap to grid",
      icon: Magnet,
      tab: "View",
      group: "Grid",
      requires: "edit",
      active: snapToGrid,
      disabled: !canEdit,
      hint: "Aligns moves and resizes to the board grid",
      onSelect: () =>
        mutate((draft) => {
          draft.settings = { ...draft.settings, snapToGrid: !snapToGrid };
        }),
    },
    {
      id: "overview-map",
      label: "Overview map",
      icon: MapIcon,
      tab: "View",
      group: "Grid",
      active: overviewShown,
      hint: "The small map of the board in the corner",
      onSelect: toggleOverview,
    },
    ...BOARD_PANELS.filter(([id]) => id !== "templates").map(([id, icon, label, needsEdit]) => ({
      id: `panel-${id}`,
      label,
      icon,
      tab: "View",
      group: "Panels",
      priority: "secondary" as const,
      active: panel === id,
      ...(needsEdit
        ? { requires: "edit" as const, disabled: !canEdit }
        : undefined),
      onSelect: () => openPanel(id),
    })),
    {
      id: "present",
      label: "Present board",
      icon: Presentation,
      tab: "View",
      group: "Present",
      priority: "secondary",
      // A viewing activity with an obvious exit, not a peer mode (D2). The bar
      // removes it outright for anyone without the capability.
      requires: "present",
      keepLabel: true,
      onSelect: () => setPresenting(canPresent),
    },
    ...BOARD_EXPORTS.map(([format, icon, label]) => ({
      id: `export-${format}`,
      label,
      icon,
      tab: "View",
      group: "Export",
      priority: "advanced" as const,
      disabled: Boolean(ioBusy),
      onSelect: () => void exportBoard(format),
    })),
    // Object: whatever is picked.
    {
      id: "edge-label",
      label: selectedEdge?.label ? "Edit label" : "Add label",
      icon: TextCursorInput,
      contextualTab: "Object",
      group: "Connector",
      requires: "edit",
      active: labelingEdge,
      disabled: !canEdit || !selectedEdge,
      hint: "Double-click the line",
      onSelect: () => setLabelingEdge(true),
    },
    {
      id: "edge-reverse",
      label: "Reverse",
      icon: Repeat2,
      contextualTab: "Object",
      group: "Connector",
      requires: "edit",
      disabled: !canEdit || !selectedEdge,
      hint: "Points the arrow the other way",
      onSelect: () => {
        if (!selectedEdge) return;
        updateEdge(selectedEdge.id, (edge) => {
          const from = edge.from;
          edge.from = edge.to;
          edge.to = from;
        });
      },
    },
    {
      id: "duplicate",
      label: "Duplicate",
      icon: Copy,
      contextualTab: "Object",
      group: "Edit",
      requires: "edit",
      disabled: !canEdit || !selectedNodeIds.length,
      hint: "Ctrl+D",
      onSelect: duplicateSelected,
    },
    {
      id: "delete",
      label: "Delete",
      icon: Trash2,
      contextualTab: "Object",
      group: "Edit",
      requires: "edit",
      disabled: !canEdit || (!selectedNodeIds.length && !selectedEdgeId),
      hint: "Delete",
      onSelect: () => void deleteSelected(),
    },
    {
      id: "bring-front",
      label: "Bring to front",
      icon: ArrowUpToLine,
      contextualTab: "Object",
      group: "Order",
      requires: "edit",
      disabled: !editingSelection,
      onSelect: () => restack("front"),
    },
    {
      id: "send-back",
      label: "Send to back",
      icon: ArrowDownToLine,
      contextualTab: "Object",
      group: "Order",
      requires: "edit",
      disabled: !editingSelection,
      onSelect: () => restack("back"),
    },
    ...([
      ["left", AlignLeft, "Align left"],
      ["center", AlignCenter, "Align centres"],
      ["right", AlignRight, "Align right"],
    ] as const).map(([mode, icon, label]) => ({
      id: `align-${mode}`,
      label,
      icon,
      contextualTab: "Object",
      group: "Arrange",
      requires: "edit" as const,
      priority: "secondary" as const,
      disabled: !canEdit || selectedNodeIds.length < 2,
      onSelect: () => alignSelected(mode),
    })),
    {
      id: "distribute",
      label: "Distribute",
      icon: BoxSelect,
      contextualTab: "Object",
      group: "Arrange",
      requires: "edit",
      priority: "secondary",
      disabled: !canEdit || selectedNodeIds.length < 3,
      hint: "Spaces three or more objects evenly across",
      onSelect: distributeSelected,
    },
    {
      id: "group",
      label: "Group",
      icon: Group,
      contextualTab: "Object",
      group: "Arrange",
      requires: "edit",
      disabled: !canEdit || selectedNodeIds.length < 2,
      hint: "Ctrl+G",
      onSelect: groupSelected,
    },
    {
      id: "ungroup",
      label: "Ungroup",
      icon: Ungroup,
      contextualTab: "Object",
      group: "Arrange",
      requires: "edit",
      disabled: !canEdit || selectedNode?.type !== "group",
      hint: "Ctrl+Shift+G",
      onSelect: ungroupSelected,
    },
    {
      id: "lock",
      label: selectedNodes.length && selectedNodes.every((node) => node.locked) ? "Unlock" : "Lock",
      icon: selectedNodes.length && selectedNodes.every((node) => node.locked) ? Unlock : Lock,
      contextualTab: "Object",
      group: "Lock",
      requires: "edit",
      active: Boolean(selectedNodes.length && selectedNodes.every((node) => node.locked)),
      disabled: !canEdit || !selectedNodes.length,
      onSelect: () => {
        const lock = !selectedNodes.every((node) => node.locked);
        const ids = new Set(selectedNodeIds);
        mutate((draft) => {
          for (const node of draft.nodes) if (ids.has(node.id)) node.locked = lock;
        });
      },
    },
    {
      id: "shape-kind",
      label: pickedShape ? SHAPE_NAMES[pickedShape] : "Shape",
      icon: pickedShape ? SHAPE_ICONS[pickedShape] : Shapes,
      contextualTab: "Object",
      group: "Style",
      requires: "edit",
      disabled: !editingSelection || !pickedShape,
      control: {
        kind: "menu",
        value: pickedShape,
        options: SHAPE_KINDS.map((kind) => ({ value: kind, label: SHAPE_NAMES[kind], icon: SHAPE_ICONS[kind] })),
      },
      onSelect: (value) => {
        if (typeof value !== "string" || !(SHAPE_KINDS as readonly string[]).includes(value)) return;
        const kind = value as ShapeKind;
        setShapeChoice(kind);
        const ids = new Set(selectedNodeIds);
        mutate((draft) => {
          for (const node of draft.nodes) {
            if (!ids.has(node.id) || node.type !== "shape" || node.locked) continue;
            const previous = shapeKind(objectRecord(node.content).shape);
            node.content = { ...objectRecord(node.content), shape: kind };
            if (!node.semanticLabel || node.semanticLabel === SHAPE_NAMES[previous]) node.semanticLabel = SHAPE_NAMES[kind];
          }
        });
      },
    },
    {
      id: "fill",
      label: "Fill",
      icon: PaintBucket,
      contextualTab: "Object",
      group: "Style",
      requires: "edit",
      disabled: !editingSelection || !selectedNodes.some((node) => FILLABLE.has(node.type)),
      control: {
        kind: "color",
        value: selectedNode ? String(styleValue(selectedNode, "fill", "")) || undefined : undefined,
        swatches: FILL_SWATCHES,
      },
      onSelect: (value) => {
        if (typeof value !== "string") return;
        const ids = new Set(selectedNodeIds);
        mutate((draft) => {
          for (const node of draft.nodes)
            if (ids.has(node.id) && FILLABLE.has(node.type) && !node.locked) node.style = { ...node.style, fill: value };
        });
      },
    },
    {
      id: "border",
      label: "Border",
      icon: Square,
      contextualTab: "Object",
      group: "Style",
      requires: "edit",
      priority: "secondary",
      disabled: !editingSelection || !selectedNodes.some((node) => FILLABLE.has(node.type)),
      control: {
        kind: "color",
        value: selectedNode ? String(styleValue(selectedNode, "stroke", "")) || undefined : undefined,
        swatches: FILL_SWATCHES,
        clearLabel: "No border",
      },
      onSelect: (value) => {
        if (typeof value !== "string" && value !== undefined && value !== null) return;
        const ids = new Set(selectedNodeIds);
        mutate((draft) => {
          for (const node of draft.nodes) {
            if (!ids.has(node.id) || !FILLABLE.has(node.type) || node.locked) continue;
            const style = { ...node.style };
            if (typeof value === "string" && value) style.stroke = value;
            else delete style.stroke;
            node.style = style;
          }
        });
      },
    },
    {
      id: "layer",
      label: "Layer",
      icon: Layers3,
      contextualTab: "Object",
      group: "Layer",
      requires: "edit",
      priority: "secondary",
      disabled: !canEdit || (!selectedNodes.length && !selectedEdge),
      control: {
        kind: "select",
        value: selectedEdge?.layerId ?? selectedNode?.layerId,
        options: layers.map((layer) => ({ value: layer.id, label: layer.name })),
      },
      onSelect: (value) => {
        if (typeof value !== "string" || !layers.some((layer) => layer.id === value)) return;
        if (selectedEdge && !selectedNodes.length) {
          updateEdge(selectedEdge.id, (edge) => {
            edge.layerId = value;
          });
          return;
        }
        const ids = new Set(selectedNodeIds);
        mutate((draft) => {
          for (const node of draft.nodes) if (ids.has(node.id) && !node.locked) node.layerId = value;
        });
      },
    },
    {
      id: "embed-source",
      label: "Shows",
      icon: Link2,
      contextualTab: "Object",
      group: "Embed",
      requires: "edit",
      priority: "essential",
      disabled: !canEdit || linkingEmbed,
      control: {
        kind: "select",
        value: (() => {
          const content = (selectedNode?.content ?? {}) as Record<string, unknown>;
          return String(content.sourceArtifactId ?? content.artifactId ?? "") || "none";
        })(),
        options: [
          { value: "none", label: "Nothing yet" },
          ...artifacts
            .filter((artifact) => artifact._id !== artifactId && artifact.status === "active")
            .map((artifact) => ({ value: String(artifact._id), label: artifact.title })),
        ],
      },
      onSelect: (value) => {
        if (typeof value === "string") void linkSelectedEmbed(value);
      },
    },
  ];
  // The Object tab offers what applies to what is picked: lining up needs two,
  // spacing three, ungrouping a group, and the style controls their kind.
  const notApplicable = new Set<string>([
    ...(selectedNodeIds.length < 2 ? ["align-left", "align-center", "align-right", "group"] : []),
    ...(selectedNodeIds.length < 3 ? ["distribute"] : []),
    ...(selectedNode?.type === "group" ? [] : ["ungroup"]),
    ...(pickedShape ? [] : ["shape-kind"]),
    ...(selectedNodes.some((node) => FILLABLE.has(node.type)) ? [] : ["fill", "border"]),
    ...(selectedEdge && !selectedNodes.length ? [] : ["edge-label", "edge-reverse"]),
    ...(selectedEdge && !selectedNodes.length ? ["duplicate", "bring-front", "send-back", "lock"] : []),
    // Layers are a choice only once a page has more than one.
    ...(layers.length > 1 ? [] : ["layer"]),
    ...(selectedNode?.type === "embed" && selectedNodeIds.length === 1 ? [] : ["embed-source"]),
  ]);
  const shownBoardActions = boardActions.filter((action) => !notApplicable.has(action.id));

  /** Moves the picked objects above or below everything else on their page. */
  function restack(to: "front" | "back") {
    const ids = new Set(selectedNodeIds);
    mutate((draft) => {
      const others = draft.nodes.filter((node) => node.pageId === page.id && !ids.has(node.id));
      const picked = draft.nodes.filter((node) => ids.has(node.id)).sort((a, b) => a.zIndex - b.zIndex);
      if (!picked.length) return;
      const edge = others.length
        ? to === "front"
          ? Math.max(...others.map((node) => node.zIndex)) + 1
          : Math.min(...others.map((node) => node.zIndex)) - picked.length
        : 0;
      picked.forEach((node, index) => {
        node.zIndex = edge + index;
      });
    });
  }

  /** The pencil case: which pen, its colour and its width, over the board while one is in hand. */
  function renderInkTray(current: InkTool | "eraser") {
    const style = current === "eraser" ? undefined : inkStyle[current];
    const colors: readonly string[] = current === "highlighter" ? HIGHLIGHTER_COLORS : PEN_COLORS;
    const ownInk = Boolean(style && !colors.includes(style.color));
    const setStyle = (change: Partial<{ color: string; width: number }>) => {
      if (current === "eraser") return;
      setInkStyle((all) => ({ ...all, [current]: { ...all[current], ...change } }));
    };
    return (
      <div className="whiteboard-ink-tray" role="toolbar" aria-label="Ink">
        <div className="whiteboard-ink-tools">
          {INK_TRAY_TOOLS.map(([id, Icon, label]) => (
            <button key={id} type="button" aria-label={label} title={label} aria-pressed={current === id} onClick={() => setTool(id)}>
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
        {style ? (
          <>
            <div className="whiteboard-ink-colors">
              {colors.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={INK_COLOR_NAMES[color] ?? color}
                  title={INK_COLOR_NAMES[color] ?? color}
                  aria-pressed={style.color === color}
                  style={{ "--ink": color } as CSSProperties}
                  data-dark-ink={tool === "pen" && isDarkInk(color) ? "" : undefined}
                  onClick={() => setStyle({ color })}
                />
              ))}
              <ColorField
                value={style.color}
                swatches={current === "highlighter" ? HIGHLIGHTER_COLORS : PEN_COLORS}
                names={INK_COLOR_NAMES}
                label="Your own colour"
                className="whiteboard-ink-own"
                onPick={(color) => setStyle({ color })}
              >
                <span
                  aria-hidden="true"
                  data-chosen={ownInk ? "" : undefined}
                  style={ownInk ? ({ "--ink": style.color } as CSSProperties) : undefined}
                />
              </ColorField>
            </div>
            <label className="whiteboard-ink-size">
              <span className="whiteboard-ink-preview" aria-hidden="true">
                <i
                  style={{
                    width: Math.max(2, Math.min(28, style.width * Math.max(0.6, viewport.zoom))),
                    height: Math.max(2, Math.min(28, style.width * Math.max(0.6, viewport.zoom))),
                    background: style.color,
                    opacity: current === "highlighter" ? HIGHLIGHTER_OPACITY + 0.2 : 1,
                  }}
                />
              </span>
              <input
                type="range"
                aria-label={current === "highlighter" ? "Highlighter size" : "Pen size"}
                {...INK_RANGE[current === "highlighter" ? "highlighter" : "pen"]}
                value={style.width}
                onChange={(event) => setStyle({ width: Number(event.target.value) })}
              />
              <output>{style.width}</output>
            </label>
          </>
        ) : (
          <>
            <div className="whiteboard-ink-modes" role="radiogroup" aria-label="Eraser">
              {(
                [
                  ["stroke", "Whole strokes", "Rubs out every stroke it touches, whole"],
                  ["area", "Only under it", "Rubs out just the ink it passes over"],
                ] as const
              ).map(([mode, label, hint]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={eraser.mode === mode}
                  title={hint}
                  onClick={() => setEraser((current) => ({ ...current, mode }))}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="whiteboard-ink-size">
              <span className="whiteboard-ink-preview" aria-hidden="true">
                <i data-eraser="" style={{ width: Math.min(28, eraser.size), height: Math.min(28, eraser.size) }} />
              </span>
              <input
                type="range"
                aria-label="Eraser size"
                {...ERASER_RANGE}
                value={eraser.size}
                onChange={(event) => setEraser((current) => ({ ...current, size: Number(event.target.value) }))}
              />
              <output>{eraser.size}</output>
            </label>
          </>
        )}
      </div>
    );
  }

  return (
    <BoardArtifactContext.Provider value={artifactId}>
    <section className="whiteboard-studio">
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        multiple
        hidden
        onChange={(event) => void insertFiles([...(event.target.files ?? [])])}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept={SAFE_INTAKE_MEDIA_TYPES.filter((type) => !type.startsWith("font/") && type !== "application/font-woff").join(",")}
        multiple
        hidden
        onChange={(event) => void insertFiles([...(event.target.files ?? [])])}
      />
      <input
        ref={boardInputRef}
        type="file"
        accept=".spectra-board.json,.json,.csv,.svg,.pdf,application/json,text/csv,image/svg+xml,application/pdf"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void importBoard(file);
        }}
      />
      <ArtifactWorkbar
        label="Board tools"
        selectionContext={selectedNodeIds.length || selectedEdgeId ? "Object" : undefined}
        // CANON D2/D3: a board has no genuine peer views. Edit and View were a
        // permission printed as a tab pair, which is exactly what D1 forbids.
        modes={[]}
        selector={
          <WorkbarItemSelector
            ariaLabel="Page"
            itemNoun="page"
            value={page.id}
            onChange={showPage}
            items={board.pages.map((candidate) => ({
              value: candidate.id,
              label: candidate.name,
            }))}
          />
        }
        context={undefined}
        className="shrink-0"
        actions={projectBindingsFromIr("whiteboard", shownBoardActions)}
        trailing={
          <span className="spectra-workbar-count" title="Zoom level">
            {Math.round(viewport.zoom * 100)}%
          </span>
        }
      />

      {assetError ? (
        <div className="whiteboard-asset-error" role="status">
          {assetError}
          <button type="button" onClick={() => setAssetError(undefined)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}
      {ioBusy ? (
        <div
          className="whiteboard-asset-error whiteboard-io-progress"
          role="status"
        >
          <Upload className="h-3.5 w-3.5 animate-pulse" />
          {ioBusy}
        </div>
      ) : null}
      {ioNotice ? (
        <div className="whiteboard-asset-error" role="status">
          {ioNotice}
          <button type="button" onClick={() => setIoNotice(undefined)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      <div className="whiteboard-shell">
        {contract.surface === "full" ? (
          <StudioItemRail
            label="Pages"
            count={board.pages.length}
            collapsed={pageRailCollapsed}
            onToggleCollapsed={() =>
              setPageRailCollapsed((collapsed) => !collapsed)
            }
            items={pageRailItems.map((item) => ({ ...item, active: item.id === page.id }))}
            onSelect={showPage}
            onAdd={readOnly ? undefined : addPage}
            addLabel="Add page"
            canEdit={!readOnly}
          />
        ) : null}
        {panel !== "none" &&
        !(contract.surface === "full" && panel === "layers") ? (
          <StudioToolPane
            id="board-tool"
            title={
              panel === "layers"
                ? "Pages and layers"
                : panel === "outline"
                  ? "Accessible outline"
                  : panel === "search"
                    ? "Find on board"
                    : "Templates"
            }
            onClose={() => setPanel("none")}
          >
            <div className="whiteboard-panel" data-in-pane>
            {panel === "search" ? (
              <>
                <input
                  autoFocus
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Find text or labels"
                />
                {nodes
                  .filter((node) =>
                    `${whiteboardNodeText(node)} ${node.semanticLabel ?? ""}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map((node) => (
                    <button
                      key={node.id}
                      type="button"
                      data-active={node.id === selectedNodeId || undefined}
                      onClick={() => revealNode(node)}
                    >
                      <strong>
                        {whiteboardNodeText(node) ||
                          node.semanticLabel ||
                          NODE_NOUNS[node.type]}
                      </strong>
                      <small>{NODE_NOUNS[node.type]}</small>
                    </button>
                  ))}
              </>
            ) : panel === "layers" ? (
              <>
                <div className="whiteboard-page-list">
                  {board.pages.map((candidate) => (
                    <button
                      key={candidate.id}
                      type="button"
                      data-active={candidate.id === page.id || undefined}
                      onClick={() => showPage(candidate.id)}
                    >
                      <strong>{candidate.name}</strong>
                      <small>
                        {
                          board.nodes.filter(
                            (node) => node.pageId === candidate.id,
                          ).length
                        }{" "}
                        objects
                      </small>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="whiteboard-panel-add"
                  disabled={readOnly}
                  onClick={addPage}
                >
                  <Plus className="h-3.5 w-3.5" /> Add page
                </button>
                <div className="whiteboard-layer-list">
                  {layers.map((layer) => (
                    <div key={layer.id}>
                      <span>
                        <strong>{layer.name}</strong>
                        <small>{layer.locked ? "Locked" : "Editable"}</small>
                      </span>
                      <button
                        type="button"
                        title={layer.visible ? "Hide layer" : "Show layer"}
                        disabled={readOnly}
                        onClick={() =>
                          mutate((draft) => {
                            const found = draft.layers.find(
                              (candidate) => candidate.id === layer.id,
                            );
                            if (found) found.visible = !found.visible;
                          })
                        }
                      >
                        {layer.visible ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        title={layer.locked ? "Unlock layer" : "Lock layer"}
                        disabled={readOnly}
                        onClick={() =>
                          mutate((draft) => {
                            const found = draft.layers.find(
                              (candidate) => candidate.id === layer.id,
                            );
                            if (found) found.locked = !found.locked;
                          })
                        }
                      >
                        {layer.locked ? (
                          <Lock className="h-3.5 w-3.5" />
                        ) : (
                          <Unlock className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="whiteboard-panel-add"
                  disabled={readOnly}
                  onClick={addLayer}
                >
                  <Plus className="h-3.5 w-3.5" /> Add layer
                </button>
              </>
            ) : panel === "templates" ? (
              <div className="whiteboard-template-list">
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => applyTemplate("concept")}
                >
                  <i data-template="concept" />
                  <span>
                    <strong>Concept map</strong>
                    <small>Central idea with connected evidence</small>
                  </span>
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => applyTemplate("study")}
                >
                  <i data-template="study" />
                  <span>
                    <strong>Study map</strong>
                    <small>Knowledge, review, and open questions</small>
                  </span>
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => applyTemplate("retro")}
                >
                  <i data-template="retro" />
                  <span>
                    <strong>Reflection</strong>
                    <small>What worked, learning, and next step</small>
                  </span>
                </button>
              </div>
            ) : (
              <>
                {outlineNodes.map((node, index) => {
                  const connections = board.edges.filter(
                    (edge) => edge.from === node.id || edge.to === node.id,
                  ).length;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      data-active={node.id === selectedNodeId || undefined}
                      onClick={() => revealNode(node)}
                    >
                      <strong>
                        {index + 1}.{" "}
                        {node.semanticLabel ||
                          whiteboardNodeText(node) ||
                          NODE_NOUNS[node.type]}
                      </strong>
                      {/* Honest metadata only: what it is, how many connectors
                          reach it, and whether it can be moved. */}
                      <small>
                        {NODE_NOUNS[node.type]}
                        {connections
                          ? ` · ${connections} connector${connections === 1 ? "" : "s"}`
                          : ""}
                        {node.locked ? " · locked" : ""}
                      </small>
                    </button>
                  );
                })}
                {edges.map((edge) => {
                  const from = nodeById.get(edge.from);
                  const to = nodeById.get(edge.to);
                  if (!from || !to) return null;
                  return (
                    <button
                      key={edge.id}
                      type="button"
                      data-active={edge.id === selectedEdgeId || undefined}
                      onClick={() => revealEdge(edge)}
                    >
                      <strong>{edge.label || "Connector"}</strong>
                      <small>
                        {whiteboardNodeText(from) ||
                          from.semanticLabel ||
                          NODE_NOUNS[from.type]}{" "}
                        to{" "}
                        {whiteboardNodeText(to) ||
                          to.semanticLabel ||
                          NODE_NOUNS[to.type]}
                      </small>
                    </button>
                  );
                })}
                {!outlineNodes.length ? (
                  <p className="px-3 py-2 text-caption text-[var(--text-secondary)]">
                    This page has nothing on it yet.
                  </p>
                ) : null}
              </>
            )}
            </div>
          </StudioToolPane>
        ) : null}

        <main>
          {renderCanvas()}
          {!readOnly && isInkTool(tool) ? renderInkTray(tool) : null}
        </main>
      </div>

      {presenting && canPresent
        ? // The studio root is now a container query context, which makes it the
          // containing block for `position: fixed` descendants: an in-tree
          // presenter would be trapped inside the pane instead of covering the
          // window. Present is a full-window activity, so it renders to the body.
          createPortal(
            <div
              ref={presenterRef}
              tabIndex={-1}
              className="whiteboard-presenter"
              role="dialog"
              aria-modal="true"
              aria-label="Whiteboard presentation"
            >
              <IslandMark kind="inert" />
              <div className="whiteboard-presenter-bar">
                <strong>{page.name}</strong>
                <button type="button" onClick={() => setPresenting(false)}>
                  <X className="h-5 w-5" /> Exit presentation
                </button>
              </div>
              {renderCanvas(true)}
            </div>,
            layerRoot(),
          )
        : null}
    </section>
    </BoardArtifactContext.Provider>
  );
}
