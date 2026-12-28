"use client";

import { exportFileNames } from "../files/export-plan";
import { offerPrinting } from "../files/printers";
import { Autocorrect } from "../editor/autocorrect";
import { applyProofFix, ignoreProofFinding, PROOF_KIND_LABEL, Proofing, proofFindingAt, proofFindings, refreshProofing, type ProofFinding } from "../editor/proofing";
import { ProofingReview } from "../editor/proofing-review";
import { writersLanguage } from "../writing/autocorrect-state";
import { LANGUAGE_NAME } from "../writing/proofing/language";
import { IslandMark } from "@/components/ui/island-marks";
import { FormatPainter, heldFormat } from "../editor/format-painter";
import { loadPdfjs, pdfParts } from "@/lib/pdfjs";
import { StudioToolPane } from "./studio-pane";
import { describeFailure } from "@/components/ui/truthful-state";
import { uniqueToken } from "@/lib/unique-token";
import type { Editor, JSONContent } from "@tiptap/core";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { ReplaceStep } from "@tiptap/pm/transform";
import Collaboration from "@tiptap/extension-collaboration";
import { KeepClick } from "../editor/keep-click";
import { LocalTrailingParagraph } from "../editor/local-trailing-paragraph";
import { documentSchemaExtensions } from "../editor/document-extensions";
import { isLocalCollaborativeDocumentChange } from "../editor/collaboration-change";
import { applyDocumentStudioProjection } from "../editor/document-studio-projection";
import { DocumentTab } from "../editor/document-tab";
import { LinkOpener } from "../editor/link-opener";
import { AnswerLock } from "../editor/answer-lock";
import { useSideQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { changeCase, isTextCase } from "../editor/text-case";
import { EditorContent, useEditor } from "@tiptap/react";
import { useMutation } from "convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { api } from "../../../../convex/_generated/api";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertCircle,
  ChevronDown,
  Highlighter,
  ListOrdered,
  Pencil,
  Search,
  X,
  Link2,
  Plus,
  BarChart3,
  Table2,
} from "lucide-react";
import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";
import { CircleSlash, MoreHorizontal, BookmarkPlus, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Square, Columns3, Trash2, Unplug, ImageIcon, Minus } from "@/components/icons/glyph-icons";
import { FloatingMenu, useStudioContextItems, useLatest, type StudioMenuGroup, type StudioMenuItem } from "./studio-context-menu";
import type * as Y from "yjs";
import { createKeptWork } from "../bridge/device-works";
import { insertChartAtCaret } from "../editor/chart-node";
import type { VisualStorage } from "../editor/visual-node";
import { widgetArtifactArgs } from "../widgets/widget-artifact";
import { toast } from "@/components/ui/toast";
import { SpectraTiptapAutocomplete } from "../compute/autocomplete";
import {
  commandContext,
  commandForBinding,
  eventBelongsToFocusedStudio,
  type CommandBinding,
  type CommandParam,
} from "../commands";
import { DOCUMENT_EXPORT_COPIES } from "../capabilities";
import { activeWordStyle, wordStyleOptions } from "../editor/word-style-options";
import { linkAddress } from "../editor/link-address";
import { crossReferenceAnchor } from "../lenses/word-bookmarks";
import { countContentsPages } from "../editor/contents-view";
import { captionLabelAt, contentsBlocks, nextCaptionNumber, documentHeadings, nextSpectraCaptionNumber, wordSeqField } from "../editor/word-fields";
import { spectraLookCatalogue } from "../lenses/spectra-document-looks";
import { DOCUMENT_STYLE_OPTIONS, documentCommandBindings, type DocumentCommandHandlers } from "../commands/office/document-commands";
import {
  abortArtifactImportUpload,
  beginArtifactImportOriginal,
  completeArtifactImport,
  uploadArtifactAsset,
  uploadArtifactImportOriginal,
} from "../data/api";
import { AiRegionDecoration, aiRegionDecorationKey, type AiRegionDecorationTarget } from "../editor/ai-region-decoration";
import { AiSpeculationDecoration, aiSpeculationKey, type SpeculativeBlockText } from "../editor/ai-speculation-decoration";
import { SuggestedEditDecoration, acceptSuggestions, showSuggestions, suggestedEditKey } from "../editor/suggested-edit-decoration";
import type { DocumentSuggestions } from "../suggested/use-suggested-edits";
import { WordConflictDecoration, wordConflictKey, type InPlaceConflict, type WordConflictChoice } from "../editor/word-conflict-decoration";
import { AiTextResolve } from "../editor/ai-text-resolve";
import { TEXT_COLUMN_EMU, resizedImageAttrs } from "../editor/document-image";
import {
  bibliographyFromNavigator,
  bibliographyNode,
  documentFindPattern,
  groupCitationUses,
  outlineEntryAt,
  type BibliographyStyle,
  type DocumentCitationUse,
  type DocumentOutlineEntry,
  type FindOptions,
} from "../editor/document-navigation";
import { insertEquationAtCaret } from "../editor/equation-node";
import { activeMathEditor, setMathSourceMode, templateAsLatex, useMathSourceMode } from "../editor/math-field";
import { applyTableStyle, selectedCellFill, setCellFill, setTableLines, tableAtSelection, tableLines, type TableLines } from "../editor/table-look";
import { findInEditor, replaceMatches, replacementFor, type EditorMatch } from "../editor/document-find";
import { academicSelection, executeAcademicEditorOperations } from "../editor/document-academic-commands";
import type { DocumentAcademicOperation } from "../commands/office/document-academic-operations";
import { documentBlocksFromJson, paragraphAttrsFromFormat, paragraphFormatFromAttrs } from "../lenses/document-projection";

/** How long typing rests before the academic lists read the document again. */
const ACADEMIC_SETTLE_MS = 400;
/** How far the bars may trail behind typing. */
const TYPING_REST_MS = 200;
import { nextWordNoteId, type WordTextAnchor } from "../lenses/docx-academic-schema";
import type { WordSource } from "../lenses/docx-citation-schema";
import { CitationSourcePickers } from "./document-citation-pickers";
import {
  DocumentSpreadSheets,
  spreadStyle,
  useDocumentCanvas,
  useDocumentSpread,
} from "./document-spread";
import { useParkedSheets, useSettledLayout } from "../editor/settle-layout";
import {
  DocumentStatusRail,
  useDocumentZoom,
  usePageCount,
  useSheetFit,
} from "./document-status-rail";
import { editNoteText } from "../editor/note-text-edit";
import { documentChromeKey } from "../editor/document-chrome-key";
import { DragHandle } from "../editor/drag-handle";
import { CodeBlockCopy } from "../editor/code-block-copy";
import {
  SlashCommand,
  caretPoint,
  documentSlashItems,
  filterSlashCommands,
  type SlashCommandDispatcher,
} from "../editor/slash-command-extension";
import { createSlashCommandRenderer } from "../editor/slash-command-renderer";
import { FormatBar, FormatMenu, formatMenuOpen } from "../editor/format-menu";
import { QuietPlaceholder } from "../editor/quiet-placeholder";
import { scrollerOf, useKeptPlace } from "../editor/keep-place";
import { FIRST_SCREEN_MS, firstScreenContent } from "../editor/first-screen";
import { countText, documentCounts } from "../editor/document-counts";
import { PageFlow } from "../editor/page-flow";
import { spectraBus } from "../events";
import type { WorkRegion } from "../anchors/locate";
import { documentBlockFor } from "../anchors/document-region";
import { useOpenAnchor, type AnchorLanding } from "../anchors/use-open-anchor";
import { parseSpectraWorkUrl, type ReferenceNode } from "../references";
import { useSpectraPreferences } from "../settings/preference-store";
import { enforcePdfInput, OFFICE_ARCHIVE_LIMITS, readBoundedArchive } from "../../../../shared/parser-limits";
import type { SourceRecord } from "../sources/records/source-record";
import { createDocumentRelativeSelection } from "../work/models/yjs";
import { availableWorkModes } from "../work/registry";
import { documentContentFromJson, documentJsonFromContent } from "./artifact-studio";
import { exportDocxCopy, importDocxPayload, type DocxAssetResolver } from "../lenses/docx-adapter";
import { record } from "./artifact-content-model";
import {
  artifactBlobSha256,
  downloadDocumentBlob,
  downloadDocumentText,
  escapeDocumentHtml,
  markdownToDocumentHtml,
  sanitizeDocumentHtml,
} from "./artifact-studio-file-utils";
import { ArtifactWorkbar } from "./artifact-workbar";
import { WorkbarCommandControl, isRenderedControl } from "./workbar-controls";
import { useStudioContract } from "./studio-contract";
import { useStudioViewportReady } from "./studio-viewport-ready";
import { readPdfTextPages } from "../editor/pdf-text-pages";
import { imageEmuAttributes, materializeJsonImages } from "../organization/library-import";
import { requestSpectra } from "../data/request";
import { cleanOfficeHtml } from "../rich-content/clipboard";
import { documentReferenceIds } from "./document-reference-ids";
import { entryOf, withStacked } from "../editor/reference-stack";
import { wordFontVariables } from "../editor/word-fonts";
import { wordStyleSheet } from "../editor/word-style-sheet";
import { docxStyleCatalogueSchema } from "../lenses/projection-contracts";
import { pageGeometry, twipsCss, withPreset, type PageGeometry } from "../lenses/page-geometry";
import { DocumentPageChrome, type PageChromeTemplates } from "./document-page-chrome";

/** The paper and its margins as the page's CSS reads them, in Word's own points. */
function pageStyle(geometry: PageGeometry) {
  return {
    "--spectra-page-width": twipsCss(geometry.width),
    "--spectra-page-height": twipsCss(geometry.height),
    "--spectra-page-margin": twipsCss(geometry.left),
    "--spectra-page-margin-top": twipsCss(geometry.top),
    "--spectra-page-margin-right": twipsCss(geometry.right),
    "--spectra-page-margin-bottom": twipsCss(geometry.bottom),
    "--spectra-page-margin-left": twipsCss(geometry.left),
  } as CSSProperties;
}

const NO_SPECULATION: readonly SpeculativeBlockText[] = [];

function documentMarkdown(json: JSONContent) {
  const renderInline = (node: JSONContent): string => {
    if (node.type === "text") {
      let value = node.text ?? "";
      const marks = node.marks ?? [];
      if (marks.some((mark) => mark.type === "code")) value = `\`${value}\``;
      if (marks.some((mark) => mark.type === "bold")) value = `**${value}**`;
      if (marks.some((mark) => mark.type === "italic")) value = `*${value}*`;
      const link = marks.find((mark) => mark.type === "link");
      if (link?.attrs?.href) value = `[${value}](${String(link.attrs.href)})`;
      return value;
    }
    if (node.type === "inlineEquation")
      return `$${String(node.attrs?.latex ?? "")}$`;
    return (node.content ?? []).map(renderInline).join("");
  };
  const render = (node: JSONContent, depth = 0): string => {
    if (node.type === "heading")
      return `${"#".repeat(Number(node.attrs?.level) || 2)} ${renderInline(node)}`;
    if (node.type === "paragraph") return renderInline(node);
    if (node.type === "blockquote")
      return renderInline(node)
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    if (node.type === "bulletList" || node.type === "orderedList")
      return (node.content ?? [])
        .map((item, index) => {
          const prefix = node.type === "orderedList" ? `${index + 1}.` : "-";
          return `${"  ".repeat(depth)}${prefix} ${renderInline(item)}`;
        })
        .join("\n");
    if (node.type === "equation")
      return `$$\n${String(node.attrs?.latex ?? "")}\n$$`;
    if (node.type === "codeBlock")
      return `\`\`\`${String(node.attrs?.language ?? "")}\n${renderInline(node)}\n\`\`\``;
    if (node.type === "callout") return `> ${renderInline(node)}`;
    if (node.type === "table")
      return (node.content ?? [])
        .map(
          (row) => `| ${(row.content ?? []).map(renderInline).join(" | ")} |`,
        )
        .join("\n");
    return (node.content ?? [])
      .map((child) => render(child, depth + 1))
      .join("\n\n");
  };
  return render(json).trim();
}

/** Points, from whatever unit the font-size mark stored. */
/** A document's body text, in points: `--prose-size` on the studio (spectra-document-desk.css). */
const DOCUMENT_BODY_POINTS = 12;

function pointsFromCssSize(value: unknown) {
  if (typeof value !== "string") return null;
  const match = /^(-?[\d.]+)\s*(px|pt|rem|em)?$/.exec(value.trim());
  if (!match) return null;
  const size = Number(match[1]);
  if (!Number.isFinite(size) || size <= 0) return null;
  const unit = match[2] ?? "px";
  if (unit === "pt") return Math.round(size * 10) / 10;
  if (unit === "rem" || unit === "em")
    return Math.round(size * 16 * 0.75 * 10) / 10;
  return Math.round(size * 0.75 * 10) / 10;
}

/** `RRGGBB`, or null when the colour is not something Word can hold literally. */
/** The width a picture takes on the page, as a whole percent of the text column. */
function renderedImagePercent(editor: Editor | null, pos: number) {
  if (!editor) return undefined;
  try {
    const dom = editor.view.nodeDOM(pos);
    const image =
      dom instanceof HTMLImageElement ? dom : dom instanceof HTMLElement ? dom.querySelector("img") : null;
    const page = editor.view.dom as HTMLElement;
    const style = getComputedStyle(page);
    const column = page.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const width = image?.getBoundingClientRect().width ?? 0;
    if (!width || !(column > 0)) return undefined;
    return Math.max(1, Math.min(100, Math.round((width / column) * 100)));
  } catch {
    return undefined;
  }
}

function wordHex(value: unknown) {
  if (typeof value !== "string") return null;
  const hex = value.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return hex.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(hex))
    return hex
      .split("")
      .map((digit) => `${digit}${digit}`)
      .join("")
      .toUpperCase();
  return null;
}

/**
 * The formatting every text run in a block agrees on.
 *
 * Word stores formatting per run and Spectra's lens deliberately writes a
 * paragraph's runs uniformly rather than splitting them, so a value is only
 * reported when the whole block carries it. A half-bold paragraph reports no
 * bold at all, which is what keeps a later save from bolding the other half.
 */
function blockRunFormat(node: JSONContent) {
  const texts: JSONContent[] = [];
  const walk = (candidate: JSONContent) => {
    if (candidate.type === "text") texts.push(candidate);
    for (const child of candidate.content ?? []) walk(child);
  };
  for (const child of node.content ?? []) walk(child);
  if (!texts.length) return undefined;
  const read = (text: JSONContent) => {
    const marks = text.marks ?? [];
    const attributesOf = (type: string) =>
      (marks.find((mark) => mark.type === type)?.attrs ?? {}) as Record<
        string,
        unknown
      >;
    const style = attributesOf("textStyle");
    return {
      bold: marks.some((mark) => mark.type === "bold"),
      italic: marks.some((mark) => mark.type === "italic"),
      underline: marks.some((mark) => mark.type === "underline"),
      strike: marks.some((mark) => mark.type === "strike"),
      fontFamily:
        typeof style.fontFamily === "string" ? style.fontFamily : null,
      fontSizePoints: pointsFromCssSize(style.fontSize),
      color: wordHex(style.color),
      shading: wordHex(attributesOf("highlight").color),
      verticalAlign: marks.some((mark) => mark.type === "superscript")
        ? "superscript"
        : marks.some((mark) => mark.type === "subscript")
          ? "subscript"
          : null,
      smallCaps: marks.some((mark) => mark.type === "smallCaps") || null,
      allCaps: marks.some((mark) => mark.type === "allCaps") || null,
    };
  };
  const first = read(texts[0]!);
  const agreed = <K extends keyof typeof first>(key: K) =>
    texts.every((text) => read(text)[key] === first[key])
      ? first[key]
      : undefined;
  const format: Record<string, unknown> = {};
  for (const key of [
    "bold",
    "italic",
    "underline",
    "strike",
    "fontFamily",
    "fontSizePoints",
    "color",
    "shading",
    "verticalAlign",
    "smallCaps",
    "allCaps",
  ] as const) {
    const value = agreed(key);
    if (value !== undefined) format[key] = value;
  }
  return Object.keys(format).length ? format : undefined;
}

/** Paragraph properties, shaped the way the DOCX lens writes `w:pPr`. */
function blockParagraphFormat(node: JSONContent) {
  return paragraphFormatFromAttrs(node.attrs);
}

/**
 * Adds run and paragraph formatting to the projected blocks.
 *
 * `blocksFromJson` is shared by every artifact type and stays limited to
 * structure and text; formatting is a document concern, so it is attached here
 * instead. The attribute names and units match the DOCX lens exactly, which is
 * what makes bold, a font, a colour, alignment, leading, indent, a border and
 * shading reach a mounted Word file as real `w:rPr`/`w:pPr` properties rather
 * than staying a Spectra-only appearance.
 *
 * Exported because it is the whole of what the studio promises a linked file: if
 * a property the document already had does not survive this function, the next
 * save writes a change nobody asked for.
 */

/** Lays a new reference on an existing card as another tab; false when that card is gone. */
function stackReference(editor: Editor, ontoEmbedId: string, reference: Record<string, unknown>) {
  const entry = entryOf(reference);
  if (!entry) return false;
  return editor
    .chain()
    .command(({ tr }) => {
      let placed = false;
      tr.doc.descendants((node, position) => {
        if (placed) return false;
        if (node.type.name !== "spectraReference" || node.attrs.embedId !== ontoEmbedId) return true;
        tr.setNodeMarkup(position, undefined, withStacked(node.attrs, [entry]));
        placed = true;
        return false;
      });
      return placed;
    })
    .run();
}

export function withDocumentFormatting(
  content: Record<string, unknown>,
  json: JSONContent,
) {
  const blocks = Array.isArray(content.blocks) ? content.blocks : [];
  if (!blocks.length) return content;
  const nodes = Array.isArray(json.content) ? json.content : [];
  // The same id derivation blocksFromJson uses, so a block written without a
  // stable id still lines up with the node it came from.
  const seen = new Set<string>();
  const formatting = new Map<string, Record<string, unknown>>();
  nodes.forEach((node, index) => {
    let id =
      typeof node.attrs?.blockId === "string" && node.attrs.blockId
        ? node.attrs.blockId
        : `block-${index + 1}`;
    if (seen.has(id)) {
      let suffix = 2;
      while (seen.has(`${id}~${suffix}`)) suffix += 1;
      id = `${id}~${suffix}`;
    }
    seen.add(id);
    if (node.type === "table" || node.type === "equation") return;
    const format = blockRunFormat(node);
    formatting.set(id, {
      ...(format ? { format } : {}),
      paragraphFormat: blockParagraphFormat(node),
    });
  });
  return {
    ...content,
    blocks: blocks.map((block) => {
      if (!block || typeof block !== "object") return block;
      const entry = block as Record<string, unknown>;
      const patch =
        typeof entry.id === "string" ? formatting.get(entry.id) : undefined;
      if (!patch) return block;
      return {
        ...entry,
        attrs: { ...record(entry.attrs), ...patch },
      };
    }),
  };
}

type DocumentSelectionEntry = { id: string; binding: CommandBinding };

/**
 * The selection toolbar.
 *
 * It renders *registry bindings*, not its own chains. That is the whole reason
 * it exists in this shape: the floating bar used to hold a second copy of
 * bold/italic/align/highlight and a third copy of the table verbs, so the three
 * surfaces could disagree about what was possible. Now it asks the same
 * availability function the work bar asks, and shows the same sentence when the
 * answer is no.
 */
function DocumentSelectionToolbar({
  entries,
  run,
  availability,
}: {
  entries: readonly DocumentSelectionEntry[];
  run: (id: string, value?: CommandParam) => void;
  availability: (id: string) => { enabled: boolean; reason?: string };
}) {
  return (
    <div
      className="spectra-document-selection-commands"
      role="toolbar"
      aria-label="Selection formatting"
    >
      {entries.map(({ id, binding }) => {
        const state = availability(id);
        if (isRenderedControl(binding))
          return (
            <WorkbarCommandControl
              key={id}
              action={{
                ...binding,
                ...(state.enabled ? {} : { disabled: true }),
                ...(state.reason ? { hint: state.reason } : {}),
              }}
              onEmit={(value) => run(id, value)}
            />
          );
        const Icon = binding.icon;
        return (
          <button
            key={id}
            type="button"
            className="spectra-document-selection-command"
            data-active={binding.active || undefined}
            disabled={!state.enabled}
            title={state.reason ?? binding.hint ?? binding.label}
            aria-label={binding.label}
            aria-pressed={
              binding.active === undefined ? undefined : binding.active
            }
            onClick={() => run(id)}
          >
            {Icon ? <Icon className="h-4 w-4" /> : binding.label}
          </button>
        );
      })}
    </div>
  );
}

/** The floating format bar's own element, which its tools are drawn into. */
function createFormatBarHost() {
  if (typeof document === "undefined") return null;
  const element = document.createElement("div");
  element.className = "spectra-document-selection-toolbar";
  element.style.position = "absolute";
  element.style.visibility = "hidden";
  return element;
}

/** The editor's own form of the saved content, with its Word formatting. */
const editorJsonFrom = (content: unknown, title: string) =>
  withEditorFormatting(documentJsonFromContent(content, title), record(content));
function formatBarShows({ editor: current, state }: { editor: Editor; state: EditorState }) {
  if (!current.isEditable || !formatMenuOpen(state)) return false;
  if (document.querySelector(".slash-command-portal")) return false;
  const selectedNode = (state.selection as { node?: { type: { name: string } } }).node;
  // A selected atom gets its own contextual tab in the bar; only the
  // ones that have something to offer here open the floating bar.
  return (
    !selectedNode ||
    ["table", "tableRow", "image", "nativeDocxImage", "equation", "inlineEquation"].includes(selectedNode.type.name)
  );
}

/**
 * One small editor for the one thing a command needs a word for: a link's
 * address, a picture's alternative text, a header line, a style's name.
 *
 * It appears in the document's own column rather than in a modal, because a
 * dialogue that covers the sentence you are describing is the reason nobody
 * writes alt text. Enter commits, Escape cancels, and the explanation sits above
 * the field instead of in a tooltip nobody opens.
 */
function DocumentInlinePanel({
  label,
  detail,
  value,
  placeholder,
  multiline = false,
  lines = false,
  confirmLabel,
  onChange,
  onCancel,
  onConfirm,
  children,
}: {
  label: string;
  detail?: string;
  value: string;
  placeholder: string;
  multiline?: boolean;
  /** One box for each line the text already has: the lines are the file's own, so none is added or run together. */
  lines?: boolean;
  confirmLabel: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  const line = (text: string, change: (next: string) => void, index?: number, of = 1) => (
    <input
      key={index}
      autoFocus={!index}
      value={text}
      placeholder={placeholder}
      aria-label={of > 1 ? `${label}, line ${(index ?? 0) + 1}` : label}
      onChange={(event) => change(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onConfirm();
        }
        if (event.key === "Escape") onCancel();
      }}
    />
  );
  const rows = lines ? value.split("\n") : [value];
  return (
    <div
      className="spectra-document-inline-panel"
      data-fields={children ? "" : undefined}
      role="group"
      aria-label={label}
    >
      <span>
        <strong>{label}</strong>
        {detail ? <small>{detail}</small> : null}
      </span>
      {multiline ? (
        <textarea
          autoFocus
          rows={2}
          value={value}
          placeholder={placeholder}
          aria-label={label}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") onCancel();
          }}
        />
      ) : rows.length > 1 ? (
        <div className="spectra-document-inline-lines">
          {rows.map((text, index) => line(text, (next) => onChange(rows.with(index, next).join("\n")), index, rows.length))}
        </div>
      ) : (
        line(value, onChange)
      )}
      {children}
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      <button type="button" data-confirm-panel="" onClick={onConfirm}>
        {confirmLabel}
      </button>
    </div>
  );
}

type DocumentMode = "write" | "read" | "review" | "focus";

/**
 * Puts a block's stored formatting back onto the editor node.
 *
 * The other direction of `withDocumentFormatting`. Without it a mounted Word
 * file would open flat — every heading the same weight, every paragraph
 * left-aligned and single-spaced — and the first save would then write that
 * flatness back over the file. `documentJsonFromContent` is shared with the
 * other artifact types, so the document-specific half is applied here.
 */
function withEditorFormatting(
  json: JSONContent,
  content: Record<string, unknown>,
) {
  const blocks = Array.isArray(content.blocks) ? content.blocks : [];
  if (!blocks.length || !Array.isArray(json.content)) return json;
  const attrsById = new Map<string, Record<string, unknown>>();
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const entry = block as Record<string, unknown>;
    if (typeof entry.id !== "string" || !entry.id) continue;
    const attrs = record(entry.attrs);
    if (attrs.format || attrs.paragraphFormat) attrsById.set(entry.id, attrs);
  }
  if (!attrsById.size) return json;
  const markFor = (type: string, attrs?: Record<string, unknown>) =>
    attrs ? { type, attrs } : { type };
  return {
    ...json,
    content: json.content.map((node) => {
      const blockId =
        typeof node.attrs?.blockId === "string" ? node.attrs.blockId : "";
      const stored = blockId ? attrsById.get(blockId) : undefined;
      if (!stored) return node;
      const runFormat = record(stored.format);
      const paragraphFormat = record(stored.paragraphFormat);
      const style: Record<string, unknown> = {
        ...(typeof runFormat.fontFamily === "string"
          ? { fontFamily: runFormat.fontFamily }
          : {}),
        ...(Number(runFormat.fontSizePoints) > 0
          ? { fontSize: `${Number(runFormat.fontSizePoints)}pt` }
          : {}),
        ...(typeof runFormat.color === "string"
          ? { color: `#${runFormat.color}` }
          : {}),
      };
      const marks = [
        ...(runFormat.bold === true ? [markFor("bold")] : []),
        ...(runFormat.italic === true ? [markFor("italic")] : []),
        ...(runFormat.underline === true ? [markFor("underline")] : []),
        ...(runFormat.strike === true ? [markFor("strike")] : []),
        ...(Object.keys(style).length ? [markFor("textStyle", style)] : []),
        ...(typeof runFormat.shading === "string"
          ? [markFor("highlight", { color: `#${runFormat.shading}` })]
          : []),
      ];
      const attrs = {
        ...node.attrs,
        ...paragraphAttrsFromFormat(paragraphFormat),
      };
      // Marks are applied to the text the block already holds; nothing is
      // inserted, so a block with no text keeps its shape. A run that already
      // has a mark of its own keeps it.
      const applyMarks = (child: JSONContent): JSONContent =>
        child.type === "text"
          ? {
              ...child,
              marks: [
                ...(child.marks ?? []),
                ...marks.filter((mark) => !child.marks?.some((own) => own.type === mark.type)),
              ],
            }
          : {
              ...child,
              ...(child.content
                ? { content: child.content.map(applyMarks) }
                : {}),
            };
      return {
        ...node,
        attrs,
        ...(marks.length && node.content
          ? { content: node.content.map(applyMarks) }
          : {}),
      };
    }),
  };
}

/**
 * Exported as a leaf so surfaces outside the studio shell — the landing story
 * among them — render the one real document view rather than a lookalike.
 * It takes its content as a prop and owns no data acquisition.
 */
/** A DOM range over document positions, or null when the view cannot map them. */
function documentDomRange(editor: Editor, { from, to }: { from: number; to: number }) {
  try {
    const start = editor.view.domAtPos(from);
    const end = editor.view.domAtPos(to);
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    return range;
  } catch {
    return null;
  }
}

/** Scrolls a match to the middle of the page without moving focus. */
function revealDocumentRange(editor: Editor, match: { from: number; to: number }) {
  let top: number;
  try {
    top = editor.view.coordsAtPos(match.from).top;
  } catch {
    return;
  }
  // The nearest scrolling ancestor of the page, moved so the match sits in its middle.
  const scroller = scrollerOf(editor.view.dom as HTMLElement);
  const frame = scroller ?? document.scrollingElement;
  if (!frame) return;
  const box = scroller ? scroller.getBoundingClientRect() : { top: 0, height: window.innerHeight };
  frame.scrollTop += top - (box.top + box.height / 2);
}

/** Paints find matches with the CSS highlight registry; returns the cleanup. */
function paintFindMatches(ranges: readonly (Range | null)[], current: number) {
  const registry = (globalThis.CSS as { highlights?: Map<string, unknown> } | undefined)?.highlights;
  const HighlightType = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
  if (!registry || !HighlightType) return undefined;
  const all = ranges.filter((range): range is Range => range !== null);
  registry.set("spectra-find", new HighlightType(...all));
  const active = ranges[current];
  if (active) registry.set("spectra-find-current", new HighlightType(active));
  else registry.delete("spectra-find-current");
  return () => {
    registry.delete("spectra-find");
    registry.delete("spectra-find-current");
  };
}

/** Runs now, or as soon as the editor has drawn its page: it says so without a render of its own. */
function whenDrawn(editor: Editor | null, run: (editor: Editor) => void) {
  if (!editor || editor.isDestroyed) return;
  if (editor.isInitialized) return void run(editor);
  const start = () => run(editor);
  editor.on("create", start);
  return () => void editor.off("create", start);
}

/**
 * Drawn again only when something it is given changes: the studio around it is
 * redrawn by every keystroke, save and presence beat, and a long document must not be.
 */
export const DocumentStudio = memo(function DocumentStudio({
  artifactId,
  title,
  content,
  onChange,
  onBeforeNativeExport,
  aiChangedPaths = [],
  readOnly = false,
  nativeReadOnlyRegionIds = [],
  collaborationDocument,
  binding = false,
  contentIsProvisional = false,
  speculation = NO_SPECULATION,
  onLocalCollaborativeChange,
  header,
  mode = "tab",
  wordConflicts,
  suggestions,
}: {
  artifactId: string;
  title: string;
  content: unknown;
  onChange: (content: unknown) => void;
  onBeforeNativeExport?: () => Promise<boolean>;
  aiChangedPaths?: string[];
  readOnly?: boolean;
  nativeReadOnlyRegionIds?: string[];
  collaborationDocument?: Y.Doc;
  /** The live room is still arriving: hold typing so it lands in the bound editor. */
  binding?: boolean;
  contentIsProvisional?: boolean;
  /** Blocks a collaborator is writing right now, as they have them. */
  speculation?: readonly SpeculativeBlockText[];
  onLocalCollaborativeChange?: (userInitiated?: boolean) => void;
  header: ReactNode;
  mode?: "split" | "tab";
  /** Paragraphs Word and Spectra both changed, shown where they are with a choice on each. */
  wordConflicts?: {
    conflicts: readonly InPlaceConflict[];
    application: string;
    onChoose: (regionId: string, choice: WordConflictChoice) => void;
  };
  /** Edits Spectra suggests, drawn where they would go. */
  suggestions?: DocumentSuggestions;
}) {
  const studioContract = useStudioContract();
  const strictNative = studioContract.compatibilityProfile === "strict-native";
  const createReference = useMutation(api.artifactEmbeds.create);
  const migrateLegacyReference = useMutation(api.artifactEmbeds.migrateLegacy);
  const removeReference = useMutation(api.artifactEmbeds.remove);
  const restoreReference = useMutation(api.artifactEmbeds.restore);
  const migratingLegacyReferencesRef = useRef(new Set<string>());
  const referenceLifecycleRef = useRef(new Map<string, Promise<void>>());
  const enqueueReferenceLifecycle = useCallback(
    (embedId: string, action: () => Promise<unknown>) => {
      const prior =
        referenceLifecycleRef.current.get(embedId) ?? Promise.resolve();
      const next = prior
        .catch(() => undefined)
        .then(async () => {
          await action();
        })
        .finally(() => {
          if (referenceLifecycleRef.current.get(embedId) === next)
            referenceLifecycleRef.current.delete(embedId);
        });
      referenceLifecycleRef.current.set(embedId, next);
      return next;
    },
    [],
  );
  const nativeReadOnlyKey = nativeReadOnlyRegionIds.join("|");
  const onLocalCollaborativeChangeRef = useRef(onLocalCollaborativeChange);
  onLocalCollaborativeChangeRef.current = onLocalCollaborativeChange;
  const contentRef = useRef(content);
  contentRef.current = content;
  const { preferences } = useSpectraPreferences();
  // While the live room is on its way a long document shows its first screens
  // only; the room's copy, or the whole saved one, takes its place.
  const [roomIsLate, setRoomIsLate] = useState(false);
  useEffect(() => {
    if (!binding) return;
    const timer = window.setTimeout(() => setRoomIsLate(true), FIRST_SCREEN_MS);
    return () => window.clearTimeout(timer);
  }, [binding]);
  const firstScreens = useMemo(
    () => (binding && !roomIsLate && !collaborationDocument ? firstScreenContent(content) : null),
    [binding, collaborationDocument, content, roomIsLate],
  );
  const opening = firstScreens !== null;
  const [importing, setImporting] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  // Choosing the heading a cross-reference points at, from the outline.
  const [referencePick, setReferencePick] = useState<{ at: number } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findDraft, setFindDraft] = useState("");
  const [findOptions, setFindOptions] = useState<FindOptions>({});
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [replaceDraft, setReplaceDraft] = useState("");
  const [findCursor, setFindCursor] = useState(0);
  const sharingRole = readOnly ? "read_only" : "edit";
  const documentModes = availableWorkModes("document", sharingRole);
  const canPreviewAsReader = documentModes.some(
    (entry) => entry.id === "preview_as_reader",
  );
  /** Owners always enter the authoring surface. Reader preview and Focus are
   * actions inside the overflow, never peer tabs competing with editing. */
  const [chosenMode, setDocMode] = useState<DocumentMode>("write");
  // Without edit access the page reads; it writes again the moment access
  // arrives (it is often still loading when the studio opens).
  const docMode: DocumentMode = readOnly && chosenMode !== "review" ? "read" : chosenMode;
  const focusMode = docMode === "focus";
  const [canvasChoice, setPageLayout] = useDocumentCanvas(artifactId);
  // Pages side by side need the width of the full screen; the side panel
  // keeps the page view until the work is opened full.
  const pageLayout = canvasChoice === "spread" && mode === "split" ? "page" : canvasChoice;
  const deskRef = useRef<HTMLElement>(null);
  const [importReport, setImportReport] = useState<string>();
  const [importError, setImportError] = useState<string>();
  const createLiveReference = useCallback(
    async ({
      sourceArtifactId,
      containerRegionId = "artifact:structure",
      target,
    }: {
      sourceArtifactId: string;
      containerRegionId?: string;
      target?: {
        workType: string;
        kind: string;
        path: string[];
        stableIds?: Record<string, string>;
        fallbackExcerpt?: string;
        schemaVersion: number;
      };
    }): Promise<ReferenceNode> => {
      const interaction = "interact" as const;
      const result = await createReference({
        containerType: "artifact",
        containerId: artifactId,
        containerRegionId,
        sourceArtifactId: sourceArtifactId as Id<"spectraArtifacts">,
        mode: "compact",
        interaction,
        versionPolicy: "live",
        contextPolicy: "summary",
        displayPreferences: target
          ? {
              sourceWorkType: target.workType,
              anchorKind: target.kind,
              sourceAnchor: target,
            }
          : undefined,
      });
      return {
        embedId: result.embedId,
        containerType: "artifact",
        containerId: artifactId,
        containerRegionId,
        sourceArtifactId,
        mode: "compact",
        interaction,
        versionPolicy: "live",
        contextPolicy: "summary",
        displayPreferences: target
          ? {
              sourceWorkType: target.workType,
              anchorKind: target.kind,
              sourceAnchor: target,
            }
          : undefined,
        state: "ready",
      };
    },
    [artifactId, createReference],
  );
  const nativeBinding = useMemo(() => record(record(content).nativeBinding), [content]);
  // A Word document draws its own type: its default style, headings and named
  // paragraph styles, scoped to this page.
  const wordStyleScope = artifactId.replace(/[^A-Za-z0-9_-]/g, "");
  const wordCatalogue = useMemo(() => {
    const parsed = docxStyleCatalogueSchema.safeParse(record(content).styles);
    return parsed.success ? parsed.data : undefined;
  }, [content]);
  const wordStyleChoices = useMemo(() => wordStyleOptions(wordCatalogue), [wordCatalogue]);
  const captionStyleId = useMemo(
    () => (wordCatalogue ? Object.entries(wordCatalogue.paragraph).find(([, style]) => style.role === "caption")?.[0] : undefined),
    [wordCatalogue],
  );
  const wordStyles = useMemo(
    () => wordStyleSheet(wordCatalogue, `.document-page[data-word-styles="${wordStyleScope}"] .ProseMirror`, { ownQuotes: nativeBinding.format !== "docx" }),
    [nativeBinding, wordCatalogue, wordStyleScope],
  );
  const nativePlaceholders = useMemo(() => {
    return Array.isArray(nativeBinding.nativePlaceholders)
      ? nativeBinding.nativePlaceholders.flatMap((value) => {
          const placeholder = record(value);
          return typeof placeholder.label === "string" &&
            typeof placeholder.detail === "string"
            ? [
                {
                  id:
                    typeof placeholder.id === "string"
                      ? placeholder.id
                      : placeholder.label,
                  label: placeholder.label,
                  detail: placeholder.detail,
                },
              ]
            : [];
        })
      : [];
  }, [nativeBinding]);
  const wordRevisions = useMemo(() => {
    return Array.isArray(nativeBinding.wordRevisions)
      ? nativeBinding.wordRevisions.flatMap((value) => {
          const mark = record(value);
          return typeof mark.id === "string" &&
            typeof mark.kind === "string" &&
            typeof mark.text === "string"
            ? [
                {
                  id: mark.id,
                  kind: mark.kind,
                  author: typeof mark.author === "string" ? mark.author : undefined,
                  date: typeof mark.date === "string" ? mark.date : undefined,
                  text: mark.text,
                },
              ]
            : [];
        })
      : [];
  }, [nativeBinding]);
  const wordComments = useMemo(() => {
    return Array.isArray(nativeBinding.wordComments)
      ? nativeBinding.wordComments.flatMap((value) => {
          const comment = record(value);
          return typeof comment.id === "string" && typeof comment.text === "string"
            ? [
                {
                  id: comment.id,
                  author:
                    typeof comment.author === "string" ? comment.author : undefined,
                  date: typeof comment.date === "string" ? comment.date : undefined,
                  text: comment.text,
                },
              ]
            : [];
        })
      : [];
  }, [nativeBinding]);
  const wordNotes = useMemo(() => {
    return Array.isArray(nativeBinding.wordNotes)
      ? nativeBinding.wordNotes.flatMap((value) => {
          const note = record(value);
          return typeof note.id === "string" &&
            (note.type === "footnote" || note.type === "endnote") &&
            typeof note.text === "string"
            ? [{ id: note.id, type: note.type as "footnote" | "endnote", text: note.text }]
            : [];
        })
      : [];
  }, [nativeBinding]);
  const [pendingTemplate, setPendingTemplate] = useState<
    "notes" | "essay" | "lab" | null
  >(null);
  const importRef = useRef<HTMLInputElement>(null);
  const studioRef = useRef<HTMLDivElement>(null);
  /*
   * What came over from the Word file but Spectra keeps as it is (a part it
   * cannot edit yet) looks like the rest of the page. A right-click on it says
   * so, and a file kept in sync with a computer can show every such part
   * until asked to stop.
   */
  const [keptMenu, setKeptMenu] = useState<{ x: number; y: number } | null>(null);
  const [showKept, setShowKept] = useState(false);
  const syncedFile = strictNative || nativeReadOnlyRegionIds.length > 0;
  useEffect(() => {
    const root = studioRef.current;
    if (!root) return;
    const onContextMenu = (event: MouseEvent) => {
      if (event.shiftKey || !(event.target instanceof Element)) return;
      const kept = event.target.closest('.ProseMirror [data-native-read-only="true"]');
      if (!kept || kept.matches("img")) return;
      event.preventDefault();
      event.stopPropagation();
      setKeptMenu({ x: event.clientX, y: event.clientY });
    };
    root.addEventListener("contextmenu", onContextMenu, true);
    return () => root.removeEventListener("contextmenu", onContextMenu, true);
  }, []);
  const editorReadyForUserChanges = useRef(false);
  const lastDecorationKeyRef = useRef<string>("");
  /** What the editor shows now: a saved content and title, or its own document. Compared only when something else arrives. */
  const shownRef = useRef<{ content: unknown; title: string } | { json: JSONContent }>({ content, title });
  /** The content this editor last handed to onChange: when it comes straight back, there is nothing to apply. */
  const emittedContentRef = useRef<unknown>(null);
  const lastBoundJsonRef = useRef<JSONContent | null>(null);
  /** Filled once the command set exists; the slash menu reads it on each open. */
  const slashDispatchRef = useRef<SlashCommandDispatcher>({
    run: () => undefined,
    availability: () => ({ enabled: false }),
  });
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [spellcheckOn, setSpellcheckOn] = useState(true);
  const [proofingReviewOpen, setProofingReviewOpen] = useState(false);
  // Proofing reads these from the editor's plugin, which outlives the render that made it.
  const proofingOn = useLatest(spellcheckOn);
  const proofingDocument = useLatest(artifactId);
  // The card a click on a marked word opens: what is wrong, what to put instead, and leaving it be.
  const [proofCard, setProofCard] = useState<{ finding: ProofFinding & { offers: string[] }; at: { x: number; y: number } } | null>(null);
  const openProofCard = useRef((finding: ProofFinding & { offers: string[] }, at: { x: number; y: number }) => setProofCard({ finding, at }));
  const [revisionsOpen, setRevisionsOpen] = useState(false);
  const [academicDraft, setAcademicDraft] = useState<{ kind: "comment" | "revision" | "citation"; anchor: WordTextAnchor; text: string; author: string; year: string; pages: string; url: string; citationId?: string; expectedText?: string; source?: WordSource } | null>(null);
  const [academicError, setAcademicError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  /** Small in-canvas editors, each opened by its command and nothing else. */
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [altDraft, setAltDraft] = useState<string | null>(null);
  const [chromeDraft, setChromeDraft] = useState<{
    slot: "header" | "footer";
    text: string;
  } | null>(null);
  const [styleDraft, setStyleDraft] = useState<string | null>(null);
  /**
   * Page setup travels in the document's own content, beside the blocks, so a
   * reopened document keeps its paper and margins. `documentContentFromJson`
   * spreads the previous record, so this key survives every text edit.
   */
  const pageSetup = useMemo(() => {
    const stored = record(record(content).pageSetup);
    const columns = Number(stored.columns);
    return {
      size: typeof stored.size === "string" ? stored.size : "a4",
      orientation:
        stored.orientation === "landscape"
          ? ("landscape" as const)
          : ("portrait" as const),
      margins: typeof stored.margins === "string" ? stored.margins : "normal",
      columns:
        Number.isFinite(columns) && columns > 0 ? Math.min(3, columns) : 1,
      header: typeof stored.header === "string" ? stored.header : "",
      footer: typeof stored.footer === "string" ? stored.footer : "",
      // Word's exact paper and margins, and its header and footer as each page draws them.
      ...(stored.page && typeof stored.page === "object" ? { page: stored.page as Partial<PageGeometry> } : {}),
      ...(stored.chrome && typeof stored.chrome === "object" ? { chrome: stored.chrome as PageChromeTemplates } : {}),
    };
  }, [content]);
  const geometry = useMemo(() => pageGeometry(pageSetup), [pageSetup]);
  /** What each sheet's margins carry: Word's header and footer, else Spectra's running head and foot. */
  const chromeTemplates = useMemo<PageChromeTemplates>(() => {
    const own = pageSetup.chrome ?? {};
    return {
      header: own.header ?? (pageSetup.header || undefined),
      footer: own.footer ?? (pageSetup.footer ? pageSetup.footer.split("\n").map((line) => `\t${line}`).join("\n") : undefined),
      ...(own.firstHeader !== undefined ? { firstHeader: own.firstHeader } : {}),
      ...(own.firstFooter !== undefined ? { firstFooter: own.firstFooter } : {}),
      ...(own.evenHeader !== undefined ? { evenHeader: own.evenHeader } : {}),
      ...(own.evenFooter !== undefined ? { evenFooter: own.evenFooter } : {}),
    };
  }, [pageSetup]);
  /** Named styles this document defines, over and above the built-in six. */
  const namedStyles = useMemo(() => {
    const stored = record(content).namedStyles;
    return Array.isArray(stored)
      ? stored.flatMap((value) => {
          const style = record(value);
          return typeof style.id === "string" && typeof style.label === "string"
            ? [{ id: style.id, label: style.label, attrs: record(style.attrs) }]
            : [];
        })
      : [];
  }, [content]);

  useEffect(() => {
    if (!focusMode) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      const root = studioRef.current;
      // Escape in a work edited in place inside this document is that work's,
      // and this document's Escape is not a host's or another copy's.
      const unfocused =
        event.target === document.body || event.target === document.documentElement;
      const ours =
        eventBelongsToFocusedStudio(event, artifactId, root) ||
        (unfocused && !root?.closest("[data-embed-editor]"));
      if (!ours) return;
      event.preventDefault();
      event.stopPropagation();
      setDocMode("write");
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [artifactId, focusMode]);

  // A member's copy of an assignment set to "only the answer boxes" takes edits there alone (11-sharing.md).
  // A copy that is no stored work (the fidelity lab's) has no assignment to ask about.
  const assignment = useSideQuery(api.assignments.forArtifact, useAuthedArgs(/^[a-z0-9]{20,}$/.test(artifactId) ? { artifactId: artifactId as Id<"spectraArtifacts"> } : "skip"));
  const answersOnly = assignment?.as === "member" && assignment.answersOnly === true;
  const [answersLocked] = useState(() => ({ current: false }));
  useEffect(() => {
    answersLocked.current = answersOnly;
  }, [answersLocked, answersOnly]);
  // The extension holds this box for the editor's life; the handler in it is replaced each render.
  const formatPainterAllowed = useRef({ edit: !readOnly, lists: !strictNative });
  const [wordConflictChoose] = useState<{ current: ((regionId: string, choice: WordConflictChoice) => void) | null }>(() => ({ current: null }));
  const onWordConflictChoose = wordConflicts?.onChoose;
  useEffect(() => {
    wordConflictChoose.current = onWordConflictChoose ?? null;
  }, [onWordConflictChoose, wordConflictChoose]);
  // A page bound to the room holds the finished words from its first frame: what is still being written is told to it as it opens.
  const roomSpeculation = collaborationDocument ? speculation : NO_SPECULATION;
  const [speculationAtStart] = useState(() => ({ current: roomSpeculation }));
  useEffect(() => {
    speculationAtStart.current = roomSpeculation;
  }, [roomSpeculation, speculationAtStart]);
  const [suggestionHands] = useState<{ current: DocumentSuggestions | undefined }>(() => ({ current: undefined }));
  useEffect(() => {
    suggestionHands.current = suggestions;
  }, [suggestionHands, suggestions]);
  // Selected text, so the status rail counts what is selected instead of the whole document.
  const [selectedText, setSelectedText] = useState<string | null>(null);
  const [formatBarHost] = useState(createFormatBarHost);
  // Read once for each editor that is built, never on a render.
  const openingJson = useMemo(
    () =>
      collaborationDocument
        ? undefined
        : opening
          ? editorJsonFrom(firstScreens, title)
          : (lastBoundJsonRef.current ?? editorJsonFrom(content, title)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the same list the editor is built again for
    [collaborationDocument, nativeReadOnlyKey, opening, strictNative],
  );
  const editor = useEditor(
    {
      extensions: [
        ...documentSchemaExtensions({
          collaborative: Boolean(collaborationDocument),
          nativeReadOnlyBlockIds: nativeReadOnlyRegionIds,
        }),
        LocalTrailingParagraph,
        ...(collaborationDocument
          ? [
              Collaboration.configure({
                fragment: collaborationDocument.getXmlFragment(
                  "spectra:document-v2",
                ),
              }),
              KeepClick.configure({ document: collaborationDocument }),
            ]
          : []),
        LinkOpener,
        AnswerLock.configure({ locked: () => answersLocked.current }),
        DocumentTab,
        DragHandle,
        CodeBlockCopy,
        FormatMenu,
        FormatBar.configure({ element: () => formatBarHost, shows: formatBarShows }),
        Autocorrect,
        Proofing.configure({
          enabled: () => proofingOn.current && !answersLocked.current,
          documentId: () => proofingDocument.current,
          language: () => (/^es/i.test(writersLanguage()) ? "es" : /^fr/i.test(writersLanguage()) ? "fr" : "en"),
          onOpen: (finding, at) => openProofCard.current(finding, at),
        }),
        PageFlow,
        AiRegionDecoration,
        AiSpeculationDecoration.configure({ initial: () => speculationAtStart.current }),
        SuggestedEditDecoration.configure({ answer: (id, given) => suggestionHands.current?.onAnswer(id, given), fits: (ids) => suggestionHands.current?.onFits(ids) }),
        WordConflictDecoration.configure({ choose: (regionId, choice) => wordConflictChoose.current?.(regionId, choice) }),
        FormatPainter.configure({ allowed: () => formatPainterAllowed.current }),
        AiTextResolve,
        SpectraTiptapAutocomplete.configure({
          enabled:
            preferences.writing.smartCompletion &&
            preferences.writing.longFormSuggestions &&
            !readOnly,
          delayMs: preferences.writing.delayMs,
        }),
        QuietPlaceholder.configure({ placeholder: "Type / for commands" }),
        SlashCommand.configure({
          suggestion: {
            char: "/",
            startOfLine: false,
            render: createSlashCommandRenderer,
            // The menu is a *view of the registry*: every entry names a command
            // id and runs through the same dispatcher the work bar uses, so
            // `/table` and the Insert tab can never disagree (C1). The ref keeps
            // the editor out of the dependency list — a stale closure here would
            // silently freeze the menu on the first render's availability.
            items: ({ query }: { query: string }) =>
              filterSlashCommands(
                documentSlashItems(slashDispatchRef.current),
                query,
              ),
          },
        }),
        // TipTap packages resolve through mixed @tiptap/core versions in this
        // workspace; cast keeps the editor API usable under production typecheck.
      ] as never[],
      // Away from the room it shows the newest thing this page saw, never the
      // version it first opened with.
      content: openingJson,
      editable: !readOnly,
      immediatelyRender: false,
      editorProps: {
        // Word's lists and markup made plain HTML, so a paste from Word keeps its shape.
        transformPastedHTML: cleanOfficeHtml,
        attributes: {
          "data-work-id": artifactId,
          class:
            "spectra-prose spectra-composer-clearance min-h-full px-2 pt-2 outline-none",
        },
        handleDOMEvents: {
          // `immediatelyRender: false` can leave `editor.isInitialized` false
          // on the first effect. A once-listener that never attaches would
          // skip onUpdate forever: the table cell would change on screen and
          // in Yjs while native materialize never ran. Mark readiness on the
          // same DOM events ProseMirror uses to create the user transaction.
          pointerdown: () => {
            editorReadyForUserChanges.current = true;
            return false;
          },
          keydown: () => {
            editorReadyForUserChanges.current = true;
            return false;
          },
          beforeinput: () => {
            editorReadyForUserChanges.current = true;
            return false;
          },
        },
        handlePaste: (view, event) => {
          const target = parseSpectraWorkUrl(
            event.clipboardData?.getData("text/plain") ?? "",
          );
          const nodeType = view.state.schema.nodes.spectraReference;
          if (!target || !nodeType) return false;
          if (strictNative) {
            toast.error(
              "An Office file holds only what Office can, so artifacts can't be embedded in it.",
            );
            return true;
          }
          void createLiveReference({
            sourceArtifactId: target.workId,
            target: target.fragment
              ? {
                  workType: "document",
                  kind: "fragment",
                  path: [target.fragment],
                  schemaVersion: 1,
                }
              : undefined,
          })
            .then((reference) => {
              if (view.isDestroyed) {
                void removeReference({
                  embedId: reference.embedId as Id<"artifactEmbeds">,
                });
                return;
              }
              const node = nodeType.create(reference);
              // An embed is the writer's change, even before the first key.
              editorReadyForUserChanges.current = true;
              view.dispatch(
                view.state.tr.replaceSelectionWith(node).scrollIntoView(),
              );
            })
            .catch((error) =>
              toast.error(
                describeFailure(error, { fallback: "The embed could not be added." }).message,
              ),
            );
          return true;
        },
      },
      onUpdate: ({ editor, transaction }) => {
        // The first screens stand in for the document; they are never saved as it.
        if (opening) return;
        const referenceMigration = Boolean(
          transaction.getMeta("spectra-reference-migration"),
        );
        if (
          (!editorReadyForUserChanges.current && !referenceMigration && !transaction.getMeta("spectra-embed-restored")) ||
          readOnly ||
          !transaction.docChanged
        )
          return;
        const localChange =
          !collaborationDocument ||
          isLocalCollaborativeDocumentChange(transaction);
        if (localChange) {
          const before = documentReferenceIds(transaction.before);
          const after = documentReferenceIds(transaction.doc);
          for (const embedId of before)
            if (!after.has(embedId))
              void enqueueReferenceLifecycle(embedId, () =>
                removeReference({
                  embedId: embedId as Id<"artifactEmbeds">,
                }),
              ).catch((error) =>
                toast.error(
                  describeFailure(error, { fallback: "The embed could not be removed." }).message,
                ),
              );
          for (const embedId of after)
            if (!before.has(embedId))
              void enqueueReferenceLifecycle(embedId, () =>
                restoreReference({
                  embedId: embedId as Id<"artifactEmbeds">,
                }),
              ).catch((error) =>
                toast.error(
                  describeFailure(error, { fallback: "The embed could not be restored." }).message,
                ),
              );
        }
        if (collaborationDocument) {
          if (localChange) onLocalCollaborativeChangeRef.current?.();
          return;
        }
        const nextJson = editor.getJSON();
        shownRef.current = { json: nextJson };
        const nextContent = withDocumentFormatting(
          documentContentFromJson(nextJson, contentRef.current),
          nextJson,
        );
        emittedContentRef.current = nextContent;
        onChange(nextContent);
      },
      onSelectionUpdate: ({ editor }) => {
        const { from, to, empty } = editor.state.selection;
        const picked = empty ? null : editor.state.doc.textBetween(Math.min(from, to), Math.max(from, to), "\n");
        startTransition(() => setSelectedText(picked));
        const ranges: Array<{
          blockId: string;
          startOffset: number;
          endOffset: number;
        }> = [];
        let primaryBlockId: string | undefined;
        let caretOffset = 0;
        editor.state.doc.nodesBetween(from, Math.max(from, to), (node, pos) => {
          if (typeof node.attrs?.blockId !== "string" || !node.attrs.blockId)
            return;
          const blockStart = pos + 1;
          const blockEnd = pos + node.nodeSize - 1;
          const startOffset = Math.max(0, Math.min(from, to) - blockStart);
          const endOffset = Math.max(
            startOffset,
            Math.min(blockEnd, Math.max(from, to)) - blockStart,
          );
          if (!primaryBlockId) {
            primaryBlockId = node.attrs.blockId;
            caretOffset = startOffset;
          }
          ranges.push({
            blockId: node.attrs.blockId,
            startOffset,
            endOffset,
          });
        });
        const text = empty ? "" : editor.state.doc.textBetween(from, to, "\n");
        const firstRange = ranges[0];
        const relative =
          collaborationDocument && firstRange
            ? createDocumentRelativeSelection(
                collaborationDocument,
                firstRange.blockId,
                firstRange.startOffset,
                firstRange.endOffset,
              )
            : null;
        editor.view.dom.dispatchEvent(
          new CustomEvent("spectra-presence-selection", {
            bubbles: true,
            detail: {
              kind: "text",
              collapsed: empty,
              ...(text ? { text: text.slice(0, 280) } : {}),
              ranges,
              ...(relative ? { relative } : {}),
              caretOffset,
              primaryBlockId,
            },
          }),
        );
      },
    },
    [
      collaborationDocument,
      createLiveReference,
      enqueueReferenceLifecycle,
      nativeReadOnlyKey,
      opening,
      removeReference,
      restoreReference,
      strictNative,
    ],
  );

  // TipTap 3 no longer re-renders on every transaction, so the studio draws
  // again when what its bars show about the caret changes (documentChromeKey):
  // a picture opens the Image tab, bold lights up. A letter changes none of it.
  const [, setChromeKey] = useState("");
  const findOpenRef = useLatest(findOpen);
  const documentVersion = useRef(0);
  // Enter after a styled Word paragraph follows the style's own "next".
  useEffect(() => {
    const storage = (editor?.storage as unknown as Record<string, { nextStyle?: Map<string, string | null>; defaultStyle?: string | null }> | undefined)?.spectraParagraphFrame;
    if (!storage) return;
    storage.defaultStyle = wordCatalogue?.defaultStyleId ?? null;
    if (!wordCatalogue) return;
    storage.nextStyle = new Map(
      Object.entries(wordCatalogue.paragraph).map(([id, style]) => {
        const next = style.next ?? id;
        return [id, next === wordCatalogue.defaultStyleId ? null : next] as const;
      }),
    );
  }, [editor, wordCatalogue]);

  useEffect(() => {
    if (!editor) return;
    let frame = 0;
    let rest = 0;
    // The bars follow the caret at low priority: React may drop a frame of
    // this big tree to keep the next keystroke on time (DOC-1). An open
    // find bar follows every change to the words it searches.
    const follow = () => {
      if (editor.isDestroyed) return;
      const key = `${documentChromeKey(editor)}${findOpenRef.current ? documentVersion.current += 1 : ""}`;
      startTransition(() => setChromeKey(key));
    };
    const schedule = ({ transaction }: { transaction: Transaction }) => {
      if (!transaction.selectionSet && !transaction.storedMarksSet && !transaction.docChanged) return;
      if (frame) return;
      // Typing changes little in the bars, so they catch up a few times a second; a click or a format shows at once.
      const typing = transaction.docChanged && !transaction.storedMarksSet && transaction.selection.empty && transaction.steps.every((step) => step instanceof ReplaceStep);
      if (typing) {
        rest ||= window.setTimeout(() => {
          rest = 0;
          follow();
        }, TYPING_REST_MS);
        return;
      }
      window.clearTimeout(rest);
      rest = 0;
      frame = requestAnimationFrame(() => {
        frame = 0;
        follow();
      });
    };
    editor.on("transaction", schedule);
    return () => {
      editor.off("transaction", schedule);
      window.clearTimeout(rest);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [editor, findOpenRef]);

  // The academic lists (revisions, comments, notes, citations) are read from
  // the whole document. Built on every render they cost a big document a
  // full JSON walk per frame of typing (DOC-1); now once the typing settles.
  const [settledDoc, setSettledDoc] = useState(0);
  useEffect(() => {
    if (!editor) return;
    let timer = 0;
    const settle = () => {
      window.clearTimeout(timer);
      // Words that arrive before anyone types (the page opening) are read at once.
      timer = window.setTimeout(
        () => startTransition(() => setSettledDoc((version) => version + 1)),
        editorReadyForUserChanges.current ? ACADEMIC_SETTLE_MS : 0,
      );
    };
    editor.on("update", settle);
    return () => {
      editor.off("update", settle);
      window.clearTimeout(timer);
    };
  }, [editor]);
  const academicBlocks = useMemo(
    () => (editor && !editor.isDestroyed ? documentBlocksFromJson(editor.getJSON()) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- settledDoc is the document's settled version
    [editor, settledDoc],
  );

  useStudioViewportReady(
    Boolean(editor && !editor.isDestroyed && editor.isInitialized && editor.view),
  );
  useSettledLayout(editor, studioRef, pageLayout === "continuous");
  useParkedSheets(editor, studioRef, pageLayout === "page");
  const spread = useDocumentSpread(editor, deskRef, pageLayout === "spread");
  const [zoom, setZoom] = useDocumentZoom();
  const sheetScale = zoom * useSheetFit(deskRef, pageLayout === "page");
  const pageCount = usePageCount(editor, deskRef, pageLayout === "page", sheetScale, zoom, setZoom);

  useEffect(() => {
    if (!editor || readOnly || opening) return;
    const legacy: Array<{
      legacyReferenceId: string;
      sourceArtifactId: string;
      mode: "compact" | "expanded";
      versionPolicy: "live" | "pinned";
      pinnedVersionId?: string;
      displayPreferences?: Record<string, unknown>;
    }> = [];
    editor.state.doc.descendants((node) => {
      if (
        node.type.name !== "spectraReference" ||
        typeof node.attrs.embedId === "string" ||
        typeof node.attrs.id !== "string" ||
        !node.attrs.id ||
        typeof node.attrs.workId !== "string" ||
        !node.attrs.workId ||
        migratingLegacyReferencesRef.current.has(node.attrs.id)
      )
        return;
      const legacyVersion = node.attrs.versionPolicy;
      const pinnedVersionId =
        legacyVersion &&
        typeof legacyVersion === "object" &&
        typeof (legacyVersion as Record<string, unknown>).pinnedVersionId ===
          "string"
          ? String((legacyVersion as Record<string, unknown>).pinnedVersionId)
          : undefined;
      const sourceAnchor = record(node.attrs.anchor);
      const preferences = {
        ...record(node.attrs.displayPreferences),
        ...(typeof node.attrs.workType === "string"
          ? { sourceWorkType: node.attrs.workType }
          : {}),
        ...(typeof sourceAnchor.kind === "string"
          ? { anchorKind: sourceAnchor.kind, sourceAnchor: node.attrs.anchor }
          : {}),
        ...(typeof node.attrs.view === "string"
          ? { view: node.attrs.view }
          : {}),
        ...(typeof node.attrs.width === "number"
          ? { width: node.attrs.width }
          : {}),
        ...(typeof node.attrs.height === "number"
          ? { height: node.attrs.height }
          : {}),
      };
      migratingLegacyReferencesRef.current.add(node.attrs.id);
      legacy.push({
        legacyReferenceId: node.attrs.id,
        sourceArtifactId: node.attrs.workId,
        mode: node.attrs.state === "expanded" ? "expanded" : "compact",
        versionPolicy: pinnedVersionId ? "pinned" : "live",
        pinnedVersionId,
        displayPreferences: Object.keys(preferences).length
          ? preferences
          : undefined,
      });
    });
    for (const candidate of legacy) {
      void migrateLegacyReference({
        containerId: artifactId,
        legacyReferenceId: candidate.legacyReferenceId,
        sourceArtifactId: candidate.sourceArtifactId as Id<"spectraArtifacts">,
        mode: candidate.mode,
        versionPolicy: candidate.versionPolicy,
        pinnedVersionId: candidate.pinnedVersionId
          ? (candidate.pinnedVersionId as Id<"spectraArtifactVersions">)
          : undefined,
        displayPreferences: candidate.displayPreferences,
      })
        .then((result) => {
          if (editor.isDestroyed) return;
          let transaction = editor.state.tr;
          let changed = false;
          editor.state.doc.descendants((node, position) => {
            if (
              node.type.name !== "spectraReference" ||
              node.attrs.embedId ||
              node.attrs.id !== candidate.legacyReferenceId
            )
              return;
            const canonical: ReferenceNode = {
              embedId: result.embedId,
              containerType: "artifact",
              containerId: artifactId,
              containerRegionId: result.containerRegionId,
              sourceArtifactId: candidate.sourceArtifactId,
              mode: candidate.mode,
              interaction: "read",
              versionPolicy: candidate.versionPolicy,
              ...(candidate.pinnedVersionId
                ? { pinnedVersionId: candidate.pinnedVersionId }
                : {}),
              contextPolicy: "summary",
              displayPreferences: candidate.displayPreferences,
              state: "ready",
            };
            transaction = transaction.setNodeMarkup(position, undefined, {
              ...node.attrs,
              ...canonical,
              id: null,
              workId: null,
              workType: null,
              anchor: null,
              view: null,
              width: null,
              height: null,
              status: null,
              label: null,
              protocolVersion: null,
            });
            changed = true;
          });
          if (changed)
            editor.view.dispatch(
              transaction.setMeta("spectra-reference-migration", true),
            );
        })
        .catch((error) => {
          migratingLegacyReferencesRef.current.delete(
            candidate.legacyReferenceId,
          );
          toast.error(
            error instanceof Error
              ? error.message
              : "An older embed could not be restored.",
          );
        });
    }
  }, [artifactId, editor, migrateLegacyReference, opening, readOnly]);

  // Opened at a block or heading (a search hit, a citation): land on it. The
  // editor's nodes are only read; the mark is drawn over them.
  const landOnBlock = useCallback(
    (region: WorkRegion): AnchorLanding | null => {
      if (!editor || editor.isDestroyed) return null;
      return { find: () => documentBlockFor(editor.view.dom, region) };
    },
    [editor],
  );
  useOpenAnchor(artifactId, landOnBlock, { ready: Boolean(editor) });

  useEffect(
    () =>
      spectraBus.handle(
        "reference.insert",
        async ({ hostWorkId, target, reference: suppliedReference, stackOnto }) => {
          if (hostWorkId !== artifactId) return;
          if (!editor || readOnly)
            throw new Error(
              "This document is read-only, so nothing was embedded.",
            );
          if (strictNative)
            throw new Error(
              "An Office file holds only what Office can, so artifacts can't be embedded in it.",
            );
          if (!suppliedReference && !target)
            throw new Error(
              "Choose the artifact to embed first.",
            );
          const reference =
            suppliedReference ??
            (await createLiveReference({
              sourceArtifactId: target!.workId,
              target: {
                workType: target!.workType,
                kind: target!.kind,
                path: [...target!.path],
                stableIds: target!.stableIds,
                fallbackExcerpt: target!.fallbackExcerpt,
                schemaVersion: target!.schemaVersion,
              },
            }));
          // An embed is the writer's change, even before the first key.
          editorReadyForUserChanges.current = true;
          const inserted = stackOnto
            ? stackReference(editor, stackOnto, reference as Record<string, unknown>)
            : editor
                .chain()
                .focus()
                .insertContent({ type: "spectraReference", attrs: reference })
                .run();
          if (!inserted) {
            if (!suppliedReference)
              await removeReference({
                embedId: reference.embedId as Id<"artifactEmbeds">,
              }).catch(() => undefined);
            throw new Error(
              "The embed could not be placed in this document.",
            );
          }
          return { status: "completed", message: "Embedded." };
        },
      ),
    [
      artifactId,
      createLiveReference,
      editor,
      readOnly,
      removeReference,
      strictNative,
    ],
  );

  useEffect(
    () =>
      spectraBus.handle("reference.remove", async ({ hostWorkId, embedId }) => {
        if (hostWorkId !== artifactId) return;
        if (!editor || !editor.isInitialized || editor.isDestroyed)
          throw new Error("The document is not ready to remove this embed.");
        if (readOnly || strictNative || docMode === "read")
          throw new Error("This document cannot remove the embed in its current mode.");
        let range: { from: number; to: number } | undefined;
        editor.state.doc.descendants((node, position) => {
          if (
            node.type.name === "spectraReference" &&
            node.attrs.embedId === embedId
          ) {
            range = { from: position, to: position + node.nodeSize };
            return false;
          }
          return range === undefined;
        });
        if (!range)
          throw new Error("The embed is no longer in this document.");
        if (!editor.chain().focus().deleteRange(range).run())
          throw new Error("The embed could not be removed from this document.");
        return { status: "completed", message: "Embed removed." };
      }),
    [artifactId, docMode, editor, readOnly, strictNative],
  );

  useEffect(() => {
    if (!editor || !collaborationDocument) return;
    return () => {
      if (!editor.isDestroyed) lastBoundJsonRef.current = editor.getJSON();
    };
  }, [collaborationDocument, editor]);

  useEffect(() => {
    // Read is a mode, not a permission: it puts the document down without
    // pretending the reader lost access to it.
    // Quietly: changing whether it can be edited is not an edit to the document.
    const editable = !readOnly && !binding && docMode !== "read";
    // Telling the editor what it already knows draws the whole document again.
    if (editor && editor.isEditable !== editable) editor.setEditable(editable, false);
  }, [binding, docMode, editor, readOnly]);

  // Binding the room builds a new editor. A reader who scrolled keeps their
  // place, and a writer who clicked in while it arrived gets the caret where they clicked.
  useKeptPlace(editor, deskRef);
  const wantedFocusRef = useRef<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!binding) return;
    const root = studioRef.current;
    const want = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest?.(".ProseMirror")) wantedFocusRef.current = { left: event.clientX, top: event.clientY };
    };
    root?.addEventListener("pointerdown", want, true);
    return () => root?.removeEventListener("pointerdown", want, true);
  }, [binding]);
  useEffect(() => {
    if (!editor || editor.isDestroyed || binding || readOnly || !collaborationDocument || !wantedFocusRef.current) return;
    const focus = () => {
      const clicked = wantedFocusRef.current;
      wantedFocusRef.current = null;
      if (editor.isDestroyed || !clicked) return;
      editor.commands.focus(editor.view.posAtCoords(clicked)?.pos ?? "end", { scrollIntoView: false });
    };
    if (editor.isInitialized) focus();
    else editor.once("create", focus);
    return () => { editor.off("create", focus); };
  }, [binding, collaborationDocument, editor, readOnly]);

  useEffect(() => {
    if (!editor || !editor.isInitialized) return;
    const markUserInput = () => {
      editorReadyForUserChanges.current = true;
    };
    const element = editor.view.dom;
    element.addEventListener("pointerdown", markUserInput);
    element.addEventListener("keydown", markUserInput);
    element.addEventListener("beforeinput", markUserInput);
    element.addEventListener("paste", markUserInput);
    return () => {
      element.removeEventListener("pointerdown", markUserInput);
      element.removeEventListener("keydown", markUserInput);
      element.removeEventListener("beforeinput", markUserInput);
      element.removeEventListener("paste", markUserInput);
    };
  }, [editor, editor?.isInitialized]);

  // A live document is bound to its room, which already put every change on
  // screen: projecting and serializing the whole document again on each
  // keystroke only cost big documents (DOC-1).
  useEffect(() => {
    if (!editor || editor.isDestroyed || !editor.isInitialized || !editor.view)
      return;
    let incoming: JSONContent | null = null;
    const shown = shownRef.current;
    if (!collaborationDocument && !opening && !("content" in shown && shown.content === content && shown.title === title)) {
      // The editor's own change coming back is already on screen. Its stored
      // form does not always read back as the same JSON, and applying it again
      // would replace the whole document and throw the caret to the end.
      if (content !== emittedContentRef.current) {
        const next = editorJsonFrom(content, title);
        const before = "json" in shown ? shown.json : editorJsonFrom(shown.content, shown.title);
        if (JSON.stringify(next) !== JSON.stringify(before)) incoming = next;
      }
      shownRef.current = { content, title };
    }
    const lineTargets = aiChangedPaths.flatMap<
      NonNullable<AiRegionDecorationTarget["lines"]>[number]
    >((path) => {
      const lineMatch = path.match(
        /^\/(?:content\/)?blocks\/(?:id:|byId\/)?([^/]+)\/lines\/(\d+)/i,
      );
      if (!lineMatch) return [];
      const raw = decodeURIComponent(
        lineMatch[1]!.replaceAll("~1", "/").replaceAll("~0", "~"),
      );
      const line = Number(lineMatch[2]);
      if (!Number.isFinite(line)) return [];
      if (/^\d+$/.test(raw)) return [{ index: Number(raw), line }];
      return [{ blockId: raw, line }];
    });
    // Line-scoped paths must never also paint the whole block / whole doc —
    // that is the mid-stream cyan wash that fails G-01/G-02 Excellent.
    const hasLineScope = lineTargets.length > 0;
    const target: AiRegionDecorationTarget | null = aiChangedPaths.length
      ? {
          all: !hasLineScope && aiChangedPaths.includes("/"),
          indices: hasLineScope
            ? []
            : aiChangedPaths.flatMap((path) => {
                const match = path.match(
                  /^\/(?:content\/)?blocks\/(\d+)(?:\/|$)/,
                );
                return match ? [Number(match[1])] : [];
              }),
          blockIds: hasLineScope
            ? []
            : aiChangedPaths.flatMap((path) => {
                const byId = path.match(
                  /^\/(?:content\/)?blocks\/(?:id:|byId\/)([^/]+)/i,
                );
                if (byId)
                  return [byId[1]!.replaceAll("~1", "/").replaceAll("~0", "~")];
                // TipTap StableBlockId may be referenced without the id: prefix.
                const bare = path.match(
                  /^\/(?:content\/)?blocks\/([^/]+)(?:\/|$)/i,
                );
                if (bare && !/^\d+$/.test(bare[1]!))
                  return [
                    decodeURIComponent(
                      bare[1]!.replaceAll("~1", "/").replaceAll("~0", "~"),
                    ),
                  ];
                return [];
              }),
          lines: lineTargets,
        }
      : null;
    // Effects already run after React's commit. Apply the projection now:
    // requestAnimationFrame is throttled in an unfocused collaborator window,
    // and cancelling the preceding callback for every 112 ms presence beat can
    // starve TipTap indefinitely, leaving a peer on a provisional prefix.
    // Native Y.XmlFragment collaboration is already bound directly to the
    // editor. Reapplying a projected JSON snapshot here would reset selection,
    // corrupt IME composition, and turn a remote delta into a full replace.
    // Keep Word saves arrive the same way, through the room.
    if (incoming)
      applyDocumentStudioProjection(editor, incoming, {
        collaborative: Boolean(collaborationDocument),
      });
    const decorationKey = JSON.stringify(target);
    if (lastDecorationKeyRef.current === decorationKey) return;
    lastDecorationKeyRef.current = decorationKey;
    editor.view.dispatch(
      editor.state.tr
        .setMeta(aiRegionDecorationKey, target)
        .setMeta("addToHistory", false),
    );
  }, [aiChangedPaths, collaborationDocument, content, contentIsProvisional, editor, nativeBinding.format, opening, title]);

  // A shared document is bound to the room; a collaborator's in-flight words
  // are drawn over it instead (ai-speculation-decoration).
  const speculationKey = JSON.stringify(speculation);
  useEffect(() => {
    return whenDrawn(editor, (ready) =>
      ready.view.dispatch(
        ready.state.tr
          // A page not bound to the room is drawn from the writer's own value;
          // only a work being set down into it still needs telling.
          .setMeta(aiSpeculationKey, collaborationDocument ? speculation : speculation.filter((target) => target.arrival === "placed"))
          .setMeta("addToHistory", false),
      ),
    );
    // speculationKey stands for speculation's contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collaborationDocument, editor, speculationKey]);

  // Drawn once the whole document is here and can be edited; answered in the editor, as the person's own edit.
  const suggesting = suggestions && !opening && !binding && !readOnly ? suggestions : undefined;
  const suggestedChanges = suggesting?.changes;
  const suggestedCurrent = suggesting?.current ?? null;
  useEffect(() => {
    return whenDrawn(editor, (ready) => showSuggestions(ready.view, { changes: suggestedChanges ?? [], current: suggestedCurrent }));
  }, [editor, suggestedChanges, suggestedCurrent]);
  const suggestionApply = suggesting?.apply;
  useEffect(() => {
    if (!editor || !suggestionApply) return;
    suggestionApply.current = (ids) => {
      const shown = suggestedEditKey.getState(editor.state)?.shown.changes.filter((change) => ids.includes(change.id)) ?? [];
      const { tr, ids: made } = acceptSuggestions(editor.state, shown);
      const before = editor.state.doc;
      if (tr.docChanged) editor.view.dispatch(tr);
      // Where the document may not be changed, the editor turns the edit away.
      return tr.docChanged && editor.state.doc === before ? [] : made;
    };
    return () => {
      suggestionApply.current = null;
    };
  }, [editor, suggestionApply]);

  const wordConflictKeyText = JSON.stringify([wordConflicts?.application, wordConflicts?.conflicts]);
  useEffect(() => {
    return whenDrawn(editor, (ready) =>
      ready.view.dispatch(
        ready.state.tr
          .setMeta(wordConflictKey, { conflicts: wordConflicts?.conflicts ?? [], application: wordConflicts?.application ?? "Word" })
          .setMeta("addToHistory", false),
      ),
    );
    // wordConflictKeyText stands for the conflicts' contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, wordConflictKeyText]);

  // While only the first screens are drawn, the whole document's words are read from its saved copy.
  const savedCounts = useMemo(
    () => (opening ? countText(((record(content).blocks ?? []) as Array<{ text?: string } | null>).map((block) => block?.text ?? "").join("\n")) : null),
    [content, opening],
  );
  const counts = savedCounts ?? (editor ? documentCounts(editor.state.doc) : { words: 0, characters: 0 });
  const selectedCounts = selectedText?.trim() ? countText(selectedText) : null;
  const outlineEntries = (() => {
    if (!outlineOpen && !sourcesOpen) return [] as DocumentOutlineEntry[];
    const entries: DocumentOutlineEntry[] = [];
    const wordsAfter: number[] = [];
    editor?.state.doc.descendants((node, position) => {
      if (node.type.name === "heading") {
        entries.push({
          title: node.textContent.trim() || "Untitled section",
          level: Number(node.attrs.level) || 2,
          position,
          ...(typeof node.attrs.blockId === "string"
            ? { blockId: node.attrs.blockId }
            : {}),
          wordCount: 0,
        });
        wordsAfter.push(0);
        return false;
      }
      if (node.isText && node.text?.trim() && wordsAfter.length)
        wordsAfter[wordsAfter.length - 1]! += node.text
          .trim()
          .split(/\s+/).length;
      return true;
    });
    return entries.map((entry, index) => ({
      ...entry,
      wordCount: wordsAfter[index] ?? 0,
    }));
  })();
  const activeOutlineEntry = editor
    ? outlineEntryAt(outlineEntries, editor.state.selection.from)
    : undefined;
  // Spaces are searched as typed: two spaces is a real search.
  const findQuery = findDraft;
  const findMatches: EditorMatch[] = findOpen && editor && findQuery
    ? findInEditor(editor.state.doc, findQuery, findOptions, (node) =>
        node.attrs.nativeReadOnly === true ||
        (typeof node.attrs.blockId === "string" && nativeReadOnlyRegionIds.includes(node.attrs.blockId)))
    : [];
  const findReadOnlyCount = findMatches.filter((match) => match.readOnly).length;
  const documentCitationUses = (() => {
    const uses: DocumentCitationUse[] = [];
    if (!sourcesOpen) return uses;
    editor?.state.doc.descendants((node, position) => {
      if (node.type.name !== "spectraCitation") return;
      const sourceId = node.attrs.sourceId;
      if (typeof sourceId !== "string" || !sourceId) return;
      const section = outlineEntryAt(outlineEntries, position)?.title;
      uses.push({
        citationId:
          typeof node.attrs.id === "string" && node.attrs.id
            ? node.attrs.id
            : `citation:${position}`,
        sourceId,
        ...(typeof node.attrs.evidenceSpanId === "string" &&
        node.attrs.evidenceSpanId
          ? { evidenceSpanId: node.attrs.evidenceSpanId }
          : {}),
        label:
          typeof node.attrs.label === "string" && node.attrs.label
            ? node.attrs.label
            : "Citation",
        position,
        ...(section ? { section } : {}),
      });
    });
    return uses;
  })();
  const sourceNavigator = groupCitationUses(
    documentCitationUses,
    // Sources travel with the document, so the navigator reflects what this
    // copy actually carries rather than what a side table happens to hold.
    ((record(content).sources ?? []) as SourceRecord[]).filter(
      (source) => source && typeof source.id === "string",
    ),
  );
  const bibliographyStyle: BibliographyStyle =
    record(content).bibliographyStyle === "author_date"
      ? "author_date"
      : "numeric";
  const bibliography = bibliographyFromNavigator(
    sourceNavigator,
    bibliographyStyle,
  );

  function selectFindMatch(direction = 1) {
    if (!editor || !findMatches.length) return;
    const next =
      (findCursor + direction + findMatches.length) % findMatches.length;
    const match = findMatches[next]!;
    setFindCursor(next);
    // Focus stays in the find field, so Enter keeps stepping instead of typing over the match.
    editor.chain().setTextSelection(match).run();
    revealDocumentRange(editor, match);
  }

  /** Closes the find bar and hands the caret back to the page at the current match. */
  function closeFind() {
    setFindOpen(false);
    if (editor && !editor.isDestroyed && findMatches.length) editor.commands.focus();
  }

  /**
   * Replaces every match as ranged edits in one transaction, working backwards
   * so earlier positions stay valid. A full `setContent` would rewrite the whole
   * document and clobber a collaborator mid-sentence (§11A).
   */
  function replaceAllMatches(): boolean {
    if (!editor || !findDraft || readOnly || !findMatches.length) return false;
    editorReadyForUserChanges.current = true;
    const transaction = editor.state.tr;
    const replaced = replaceMatches(transaction, findMatches, (match) =>
      replacementFor(match, findQuery, replaceDraft, findOptions));
    if (!replaced) return false;
    editor.view.dispatch(transaction);
    setFindCursor(0);
    return true;
  }

  /** Replaces the current match and moves on to the next one. */
  function replaceCurrentMatch() {
    if (!editor || readOnly || !findMatches.length) return;
    const index = Math.min(findCursor, findMatches.length - 1);
    const match = findMatches[index]!;
    if (match.readOnly) {
      selectFindMatch(1);
      return;
    }
    editorReadyForUserChanges.current = true;
    const transaction = editor.state.tr;
    replaceMatches(transaction, [match], () => replacementFor(match, findQuery, replaceDraft, findOptions));
    editor.view.dispatch(transaction);
    // The next match now sits at the same index, unless this was the last.
    const remaining = findInEditor(editor.state.doc, findQuery, findOptions, (node) =>
      node.attrs.nativeReadOnly === true ||
      (typeof node.attrs.blockId === "string" && nativeReadOnlyRegionIds.includes(node.attrs.blockId)));
    const after = transaction.mapping.map(match.from);
    const next = remaining.findIndex((candidate) => candidate.from >= after);
    const nextIndex = next < 0 ? 0 : next;
    setFindCursor(nextIndex);
    if (remaining[nextIndex]) {
      editor.chain().setTextSelection(remaining[nextIndex]).run();
      revealDocumentRange(editor, remaining[nextIndex]);
    }
  }

  /**
   * Replaces the References section with one built from the citations in the
   * text right now. It is regenerated rather than hand-edited, so it can never
   * claim a source the document does not actually cite (§11A).
   */
  function insertBibliography() {
    if (!editor || readOnly) return;
    if (nativeBinding.format || editor.getJSON().content?.some((node) => JSON.stringify(node).includes('"native"'))) {
      const blocks = documentBlocksFromJson(editor.getJSON());
      const existing = blocks.find((block) => block.inlineContent?.some((item) => item.kind === "bibliography"));
      runAcademic([{ kind: "regenerate-word-bibliography", ...(existing ? { regionId: existing.id, expectedText: existing.text } : {}) }]);
      return;
    }
    const block = bibliographyNode(bibliography);
    const existing: { from: number; to: number }[] = [];
    let inReferences = false;
    editor.state.doc.forEach((node, offset) => {
      if (node.type.name === "heading") {
        inReferences = node.textContent.trim().toLowerCase() === "references";
        if (inReferences)
          existing.push({ from: offset, to: offset + node.nodeSize });
        return;
      }
      if (inReferences)
        existing.push({ from: offset, to: offset + node.nodeSize });
    });
    editorReadyForUserChanges.current = true;
    const chain = editor.chain().focus();
    if (existing.length)
      chain.deleteRange({
        from: existing[0]!.from,
        to: existing[existing.length - 1]!.to,
      });
    chain
      .insertContentAt(
        existing.length ? existing[0]!.from : editor.state.doc.content.size,
        block.content ?? [],
      )
      .scrollIntoView()
      .run();
  }

  function applyDocumentTemplate(kind: "notes" | "essay" | "lab") {
    if (!editor || readOnly) return;
    // Each template brings its look: Word styles the page draws, the style
    // menu offers and the Word copy writes. A Word file keeps its own.
    const look = nativeBinding.format ? undefined : spectraLookCatalogue(kind === "essay" ? "essay" : kind === "lab" ? "worksheet" : "notes");
    const title = (text: string) => (look ? `<p data-style="Title">${text}</p>` : `<h1>${text}</h1>`);
    const template =
      kind === "notes"
        ? `${title("Study notes")}<aside data-spectra-callout="true" data-callout-type="info"><p>Key idea</p></aside><h2>Core concepts</h2><ul><li>Add the first important concept</li><li>Connect it to prior knowledge</li></ul><h2>Questions</h2><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>What still needs clarification?</p></li></ul>`
        : kind === "essay"
          ? `${title("Essay title")}${look ? `<p data-style="Subtitle">State the central argument in one precise sentence.</p>` : `<p><em>State the central argument in one precise sentence.</em></p>`}<h2>Introduction</h2><p>Establish context and your thesis.</p><h2>Argument</h2><p>Develop evidence and analysis.</p><h2>Counterargument</h2><p>Address the strongest alternative interpretation.</p><h2>Conclusion</h2><p>Synthesize the argument without repeating it.</p>`
          : `${title("Lab report")}<h2>Research question</h2><p>What are you investigating?</p><h2>Hypothesis</h2><p>State a testable prediction.</p><h2>Method</h2><ol><li>Describe the procedure.</li></ol><h2>Results</h2><table><tbody><tr><th><p>Variable</p></th><th><p>Observation</p></th></tr><tr><td><p></p></td><td><p></p></td></tr></tbody></table><h2>Conclusion</h2><p>Interpret the evidence and limitations.</p>`;
    editorReadyForUserChanges.current = true;
    if (look) {
      // Set before the editor reports its new content, which is read against this.
      contentRef.current = { ...record(contentRef.current), styles: look } as typeof contentRef.current;
      onChange(record(contentRef.current));
      onLocalCollaborativeChangeRef.current?.(true);
    }
    editor.commands.setContent(template);
  }

  /** The document as it reads here, on its own page size and margins, through the printer ("Save as PDF"). */
  async function printDocument(name = exportFileNames([title], "pdf")[0]!.replace(/\.pdf$/, "")) {
    const inner = editor?.view.dom as HTMLElement | undefined;
    const root = inner?.closest<HTMLElement>(".spectra-document-studio");
    if (!inner || !root) throw new Error("The document is not on the page yet.");
    const read = (name: string, fallback: string) => root.style.getPropertyValue(name).trim() || fallback;
    const { printAsPdf, runningHeads } = await import("../files/print-pdf");
    countContentsPages(editor!);
    await printAsPdf({
      extraCss: runningHeads(chromeTemplates, { header: twipsCss(geometry.header), footer: twipsCss(geometry.footer), font: getComputedStyle(inner).fontFamily }),
      root,
      inner,
      title: name,
      page: {
        width: read("--spectra-page-width", "210mm"),
        height: read("--spectra-page-height", "297mm"),
        margin: ["top", "right", "bottom", "left"].map((side) => read(`--spectra-page-margin-${side}`, "25.4mm")).join(" "),
      },
    });
  }

  const printDocumentRef = useRef(printDocument);
  printDocumentRef.current = printDocument;
  useEffect(() => offerPrinting(artifactId, () => printDocumentRef.current()), [artifactId]);

  async function exportDocument(
    format: "docx" | "pdf" | "html" | "md" | "txt",
  ) {
    if (!editor) return;
    const safeTitle = (title.trim() || "Spectra document").replace(
      /[<>:"/\\|?*]/g,
      "-",
    );
    if (format === "html") {
      downloadDocumentText(
        `${safeTitle}.html`,
        "text/html;charset=utf-8",
        `<!doctype html><html><head><meta charset="utf-8"><title>${escapeDocumentHtml(title)}</title></head><body>${editor.getHTML()}</body></html>`,
      );
    } else if (format === "md") {
      downloadDocumentText(
        `${safeTitle}.md`,
        "text/markdown;charset=utf-8",
        documentMarkdown(editor.getJSON()),
      );
    } else if (format === "txt") {
      downloadDocumentText(
        `${safeTitle}.txt`,
        "text/plain;charset=utf-8",
        editor.getText({ blockSeparator: "\n" }),
      );
    } else if (format === "pdf") {
      await printDocument(safeTitle);
    } else {
      if (nativeBinding.format === "docx") {
        if (onBeforeNativeExport && !(await onBeforeNativeExport()))
          throw new Error(
            "The latest Word changes could not be saved. The download was cancelled.",
          );
        const response = await requestSpectra("/api/spectra/lenses/docx", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "download-copy", artifactId }),
        });
        if (!response.ok) {
          const failure = await response.json().catch(() => null) as { message?: string } | null;
          throw new Error(failure?.message ?? "The saved Word copy could not be prepared.");
        }
        downloadDocumentBlob(`${safeTitle}.docx`, await response.blob());
        return;
      }
      const editorJson = editor.getJSON();
      const resolveAsset: DocxAssetResolver = async ({ assetId }) => {
        if (!assetId) return undefined;
        const response = await requestSpectra(
          `/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}`,
          { cache: "no-store" },
        );
        if (!response.ok)
          throw new Error("The image asset is unavailable or revoked. Restore or upload it before exporting.");
        return new Uint8Array(await response.arrayBuffer());
      };
      const copy = await exportDocxCopy(editorJson, { pageSetup, resolveAsset, ...(wordCatalogue ? { styles: wordCatalogue } : {}) });
      const blob = new Blob([new Uint8Array(copy.bytes).buffer as ArrayBuffer], {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });
      downloadDocumentBlob(`${safeTitle}.docx`, blob);
    }
  }

  async function importDocument(file: File) {
    if (!editor || readOnly) return;
    if (file.size > 80 * 1024 * 1024) {
      setImportError(
        "This document exceeds the 80 MB technical safety ceiling.",
      );
      return;
    }
    editorReadyForUserChanges.current = true;
    setImporting(true);
    setImportError(undefined);
    setImportReport(undefined);
    let importJobId: string | undefined;
    try {
      const name = file.name.toLowerCase();
      const extension = name.split(".").pop() || "unknown";
      const fidelityReport: Array<{
        scope: string;
        level: "exact" | "adapted" | "unsupported";
        message: string;
      }> = [];
      const unsupportedFeatures: string[] = [];
      const beginning = await beginArtifactImportOriginal({
        artifactId,
        typeKey: "document",
        format: extension,
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        bytes: file.size,
        sha256: await artifactBlobSha256(file),
      });
      importJobId = beginning.jobId;
      await uploadArtifactImportOriginal(importJobId, file);
      if (name.endsWith(".docx")) {
        const checked = await readBoundedArchive(
          new Uint8Array(await file.arrayBuffer()),
          OFFICE_ARCHIVE_LIMITS,
        );
        const result = await importDocxPayload(checked.bytes);
        const durableJson = await materializeJsonImages(result.json as JSONContent, artifactId);
        editor.commands.setContent(durableJson);
        const conversionNotes = result.conversion.notes;
        setImportReport(
          conversionNotes.some((note) => note.level !== "exact")
            ? `Imported a separate editable copy with ${conversionNotes.length} shared native conversion note${conversionNotes.length === 1 ? "" : "s"}. It is not linked to the source file; the retained original remains available in import history.`
            : "Imported a separate editable copy through the shared native DOCX adapter. It is not linked to the source file; the retained original remains available in import history.",
        );
        fidelityReport.push(...conversionNotes);
        unsupportedFeatures.push(
          ...conversionNotes
            .filter((note) => note.level === "unsupported")
            .map((note) => note.scope),
        );
      } else if (name.endsWith(".odt")) {
        const { strFromU8 } = await import("fflate");
        const archive = (await readBoundedArchive(
          new Uint8Array(await file.arrayBuffer()),
          OFFICE_ARCHIVE_LIMITS,
        )).entries;
        const contentXml = archive["content.xml"];
        if (!contentXml) throw new Error("ODT content.xml is missing.");
        const xml = strFromU8(contentXml);
        if (/<!DOCTYPE|<!ENTITY/i.test(xml))
          throw new Error(
            "Unsafe XML declarations caused this ODT to be quarantined.",
          );
        const parsed = new DOMParser().parseFromString(xml, "application/xml");
        if (parsed.querySelector("parsererror"))
          throw new Error("ODT XML is invalid.");
        const html = Array.from(
          parsed.querySelectorAll("text\\:h, text\\:p, text\\:list-item"),
        )
          .map((node) => {
            const value = escapeDocumentHtml(node.textContent ?? "");
            if (node.nodeName.endsWith(":h")) {
              const level = Math.max(
                1,
                Math.min(
                  3,
                  Number(node.getAttribute("text:outline-level") ?? 2),
                ),
              );
              return `<h${level}>${value}</h${level}>`;
            }
            if (node.nodeName.endsWith(":list-item"))
              return `<ul><li>${value}</li></ul>`;
            return `<p>${value}</p>`;
          })
          .join("");
        editor.commands.setContent(html || "<p></p>");
        setImportReport(
          "Imported editable ODT text and headings. Complex page styles, comments, and unsupported layout are reported as adapted.",
        );
        fidelityReport.push({
          scope: "ODT text and outline",
          level: "adapted",
          message:
            "Text, headings, and list items were converted; the retained original preserves page styles and unsupported layout.",
        });
        unsupportedFeatures.push(
          "complex ODT page styles",
          "ODT comments",
          "floating objects",
        );
      } else if (name.endsWith(".pdf")) {
        const pdfjs = await loadPdfjs();
        const bytes = new Uint8Array(await file.arrayBuffer());
        enforcePdfInput(bytes);
        const pdfOptions = {
          ...pdfParts(pdfjs.version),
          data: bytes,
          enableScripting: false,
        };
        const pages = await readPdfTextPages(pdfjs.getDocument(pdfOptions));
        editor.commands.setContent(
          pages
            .map(
              (page, index) =>
                `<h2>Page ${index + 1}</h2><p>${escapeDocumentHtml(page)}</p>`,
            )
            .join(""),
        );
        setImportReport(
          "Extracted editable PDF text by page. Original layout, annotations, and media are preserved only in the retained source and reported as adapted.",
        );
        fidelityReport.push({
          scope: "PDF text extraction",
          level: "adapted",
          message: `${pages.length} page${pages.length === 1 ? "" : "s"} extracted as editable text with explicit page headings.`,
        });
        unsupportedFeatures.push(
          "original PDF page geometry",
          "PDF annotations",
          "non-text media",
          "scanned text without an embedded text layer",
        );
      } else {
        const text = await file.text();
        editor.commands.setContent(
          name.endsWith(".html") || name.endsWith(".htm")
            ? sanitizeDocumentHtml(text)
            : name.endsWith(".md") || name.endsWith(".markdown")
              ? markdownToDocumentHtml(text)
              : `<p>${escapeDocumentHtml(text)
                  .replace(/\n{2,}/g, "</p><p>")
                  .replace(/\n/g, "<br>")}</p>`,
        );
        setImportReport(
          name.endsWith(".html") || name.endsWith(".htm")
            ? "Sanitized and imported editable HTML. Active elements and unsafe URL handlers were removed."
            : "Imported as editable native document content.",
        );
        const htmlInput = name.endsWith(".html") || name.endsWith(".htm");
        const markdownInput =
          name.endsWith(".md") || name.endsWith(".markdown");
        fidelityReport.push({
          scope: htmlInput
            ? "sanitized HTML"
            : markdownInput
              ? "Markdown structure"
              : "plain text",
          level: htmlInput ? "adapted" : "exact",
          message: htmlInput
            ? "Safe supported HTML was converted; active and unsafe elements were removed."
            : "The source was converted to editable native document content.",
        });
        if (htmlInput)
          unsupportedFeatures.push(
            "scripts",
            "event handlers",
            "unsafe URLs",
            "unsupported CSS layout",
          );
      }
      const importedContent = documentContentFromJson(
        editor.getJSON(),
        content,
      );
      onChange(importedContent);
      await completeArtifactImport({
        jobId: importJobId!,
        typeKey: "document",
        status: "imported",
        fidelityReport,
        unsupportedFeatures,
        importedContent,
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "The document could not be validated.";
      if (importJobId) {
        await completeArtifactImport({
          jobId: importJobId,
          typeKey: "document",
          status: "quarantined",
          fidelityReport: [
            { scope: "document import", level: "unsupported", message },
          ],
          unsupportedFeatures: [],
          quarantineReason: message,
        }).catch(async () => {
          await abortArtifactImportUpload(importJobId!, message).catch(
            () => undefined,
          );
        });
      }
      setImportError(`Import quarantined: ${message}`);
    } finally {
      setImporting(false);
      if (importRef.current) importRef.current.value = "";
    }
  }

  const sourcesHaveWork = Boolean(
    sourceNavigator.entries.length ||
    sourceNavigator.unresolved.length ||
    sourceNavigator.uncited.length,
  );

  /* ------------------------------------------------------------------ *
   * One implementation per verb.
   *
   * Everything below is the *only* place a document verb is performed. The
   * work bar renders these bindings, the selection toolbar renders a subset of
   * the same bindings, the slash menu dispatches their ids, and the AI reaches
   * them through the manifest ops they declare. There is no second chain
   * anywhere in this file, which is the whole point: `/table` and the Insert
   * tab cannot disagree, because they are the same function.
   * ------------------------------------------------------------------ */

  const canEdit = !readOnly && docMode === "write";
  // A visual drawn into the page becomes an artifact beside it, and its embed takes its place.
  const createWork = useMutation(api.spectraArtifacts.create);
  useEffect(() => {
    const storage = (editor?.storage as { visual?: VisualStorage } | undefined)?.visual;
    if (!editor || !storage) return;
    storage.save = !canEdit || strictNative ? null : async (visual, position) => {
      const args = widgetArtifactArgs(visual);
      const made = await createKeptWork(args, (home) =>
        createWork({ ...args, source: "manual", besideArtifactId: artifactId as Id<"spectraArtifacts">, ...home }),
      );
      const reference = await createLiveReference({ sourceArtifactId: String(made.artifactId) });
      const at = position();
      const node = at === undefined || editor.isDestroyed ? null : editor.state.doc.nodeAt(at);
      if (at === undefined || node?.type.name !== "visual") {
        toast.success(`"${visual.title}" is an artifact now, in the same folder as this page.`);
        return;
      }
      editorReadyForUserChanges.current = true;
      editor.view.dispatch(editor.state.tr.replaceWith(at, at + node.nodeSize, editor.schema.nodes.spectraReference!.create({ ...reference, blockId: node.attrs.blockId ?? null })));
      toast.success(`"${visual.title}" is an artifact now, in the same folder as this page.`);
    };
    return () => {
      storage.save = null;
    };
  }, [artifactId, canEdit, createLiveReference, createWork, editor, strictNative]);
  useEffect(() => {
    formatPainterAllowed.current = { edit: canEdit, lists: !strictNative };
  }, [canEdit, formatPainterAllowed, strictNative]);
  const brush = editor ? heldFormat(editor.state) : null;
  const brushPressedAt = useRef(0);
  /** Once for the next words, twice in a row to keep the brush until Escape. */
  const pressBrush = () => {
    if (!editor || !canEdit) return;
    const again = Date.now() - brushPressedAt.current < 450;
    brushPressedAt.current = Date.now();
    editorReadyForUserChanges.current = true;
    if (again) editor.chain().focus().holdFormat(true).run();
    else if (brush) editor.chain().focus().dropFormat().run();
    else editor.chain().focus().holdFormat().run();
  };
  const imageRef = useRef<HTMLInputElement>(null);

  /** Runs an editor change, and marks the frame as genuine user input. */
  const withEdit = useCallback(
    (run: () => void) => {
      if (!editor || !canEdit) return;
      editorReadyForUserChanges.current = true;
      run();
    },
    [canEdit, editor],
  );

  function runAcademic(operations: DocumentAcademicOperation[]) {
    if (!editor || !canEdit) return false;
    try {
      editorReadyForUserChanges.current = true;
      executeAcademicEditorOperations(editor, content, operations);
      setAcademicError(null);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "The academic edit could not be applied.";
      setAcademicError(message);
      toast.error(message);
      return false;
    }
  }

  function openAcademic(kind: "comment" | "revision" | "citation") {
    if (!editor || !canEdit) return;
    try { setAcademicDraft({ kind, anchor: academicSelection(editor), text: "", author: "", year: "", pages: "", url: "" }); setAcademicError(null); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Select a paragraph first."); }
  }

  function addAcademicNote(noteType: "footnote" | "endnote") {
    if (!editor) return;
    try {
      const usedIds = [
        ...academicNotes.filter((note) => note.noteType === noteType).map((note) => note.noteId),
        ...wordNotes.filter((note) => note.type === noteType).map((note) => note.id),
      ];
      const noteId = nextWordNoteId(usedIds, crypto.getRandomValues(new Uint32Array(1))[0]!);
      if (runAcademic([{ kind: "insert-note", anchor: academicSelection(editor), noteType, noteId, content: [[{ text: "" }]] }])) editor.state.doc.descendants((node, pos) => { if (node.attrs.nativeNoteId === noteId) editor.commands.setNodeSelection(pos); });
    }
    catch (error) { toast.error(error instanceof Error ? error.message : "Select a paragraph first."); }
  }

  const academicItems = academicBlocks.flatMap((block) => (block.inlineContent ?? []).map((item) => ({ block, item })));
  const editableRevisions = academicItems.flatMap(({ block, item }) => item.kind === "revision" ? [{ block, item }] : []);
  const editableComments = academicItems.flatMap(({ block, item }) => item.kind === "commentBoundary" && item.boundary === "start" && item.comment ? [{ block, item }] : []);
  const academicNotes = academicItems.flatMap(({ item }) => item.kind === "noteRef" ? [item] : []);
  const academicCitations = academicItems.flatMap(({ block, item }) => item.kind === "citation" ? [{ block, item }] : []);
  const availableWordSources = [...new Map([
    ...((record(content).nativeBinding as { wordSources?: WordSource[] } | undefined)?.wordSources ?? []).map((source) => [source.tag, source] as const),
    ...academicCitations.map(({ item }) => [item.source.tag, item.source] as const),
  ]).values()];
  const sourceAuthor = (source: WordSource) => source.corporate || source.authors?.map((person) => [person.first, person.middle, person.last].filter(Boolean).join(" ")).join("; ") || "";
  function chooseWordSource(source: WordSource) {
    if (academicDraft) setAcademicDraft({ ...academicDraft, source, text: source.title, author: sourceAuthor(source), year: source.year ?? "", url: source.url ?? "" });
  }
  function editAcademicCitation(id?: string) {
    const found = academicCitations.find(({ item }) => item.citationId === id);
    if (!found) { setRevisionsOpen(true); return; }
    const { block, item } = found;
    setAcademicDraft({ kind: "citation", citationId: item.citationId, expectedText: item.text, source: item.source, anchor: { regionId: block.id, expectedText: block.text, start: 0, end: 0 }, text: item.source.title, author: sourceAuthor(item.source), year: item.source.year ?? "", pages: item.pages ?? "", url: item.source.url ?? "" });
  }
  function removeAcademicCitation(id?: string) {
    const found = academicCitations.find(({ item }) => item.citationId === id);
    if (found) runAcademic([{ kind: "remove-word-citation", citationId: found.item.citationId, expectedText: found.item.text }]);
    else setRevisionsOpen(true);
  }
  function changeAcademicNote(action: "move" | "delete", key?: string) {
    const note = academicNotes.find((item) => `${item.noteType}:${item.noteId}` === key);
    if (!note || !editor) { setRevisionsOpen(true); return; }
    try {
      runAcademic([action === "delete" ? { kind: "delete-note", noteType: note.noteType, noteId: note.noteId, expectedText: note.text } : { kind: "move-note", noteType: note.noteType, noteId: note.noteId, anchor: academicSelection(editor) }]);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Select a destination paragraph first."); }
  }
  function reviewAcademicRevision(key: string | undefined, decision: "accept" | "reject") {
    const found = editableRevisions.find(({ block, item }) => `${block.id}:${item.revisionId}:${item.revisionKind}` === key);
    if (found) runAcademic([{ kind: "review-revision", regionId: found.block.id, revisionId: found.item.revisionId, revisionKind: found.item.revisionKind, expectedText: found.item.text, decision }]);
    else setRevisionsOpen(true);
  }

  function submitAcademicDraft() {
    if (!academicDraft) return;
    const id = String((crypto.getRandomValues(new Uint32Array(1))[0]! % 2_147_483_646) + 1);
    const draft = academicDraft;
    let operation: DocumentAcademicOperation;
    if (draft.kind === "comment") operation = { kind: "add-word-comment", anchor: draft.anchor, commentId: id, comment: { author: draft.author.trim(), text: draft.text, date: new Date().toISOString() } };
    else if (draft.kind === "revision") operation = { kind: "track-text", anchor: draft.anchor, revisionId: id, replacement: draft.text, provenance: { author: draft.author.trim(), date: new Date().toISOString() } };
    else {
      const { authors: _authors, corporate: _corporate, year: _year, url: _url, ...retained } = draft.source ?? { tag: `Source${id}`, sourceType: "Misc" as const };
      const author = draft.source && sourceAuthor(draft.source) === draft.author ? { ...(draft.source.authors ? { authors: draft.source.authors } : {}), ...(draft.source.corporate ? { corporate: draft.source.corporate } : {}) } : draft.author.trim() ? { authors: [{ last: draft.author.trim() }] } : {};
      const source: WordSource = { ...retained, title: draft.text.trim(), ...author, ...(draft.year.trim() ? { year: draft.year.trim() } : {}), ...(draft.url.trim() ? { url: draft.url.trim() } : {}) };
      operation = draft.citationId ? { kind: "edit-word-citation", citationId: draft.citationId, expectedText: draft.expectedText!, source, ...(draft.pages.trim() ? { pages: draft.pages.trim() } : {}) } : { kind: "insert-word-citation", citationId: `citation-${id}`, anchor: draft.anchor, source, ...(draft.pages.trim() ? { pages: draft.pages.trim() } : {}) };
    }
    if (runAcademic([operation])) { setAcademicDraft(null); setRevisionsOpen(draft.kind !== "citation"); }
  }

  /** Writes one key of the document's own content record beside the blocks. */
  const patchContent = useCallback(
    (patch: Record<string, unknown>) => {
      onChange({ ...record(content), ...patch });
      // Layout chrome is still a user edit. Notify the collaborative parent
      // just like the ProseMirror update path; a direct onChange here made
      // headers/footers look saved in the panel while never scheduling a
      // durable synchronization.
      onLocalCollaborativeChangeRef.current?.(true);
    },
    [content, onChange],
  );

  const BLOCK_TYPES = ["paragraph", "heading", "blockquote"] as const;
  /** The nearest block that carries paragraph properties. */
  const blockAttrs = (() => {
    if (!editor) return {} as Record<string, unknown>;
    const { $from } = editor.state.selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth);
      if (BLOCK_TYPES.includes(node.type.name as (typeof BLOCK_TYPES)[number]))
        return node.attrs as Record<string, unknown>;
    }
    return {} as Record<string, unknown>;
  })();

  /** The node a contextual tab is about: an image, an equation, a table. */
  const activeNode = (names: readonly string[]) => {
    if (!editor) return null;
    const { selection } = editor.state;
    const selected = (selection as { node?: { type: { name: string } } }).node;
      if (selected && names.includes(selected.type.name))
      return {
        type: selected.type.name,
        pos: selection.from,
        attrs: (selected as unknown as { attrs: Record<string, unknown> })
          .attrs,
      };
    const { $from } = selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth);
      if (names.includes(node.type.name))
        return {
          type: node.type.name,
          pos: $from.before(depth),
          attrs: node.attrs as Record<string, unknown>,
        };
    }
    const after = $from.nodeAfter;
    if (after && names.includes(after.type.name))
      return { type: after.type.name, pos: $from.pos, attrs: after.attrs as Record<string, unknown> };
    return null;
  };

  const textStyleAttrs = editor?.getAttributes("textStyle") ?? {};
  const activeImage = activeNode(["image", "nativeDocxImage"]);
  const activeEquation = activeNode(["equation", "inlineEquation"]);
  const mathSource = useMathSourceMode();
  const inTable = Boolean(editor?.isActive("table"));
  const inList = Boolean(
    editor?.isActive("bulletList") ||
    editor?.isActive("orderedList") ||
    editor?.isActive("taskList"),
  );
  const cursorBlock = editor?.state.selection.$from.parent;
  const activeWordStyleValue = wordStyleChoices.length && cursorBlock
    ? activeWordStyle(wordStyleChoices, {
        type: cursorBlock.type.name,
        level: Number(cursorBlock.attrs.level) || undefined,
        styleId: typeof cursorBlock.attrs.styleId === "string" ? cursorBlock.attrs.styleId : null,
      })
    : undefined;
  const activeStyle = activeWordStyleValue ?? (!editor
    ? "paragraph"
    : editor.isActive("heading", { level: 1 })
      ? "h1"
      : editor.isActive("heading", { level: 2 })
        ? "h2"
        : editor.isActive("heading", { level: 3 })
          ? "h3"
          : editor.isActive("blockquote")
            ? "quote"
            : editor.isActive("codeBlock")
              ? "code"
              : "paragraph");
  const trackedPlaceholders = wordRevisions.length
    ? wordRevisions.map((mark) => {
        const kindLabel =
          mark.kind === "ins"
            ? "Insertion"
            : mark.kind === "del"
              ? "Deletion"
              : mark.kind === "moveFrom"
                ? "Moved from"
                : mark.kind === "moveTo"
                  ? "Moved to"
                  : "Revision";
        return {
          id: mark.id,
          label: `Tracked change · ${kindLabel}`,
          detail: `${mark.author?.trim() || "Word"}: ${(mark.text.trim() || "(empty mark)").slice(0, 180)}`,
        };
      })
    : nativePlaceholders.filter((placeholder) =>
        /revision|tracked change/i.test(
          `${placeholder.label} ${placeholder.detail}`,
        ),
      );

  function applyStyle(style: string) {
    const wordStyle = wordStyleChoices.find((option) => option.value === style);
    if (wordStyle) {
      withEdit(() => {
        const chain = editor!.chain().focus();
        if (wordStyle.level) chain.setNode("heading", { level: wordStyle.level }).run();
        else chain.setParagraph().setWordStyle(wordStyle.styleId).run();
      });
      return;
    }
    withEdit(() => {
      const chain = editor!.chain().focus();
      if (style === "h1" || style === "h2" || style === "h3")
        chain.setNode("heading", { level: Number(style.slice(1)) }).run();
      else if (style === "quote") chain.setParagraph().toggleBlockquote().run();
      else if (style === "code") chain.toggleCodeBlock().run();
      else chain.clearNodes().setParagraph().run();
    });
  }

  /** Increase / decrease indent: list nesting inside a list, `w:ind` outside. */
  function shiftIndent(steps: number) {
    withEdit(() => {
      if (inList) {
        const chain = editor!.chain().focus();
        const item = editor!.isActive("taskItem") ? "taskItem" : "listItem";
        if (steps > 0) chain.sinkListItem(item).run();
        else chain.liftListItem(item).run();
        return;
      }
      editor!.chain().focus().shiftParagraphIndent(steps).run();
    });
  }

  /** A contents page that lists the headings as they stand, on the page and in Word. */
  function insertTableOfContents() {
    withEdit(() => {
      // With the caret at the start of a heading, the contents go in above it and list it.
      const { $from } = editor!.state.selection;
      const from = $from.depth && !$from.parentOffset ? $from.before() : $from.pos;
      editor!
        .chain()
        .focus()
        .insertContent(contentsBlocks(documentHeadings(editor!.state.doc, from), { fieldId: `toc-${crypto.randomUUID()}`, styles: wordCatalogue }))
        .run();
    });
  }

  /** Opens the outline to choose the heading; the reference goes where the cursor was. */
  function insertCrossReference() {
    if (!editor) return;
    setReferencePick({ at: editor.state.selection.from });
    setOutlineOpen(true);
  }

  /** The heading's title, linked to its Word bookmark: Word follows it, and Spectra writes the bookmark. */
  function referToHeading(entry: DocumentOutlineEntry) {
    const at = referencePick?.at;
    setReferencePick(null);
    if (at === undefined || !entry.blockId) return;
    withEdit(() => {
      editor!
        .chain()
        .focus()
        .setTextSelection(Math.min(at, editor!.state.doc.content.size))
        .insertContent([
          {
            type: "text",
            text: entry.title,
            marks: [{ type: "link", attrs: { href: `#${crossReferenceAnchor(entry.blockId!)}` } }],
          },
        ])
        .run();
    });
  }

  function insertCitation() {
    const source =
      sourceNavigator.uncited[0] ?? sourceNavigator.entries[0]?.source;
    if (!source) {
      setSourcesOpen(true);
      return;
    }
    withEdit(() => {
      editor!
        .chain()
        .focus()
        .insertContent({
          type: "spectraCitation",
          attrs: {
            id: uniqueToken(),
            sourceId: source.id,
            label: source.title.slice(0, 60) || "Citation",
          },
        })
        .run();
    });
  }

  function saveNamedStyle(label: string) {
    const trimmed = label.trim();
    if (!trimmed) return;
    const id = `style:${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    patchContent({
      namedStyles: [
        ...namedStyles.filter((style) => style.id !== id),
        {
          id,
          label: trimmed,
          // A named style is a snapshot of what this paragraph already looks
          // like, so "make everything else look like this" is one click rather
          // than five remembered settings.
          attrs: {
            ...(blockAttrs.lineSpacing
              ? { lineSpacing: blockAttrs.lineSpacing }
              : {}),
            ...(blockAttrs.spacingAfter
              ? { spacingAfter: blockAttrs.spacingAfter }
              : {}),
            ...(blockAttrs.indentLevel
              ? { indentLevel: blockAttrs.indentLevel }
              : {}),
            ...(blockAttrs.frameBorder
              ? { frameBorder: blockAttrs.frameBorder }
              : {}),
            ...(blockAttrs.frameShading
              ? { frameShading: blockAttrs.frameShading }
              : {}),
          },
        },
      ],
    });
    withEdit(() => editor!.chain().focus().setParagraphStyle(id).run());
  }

  function applyNamedStyle(styleId: string) {
    const style = namedStyles.find((entry) => entry.id === styleId);
    withEdit(() => {
      const chain = editor!
        .chain()
        .focus()
        .setParagraphStyle(styleId || null);
      const attrs = style?.attrs ?? {};
      if (typeof attrs.lineSpacing === "number")
        chain.setParagraphLineSpacing(attrs.lineSpacing);
      if (typeof attrs.spacingAfter === "number")
        chain.setParagraphSpacing(attrs.spacingAfter);
      if (typeof attrs.frameBorder === "string")
        chain.setParagraphBorder(attrs.frameBorder);
      if (typeof attrs.frameShading === "string")
        chain.setParagraphShading(attrs.frameShading);
      chain.run();
    });
  }

  const documentHandlers: DocumentCommandHandlers = {
    editable: canEdit,
    history: {
      undo: () => withEdit(() => editor!.chain().focus().undo().run()),
      redo: () => withEdit(() => editor!.chain().focus().redo().run()),
      canUndo: Boolean(editor?.can().undo()),
      canRedo: Boolean(editor?.can().redo()),
    },
    find: {
      toggle: () => setFindOpen((open) => !open),
      open: findOpen,
      toggleReplace: () => {
        setFindOpen(true);
        setReplaceOpen((open) => !open);
      },
      replaceOpen,
      replaceAll: replaceAllMatches,
      matchCount: findMatches.length,
    },
    comments: {
      toggle: () =>
        studioContract.inspector.open === "comments"
          ? studioContract.inspector.hide()
          : studioContract.inspector.show("comments"),
      open: studioContract.inspector.open === "comments",
      ...(strictNative
        ? {
            preservedNote:
              "Spectra threads live beside the document. Word's own comment parts stay exactly as the file has them.",
          }
        : {}),
    },
    format: {
      style: {
        value: activeStyle,
        set: applyStyle,
        // A Word document offers its own styles, so Word reopens each paragraph under the name chosen here.
        options: wordStyleChoices.length ? wordStyleChoices : DOCUMENT_STYLE_OPTIONS,
      },
      fontFamily: {
        ...(typeof textStyleAttrs.fontFamily === "string"
          ? { value: textStyleAttrs.fontFamily }
          : {}),
        set: (family) =>
          withEdit(() =>
            family
              ? editor!.chain().focus().setFontFamily(family).run()
              : editor!.chain().focus().unsetFontFamily().run(),
          ),
      },
      // Sizes are points, as in Word and Notion: what the picker says is what an
      // import of the same text says, and 12 is the body text's own size.
      fontSize: {
        value: pointsFromCssSize(textStyleAttrs.fontSize) ?? wordCatalogue?.paragraph[wordCatalogue.defaultStyleId]?.fontSizePoints ?? DOCUMENT_BODY_POINTS,
        set: (size) =>
          withEdit(() =>
            editor!.chain().focus().setFontSize(`${size}pt`).run(),
          ),
      },
      bold: {
        active: editor?.isActive("bold"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleBold().run()),
      },
      italic: {
        active: editor?.isActive("italic"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleItalic().run()),
      },
      underline: {
        active: editor?.isActive("underline"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleUnderline().run()),
      },
      strike: {
        active: editor?.isActive("strike"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleStrike().run()),
      },
      color: {
        ...(typeof textStyleAttrs.color === "string"
          ? { value: textStyleAttrs.color }
          : {}),
        set: (value) =>
          withEdit(() =>
            value
              ? editor!.chain().focus().setColor(value).run()
              : editor!.chain().focus().unsetColor().run(),
          ),
      },
      highlight: {
        ...(typeof editor?.getAttributes("highlight").color === "string"
          ? { value: editor.getAttributes("highlight").color as string }
          : {}),
        set: (value) =>
          withEdit(() =>
            value
              ? editor!.chain().focus().toggleHighlight({ color: value }).run()
              : editor!.chain().focus().unsetHighlight().run(),
          ),
      },
      alignment: {
        value: editor?.isActive({ textAlign: "center" })
          ? "center"
          : editor?.isActive({ textAlign: "right" })
            ? "right"
            : editor?.isActive({ textAlign: "justify" })
              ? "justify"
              : "left",
        set: (value) =>
          withEdit(() => editor!.chain().focus().setTextAlign(value).run()),
      },
      lineHeight: {
        ...(typeof blockAttrs.lineSpacing === "number"
          ? { value: blockAttrs.lineSpacing }
          : { value: 1 }),
        set: (value) =>
          withEdit(() =>
            editor!.chain().focus().setParagraphLineSpacing(value).run(),
          ),
      },
      bulletList: {
        active: editor?.isActive("bulletList"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleBulletList().run()),
      },
      numberedList: {
        active: editor?.isActive("orderedList"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleOrderedList().run()),
      },
      indent: {
        increase: () => shiftIndent(1),
        decrease: () => shiftIndent(-1),
        canDecrease: inList
          ? Boolean(editor?.can().liftListItem(editor.isActive("taskItem") ? "taskItem" : "listItem"))
          : Number(blockAttrs.indentLevel) > -8,
      },
      clear: () =>
        withEdit(() =>
          editor!.chain().focus().unsetAllMarks().clearNodes().run(),
        ),
      disabled: !canEdit,
      generalPins: ["fontFamily", "fontSize", "bold", "italic"],
    },
    painter: { held: Boolean(brush), press: pressBrush },
    paragraph: {
      ...(typeof blockAttrs.spacingAfter === "number"
        ? { spacingAfter: blockAttrs.spacingAfter }
        : {}),
      setSpacingAfter: (points) =>
        withEdit(() =>
          editor!.chain().focus().setParagraphSpacing(points).run(),
        ),
      ...(typeof blockAttrs.spacingBefore === "number"
        ? { spacingBefore: blockAttrs.spacingBefore }
        : {}),
      setSpacingBefore: (points) =>
        withEdit(() =>
          editor!.chain().focus().setParagraphSpacingBefore(points).run(),
        ),
      ...(typeof blockAttrs.firstLineIndent === "number"
        ? { firstLineIndent: blockAttrs.firstLineIndent }
        : {}),
      setFirstLineIndent: (points) =>
        withEdit(() =>
          editor!.chain().focus().setParagraphFirstLine(points).run(),
        ),
      superscript: {
        active: Boolean(editor?.isActive("superscript")),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleMark("superscript").run()),
      },
      subscript: {
        active: Boolean(editor?.isActive("subscript")),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleMark("subscript").run()),
      },
      smallCaps: {
        active: Boolean(editor?.isActive("smallCaps")),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleMark("smallCaps").run()),
      },
      border:
        typeof blockAttrs.frameBorder === "string"
          ? blockAttrs.frameBorder
          : "none",
      setBorder: (kind) =>
        withEdit(() => editor!.chain().focus().setParagraphBorder(kind).run()),
      changeCase: (to) =>
        withEdit(() => {
          if (isTextCase(to)) changeCase(editor!, to);
          editor!.commands.focus();
        }),
      shading:
        typeof blockAttrs.frameShading === "string"
          ? blockAttrs.frameShading
          : null,
      setShading: (color) =>
        withEdit(() =>
          editor!.chain().focus().setParagraphShading(color).run(),
        ),
      quote: {
        active: editor?.isActive("blockquote"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleBlockquote().run()),
      },
      codeBlock: {
        active: editor?.isActive("codeBlock"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleCodeBlock().run()),
      },
      inlineCode: {
        active: editor?.isActive("code"),
        toggle: () =>
          withEdit(() => editor!.chain().focus().toggleCode().run()),
      },
      inList,
      ...(Number(blockAttrs.indentLevel)
        ? { listLevel: Number(blockAttrs.indentLevel) }
        : {}),
      demote: () => shiftIndent(1),
      promote: () => shiftIndent(-1),
      canPromote: inList
        ? Boolean(editor?.can().liftListItem(editor.isActive("taskItem") ? "taskItem" : "listItem"))
        : Number(blockAttrs.indentLevel) > 0,
      moveUp: () => withEdit(() => editor!.chain().focus().moveBlock(-1).run()),
      moveDown: () =>
        withEdit(() => editor!.chain().focus().moveBlock(1).run()),
    },
    namedStyles: {
      options: namedStyles.map((style) => ({
        value: style.id,
        label: style.label,
      })),
      apply: applyNamedStyle,
      create: () => setStyleDraft(""),
      ...(namedStyles.length
        ? {}
        : {
            createHint:
              "Captures this paragraph's spacing, indent and frame as a style you can reuse",
          }),
    },
    outline: {
      toggle: () => setOutlineOpen((open) => !open),
      open: outlineOpen,
      headings: outlineEntries.length,
    },
    spellcheck: {
      active: spellcheckOn,
      toggle: () => setSpellcheckOn((on) => !on),
      review: () => {
        setSpellcheckOn(true);
        setProofingReviewOpen((open) => !open);
      },
      reviewOpen: proofingReviewOpen,
      issues: editor ? proofFindings(editor.state).length : 0,
    },
    insert: {
      table: () =>
        withEdit(() =>
          editor!
            .chain()
            .focus()
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .updateAttributes("table", { spectraAuthored: true })
            .run(),
        ),
      chart: () => withEdit(() => insertChartAtCaret(editor!)),
      image: () => imageRef.current?.click(),
      link: () =>
        setLinkDraft(
          typeof editor?.getAttributes("link").href === "string"
            ? (editor.getAttributes("link").href as string)
            : "",
        ),
      linkActive: editor?.isActive("link"),
      unlink: () => withEdit(() => editor!.chain().focus().unsetLink().run()),
      // A new equation opens for typing where it lands, as Alt+= does.
      equationBlock: () => withEdit(() => insertEquationAtCaret(editor!, "block")),
      equationInline: () => withEdit(() => insertEquationAtCaret(editor!, "inline")),
      callout: (kind) =>
        withEdit(() =>
          editor!.chain().focus().setCallout({ type: kind }).run(),
        ),
      divider: () =>
        withEdit(() => editor!.chain().focus().setHorizontalRule().run()),
      symbol: (character) =>
        withEdit(() => editor!.chain().focus().insertContent({ type: "text", text: character }).run()),
      date: () =>
        withEdit(() => editor!.chain().focus().insertContent({ type: "text", text: new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) }).run()),
      taskList: () =>
        withEdit(() => editor!.chain().focus().toggleTaskList().run()),
      taskListActive: editor?.isActive("taskList"),
      reference: () =>
        spectraBus.command("reference.add", {
          hostWorkId: artifactId,
          at: editor ? caretPoint(editor.view) : undefined,
        }),
      citation: () => nativeBinding.format || !sourcesHaveWork ? openAcademic("citation") : insertCitation(),
      ...(sourcesHaveWork || nativeBinding.format
        ? {}
        : {
            citationHint:
              "Cite a source once this document carries one; the Sources rail opens instead",
          }),
      footnote: () => addAcademicNote("footnote"),
      endnote: () => addAcademicNote("endnote"),
      pageBreak: () =>
        withEdit(() => editor!.chain().focus().insertPageBreak().run()),
      sectionBreak: () =>
        withEdit(() => editor!.chain().focus().insertSectionBreak().run()),
      caption: () =>
        withEdit(() => {
          const { doc, selection } = editor!.state;
          const label = captionLabelAt(doc, selection.from);
          const number = nextCaptionNumber(doc, selection.from, label);
          // In a Word document the number is Word's own SEQ field, so Word
          // keeps counting; a Spectra document writes the number it has now.
          const numberNode = nativeBinding.format === "docx"
            ? { type: "wordField", attrs: { native: wordSeqField(label, number, `caption-${crypto.randomUUID()}`) } }
            : { type: "text", text: String(nextSpectraCaptionNumber(doc, selection.from, label, captionStyleId)) };
          return editor!
            .chain()
            .focus()
            .insertContent({
              type: "paragraph",
              // A document with Word styles captions with Word's own Caption style.
              attrs: captionStyleId ? { styleId: captionStyleId } : { blockStyle: "caption" },
              content: [
                { type: "text", text: `${label} ` },
                numberNode,
                { type: "text", text: ": describe what this shows" },
              ],
            })
            .run();
        }),
      tableOfContents: insertTableOfContents,
    },
    table: {
      active: inTable,
      addRowBefore: () =>
        withEdit(() => editor!.chain().focus().addRowBefore().run()),
      addRowAfter: () =>
        withEdit(() => editor!.chain().focus().addRowAfter().run()),
      deleteRow: () =>
        withEdit(() => editor!.chain().focus().deleteRow().run()),
      addColumnBefore: () =>
        withEdit(() => editor!.chain().focus().addColumnBefore().run()),
      addColumnAfter: () =>
        withEdit(() => editor!.chain().focus().addColumnAfter().run()),
      deleteColumn: () =>
        withEdit(() => editor!.chain().focus().deleteColumn().run()),
      mergeCells: () =>
        withEdit(() => editor!.chain().focus().mergeCells().run()),
      splitCell: () =>
        withEdit(() => editor!.chain().focus().splitCell().run()),
      canMerge: Boolean(editor?.can().mergeCells()),
      canSplit: Boolean(editor?.can().splitCell()),
      toggleHeaderRow: () =>
        withEdit(() => editor!.chain().focus().toggleHeaderRow().run()),
      headerRowActive: Boolean(editor?.isActive("tableHeader")),
      deleteTable: () =>
        withEdit(() => editor!.chain().focus().deleteTable().run()),
      applyStyle: (style: string) => withEdit(() => applyTableStyle(editor!, style)),
      lines: (() => {
        const current = editor && inTable ? tableAtSelection(editor) : undefined;
        return current ? tableLines(current.node) : undefined;
      })(),
      setLines: (lines: string) =>
        withEdit(() => setTableLines(editor!, { lines: lines as TableLines })),
      lineColor: (() => {
        const current = editor && inTable ? tableAtSelection(editor) : undefined;
        return typeof current?.node.attrs.lineColor === "string" ? current.node.attrs.lineColor : undefined;
      })(),
      setLineColor: (color: string | null) => withEdit(() => setTableLines(editor!, { lineColor: color })),
      cellFill: editor && inTable ? selectedCellFill(editor) : undefined,
      setCellFill: (color: string | null) => withEdit(() => setCellFill(editor!, color)),
      ...(() => {
        // Rows and columns of a plain Word table are written as Word's own; a
        // table with merged or nested cells keeps its shape as Word has it.
        const currentTable = editor && inTable ? tableAtSelection(editor)?.node : undefined;
        const authoredHere = currentTable?.attrs.spectraAuthored === true;
        let irregular = false;
        currentTable?.descendants((node) => {
          if (irregular) return false;
          if (node.type.name === "table") irregular = true;
          if (Number(node.attrs.colspan) > 1 || Number(node.attrs.rowspan) > 1) irregular = true;
          return !irregular;
        });
        return strictNative && inTable && !authoredHere && irregular
          ? {
              nativeStructureReason:
                "This table has merged or nested cells from the Word file. Spectra edits the text in its cells; its rows and columns stay as Word has them.",
            }
          : {};
      })(),
    },
    image: {
      active: Boolean(activeImage),
      ...(typeof activeImage?.attrs.wrap === "string"
        ? { wrap: activeImage.attrs.wrap }
        : {}),
      setWrap: (wrap) =>
        withEdit(() =>
          editor!.chain().focus().updateAttributes(activeImage?.type ?? "image", { wrap }).run(),
        ),
      ...(Number(activeImage?.attrs.widthPercent)
        ? { width: Number(activeImage!.attrs.widthPercent) }
        : activeImage?.type === "nativeDocxImage" && Number(activeImage.attrs.widthEmu)
          ? { width: Math.max(1, Math.min(100, Number(activeImage.attrs.widthEmu) / TEXT_COLUMN_EMU * 100)) }
        : (() => {
            // A picture never resized shows at its natural size: read that from the
            // page instead of claiming it fills the column.
            const shown = activeImage ? renderedImagePercent(editor, activeImage.pos) : undefined;
            return shown ? { width: shown } : {};
          })()),
      setWidth: (percent) =>
        withEdit(() =>
          editor!
            .chain()
            .focus()
            .updateAttributes(
              activeImage?.type ?? "image",
              resizedImageAttrs(activeImage?.attrs ?? {}, percent, activeImage?.type === "nativeDocxImage"),
            )
            .run(),
        ),
      ...(typeof activeImage?.attrs.alt === "string"
        ? { alt: activeImage.attrs.alt }
        : {}),
      editAlt: () =>
        setAltDraft(
          typeof activeImage?.attrs.alt === "string"
            ? activeImage.attrs.alt
            : "",
        ),
      replace: () => imageRef.current?.click(),
      remove: () =>
        withEdit(() => editor!.chain().focus().deleteSelection().run()),
    },
    equation: {
      active: Boolean(activeEquation),
      readOnly: activeEquation?.attrs.nativeReadOnly === true,
      source: mathSource,
      setSource: setMathSourceMode,
      insertMath: (latex) =>
        withEdit(() => {
          const open = activeMathEditor();
          if (open) {
            open.insert(latex);
            return true;
          }
          // Nothing open to type into (still loading): add it at the end.
          if (!activeEquation) return false;
          const current = typeof activeEquation.attrs.latex === "string" ? activeEquation.attrs.latex : "";
          return editor!
            .chain()
            .command(({ tr }) => {
              tr.setNodeAttribute(activeEquation.pos, "latex", `${current}${templateAsLatex(latex)}`);
              return true;
            })
            .run();
        }),
      ...(activeEquation
        ? {
            display:
              activeEquation.type === "inlineEquation" || activeEquation.attrs.display === "inline"
                ? ("inline" as const)
                : ("block" as const),
          }
        : {}),
      setDisplay: (display) =>
        withEdit(() => {
          if (activeEquation?.type === "inlineEquation") {
            // An equation in the sentence moves onto its own line after it.
            if (display === "inline") return true;
            const $at = editor!.state.doc.resolve(activeEquation.pos);
            const after = $at.after($at.depth);
            return editor!
              .chain()
              .focus()
              .deleteRange({ from: activeEquation.pos, to: activeEquation.pos + 1 })
              .insertContentAt(after - 1, { type: "equation", attrs: { latex: activeEquation.attrs.latex ?? "", display: "block", alignment: "center" } })
              .run();
          }
          return editor!
            .chain()
            .focus()
            .updateAttributes("equation", {
              display: display === "inline" ? "inline" : "block",
            })
            .run();
        }),
      ...(typeof activeEquation?.attrs.alignment === "string"
        ? { alignment: activeEquation.attrs.alignment }
        : {}),
      setAlignment: (alignment) =>
        withEdit(() =>
          editor!
            .chain()
            .focus()
            .updateAttributes("equation", { alignment })
            .run(),
        ),
      // Selecting the node is what opens its LaTeX field: the equation is edited
      // where it sits, not in a dialogue at the edge of the screen.
      edit: () => {
        if (!editor || !activeEquation) return;
        editor.chain().focus().setNodeSelection(activeEquation.pos).run();
      },
      remove: () =>
        withEdit(() => editor!.chain().focus().deleteSelection().run()),
    },
    page: {
      size: pageSetup.size,
      setSize: (size) => patchContent({ pageSetup: withPreset(pageSetup, { size }) }),
      orientation: pageSetup.orientation,
      setOrientation: (orientation) =>
        patchContent({
          pageSetup: withPreset(pageSetup, {
            orientation: orientation === "landscape" ? "landscape" : "portrait",
          }),
        }),
      margins: pageSetup.margins,
      setMargins: (margins) =>
        patchContent({ pageSetup: withPreset(pageSetup, { margins }) }),
      columns: pageSetup.columns,
      setColumns: (columns) =>
        patchContent({
          pageSetup: {
            ...pageSetup,
            columns: Math.max(1, Math.min(3, columns)),
          },
        }),
      editHeader: () =>
        setChromeDraft({ slot: "header", text: pageSetup.header }),
      headerText: pageSetup.header,
      editFooter: () =>
        setChromeDraft({ slot: "footer", text: pageSetup.footer }),
      footerText: pageSetup.footer,
      canvas: pageLayout,
      setCanvas: setPageLayout,
      spreadReason: mode === "split" ? "Open the document full to lay its pages side by side" : undefined,
      focus: focusMode,
      toggleFocus: () => {
        if (focusMode) {
          setDocMode("write");
          return;
        }
        setDocMode("focus");
        setOutlineOpen(false);
        setSourcesOpen(false);
        setFindOpen(false);
      },
      ...(canPreviewAsReader
        ? { previewAsReader: () => setDocMode("read") }
        : {}),
      templates: [
        { id: "notes", label: "Study notes" },
        { id: "essay", label: "Essay" },
        { id: "lab", label: "Lab report" },
      ],
      applyTemplate: (id) =>
        setPendingTemplate(
          id === "essay" ? "essay" : id === "lab" ? "lab" : "notes",
        ),
    },
    references: {
      sources: {
        toggle: () => setSourcesOpen((open) => !open),
        open: sourcesOpen,
        unresolved: sourceNavigator.unresolved.length,
        count: sourceNavigator.entries.length + sourceNavigator.uncited.length,
      },
      insertBibliography,
      citationStyle: bibliographyStyle,
      setCitationStyle: (style) =>
        patchContent({
          bibliographyStyle:
            style === "author_date" ? "author_date" : "numeric",
        }),
      addSource: () => openAcademic("citation"),
      crossReference: insertCrossReference,
    },
    review: {
      editNote: () => setRevisionsOpen(true),
      moveNote: (key) => changeAcademicNote("move", key),
      deleteNote: (key) => changeAcademicNote("delete", key),
      editWordComment: () => setRevisionsOpen(true),
      editCitation: editAcademicCitation,
      removeCitation: removeAcademicCitation,
      addWordComment: () => openAcademic("comment"),
      proposeText: () => openAcademic("revision"),
      acceptRevision: (key) => reviewAcademicRevision(key, "accept"),
      rejectRevision: (key) => reviewAcademicRevision(key, "reject"),
      deleteWordComment: (id) => {
        const found = editableComments.find(({ item }) => item.commentId === id);
        if (found?.item.comment) runAcademic([{ kind: "delete-word-comment", commentId: id, expectedText: found.item.comment.text }]);
      },
      showTrackedChanges: () => setRevisionsOpen((open) => !open),
      trackedChangesOpen: revisionsOpen,
      trackedChangeCount: trackedPlaceholders.length,
      revisionsPreservedReason:
        "Review individual supported revisions in the rail. Whole-document review is unavailable when native structural or formatting revisions may be present.",
      acceptRevisions: () => undefined,
      rejectRevisions: () => undefined,
      updateFields: () => undefined,
      fieldsPreservedReason:
        "Field results stay as Word calculated them. Spectra never recalculates a field, so a stale page number is Word's to refresh.",
    },
    exportCopies: {
      formats: [...DOCUMENT_EXPORT_COPIES],
      run: async (format) => {
        setExportBusy(format);
        try {
          await exportDocument(
            format as "docx" | "pdf" | "html" | "md" | "txt",
          );
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "The document copy could not be exported.");
        } finally {
          setExportBusy(null);
        }
      },
      busyFormat: exportBusy,
      noun: "document",
    },
    importCopy: {
      open: () => importRef.current?.click(),
      busy: importing,
      noun: "document",
    },
    print: () => void printDocument().catch(() => window.print()),
  };

  const selectionKind = activeImage
    ? "Image"
    : activeEquation
      ? "Equation"
      : inTable
        ? "Table"
        : undefined;

  const documentCommands = documentCommandBindings(documentHandlers);
  /**
   * The registry view of those bindings, keyed by id. Everything that is not
   * the work bar — the selection toolbar, the slash menu, a keyboard path —
   * dispatches through this map, so availability is decided once (C2).
   */
  const documentCommandMap = useMemo(() => {
    const entries = documentCommands.map((binding, index) => {
      const command = commandForBinding("document", binding, index);
      return [command.id, { binding, command }] as const;
    });
    return new Map(entries);
    // documentCommands is rebuilt every render by design: it reads live editor
    // state. The map is derived from it in the same frame.
  }, [documentCommands]);
  const documentCommandCtx = useMemo(
    () =>
      commandContext(
        "document",
        studioContract.can,
        studioContract.role,
        selectionKind,
        {
          compatibilityProfile: studioContract.compatibilityProfile,
          fidelity: studioContract.fidelity,
          artifactId,
        },
        studioContract.executeApplicationCommand,
      ),
    [
      artifactId,
      selectionKind,
      studioContract.can,
      studioContract.compatibilityProfile,
      studioContract.executeApplicationCommand,
      studioContract.fidelity,
      studioContract.role,
    ],
  );
  const runDocumentCommandLatest = useLatest((id: string) => void runDocumentCommand(id));
  // What proofing found at a word, for the right-click and for the card a click on it opens.
  const proofGroups = (view: NonNullable<typeof editor>["view"], finding: ProofFinding & { offers: string[] }, card = false): StudioMenuGroup[] => [
    [
      {
        key: "proof-message",
        kind: "note",
        title: finding.language ? `${LANGUAGE_NAME[finding.language]} ${PROOF_KIND_LABEL[finding.kind].toLowerCase()}` : PROOF_KIND_LABEL[finding.kind],
        tone: finding.kind,
        label: finding.message,
        detail: finding.offers.length ? undefined : finding.kind === "spelling" ? "No suggestions" : "Nothing to put in its place",
        onSelect: () => undefined,
      },
      ...finding.offers.slice(0, 5).map((offer) => ({
        key: `proof-${offer || "remove"}`,
        kind: "suggestion" as const,
        label: offer === "" ? "Remove it" : offer.trim() === "" ? "One space" : offer,
        onSelect: () => void applyProofFix(view, finding, offer),
      })),
    ],
    card
      ? [
          { key: "proof-ignore", kind: "tool", label: "Ignore", icon: CircleSlash, onSelect: () => ignoreProofFinding(view, finding, "once", artifactId) },
          {
            key: "proof-more",
            kind: "tool",
            label: "More",
            icon: MoreHorizontal,
            onSelect: () => undefined,
            items: [
              { key: "proof-ignore-all", label: "Ignore all", icon: CircleSlash, onSelect: () => ignoreProofFinding(view, finding, "all", artifactId) },
              ...(finding.word ? [{ key: "proof-add", label: "Add to dictionary", icon: BookmarkPlus, onSelect: () => ignoreProofFinding(view, finding, "dictionary", artifactId) }] : []),
            ],
          },
        ]
      : [
      { key: "proof-ignore", label: "Ignore", icon: X, onSelect: () => ignoreProofFinding(view, finding, "once", artifactId) },
      { key: "proof-ignore-all", label: "Ignore all", icon: CircleSlash, onSelect: () => ignoreProofFinding(view, finding, "all", artifactId) },
      ...(finding.word ? [{ key: "proof-add", label: "Add to dictionary", icon: BookmarkPlus, onSelect: () => ignoreProofFinding(view, finding, "dictionary", artifactId) }] : []),
    ],
  ];
  useStudioContextItems(({ target, x, y }) => {
    if (target.closest("[data-reference-id]") || !target.closest(".ProseMirror")) return null;
    const run = (id: string) => () => runDocumentCommandLatest.current(id);
    const groups: StudioMenuGroup[] = [];
    const pressed = canEdit && editor ? editor.view.posAtCoords({ left: x, top: y }) : null;
    const finding = pressed && editor && spellcheckOn ? proofFindingAt(editor.view, pressed.pos) : null;
    // First, as in Word: what is wrong, what it was meant to be, and leaving it be.
    if (finding && editor) groups.push(...proofGroups(editor.view, finding));
    // Formatting is on the floating bar that opens with this menu; the rest folds into submenus.
    const more: StudioMenuItem[] = [];
    if (canEdit && target.closest("td, th"))
      more.push({
        key: "table",
        label: "Table",
        icon: Table2,
        onSelect: () => undefined,
        items: [
          { key: "row-before", label: "Insert row above", icon: ArrowUp, onSelect: run("document.table.row.before") },
          { key: "row-after", label: "Insert row below", icon: ArrowDown, onSelect: run("document.table.row.after") },
          { key: "column-before", label: "Insert column left", icon: ArrowLeft, onSelect: run("document.table.column.before") },
          { key: "column-after", label: "Insert column right", icon: ArrowRight, onSelect: run("document.table.column.after") },
          { key: "merge", label: "Merge cells", icon: Square, disabled: !editor?.can().mergeCells(), onSelect: run("document.table.merge") },
          { key: "split", label: "Split cell", icon: Columns3, disabled: !editor?.can().splitCell(), onSelect: run("document.table.split") },
          { key: "row-delete", label: "Delete row", icon: Trash2, danger: true, onSelect: run("document.table.row.delete") },
          { key: "column-delete", label: "Delete column", icon: Trash2, danger: true, onSelect: run("document.table.column.delete") },
        ],
      });
    if (canEdit && target.closest("a[href]"))
      more.push({
        key: "link",
        label: "Link",
        icon: Link2,
        onSelect: () => undefined,
        items: [
          { key: "link-edit", label: "Edit link", icon: Pencil, onSelect: run("insert.link") },
          { key: "unlink", label: "Remove link", icon: Unplug, onSelect: run("insert.link.remove") },
        ],
      });
    if (canEdit)
      more.push({
        key: "insert",
        label: "Insert",
        icon: Plus,
        onSelect: () => undefined,
        items: [
          { key: "insert-table", label: "Table", icon: Table2, onSelect: run("insert.table") },
          { key: "insert-chart", label: target.closest("td, th") ? "Chart of this table" : "Chart", icon: BarChart3, onSelect: run("insert.chart") },
          { key: "insert-image", label: "Image", icon: ImageIcon, onSelect: run("insert.image") },
          { key: "insert-divider", label: "Divider", icon: Minus, onSelect: run("insert.divider") },
        ],
      });
    if (more.length) groups.push(more);
    return groups;
  });
  const runDocumentCommand = async (id: string, value?: CommandParam) => {
    const entry = documentCommandMap.get(id);
    if (!entry) return false;
    const availability = entry.command.availability(documentCommandCtx);
    if (availability.state !== "enabled") return false;
    try {
      const outcome = await entry.command.execute(documentCommandCtx, value);
      if (outcome === false) return false;
      if (outcome === true) return true;
      if (
        !outcome ||
        typeof outcome !== "object" ||
        outcome.status !== "completed" ||
        (outcome.data &&
          typeof outcome.data === "object" &&
          "changed" in outcome.data &&
          outcome.data.changed === false)
      ) {
        if (outcome?.status === "failed" || outcome?.status === "unavailable")
          toast.error(outcome.message);
        return false;
      }
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "The document command could not be completed.",
      );
      return false;
    }
  };
  useEffect(() => spectraBus.handle("document.executeCommand", async ({ artifactId: targetId, commandId, params }) => {
    if (targetId !== artifactId) return undefined;
    const entry = documentCommandMap.get(commandId);
    if (!entry) {
      return {
        commandId,
        status: "unavailable",
        effect: "mutate",
        message: "This command is not registered for the active document.",
      } satisfies import("../commands/types").CommandExecutionResult;
    }
    const availability = entry.command.availability(documentCommandCtx);
    if (availability.state !== "enabled") {
      return {
        commandId,
        status: "unavailable",
        effect: "mutate",
        message: availability.state === "disabled"
          ? availability.reason
          : "This command is not available for the active document.",
      } satisfies import("../commands/types").CommandExecutionResult;
    }
    const outcome = await entry.command.execute(documentCommandCtx, params as CommandParam);
    return outcome && typeof outcome === "object" ? outcome : {
      commandId,
      status: "failed",
      effect: "mutate",
      message: "This document command did not confirm a completed change.",
    } satisfies import("../commands/types").CommandExecutionResult;
  }), [artifactId, documentCommandCtx, documentCommandMap]);
  const documentCommandAvailability = (id: string) => {
    const entry = documentCommandMap.get(id);
    if (!entry) return { enabled: false };
    const state = entry.command.availability(documentCommandCtx);
    if (state.state === "enabled") return { enabled: true };
    // "hidden" carries no sentence: the viewer lacks the capability, so the verb
    // is absent rather than explained. "disabled" always carries one.
    return state.state === "disabled"
      ? { enabled: false, reason: state.reason }
      : { enabled: false };
  };
  const slashDispatch = slashDispatchRef;
  /**
   * What the floating bar offers, in the order a hand reaches for it. The list
   * is ids only: the bindings, their live state and their availability all come
   * from the one command set, so nothing here can drift from the work bar.
   */
  const selectionToolbarEntries = (
    [
      "document.format.style",
      "document.format.bold",
      "document.format.italic",
      "document.format.underline",
      "document.format.highlight",
      "document.format.align",
      "document.insert.link",
      ...(editor?.isActive("link") ? ["document.insert.link.remove"] : []),
      ...(inTable
        ? [
            "document.table.row.after",
            "document.table.column.after",
            "document.table.merge",
            "document.table.split",
            "document.table.row.delete",
            "document.table.column.delete",
          ]
        : []),
      ...(activeImage
        ? [
            "document.image.wrap",
            "document.image.width",
            "document.image.alt",
            "document.image.replace",
          ]
        : []),
      ...(activeEquation
        ? [
            "document.equation.display",
            "document.equation.align",
            "document.equation.edit",
          ]
        : []),
    ] as const
  ).flatMap<DocumentSelectionEntry>((id) => {
    const entry = documentCommandMap.get(id);
    return entry ? [{ id, binding: entry.binding }] : [];
  });
  useEffect(() => {
    // Keeps the menu's dispatcher current without rebuilding the editor. The
    // items themselves are built when the menu opens, from this pair.
    slashDispatch.current = {
      run: runDocumentCommand,
      availability: documentCommandAvailability,
    };
  });
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    // Spectra draws its own marks (editor/proofing.ts): the browser's would mark every other language red and ignore "Ignore".
    editor.view.dom.setAttribute("spellcheck", "false");
    refreshProofing();
  }, [editor, spellcheckOn]);
  const findKey = findMatches.map((match) => `${match.from}:${match.to}`).join(",");
  const findDoc = editor?.state.doc;
  useEffect(() => {
    // Every match is painted, the current one stronger, without touching the document.
    if (!editor || editor.isDestroyed || !findKey) return;
    const ranges = findMatches.map((match) => documentDomRange(editor, match));
    const painted = paintFindMatches(ranges, findCursor);
    return painted;
    // findMatches is rebuilt each render; findKey and the doc stand for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, findKey, findDoc, findCursor]);
  const findQueryKey = findOpen ? `${findDraft}|${JSON.stringify(findOptions)}` : "";
  useEffect(() => {
    // While typing, the page shows the first match after the caret.
    if (!editor || editor.isDestroyed || !findQueryKey || !findMatches.length) return;
    const caret = editor.state.selection.from;
    const index = Math.max(0, findMatches.findIndex((match) => match.from >= caret));
    setFindCursor(index);
    revealDocumentRange(editor, findMatches[index]!);
    // Only a new query or option moves the view; edits to the page do not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, findQueryKey]);

  return (
    <div
      ref={studioRef}
      className="spectra-document-studio flex h-full min-h-0 flex-col bg-[var(--bg-primary)]"
      data-focus={focusMode || undefined}
      data-doc-mode={docMode}
      data-compact={mode === "split" || undefined}
      data-layout={pageLayout}
      data-page-size={pageSetup.size}
      data-orientation={pageSetup.orientation}
      data-margins={pageSetup.margins}
      data-columns={pageSetup.columns > 1 ? pageSetup.columns : undefined}
      style={pageStyle(geometry)}
      data-show-kept={(showKept && syncedFile) || undefined}
    >
      {keptMenu ? createPortal(
        <DropdownMenu open onOpenChange={(open) => !open && setKeptMenu(null)}>
          <DropdownMenuTrigger asChild>
            <span aria-hidden style={{ position: "fixed", left: keptMenu.x, top: keptMenu.y, width: 0, height: 0 }} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="bottom" sideOffset={2} className="w-[260px]" layer="composer-dock">
            <DropdownMenuLabel className="whitespace-normal font-normal leading-snug text-[var(--text-secondary)]">
              Kept as it is in the original file. Spectra cannot edit this part yet, and saves it back unchanged.
            </DropdownMenuLabel>
            {syncedFile ? (
              <DropdownMenuItem onSelect={() => setShowKept((shown) => !shown)}>
                <Highlighter className="size-3.5 text-[var(--text-tertiary)]" />
                {showKept ? "Stop highlighting kept parts" : "Highlight every kept part"}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>,
        // The panel moves on a transform, which would carry a fixed anchor with it.
        layerRoot(),
      ) : null}
      {!focusMode ? header : null}
      {/* One bar. Off-default activities (Page canvas, Focus) stay in the bar
          with the active treatment so the writer can see they left continuous. */}
      <ArtifactWorkbar
        label="Document tools"
        selectionContext={selectionKind}
        modes={[]}
        context={docMode === "read" ? (readOnly ? "Read only" : "Reader preview") : undefined}
        {...((docMode === "read" || docMode === "review") && !readOnly
          ? {
              primary: {
                label: "Back to editing",
                icon: Pencil,
                requires: "edit" as const,
                onSelect: () => setDocMode("write"),
              },
            }
          : {})}
        actions={documentCommands}
      />
      {canEdit && editor && formatBarHost
        ? createPortal(
            <DocumentSelectionToolbar
              entries={selectionToolbarEntries}
              run={runDocumentCommand}
              availability={documentCommandAvailability}
            />,
            formatBarHost,
          )
        : null}
      <input
        ref={imageRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file || !editor) return;
          void (async () => {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const mediaType =
              bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
                ? "image/png"
                : bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8
                  ? "image/jpeg"
                  : "";
            if (!mediaType) {
              toast.error("Word pictures must be PNG or JPEG files.");
              return;
            }
            const blob = new Blob([bytes], { type: mediaType });
            const sha256 = await artifactBlobSha256(blob);
            const extension = mediaType === "image/jpeg" ? "jpg" : "png";
            const uploaded = await uploadArtifactAsset({
              artifactId,
              path: `document/images/${sha256}.${extension}`,
              name: file.name || `image-${sha256.slice(0, 12)}.${extension}`,
              mediaType,
              sha256,
              blob,
            });
            const attrs = {
              src: `/api/spectra/assets/content?assetId=${encodeURIComponent(uploaded.assetId)}`,
              assetId: uploaded.assetId,
              mediaType,
              ...imageEmuAttributes(bytes, mediaType),
            };
            withEdit(() => {
              const chain = editor.chain().focus();
              if (activeImage) chain.updateAttributes(activeImage.type, attrs);
              else chain.setImage(attrs);
              chain.run();
            });
          })().catch((error) => {
            toast.error(error instanceof Error ? error.message : "The image could not be uploaded.");
          });
        }}
      />
      <input
        ref={importRef}
        type="file"
        accept=".docx,.odt,.pdf,.html,.htm,.txt,.md,.markdown"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void importDocument(file);
        }}
      />
      <div className="spectra-editor-body">
        {proofingReviewOpen && spellcheckOn && editor ? (
          <ProofingReview editor={editor} documentId={artifactId} readOnly={readOnly} onClose={() => setProofingReviewOpen(false)} />
        ) : null}
        {findOpen ? (
          <div className="spectra-document-findbar">
            <Search className="h-4 w-4" />
            <label>
              <span className="sr-only">Find text</span>
              <input
                autoFocus
                value={findDraft}
                onChange={(event) => {
                  setFindDraft(event.target.value);
                  setFindCursor(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") closeFind();
                  if (event.key === "Enter")
                    selectFindMatch(event.shiftKey ? -1 : 1);
                }}
                placeholder="Find in document"
              />
              <small>
                {findMatches.length
                  ? `${Math.min(findCursor + 1, findMatches.length)} of ${findMatches.length}${findMatches[Math.min(findCursor, findMatches.length - 1)]?.readOnly ? ", kept as Word has it" : ""}`
                  : findDraft
                    ? findOptions.regex &&
                      !documentFindPattern(findDraft, findOptions)
                      ? "Not a valid pattern"
                      : "No matches"
                    : ""}
              </small>
            </label>
            <div
              className="spectra-document-find-options"
              role="group"
              aria-label="Match options"
            >
              {(
                [
                  ["caseSensitive", "Aa", "Match case"],
                  ["wholeWord", "W", "Whole word"],
                  ["regex", ".*", "Regular expression"],
                ] as const
              ).map(([option, glyph, label]) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={findOptions[option] === true}
                  data-active={findOptions[option] === true || undefined}
                  title={label}
                  aria-label={label}
                  onClick={() => {
                    setFindOptions((current) => ({
                      ...current,
                      [option]: !current[option],
                    }));
                    setFindCursor(0);
                  }}
                >
                  {glyph}
                </button>
              ))}
            </div>
            <button
              type="button"
              disabled={!findMatches.length}
              onClick={() => selectFindMatch(-1)}
              aria-label="Previous match"
            >
              <ChevronDown className="h-4 w-4 rotate-180" />
            </button>
            <button
              type="button"
              disabled={!findMatches.length}
              onClick={() => selectFindMatch(1)}
              aria-label="Next match"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
            {replaceOpen ? (
              <>
                <input
                  data-find-replace=""
                  value={replaceDraft}
                  disabled={readOnly}
                  onChange={(event) => setReplaceDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") closeFind();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (event.metaKey || event.ctrlKey) runDocumentCommand("document.navigate.replace", true);
                      else replaceCurrentMatch();
                    }
                  }}
                  placeholder="Replace with"
                  aria-label="Replacement text"
                />
                <button
                  type="button"
                  data-find-replace=""
                  disabled={!findMatches.length || readOnly || findMatches[Math.min(findCursor, findMatches.length - 1)]?.readOnly}
                  onClick={replaceCurrentMatch}
                >
                  Replace
                </button>
                <button
                  type="button"
                  data-find-replace=""
                  disabled={findMatches.length === findReadOnlyCount || readOnly}
                  title={findReadOnlyCount ? `${findReadOnlyCount} ${findReadOnlyCount === 1 ? "match is" : "matches are"} in a part Word keeps as it is, and stays.` : undefined}
                  onClick={() =>
                    runDocumentCommand("document.navigate.replace", true)
                  }
                >
                  Replace all
                </button>
              </>
            ) : null}
            <button
              type="button"
              data-find-close=""
              aria-label="Close find and replace"
              onClick={closeFind}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}
        {linkDraft !== null ? (
          <DocumentInlinePanel
            label={editor?.isActive("link") ? "Edit link" : "Add link"}
            detail={
              linkDraft.trim() && !linkAddress(linkDraft)
                ? "Use a web address, an email address, or # and a heading's bookmark."
                : "The selected text becomes the link. Clear the address to remove it."
            }
            value={linkDraft}
            placeholder="https://example.com"
            confirmLabel="Apply"
            onChange={setLinkDraft}
            onCancel={() => setLinkDraft(null)}
            onConfirm={() => {
              const href = linkDraft.trim() ? linkAddress(linkDraft) : "";
              if (href === undefined) return;
              withEdit(() =>
                href
                  ? editor!
                      .chain()
                      .focus()
                      .extendMarkRange("link")
                      .setLink({ href })
                      .run()
                  : editor!
                      .chain()
                      .focus()
                      .extendMarkRange("link")
                      .unsetLink()
                      .run(),
              );
              setLinkDraft(null);
            }}
          />
        ) : null}
        {academicDraft ? (
          <DocumentInlinePanel
            label={academicDraft.kind === "citation" ? "Word citation" : academicDraft.kind === "comment" ? "Word comment" : "Proposed text"}
            detail={academicDraft.kind === "citation" ? "Enter only metadata you know. These details are user supplied; adding a URL does not verify the source." : academicDraft.kind === "comment" ? "This annotation is stored in the Word file. Its author label does not invite anyone or change Spectra conversations." : "The selected original text remains available for review and undo. An empty replacement proposes a deletion."}
            value={academicDraft.text}
            placeholder={academicDraft.kind === "citation" ? "Source title" : academicDraft.kind === "comment" ? "Comment on this range" : "Replacement text"}
            multiline={academicDraft.kind !== "citation"}
            confirmLabel={academicDraft.citationId ? "Save citation" : academicDraft.kind === "revision" ? "Propose change" : "Insert"}
            onChange={(text) => setAcademicDraft({ ...academicDraft, text })}
            onCancel={() => setAcademicDraft(null)}
            onConfirm={submitAcademicDraft}
          >
            <label>Author{academicDraft.kind === "citation" ? " (optional)" : ""}<input aria-label="Native author" value={academicDraft.author} onChange={(event) => setAcademicDraft({ ...academicDraft, author: event.target.value })} /></label>
            {academicDraft.kind === "citation" ? <>
              <CitationSourcePickers
                sources={availableWordSources}
                source={academicDraft.source}
                showSources={!academicDraft.citationId}
                onChooseSource={chooseWordSource}
                onNewSource={() => setAcademicDraft({ ...academicDraft, source: undefined, text: "", author: "", year: "", url: "" })}
                onSourceType={(sourceType) => setAcademicDraft({ ...academicDraft, source: { ...(academicDraft.source ?? { tag: `Source${crypto.randomUUID().replaceAll("-", "")}`, title: academicDraft.text }), sourceType } })}
              />
              <label>Year (optional)<input aria-label="Source year" value={academicDraft.year} onChange={(event) => setAcademicDraft({ ...academicDraft, year: event.target.value })} /></label>
              <label>Pages (optional)<input aria-label="Citation pages" value={academicDraft.pages} onChange={(event) => setAcademicDraft({ ...academicDraft, pages: event.target.value })} /></label>
              <label>URL (optional)<input aria-label="Source URL" value={academicDraft.url} onChange={(event) => setAcademicDraft({ ...academicDraft, url: event.target.value })} /></label>
            </> : null}
            {academicError ? <p role="alert">{academicError}</p> : null}
          </DocumentInlinePanel>
        ) : null}
        {altDraft !== null ? (
          <DocumentInlinePanel
            label="Alternative text"
            detail="What the picture shows, for a reader who cannot see it. It travels with the image into a Word or PDF copy."
            value={altDraft}
            placeholder="A labelled diagram of the water cycle"
            multiline
            confirmLabel="Save"
            onChange={setAltDraft}
            onCancel={() => setAltDraft(null)}
            onConfirm={() => {
              withEdit(() =>
                editor!
                  .chain()
                  .focus()
                  .updateAttributes(activeImage?.type ?? "image", { alt: altDraft })
                  .run(),
              );
              setAltDraft(null);
            }}
          />
        ) : null}
        {chromeDraft ? (
          <DocumentInlinePanel
            label={
              chromeDraft.slot === "header" ? "Page header" : "Page footer"
            }
            detail="Shown on every page of the page canvas and in a printed copy."
            lines
            value={chromeDraft.text}
            placeholder={
              chromeDraft.slot === "header"
                ? "Title, author, or unit"
                : "Class, date, or page note"
            }
            confirmLabel="Save"
            onChange={(text) =>
              setChromeDraft({ slot: chromeDraft.slot, text })
            }
            onCancel={() => setChromeDraft(null)}
            onConfirm={() => {
              patchContent({
                pageSetup: {
                  ...pageSetup,
                  [chromeDraft.slot]: chromeDraft.text,
                  // The written words replace what Word's part drew for this slot.
                  ...(pageSetup.chrome
                    ? { chrome: (({ [chromeDraft.slot]: _slot, ...rest }) => rest)(pageSetup.chrome) }
                    : {}),
                },
              });
              setChromeDraft(null);
            }}
          />
        ) : null}
        {styleDraft !== null ? (
          <DocumentInlinePanel
            label="Name this style"
            detail="Captures this paragraph's spacing, indent and frame so the rest of the document can match it."
            value={styleDraft}
            placeholder="Question stem"
            confirmLabel="Save style"
            onChange={setStyleDraft}
            onCancel={() => setStyleDraft(null)}
            onConfirm={() => {
              saveNamedStyle(styleDraft);
              setStyleDraft(null);
            }}
          />
        ) : null}
        {importReport || importError ? (
          <div
            className="spectra-document-import-report"
            data-error={Boolean(importError) || undefined}
            role="status"
          >
            <span>
              <strong>
                {importError ? "Couldn't import" : "Import complete"}
              </strong>
              <small>{importError || importReport}</small>
            </span>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => {
                setImportError(undefined);
                setImportReport(undefined);
              }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}
        {pendingTemplate ? (
          <div className="spectra-document-confirm" role="status">
            <span>
              <strong>Replace this document?</strong>
              <small>
                {(pendingTemplate === "notes"
                  ? "Study notes"
                  : pendingTemplate === "essay"
                    ? "Essay"
                    : "Lab report") + " will replace the current pages."}
              </small>
            </span>
            <button type="button" onClick={() => setPendingTemplate(null)}>
              Keep writing
            </button>
            <button
              type="button"
              data-confirm-replace=""
              onClick={() => {
                applyDocumentTemplate(pendingTemplate);
                setPendingTemplate(null);
              }}
            >
              Replace
            </button>
          </div>
        ) : null}
        <div className="spectra-document-canvas-shell">
          {outlineOpen ? (
            <aside className="spectra-document-outline" data-picking={referencePick ? "true" : undefined}>
              <header>
                <strong>{referencePick ? "Refer to a heading" : "Outline"}</strong>
                <button
                  type="button"
                  aria-label={referencePick ? "Cancel cross-reference" : "Close outline"}
                  onClick={() => {
                    if (referencePick) setReferencePick(null);
                    else setOutlineOpen(false);
                  }}
                >
                  <X className="h-4 w-4" />
                </button>
              </header>
              {referencePick && outlineEntries.length ? (
                <p className="spectra-document-outline-hint">Choose the heading. Its title goes in as a link Word can follow.</p>
              ) : null}
              {outlineEntries.map((entry, index) => (
                <button
                  key={`${entry.position}:${index}`}
                  type="button"
                  data-current={
                    activeOutlineEntry?.position === entry.position || undefined
                  }
                  style={{ paddingLeft: 11 + (entry.level - 1) * 12 }}
                  onClick={() =>
                    referencePick
                      ? referToHeading(entry)
                      : editor
                          ?.chain()
                          .focus()
                          // A heading's content starts one past the node itself.
                          .setTextSelection(entry.position + 1)
                          .scrollIntoView()
                          .run()
                  }
                >
                  <span>{index + 1}</span>
                  <strong>{entry.title}</strong>
                  {entry.wordCount ? <em>{entry.wordCount}</em> : null}
                </button>
              ))}
              {!outlineEntries.length ? (
                <p>Add headings to navigate long documents.</p>
              ) : null}
            </aside>
          ) : null}
          {sourcesOpen ? (
            <StudioToolPane id="document-sources" title="Sources" onClose={() => setSourcesOpen(false)}>
            <div className="spectra-document-sources" data-in-pane>
              {sourceNavigator.unresolved.length ? (
                <div className="spectra-document-sources-problem" role="alert">
                  <AlertCircle className="h-3.5 w-3.5" />
                  <p>
                    {sourceNavigator.unresolved.length} citation
                    {sourceNavigator.unresolved.length === 1 ? "" : "s"} point
                    at a source this document does not carry. Attach the source
                    or remove the citation.
                  </p>
                </div>
              ) : null}
              {sourceNavigator.entries.map((entry, index) => (
                <button
                  key={entry.source.id}
                  type="button"
                  onClick={() =>
                    editor
                      ?.chain()
                      .focus()
                      .setTextSelection(entry.uses[0]!.position)
                      .scrollIntoView()
                      .run()
                  }
                >
                  <span>{bibliography[index]?.marker ?? `[${index + 1}]`}</span>
                  <strong>{entry.source.title || "Untitled source"}</strong>
                  <em>
                    {entry.uses.length} citation
                    {entry.uses.length === 1 ? "" : "s"}
                    {entry.sections.length
                      ? ` · ${entry.sections.slice(0, 2).join(", ")}`
                      : ""}
                  </em>
                </button>
              ))}
              {sourceNavigator.uncited.length ? (
                <p className="spectra-document-sources-uncited">
                  {sourceNavigator.uncited.length} attached source
                  {sourceNavigator.uncited.length === 1 ? "" : "s"} nothing
                  cites yet.
                </p>
              ) : null}
              {!sourceNavigator.entries.length &&
              !sourceNavigator.unresolved.length ? (
                <p>
                  Cite a source in the text and it appears here, with every
                  place it is used.
                </p>
              ) : null}
              {readOnly ? null : (
                <button
                  type="button"
                  className="spectra-document-sources-action"
                  onClick={insertBibliography}
                >
                  <ListOrdered className="h-3.5 w-3.5" />
                  Insert references
                </button>
              )}
            </div>
            </StudioToolPane>
          ) : null}
          {revisionsOpen ? (
            <StudioToolPane id="document-revisions" title="Tracked changes" onClose={() => setRevisionsOpen(false)}>
            <div className="spectra-document-revisions" data-in-pane aria-label="Word review">
              {editableRevisions.map(({ block, item }) => (
                <div key={`${block.id}:${item.revisionId}:${item.revisionKind}`}>
                  <strong>{item.revisionKind === "ins" ? "Insertion" : "Deletion"} · {item.author || "Word"}</strong>
                  <small>{item.text || "Empty revision"}</small>
                  <button type="button" disabled={!canEdit} onClick={() => runDocumentCommand("document.review.trackChanges.acceptOne", `${block.id}:${item.revisionId}:${item.revisionKind}`)}>Accept</button>
                  <button type="button" disabled={!canEdit} onClick={() => runDocumentCommand("document.review.trackChanges.rejectOne", `${block.id}:${item.revisionId}:${item.revisionKind}`)}>Reject</button>
                </div>
              ))}
              {trackedPlaceholders.length ? (
                <>
                  {trackedPlaceholders.filter((placeholder) => !editableRevisions.some(({ item }) => placeholder.id === `docx:revision:${item.revisionKind}:${item.revisionId}`)).map((placeholder) => (
                    <div key={placeholder.id}>
                      <strong>{placeholder.label}</strong>
                      <small>{placeholder.detail}</small>
                    </div>
                  ))}
                  <p>
                    Structural, formatting, moved and nested revision marks stay in Word. The supported text revisions above can be reviewed individually.
                  </p>
                </>
              ) : (
                <p>
                  {editableRevisions.length ? "Review each change above, or undo the operation." : "This document carries no tracked text changes. Select text and choose Propose text edit to create one."}
                </p>
              )}
              {editableComments.length ? <div className="spectra-document-word-comments">
                <strong>Word comments</strong>
                {editableComments.map(({ item }) => <div key={item.commentId}>
                  <strong>{item.comment!.author || "Word"}</strong>
                  <textarea key={item.comment!.text} aria-label={`Word comment ${item.commentId}`} defaultValue={item.comment!.text} disabled={!canEdit || Boolean(item.comment!.readOnlyReason)} onBlur={(event) => { if (event.target.value !== item.comment!.text) runAcademic([{ kind: "edit-word-comment", commentId: item.commentId, expectedText: item.comment!.text, text: event.target.value }]); }} />
                  {item.comment!.readOnlyReason ? <small>{item.comment!.readOnlyReason}</small> : null}
                  <button type="button" disabled={!canEdit || Boolean(item.comment!.readOnlyReason)} onClick={() => runDocumentCommand("document.review.comment.delete", item.commentId)}>Delete comment</button>
                </div>)}
                <p>Native author labels describe the Word file. Spectra conversations and access remain separate.</p>
              </div> : null}
              {wordComments.length ? (
                <div className="spectra-document-word-comments">
                  <strong>Word comments</strong>
                  {wordComments.filter((comment) => !editableComments.some(({ item }) => item.commentId === comment.id)).map((comment) => (
                    <div key={`word-comment-${comment.id}`}>
                      <strong>{comment.author?.trim() || "Word"}</strong>
                      <small>{comment.text}</small>
                    </div>
                  ))}
                  <p>
                    These are native Word comments from the file. Spectra
                    threads stay separate and are never written into the
                    package by this panel.
                  </p>
                </div>
              ) : null}
              {academicCitations.length ? <div className="spectra-document-word-comments">
                <strong>Word citations</strong>
                {academicCitations.map(({ item }) => <div key={item.citationId}><small>{item.text}</small><button type="button" disabled={!canEdit} onClick={() => runDocumentCommand("document.references.citation.edit", item.citationId)}>Edit citation</button><button type="button" disabled={!canEdit} onClick={() => runDocumentCommand("document.references.citation.remove", item.citationId)}>Remove citation</button></div>)}
                <button type="button" disabled={!canEdit} onClick={() => runDocumentCommand("document.references.bibliography")}>Update bibliography</button>
              </div> : null}
              {academicNotes.length ? <div className="spectra-document-word-notes">
                <strong>Word notes</strong>
                <p>To move a reference, select its destination in the text, then choose Move here.</p>
                {academicNotes.map((note) => <div key={`${note.noteType}:${note.noteId}`}>
                  <strong>{note.noteType === "footnote" ? "Footnote" : "Endnote"} {note.noteId}</strong>
                  <textarea key={note.text} aria-label={`${note.noteType} ${note.noteId} text`} defaultValue={note.text} disabled={!canEdit || Boolean(note.readOnlyReason)} onBlur={(event) => { if (event.target.value !== note.text) runAcademic([{ kind: "edit-note", noteType: note.noteType, noteId: note.noteId, expectedText: note.text, content: editNoteText(note.text, event.target.value, note.content) }]); }} />
                  {note.readOnlyReason ? <small>{note.readOnlyReason}</small> : null}
                  <button type="button" disabled={!canEdit} onClick={() => runDocumentCommand("document.notes.move", `${note.noteType}:${note.noteId}`)}>Move here</button>
                  <button type="button" disabled={!canEdit} onClick={() => runDocumentCommand("document.notes.delete", `${note.noteType}:${note.noteId}`)}>Delete note</button>
                </div>)}
              </div> : null}
              {wordNotes.some((note) => !academicNotes.some((item) => item.noteType === note.type && item.noteId === note.id)) ? (
                <div className="spectra-document-word-notes">
                  <strong>Word notes</strong>
                  {wordNotes.filter((note) => !academicNotes.some((item) => item.noteType === note.type && item.noteId === note.id)).map((note) => (
                    <div key={`word-note-${note.type}-${note.id}`}>
                      <strong>
                        {note.type === "endnote" ? "Endnote" : "Footnote"}{" "}
                        {note.id}
                      </strong>
                      <small>{note.text || "(empty note)"}</small>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            </StudioToolPane>
          ) : null}
          {/* The document is a page on the desk (EDITORS.md, "Document"):
              the running head and foot are printed on the paper, and the one
              number a writer checks constantly sits under it. */}
          <main ref={deskRef} className="document-desk">
            {wordStyles ? <style>{wordStyles}</style> : null}
            <div
              className={wordStyles ? `document-page ${wordFontVariables}` : "document-page"}
              data-word-styles={wordStyles ? wordStyleScope : undefined}
              style={
                pageLayout === "spread"
                  ? spreadStyle(spread)
                  : pageLayout === "page"
                    ? ({ zoom: sheetScale, "--doc-pages": pageCount?.total ?? 1 } as CSSProperties)
                    : undefined
              }
            >
              {pageLayout === "spread" ? (
                <DocumentSpreadSheets
                  pages={spread.pages}
                  header={pageSetup.header}
                  footer={pageSetup.footer}
                />
              ) : null}
              {pageLayout === "page" ? (
                <DocumentPageChrome
                  total={pageCount?.total ?? 1}
                  geometry={geometry}
                  templates={chromeTemplates}
                  sheetGap={14}
                />
              ) : null}
              <EditorContent
                editor={editor}
                className="tiptap-root spectra-document-canvas [&_.ProseMirror-focused]:outline-none [&_.ProseMirror]:outline-none"
              />
            </div>
          </main>
        </div>
      </div>
      {mode === "tab" && !focusMode ? <IslandMark kind="raised" /> : null}
      {!focusMode ? (
        <DocumentStatusRail
          canvas={pageLayout}
          setCanvas={setPageLayout}
          spreadReason={mode === "split" ? "Open the document full to lay its pages side by side" : undefined}
          pages={pageLayout === "page" ? pageCount : pageLayout === "spread" ? { total: spread.pages } : null}
          words={(selectedCounts ?? counts).words}
          characters={(selectedCounts ?? counts).characters}
          selected={Boolean(selectedCounts)}
          zoom={zoom}
          shownZoom={sheetScale}
          setZoom={setZoom}
        />
      ) : null}
      {proofCard && editor ? (
        <FloatingMenu
          at={proofCard.at}
          label="Spelling and grammar"
          variant="card"
          groups={proofGroups(editor.view, proofCard.finding, true)}
          onClose={(picked) => {
            setProofCard(null);
            editor.view.focus();
            picked?.onSelect();
          }}
        />
      ) : null}
    </div>
  );
});
