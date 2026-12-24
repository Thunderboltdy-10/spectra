import * as z from "zod";
import {
  documentBlocksFromJson as sharedDocumentBlocksFromJson,
  documentContentToProseMirrorJson as sharedDocumentContentToProseMirrorJson,
  documentNodeText as sharedDocumentNodeText,
  documentRichInlineFromJson as sharedDocumentRichInlineFromJson,
  docxNativeMediaUrl as sharedDocxNativeMediaUrl,
  docxRichBlockToJson as sharedDocxRichBlockToJson,
  docxRichInlineToJson as sharedDocxRichInlineToJson,
  paragraphAttrsFromFormat as sharedParagraphAttrsFromFormat,
  paragraphFormatFromAttrs as sharedParagraphFormatFromAttrs,
  authoredSemanticsEqual,
  equationRefFor,
  ommlRefFor,
  restoreDocxEquationCarryMetadata,
  richInlineText,
  shapeWordLists as sharedShapeWordLists,
  wordListShell as sharedWordListShell,
  CELL_PARAGRAPH_BREAK,
} from "../../../../shared/document-projection.mjs";
import { withItsLines } from "./chrome-text";
import { chartMeaning, placedChartSchema } from "./document-chart";
import { crossReferenceAnchor } from "./word-bookmarks";
import { equationNodeToLatex, latexToEquation } from "./equation-interchange";
import { directFormatBlocks } from "./direct-run-format";
import { settlePageSetup } from "./page-geometry";
import { idsForFile } from "./written-block-ids";
import { nextWordNoteId } from "./docx-academic-schema";
import {
  docxProjectionBlockSchema,
  docxProjectionSchema,
  docxRichInlineSchema,
  docxSemanticDeltaSchema,
  docxInsertTableOperationSchema,
  DOCX_TABLE_LINES,
  type DocxTableLines,
  type DocxOperation,
  type DocxRunFormat,
  type DocxParagraphFormat,
  type DocxProjection,
  type DocxRichInline,
} from "./projection-contracts";
import { isEquationLatexSupported } from "./equation-interchange";
import { lazily } from "../../../lib/lazily";

export type DocumentJsonNode = {
  type?: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: DocumentJsonNode[];
};

export type DocumentSemanticBlock = {
  id: string;
  type: string;
  text: string;
  rows?: string[][];
  inlineContent?: DocxRichInline[];
  richRows?: DocxRichInline[][][];
  attrs?: Record<string, unknown>;
  latex?: string;
  reference?: Record<string, unknown>;
  citation?: Record<string, unknown>;
};

function canonicalEquationLatex(
  latex: string,
  display: "inline" | "block",
  retainedSource?: string,
  retainedOmml?: string,
) {
  // Retained OMML/source pairs are authoritative for advanced native content.
  // Only canonicalize newly authored or source-changing equations so the route
  // digest matches Word's deterministic OMML readback without flattening a
  // native subtree.
  if (retainedOmml && retainedSource === latex) return latex;
  const interchange = latexToEquation(latex, display);
  return interchange.supported ? equationNodeToLatex(interchange.ast) : latex;
}

function canonicalRichContent(content: readonly DocxRichInline[] | undefined) {
  return content?.map((item) => {
    if (item.kind !== "equation") return item;
    return {
      ...item,
      latex: canonicalEquationLatex(
        item.latex,
        item.display,
        item.ommlSourceLatex,
        item.ommlXml,
      ),
    };
  });
}

export function bindDocxProjectionSource(
  projection: DocxProjection,
  artifactId: string,
  payloadHash: string,
): DocxProjection {
  return docxProjectionSchema.parse({
    ...projection,
    nativeBinding: {
      ...projection.nativeBinding,
      sourceArtifactId: artifactId,
      sourcePayloadHash: payloadHash,
    },
  });
}

export function docxNativeMediaUrl(
  binding: unknown,
  image: Extract<DocxRichInline, { kind: "image" }>,
) {
  return sharedDocxNativeMediaUrl(binding, image) as string;
}

export function docxRichInlineToJson(
  content: readonly DocxRichInline[],
  binding: unknown,
  nativeReadOnly = false,
): DocumentJsonNode[] | undefined {
  return sharedDocxRichInlineToJson(content, binding, nativeReadOnly) as
    DocumentJsonNode[] | undefined;
}

/**
 * Convert only the native rich branches of a semantic block. Returning null
 * leaves the established plain-text projection path untouched.
 */
export function docxRichBlockToJson(
  value: Record<string, unknown>,
  binding: unknown,
): DocumentJsonNode | null {
  const parsed = docxProjectionBlockSchema.safeParse(value);
  if (!parsed.success) return null;
  return sharedDocxRichBlockToJson(
    parsed.data,
    binding,
  ) as DocumentJsonNode | null;
}

/** The list node a Word list paragraph opens as (numbered or bulleted, at its level). */
export function wordListShell(list: unknown, attrs: Record<string, unknown>) {
  return sharedWordListShell(list, attrs) as { type: "bulletList" | "orderedList"; attrs: Record<string, unknown> };
}

/** Word list paragraphs numbered as Word counts them and grouped into nested lists as Word draws them. */
export function shapeWordLists<T extends { type?: string; attrs?: Record<string, unknown> }>(
  nodes: readonly T[],
  blocks: ReadonlyArray<Record<string, unknown>>,
): T[] {
  const byId = new Map(blocks.flatMap((block) => typeof block.id === "string" && block.id ? [[block.id, block] as const] : []));
  return sharedShapeWordLists(nodes, byId) as T[];
}

export function documentNodeText(node?: DocumentJsonNode): string {
  return sharedDocumentNodeText(node) as string;
}

export function documentRichInlineFromJson(
  node: DocumentJsonNode,
): DocxRichInline[] {
  return (sharedDocumentRichInlineFromJson(node) as unknown[]).flatMap(
    (item) => {
      const parsed = docxRichInlineSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    },
  );
}

/**
 * The single TipTap/ProseMirror -> semantic block transform.
 *
 * Both the React studio and the Yjs adapter call this function. Keeping the
 * table branch here is what prevents a native table from degrading into an
 * ordinary paragraph on one of the two persistence paths.
 */
export function documentBlocksFromJson(
  json: DocumentJsonNode,
): DocumentSemanticBlock[] {
  return sharedDocumentBlocksFromJson(json) as DocumentSemanticBlock[];
}

/**
 * Convex documents have a roughly 1 MiB value ceiling. Native OMML is an
 * exact-package preservation aid, not authored document semantics: the
 * equation's LaTeX is the editable source and the original DOCX remains the
 * carry package. Keep exact OMML only when regenerating it from LaTeX would
 * be unsafe; this keeps large equation-heavy papers openable without making
 * an unsupported equation look editable.
 */
function compactDocxInlineForStorage(item: DocxRichInline): DocxRichInline {
  if (item.kind !== "equation" || !isEquationLatexSupported(item.latex))
    return item;
  const {
    ommlXml: _ommlXml,
    ommlSourceLatex: _ommlSourceLatex,
    ...semanticEquation
  } = item;
  return semanticEquation;
}

function compactDocxBlockForStorage(
  block: DocxProjection["blocks"][number],
) {
  const compact = {
    ...block,
    ...(block.inlineContent
      ? { inlineContent: block.inlineContent.map(compactDocxInlineForStorage) }
      : {}),
    ...(block.richRows
      ? {
          richRows: block.richRows.map((row) =>
            row.map((cell) => cell.map(compactDocxInlineForStorage)),
          ),
        }
      : {}),
  };
  if (compact.type !== "equation") return compact;
  // Equation blocks already carry the same LaTeX in inlineContent. Removing
  // this duplicate is what gives formal, equation-dense papers headroom for
  // the fidelity map and the Convex mutation envelope.
  const { latex: _latex, ...withoutDuplicateLatex } = compact;
  return withoutDuplicateLatex;
}

/** Return a Convex-safe DOCX projection without dropping unsafe native data. */
export function compactDocxProjectionForStorage(
  projection: DocxProjection,
): DocxProjection {
  return docxProjectionSchema.parse({
    ...projection,
    blocks: projection.blocks.map(compactDocxBlockForStorage),
  });
}

/**
 * Imported documents may also carry an editor JSON mirror. That mirror repeats
 * every equation and can exceed the persistence ceiling even when the native
 * projection is compact. Native content reconstructs this mirror on open, so
 * it is deliberately omitted at the native import boundary.
 */
export function compactDocxEditorJsonForStorage(value: unknown): unknown {
  const visit = (current: unknown): unknown => {
    if (Array.isArray(current)) return current.map(visit);
    if (!current || typeof current !== "object") return current;
    const source = current as Record<string, unknown>;
    const next = Object.fromEntries(
      Object.entries(source).map(([key, child]) => [key, visit(child)]),
    ) as Record<string, unknown>;
    const attrs = next.attrs;
    const latex =
      attrs && typeof attrs === "object" && !Array.isArray(attrs)
        ? (attrs as Record<string, unknown>).latex
        : undefined;
    if (
      (next.type === "inlineEquation" || next.type === "equation") &&
      typeof latex === "string" &&
      isEquationLatexSupported(latex) &&
      attrs &&
      typeof attrs === "object" &&
      !Array.isArray(attrs)
    ) {
      const {
        ommlXml: _ommlXml,
        ommlSourceLatex: _ommlSourceLatex,
        ...semanticAttrs
      } = attrs as Record<string, unknown>;
      next.attrs = semanticAttrs;
    }
    return next;
  };
  return visit(value);
}

/** Compact native content while retaining the fields used by editor chrome. */
export function compactDocxContentForStorage(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const source = value as Record<string, unknown>;
  const next = { ...source };
  delete next.tiptap;
  if (Array.isArray(next.blocks))
    next.blocks = next.blocks.map((block) => {
      const parsed = docxProjectionBlockSchema.safeParse(block);
      return parsed.success ? compactDocxBlockForStorage(parsed.data) : block;
    });
  return next;
}

/**
 * Recover native equation carry metadata from the exact projection used as
 * the materialization base. The editor projection may omit OMML to stay under
 * the Convex value ceiling, but it must not invent a subtree from another
 * revision or regenerate one that was untouched.
 */
export function restoreDocxBlockCarryMetadata(
  previous: DocxProjection["blocks"][number],
  incoming: DocxProjection["blocks"][number],
) {
  const inlineContent = incoming.inlineContent
    ? restoreDocxEquationCarryMetadata(previous.inlineContent, incoming.inlineContent)
    : undefined;
  const richRows = incoming.richRows
    ? incoming.richRows.map((row, rowIndex) =>
        row.map((cell, columnIndex) =>
          restoreDocxEquationCarryMetadata(
            previous.richRows?.[rowIndex]?.[columnIndex],
            cell,
          ),
        ),
      )
    : undefined;
  return {
    ...incoming,
    ...(inlineContent ? { inlineContent } : {}),
    ...(richRows ? { richRows } : {}),
  };
}

export const paragraphAttrsFromFormat = sharedParagraphAttrsFromFormat;
export const paragraphFormatFromAttrs = sharedParagraphFormatFromAttrs;

export function documentContentToProseMirrorJson(
  content: Record<string, unknown>,
): DocumentJsonNode {
  return sharedDocumentContentToProseMirrorJson(content) as DocumentJsonNode;
}

const documentContentSchema = lazily(() => docxProjectionSchema
  .pick({ blocks: true, outline: true, pageSetup: true })
  .partial({ outline: true })
  .extend({
    nativeIntent: docxSemanticDeltaSchema.optional(),
    nativeProjectionComplete: z.literal(true).optional(),
  })
  .passthrough());

function isExactly(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function nativeTrailingWhitespaceEquivalent(left: string, right: string) {
  // The editor omits terminal native run whitespace and paragraph separators
  // from its text mirror, including the non-breaking space of a blank-looking
  // paragraph (the mirror is trimEnd, so this has to be too). Keep the exact
  // native projection when only that differs; inlineContent still carries
  // authored hard breaks and other meaningful runs.
  return left.trimEnd() === right.trimEnd();
}

function rowsFor(block: DocxProjection["blocks"][number]) {
  return (
    block.rows ??
    block.text.split(/\r?\n/).map((row) =>
      row
        .replace(/^\s*\|/, "")
        .replace(/\|\s*$/, "")
        .split("|")
        .map((cell) => cell.trim()),
    )
  );
}

function richRowsFor(block: DocxProjection["blocks"][number]) {
  return block.richRows ?? block.rows?.map((row) => row.map((text) => [{ kind: "text" as const, text }])) ?? [];
}

/**
 * A cell's content as an older projection spelled it, with every paragraph
 * end as a line break. Used to compare a cell only when one side marks its
 * paragraph ends and the other does not, so the upgrade alone is no edit.
 */
function cellWithLineBreaks(content: readonly DocxRichInline[] | undefined) {
  return content?.map((item) =>
    item.kind === "text" && item.text.includes(CELL_PARAGRAPH_BREAK)
      ? { ...item, text: item.text.replaceAll(CELL_PARAGRAPH_BREAK, "\n") }
      : item,
  );
}

function marksCellParagraphs(content: readonly DocxRichInline[] | undefined) {
  return Boolean(content?.some((item) => item.kind === "text" && item.text.includes(CELL_PARAGRAPH_BREAK)));
}

function richTextWithoutImages(content: readonly DocxRichInline[]) {
  return content
    .filter((item) => item.kind !== "image")
    .map((item) => item.kind === "text" || item.kind === "citation" || item.kind === "bibliography" ? item.text : item.kind === "revision" ? item.revisionKind === "ins" ? item.text : "" : item.kind === "equation" ? item.latex : "")
    .join("");
}

function richContentWithoutImages(content: readonly DocxRichInline[]) {
  return content.filter((item) => item.kind !== "image");
}

/**
 * The editor schema can expose only the editable text before a protected Word
 * field or hyperlink. That storage projection is a strict prefix of the native
 * read-only paragraph, not an authored deletion. Keep the native block when
 * the incoming rich content is exactly that prefix; real edits still reach the
 * DOCX read-only safety gate.
 */
function isReadOnlyProjectionPrefix(
  previous: DocxProjection["blocks"][number],
  incoming: DocxProjection["blocks"][number],
) {
  if (
    previous.attrs?.nativeReadOnly !== true ||
    incoming.attrs?.nativeReadOnly !== true ||
    previous.type !== "paragraph" ||
    incoming.type !== previous.type ||
    incoming.text.length > previous.text.length ||
    !previous.text.startsWith(incoming.text)
  )
    return false;

  const originalContent = previous.inlineContent ?? [];
  const projectedContent = incoming.inlineContent ?? [];
  if (
    projectedContent.length >= originalContent.length ||
    !projectedContent.every((item, index) =>
      authoredSemanticsEqual(item, originalContent[index]),
    )
  )
    return false;

  const originalAttrs = previous.attrs ?? {};
  return Object.entries(incoming.attrs ?? {}).every(
    ([key, value]) =>
      key === "nativeReadOnly" ||
      authoredSemanticsEqual(value, originalAttrs[key]),
  );
}

function richContentWithoutImagesOrLayout(content: readonly DocxRichInline[]) {
  return richContentWithoutImages(content).map((item) =>
    item.kind === "equation" ? { ...item, display: "block" as const } : item,
  );
}

function imageOccurrenceSequence(content: readonly DocxRichInline[]) {
  return content
    .filter((item): item is Extract<DocxRichInline, { kind: "image" }> => item.kind === "image")
    .map((item) => item.occurrenceId ?? item.partName ?? item.assetId ?? "");
}

function imageOccurrenceOrderChanged(
  before: readonly DocxRichInline[],
  after: readonly DocxRichInline[],
) {
  const previous = imageOccurrenceSequence(before);
  const next = imageOccurrenceSequence(after);
  // Add/remove/replace operations are handled by imageOperationsBetween. A
  // same-cardinality reorder is the image change that needs a rich rewrite.
  return previous.length === next.length &&
    previous.some((value, index) => value !== next[index]);
}

function authoredRichContentChanged(
  before: readonly DocxRichInline[],
  after: readonly DocxRichInline[],
) {
  return !authoredSemanticsEqual(
    richContentWithoutImagesOrLayout(before),
    richContentWithoutImagesOrLayout(after),
  ) || imageOccurrenceOrderChanged(before, after);
}

function replacePlainRichText(
  content: readonly DocxRichInline[],
  text: string,
): DocxRichInline[] | undefined {
  if (content.some((item) => item.kind !== "text")) return undefined;
  const first = content.find((item) => item.kind === "text");
  if (!first || content.filter((item) => item.kind === "text").length !== 1)
    return undefined;
  return [{ ...first, text }];
}

function imageOperationsBetween(
  regionId: string,
  beforeContent: readonly DocxRichInline[] = [],
  afterContent: readonly DocxRichInline[] = [],
  location?: { row: number; column: number },
): DocxOperation[] {
  const beforeImages = beforeContent.filter(
    (item): item is Extract<DocxRichInline, { kind: "image" }> => item.kind === "image",
  );
  const afterImages = afterContent.filter(
    (item): item is Extract<DocxRichInline, { kind: "image" }> => item.kind === "image",
  );
  const sameOccurrence = (
    left: Extract<DocxRichInline, { kind: "image" }>,
    right: Extract<DocxRichInline, { kind: "image" }>,
  ) =>
    left.occurrenceId && right.occurrenceId
      ? left.occurrenceId === right.occurrenceId
      : left.partName === right.partName;
  const removed = beforeImages.flatMap<DocxOperation>((item) => {
    if (afterImages.some((candidate) => sameOccurrence(item, candidate)) || !item.partName)
      return [];
    return [{
      kind: "delete-image" as const,
      regionId,
      partName: item.partName,
      ...(item.occurrenceId ? { occurrenceId: item.occurrenceId } : {}),
    }];
  });
  const changed = afterImages.flatMap<DocxOperation>((item): DocxOperation[] => {
    if (item.kind !== "image") return [];
    const previous = beforeImages.find((candidate) => sameOccurrence(candidate, item));
    if (!previous && item.assetId)
      return [{
        kind: "insert-image",
        regionId,
        ...(location ?? {}),
        assetId: item.assetId,
        mediaType: item.mediaType,
        ...(item.altText !== undefined ? { altText: item.altText } : {}),
        ...(item.widthEmu !== undefined ? { widthEmu: item.widthEmu } : {}),
        ...(item.heightEmu !== undefined ? { heightEmu: item.heightEmu } : {}),
        ...(item.crop !== undefined ? { crop: item.crop } : {}),
      }];
    if (!previous && item.partName)
      return [{
        kind: "insert-image",
        regionId,
        ...(location ?? {}),
        partName: item.partName,
        ...(item.occurrenceId ? { occurrenceId: item.occurrenceId } : {}),
        mediaType: item.mediaType,
        ...(item.altText !== undefined ? { altText: item.altText } : {}),
        ...(item.widthEmu !== undefined ? { widthEmu: item.widthEmu } : {}),
        ...(item.heightEmu !== undefined ? { heightEmu: item.heightEmu } : {}),
        ...(item.crop !== undefined ? { crop: item.crop } : {}),
      }];
    if (!previous || !item.partName) return [];
    if (item.assetId && item.assetId !== previous.assetId)
      return [{
        kind: "replace-image",
        regionId,
        partName: item.partName,
        ...(item.occurrenceId ? { occurrenceId: item.occurrenceId } : {}),
        assetId: item.assetId,
        mediaType: item.mediaType,
        ...(item.altText !== undefined ? { altText: item.altText } : {}),
        ...(item.widthEmu !== undefined ? { widthEmu: item.widthEmu } : {}),
        ...(item.heightEmu !== undefined ? { heightEmu: item.heightEmu } : {}),
        ...(item.crop !== undefined ? { crop: item.crop } : {}),
      }];
    const operation: Extract<DocxOperation, { kind: "update-image" }> = {
      kind: "update-image",
      regionId,
      partName: item.partName,
      ...(item.occurrenceId ? { occurrenceId: item.occurrenceId } : {}),
      ...(item.altText !== previous.altText ? { altText: item.altText } : {}),
      ...(item.widthEmu !== previous.widthEmu ? { widthEmu: item.widthEmu } : {}),
      ...(item.heightEmu !== previous.heightEmu ? { heightEmu: item.heightEmu } : {}),
      ...(JSON.stringify(item.crop) !== JSON.stringify(previous.crop)
        ? { crop: item.crop ?? {} }
        : {}),
    };
    return operation.altText !== undefined ||
      operation.widthEmu !== undefined ||
      operation.heightEmu !== undefined ||
      operation.crop !== undefined
      ? [operation]
      : [];
  });
  return [...removed, ...changed];
}

function inlineContentForTextOperation(
  beforeContent: readonly DocxRichInline[],
  afterContent: readonly DocxRichInline[],
) {
  const retainedParts = new Set(
    beforeContent.flatMap((item) =>
      item.kind === "image" && item.partName ? [item.partName] : [],
    ),
  );
  return afterContent.filter(
    (item) => item.kind !== "image" || (item.partName && retainedParts.has(item.partName)),
  );
}

function equationLayoutBetween(
  regionId: string,
  before: DocxProjection["blocks"][number],
  after: DocxProjection["blocks"][number],
): DocxOperation[] {
  const beforeEquation = (before.inlineContent ?? []).find((item) => item.kind === "equation");
  const afterEquation = (after.inlineContent ?? []).find((item) => item.kind === "equation");
  if (!beforeEquation || !afterEquation) return [];
  const beforeDisplay = before.attrs?.display === "inline" || beforeEquation.display === "inline" ? "inline" : "block";
  const afterDisplay = after.attrs?.display === "inline" || afterEquation.display === "inline" ? "inline" : "block";
  const beforeAlignment = before.attrs?.alignment === "left" || before.attrs?.alignment === "right" || before.attrs?.alignment === "center"
    ? before.attrs.alignment
    : "center";
  const afterAlignment = after.attrs?.alignment === "left" || after.attrs?.alignment === "right" || after.attrs?.alignment === "center"
    ? after.attrs.alignment
    : "center";
  if (beforeDisplay === afterDisplay && beforeAlignment === afterAlignment) return [];
  return [{
    kind: "set-equation-layout",
    regionId,
    ...(beforeDisplay !== afterDisplay ? { display: afterDisplay } : {}),
    ...(beforeAlignment !== afterAlignment ? { alignment: afterAlignment } : {}),
  }];
}

const RUN_FORMAT_FIELDS = [
  "bold",
  "italic",
  "underline",
  "strike",
  "fontFamily",
  "fontSizePoints",
  "color",
  "highlight",
  "shading",
  "verticalAlign",
  "smallCaps",
  "allCaps",
] as const;

const PARAGRAPH_FORMAT_FIELDS = [
  "alignment",
  "lineSpacing",
  "spacingAfterPoints",
  "spacingBeforePoints",
  "indentLevel",
  "firstLineIndentPoints",
  "border",
  "shading",
  "pageBreak",
  "pageBreakBefore",
  "sectionBreak",
] as const;

/**
 * The subset of a format record the writer actually changed, or undefined when
 * nothing did. A missing incoming record means the surface never carried
 * formatting for that block, which is not the same as clearing it, so it
 * produces no operation at all.
 */
function changedFormatFields<T extends Record<string, unknown>>(
  before: unknown,
  after: unknown,
  fields: readonly string[],
): T | undefined {
  if (!after || typeof after !== "object") return undefined;
  const previous = (before && typeof before === "object" ? before : {}) as Record<
    string,
    unknown
  >;
  const incoming = after as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  for (const field of fields) {
    if (!(field in incoming)) continue;
    const next = incoming[field] ?? null;
    const current = previous[field] ?? null;
    if (next !== current) patch[field] = incoming[field];
  }
  return Object.keys(patch).length ? (patch as T) : undefined;
}

function wordListLevelOf(block: DocxProjection["blocks"][number] | undefined) {
  const list = block?.type === "list" ? block.attrs?.list as { numId?: unknown; level?: unknown } | undefined : undefined;
  return typeof list?.numId === "string" ? Math.max(0, Math.min(8, Number(list.level) || 0)) : undefined;
}

type TableLook = { borders?: DocxTableLines; borderColor?: string | null; cellShading?: (string | null)[][] };

/**
 * What changed in a table's look: its lines and their colour, and its cell
 * fills. Fills count only when the table states them (it has a fill, or its
 * lines or fills were set in Spectra), so content saved before fills were
 * shown never clears Word's. A cell a merge covers keeps the fill Word gave it.
 */
function tableLookChange(old: DocxProjection["blocks"][number] | undefined, block: DocxProjection["blocks"][number]): TableLook | undefined {
  const before = (old?.attrs ?? {}) as Record<string, unknown>;
  const after = (block.attrs ?? {}) as Record<string, unknown>;
  const lines = (value: unknown) => (DOCX_TABLE_LINES as readonly unknown[]).includes(value) ? value as DocxTableLines : undefined;
  const colour = (value: unknown) => typeof value === "string" && /^[0-9A-F]{6}$/u.test(value) ? value : null;
  const change: TableLook = {};
  const linesSet = lines(after.borders) !== undefined;
  if ((linesSet && lines(after.borders) !== lines(before.borders)) || (linesSet && colour(after.borderColor) !== colour(before.borderColor))) {
    change.borders = lines(after.borders)!;
    change.borderColor = colour(after.borderColor);
  }
  const grid = (value: unknown) => Array.isArray(value) ? value.map((row) => Array.isArray(row) ? row.map(colour) : []) : undefined;
  const oldShading = grid(before.cellShading);
  const newShading = grid(after.cellShading);
  if (newShading) {
    const spans = Array.isArray(after.cellSpans) ? after.cellSpans as Array<Array<{ covered?: boolean } | undefined>> : [];
    const shape = rowsFor(block).map((row, rowIndex) => (newShading?.[rowIndex] ?? row.map(() => null)).map((fill, columnIndex) =>
      spans[rowIndex]?.[columnIndex]?.covered ? oldShading?.[rowIndex]?.[columnIndex] ?? null : fill ?? null));
    const same = shape.every((row, rowIndex) => row.every((fill, columnIndex) => fill === (oldShading?.[rowIndex]?.[columnIndex] ?? null))) &&
      (oldShading ?? []).every((row, rowIndex) => row.every((fill, columnIndex) => !fill || shape[rowIndex]?.[columnIndex] === fill));
    if (!same) change.cellShading = shape;
  }
  return Object.keys(change).length ? change : undefined;
}

export function docxOperationsBetween(
  before: DocxProjection,
  after: DocxProjection,
  insertLike?: ReadonlyMap<string, { likeRegionId: string; listLevel?: number }>,
): DocxOperation[] {
  const previous = new Map(before.blocks.map((block) => [block.id, block]));
  after = { ...after, blocks: after.blocks.map((block) => {
    const old = previous.get(block.id);
    if (!old) return block;
    // Storage can omit native locator/carry metadata. Recover it once, before
    // both editor conversion and native materialization use this delta policy.
    const recovered = restoreDocxBlockCarryMetadata(old, block);
    const attrs = { ...recovered.attrs };
    for (const key of ["paragraphIndex", "tableIndex", "rowCount", "columnCount"]) delete attrs[key];
    const merged: Record<string, unknown> = { ...old.attrs, ...attrs };
    // A paragraph given another style keeps none of what the old one implied.
    if (typeof attrs.styleId === "string" && attrs.styleId !== old.attrs?.styleId) {
      for (const key of ["nativeStyleId", "level", "number"]) if (!(key in attrs)) delete merged[key];
    }
    return { ...recovered, attrs: merged };
  }) };
  const operations: DocxOperation[] = [];
  const beforePage = before.pageSetup ?? {};
  const afterPage = after.pageSetup ?? {};
  const pagePatch: Record<string, unknown> = Object.fromEntries(
    (["size", "orientation", "margins", "columns"] as const).flatMap((field) =>
      JSON.stringify(beforePage[field]) === JSON.stringify(afterPage[field])
        ? []
        : [[field, afterPage[field]]],
    ),
  );
  // Exact numbers travel as the fields that moved; a page that never had them asks for none.
  if (afterPage.page) {
    const exact = Object.fromEntries(
      Object.entries(afterPage.page).filter(([key, value]) => (beforePage.page as Record<string, unknown> | undefined)?.[key] !== value),
    );
    if (Object.keys(exact).length) pagePatch.page = exact;
  }
  if (Object.keys(pagePatch).length)
    operations.push({
      kind: "update-section",
      ...(afterPage.sectionIndex !== undefined ? { sectionIndex: afterPage.sectionIndex } : {}),
      ...pagePatch,
    } as DocxOperation);
  for (const slot of ["header", "footer"] as const)
    if (beforePage[slot] !== afterPage[slot])
      operations.push({
        kind: "update-header-footer",
        ...(afterPage.sectionIndex !== undefined ? { sectionIndex: afterPage.sectionIndex } : {}),
        slot,
        text: afterPage[slot] ?? "",
      });
  after.blocks.forEach((block, index) => {
    const old = previous.get(block.id);
    previous.delete(block.id);
    if (!old) {
      if (block.type === "table") {
        if (block.attrs?.unsupportedTableStructure)
          throw new Error("DOCX_UNSUPPORTED_EDIT: Merged, nested or irregular table structures cannot be inserted into Word.");
        operations.push(docxInsertTableOperationSchema.parse({
          kind: "insert-table",
          regionId: block.id,
          afterRegionId: index ? after.blocks[index - 1]!.id : null,
          rows: block.rows ?? rowsFor(block),
          ...(block.richRows ? { richRows: block.richRows } : {}),
          ...(block.attrs?.headerRow !== undefined ? { headerRow: block.attrs.headerRow } : {}),
          ...(Array.isArray(block.attrs?.columnWidths) && block.attrs.columnWidths.length === (block.rows ?? rowsFor(block))[0]?.length
            ? { columnWidths: block.attrs.columnWidths }
            : {}),
        }));
        const look = tableLookChange(undefined, block);
        if (look) operations.push({ kind: "set-table-look", regionId: block.id, ...look });
        return;
      }
      operations.push({
        kind: "insert-paragraph",
        regionId: block.id,
        afterRegionId: index ? after.blocks[index - 1]!.id : null,
        text: block.text,
        ...(block.inlineContent ? { inlineContent: block.inlineContent } : {}),
        ...(typeof block.attrs?.styleId === "string"
          ? { style: block.attrs.styleId }
          : {}),
        ...(block.type === "list" && isNewDocxList(block.attrs?.list) ? { list: block.attrs.list } : {}),
        ...(insertLike?.get(block.id) ?? {}),
        ...(block.attrs?.chart ? { chart: placedChartSchema.parse(block.attrs.chart) } : {}),
      });
      const equation = block.inlineContent?.find((item) => item.kind === "equation");
      if (equation) operations.push({
        kind: "set-equation-layout", regionId: block.id,
        display: block.attrs?.display === "inline" || equation.display === "inline" ? "inline" : "block",
        ...(block.attrs?.alignment === "left" || block.attrs?.alignment === "right" || block.attrs?.alignment === "center" ? { alignment: block.attrs.alignment } : {}),
      });
      return;
    }
    if (block.attrs?.chart) {
      if (chartMeaning(block.attrs.chart) !== chartMeaning(old.attrs?.chart))
        operations.push({ kind: "update-chart", regionId: block.id, chart: placedChartSchema.parse(block.attrs.chart) });
      return;
    }
    if (block.type === "table" && old.type === "table") {
      // Lens reads always state headerRow. An unstated base uses the canonical
      // editor default (first row is a header), so a Yjs round trip that
      // merely makes that default explicit is not a structural edit.
      if (block.attrs?.headerRow !== undefined && block.attrs.headerRow !== (old.attrs?.headerRow ?? true))
        operations.push({ kind: "set-table-look", regionId: block.id, headerRow: block.attrs.headerRow === true });
      const oldRows = rowsFor(old);
      const newRows = rowsFor(block);
      if (newRows.length > oldRows.length)
        for (let row = oldRows.length; row < newRows.length; row += 1)
          operations.push({ kind: "insert-table-row", regionId: block.id, row });
      if (newRows.length < oldRows.length)
        for (let row = oldRows.length - 1; row >= newRows.length; row -= 1)
          operations.push({ kind: "delete-table-row", regionId: block.id, row });
      const oldColumns = Math.max(0, ...oldRows.map((row) => row.length));
      const newColumns = Math.max(0, ...newRows.map((row) => row.length));
      if (newColumns > oldColumns)
        for (let column = oldColumns; column < newColumns; column += 1)
          operations.push({ kind: "insert-table-column", regionId: block.id, column });
      if (newColumns < oldColumns)
        for (let column = oldColumns - 1; column >= newColumns; column -= 1)
          operations.push({ kind: "delete-table-column", regionId: block.id, column });
      const oldRichRows = richRowsFor(old);
      const newRichRows = richRowsFor(block);
      newRows.forEach((row, rowIndex) =>
        row.forEach((text, columnIndex) => {
          const inlineContent = newRichRows[rowIndex]?.[columnIndex];
          const previousCell = oldRichRows[rowIndex]?.[columnIndex];
          const comparable = marksCellParagraphs(previousCell) === marksCellParagraphs(inlineContent);
          const previousInline = comparable ? previousCell : cellWithLineBreaks(previousCell);
          const nextInline = comparable ? inlineContent : cellWithLineBreaks(inlineContent);
          const imageOperations = imageOperationsBetween(
            block.id,
            previousInline,
            inlineContent,
            { row: rowIndex, column: columnIndex },
          );
          const deletedImages = imageOperations.filter((operation) => operation.kind === "delete-image");
          const otherImageOperations = imageOperations.filter((operation) => operation.kind !== "delete-image");
          const visibleText = nextInline
            ? richTextWithoutImages(nextInline)
            : text;
          const previousVisibleText = previousInline
            ? richTextWithoutImages(previousInline)
            : oldRows[rowIndex]?.[columnIndex] ?? "";
          const nonImageRichChanged = authoredRichContentChanged(
            previousInline ?? [],
            nextInline ?? [],
          );
          operations.push(...deletedImages);
          if (visibleText !== previousVisibleText || nonImageRichChanged) {
            const textInlineContent = inlineContent
              ? inlineContentForTextOperation(previousCell ?? [], inlineContent)
              : undefined;
            operations.push({
              kind: "edit-table-cell",
              regionId: block.id,
              row: rowIndex,
              column: columnIndex,
              text,
              ...(textInlineContent ? { inlineContent: textInlineContent } : {}),
            });
          }
          // Apply text before adding/replacing drawings so the text rewrite
          // never clears a drawing operation that is about to run.
          operations.push(...otherImageOperations);
        }),
      );
      const look = tableLookChange(old, block);
      if (look) operations.push({ kind: "set-table-look", regionId: block.id, ...look });
    } else if (
      block.type !== "table" &&
      (block.text !== old.text ||
        authoredRichContentChanged(old.inlineContent ?? [], block.inlineContent ?? []) ||
        imageOperationsBetween(block.id, old.inlineContent ?? [], block.inlineContent ?? []).length > 0 ||
        block.attrs?.display !== old.attrs?.display ||
        block.attrs?.alignment !== old.attrs?.alignment)
    ) {
      const previousInline = old.inlineContent ?? [];
      const nextInline = block.inlineContent ?? [];
      const imageOperations = imageOperationsBetween(block.id, previousInline, nextInline);
      const deletedImages = imageOperations.filter((operation) => operation.kind === "delete-image");
      const otherImageOperations = imageOperations.filter((operation) => operation.kind !== "delete-image");
      const layoutOperations = equationLayoutBetween(block.id, old, block);
      const hasImages = previousInline.some((item) => item.kind === "image") ||
        nextInline.some((item) => item.kind === "image");
      const visibleText = hasImages ? richTextWithoutImages(nextInline) : block.text;
      const previousVisibleText = hasImages ? richTextWithoutImages(previousInline) : old.text;
      const nonImageRichChanged = authoredRichContentChanged(
        previousInline,
        nextInline,
      );
      const richChanged = nonImageRichChanged;
      if (visibleText === previousVisibleText && !richChanged) {
        operations.push(...deletedImages, ...otherImageOperations, ...layoutOperations);
        return;
      }
      // Words beside an equation, a note or a picture travel with it: written
      // as words alone they would land next to what they already include.
      const holdsObjects = [...previousInline, ...nextInline].some((item) => item.kind !== "text");
      const textInlineContent = block.inlineContent
        ? inlineContentForTextOperation(previousInline, nextInline)
        : holdsObjects
          ? (block.text ? [{ kind: "text" as const, text: block.text }] : [])
          : undefined;
      operations.push(...deletedImages, {
        kind: "replace-paragraph",
        regionId: block.id,
        text: block.text,
        ...((richChanged || holdsObjects) && textInlineContent ? { inlineContent: textInlineContent } : {}),
      }, ...otherImageOperations, ...layoutOperations);
      // Apply retained text before adding/replacing drawings so the text rewrite
      // never clears a surviving picture operation that follows it.
    }
  });
  const oldBlocks = new Map(before.blocks.map((block) => [block.id, block]));
  for (const block of after.blocks) {
    // A paragraph shaped like its neighbour already carries that shape.
    if (block.type === "table" || insertLike?.has(block.id)) continue;
    const old = oldBlocks.get(block.id);
    const style = block.attrs?.styleId;
    if (old && typeof style === "string" && style !== old.attrs?.styleId)
      operations.push({ kind: "apply-style", regionId: block.id, style });
    const runFormat = changedFormatFields<DocxRunFormat>(old?.attrs?.format, block.attrs?.format, RUN_FORMAT_FIELDS);
    if (runFormat) operations.push({ kind: "format-runs", regionId: block.id, format: runFormat });
    const paragraphFormat = changedFormatFields<DocxParagraphFormat>(old?.attrs?.paragraphFormat, block.attrs?.paragraphFormat, PARAGRAPH_FORMAT_FIELDS);
    if (paragraphFormat) operations.push({ kind: "format-paragraph", regionId: block.id, format: paragraphFormat });
    // Tab and Shift+Tab in a Word list move the item to another level of the same list.
    const oldLevel = wordListLevelOf(old);
    const newLevel = wordListLevelOf(block);
    if (oldLevel !== undefined && newLevel !== undefined && oldLevel !== newLevel)
      operations.push({ kind: "format-paragraph", regionId: block.id, format: { listLevel: newLevel } });
  }
  operations.push(
    ...[...previous.keys()].map((regionId) => ({
      kind: "delete-region" as const,
      regionId,
    })),
  );
  const priorOrder = before.blocks.map((block) => block.id);
  const order = after.blocks.map((block) => block.id);
  const priorIds = new Set(priorOrder);
  const afterIds = new Set(order);
  const retainedBefore = priorOrder.filter((regionId) => afterIds.has(regionId));
  const retainedAfter = order.filter((regionId) => priorIds.has(regionId));
  if (
    retainedAfter.some((regionId, index) => regionId !== retainedBefore[index])
  )
    operations.push({ kind: "reorder-regions", order });
  return operations;
}

export function docxIntentFromDocumentBlocks(
  before: unknown,
  after: readonly DocumentSemanticBlock[],
) {
  if (!before || typeof before !== "object" || Array.isArray(before))
    return undefined;
  const source = before as Record<string, unknown>;
  const binding = docxProjectionSchema.shape.nativeBinding.safeParse(
    source.nativeBinding,
  );
  if (!binding.success) return undefined;
  const oldBlocks = Array.isArray(source.blocks)
    ? source.blocks.flatMap((block) => {
        const parsed = docxProjectionBlockSchema.safeParse(block);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  const newBlocks = after.flatMap((block) => {
    const parsed = docxProjectionBlockSchema.safeParse(block);
    return parsed.success ? [parsed.data] : [];
  });
  return {
    kind: "ai-edit" as const,
    operations: docxOperationsBetween(
      { blocks: oldBlocks, outline: [], nativeBinding: binding.data },
      { blocks: newBlocks, outline: [], nativeBinding: binding.data },
    ),
  };
}

/** The one document editor-model -> DOCX projection transform. */
function isNewDocxList(value: unknown): value is { format: "bullet" | "decimal"; level: number; group: string } {
  const list = value as Record<string, unknown> | undefined;
  return (list?.format === "bullet" || list?.format === "decimal") && typeof list.level === "number" && typeof list.group === "string";
}

type TiptapNode = { type?: string; text?: string; attrs?: Record<string, unknown>;
  marks?: { type?: string; attrs?: Record<string, unknown> }[]; content?: TiptapNode[] };

function tiptapInline(nodes: TiptapNode[] = []) {
  return nodes.flatMap((node) => {
    if (node.type !== "text" || !node.text) return [];
    const format: Record<string, boolean> = {};
    let href: string | undefined;
    for (const mark of node.marks ?? []) {
      if (mark.type === "bold" || mark.type === "italic" || mark.type === "underline" || mark.type === "strike") format[mark.type] = true;
      if (mark.type === "link" && typeof mark.attrs?.href === "string") href = mark.attrs.href;
    }
    return [{ kind: "text" as const, text: node.text, ...(Object.keys(format).length ? { format } : {}), ...(href ? { href } : {}) }];
  });
}

/** Word has no single "list" region: each item is its own numbered
 * paragraph. A new Spectra list block keeps its items in the editor tree, so
 * expand it into one Word list block per item (nested items keep their
 * level); every item shares the source block id as its numbering group. */
function expandNewDocxListBlocks<T extends { id: string; type: string; text: string; attrs?: Record<string, unknown> }>(
  blocks: T[], tiptap: unknown, baseIds: Set<string>,
): T[] {
  const lists = new Map<string, TiptapNode>();
  for (const node of (tiptap as TiptapNode | undefined)?.content ?? [])
    if ((node.type === "bulletList" || node.type === "orderedList") && typeof node.attrs?.blockId === "string")
      lists.set(node.attrs.blockId, node);
  return blocks.flatMap((block) => {
    const list = block.type === "list" && !baseIds.has(block.id) ? lists.get(block.id) : undefined;
    if (!list) return [block];
    const { inlineContent: _whole, ...own } = block as T & { inlineContent?: unknown };
    const items: T[] = [];
    const visit = (node: TiptapNode, level: number) => {
      const format = node.type === "orderedList" ? "decimal" : "bullet";
      for (const item of node.content ?? []) {
        if (item.type !== "listItem") continue;
        for (const child of item.content ?? []) {
          if (child.type === "paragraph") {
            const inlineContent = tiptapInline(child.content);
            const text = inlineContent.map((part) => part.text).join("");
            const rich = inlineContent.some((part) => part.format || part.href);
            items.push({ ...own, id: items.length ? `${block.id}-item-${items.length}` : block.id, text,
              ...(rich ? { inlineContent } : {}),
              attrs: { ...(block.attrs ?? {}), list: { format, level: Math.min(level, 8), group: block.id } } } as unknown as T);
          } else if (child.type === "bulletList" || child.type === "orderedList") visit(child, level + 1);
        }
      }
    };
    visit(list, 0);
    return items.length ? items : [block];
  });
}

const WORD_ONLY_DETAIL = new Set(["nativePath", "ommlXml", "ommlSourceLatex", "wordCharts"]);

function comparableBlock(block: unknown) {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        // An in-document link (`#bookmark`) that content written before Spectra
        // read them lacks does not, alone, make a paragraph Word has edited.
        .filter(([key, item]) => item !== undefined && !WORD_ONLY_DETAIL.has(key) && !(key === "href" && typeof item === "string" && item.startsWith("#")))
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, key === "text" && typeof item === "string" ? item.trimEnd() : walk(item)]),
    );
  };
  return JSON.stringify(walk(block));
}

/**
 * The editor model cannot hold everything Word can: a non-breaking space, a
 * table's header flag, an unusual block kind. A block nobody touched comes back
 * from that trip looking slightly different, and saving those differences made
 * every edit to such a file fail. So what the base looks like after the same
 * trip is the test for "unchanged", and an unchanged block stays exactly as
 * Word has it. Only what the edit really changed reaches the file.
 */
function untouchedAfterEditorTrip(base: DocxProjection) {
  try {
    const trip = directFormatBlocks(
      documentBlocksFromJson(
        documentContentToProseMirrorJson(compactDocxProjectionForStorage(base) as unknown as Record<string, unknown>),
      ) as Array<{ id: string; type: string; attrs?: Record<string, unknown> }>,
      base.styles,
    );
    // A link within the document is no look: content written before those were read lacks it (comparableBlock).
    const hasLook = (block: unknown) => ((block as { inlineContent?: Array<{ kind?: string; format?: unknown; href?: string }> }).inlineContent ?? [])
      .some((item) => item.kind !== "text" || (!item.href?.startsWith("#") && Boolean(item.format || item.href)));
    return new Map(trip.map((block) => [block.id, { attrs: block.attrs ?? {}, runs: hasLook(block),
      compared: comparableBlock(block) }]));
  } catch {
    return new Map<string, { attrs: Record<string, unknown>; runs: boolean; compared: string }>();
  }
}

/**
 * Quotes, code blocks and callouts have no block kind in Word's projection.
 * Written as ordinary paragraphs that look like them (an indented quote with a
 * rule, monospace code on a tint, a boxed callout) they reach Word instead of
 * refusing the whole save.
 */
function wordRepresentableBlocks(value: unknown) {
  if (!value || typeof value !== "object" || !Array.isArray((value as { blocks?: unknown }).blocks)) return value;
  const format = (extra: Record<string, unknown>) => ({ ...paragraphFormatFromAttrs({}), ...extra });
  const blocks = ((value as { blocks: unknown[] }).blocks).map((entry) => {
    const block = entry as { id?: unknown; type?: unknown; text?: unknown; inlineContent?: unknown };
    if (block?.type !== "quote" && block?.type !== "code" && block?.type !== "callout") return entry;
    const text = typeof block.text === "string" ? block.text : "";
    const inlineContent = block.type === "code"
      ? [{ kind: "text", text, format: { fontFamily: "Consolas" } }]
      : Array.isArray(block.inlineContent) ? block.inlineContent : undefined;
    return {
      id: block.id,
      type: "paragraph",
      text,
      ...(inlineContent ? { inlineContent } : {}),
      attrs: {
        paragraphFormat: block.type === "quote"
          ? format({ indentLevel: 1, border: "left" })
          : block.type === "code"
            ? format({ shading: "F2F2F2" })
            : format({ border: "all", shading: "EEF3FB" }),
      },
    };
  });
  return { ...(value as Record<string, unknown>), blocks };
}

/**
 * Copying a paragraph copies the notes and comments attached to it, and Word
 * allows each only one place: the original keeps them, the copy keeps its words.
 */
function withoutRepeatedAnchors(blocks: DocxProjection["blocks"], known: ReadonlyMap<string, unknown>): DocxProjection["blocks"] {
  const keyOf = (item: DocxRichInline) =>
    item.kind === "noteRef" ? `note:${item.noteType}:${item.noteId}`
      : item.kind === "commentBoundary" ? `comment:${item.commentId}:${item.boundary}`
        : item.kind === "revision" ? `revision:${item.revisionKind}:${item.revisionId}`
          : item.kind === "bibliography" ? "bibliography"
            : item.kind === "citation" ? `citation:${item.citationId}`
              : undefined;
  if (!blocks.some((block) => block.inlineContent?.some(keyOf))) return blocks;
  const held = new Set<string>();
  for (const block of blocks)
    if (known.has(block.id))
      for (const item of block.inlineContent ?? []) {
        const key = keyOf(item);
        if (key) held.add(key);
      }
  return blocks.map((block) => {
    if (known.has(block.id) || !block.inlineContent?.some(keyOf)) return block;
    const kept = block.inlineContent.filter((item) => {
      const key = keyOf(item);
      if (!key) return true;
      if (held.has(key)) return false;
      held.add(key);
      return true;
    });
    const { inlineContent: _inline, ...rest } = block;
    return kept.length ? { ...rest, inlineContent: kept } : rest;
  });
}

type ChromeSetup = NonNullable<DocxProjection["pageSetup"]>;

function withChromeLines(before: ChromeSetup | undefined, after: ChromeSetup): ChromeSetup {
  const slots = (["header", "footer"] as const).filter((slot) => after[slot] !== undefined && before?.[slot]);
  return slots.length
    ? { ...after, ...Object.fromEntries(slots.map((slot) => [slot, withItsLines(before![slot]!, after[slot]!)])) }
    : after;
}

type ContentBlock = { id: string; type: string; attrs?: Record<string, unknown> };

/** The file's id for each block of `value` that Spectra wrote; a new list is matched item by item, once it is split into them. */
export function wordIdsOf(value: unknown, base: DocxProjection): Map<string, string> {
  const blocks = (value as { blocks?: unknown } | null)?.blocks;
  if (!Array.isArray(blocks)) return new Map();
  const named = blocks.flatMap((block) => {
    const { id, type } = (block ?? {}) as { id?: unknown; type?: unknown };
    return typeof id === "string" && typeof type === "string" ? [{ id, type }] : [];
  });
  return idsForFile(named.filter((block) => block.type !== "list"), new Map(base.blocks.map((block) => [block.id, block])),
    named.map((block) => block.id));
}

const linksIn = (value: unknown, visit: (href: string) => string): unknown => {
  if (Array.isArray(value)) return value.map((item) => linksIn(item, visit));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, key === "href" && typeof item === "string" ? visit(item) : linksIn(item, visit)]));
};

/** A link to a heading is named after the heading's id, so it takes the new one with it. One the file already has keeps its bookmark. */
function linksAsInFile(value: unknown, ids: ReadonlyMap<string, string>, base: DocxProjection) {
  const inFile = new Set<string>();
  linksIn(base.blocks, (href) => (inFile.add(href), href));
  const renamed = new Map([...ids].map(([from, to]) => [`#${crossReferenceAnchor(from)}`, `#${crossReferenceAnchor(to)}`]));
  return linksIn(value, (href) => (inFile.has(href) ? href : renamed.get(href) ?? href));
}

/** `value` with its blocks named as the file names them, in whatever refers to one. */
function namedAsInFile(value: unknown, base: DocxProjection): unknown {
  const ids = wordIdsOf(value, base);
  if (!ids.size) return value;
  const named = (id: unknown) => (typeof id === "string" ? ids.get(id) ?? id : id);
  const source = linksAsInFile(value, ids, base) as { blocks: Array<Record<string, unknown> | null>; nativeIntent?: { operations?: unknown } };
  const operation = (entry: unknown) => {
    const { order, ...rest } = (entry ?? {}) as Record<string, unknown>;
    for (const key of ["regionId", "afterRegionId", "likeRegionId"]) if (key in rest) rest[key] = named(rest[key]);
    return { ...rest, ...(order === undefined ? {} : { order: Array.isArray(order) ? order.map(named) : order }) };
  };
  return {
    ...source,
    blocks: source.blocks.map((block) => block && ids.has(block.id as string) ? { ...block, id: named(block.id) } : block),
    ...(source.nativeIntent ? { nativeIntent: Array.isArray(source.nativeIntent.operations)
      ? { ...source.nativeIntent, operations: source.nativeIntent.operations.map(operation) }
      : operation(source.nativeIntent) } : {}),
  };
}

/** A new list's items as the file has them: each its own Word paragraph, in the one Word list. */
function listItemsAsInFile<T extends ContentBlock>(blocks: T[], baseById: ReadonlyMap<string, DocxProjection["blocks"][number]>) {
  type WordList = { numId?: unknown; level?: unknown; format?: unknown };
  // A bulleted list made numbered is another list: Word gets new items for it.
  const sorted = <B extends ContentBlock>({ id, type, attrs }: B) =>
    ({ id, type: type === "list" ? `list:${(attrs?.list as WordList | undefined)?.format === "bullet" ? "bullet" : "number"}` : type });
  const items = blocks.filter((block) => block.type === "list" && isNewDocxList(block.attrs?.list));
  const ids = items.length
    ? idsForFile(items.map(sorted), new Map([...baseById].map(([id, block]) => [id, sorted(block)])), blocks.map((block) => block.id))
    : new Map<string, string>();
  if (!ids.size) return { blocks, likes: new Map<string, { likeRegionId: string; listLevel: number }>() };
  const wordListOf = (id: string | undefined) => baseById.get(id ?? "")?.attrs?.list as WordList | undefined;
  const written = new Map<string, string>();
  for (const block of blocks) {
    const id = ids.get(block.id);
    if (id && isNewDocxList(block.attrs?.list) && wordListOf(id)?.numId && !written.has(block.attrs.list.group)) written.set(block.attrs.list.group, id);
  }
  const likes = new Map<string, { likeRegionId: string; listLevel: number }>();
  return {
    likes,
    blocks: blocks.map((block) => {
      const id = ids.get(block.id);
      if (!id || !isNewDocxList(block.attrs?.list)) return block;
      const { level, group } = block.attrs.list;
      const inWord = wordListOf(id);
      if (inWord) return { ...block, id, attrs: { ...block.attrs, list: { ...inWord, level } } };
      const like = written.get(group);
      if (!like) return { ...block, id };
      likes.set(id, { likeRegionId: like, listLevel: level });
      return { ...block, id, attrs: { ...block.attrs, list: { ...wordListOf(like), level } } };
    }),
  };
}

const richContentOf = (block: DocxProjection["blocks"][number]) => [...(block.inlineContent ? [block.inlineContent] : []), ...(block.richRows ?? []).flat()];
const notesOf = (blocks: DocxProjection["blocks"]) =>
  blocks.flatMap((block) => richContentOf(block).flat().filter((item) => item.kind === "noteRef"));

/**
 * A footnote written in Spectra has no number of Word's yet. One the file
 * already has keeps that number, a new one takes a number nobody uses, so two
 * new notes stay two notes and each finds its words in the file.
 */
function notesNumberedForFile(blocks: DocxProjection["blocks"], base: DocxProjection): DocxProjection["blocks"] {
  const isNew = (id: string) => !/^[1-9][0-9]*$/u.test(id);
  const wanted = notesOf(blocks);
  if (!wanted.some((note) => isNew(note.noteId))) return blocks;
  const baseById = new Map(base.blocks.map((block) => [block.id, block]));
  const held = new Set(wanted.filter((note) => !isNew(note.noteId)).map((note) => `${note.noteType}:${note.noteId}`));
  const used = new Set([...(base.nativeBinding.wordNotes ?? []).map((note) => note.id), ...notesOf(base.blocks).map((note) => note.noteId), ...wanted.map((note) => note.noteId)]);
  return blocks.map((block) => {
    if (!notesOf([block]).some((note) => isNew(note.noteId))) return block;
    const inFile = notesOf([baseById.get(block.id) ?? []].flat());
    const numbered = (content: DocxRichInline[]) => content.map((item) => {
      if (item.kind !== "noteRef" || !isNew(item.noteId)) return item;
      const same = inFile.find((note) => note.noteType === item.noteType && note.text === item.text && !held.has(`${note.noteType}:${note.noteId}`));
      // Far apart for two people adding a note at the same moment.
      const noteId = same?.noteId ?? nextWordNoteId([...used], [...`${block.id}${item.text}`].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 7));
      held.add(`${item.noteType}:${noteId}`);
      used.add(noteId);
      return { ...item, noteId };
    });
    return {
      ...block,
      ...(block.inlineContent ? { inlineContent: numbered(block.inlineContent) } : {}),
      ...(block.richRows ? { richRows: block.richRows.map((row) => row.map(numbered)) } : {}),
    };
  });
}

/** An equation's letters without the look or the gaps between them. */
const bareEquation = (latex: string) =>
  latex.replace(/\\(?:text(?:bf|it)?|math(?:rm|bf|cal|frak|sf|tt)|boldsymbol|quad)(?![A-Za-z])|\\(?=(?:sin|cos|tan|cot|sec|csc|sinh|cosh|tanh|log|ln|exp|min|max|det|gcd)(?![A-Za-z]))|\\[,;:>! ]|[{}\s]/gu, "");

/**
 * Equations stored before Spectra read upright units, words and bold letters
 * lack them, though nobody took them out. They are read as the file has them,
 * so saving a document never flattens an equation nobody touched.
 */
function equationsAsRead(value: unknown, base: DocxProjection): unknown {
  const blocks = (value as { blocks?: unknown } | null)?.blocks;
  if (!Array.isArray(blocks)) return value;
  const now = new Map<string, Extract<DocxRichInline, { kind: "equation" }>>();
  for (const block of base.blocks)
    for (const item of richContentOf(block).flat())
      if (item.kind === "equation" && item.ommlXml && equationRefFor(item) !== ommlRefFor(item.ommlXml)) now.set(ommlRefFor(item.ommlXml)!, item);
  if (!now.size) return value;
  const again = (content: DocxRichInline[]) => {
    let changed = false;
    const items = content.map((item) => {
      const read = item?.kind === "equation" && item.ommlRef ? now.get(item.ommlRef) : undefined;
      if (item?.kind !== "equation" || !read || bareEquation(read.latex) !== bareEquation(item.latex)) return item;
      changed = true;
      return { ...item, latex: read.latex, ommlRef: equationRefFor(read)! };
    });
    return changed ? items : content;
  };
  let changed = false;
  const next = (blocks as Array<DocxProjection["blocks"][number] & { latex?: string }>).map((block) => {
    const inlineContent = Array.isArray(block?.inlineContent) ? again(block.inlineContent) : block?.inlineContent;
    const richRows = Array.isArray(block?.richRows) ? block.richRows.map((row) => row.map(again)) : block?.richRows;
    const cellsChanged = Boolean(richRows?.some((row, at) => row.some((cell, column) => cell !== block.richRows![at]![column])));
    if (inlineContent === block?.inlineContent && !cellsChanged) return block;
    changed = true;
    const words = (content: DocxRichInline[] | undefined, text: string, before: DocxRichInline[] | undefined) =>
      content && before && content !== before && text === richInlineText(before) ? richInlineText(content) : text;
    const text = words(inlineContent, block.text, block.inlineContent);
    return {
      ...block, text,
      ...(inlineContent ? { inlineContent } : {}),
      ...(block.type === "equation" && typeof block.latex === "string" && text !== block.text ? { latex: text } : {}),
      ...(cellsChanged ? {
        richRows,
        ...(block.rows ? { rows: block.rows.map((row, at) => row.map((cell, column) => words(richRows?.[at]?.[column], cell, block.richRows?.[at]?.[column]))) } : {}),
      } : {}),
    };
  });
  return changed ? { ...(value as Record<string, unknown>), blocks: next } : value;
}

export function docxProjectionFromContent(
  requested: unknown,
  base: DocxProjection,
) {
  const value = equationsAsRead(namedAsInFile(requested, base), base);
  // A linked file can be opened before its semantic projection has ever been
  // activated. Convex legitimately carries `null` in that state; the native
  // projection we just read is the only safe starting point.
  if (value == null) return { projection: base, operations: [] as DocxOperation[], insertLike: undefined };
  const baseById = new Map(base.blocks.map((block) => [block.id, block]));
  const untouched = untouchedAfterEditorTrip(base);
  const isUntouched = (block: unknown) => {
    const id = (block as { id?: unknown } | null)?.id;
    return typeof id === "string" && baseById.has(id) && untouched.get(id)?.compared === comparableBlock(block);
  };
  // Formats compare by how the text looks: a run stored with its style's own
  // font (older content) is the same run as one stored without it.
  const catalogue = base.styles;
  const directBlocks = (blocks: unknown[]) =>
    directFormatBlocks(
      blocks.map((block) =>
        block && typeof block === "object" && typeof (block as { type?: unknown }).type === "string"
          ? block
          : { type: "", attrs: undefined },
      ) as Array<{ type: string; attrs?: Record<string, unknown> }>,
      catalogue,
      (block) => baseById.get((block as { id?: string }).id ?? "")?.attrs?.cellStyles,
    ).map((block, index) => ((block as { type: string }).type === "" ? blocks[index] : block));
  // Settled before the schema: a block kind only Word has must not refuse the save.
  const withUntouched =
    value && typeof value === "object" && Array.isArray((value as { blocks?: unknown }).blocks)
      ? {
          ...(value as Record<string, unknown>),
          blocks: directBlocks((value as { blocks: unknown[] }).blocks).map((block) =>
            isUntouched(block) ? baseById.get((block as { id: string }).id) : block,
          ),
        }
      : value;
  const parsedContent = documentContentSchema.parse(wordRepresentableBlocks(withUntouched));
  const listed = listItemsAsInFile(expandNewDocxListBlocks(parsedContent.blocks,
    parsedContent.tiptap, new Set(base.blocks.map((block) => block.id))), baseById);
  const parsed = { ...parsedContent, blocks: notesNumberedForFile(listed.blocks, base) };
  // Enter in a Word list makes a paragraph shaped like its neighbour item.
  const insertLike = new Map<string, { likeRegionId: string; listLevel?: number }>(listed.likes);
  const mergeBlock = (requested: DocxProjection["blocks"][number]) => {
    const previous = baseById.get(requested.id);
    const root = typeof requested.attrs?.listItemOf === "string" ? baseById.get(requested.attrs.listItemOf) : undefined;
    const like = !previous ? root : undefined;
    const incoming = requested.attrs?.listItemOf !== undefined || requested.attrs?.listDepth !== undefined
      ? (() => {
          const { listItemOf: _of, listDepth, ...attrs } = requested.attrs ?? {};
          // An item of a Word list sits as deep below the list's first item as the editor nests it.
          const rootList = root?.attrs?.list as { numId?: unknown; level?: unknown } | undefined;
          const previousList = previous?.attrs?.list as { numId?: unknown; level?: unknown } | undefined;
          if (previous && typeof previousList?.numId === "string" && previousList.numId === rootList?.numId) {
            const level = Math.min(8, (Number(rootList.level) || 0) + (typeof listDepth === "number" ? listDepth : 0));
            if (level !== (Number(previousList.level) || 0))
              return { ...requested, attrs: { ...previous.attrs, ...attrs, list: { ...previousList, level } } };
          }
          if (!like) return { ...requested, attrs };
          // Depth counts from the list's first item, which sits at its own Word level.
          const rootLevel = Number((like.attrs?.list as { level?: unknown } | undefined)?.level) || 0;
          const level = typeof listDepth === "number" ? Math.min(8, rootLevel + listDepth) : undefined;
          insertLike.set(requested.id, { likeRegionId: like.id, ...(level !== undefined ? { listLevel: level } : {}) });
          // The neighbour's paragraph shape, not its runs: the new words are plain.
          const inherited = Object.fromEntries(Object.entries(like.attrs ?? {})
            .filter(([key]) => key === "styleId" || key === "list" || key === "paragraphFormat"));
          const list = inherited.list && typeof inherited.list === "object" && level !== undefined
            ? { ...(inherited.list as Record<string, unknown>), level }
            : inherited.list;
          return { ...requested, attrs: { ...inherited, ...(list ? { list } : {}), ...attrs } };
        })()
      : requested;
    if (previous && isExactly(previous, incoming)) return previous;
    if (previous && isReadOnlyProjectionPrefix(previous, incoming))
      return previous;
    // A new block has nothing to carry, but its equations may still name OMML by reference.
    // Words that had a look of their own and now come without runs lost that look.
    const plain = previous && incoming.type !== "table" && !incoming.inlineContent && incoming.text && untouched.get(previous.id)?.runs
      ? { ...incoming, inlineContent: [{ kind: "text" as const, text: incoming.text }] }
      : incoming;
    const recovered = restoreDocxBlockCarryMetadata(
      previous ?? { ...plain, inlineContent: undefined, richRows: undefined },
      plain,
    );
    const inlineContent = canonicalRichContent(recovered.inlineContent);
    const blockEquation = inlineContent?.find((item) => item.kind === "equation");
    // ProseMirror does not retain Word's invisible trailing run whitespace in
    // its DOM/Yjs projection. Treating that normalization as authored content
    // made an otherwise safe edit also emit replacements for protected native
    // paragraphs. Retain the exact Word text when only its trailing whitespace
    // differs; a material edit (including one in a read-only region) still
    // flows through to the lens and is rejected by its native safety gate.
    const text =
      recovered.type === "equation" && blockEquation
        ? blockEquation.latex
        :
      previous &&
      nativeTrailingWhitespaceEquivalent(previous.text, incoming.text)
        ? previous.text
        : incoming.text;
    const normalizedInlineContent =
      previous &&
      recovered.inlineContent &&
      previous.inlineContent &&
      recovered.text !== previous.text &&
      richTextWithoutImages(recovered.inlineContent) === previous.text
        ? replacePlainRichText(recovered.inlineContent, recovered.text)
        : undefined;
    const normalizedRichRows =
      recovered.type === "table" &&
      recovered.rows &&
      !recovered.richRows &&
      !(previous?.rows && isExactly(previous.rows, recovered.rows))
        ? recovered.rows.map((row) =>
            row.map((cell) => [{ kind: "text" as const, text: cell }]),
          )
        : undefined;
    // Words the edit changed have no runs yet: the old runs would put the old
    // words back, and a save could never read back as what was asked for.
    const staleInline = Boolean(previous?.inlineContent && !recovered.inlineContent &&
      recovered.text.trimEnd() !== previous.text.trimEnd());
    const { inlineContent: _previousInline, ...previousWithoutInline } = previous ?? ({} as Partial<DocxProjection["blocks"][number]>);
    const attrs = previous?.attrs || incoming.attrs ? { ...(previous?.attrs ?? {}), ...(incoming.attrs ?? {}) } : undefined;
    // Spacing the page doesn't speak of stays as the file has it.
    if (attrs && previous?.attrs?.paragraphFormat && incoming.attrs?.paragraphFormat)
      attrs.paragraphFormat = { ...(previous.attrs.paragraphFormat as object), ...(incoming.attrs.paragraphFormat as object) };
    if (attrs && previous) {
      // What the editor says of the paragraph as it stands is not a change to it.
      const asRead = untouched.get(previous.id)?.attrs;
      for (const key of Object.keys(attrs))
        if (previous.attrs?.[key] === undefined && asRead && isExactly(asRead[key], attrs[key])) delete attrs[key];
      const defaultStyle = catalogue?.defaultStyleId ?? "Normal";
      // A heading made body text in the editor takes the document's own body
      // style; the heading's style must not ride along on the old attributes.
      if (previous.type === "heading" && incoming.type === "paragraph" && incoming.attrs?.styleId === undefined) {
        attrs.styleId = defaultStyle;
        delete attrs.level;
        delete attrs.number;
      }
      // Body text asked for where Word never named a style is what it already is.
      if (attrs.styleId === defaultStyle && previous.attrs?.styleId === undefined) delete attrs.styleId;
      // Runs are read against the style the paragraph now has.
      if (attrs.styleId !== previous.attrs?.styleId) delete attrs.nativeStyleId;
    }
    return docxProjectionBlockSchema.parse({
      ...(staleInline ? previousWithoutInline : previous ?? {}),
      ...recovered,
      text,
      ...(recovered.type === "equation" && blockEquation
        ? { latex: blockEquation.latex }
        : {}),
      ...(inlineContent ? { inlineContent } : {}),
      ...(normalizedInlineContent ? { inlineContent: normalizedInlineContent } : {}),
      ...(recovered.richRows
        ? {
            richRows: recovered.richRows.map((row) =>
              row.map((cell) => canonicalRichContent(cell) ?? []),
            ),
          }
        : normalizedRichRows
          ? { richRows: normalizedRichRows }
          : {}),
      ...(attrs ? { attrs } : {}),
    });
  };
  const blocks = parsed.nativeProjectionComplete
    ? parsed.blocks.map(mergeBlock)
    : (() => {
        const incomingById = new Map(
          parsed.blocks.map((block) => [block.id, block]),
        );
        const baseIds = new Set(base.blocks.map((block) => block.id));
        // A new block goes where the editor put it: after the last block before
        // it that Word already has, or first when none comes before it. New
        // blocks after the last known one are added at the end: this content
        // shows only part of the document, so its end is the document's end.
        const START = Symbol("start");
        const END = Symbol("end");
        const added = new Map<string | typeof START | typeof END, DocxProjection["blocks"]>();
        let anchor: string | typeof START = START;
        let pending: DocxProjection["blocks"] = [];
        for (const block of parsed.blocks) {
          if (!baseIds.has(block.id)) { pending.push(block); continue; }
          if (pending.length) added.set(anchor, [...(added.get(anchor) ?? []), ...pending]);
          pending = [];
          anchor = block.id;
        }
        if (pending.length) added.set(END, pending);
        const place = (key: string | typeof START | typeof END) => (added.get(key) ?? []).map(mergeBlock);
        return [
          ...place(START),
          ...base.blocks.flatMap((block) => [
            incomingById.has(block.id)
              ? mergeBlock(incomingById.get(block.id)!)
              : block,
            ...place(block.id),
          ]),
          ...place(END),
        ];
      })();
  const projection = docxProjectionSchema.parse({
    blocks: withoutRepeatedAnchors(blocks, baseById),
    outline: parsed.outline ?? base.outline,
    ...(parsed.pageSetup
      ? { pageSetup: withChromeLines(base.pageSetup, settlePageSetup(base.pageSetup, parsed.pageSetup)) }
      : base.pageSetup ? { pageSetup: base.pageSetup } : {}),
    nativeBinding: base.nativeBinding,
  });
  const inferredOperations = docxOperationsBetween(base, projection, insertLike);
  const explicitOperations = parsed.nativeIntent
    ? parsed.nativeIntent.kind === "ai-edit"
      ? parsed.nativeIntent.operations
      : [parsed.nativeIntent]
    : undefined;
  return {
    projection,
    insertLike,
    // The editor's native intent predates page/header/footer operations and
    // may therefore omit those changes. Keep explicit block operations, then
    // add the inferred chrome/section operations exactly once.
    operations: explicitOperations
      ? [
          ...explicitOperations,
          ...inferredOperations.filter((operation) =>
            operation.kind === "update-section" || operation.kind === "update-header-footer",
          ),
        ]
      : inferredOperations,
  };
}
