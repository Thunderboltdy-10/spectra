import * as z from "zod";
import { placedChartSchema } from "./document-chart";
import { wordNoteContentSchema, wordNoteOperationSchemas, wordCommentBoundarySchema, wordRevisionInlineSchema, wordReviewOperationSchemas } from "./docx-academic-schema";
import { wordCitationInlineSchema, wordBibliographyInlineSchema, wordCitationOperationSchemas, wordSourceSchema } from "./docx-citation-schema";
import { lazily } from "../../../lib/lazily";

/** How a table's lines are drawn: every line, the rows only, the outside only, or none. */
export const DOCX_TABLE_LINES = ["grid", "horizontal", "outer", "none"] as const;
export type DocxTableLines = (typeof DOCX_TABLE_LINES)[number];

const compatibilityProfileSchema = z.enum([
  "strict-native",
  "enhanced",
  "spectra-native",
]);
const semanticDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);

const wordRevisionMarkSchema = lazily(() => z
  .object({
    id: z.string().min(1).max(200),
    kind: z.enum(["ins", "del", "moveFrom", "moveTo"]),
    author: z.string().max(400).optional(),
    date: z.string().max(80).optional(),
    text: z.string().max(20_000),
  })
  .strict());

const wordNoteSchema = lazily(() => z
  .object({
    id: z.string().min(1).max(64),
    type: z.enum(["footnote", "endnote"]),
    text: z.string().max(100_000),
    partName: z.string().optional(),
    content: wordNoteContentSchema.optional(),
    readOnlyReason: z.string().optional(),
  })
  .strict());

const wordCommentSchema = lazily(() => z
  .object({
    id: z.string().min(1).max(64),
    author: z.string().max(400).optional(),
    date: z.string().max(80).optional(),
    initials: z.string().max(40).optional(),
    text: z.string().max(100_000),
    partName: z.string().optional(),
    readOnlyReason: z.string().optional(),
  })
  .strict());

const nativeBindingBase = {
  version: z.literal(1),
  profile: compatibilityProfileSchema,
  macroEnabled: z.boolean(),
  semanticDigest: semanticDigestSchema,
  // Presentations carry their real canvas dimensions in presentation.xml.
  // Keeping them on the projection prevents a 4:3 deck from being silently
  // normalised to the editor's 16:9 default during a native write.
  canvasWidthEmu: z.number().positive().optional(),
  canvasHeightEmu: z.number().positive().optional(),
};

const docxRunFormatSchema = lazily(() => z
  .object({
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.boolean().optional(),
    strike: z.boolean().optional(),
    fontFamily: z.string().nullable().optional(),
    fontSizePoints: z.number().nullable().optional(),
    color: z.string().nullable().optional(),
    highlight: z.string().nullable().optional(),
    shading: z.string().nullable().optional(),
    verticalAlign: z.enum(["superscript", "subscript"]).nullable().optional(),
    smallCaps: z.boolean().nullable().optional(),
    allCaps: z.boolean().nullable().optional(),
  })
  .strict());

const docxParagraphFormatSchema = lazily(() => z
  .object({
    alignment: z.enum(["left", "center", "right", "justify"]).nullable().optional(),
    lineSpacing: z.number().nullable().optional(),
    /** Read from the file: an exact or at-least line height, which `lineSpacing` (a multiple) can't say. */
    lineHeightPoints: z.number().positive().optional(),
    /** Read from the file: no space between paragraphs of the same style, as Word's list styles ask. */
    contextualSpacing: z.literal(true).optional(),
    spacingAfterPoints: z.number().nullable().optional(),
    spacingBeforePoints: z.number().nullable().optional(),
    indentLevel: z.number().nullable().optional(),
    /** Positive is a first-line indent, negative a hanging one. */
    firstLineIndentPoints: z.number().nullable().optional(),
    border: z.string().nullable().optional(),
    shading: z.string().nullable().optional(),
    /** Read from the file. A paragraph that only holds a page break, or starts a page. */
    pageBreak: z.boolean().nullable().optional(),
    pageBreakBefore: z.boolean().nullable().optional(),
    /** An empty paragraph that ends a Word section (its `w:pPr` holds `w:sectPr`). */
    sectionBreak: z.boolean().nullable().optional(),
    /** Written only: the Word level (`w:ilvl`) a list paragraph moves to. */
    listLevel: z.number().int().min(0).max(8).optional(),
  })
  .strict());

/**
 * Ordered content that Word keeps inside a paragraph or table cell.
 *
 * `text` alone is not a faithful DOCX projection: OMML and drawings sit
 * between ordinary runs, so flattening with `Paragraph.text()` makes both the
 * object and its position disappear. Native media is referenced by package
 * part rather than copied into Convex; the authenticated route resolves it
 * from the retained DOCX payload at render time.
 */
export const docxRichInlineSchema = lazily(() => z.discriminatedUnion("kind", [
  wordCommentBoundarySchema,
  wordRevisionInlineSchema,
  wordCitationInlineSchema,
  wordBibliographyInlineSchema,
  z
    .object({
      kind: z.literal("text"),
      text: z.string().max(2_000_000),
      /** Resolved native run formatting; omitted when the run uses defaults. */
      format: docxRunFormatSchema.optional(),
      /** External hyperlink target for this run, when one is present. */
      href: z.string().max(4_000).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("equation"),
      latex: z.string().max(2_000_000),
      display: z.enum(["inline", "block"]),
      /** Exact OMML is carried for native readback/export. */
      ommlXml: z.string().max(4_000_000).optional(),
      /** LaTeX value represented by the retained OMML subtree at open time. */
      ommlSourceLatex: z.string().max(2_000_000).optional(),
      /** The editor's name for the retained OMML (`ommlRefFor`); the XML stays in the base projection. */
      ommlRef: z.string().regex(/^[a-f0-9]{16}$/).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("image"),
      /** Retained native media has a package part; authored media has a durable asset. */
      partName: z.string().regex(/^\/word\/media\/[^/\\\u0000-\u001f]{1,400}$/u).optional(),
      /** Stable identity for one DrawingML occurrence, independent of its media part. */
      occurrenceId: z.string().min(1).max(300).optional(),
      assetId: z.string().min(1).max(300).optional(),
      mediaType: z.enum(["image/png", "image/jpeg"]),
      altText: z.string().max(4_000),
      widthEmu: z.number().int().positive().optional(),
      heightEmu: z.number().int().positive().optional(),
      placement: z.enum(["inline", "anchored"]),
      crop: z
        .object({
          left: z.number().min(0).max(1).optional(),
          top: z.number().min(0).max(1).optional(),
          right: z.number().min(0).max(1).optional(),
          bottom: z.number().min(0).max(1).optional(),
        })
        .strict()
        .optional(),
    })
    .strict(),
  z
    .object({
      /**
       * A Word field Spectra does not model (a page number, a date, a
       * cross-reference, a caption number…). It reads as what Word last showed
       * and is written back exactly as it was, so the paragraph around it stays
       * editable and Word keeps updating the field.
       */
      kind: z.literal("field"),
      fieldId: z.string().min(1).max(300),
      /** The field code, such as `PAGE`, `DATE \@ "d MMMM yyyy"` or `REF _Ref1 \h`. */
      instruction: z.string().max(10_000),
      /** The result Word last showed. */
      text: z.string().max(100_000),
      /** The field's own runs, begin to end, as Word wrote them. */
      xml: z.string().max(64_000),
    })
    .strict(),
  z
    .object({
      kind: z.literal("noteRef"),
      noteType: z.enum(["footnote", "endnote"]),
      noteId: z.string().min(1).max(64),
      /** Note body text from footnotes.xml / endnotes.xml for display. */
      text: z.string().max(100_000),
      content: wordNoteContentSchema.optional(),
      readOnlyReason: z.string().optional(),
    })
    .strict(),
]));

export const docxProjectionBlockSchema = lazily(() => z
  .object({
    id: z.string().min(1).max(300),
    type: z.enum(["paragraph", "heading", "list", "table", "equation"]),
    text: z.string().max(2_000_000),
    latex: z.string().max(2_000_000).optional(),
    rows: z.array(z.array(z.string().max(250_000)).max(1_000)).max(100_000).optional(),
    inlineContent: z.array(docxRichInlineSchema).max(100_000).optional(),
    richRows: z
      .array(
        z
          .array(z.array(docxRichInlineSchema).max(100_000))
          .max(1_000),
      )
      .max(100_000)
      .optional(),
    attrs: z.record(z.string(), z.unknown()).optional(),
  })
  .strict());

const docxStyleRoleSchema = lazily(() => z.enum([
  "normal", "title", "subtitle", "quote", "caption", "listParagraph",
  "heading1", "heading2", "heading3", "heading4", "heading5", "heading6",
]));

/** One Word paragraph style, resolved through basedOn, docDefaults and the theme. */
export const docxStyleEntrySchema = lazily(() => z
  .object({
    name: z.string().max(200),
    role: docxStyleRoleSchema.optional(),
    /** The style Enter gives the next paragraph (`w:next`). */
    next: z.string().max(200).optional(),
    fontFamily: z.string().max(120).optional(),
    fontSizePoints: z.number().positive().max(1_638).optional(),
    color: z.string().max(16).optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    allCaps: z.boolean().optional(),
    smallCaps: z.boolean().optional(),
    alignment: z.enum(["left", "center", "right", "justify", "distribute"]).optional(),
    /** Multiple of single spacing (Word's "auto" rule). */
    lineSpacing: z.number().positive().max(20).optional(),
    /** An exact or at-least line height. */
    lineHeightPoints: z.number().positive().max(1_600).optional(),
    spacingBeforePoints: z.number().min(0).max(1_600).optional(),
    spacingAfterPoints: z.number().min(0).max(1_600).optional(),
    indentLeftPoints: z.number().min(-1_600).max(1_600).optional(),
    firstLineIndentPoints: z.number().min(-1_600).max(1_600).optional(),
    /** The line Word draws under the style's paragraphs, as under its classic Title. */
    ruleBelow: z.object({ widthPoints: z.number().positive().max(12), spacePoints: z.number().min(0).max(31), color: z.string().max(16).optional() }).strict().optional(),
  })
  .strict());
export type DocxStyleEntry = z.infer<typeof docxStyleEntrySchema>;

/** The document's look: its default paragraph style and the styles it uses. */
export const docxStyleCatalogueSchema = lazily(() => z
  .object({
    defaultStyleId: z.string().max(200),
    paragraph: z.record(z.string().max(200), docxStyleEntrySchema),
  })
  .strict());
export type DocxStyleCatalogue = z.infer<typeof docxStyleCatalogueSchema>;

export const docxProjectionSchema = lazily(() => z
  .object({
    blocks: z.array(docxProjectionBlockSchema).max(100_000),
    outline: z
      .array(
        z
          .object({
            id: z.string().min(1),
            title: z.string(),
            level: z.number(),
          })
          .strict(),
      )
      .max(100_000),
    pageSetup: z
      .object({
        size: z.string().min(1).max(40).optional(),
        orientation: z.enum(["portrait", "landscape"]).optional(),
        margins: z.string().min(1).max(40).optional(),
        columns: z.number().int().min(1).max(3).optional(),
        header: z.string().max(4_000).optional(),
        footer: z.string().max(4_000).optional(),
        page: z.object({
          width: z.number().int().min(1).max(31_680),
          height: z.number().int().min(1).max(31_680),
          top: z.number().int().min(0).max(31_680),
          right: z.number().int().min(0).max(31_680),
          bottom: z.number().int().min(0).max(31_680),
          left: z.number().int().min(0).max(31_680),
          header: z.number().int().min(0).max(31_680),
          footer: z.number().int().min(0).max(31_680),
        }).strict().optional(),
        chrome: z.object({
          header: z.string().max(4_000).optional(),
          footer: z.string().max(4_000).optional(),
          firstHeader: z.string().max(4_000).optional(),
          firstFooter: z.string().max(4_000).optional(),
          evenHeader: z.string().max(4_000).optional(),
          evenFooter: z.string().max(4_000).optional(),
        }).strict().optional(),
        sectionIndex: z.number().int().nonnegative().optional(),
      })
      .strict()
      .optional(),
    styles: docxStyleCatalogueSchema.optional(),
    nativeBinding: z
      .object({
        ...nativeBindingBase,
        format: z.enum(["docx", "docm", "dotx", "dotm"]),
        // Missing on legacy projections means native anchors were not proven.
        identityStable: z.boolean().optional(),
        // Bound by the authenticated route, never by the format lens. These
        // two small values let the client resolve native image parts without
        // duplicating package bytes into artifact content.
        sourceArtifactId: z.string().min(1).optional(),
        sourcePayloadHash: semanticDigestSchema.optional(),
        nativePlaceholders: z.array(
          z
            .object({
              id: z.string(),
              label: z.string(),
              detail: z.string(),
              feature: z.string(),
            })
            .strict(),
        ),
        /** Individual Word revision marks inventory (read path). */
        wordRevisions: z.array(wordRevisionMarkSchema).max(10_000).optional(),
        /** Footnote/endnote bodies from Word parts (read path). */
        wordNotes: z.array(wordNoteSchema).max(10_000).optional(),
        /** Native Word comments from comments.xml (distinct from Spectra threads). */
        wordComments: z.array(wordCommentSchema).max(10_000).optional(),
        wordSources: z.array(wordSourceSchema).max(500).optional(),
      })
      .passthrough(),
  })
  .strict());

export type DocxProjectionBlock = z.infer<typeof docxProjectionBlockSchema>;
export type DocxProjection = z.infer<typeof docxProjectionSchema>;
export type DocxRichInline = z.infer<typeof docxRichInlineSchema>;
export type DocxRunFormat = z.infer<typeof docxRunFormatSchema>;
export type DocxParagraphFormat = z.infer<typeof docxParagraphFormatSchema>;

/** Ordinary Word tables only; keep allocation and topology bounded at ingress. */
export const docxInsertTableOperationSchema = lazily(() => z.object({
  kind: z.literal("insert-table"),
  regionId: z.string().min(1).max(300).optional(),
  afterRegionId: z.string().nullable().optional(),
  rows: z.array(z.array(z.string().max(250_000)).min(1).max(63)).min(1).max(1_000),
  richRows: z.array(z.array(z.array(docxRichInlineSchema).max(10_000)).min(1).max(63)).min(1).max(1_000).optional(),
  headerRow: z.boolean().optional(),
  /** Editor pixel widths per column; null leaves a column to share the rest. */
  columnWidths: z.array(z.number().positive().max(100_000).nullable()).max(63).optional(),
}).strict().superRefine((value, context) => {
  const columns = value.rows[0]?.length ?? 0;
  if (value.rows.some((row) => row.length !== columns) || value.rows.length * columns > 10_000)
    context.addIssue({ code: "custom", message: "A new Word table must be rectangular and contain at most 10,000 cells." });
  if (value.richRows && (value.richRows.length !== value.rows.length || value.richRows.some((row) => row.length !== columns)))
    context.addIssue({ code: "custom", message: "Rich Word table cells must match the requested row and column dimensions." });
}));

export const docxOperationSchema = lazily(() => z.discriminatedUnion("kind", [
  ...wordNoteOperationSchemas,
  ...wordReviewOperationSchemas,
  ...wordCitationOperationSchemas,
  z.object({ kind: z.literal("replace-paragraph"), regionId: z.string(), text: z.string(), inlineContent: z.array(docxRichInlineSchema).optional() }).strict(),
  z.object({ kind: z.literal("edit-table-cell"), regionId: z.string(), row: z.number().int().nonnegative(), column: z.number().int().nonnegative(), text: z.string(), inlineContent: z.array(docxRichInlineSchema).optional() }).strict(),
  z.object({ kind: z.literal("insert-paragraph"), regionId: z.string().optional(), afterRegionId: z.string().nullable().optional(), text: z.string(), style: z.string().optional(), inlineContent: z.array(docxRichInlineSchema).optional(),
    // Items of one new list share `group`, so Word numbers them as one list.
    list: z.object({ format: z.enum(["bullet", "decimal"]), level: z.number().int().min(0).max(8), group: z.string().min(1).max(300) }).strict().optional(),
    // A paragraph whose properties (list numbering, style, spacing) the new one copies.
    likeRegionId: z.string().min(1).max(300).optional(),
    /** The paragraph is a graph: a chart of Word's own, with its numbers. */
    chart: placedChartSchema.optional(),
    listLevel: z.number().int().min(0).max(8).optional() }).strict(),
  z.object({ kind: z.literal("update-chart"), regionId: z.string(), chart: placedChartSchema }).strict(),
  docxInsertTableOperationSchema,
  z.object({ kind: z.literal("delete-region"), regionId: z.string() }).strict(),
  z.object({
    kind: z.literal("delete-image"),
    regionId: z.string(),
    partName: z.string().regex(/^\/word\/media\/[^/\\\u0000-\u001f]{1,400}$/u),
    occurrenceId: z.string().min(1).max(300).optional(),
  }).strict(),
  z.object({ kind: z.literal("reorder-regions"), order: z.array(z.string()) }).strict(),
  z.object({ kind: z.literal("apply-style"), regionId: z.string(), style: z.string() }).strict(),
  z.object({ kind: z.literal("format-runs"), regionId: z.string(), format: docxRunFormatSchema }).strict(),
  z.object({ kind: z.literal("format-paragraph"), regionId: z.string(), format: docxParagraphFormatSchema }).strict(),
  z.object({ kind: z.literal("insert-table-row"), regionId: z.string(), row: z.number().int().nonnegative().optional() }).strict(),
  z.object({ kind: z.literal("delete-table-row"), regionId: z.string(), row: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal("insert-table-column"), regionId: z.string(), column: z.number().int().nonnegative().optional() }).strict(),
  z.object({ kind: z.literal("delete-table-column"), regionId: z.string(), column: z.number().int().nonnegative() }).strict(),
  // A table's look: its lines, their colour and each cell's fill (one entry per Word cell, null for none).
  z.object({
    kind: z.literal("set-table-look"),
    regionId: z.string(),
    headerRow: z.boolean().optional(),
    borders: z.enum(DOCX_TABLE_LINES).optional(),
    borderColor: z.string().regex(/^[0-9A-F]{6}$/u).nullable().optional(),
    cellShading: z.array(z.array(z.string().regex(/^[0-9A-F]{6}$/u).nullable()).max(64)).max(4_000).optional(),
  }).strict(),
  z.object({
    kind: z.literal("update-image"),
    regionId: z.string(),
    partName: z.string().regex(/^\/word\/media\/[^/\\\u0000-\u001f]{1,400}$/u),
    occurrenceId: z.string().min(1).max(300).optional(),
    altText: z.string().max(4_000).optional(),
    widthEmu: z.number().int().positive().optional(),
    heightEmu: z.number().int().positive().optional(),
    crop: z
      .object({
        left: z.number().min(0).max(1).optional(),
        top: z.number().min(0).max(1).optional(),
        right: z.number().min(0).max(1).optional(),
        bottom: z.number().min(0).max(1).optional(),
      })
      .strict()
      .optional(),
  }).strict(),
  z.object({
    kind: z.literal("insert-image"),
    regionId: z.string(),
    row: z.number().int().nonnegative().optional(),
    column: z.number().int().nonnegative().optional(),
    partName: z.string().regex(/^\/word\/media\/[^/\\\u0000-\u001f]{1,400}$/u).optional(),
    occurrenceId: z.string().min(1).max(300).optional(),
    assetId: z.string().min(1).max(300).optional(),
    mediaType: z.enum(["image/png", "image/jpeg"]),
    altText: z.string().max(4_000).optional(),
    widthEmu: z.number().int().positive().optional(),
    heightEmu: z.number().int().positive().optional(),
    crop: z.object({
      left: z.number().min(0).max(1).optional(),
      top: z.number().min(0).max(1).optional(),
      right: z.number().min(0).max(1).optional(),
      bottom: z.number().min(0).max(1).optional(),
    }).strict().optional(),
  }).strict().refine((value) => Boolean(value.assetId) !== Boolean(value.partName), {
    message: "An image insertion must identify either a durable asset or a retained native media part.",
  }),
  z.object({
    kind: z.literal("replace-image"),
    regionId: z.string(),
    partName: z.string().regex(/^\/word\/media\/[^/\\\u0000-\u001f]{1,400}$/u),
    occurrenceId: z.string().min(1).max(300).optional(),
    assetId: z.string().min(1).max(300),
    mediaType: z.enum(["image/png", "image/jpeg"]),
    altText: z.string().max(4_000).optional(),
    widthEmu: z.number().int().positive().optional(),
    heightEmu: z.number().int().positive().optional(),
    crop: z.object({
      left: z.number().min(0).max(1).optional(),
      top: z.number().min(0).max(1).optional(),
      right: z.number().min(0).max(1).optional(),
      bottom: z.number().min(0).max(1).optional(),
    }).strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal("set-equation-layout"),
    regionId: z.string(),
    display: z.enum(["inline", "block"]).optional(),
    alignment: z.enum(["left", "center", "right"]).optional(),
  }).strict(),
  z.object({
    kind: z.literal("update-section"),
    sectionIndex: z.number().int().nonnegative().optional(),
    size: z.string().min(1).max(40).optional(),
    orientation: z.enum(["portrait", "landscape"]).optional(),
    margins: z.string().min(1).max(40).optional(),
    columns: z.number().int().min(1).max(3).optional(),
    // Exact paper and margins in twips; each field set is written as given.
    page: z.object({
      width: z.number().int().min(1).max(31_680).optional(),
      height: z.number().int().min(1).max(31_680).optional(),
      top: z.number().int().min(0).max(31_680).optional(),
      right: z.number().int().min(0).max(31_680).optional(),
      bottom: z.number().int().min(0).max(31_680).optional(),
      left: z.number().int().min(0).max(31_680).optional(),
      header: z.number().int().min(0).max(31_680).optional(),
      footer: z.number().int().min(0).max(31_680).optional(),
    }).strict().optional(),
  }).strict(),
  z.object({
    kind: z.literal("update-header-footer"),
    sectionIndex: z.number().int().nonnegative().optional(),
    slot: z.enum(["header", "footer"]),
    text: z.string().max(4_000),
  }).strict(),
]));
export const DOCX_LENS_DELTA_KINDS = lazily(() => docxOperationSchema.options.map(
  (operation) => operation.shape.kind.value,
), []);
export const docxSemanticDeltaSchema = lazily(() => z.union([
  docxOperationSchema,
  z.object({ kind: z.literal("ai-edit"), operations: z.array(docxOperationSchema) }).strict(),
]));
export type DocxOperation = z.infer<typeof docxOperationSchema>;
export type DocxSemanticDelta = z.infer<typeof docxSemanticDeltaSchema>;

export const xlsxCellValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.date(),
]);
export const xlsxCellProjectionSchema = lazily(() => z
  .object({
    id: z.string(),
    ref: z.string().regex(/^[A-Z]+[1-9][0-9]*$/),
    value: xlsxCellValueSchema,
    formula: z.string().optional(),
    formulaSupport: z.enum(["recognized", "cached-only"]).optional(),
    /** A formula result is either a native cached value or deliberately absent. */
    formulaCache: z.enum(["present", "absent"]).optional(),
    style: z.record(z.string(), z.unknown()).optional(),
    format: z.record(z.string(), z.unknown()).optional(),
  })
  .strict());

export const xlsxTableProjectionSchema = lazily(() => z
  .object({
    id: z.string(),
    name: z.string(),
    range: z.string(),
    columns: z.array(z.string()),
    headerRow: z.boolean(),
    totalsRow: z.boolean(),
    style: z.string().nullable().optional(),
    filters: z.array(
      z.object({ column: z.number().int().nonnegative(), allowedValues: z.array(xlsxCellValueSchema) }).strict(),
    ).optional(),
    sort: z.object({ column: z.number().int().nonnegative(), direction: z.enum(["asc", "desc"]) }).strict().optional(),
    partName: z.string().optional(),
  })
  .strict());

const xlsxChartSeriesProjectionSchema = lazily(() => z
  .object({
    name: z.string().optional(),
    categories: z.string().optional(),
    values: z.string().optional(),
    /** Native combo charts retain the plot family and axis for each series. */
    chartType: z.enum(["column", "bar", "line", "area", "scatter"]).optional(),
    axis: z.enum(["primary", "secondary"]).optional(),
  })
  .strict());

const xlsxAnchorPointSchema = lazily(() => z
  .object({ column: z.number().int().nonnegative(), row: z.number().int().nonnegative(), x: z.number(), y: z.number() })
  .strict());
/**
 * Where a drawing sits by cell, as Excel stores it: the cell and pixel offset
 * of its top-left corner, and either its bottom-right corner or its size.
 * Read for placing an object over real column widths; never written back
 * (the writer places by `position`) and never part of the semantic digest.
 */
export const xlsxDrawingAnchorSchema = lazily(() => z
  .object({
    from: xlsxAnchorPointSchema,
    to: xlsxAnchorPointSchema.optional(),
    width: z.number().optional(),
    height: z.number().optional(),
  })
  .strict());
const xlsxPositionSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }).strict();

export const xlsxChartProjectionSchema = lazily(() => z
  .object({
    id: z.string(),
    type: z.enum(["column", "bar", "line", "area", "pie", "scatter", "combo", "histogram"]),
    sourceRange: z.string(),
    title: z.string(),
    xTitle: z.string().optional(),
    yTitle: z.string().optional(),
    trendline: z.boolean().optional(),
    errorBars: z.string().optional(),
    showLegend: z.boolean().optional(),
    position: xlsxPositionSchema,
    anchor: xlsxDrawingAnchorSchema.optional(),
    series: z.array(xlsxChartSeriesProjectionSchema).optional(),
    partName: z.string().optional(),
    drawingPartName: z.string().optional(),
    anchorId: z.string().optional(),
  })
  .strict());

const xlsxNativeRuleSchema = z.record(z.string(), z.unknown());
export const xlsxSheetProjectionSchema = lazily(() => z
  .object({
    id: z.string(),
    name: z.string(),
    cells: z.array(xlsxCellProjectionSchema),
    merges: z.array(z.string()).readonly(),
    frozenRows: z.number().int().nonnegative().optional(),
    frozenColumns: z.number().int().nonnegative().optional(),
    rowCount: z.number().int().positive().optional(),
    columnCount: z.number().int().positive().optional(),
    /** Native default used when editor content adds a cell without an explicit format. */
    defaultCellFormat: z.record(z.string(), z.unknown()).optional(),
    hiddenRows: z.array(z.number().int().nonnegative()).optional(),
    hiddenColumns: z.array(z.number().int().nonnegative()).optional(),
    columnWidths: z.record(z.string(), z.number()).optional(),
    rowHeights: z.record(z.string(), z.number()).optional(),
    hidden: z.boolean().optional(),
    showGridlines: z.boolean().optional(),
    showHeadings: z.boolean().optional(),
    tabColor: z.string().optional(),
    tables: z.array(xlsxTableProjectionSchema).optional(),
    charts: z.array(xlsxChartProjectionSchema).optional(),
    validations: z.array(xlsxNativeRuleSchema).optional(),
    conditionalFormats: z.array(xlsxNativeRuleSchema).optional(),
    /** Pictures on the sheet's drawing, read for showing. The drawing part keeps them. */
    pictures: z.array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        mediaPart: z.string(),
        mediaType: z.string(),
        position: xlsxPositionSchema,
        anchor: xlsxDrawingAnchorSchema.optional(),
      }).strict(),
    ).optional(),
    /** Excel notes by cell, read for showing. The comments part keeps them. */
    comments: z.array(
      z.object({ ref: z.string(), author: z.string().optional(), text: z.string() }).strict(),
    ).optional(),
    /** The workbook relationship target, stable across worksheet reorder. */
    partName: z.string().optional(),
  })
  .strict());
export const xlsxProjectionSchema = lazily(() => z
  .object({
    sheets: z.array(xlsxSheetProjectionSchema),
    definedNames: z.array(
      z.object({ name: z.string(), ref: z.string(), sheet: z.string().optional() }).strict(),
    ),
    calculationMode: z.enum(["automatic", "manual"]).optional(),
    activeSheetId: z.string().optional(),
    nativeBinding: z
      .object({
        ...nativeBindingBase,
        format: z.enum(["xlsx", "xlsm", "xltx", "xltm", "xlam"]),
        sourceArtifactId: z.string().min(1).optional(),
        sourcePayloadHash: semanticDigestSchema.optional(),
        recognizedFormulaFunctions: z.array(z.string()),
        date1904: z.boolean().optional(),
        reading: z.number().int().positive().optional(),
      })
      .strict(),
  })
  .strict());
export type XlsxCellProjection = z.infer<typeof xlsxCellProjectionSchema>;
export type XlsxTableProjection = z.infer<typeof xlsxTableProjectionSchema>;
export type XlsxChartProjection = z.infer<typeof xlsxChartProjectionSchema>;
export type XlsxDrawingAnchor = z.infer<typeof xlsxDrawingAnchorSchema>;
export type XlsxSheetProjection = z.infer<typeof xlsxSheetProjectionSchema>;
export type XlsxProjection = z.infer<typeof xlsxProjectionSchema>;

/** Goes up when Spectra starts to show something of a spreadsheet file it used to leave out. 2: its graphs. */
export const XLSX_READING = 2;

export const xlsxOperationSchema = lazily(() => z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("set-cell"), sheetId: z.string(), ref: z.string(), value: xlsxCellValueSchema }).strict(),
  z.object({ kind: z.literal("set-formula"), sheetId: z.string(), ref: z.string(), formula: z.string() }).strict(),
  z.object({ kind: z.literal("clear-cell"), sheetId: z.string(), ref: z.string() }).strict(),
  z.object({ kind: z.literal("set-cell-format"), sheetId: z.string(), ref: z.string(), format: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ kind: z.literal("merge-cells"), sheetId: z.string(), range: z.string() }).strict(),
  z.object({ kind: z.literal("unmerge-cells"), sheetId: z.string(), range: z.string() }).strict(),
  z.object({ kind: z.literal("set-freeze-panes"), sheetId: z.string(), rows: z.number().int().nonnegative(), columns: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal("add-sheet"), sheetId: z.string(), name: z.string(), index: z.number().int().nonnegative() }).strict(),
  z.object({ kind: z.literal("remove-sheet"), sheetId: z.string() }).strict(),
  z.object({ kind: z.literal("rename-sheet"), sheetId: z.string(), name: z.string() }).strict(),
  z.object({ kind: z.literal("reorder-sheets"), order: z.array(z.string()) }).strict(),
  z.object({ kind: z.literal("set-sheet-properties"), sheetId: z.string(), properties: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ kind: z.literal("mutate-sheet-axis"), sheetId: z.string(), axis: z.enum(["row", "column"]), at: z.number().int().nonnegative(), delta: z.number().int().min(-1).max(1) }).strict(),
  z.object({ kind: z.literal("set-defined-names"), names: z.array(z.object({ name: z.string(), ref: z.string(), sheet: z.string().optional() }).strict()) }).strict(),
  z.object({ kind: z.literal("set-workbook-properties"), calculationMode: z.enum(["automatic", "manual"]).optional(), activeSheetId: z.string().optional() }).strict(),
  z.object({ kind: z.literal("upsert-table"), sheetId: z.string(), table: xlsxTableProjectionSchema }).strict(),
  z.object({ kind: z.literal("remove-table"), sheetId: z.string(), tableId: z.string() }).strict(),
  z.object({ kind: z.literal("upsert-chart"), sheetId: z.string(), chart: xlsxChartProjectionSchema }).strict(),
  z.object({ kind: z.literal("remove-chart"), sheetId: z.string(), chartId: z.string() }).strict(),
  z.object({ kind: z.literal("set-validations"), sheetId: z.string(), validations: z.array(xlsxNativeRuleSchema) }).strict(),
  z.object({ kind: z.literal("set-conditional-formats"), sheetId: z.string(), conditionalFormats: z.array(xlsxNativeRuleSchema) }).strict(),
]));
export const XLSX_LENS_DELTA_KINDS = lazily(() => xlsxOperationSchema.options.map(
  (operation) => operation.shape.kind.value,
), []);
export const xlsxSemanticDeltaSchema = lazily(() => z.union([
  xlsxOperationSchema,
  z.object({ kind: z.literal("ai-edit"), operations: z.array(xlsxOperationSchema) }).strict(),
]));
export type XlsxOperation = z.infer<typeof xlsxOperationSchema>;
export type XlsxSemanticDelta = z.infer<typeof xlsxSemanticDeltaSchema>;

export const presentationObjectProjectionSchema = lazily(() => z
  .object({
    id: z.string(),
    type: z.enum(["text", "shape", "image", "chart", "table", "embed", "video", "group"]),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    rotation: z.number(),
    content: z.unknown(),
    style: z.record(z.string(), z.unknown()).optional(),
    altText: z.string().optional(),
    locked: z.boolean().optional(),
    hidden: z.boolean().optional(),
    readingOrder: z.number().optional(),
    parentId: z.string().optional(),
    componentId: z.string().optional(),
    hyperlink: z.union([
      z.string(),
      z.object({ kind: z.literal("external"), url: z.string() }).strict(),
      z.object({ kind: z.literal("slide"), slideId: z.string() }).strict(),
    ]).optional(),
    sourceBinding: z
      .object({
        artifactId: z.string(),
        kind: z.enum(["artifact", "sheets_range"]),
        range: z.string().optional(),
        versionId: z.string().optional(),
        live: z.boolean().optional(),
      })
      .strict()
      .optional(),
    animation: z
      .object({
        kind: z.enum(["none", "fade", "rise", "scale", "wipe"]),
        durationMs: z.number().optional(),
        delayMs: z.number().optional(),
      })
      .strict()
      .optional(),
  })
  .passthrough());
export const pptxTransitionSchema = lazily(() => z.object({
  kind: z.enum(["none", "fade", "push", "dissolve"]),
  durationMs: z.number().int().min(0).max(4_294_967_295).optional(),
}).strict().refine((transition) => transition.kind !== "none" || transition.durationMs === undefined, {
  message: "A transition duration requires an effect.",
}));
export type PptxTransition = z.infer<typeof pptxTransitionSchema>;

/** Goes up when the reader starts to say something it used to leave out. */
export const PPTX_READING = 5;

export const pptxSlideProjectionSchema = lazily(() => z
  .object({
    id: z.string(),
    /** The slide's part, when its id is the page's own and doesn't name it. */
    partName: z.string().optional(),
    index: z.number().int().nonnegative(),
    title: z.string(),
    text: z.array(z.string()),
    objects: z.array(presentationObjectProjectionSchema),
    layoutPartName: z.string().optional(),
    hasTransition: z.boolean(),
    transition: pptxTransitionSchema.optional(),
    hasTiming: z.boolean(),
    hidden: z.boolean().optional(),
    /** The colour behind the slide, and whether it is the slide's own. */
    background: z.string().optional(),
    ownBackground: z.boolean().optional(),
    speakerNotes: z.string(),
    notesPartName: z.string().optional(),
  })
  .strict());
export const pptxProjectionSchema = lazily(() => z
  .object({
    slides: z.array(pptxSlideProjectionSchema),
    nativeBinding: z
      .object({
        ...nativeBindingBase,
        format: z.enum(["pptx", "pptm", "potx", "potm", "ppsx", "ppsm", "ppam"]),
        /** Which reader this came from: one that knew less left things out without meaning them gone. */
        reading: z.number().int().positive().optional(),
        /** What a new slide of this deck starts with: the empty boxes of its title-and-text layout. */
        newSlide: z.object({ layoutPartName: z.string(), objects: z.array(presentationObjectProjectionSchema) }).strict().optional(),
        // Bound by the authenticated route, never by the format lens. These
        // two small values let the client resolve native picture parts without
        // duplicating package bytes into artifact content.
        sourceArtifactId: z.string().min(1).optional(),
        sourcePayloadHash: semanticDigestSchema.optional(),
        themeFonts: z
          .object({ heading: z.string().optional(), body: z.string().optional() })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict());
export type PptxSlideProjection = z.infer<typeof pptxSlideProjectionSchema>;
export type PptxProjection = z.infer<typeof pptxProjectionSchema>;

export const pptxImageAssetSchema = lazily(() => z.object({
  assetId: z.string().min(1).max(300),
  mediaType: z.enum(["image/png", "image/jpeg"]),
  sha256: semanticDigestSchema,
  name: z.string().max(500).optional(),
}).strict());
export type PptxImageAsset = z.infer<typeof pptxImageAssetSchema>;

const nativeParagraphsSchema = lazily(() => z.array(z.object({ runs: z.array(z.object({ text: z.string(), fontFamily: z.string().optional(), fontSizePt: z.number().positive().optional(), bold: z.boolean().optional(), italic: z.boolean().optional(), underline: z.boolean().optional(), strike: z.boolean().optional(), color: z.string().optional(), hyperlink: z.union([z.string(), z.object({ kind: z.literal("external"), url: z.string() }).strict(), z.object({ kind: z.literal("slide"), slideId: z.string() }).strict()]).optional() }).strict()), alignment: z.enum(["left", "center", "right", "justify"]).optional(), level: z.number().int().nonnegative().optional(), bullet: z.enum(["none", "bullet", "numbered"]).optional(), checked: z.boolean().optional() }).strict()));
const tableLineSchema = z.object({ from: z.number().int().nonnegative(), fresh: z.literal(true).optional() }).strict();

export const pptxOperationSchema = lazily(() => z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("insert-image"), slideId: z.string(), objectId: z.string().min(1).max(500), image: pptxImageAssetSchema, x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(), rotation: z.number(), altText: z.string().max(500).optional(), readingOrder: z.number().int().nonnegative().optional() }).strict(),
  z.object({ kind: z.literal("replace-image"), slideId: z.string(), shapeId: z.string(), image: pptxImageAssetSchema }).strict(),
  z.object({ kind: z.literal("set-transition"), slideId: z.string(), transition: pptxTransitionSchema }).strict(),
  z.object({ kind: z.literal("set-title"), slideId: z.string(), text: z.string() }).strict(),
  z.object({ kind: z.literal("set-text"), slideId: z.string(), paragraphIndex: z.number().int().nonnegative(), text: z.string(), shapeId: z.string().optional() }).strict(),
  z.object({ kind: z.literal("add-text-box"), slideId: z.string(), text: z.string(), hyperlink: z.union([
    z.string(),
    z.object({ kind: z.literal("external"), url: z.string() }).strict(),
    z.object({ kind: z.literal("slide"), slideId: z.string() }).strict(),
  ]).optional() }).strict(),
  z.object({ kind: z.literal("set-notes"), slideId: z.string(), text: z.string() }).strict(),
  z.object({ kind: z.literal("set-slide-hidden"), slideId: z.string(), hidden: z.boolean() }).strict(),
  z.object({ kind: z.literal("set-alt-text"), slideId: z.string(), shapeId: z.string(), text: z.string() }).strict(),
  z.object({ kind: z.literal("set-geometry"), slideId: z.string(), shapeId: z.string(), x: z.number(), y: z.number(), width: z.number(), height: z.number(), rotation: z.number(),
    // A line: which way it runs inside its box, or that it is level or plumb.
    course: z.object({ flipH: z.literal(true).optional(), flipV: z.literal(true).optional(), straight: z.enum(["horizontal", "vertical"]).optional() }).strict().optional() }).strict(),
  z.object({ kind: z.literal("format-rich-text"), slideId: z.string(), shapeId: z.string(), paragraphs: nativeParagraphsSchema }).strict(),
  z.object({ kind: z.literal("set-object-link"), slideId: z.string(), shapeId: z.string(), hyperlink: z.union([
    z.string(),
    z.object({ kind: z.literal("external"), url: z.string() }).strict(),
    z.object({ kind: z.literal("slide"), slideId: z.string() }).strict(),
  ]).nullable() }).strict(),
  z.object({ kind: z.literal("format-text"), slideId: z.string(), shapeId: z.string(), format: z.object({ fontFamily: z.string().nullable().optional(), fontSizePt: z.number().positive().nullable().optional(), bold: z.boolean().nullable().optional(), italic: z.boolean().nullable().optional(), underline: z.boolean().nullable().optional(), strike: z.boolean().nullable().optional(), color: z.string().nullable().optional(), align: z.enum(["left", "center", "right", "justify"]).nullable().optional(), lineHeight: z.number().positive().max(10).nullable().optional(), level: z.number().int().nonnegative().nullable().optional() }).strict() }).strict(),
  z.object({ kind: z.literal("set-shape-style"), slideId: z.string(), shapeId: z.string(), style: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ kind: z.literal("set-image-crop"), slideId: z.string(), shapeId: z.string(), crop: z.object({ left: z.number().min(0).max(100), top: z.number().min(0).max(100), right: z.number().min(0).max(100), bottom: z.number().min(0).max(100) }).strict() }).strict(),
  z.object({ kind: z.literal("set-table-cell-text"), slideId: z.string(), shapeId: z.string(), row: z.number().int().nonnegative(), column: z.number().int().nonnegative(), text: z.string(), paragraphs: nativeParagraphsSchema.optional() }).strict(),
  // The rows and columns a table has now, each from the one it was or made like the one it stands by.
  z.object({ kind: z.literal("arrange-table"), slideId: z.string(), shapeId: z.string(), rows: z.array(tableLineSchema).min(1), columns: z.array(tableLineSchema).min(1) }).strict(),
  z.object({ kind: z.literal("set-table-cell-format"), slideId: z.string(), shapeId: z.string(), row: z.number().int().nonnegative(), column: z.number().int().nonnegative(), format: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ kind: z.literal("set-chart"), slideId: z.string(), shapeId: z.string(), chartType: z.enum(["bar", "column", "line", "pie", "area"]).optional(), title: z.string().nullable().optional(), categories: z.array(z.string()), series: z.array(z.object({ id: z.string().optional(), name: z.string(), categories: z.array(z.string()), values: z.array(z.number()) }).strict()), showLegend: z.boolean().optional(), axisTitle: z.string().nullable().optional(), valueAxisTitle: z.string().nullable().optional(), sourceArtifactId: z.string().optional(), sourceChartId: z.string().optional(), sourceRevision: z.string().optional(), sourceKind: z.enum(["artifact", "sheets_range"]).optional(), sourceRange: z.string().optional(), sourceLive: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal("group-objects"), slideId: z.string(), groupId: z.string(), childShapeIds: z.array(z.string()).min(2), x: z.number(), y: z.number(), width: z.number(), height: z.number(), rotation: z.number(), readingOrder: z.number().int().nonnegative().optional() }).strict(),
  z.object({ kind: z.literal("set-object-state"), slideId: z.string(), shapeId: z.string(), hidden: z.boolean().optional(), locked: z.boolean().optional(), readingOrder: z.number().int().nonnegative().optional(), parentId: z.string().nullable().optional(), childIds: z.array(z.string()).optional() }).strict(),
  z.object({ kind: z.literal("remove-object"), slideId: z.string(), shapeId: z.string() }).strict(),
  // One of the page's own objects, drawn new or, with a shapeId, drawn again where it stood.
  z.object({ kind: z.literal("write-object"), slideId: z.string(), object: presentationObjectProjectionSchema, shapeId: z.string().optional(), title: z.boolean().optional() }).strict(),
  // A copy of something PowerPoint drew, with every part it needs.
  z.object({ kind: z.literal("copy-object"), slideId: z.string(), objectId: z.string().min(1).max(500), fromSlideId: z.string(), shapeId: z.string() }).strict(),
  // What the page says about an object that PowerPoint has no words for.
  z.object({ kind: z.literal("mark-object"), slideId: z.string(), shapeId: z.string(), object: presentationObjectProjectionSchema }).strict(),
  z.object({ kind: z.literal("order-objects"), slideId: z.string(), objectIds: z.array(z.string()) }).strict(),
  z.object({ kind: z.literal("set-background"), slideId: z.string(), color: z.string().max(100).nullable() }).strict(),
  z.object({ kind: z.literal("fit-image"), slideId: z.string(), shapeId: z.string(), fit: z.enum(["contain", "cover"]), focalX: z.number().optional(), focalY: z.number().optional(), mask: z.string().optional() }).strict(),
  z.object({ kind: z.literal("name-slide"), slideId: z.string(), title: z.string() }).strict(),
  z.object({ kind: z.literal("set-theme-fonts"), heading: z.string().optional(), body: z.string().optional() }).strict(),
  z.object({ kind: z.literal("duplicate-slide"), slideId: z.string(), newSlideId: z.string(), title: z.string().optional(), pageTitle: z.string().optional(), objectIds: z.record(z.string(), z.string()).optional() }).strict(),
  z.object({ kind: z.literal("add-slide"), slideId: z.string(), layoutPartName: z.string().optional(), title: z.string().optional(), text: z.array(z.string()).optional(), objects: z.array(presentationObjectProjectionSchema).optional(), blank: z.boolean().optional(), /** The layout's boxes to keep, each with the page's name for it. */ boxes: z.record(z.string(), z.string()).optional() }).strict(),
  z.object({ kind: z.literal("remove-slide"), slideId: z.string() }).strict(),
  z.object({ kind: z.literal("reorder-slides"), order: z.array(z.string()) }).strict(),
]));
export const PPTX_LENS_DELTA_KINDS = lazily(() => pptxOperationSchema.options.map(
  (operation) => operation.shape.kind.value,
), []);
export const pptxSemanticDeltaSchema = lazily(() => z.union([
  pptxOperationSchema,
  z.object({ kind: z.literal("ai-edit"), operations: z.array(pptxOperationSchema) }).strict(),
]));
export type PptxOperation = z.infer<typeof pptxOperationSchema>;
export type PptxSemanticDelta = z.infer<typeof pptxSemanticDeltaSchema>;

export const nativeEditorIntentSchema = lazily(() => z.discriminatedUnion("format", [
  z.object({ format: z.literal("docx"), operations: z.array(docxOperationSchema) }).strict(),
  z.object({ format: z.literal("xlsx"), operations: z.array(xlsxOperationSchema) }).strict(),
  z.object({ format: z.literal("pptx"), operations: z.array(pptxOperationSchema) }).strict(),
]));
export type NativeEditorIntent = z.infer<typeof nativeEditorIntentSchema>;
