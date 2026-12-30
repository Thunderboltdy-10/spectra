"use client";

import dynamic from "next/dynamic";
import type { ResizeHandle } from "../presentation/arrange";
import { arrowHead, lineBody, lineCourse, lineLook, type LineLook } from "../presentation/lines";
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ImageIcon, Play } from "@/components/icons/glyph-icons";
import {
  presentationObjectParagraphs,
  presentationObjectText,
  type PresentationContent,
  type PresentationObject,
  type PresentationParagraph,
  type PresentationSlide,
  type PresentationTableCell,
} from "../presentation/model";
import { cellParagraphs, emptyCellLook, type CellLook, type TableCellAt } from "../presentation/table";
import { presentationFontFamily } from "../presentation/io";
import { linkedChartValues } from "../presentation/linked-chart";
import { pptxNativeMediaUrl } from "../lenses/office-content";
import { slideChart } from "../lenses/pptx-authored";
import type { PptxNativeLook, PptxTableLook } from "../lenses/pptx-lens";
import { richContentFromSlideParagraphs } from "../rich-content";
import { targetAttrs } from "../collaboration/target-attributes";
import type { SpectraArtifact, SpectraArtifactAsset } from "../data/api";
import { aiRegionAttr, pathTouches } from "./ai-region-path";
import { SpectraRichContent } from "./spectra-rich-content";
import type { SlideChartLook } from "../lenses/chart-svg";
import { SlideChart } from "./slide-chart";
import type { Editor } from "@tiptap/react";
import { SlideTextField } from "./slide-text-field";
import { SlideDiagram } from "./presentation-slide-diagram";
import { PaperEmbedSlot } from "../files/paper-stage";
import { slideEmbedId } from "../files/slide-embeds";
import type { EmbedLife } from "./embed-in-box";

const EmbedInBox = dynamic(() => import("./embed-in-box"), { ssr: false });

/**
 * One slide drawn at the deck's own scale. The studio writes on it; the rail,
 * the presenter and the file viewer only show it, so every handler is
 * optional and a slide with none is a picture of itself.
 */

function nativePptxImageAsset(
  source: Record<string, unknown>,
  binding: PresentationContent["nativeBinding"],
): SpectraArtifactAsset | undefined {
  // A pending replacement should preview its new durable bytes. After native
  // readback, matching hashes make the embedded image authoritative again.
  if (typeof source.assetId === "string" && source.sha256 !== source.nativeMediaSha256) return undefined;
  const partName =
    typeof source.nativeMediaPart === "string" ? source.nativeMediaPart : "";
  const downloadUrl = pptxNativeMediaUrl(binding, partName);
  if (!downloadUrl) return undefined;
  return {
    assetId: partName,
    status: "active",
    downloadUrl,
    mediaType:
      typeof source.nativeMediaType === "string"
        ? source.nativeMediaType
        : undefined,
  };
}

/** An image a cloud link shows from its provider (a Google Slides picture), fetched fresh through Spectra each time. */
function connectorImageAsset(source: Record<string, unknown>): SpectraArtifactAsset | undefined {
  const url = typeof source.remoteUrl === "string" ? source.remoteUrl : "";
  if (!url.startsWith("/api/spectra/connectors/")) return undefined;
  return { assetId: url, status: "active", downloadUrl: url };
}

/** A picture of the deck's own that isn't in the list this page has. */
function keptImageAsset(source: Record<string, unknown>): SpectraArtifactAsset | undefined {
  if (typeof source.assetId !== "string" || !source.assetId) return undefined;
  return { assetId: source.assetId, status: "active", downloadUrl: `/api/spectra/assets/content?assetId=${encodeURIComponent(source.assetId)}`, ...(typeof source.mediaType === "string" ? { mediaType: source.mediaType } : {}) };
}

function objectStyle(
  object: PresentationObject,
  canvasHeight: number,
): CSSProperties {
  // Opacity and shadow are object-level, not shape-level: a person who fades a
  // picture and a person who fades a rectangle used the same control, so the
  // frame carries both rather than each renderer repeating them.
  const opacity = Number(object.style?.opacity ?? 1);
  const shadow = object.style?.shadow === true;
  const line = lineLook(object);
  return {
    left: `${(object.x / 1_000) * 100}%`,
    top: `${(object.y / canvasHeight) * 100}%`,
    width: `${(object.width / 1_000) * 100}%`,
    height: `${(object.height / canvasHeight) * 100}%`,
    transform: `rotate(${object.rotation}deg)`,
    // Only the line itself is pressed, not the empty box between its ends; and it turns around its own middle.
    ...(line ? { pointerEvents: "none", ...(line.straight ? { transformOrigin: line.straight === "horizontal" ? "50% 0" : "0 50%" } : {}) } : {}),
    zIndex: Math.max(1, (object.readingOrder ?? 0) + 1),
    ...(Number.isFinite(opacity) && opacity < 1 ? { opacity } : {}),
    ...(shadow
      ? { filter: "drop-shadow(0 1.2cqw 2cqw rgb(23 34 30 / 26%))" }
      : {}),
  };
}

/**
 * A deck names one family (its theme's, or the run's own). When this computer
 * does not have it, the slide falls back to the interface's sans rather than
 * the browser's serif, the way PowerPoint substitutes a missing font.
 */
function slideFontStack(family: string) {
  if (family.includes(",")) return family;
  return `"${family.replace(/"/g, "")}", var(--font-figtree), "Segoe UI", system-ui, sans-serif`;
}

/** How a PowerPoint box's words or table look before the page says otherwise, as the lens reads it from the file. */
export function nativeLook(object: PresentationObject) {
  const content = object.content && typeof object.content === "object" && !Array.isArray(object.content)
    ? (object.content as Record<string, unknown>)
    : {};
  return content.nativeLook as (Partial<PptxNativeLook> & Partial<PptxTableLook>) | undefined;
}

export function styleValue(
  object: PresentationObject,
  key: string,
  fallback: string | number | boolean,
) {
  const value = object.style?.[key] ?? (nativeLook(object) as Record<string, unknown> | undefined)?.[key];
  return typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
    ? value
    : fallback;
}

function tableCell(value: unknown): PresentationTableCell {
  if (typeof value === "string" || typeof value === "number") {
    return { text: String(value) };
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const candidate = value as Record<string, unknown>;
    return {
      text: typeof candidate.text === "string" ? candidate.text : "",
      ...(candidate.paragraphs && Array.isArray(candidate.paragraphs)
        ? { paragraphs: candidate.paragraphs as PresentationTableCell["paragraphs"] }
        : {}),
      ...(candidate.style && typeof candidate.style === "object"
        ? { style: candidate.style as Record<string, unknown> }
        : {}),
      ...(typeof candidate.rowSpan === "number"
        ? { rowSpan: candidate.rowSpan }
        : {}),
      ...(typeof candidate.colSpan === "number"
        ? { colSpan: candidate.colSpan }
        : {}),
    };
  }
  return { text: "" };
}

export function tableRows(object: PresentationObject): PresentationTableCell[][] {
  const content =
    object.content &&
    typeof object.content === "object" &&
    !Array.isArray(object.content)
      ? (object.content as Record<string, unknown>)
      : {};
  return Array.isArray(content.rows)
    ? content.rows.map((row) =>
        Array.isArray(row) ? row.map((cell) => tableCell(cell)) : [],
      )
    : [];
}

/** The graph as it stands, with the numbers its sheet has now where it follows one. */
function linkedChart(object: PresentationObject, values: number[] | null | undefined) {
  const chart = slideChart(object.content);
  return values && chart.series.length <= 1 ? { ...chart, series: [{ ...(chart.series[0] ?? { name: "Series 1", categories: chart.categories }), values }] } : chart;
}

/** Cells a merged one reaches over: the file keeps them in their rows, and they aren't drawn. */
function coveredCells(rows: PresentationTableCell[][]) {
  const covered = new Set<string>();
  rows.forEach((row, rowIndex) => row.forEach((cell, columnIndex) => {
    if (covered.has(`${rowIndex}:${columnIndex}`)) return;
    for (let down = 0; down < (cell.rowSpan ?? 1); down += 1)
      for (let across = 0; across < (cell.colSpan ?? 1); across += 1)
        if (down || across) covered.add(`${rowIndex + down}:${columnIndex + across}`);
  }));
  return covered;
}

/** Writing in a table where it stands. */
export type TableWriting = {
  /** The cell with the caret, and where the caret goes in it. */
  cell?: TableCellAt & { caret: "all" | { x: number; y: number } };
  /** The table's file holds only what PowerPoint can. */
  native: boolean;
  onOpen: (cell: TableCellAt & { caret: "all" | { x: number; y: number } }) => void;
  onChange: (cell: TableCellAt, paragraphs: PresentationParagraph[]) => void;
  /** Tab past the last cell. */
  onAddRow: () => void;
  onFocus: () => void;
  onBlur: (cell: TableCellAt) => void;
};

function SlideTable({ object, scale, writing, onPress }: { object: PresentationObject; scale: number; writing?: TableWriting; /** A cell was pressed: a click there writes in it, a drag moves the table. */ onPress?: (cell: TableCellAt) => void }) {
  const rows = tableRows(object);
  const covered = coveredCells(rows);
  const look = nativeLook(object);
  const columns = look?.columns?.length === Math.max(0, ...rows.map((row) => row.length)) ? look.columns : undefined;
  const heights = look?.rows?.length === rows.length ? look.rows : undefined;
  const size = (points: number) => `${(points * scale) / 10}cqw`;
  return (
    <table
      className="presentation-table"
      data-native-look={look ? "" : undefined}
      style={{
        fontSize: size(Number(styleValue(object, "fontSize", 21))),
        "--rich-pt": `${scale / 10}cqw`,
        "--table-rule": look?.rule,
      } as CSSProperties}
    >
      {columns ? <colgroup>{columns.map((share, index) => <col key={index} style={{ width: `${share * 100}%` }} />)}</colgroup> : null}
      <tbody>
        {rows.map((row, rowIndex) => {
          const header = rowIndex === 0 && look?.header;
          const ground = header || (look?.band && (look.header ? rowIndex % 2 === 1 : rowIndex % 2 === 0) ? look.band : look?.fill);
          return (
            <tr key={rowIndex} style={heights ? { height: `${heights[rowIndex]! * 100}%` } : undefined}>
              {row.map((cell, cellIndex) => {
                if (covered.has(`${rowIndex}:${cellIndex}`)) return null;
                const at = { row: rowIndex, column: cellIndex };
                const open = writing?.cell?.row === rowIndex && writing.cell.column === cellIndex ? writing.cell : undefined;
                const waiting = open && !cell.text.trim() ? emptyCellLook(rows, at) : undefined;
                const next = (step: 1 | -1) => {
                  const cells = rows.flatMap((line, down) => line.map((_, across) => ({ row: down, column: across }))).filter((one) => !covered.has(`${one.row}:${one.column}`));
                  const to = cells[cells.findIndex((one) => one.row === rowIndex && one.column === cellIndex) + step];
                  if (to) writing?.onOpen({ ...to, caret: "all" });
                  else if (step > 0) writing?.onAddRow();
                };
                const { fill, color, bold, italic, underline, align, fontSize, fontFamily } = (cell.style ?? {}) as Record<string, unknown>;
                return (
                  <td
                    key={cellIndex}
                    rowSpan={cell.rowSpan}
                    colSpan={cell.colSpan}
                    data-writing={open ? "" : undefined}
                    onPointerDown={onPress ? () => onPress(at) : undefined}
                    onKeyDownCapture={open ? (event) => {
                      if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
                      event.preventDefault();
                      event.stopPropagation();
                      next(event.shiftKey ? -1 : 1);
                    } : undefined}
                    style={{
                      backgroundColor: typeof fill === "string" ? fill : ground || undefined,
                      color: typeof color === "string" ? color : header ? look.headerColor : undefined,
                      fontWeight: typeof bold === "boolean" ? (bold ? 700 : 400) : header ? 700 : undefined,
                      fontStyle: italic ? "italic" : undefined,
                      textDecoration: underline ? "underline" : undefined,
                      textAlign: align === "center" || align === "right" || align === "justify" ? align : undefined,
                      fontSize: typeof fontSize === "number" ? size(fontSize) : undefined,
                      fontFamily: typeof fontFamily === "string" ? slideFontStack(fontFamily) : undefined,
                    }}
                  >
                    {open && writing ? (
                      <CellField cell={cell} look={waiting} caret={open.caret} native={writing.native} label={`Row ${rowIndex + 1}, column ${cellIndex + 1}`} scale={scale} onChange={(paragraphs) => writing.onChange(at, paragraphs)} onFocus={writing.onFocus} onBlur={() => writing.onBlur(at)} />
                    ) : cell.paragraphs?.length ? (
                      <SpectraRichContent ast={richContentFromSlideParagraphs(cell.paragraphs)} className="spectra-prose-inherit presentation-object-copy" />
                    ) : cell.text}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function CellField({ cell, look: found, caret, native, label, scale, onChange, onFocus, onBlur }: { cell: PresentationTableCell; look?: CellLook; caret: "all" | { x: number; y: number }; native: boolean; label: string; scale: number; onChange: (paragraphs: PresentationParagraph[]) => void; onFocus: () => void; onBlur: () => void }) {
  // An empty cell goes on looking as it did when its first words were written.
  const [look] = useState(found);
  const paragraphs = useMemo(() => cellParagraphs(cell), [cell]);
  return (
    <SlideTextField
      className="presentation-cell-text"
      aria-label={label}
      paragraphs={paragraphs}
      editable
      native={native}
      autoFocus={caret}
      look={look}
      style={{
        fontSize: look?.fontSizePt ? `${(look.fontSizePt * scale) / 10}cqw` : undefined,
        color: look?.color,
        fontWeight: look?.bold ? 700 : undefined,
        fontFamily: look?.fontFamily ? slideFontStack(look.fontFamily) : undefined,
        textAlign: look?.alignment,
      }}
      onChange={onChange}
      onFocus={onFocus}
      onBlur={onBlur}
    />
  );
}

function pictureCorners(object: PresentationObject) {
  const mask = styleValue(object, "mask", "none");
  return mask === "circle" ? "50%" : mask === "rounded" ? "18px" : 0;
}

/** A picture in its frame: as the file crops and stretches it, or fitted as the page was told. */
function pictureStyle(object: PresentationObject, content: Record<string, unknown>): CSSProperties {
  const crop = object.style?.fit === undefined ? (content.crop as Record<"left" | "top" | "right" | "bottom", number> | undefined) : undefined;
  if (crop) {
    const width = 100 - (crop.left ?? 0) - (crop.right ?? 0), height = 100 - (crop.top ?? 0) - (crop.bottom ?? 0);
    if (width > 0 && height > 0)
      return { position: "absolute", maxWidth: "none", width: `${10_000 / width}%`, height: `${10_000 / height}%`, left: `${(-(crop.left ?? 0) * 100) / width}%`, top: `${(-(crop.top ?? 0) * 100) / height}%` };
  }
  return {
    // PowerPoint stretches a picture to its frame unless it is told how much of it to show.
    objectFit: String(styleValue(object, "fit", content.nativeMediaPart && !content.assetId ? "fill" : "contain")) as "contain" | "cover" | "fill",
    objectPosition: `${Number(styleValue(object, "focalX", 50))}% ${Number(styleValue(object, "focalY", 50))}%`,
  };
}

/**
 * How PowerPoint paints a native shape apart from its text, as the lens
 * reads it: fill, outline, preset geometry, text anchor and arrowheads.
 * Line widths are in the canvas's thousandths of the slide width.
 */
type NativeAppearance = {
  fill?: string;
  line?: string;
  lineWidth?: number;
  dashed?: boolean;
  geometry?: string;
  straight?: "horizontal" | "vertical";
  flipH?: boolean;
  flipV?: boolean;
  anchor?: "middle" | "bottom";
  arrowStart?: boolean;
  arrowEnd?: boolean;
};

function nativeAppearance(object: PresentationObject): NativeAppearance | undefined {
  const content = object.content && typeof object.content === "object" && !Array.isArray(object.content)
    ? (object.content as Record<string, unknown>)
    : {};
  const value = content.nativeAppearance;
  return value && typeof value === "object" && !Array.isArray(value) ? (value as NativeAppearance) : undefined;
}

/** What an empty box of a PowerPoint slide's layout asks for while the slide is written. */
function heldPrompt(object: PresentationObject) {
  const held = (object.content as { nativePlaceholder?: unknown } | null)?.nativePlaceholder;
  if (typeof held !== "string") return undefined;
  return /^(?:title|ctrTitle):/.test(held) ? "Add a title" : held.startsWith("subTitle:") ? "Add a subtitle" : "Add text";
}

/** The fill and outline a text box or a PowerPoint shape draws behind its words. */
function frameStyle(object: PresentationObject, appearance: NativeAppearance | undefined): CSSProperties {
  // What was chosen on the page since stands over what the file says; "none" is a choice too.
  const chosen = (key: "fill" | "stroke") => typeof object.style?.[key] === "string" ? object.style[key] as string : undefined;
  const fill = chosen("fill") ?? appearance?.fill, line = chosen("stroke") ?? appearance?.line;
  const width = Number(object.style?.strokeWidth ?? appearance?.lineWidth ?? 1);
  return {
    ...(fill && fill !== "none" ? { background: fill } : {}),
    ...(line && line !== "none" && width > 0
      ? { border: `max(1px, ${width / 10}cqw) ${appearance?.dashed ? "dashed" : "solid"} ${line}` }
      : {}),
    ...(appearance?.anchor
      ? { display: "flex", flexDirection: "column", justifyContent: appearance.anchor === "middle" ? "center" : "flex-end" }
      : {}),
  };
}

/** A line or connector with its arrowheads, drawn in the slide's own units so a head keeps its shape on a line of any slope. */
function LineDrawing({ object, look, reachable }: { object: PresentationObject; look: LineLook; reachable: boolean }) {
  const ends = lineCourse(object, look), body = lineBody(ends, look);
  const color = look.color ?? "currentColor";
  const head = (tip: { x: number; y: number }, from: { x: number; y: number }) => <polygon points={arrowHead(tip, from, look.width).map(({ x, y }) => `${x},${y}`).join(" ")} fill={color} />;
  const course = { x1: body.start.x, y1: body.start.y, x2: body.end.x, y2: body.end.y };
  return (
    <svg className="presentation-native-line" viewBox={`0 0 ${object.width} ${object.height}`} preserveAspectRatio="none" aria-hidden="true">
      <line {...course} stroke={color} strokeDasharray={look.dashed ? "4 3" : undefined} vectorEffect="non-scaling-stroke" style={{ strokeWidth: `max(1px, ${look.width / 10}cqw)` }} />
      {look.arrowEnd ? head(ends.end, ends.start) : null}
      {look.arrowStart ? head(ends.start, ends.end) : null}
      {reachable ? <line className="presentation-line-reach" x1={ends.start.x} y1={ends.start.y} x2={ends.end.x} y2={ends.end.y} stroke="transparent" strokeWidth={16} vectorEffect="non-scaling-stroke" /> : null}
    </svg>
  );
}

/**
 * An object the file keeps but a browser can't draw, an OLE object or a
 * SmartArt diagram: PowerPoint's own picture of it when the file has one,
 * otherwise what it is and, for SmartArt, its words.
 */
type SmartArtShape = {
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

function NativeObjectCard({
  object,
  asset,
}: {
  object: PresentationObject;
  asset?: SpectraArtifactAsset;
}) {
  const content = object.content as Record<string, unknown>;
  const native = content.nativeObject as { kind?: string; label?: string; name?: string; items?: string[]; drawing?: SmartArtShape[] };
  // A SmartArt drawn from the layout PowerPoint saved with it.
  if (native.drawing?.length)
    return (
      <div className="presentation-smartart" role="img" aria-label={object.altText || native.items?.join(", ") || "SmartArt"}>
        {native.drawing.map((shape, index) => (
          <div
            key={index}
            className="presentation-native-shape presentation-smartart-shape"
            data-native-shape={shape.geometry}
            style={{
              left: `${shape.x * 100}%`,
              top: `${shape.y * 100}%`,
              width: `${shape.width * 100}%`,
              height: `${shape.height * 100}%`,
              ...(shape.rotation ? { transform: `rotate(${shape.rotation}deg)` } : {}),
              ...(shape.fill ? { background: shape.fill } : {}),
              ...(shape.line ? { border: `max(1px, 0.1cqw) solid ${shape.line}` } : {}),
              ...(shape.color ? { color: shape.color } : {}),
              textAlign: shape.align ?? "center",
              fontSize: `calc(min(0.1cqw, 1px) * ${shape.fontSizePt ?? 14})`,
            }}
          >
            {shape.text ? <span>{shape.text}</span> : null}
          </div>
        ))}
      </div>
    );
  if (asset?.downloadUrl)
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={asset.downloadUrl} alt={object.altText ?? native.label ?? ""} draggable={false} className="h-full w-full object-contain" />
    );
  const label = native.label ?? "embedded object";
  return (
    <div className="presentation-native-object" data-native-kind={native.kind} role="img" aria-label={object.altText || `${label[0]!.toUpperCase()}${label.slice(1)} kept in the file`}>
      <strong>{`${label[0]!.toUpperCase()}${label.slice(1)}`}</strong>
      {native.items?.length ? (
        <span>{native.items.join(" · ")}</span>
      ) : (
        <span>{native.name ? `${native.name}. ` : ""}Kept in the file; open it in PowerPoint to see it.</span>
      )}
    </div>
  );
}

function PresentationObjectView({
  object,
  themeFonts,
  asset,
  linkedValues,
  artifacts,
  embeds,
  animate,
  selected,
  readOnly,
  compact,
  aiActive = false,
  nativeText = false,
  pointScale = 1,
  onSelect,
  onPointerDown,
  onResizePointerDown,
  onTextChange,
  onTextFocus,
  onTextBlur,
  focusText = false,
  tableWriting,
  onOpen,
  path,
}: {
  object: PresentationObject;
  themeFonts?: PresentationContent["theme"]["fonts"];
  asset?: SpectraArtifactAsset;
  linkedValues?: number[] | null;
  artifacts: SpectraArtifact[];
  embeds: EmbedLife;
  animate: boolean;
  selected: boolean;
  readOnly: boolean;
  compact: boolean;
  aiActive?: boolean;
  /** Its deck is linked to a PowerPoint file: its text holds only what DrawingML can. */
  nativeText?: boolean;
  /** Canvas units in one of the deck's points: a PowerPoint slide has its own width in points. */
  pointScale?: number;
  onSelect: (additive: boolean) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onResizePointerDown: (
    handle: ResizeHandle | "start" | "end",
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  onTextChange: (paragraphs: PresentationParagraph[]) => void;
  onTextFocus: (editor: Editor | null) => void;
  onTextBlur: () => void;
  /** Put the caret in this object's text as soon as it is drawn. */
  focusText?: boolean;
  /** Set where a table's cells can be written in. */
  tableWriting?: TableWriting;
  /** Double-clicked. */
  onOpen?: () => void;
  /** Canonical pointer for this object, e.g. `/slides/2/objects/1`. */
  path?: string;
}) {
  const textRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef<(TableCellAt & { x: number; y: number }) | undefined>(undefined);
  const onPaper = useContext(PaperEmbedSlot);
  /** Whether it was already chosen when it was pressed. */
  const chosenRef = useRef(false);
  const [textOverflow, setTextOverflow] = useState(false);
  const appearance = nativeAppearance(object);
  const line = lineLook(object);
  const objectContent =
    object.content && typeof object.content === "object" && !Array.isArray(object.content)
      ? (object.content as Record<string, unknown>)
      : {};
  const paragraphs = useMemo(
    () => {
      if (object.type !== "text" && object.type !== "shape") return [];
      const written = presentationObjectParagraphs(object);
      const bullet = nativeLook(object)?.bullet;
      // An empty box of a PowerPoint slide starts with the bullet its first words will have.
      return bullet && !readOnly && !compact && !(object.content as { paragraphs?: unknown[] }).paragraphs?.length && !written.some((paragraph) => paragraph.runs.some((run) => run.text))
        ? [{ runs: [{ text: "" }], bullet }]
        : written;
    },
    // The paragraphs are the object's content; nothing else shapes them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [object.content, object.type],
  );
  const look = nativeLook(object);
  // A PowerPoint box often sizes only its runs. The box's own size sets the
  // height of every line, so where every run has one it follows the smallest
  // instead of a default that spread 17pt bullets two lines apart.
  const runs = paragraphs.flatMap((paragraph) => paragraph.runs.filter((run) => run.text));
  const runSizes = runs.flatMap((run) => (typeof run.fontSizePt === "number" && run.fontSizePt > 0 ? [run.fontSizePt] : []));
  const followsRuns = object.style?.fontSize === undefined && runSizes.length > 0 && (!look || runSizes.length === runs.length);
  const textFontSize = followsRuns ? Math.min(...runSizes) : Number(styleValue(object, "fontSize", 42));
  // The deck's points on this canvas, less what PowerPoint takes off to make the words fit.
  const drawnScale = pointScale * (object.style?.fontSize === undefined ? look?.shrink ?? 1 : 1);
  const drawnSize = Math.round(textFontSize * drawnScale * 100) / 100;
  const textPreset =
    textFontSize >= 44
      ? "title"
      : textFontSize >= 27
        ? "subtitle"
        : textFontSize >= 18
          ? "body"
          : "caption";
  // A graph is drawn with words of 14 points; PowerPoint's own may be of another size.
  const chartScale = 14 / (typeof objectContent.nativeTextSize === "number" ? objectContent.nativeTextSize : 14);
  const prompt = readOnly || compact ? undefined : heldPrompt(object);
  const hasText = object.type === "text" && Boolean(presentationObjectText(object).trim());
  useEffect(() => {
    // An empty box (a PowerPoint line or band) has no words to overflow.
    if (!hasText || compact || object.hidden) {
      setTextOverflow(false);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const element = textRef.current;
      // A line's last sliver past the frame isn't lost text: the same give the audit allows.
      const give = element ? Math.max(1, (parseFloat(getComputedStyle(element).fontSize) || 0) * 0.35) : 1;
      setTextOverflow(
        Boolean(
          element &&
          (element.scrollHeight > element.clientHeight + give ||
            element.scrollWidth > element.clientWidth + 1),
        ),
      );
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    compact,
    hasText,
    object.height,
    object.hidden,
    object.style,
    object.width,
    paragraphs,
  ]);
  const textStyle: CSSProperties = {
    color: String(styleValue(object, "color", "#000000")),
    fontFamily: slideFontStack(
      presentationFontFamily(object.style?.fontFamily ?? look?.fontFamily ?? (look?.themeFont && themeFonts?.[look.themeFont]), themeFonts, textFontSize),
    ),
    // Presentation geometry uses a 1000-unit logical canvas. One cqw
    // represents ten of those units, so a 50-unit font maps to 5cqw.
    // The previous /65 conversion collapsed nearly every text style
    // to the 10px clamp and made Title, Subtitle, and Body visually
    // indistinguishable.
    fontSize: compact
      ? `${drawnSize / 10}cqw`
      : `clamp(${look ? 1 : 10}px, ${drawnSize / 10}cqw, ${drawnSize}px)`,
    fontWeight: Number(styleValue(object, "fontWeight", 600)),
    fontStyle: styleValue(object, "italic", false)
      ? "italic"
      : "normal",
    textDecoration: [styleValue(object, "underline", false) && "underline", styleValue(object, "textDecoration", "none") === "line-through" && "line-through"].filter(Boolean).join(" ") || "none",
    // A shape's words stand in its middle, a text box's at its left.
    textAlign: String(styleValue(object, "align", object.type === "shape" ? "center" : "left")) as
      "left" | "center" | "right" | "justify",
    // Single spacing is 1.2 of the text's size, as PowerPoint draws it.
    ...(typeof object.style?.lineHeight === "number" ? { lineHeight: object.style.lineHeight * 1.2 } : look?.lineHeight ? { lineHeight: look.lineHeight } : {}),
    ...(look?.inset ? { padding: look.inset.map((side) => `${side / 10}cqw`).join(" ") } : {}),
    "--slide-gap": look?.gap ? `${(look.gap * drawnScale) / 10}cqw` : undefined,
    "--slide-level-2": look?.levels ? `${look.levels[0]! / look.fontSize!}em` : undefined,
    "--slide-level-3": look?.levels ? `${look.levels[1]! / look.levels[0]!}em` : undefined,
    ...(prompt ? { "--held-prompt": JSON.stringify(prompt) } : {}),
    // One of the deck's points on this canvas, for runs with their own size:
    // the same scale as the object's size above.
    "--rich-pt": compact ? `${drawnScale / 10}cqw` : `min(${drawnScale / 10}cqw, ${drawnScale}px)`,
  } as CSSProperties;
  if (object.hidden) return null;
  if (object.type === "group" && compact) return null;
  return (
    <div
      className="presentation-object"
      data-object-id={compact ? undefined : object.id}
      {...(path ? targetAttrs(path) : {})}
      data-spectra-part={selected && !compact ? "grip" : undefined}
      data-selected={selected || undefined}
      data-locked={object.locked || undefined}
      data-overflow={textOverflow || undefined}
      data-line={line ? "" : undefined}
      // An opened PowerPoint's empty boxes stay quiet until chosen, as in PowerPoint.
      data-native-text={nativeText && object.type === "text" ? "" : undefined}
      data-held-prompt={prompt ? "" : undefined}
      // A text box has no frame of its own, so while it is being written the
      // stage draws one: dashed when the box is empty, and on hover otherwise.
      data-text-frame={
        object.type === "text" && !compact && !readOnly
          ? presentationObjectText(object).trim() || appearance || nativeText ? "hover" : "empty"
          : undefined
      }
      data-animation={
        animate && object.animation?.kind !== "none"
          ? object.animation?.kind
          : undefined
      }
      style={
        {
          "--presentation-animation-duration": `${object.animation?.durationMs ?? 450}ms`,
          "--presentation-animation-delay": `${object.animation?.delayMs ?? 0}ms`,
          // The dashed frame round a text box is drawn in its own ink, so it
          // shows on a dark band as well as on paper.
          "--text-frame-ink": textStyle.color,
        } as CSSProperties
      }
      onClick={(event) => {
        // Objects inside slide thumbnails are previews, not interactive
        // layers. Let the click reach the slide-rail button so selecting a
        // thumbnail works even when its artwork fills the whole preview.
        if (compact) return;
        event.stopPropagation();
        const more = event.shiftKey || event.metaKey || event.ctrlKey;
        const pressed = pressedRef.current;
        pressedRef.current = undefined;
        if (tableWriting?.cell && !pressed) return;
        onSelect(more);
        // A shape that is already chosen is written in with the next click.
        if (object.type === "shape" && chosenRef.current && !more && onOpen) onOpen();
        chosenRef.current = false;
        if (pressed && !more && tableWriting && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 4)
          tableWriting.onOpen({ row: pressed.row, column: pressed.column, caret: { x: event.clientX, y: event.clientY } });
      }}
      // Adding a text box to what is chosen is not writing in it, unless it is
      // the one being written, where Shift reaches for more of its words.
      onMouseDownCapture={(event) => {
        if (!compact && object.type === "text" && (event.shiftKey || event.metaKey || event.ctrlKey) && !event.currentTarget.contains(document.activeElement)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onDoubleClick={compact || !onOpen ? undefined : (event) => { event.stopPropagation(); onOpen(); }}
      onPointerDown={(event) => {
        chosenRef.current = selected;
        if (pressedRef.current) Object.assign(pressedRef.current, { x: event.clientX, y: event.clientY });
        onPointerDown(event);
      }}
    >
      {line ? (
        <LineDrawing object={object} look={line} reachable={!compact} />
      ) : object.type === "text" && (compact || readOnly) ? (
        // A slide that is shown, not written (a thumbnail, presenting, a
        // reader without edit rights) draws its runs: bold, colour, links,
        // bullets and levels from the deck, through the shared renderer.
        <div
          className={appearance ? "presentation-object-text presentation-native-shape" : "presentation-object-text"}
          data-text-preset={textPreset}
          data-native-shape={appearance?.geometry}
          data-native-look={look ? "" : undefined}
          data-ai-region={aiRegionAttr(aiActive)}
          {...(path ? targetAttrs(`${path}/text`) : {})}
          style={{ ...textStyle, ...frameStyle(object, appearance) }}
        >
          <SpectraRichContent
            ast={richContentFromSlideParagraphs(paragraphs)}
            className="spectra-prose-inherit presentation-object-copy"
          />
        </div>
      ) : object.type === "text" ? (
        // Written in place with the field every editor shares (EDITORS.md,
        // Shared rich content), storing the deck's own paragraphs and runs.
        // A PowerPoint shape keeps its fill and outline while it is edited,
        // and an empty one is a drawn band, not a box waiting for words.
        <SlideTextField
          hostRef={textRef}
          className={appearance ? "presentation-object-text presentation-native-shape" : "presentation-object-text"}
          data-text-preset={textPreset}
          data-native-shape={appearance?.geometry}
          data-native-look={look ? "" : undefined}
          data-ai-region={aiRegionAttr(aiActive)}
          {...(path ? targetAttrs(`${path}/text`) : {})}
          paragraphs={paragraphs}
          editable={!object.locked}
          autoFocus={focusText}
          placeholder={appearance ? "" : "Write here"}
          native={nativeText}
          style={{ ...textStyle, ...frameStyle(object, appearance) }}
          onFocus={onTextFocus}
          onBlur={onTextBlur}
          onChange={onTextChange}
        />
      ) : object.type === "shape" && appearance ? (
        <div
          className="presentation-native-shape h-full w-full"
          data-native-shape={appearance.geometry}
          style={frameStyle(object, appearance)}
        />
      ) : object.type === "shape" ? (
        <div
          className="presentation-shape"
          // The shape library is real geometry, not ten names for a rectangle:
          // the clip path lives in CSS so a triangle stays a triangle at every
          // size and in the thumbnail rail.
          data-shape={String(
            styleValue(object, "shape", "rounded-rectangle"),
          )}
          data-has-text={presentationObjectText(object) ? "true" : undefined}
          style={{
            ...textStyle,
            background: String(styleValue(object, "fill", "#dfeee4")),
            borderColor: styleValue(object, "stroke", "#82b79b") === "none" ? "transparent" : String(styleValue(object, "stroke", "#82b79b")),
            borderWidth: `${Number(styleValue(object, "strokeWidth", 1)) / 10}cqw`,
            // Only the rounded rectangle takes a radius from the inspector; the
            // other nine get their corners from their own geometry, so the
            // stylesheet is not fighting an inline value it cannot see.
            ...(String(styleValue(object, "shape", "rounded-rectangle")) ===
            "rounded-rectangle"
              ? {
                  borderRadius: Number(
                    styleValue(
                      object,
                      "cornerRadius",
                      Number(styleValue(object, "radius", 24)),
                    ),
                  ),
                }
              : {}),
          }}
        >
          {compact || readOnly ? (
            presentationObjectText(object).trim() ? (
              <div className="presentation-shape-text">
                <SpectraRichContent ast={richContentFromSlideParagraphs(paragraphs)} className="spectra-prose-inherit presentation-object-copy" />
              </div>
            ) : null
          ) : (
            <SlideTextField
              hostRef={textRef}
              className="presentation-shape-text"
              data-ai-region={aiRegionAttr(aiActive)}
              {...(path ? targetAttrs(`${path}/text`) : {})}
              paragraphs={paragraphs}
              editable={!object.locked}
              autoFocus={focusText}
              native={nativeText}
              onFocus={onTextFocus}
              onBlur={onTextBlur}
              onChange={onTextChange}
            />
          )}
        </div>
      ) : object.type === "image" ? (
        asset?.downloadUrl ? (
          <div className="relative h-full w-full overflow-hidden" style={{ borderRadius: pictureCorners(object) }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={asset.downloadUrl}
              alt={object.altText ?? ""}
              draggable={false}
              className="h-full w-full"
              style={pictureStyle(object, objectContent)}
            />
          </div>
        ) : (
          <div className="presentation-media-missing">
            <ImageIcon className="h-5 w-5" />
            Media unavailable
          </div>
        )
      ) : object.type === "video" ? (
        asset?.downloadUrl ? (
          <video
            src={asset.downloadUrl}
            controls={!compact}
            muted={compact}
            preload="metadata"
            aria-label={object.altText || "Presentation video"}
            className="presentation-video"
            onPointerDown={(event) => event.stopPropagation()}
          />
        ) : (
          <div className="presentation-media-missing">
            <Play className="h-5 w-5" />
            Video unavailable
          </div>
        )
      ) : object.type === "chart" ? (
        <div
          className="presentation-chart-frame"
          role="img"
          aria-label={object.altText}
          data-source-unavailable={linkedValues === null || undefined}
        >
          <SlideChart
            chart={linkedChart(object, linkedValues)}
            colors={objectContent.nativeColors as string[] | undefined}
            hole={objectContent.nativeHole === true}
            beside={objectContent.nativeLegend === "r"}
            look={objectContent.nativeChart as SlideChartLook | undefined}
            width={(object.width / pointScale) * chartScale}
            height={(object.height / pointScale) * chartScale}
          />
          {linkedValues === null ? (
            <em>Linked Sheets range is unavailable; showing last saved values.</em>
          ) : null}
        </div>
      ) : object.type === "table" ? (
        <SlideTable object={object} scale={pointScale} writing={tableWriting} onPress={tableWriting ? (cell) => { pressedRef.current = { ...cell, x: 0, y: 0 }; } : undefined} />
      ) : object.type === "embed" && typeof (objectContent.diagram as { code?: unknown } | undefined)?.code === "string" ? (
        <SlideDiagram code={(objectContent.diagram as { code: string }).code} alt={object.altText} compact={compact} />
      ) : object.type === "embed" && objectContent.nativeObject ? (
        <NativeObjectCard object={object} asset={asset} />
      ) : object.type === "embed" && onPaper && slideEmbedId(object) ? (
        onPaper(slideEmbedId(object)!, object)
      ) : object.type === "embed" ? (
        <EmbedInBox
          embedId={slideEmbedId(object) ?? ""}
          artifacts={artifacts}
          width={object.width}
          height={object.height}
          life={embeds}
          selected={selected}
          label={typeof objectContent.label === "string" ? objectContent.label : undefined}
        />
      ) : object.type === "group" ? null : (
        <div className="presentation-media-missing">{object.type}</div>
      )}
      {textOverflow && !compact ? (
        <span className="presentation-overflow-indicator" role="status">
          Text overflows this object
        </span>
      ) : null}
      {/* A locked object keeps its frame and loses its handles: nothing offers what it won't do. */}
      {selected && !compact && !object.locked ? (
        <>
          {line ? (["start", "end"] as const).map((handle) => {
            const at = lineCourse(object, line)[handle];
            return (
              <button
                key={handle}
                type="button"
                className="presentation-object-handle is-line-end"
                data-spectra-part={`handle:${handle}`}
                aria-label={handle === "start" ? "Move the start of the line" : "Move the end of the line"}
                style={{ left: `${(at.x / object.width) * 100}%`, top: `${(at.y / object.height) * 100}%` }}
                onPointerDown={(event) => onResizePointerDown(handle, event)}
              />
            );
          }) : (
            ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const
          ).map((handle) => (
            <button
              key={handle}
              type="button"
              className={`presentation-object-handle is-${handle}`}
              data-spectra-part={`handle:${handle}`}
              aria-label={`Resize from ${handle.toUpperCase()}`}
              onPointerDown={(event) => onResizePointerDown(handle, event)}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}

export function SlideCanvas({
  slide,
  deck,
  assets,
  artifacts = [],
  selectedObjectId,
  selectedObjectIds = [],
  guides,
  aiChangedPaths = [],
  readOnly,
  compact = false,
  animateObjects = false,
  embeds = animateObjects ? "alive" : compact ? "still" : readOnly ? "alive" : "edit",
  showSlideNumber = false,
  showGrid = false,
  showGuides = false,
  onSelectObject,
  onPointerDown,
  onResizePointerDown,
  onPointerMove,
  onPointerUp,
  onTextChange,
  onTextFocus,
  onTextBlur,
  focusTextId,
  tableWriting,
  onOpenObject,
}: {
  slide: PresentationSlide;
  deck: PresentationContent;
  assets: SpectraArtifactAsset[];
  artifacts?: SpectraArtifact[];
  selectedObjectId?: string;
  aiChangedPaths?: string[];
  readOnly: boolean;
  compact?: boolean;
  animateObjects?: boolean;
  /** What the artifacts embedded on it can do here: a thumbnail's stand still, a presented slide's are used. */
  embeds?: EmbedLife;
  showSlideNumber?: boolean;
  /** Authoring aids. They are drawn over the slide and never saved into it. */
  showGrid?: boolean;
  showGuides?: boolean;
  selectedObjectIds?: string[];
  guides?: { x?: number; y?: number };
  onSelectObject?: (id?: string, additive?: boolean) => void;
  onPointerDown?: (
    object: PresentationObject,
    event: ReactPointerEvent<HTMLDivElement>,
  ) => void;
  onResizePointerDown?: (
    object: PresentationObject,
    handle: ResizeHandle | "start" | "end",
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  onPointerMove?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTextChange?: (objectId: string, paragraphs: PresentationParagraph[]) => void;
  onTextFocus?: (objectId: string, editor: Editor | null) => void;
  onTextBlur?: () => void;
  /** A text object that takes the caret once drawn, such as a box just inserted. */
  focusTextId?: string;
  /** How a table's cells are written in. Left out where the slide is only shown. */
  tableWriting?: (object: PresentationObject) => TableWriting | undefined;
  onOpenObject?: (object: PresentationObject) => void;
}) {
  const canvasHeight = deck.settings?.aspectRatio === "4:3" ? 750 : 562.5;
  const tokens = deck.theme.tokens ?? {};
  const assetById = useMemo(
    () => new Map(assets.map((asset) => [asset.assetId, asset])),
    [assets],
  );
  const slideIndex = deck.slides.indexOf(slide);
  // A canvas is a thousand units across, and a PowerPoint slide so many points: 720 or 960 for most.
  const pointScale = deck.nativeBinding?.canvasWidthEmu ? 12_700_000 / deck.nativeBinding.canvasWidthEmu : 1;
  return (
    <div
      className="presentation-canvas"
      data-authoring={!compact || undefined}
      data-anchor-region={compact ? undefined : slide.id}
      data-field-page={compact ? undefined : slide.id}
      data-transition={
        animateObjects && slide.transition?.kind !== "none"
          ? slide.transition?.kind
          : undefined
      }
      style={
        {
          aspectRatio:
            deck.settings?.aspectRatio === "4:3" ? "4 / 3" : "16 / 9",
          // Behind its own layers a slide has its own fill, else its deck's, as
          // in the file. Without either it is card paper, like every other page.
          background: slide.background || tokens.background || "var(--card-paper)",
          color: tokens.body || "#000000",
          animationDuration:
            animateObjects && slide.transition?.durationMs
              ? `${slide.transition.durationMs}ms`
              : undefined,
          "--presentation-heading-font": deck.theme.fonts?.heading
            ? `"${deck.theme.fonts.heading}"`
            : "var(--font-display)",
        } as CSSProperties
      }
      onClick={() => onSelectObject?.(undefined)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {/* Slide numbers are slide *content*, so they are drawn in the theme's own
          ink at the deck's scale and only where a number means something: the
          slide being worked on and the slide being presented. The rail's
          thumbnails and the notes previews pass `showSlideNumber={false}` — a
          22px chip over a 132px preview covered every deck title in the audit. */}
      {showSlideNumber && deck.settings?.showSlideNumbers !== false ? (
        <span
          aria-hidden="true"
          className="pointer-events-none z-chrome"
          style={{
            position: "absolute",
            left: "3.2cqw",
            bottom: "2.6cqw",
            fontSize: "1.4cqw",
            fontWeight: 600,
            letterSpacing: "0.04em",
            color: "currentColor",
            opacity: 0.55,
          }}
        >
          {deck.slides.findIndex((candidate) => candidate.id === slide.id) + 1}
        </span>
      ) : null}
      {slide.citations?.length ? (
        <span
          className="presentation-citation-footer"
          aria-label={`Sources on this slide: ${slide.citations
            .map((citation) => citation.label)
            .join(", ")}`}
        >
          {slide.citations
            .slice(0, 3)
            .map((citation) => citation.label)
            .join(" · ")}
          {slide.citations.length > 3
            ? ` · +${slide.citations.length - 3}`
            : ""}
        </span>
      ) : null}
      {/* Grid and centre guides are authoring aids: they live over the slide,
          never in it, so nothing here reaches the saved file or a projector. */}
      {showGrid && !compact ? (
        <span className="presentation-grid-overlay" aria-hidden="true" />
      ) : null}
      {showGuides && !compact ? (
        <>
          <span
            className="presentation-guide presentation-guide--vertical presentation-guide--static"
            style={{ left: "50%" }}
            aria-hidden="true"
          />
          <span
            className="presentation-guide presentation-guide--horizontal presentation-guide--static"
            style={{ top: "50%" }}
            aria-hidden="true"
          />
          <span
            className="presentation-safe-area"
            aria-hidden="true"
          />
        </>
      ) : null}
      {guides?.x !== undefined ? (
        <span
          className="presentation-guide presentation-guide--vertical"
          style={{ left: `${(guides.x / 1_000) * 100}%` }}
          aria-hidden="true"
        />
      ) : null}
      {guides?.y !== undefined ? (
        <span
          className="presentation-guide presentation-guide--horizontal"
          style={{ top: `${(guides.y / canvasHeight) * 100}%` }}
          aria-hidden="true"
        />
      ) : null}
      {slide.objects.map((object, objectIndex) => {
        const source =
          object.content &&
          typeof object.content === "object" &&
          !Array.isArray(object.content)
            ? (object.content as Record<string, unknown>)
            : {};
        const aiActive = pathTouches(
          aiChangedPaths,
          `/slides/${slideIndex}/objects/${objectIndex}`,
        );
        return (
          <div
            key={object.id}
            style={objectStyle(object, canvasHeight)}
            className="absolute"
            data-ai-region={aiRegionAttr(aiActive)}
          >
            <PresentationObjectView
              object={object}
              themeFonts={deck.theme.fonts}
              asset={
                nativePptxImageAsset(source, deck.nativeBinding) ??
                (typeof source.assetId === "string" ? assetById.get(source.assetId) : undefined) ??
                connectorImageAsset(source) ??
                // Put in by somebody else since this page read the list: shown from its own address.
                keptImageAsset(source)
              }
              linkedValues={linkedChartValues(object, artifacts)}
              artifacts={artifacts}
              embeds={embeds}
              animate={animateObjects}
              selected={
                selectedObjectId === object.id ||
                selectedObjectIds.includes(object.id)
              }
              readOnly={readOnly}
              compact={compact}
              aiActive={aiActive}
              onSelect={(additive) => onSelectObject?.(object.id, additive)}
              onPointerDown={(event) => onPointerDown?.(object, event)}
              onResizePointerDown={(handle, event) =>
                onResizePointerDown?.(object, handle, event)
              }
              pointScale={pointScale}
              nativeText={Boolean(deck.nativeBinding) || typeof source.nativeShapeId === "string"}
              onTextChange={(paragraphs) => onTextChange?.(object.id, paragraphs)}
              onTextFocus={(editor) => onTextFocus?.(object.id, editor)}
              onTextBlur={() => onTextBlur?.()}
              focusText={focusTextId === object.id}
              tableWriting={!readOnly && !compact && object.type === "table" && !object.locked ? tableWriting?.(object) : undefined}
              onOpen={onOpenObject && !readOnly && (object.type === "chart" || (object.type === "shape" && !object.locked && !lineLook(object))) ? () => onOpenObject(object) : undefined}
              path={`/slides/${slideIndex}/objects/${objectIndex}`}
            />
          </div>
        );
      })}
    </div>
  );
}
