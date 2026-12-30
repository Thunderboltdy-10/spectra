import { Document, WML_NAMESPACE } from "@ariadng/office/docx";
import { parseXml, serializeNode, XmlElement, XmlText } from "@ariadng/office/xml";
import { DOCUMENT_CHART_SIZE, placedChartSchema } from "./document-chart";
import { appendDocxChart } from "./docx-charts";
import { latexToEquation } from "./equation-interchange";
import { internalAnchor } from "./word-bookmarks";
import { PLAIN_DOCUMENT_STYLES, writeStyleCatalogue } from "./spectra-word-styles";
import { docxStyleCatalogueSchema, type DocxStyleCatalogue } from "./projection-contracts";
import type { FigurePicture } from "../widgets/figure-picture";
import { pageGeometry, type PageGeometry } from "./page-geometry";
import { appendNativeField, applyParagraphFormat, declareWordml2010, markCrossReferenceTargets, applyTableColumnWidths, docxLens, giveTableGrid, giveTableHeadings, resolveParagraphStyleId, type DocxProjection } from "./docx-lens";
import { TEXT_COLUMN_EMU, embedOmmlInJson, paragraphFormatForNode } from "../../../../shared/document-projection.mjs";
import { compactDocxProjectionForStorage, documentContentToProseMirrorJson, type DocumentJsonNode } from "./document-projection";
import { docxRichInlineSchema, type DocxParagraphFormat } from "./projection-contracts";
import { appendNoteReference, upsertNativeNote } from "./docx-academic";
import { appendCommentBoundary, appendRevision, upsertNativeComment } from "./docx-academic-review";
import { appendWordBibliography, appendWordCitation } from "./docx-citations";

const RELATIONSHIP_NAMESPACE =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HYPERLINK_RELATIONSHIP =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const W14_NAMESPACE = "http://schemas.microsoft.com/office/word/2010/wordml";
const WORD_HIGHLIGHTS = new Set([
  "yellow", "green", "cyan", "magenta", "blue", "red", "darkBlue", "darkCyan",
  "darkGreen", "darkMagenta", "darkRed", "darkYellow", "darkGray", "lightGray",
  "black", "white", "none",
]);

export type DocxAssetRequest = {
  assetId?: string;
  src?: string;
  mediaType?: string;
  altText?: string;
};

/**
 * Durable asset resolver seam. Native writers receive bytes from a server or
 * explicitly controlled test resolver; authenticated content URLs are never
 * written into a package.
 */
export type DocxAssetResolver = (
  request: DocxAssetRequest,
) => Promise<Uint8Array | DocxDrawnPicture | undefined>;

/** A picture that also has its drawing: Word shows the SVG, and the PNG where it can't. */
export type DocxDrawnPicture = { bytes: Uint8Array; svg?: string };

export type DocxFidelityNote = {
  scope: string;
  level: "exact" | "adapted" | "unsupported";
  message: string;
};

export type DocxConversionResult = {
  notes: DocxFidelityNote[];
};

export type DocxImportResult = {
  json: DocumentJsonNode;
  projection: DocxProjection;
  conversion: DocxConversionResult;
};

export type DocxPageSetup = {
  size?: string;
  orientation?: "portrait" | "landscape";
  margins?: string;
  columns?: number;
  header?: string;
  footer?: string;
  /** The page's exact numbers, over its presets. */
  page?: Partial<PageGeometry>;
  /** What the running head and foot say, with {PAGE} and {NUMPAGES} where the numbers stand. */
  chrome?: DocxChrome;
};

type DocxChrome = Partial<Record<"header" | "footer" | "firstHeader" | "firstFooter" | "evenHeader" | "evenFooter", string>>;

/** What each file being written had to leave out or change. */
const writtenNotes = new WeakMap<object, DocxFidelityNote[]>();
function noteOnce(document: Document, note: DocxFidelityNote) {
  const notes = writtenNotes.get(document);
  if (notes && !notes.some((kept) => kept.scope === note.scope && kept.message === note.message)) notes.push(note);
}

/** A note made in Spectra has no Word id yet: each export numbers them past any Word ever uses for its own. */
const noteIds = new WeakMap<object, number>();
function newNoteId(document: object) {
  const next = (noteIds.get(document) ?? 1000) + 1;
  noteIds.set(document, next);
  return String(next);
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function dataUrlBytes(value: string) {
  const match = /^data:([^;,]+)?;base64,([A-Za-z0-9+/=]+)$/u.exec(value.trim());
  if (!match) return undefined;
  const decode = globalThis.atob;
  if (typeof decode !== "function") return undefined;
  const binary = decode(match[2]!);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function dataUrl(mediaType: string, bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:${mediaType};base64,${globalThis.btoa(binary)}`;
}

function nativeImageToEditable(
  node: DocumentJsonNode,
  media: ReadonlyMap<string, string>,
) {
  if (node.type !== "nativeDocxImage") return node;
  const attrs = record(node.attrs);
  const src = typeof attrs.partName === "string" ? media.get(attrs.partName) : undefined;
  return {
    type: "image",
    attrs: {
      src: src ?? "",
      alt: typeof attrs.alt === "string" ? attrs.alt : "Word image",
      ...(typeof attrs.widthEmu === "number"
        ? { widthPercent: Math.round(Math.max(1, Math.min(100, (attrs.widthEmu / TEXT_COLUMN_EMU) * 100))) }
        : {}),
      ...(typeof attrs.widthEmu === "number" ? { widthEmu: attrs.widthEmu } : {}),
      ...(typeof attrs.heightEmu === "number" ? { heightEmu: attrs.heightEmu } : {}),
    },
  } satisfies DocumentJsonNode;
}

function replaceNativeImages(node: DocumentJsonNode, media: ReadonlyMap<string, string>): DocumentJsonNode {
  const converted = nativeImageToEditable(node, media);
  const next =
    converted !== node
      ? converted
      : {
          ...node,
          ...(node.content
            ? { content: node.content.map((child) => replaceNativeImages(child, media)) }
            : {}),
        };
  if (next.type !== "equation" && next.attrs?.nativeReadOnly === true) {
    const attrs = { ...(next.attrs ?? {}) };
    delete attrs.nativeReadOnly;
    return { ...next, attrs };
  }
  return next;
}

async function mediaForDocument(document: Document) {
  const media = new Map<string, string>();
  for (const image of document.images()) {
    const bytes = await image.data();
    const type = image.format === "jpeg" ? "image/jpeg" : "image/png";
    media.set(image.partName, dataUrl(type, bytes));
  }
  return media;
}

function unsupportedNativeMedia(document: Document) {
  return document.office.package.parts().flatMap((part) => {
    if (!part.name.toLowerCase().startsWith("/word/media/")) return [];
    if (part.contentType === "image/png" || part.contentType === "image/jpeg") return [];
    return [part.name];
  });
}

function withNativeImageSources(node: DocumentJsonNode, media: ReadonlyMap<string, string>): DocumentJsonNode {
  const attrs = record(node.attrs);
  const src = node.type === "nativeDocxImage" && typeof attrs.partName === "string" ? media.get(attrs.partName) : undefined;
  return {
    ...node,
    ...(src ? { attrs: { ...attrs, src } } : {}),
    ...(node.content ? { content: node.content.map((child) => withNativeImageSources(child, media)) } : {}),
  };
}

/**
 * A Word file as a Word-bound document shows it: the strict-native projection
 * as stored, with pictures inlined so it renders without the asset service.
 * For the fidelity lab and previews; never stored.
 */
export async function docxPreviewContent(payload: Uint8Array) {
  const opened = await docxLens.open(payload, "strict-native");
  const content = compactDocxProjectionForStorage(opened.projection) as Record<string, unknown>;
  const document = await Document.open(opened.preservedCarry.safePayload ?? payload);
  const media = await mediaForDocument(document);
  const tiptap = withNativeImageSources(
    embedOmmlInJson(documentContentToProseMirrorJson(content), opened.projection) as DocumentJsonNode,
    media,
  );
  return { ...content, tiptap };
}

/** The native DOCX importer used by component import and linked open readback. */
export async function importDocxPayload(payload: Uint8Array): Promise<DocxImportResult> {
  const opened = await docxLens.open(payload, "enhanced");
  const document = await Document.open(opened.preservedCarry.safePayload ?? payload);
  const media = await mediaForDocument(document);
  const json = replaceNativeImages(
    embedOmmlInJson(documentContentToProseMirrorJson({
      blocks: opened.projection.blocks,
      nativeBinding: opened.projection.nativeBinding,
    }), opened.projection),
    media,
  );
  const unsupported = unsupportedNativeMedia(document);
  return {
    json,
    projection: opened.projection,
    conversion: {
      notes: [
        {
          scope: "Word structure, runs, links, lists, tables, and supported media",
          level: "exact",
          message: "Converted through the shared native DOCX projection.",
        },
        ...(unsupported.length
          ? [
              {
                scope: "unsupported media",
                level: "unsupported" as const,
                message: `${unsupported.length} Word media part${unsupported.length === 1 ? "" : "s"} remain preserved in the source package but cannot be embedded by this writer: ${unsupported.join(", ")}.`,
              },
            ]
          : []),
      ],
    },
  };
}

function clearParagraph(paragraph: XmlElement) {
  const properties = paragraph.find(WML_NAMESPACE, "pPr");
  for (const child of [...paragraph.children])
    if (child !== properties) paragraph.removeChild(child);
}

const PAGE_FIELD = /(\{(?:PAGE|NUMPAGES|SECTIONPAGES)\})/u;

/** One line of a running head or foot: its words, tabs and page fields as Word counts them. */
function writeChromeLine(paragraph: XmlElement, line: string, [centre, right]: readonly [number, number]) {
  const prefix = paragraph.prefix;
  const word = (name: string, attributes: Record<string, string> = {}) => {
    const element = new XmlElement(name, prefix);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(`w:${key}`, value);
    return element;
  };
  const properties = word("pPr");
  if (line.includes("\t")) {
    const tabs = word("tabs");
    tabs.appendChild(word("tab", { val: "center", pos: String(centre) }));
    tabs.appendChild(word("tab", { val: "right", pos: String(right) }));
    properties.appendChild(tabs);
  }
  properties.appendChild(word("spacing", { before: "0", after: "0" }));
  paragraph.appendChild(properties);
  for (const part of line.split(PAGE_FIELD)) {
    if (!part) continue;
    if (PAGE_FIELD.test(part)) {
      const field = word("fldSimple", { instr: ` ${part.slice(1, -1)} ` });
      const run = word("r"), shown = word("t");
      shown.appendChild(new XmlText("1"));
      run.appendChild(shown);
      field.appendChild(run);
      paragraph.appendChild(field);
      continue;
    }
    const run = word("r");
    for (const chunk of part.split(/(\t)/u)) {
      if (!chunk) continue;
      if (chunk === "\t") { run.appendChild(word("tab")); continue; }
      const shown = word("t");
      shown.setAttribute("xml:space", "preserve");
      shown.appendChild(new XmlText(chunk));
      run.appendChild(shown);
    }
    paragraph.appendChild(run);
  }
}

/** The running head and foot, each page's own where the first or the even pages have one. */
async function setPageChrome(document: Document, setup: DocxPageSetup, page: PageGeometry) {
  const chrome = setup.chrome ?? {};
  const said: Array<["header" | "footer", "default" | "first" | "even", string | undefined]> = [
    ["header", "default", chrome.header ?? (setup.header?.trim() || undefined)],
    ["footer", "default", chrome.footer ?? (setup.footer?.trim() || undefined)],
    ["header", "first", chrome.firstHeader],
    ["footer", "first", chrome.firstFooter],
    ["header", "even", chrome.evenHeader],
    ["footer", "even", chrome.evenFooter],
  ];
  const across = page.width - page.left - page.right;
  for (const [kind, type, given] of said) {
    // A first or even page set apart from the rest shows nothing where its own is empty; Word needs that said too.
    if (given === undefined) continue;
    const before = new Set(document.office.package.parts().map((part) => part.name));
    if (kind === "header") document.setHeader("", { type });
    else document.setFooter("", { type });
    const part = document.office.package.parts().find((candidate) => !before.has(candidate.name) && new RegExp(`/word/${kind}\\d*\\.xml$`, "i").test(candidate.name));
    if (!part) continue;
    const { root } = await document.office.xml(part.name);
    for (const child of [...root.children]) root.removeChild(child);
    for (const line of given.split("\n")) {
      const paragraph = new XmlElement("p", root.prefix);
      root.appendChild(paragraph);
      writeChromeLine(paragraph, line, [Math.round(across / 2), across]);
    }
    document.office.markDirty(part.name);
  }
}

async function setPageSetup(document: Document, setup: DocxPageSetup | undefined) {
  if (!setup) return;
  const page = pageGeometry(setup);
  await setPageChrome(document, setup, page);
  const body = document.body();
  let section = body.find(WML_NAMESPACE, "sectPr");
  if (!section) {
    section = new XmlElement("sectPr", "w");
    body.appendChild(section);
  }
  // What follows the page's size and margins in Word's order: the columns, then the first page's own head.
  const laterThan = (names: readonly string[]) => section!.elements().find((child) => names.includes(child.localName)) ?? null;
  const pageSize = section.find(WML_NAMESPACE, "pgSz") ?? new XmlElement("pgSz", "w");
  pageSize.setAttributeNs(WML_NAMESPACE, "w", String(page.width));
  pageSize.setAttributeNs(WML_NAMESPACE, "h", String(page.height));
  if (!pageSize.parent) section.insertBefore(pageSize, laterThan(["pgMar", "cols", "titlePg", "docGrid"]));
  if (page.width > page.height) pageSize.setAttributeNs(WML_NAMESPACE, "orient", "landscape");
  else pageSize.removeAttributeNs(WML_NAMESPACE, "orient");
  const margin = section.find(WML_NAMESPACE, "pgMar") ?? new XmlElement("pgMar", "w");
  for (const side of ["top", "right", "bottom", "left", "header", "footer"] as const)
    margin.setAttributeNs(WML_NAMESPACE, side, String(page[side]));
  margin.setAttributeNs(WML_NAMESPACE, "gutter", "0");
  if (!margin.parent) section.insertBefore(margin, laterThan(["cols", "titlePg", "docGrid"]));
  const columns = Math.min(3, Math.max(1, Math.round(Number(setup.columns) || 1)));
  const cols = section.find(WML_NAMESPACE, "cols") ?? new XmlElement("cols", "w");
  if (columns === 1) cols.removeAttributeNs(WML_NAMESPACE, "num");
  else cols.setAttributeNs(WML_NAMESPACE, "num", String(columns));
  if (!cols.parent) section.insertBefore(cols, laterThan(["titlePg", "docGrid"]));
  document._markMainDirty();
}

function stableParaId(value: string) {
  let hash = 0x811c9dc5;
  for (const character of value) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  // Word's w14:paraId lexical value is constrained to an unsigned 31-bit
  // range; reserve the high bit while retaining an eight-digit identity.
  return ((hash >>> 0) & 0x7fffffff).toString(16).padStart(8, "0").toUpperCase();
}

/** An address Word can hold, or nothing: then the words stay and only the link goes. */
function safeHref(value: string): string | undefined {
  if (!/^(?:https?:|mailto:|tel:)/i.test(value) || /[\u0000-\u001f\u007f]/u.test(value)) return undefined;
  try {
    return new URL(value).href;
  } catch {
    return undefined;
  }
}

function relationshipForHref(document: Document, target: string) {
  const existing = document.office.mainPart.relationships().all().find(
    (relationship) =>
      relationship.type === HYPERLINK_RELATIONSHIP &&
      relationship.targetMode === "External" &&
      relationship.target === target,
  );
  return (
    existing ??
    document.office.mainPart.relationships().add({
      type: HYPERLINK_RELATIONSHIP,
      target,
      targetMode: "External",
    })
  ).id;
}

function safeHex(value: unknown) {
  if (typeof value !== "string") return undefined;
  const hex = value.replace(/^#/, "");
  return /^[0-9a-f]{6}$/iu.test(hex) ? hex.toUpperCase() : undefined;
}

// CT_RPr child order: Word rejects a run whose properties are out of sequence.
const RUN_ORDER = [
  "rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "color", "sz", "szCs", "highlight", "u", "shd",
  "vertAlign",
];

/** The editor's font size ("18pt", "24px", "1.5em") in points. */
function fontSizePoints(value: unknown) {
  if (typeof value === "number" && value > 0) return value;
  if (typeof value !== "string") return undefined;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*(pt|px|em|rem)?$/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = (match[2] ?? "pt").toLowerCase();
  const points = unit === "px" ? amount * 0.75 : unit === "em" || unit === "rem" ? amount * 11 : amount;
  return points > 0 && points <= 1638 ? Math.round(points * 2) / 2 : undefined;
}

function orderedRunChild(parent: XmlElement, name: string) {
  const existing = parent.find(WML_NAMESPACE, name);
  if (existing) return existing;
  const element = new XmlElement(name, "w");
  const rank = RUN_ORDER.indexOf(name);
  const before = parent.elements().find((child) => {
    const childRank = RUN_ORDER.indexOf(child.localName);
    return childRank >= 0 && childRank > rank;
  });
  parent.insertBefore(element, before ?? null);
  return element;
}

function writeRunFormat(run: XmlElement, format: Record<string, unknown>) {
  const properties = new XmlElement("rPr", "w");
  run.insertBefore(properties, run.children[0] ?? null);
  const toggle = (name: string, key: string) => {
    if (format[key] !== true) return;
    orderedRunChild(properties, name);
  };
  toggle("b", "bold");
  toggle("i", "italic");
  toggle("strike", "strike");
  toggle("caps", "allCaps");
  toggle("smallCaps", "smallCaps");
  if (format.verticalAlign === "superscript" || format.verticalAlign === "subscript")
    orderedRunChild(properties, "vertAlign").setAttribute("w:val", format.verticalAlign);
  if (format.underline === true) orderedRunChild(properties, "u").setAttribute("w:val", "single");
  if (typeof format.fontFamily === "string") {
    const family = format.fontFamily.split(",")[0]!.trim().replace(/["']/g, "");
    if (!family) throw new Error("A Word run requires a concrete font family.");
    const fonts = orderedRunChild(properties, "rFonts");
    for (const slot of ["ascii", "hAnsi", "eastAsia", "cs"]) fonts.setAttribute(`w:${slot}`, family);
  }
  const size = fontSizePoints(format.fontSizePoints ?? format.fontSize);
  if (size) {
    const halfPoints = String(Math.round(size * 2));
    orderedRunChild(properties, "sz").setAttribute("w:val", halfPoints);
    orderedRunChild(properties, "szCs").setAttribute("w:val", halfPoints);
  }
  const color = safeHex(format.color);
  if (color) orderedRunChild(properties, "color").setAttribute("w:val", color);
  const shading = safeHex(format.shading);
  if (shading) orderedRunChild(properties, "shd").setAttribute("w:fill", shading);
  if (typeof format.highlight === "string" && WORD_HIGHLIGHTS.has(format.highlight))
    orderedRunChild(properties, "highlight").setAttribute("w:val", format.highlight);
  if (!properties.elements().length) run.removeChild(properties);
}

function appendTextRun(
  document: Document,
  paragraph: XmlElement,
  text: string,
  marks: readonly { type: string; attrs?: Record<string, unknown> }[] = [],
) {
  const run = new XmlElement("r", "w");
  const mark = (type: string) => marks.find((candidate) => candidate.type === type);
  const style = record(mark("textStyle")?.attrs);
  const highlight = record(mark("highlight")?.attrs).color;
  const code = Boolean(mark("code"));
  writeRunFormat(run, {
    ...(mark("bold") ? { bold: true } : {}),
    ...(mark("italic") ? { italic: true } : {}),
    ...(mark("underline") ? { underline: true } : {}),
    ...(mark("strike") ? { strike: true } : {}),
    ...(mark("superscript") ? { verticalAlign: "superscript" } : mark("subscript") ? { verticalAlign: "subscript" } : {}),
    ...(mark("smallCaps") ? { smallCaps: true } : {}),
    ...(mark("allCaps") ? { allCaps: true } : {}),
    // Inline code reads as code in Word too: a monospace face on a light ground.
    ...(code ? { fontFamily: "Consolas", shading: "F2F2F2" } : {}),
    ...style,
    ...(typeof highlight === "string" && WORD_HIGHLIGHTS.has(highlight)
      ? { highlight }
      : safeHex(highlight)
        ? { shading: safeHex(highlight) }
        : {}),
  });
  for (const chunk of text.split(/([\t\n])/u)) {
    if (!chunk) continue;
    if (chunk === "\t") {
      run.appendChild(new XmlElement("tab", "w"));
      continue;
    }
    if (chunk === "\n") {
      run.appendChild(new XmlElement("br", "w"));
      continue;
    }
    const textElement = new XmlElement("t", "w");
    if (/^\s|\s$/u.test(chunk)) textElement.setAttribute("xml:space", "preserve");
    textElement.appendChild(new XmlText(chunk));
    run.appendChild(textElement);
  }
  const href = record(mark("link")?.attrs).href;
  if (typeof href === "string" && href) {
    const link = new XmlElement("hyperlink", "w");
    const anchor = internalAnchor(href);
    const target = anchor ? undefined : safeHref(href);
    if (!anchor && !target) {
      noteOnce(document, { scope: "link", level: "adapted", message: "A link that leads nowhere Word can open is kept as its words." });
      paragraph.appendChild(run);
      return;
    }
    if (anchor) {
      link.setAttribute("w:anchor", anchor);
      link.setAttribute("w:history", "1");
    } else link.setAttributeNs(RELATIONSHIP_NAMESPACE, "id", relationshipForHref(document, target!));
    link.appendChild(run);
    paragraph.appendChild(link);
  } else paragraph.appendChild(run);
}

function equationRootForDisplay(value: string, display?: "inline" | "block") {
  const root = parseXml(value).root;
  if (
    root.namespaceUri() !==
    "http://schemas.openxmlformats.org/officeDocument/2006/math"
  )
    throw new Error("The retained equation is not valid OMML.");
  if (!display) return root;
  if (display === "inline") {
    if (root.localName === "oMath") return root;
    const inline = root.find("http://schemas.openxmlformats.org/officeDocument/2006/math", "oMath");
    if (!inline) throw new Error("The display equation has no native oMath body.");
    return inline.clone();
  }
  if (root.localName === "oMathPara") return root;
  return parseXml(
    `<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">${serializeNode(root)}</m:oMathPara>`,
  ).root;
}

function appendNativeOmml(paragraph: XmlElement, value: string, display?: "inline" | "block") {
  paragraph.appendChild(equationRootForDisplay(value, display));
}

function appendEquation(
  document: Document,
  paragraph: XmlElement,
  latex: string,
  display: "inline" | "block",
  ommlXml?: string,
  ommlSourceLatex?: string,
) {
  // A retained subtree is authoritative only for the exact source it
  // represented on open. If the editor changed LaTeX, regenerate semantic
  // OMML instead of accidentally exporting the old native equation.
  if (ommlXml && ommlSourceLatex !== undefined && ommlSourceLatex === latex) {
    // An unchanged retained subtree is authoritative byte-for-byte. Display
    // changes are handled by the linked lens operation, not by copy export.
    appendNativeOmml(paragraph, ommlXml);
    return;
  }
  const interchange = latexToEquation(latex, display);
  if (!interchange.supported) {
    // One that Word's equations can't say is kept as it was written, never lost.
    noteOnce(document, { scope: "equation", level: "adapted", message: "An equation Word can't set is kept as it was typed." });
    appendTextRun(document, paragraph, latex, [{ type: "textStyle", attrs: { fontFamily: "Cambria Math" } }]);
    return;
  }
  appendNativeOmml(paragraph, interchange.xml, display);
}

async function appendInlineContent(
  document: Document,
  paragraph: XmlElement,
  content: readonly DocumentJsonNode[],
  resolver: DocxAssetResolver | undefined,
) {
  for (const node of content) {
    if (["wordRevision", "wordCommentBoundary", "spectraCitation", "wordField"].includes(node.type ?? "") && node.attrs?.native) {
      const item = docxRichInlineSchema.parse(node.attrs.native);
      if (item.kind === "revision") appendRevision(paragraph, item, undefined, document);
      if (item.kind === "commentBoundary") { if (item.comment) await upsertNativeComment(document, item.commentId, item.comment); appendCommentBoundary(paragraph, item.commentId, item.boundary); }
      if (item.kind === "citation") await appendWordCitation(document, paragraph, item);
      if (item.kind === "bibliography") await appendWordBibliography(document, paragraph, item);
      if (item.kind === "field") appendNativeField(document, paragraph, item);
      continue;
    }
    if (node.type === "footnote" || node.type === "endnote") {
      const item = docxRichInlineSchema.parse({ kind: "noteRef", noteType: node.type, noteId: node.attrs?.nativeNoteId ?? newNoteId(document), text: node.attrs?.text ?? "", ...(node.attrs?.noteContent ? { content: node.attrs.noteContent } : {}) });
      if (item.kind === "noteRef") { await upsertNativeNote(document, item); appendNoteReference(document, paragraph, item.noteType, item.noteId); }
      continue;
    }
    if (node.type === "text" && node.text) appendTextRun(document, paragraph, node.text, node.marks);
    else if (node.type === "hardBreak") {
      const run = new XmlElement("r", "w");
      run.appendChild(new XmlElement("br", "w"));
      paragraph.appendChild(run);
    }
    else if (node.type === "inlineEquation") {
      const attrs = record(node.attrs);
      appendEquation(
        document,
        paragraph,
        String(attrs.latex ?? ""),
        attrs.display === "block" ? "block" : "inline",
        typeof attrs.ommlXml === "string" && attrs.ommlXml ? attrs.ommlXml : undefined,
        typeof attrs.ommlSourceLatex === "string" ? attrs.ommlSourceLatex : undefined,
      );
    } else if (node.type === "image") {
      await appendImageInline(document, paragraph, node, resolver);
    } else if (node.content)
      await appendInlineContent(document, paragraph, node.content, resolver);
  }
}

async function appendParagraph(
  document: Document,
  node: DocumentJsonNode,
  style: string | undefined,
  resolver: DocxAssetResolver | undefined,
  look?: Partial<DocxParagraphFormat>,
) {
  // A fresh package defines only Normal; the heading style is added on first use.
  const styleId = style ? await resolveParagraphStyleId(document, style) : undefined;
  const paragraph = document.addParagraph("", styleId ? { style: styleId } : {});
  const blockId = record(node.attrs).blockId;
  paragraph.element.setAttributeNs(
    W14_NAMESPACE,
    "paraId",
    stableParaId(typeof blockId === "string" ? blockId : crypto.randomUUID()),
  );
  clearParagraph(paragraph.element);
  await appendInlineContent(document, paragraph.element, node.content ?? [], resolver);
  applyNodeParagraphFormat(document, paragraph, node);
  if (look) applyParagraphFormat(document, paragraph, look as DocxParagraphFormat);
  return paragraph;
}

/** How a quote, code block or callout looks in Word: the same as the Word sync writes it. */
const QUOTE_LOOK = { indentLevel: 1, border: "left" } as const;
const CODE_LOOK = { shading: "F2F2F2" } as const;
const CALLOUT_LOOK = { border: "all", shading: "EEF3FB" } as const;
const DIVIDER_LOOK = { border: "bottom" } as const;

function monospace(node: DocumentJsonNode): DocumentJsonNode {
  if (node.type === "text")
    return { ...node, marks: [...(node.marks ?? []), { type: "textStyle", attrs: { fontFamily: "Consolas" } }] };
  return node.content ? { ...node, content: node.content.map(monospace) } : node;
}

type CellPlacement = { row: number; column: number; colspan: number; rowspan: number; cell: DocumentJsonNode };

/** Where each editor cell sits on the table's grid, after the cells merged into rows above. */
function tableGrid(rows: readonly DocumentJsonNode[]) {
  const taken = new Set<string>();
  const placements: CellPlacement[] = [];
  let columns = 1;
  rows.forEach((row, rowIndex) => {
    let column = 0;
    for (const cell of row.content ?? []) {
      while (taken.has(`${rowIndex}:${column}`)) column += 1;
      const colspan = Math.max(1, Math.min(63, Math.round(Number(cell.attrs?.colspan) || 1)));
      const rowspan = Math.max(1, Math.min(rows.length - rowIndex, Math.round(Number(cell.attrs?.rowspan) || 1)));
      for (let r = rowIndex; r < rowIndex + rowspan; r += 1)
        for (let c = column; c < column + colspan; c += 1) taken.add(`${r}:${c}`);
      placements.push({ row: rowIndex, column, colspan, rowspan, cell });
      column += colspan;
      columns = Math.max(columns, column);
    }
  });
  for (const key of taken) columns = Math.max(columns, Number(key.split(":")[1]) + 1);
  return { placements, columns };
}

/** Word's merges: `gridSpan` across columns, `vMerge` down rows; the covered cells go. */
function mergeTableCells(table: XmlElement, placements: readonly CellPlacement[]) {
  const rows = table.elements().filter((child) => child.localName === "tr");
  const cells = rows.map((row) => row.elements().filter((child) => child.localName === "tc"));
  const covered = new Set<XmlElement>();
  const mark = (cell: XmlElement | undefined, colspan: number, vMerge: "restart" | "continue" | null) => {
    if (!cell || (colspan === 1 && !vMerge)) return;
    let properties = cell.find(WML_NAMESPACE, "tcPr");
    if (!properties) {
      properties = new XmlElement("tcPr", cell.prefix);
      cell.insertBefore(properties, cell.children[0] ?? null);
    }
    const after = properties.elements().find((child) => !["cnfStyle", "tcW"].includes(child.localName)) ?? null;
    if (colspan > 1) {
      const span = new XmlElement("gridSpan", cell.prefix);
      span.setAttribute("w:val", String(colspan));
      properties.insertBefore(span, after);
    }
    if (vMerge) {
      const merge = new XmlElement("vMerge", cell.prefix);
      if (vMerge === "restart") merge.setAttribute("w:val", "restart");
      properties.insertBefore(merge, after);
    }
  };
  for (const { row, column, colspan, rowspan } of placements) {
    if (colspan === 1 && rowspan === 1) continue;
    for (let r = row; r < row + rowspan; r += 1) {
      mark(cells[r]?.[column], colspan, rowspan > 1 ? (r === row ? "restart" : "continue") : null);
      for (let c = column + 1; c < column + colspan; c += 1) {
        const cell = cells[r]?.[c];
        if (cell) covered.add(cell);
      }
    }
  }
  for (const cell of covered) cell.parent?.removeChild(cell);
}

/** What stands in a cell, line by line, joined by Word's line breaks so its text stays apart. */
function cellInline(cell: DocumentJsonNode) {
  const lines = (node: DocumentJsonNode, depth = 0): DocumentJsonNode[][] => {
    if (node.type === "bulletList" || node.type === "orderedList" || node.type === "taskList")
      return (node.content ?? []).flatMap((item, index) => {
        const mark = node.type === "orderedList" ? `${(Number(node.attrs?.start) || 1) + index}. ` : node.type === "taskList" ? (item.attrs?.checked === true ? "☒ " : "☐ ") : "• ";
        return (item.content ?? []).flatMap((child) => lines(child, depth + 1)).map((line, at) => (at ? line : [{ type: "text", text: `${"   ".repeat(depth)}${mark}` } as DocumentJsonNode, ...line]));
      });
    if (node.type === "blockquote" || node.type === "callout") return (node.content ?? []).flatMap((child) => lines(child, depth));
    if (node.type === "equation") return [[{ type: "inlineEquation", attrs: { ...node.attrs, display: "inline" } }]];
    if (node.type === "codeBlock") return [monospace(node).content ?? []];
    if (node.type === "image" || !node.content) return [node.type === "paragraph" || node.type === "heading" ? [] : [node]];
    return [node.content];
  };
  return (cell.content ?? []).flatMap((child) => lines(child)).flatMap((line, index) => [...(index ? [{ type: "hardBreak" } as DocumentJsonNode] : []), ...line]);
}

function writeCopyTableShape(document: Document, table: XmlElement, node: DocumentJsonNode) {
  const properties = table.find(WML_NAMESPACE, "tblPr");
  // The lines the table was given, in their colour, are its own over its style's.
  if (properties) {
    const previous = properties.find(WML_NAMESPACE, "tblBorders");
    if (previous) properties.removeChild(previous);
    const lines = ["grid", "horizontal", "outer", "none"].includes(String(node.attrs?.lines))
      ? String(node.attrs!.lines)
      : node.attrs?.borderless ? "none" : "grid";
    const drawn: Record<string, readonly string[]> = {
      grid: ["top", "left", "bottom", "right", "insideH", "insideV"],
      horizontal: ["top", "bottom", "insideH"],
      outer: ["top", "left", "bottom", "right"],
      none: [],
    };
    const colour = typeof node.attrs?.lineColor === "string" && /^#[0-9a-f]{6}$/i.test(node.attrs.lineColor)
      ? node.attrs.lineColor.slice(1).toUpperCase()
      : "auto";
    const borders = parseXml(
      `<w:tblBorders xmlns:w="${WML_NAMESPACE}">` +
        ["top", "left", "bottom", "right", "insideH", "insideV"]
          .map((side) => drawn[lines]!.includes(side)
            ? `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${colour}"/>`
            : `<w:${side} w:val="nil"/>`)
          .join("") +
        "</w:tblBorders>",
    ).root;
    const later = properties.elements().find((child) =>
      ["shd", "tblLayout", "tblCellMar", "tblLook", "tblCaption", "tblDescription"].includes(child.localName));
    properties.insertBefore(borders, later ?? null);
  }
  const firstRow = node.content?.[0];
  if (firstRow?.content?.length && firstRow.content.every((cell) => cell.type === "tableHeader")) giveTableHeadings(document, table, true);
  // `colwidth` holds one width per column a cell spans.
  const widths = (firstRow?.content ?? []).flatMap((cell) => {
    const span = Math.max(1, Math.round(Number(cell.attrs?.colspan) || 1));
    const given = Array.isArray(cell.attrs?.colwidth) ? cell.attrs.colwidth : [];
    return Array.from({ length: span }, (_, index) => {
      const width = Number(given[index]);
      return Number.isFinite(width) && width > 0 ? width : null;
    });
  });
  if (widths.some((width) => width !== null)) applyTableColumnWidths(document, table, widths);
  closeUpCells(table);
}

const AFTER_SPACING = ["ind", "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc", "textDirection", "textAlignment", "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange"];

/** Single lines and no space after, said on each cell as its table's style says it: LibreOffice forgets the style's once its first row is bold. */
function closeUpCells(table: XmlElement) {
  for (const row of table.findAll(WML_NAMESPACE, "tr"))
    for (const cell of row.findAll(WML_NAMESPACE, "tc"))
      for (const paragraph of cell.findAll(WML_NAMESPACE, "p")) {
        let properties = paragraph.find(WML_NAMESPACE, "pPr");
        if (!properties) paragraph.insertBefore((properties = new XmlElement("pPr", paragraph.prefix)), paragraph.children[0] ?? null);
        if (properties.find(WML_NAMESPACE, "spacing")) continue;
        const spacing = new XmlElement("spacing", paragraph.prefix);
        properties.insertBefore(spacing, properties.elements().find((child) => AFTER_SPACING.includes(child.localName)) ?? null);
        for (const [name, value] of [["after", "0"], ["line", "240"], ["lineRule", "auto"]] as const) spacing.setAttributeNs(WML_NAMESPACE, name, value);
      }
}

/** Alignment, spacing and indents the editor shows, written as Word's `w:pPr`. */
function applyNodeParagraphFormat(
  document: Document,
  paragraph: ReturnType<Document["addParagraph"]>,
  node: DocumentJsonNode | undefined,
) {
  const format = node ? (paragraphFormatForNode(node) as DocxParagraphFormat | undefined) : undefined;
  if (format) applyParagraphFormat(document, paragraph, format);
}

let copyColumnEmu = TEXT_COLUMN_EMU;
/** What the two sides of a callout's box take from what stands in it. */
const BOX_ROOM_EMU = 200_000;
const EMU_PER_PIXEL = 9_525;
/** A tall figure stops short of a page, so its name still fits under it. */
const MOST_FIGURE_HEIGHT_EMU = 6_400_000;

async function appendImage(document: Document, node: DocumentJsonNode, resolver: DocxAssetResolver | undefined) {
  const attrs = record(node.attrs);
  const bytes =
    typeof attrs.src === "string" ? dataUrlBytes(attrs.src) : undefined;
  const resolved =
    bytes ??
    (resolver
      ? await resolver({
          assetId: typeof attrs.assetId === "string" ? attrs.assetId : undefined,
          src: typeof attrs.src === "string" ? attrs.src : undefined,
          mediaType: typeof attrs.mediaType === "string" ? attrs.mediaType : undefined,
          altText: typeof attrs.alt === "string" ? attrs.alt : undefined,
        })
      : undefined);
  if (!resolved) throw new Error("Image bytes are unavailable to the durable DOCX asset resolver.");
  const picture: DocxDrawnPicture = resolved instanceof Uint8Array ? { bytes: resolved } : resolved;
  const widthPercent = Number(attrs.widthPercent);
  const widthEmu = Number(attrs.widthEmu);
  const heightEmu = Number(attrs.heightEmu);
  const hasEmuSize = Number.isSafeInteger(widthEmu) && widthEmu > 0;
  const image = document.addImage(picture.bytes, {
    altText: typeof attrs.alt === "string" ? attrs.alt : "",
    ...(hasEmuSize
      ? {
          widthEmu,
          ...(Number.isSafeInteger(heightEmu) && heightEmu > 0 ? { heightEmu } : {}),
        }
      : Number.isFinite(widthPercent) && widthPercent > 0
      ? { widthEmu: Math.round((copyColumnEmu * Math.min(100, widthPercent)) / 100) }
      : {}),
  });
  if (picture.svg) addDrawing(document, picture.svg);
  return image;
}

const descendantsOf = (element: XmlElement): XmlElement[] => element.elements().flatMap((child) => [child, ...descendantsOf(child)]);

/** Puts the drawing of the picture just added beside it, the way Word itself keeps an SVG with its PNG. */
function addDrawing(document: Document, svg: string) {
  const added = [...document.body().elements()].reverse().find((element) => element.localName === "p");
  const blip = added && descendantsOf(added).find((element) => element.localName === "blip");
  if (!blip) return;
  const names = new Set(document.office.package.parts().map((part) => part.name.toLowerCase()));
  let index = 1;
  while (names.has(`/word/media/drawing${index}.svg`)) index += 1;
  document.office.package.addPart(`/word/media/drawing${index}.svg`, "image/svg+xml", new TextEncoder().encode(svg));
  const relation = document.office.mainPart.relationships().add({ type: `${RELATIONSHIP_NAMESPACE}/image`, target: `media/drawing${index}.svg` });
  blip.appendChild(parseXml(
    `<a:extLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" xmlns:r="${RELATIONSHIP_NAMESPACE}" r:embed="${relation.id}"/></a:ext></a:extLst>`,
  ).root);
}

/** Word does not shrink a picture to its column, so a large one is scaled here. */
function fitDrawingToColumn(run: XmlElement) {
  const sizes = descendantsOf(run).filter((element) => element.localName === "extent" || element.localName === "ext");
  const outer = sizes.find((element) => element.localName === "extent");
  const width = Number(outer?.getAttribute("cx"));
  if (!outer || !Number.isFinite(width) || width <= copyColumnEmu) return;
  const scale = copyColumnEmu / width;
  for (const size of sizes) {
    const cx = Number(size.getAttribute("cx"));
    const cy = Number(size.getAttribute("cy"));
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
    size.setAttribute("cx", String(Math.round(cx * scale)));
    size.setAttribute("cy", String(Math.round(cy * scale)));
  }
}

async function appendImageInline(
  document: Document,
  paragraph: XmlElement,
  node: DocumentJsonNode,
  resolver: DocxAssetResolver | undefined,
) {
  await appendImage(document, node, resolver);
  const carrier = [...document.body().elements()]
    .reverse()
    .find(
      (candidate) =>
        candidate.localName === "p" &&
        candidate !== paragraph &&
        candidate.elements().some((child) => child.localName === "r"),
    );
  const run = carrier?.elements().find((child) => child.localName === "r");
  if (!carrier || !run) throw new Error("The inline Word image drawing was not created.");
  carrier.removeChild(run);
  fitDrawingToColumn(run);
  paragraph.appendChild(run);
  if (!carrier.elements().length) document.body().removeChild(carrier);
}

/** The writable width of the copy's page, the width image percentages refer to. */
function textColumnEmu(setup: DocxPageSetup | undefined) {
  // With no page controls the package keeps the library's Letter page.
  const page = pageGeometry(setup ?? { size: "letter" });
  const columns = Math.min(3, Math.max(1, Math.round(Number(setup?.columns) || 1)));
  const gap = 720 * (columns - 1);
  return Math.round(((page.width - page.left - page.right - gap) / columns) * 635);
}

type ListSource = {
  /** The item's words, or what else stands in it: a picture, a table, a checklist. */
  node: DocumentJsonNode;
  level: number;
  ordered: boolean;
  start: number;
  /** Whether it starts an item, and so has its bullet or number. */
  marked: boolean;
};

function listItemParts(list: DocumentJsonNode, level: number): ListSource[] {
  const ordered = list.type === "orderedList";
  const start = ordered ? Math.max(0, Math.round(Number(list.attrs?.start) || 1)) : 1;
  return (list.content ?? []).flatMap((item) => {
    // An item that opens with a picture or a table still has its bullet.
    const words = (node: DocumentJsonNode | undefined) => node?.type === "paragraph" || node?.type === "heading";
    const children = words(item.content?.[0]) ? item.content! : [{ type: "paragraph" } as DocumentJsonNode, ...(item.content ?? [])];
    return children.flatMap((child, index) =>
      child.type === "bulletList" || child.type === "orderedList"
        ? listItemParts(child, Math.min(8, level + 1))
        : [{ node: child, level, ordered, start, marked: index === 0 }],
    );
  });
}

/** What a writer adds to the end of the document, moved to stand before `place`. */
async function writeBefore(document: Document, place: XmlElement, write: () => Promise<void>) {
  const body = document.body();
  const before = new Set(body.elements());
  await write();
  for (const added of body.elements().filter((element) => !before.has(element))) {
    body.removeChild(added);
    body.insertBefore(added, place);
  }
}

/**
 * One numbering definition holds a whole nested list, so a level whose kind
 * differs from the outer list (bullets inside a numbered list) is reshaped, and
 * a numbered list starting above 1 says so with `w:start`.
 */
function shapeListLevels(document: Document, first: XmlElement | undefined, sources: readonly ListSource[], outerOrdered: boolean) {
  const numId = first?.find(WML_NAMESPACE, "pPr")?.find(WML_NAMESPACE, "numPr")?.find(WML_NAMESPACE, "numId")?.getAttributeNs(WML_NAMESPACE, "val");
  const numbering = document._internal().numbering();
  const root = numbering?.doc.root;
  if (!numId || !numbering || !root) return;
  const num = root.findAll(WML_NAMESPACE, "num").find((entry) => entry.getAttributeNs(WML_NAMESPACE, "numId") === numId);
  const abstractId = num?.find(WML_NAMESPACE, "abstractNumId")?.getAttributeNs(WML_NAMESPACE, "val");
  const abstract = root.findAll(WML_NAMESPACE, "abstractNum").find((entry) => entry.getAttributeNs(WML_NAMESPACE, "abstractNumId") === abstractId);
  if (!abstract) return;
  const shaped = new Set<number>();
  let dirty = false;
  for (const { level, ordered, start } of sources) {
    if (shaped.has(level)) continue;
    shaped.add(level);
    const lvl = abstract.findAll(WML_NAMESPACE, "lvl").find((entry) => entry.getAttributeNs(WML_NAMESPACE, "ilvl") === String(level));
    if (!lvl) continue;
    if (ordered !== outerOrdered) {
      lvl.find(WML_NAMESPACE, "numFmt")?.setAttributeNs(WML_NAMESPACE, "val", ordered ? (["decimal", "lowerLetter", "lowerRoman"][level % 3] ?? "decimal") : "bullet");
      lvl.find(WML_NAMESPACE, "lvlText")?.setAttributeNs(WML_NAMESPACE, "val", ordered ? `%${level + 1}.` : "•");
      // A bullet level's symbol font would turn digits into glyphs.
      const runFormat = lvl.find(WML_NAMESPACE, "rPr");
      if (ordered && runFormat) lvl.removeChild(runFormat);
      dirty = true;
    }
    if (ordered && start !== 1) {
      lvl.find(WML_NAMESPACE, "start")?.setAttributeNs(WML_NAMESPACE, "val", String(start));
      dirty = true;
    }
  }
  if (dirty) document._internal().markDirty(numbering);
}

/**
 * Shared new-package/copy writer. Linked writes use the same semantic
 * operations through `docxLens`; this function is the new-artifact branch of
 * the adapter and never receives permission to replace a retained payload.
 */
/** Says the file is for the Word people have now. One that says nothing opens in "Compatibility Mode", laid out as in 2007. */
function writeForCurrentWord(document: Document) {
  const settings = document._internal().ensureSettings();
  if (settings.doc.root.find(WML_NAMESPACE, "compat")) return;
  // Only what comes after it in Word's order may follow it.
  const later = settings.doc.root.elements().find((child) =>
    ["docVars", "rsids", "mathPr", "attachedSchema", "themeFontLang", "clrSchemeMapping", "shapeDefaults", "decimalSymbol", "listSeparator"].includes(child.localName));
  settings.doc.root.insertBefore(parseXml(
    `<w:compat xmlns:w="${WML_NAMESPACE}"><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>`,
  ).root, later ?? null);
  document._internal().markDirty(settings);
}

/** What a document says of its own look: its paper, margins, header and footer, and its styles. Every Word copy of it is given this. */
export function documentCopyLook(value: unknown): { pageSetup: DocxPageSetup; styles?: DocxStyleCatalogue } {
  const content = record(value);
  const styles = docxStyleCatalogueSchema.safeParse(content.styles);
  const stored = record(content.pageSetup);
  return {
    pageSetup: {
      ...(typeof stored.size === "string" ? { size: stored.size } : {}),
      ...(stored.orientation === "landscape" ? { orientation: "landscape" as const } : {}),
      ...(typeof stored.margins === "string" ? { margins: stored.margins } : {}),
      ...(Number(stored.columns) > 0 ? { columns: Math.min(3, Number(stored.columns)) } : {}),
      ...(typeof stored.header === "string" ? { header: stored.header } : {}),
      ...(typeof stored.footer === "string" ? { footer: stored.footer } : {}),
      ...(Object.keys(record(stored.page)).length ? { page: record(stored.page) as Partial<PageGeometry> } : {}),
      ...(Object.keys(record(stored.chrome)).length ? { chrome: Object.fromEntries(Object.entries(record(stored.chrome)).filter(([, said]) => typeof said === "string")) as DocxChrome } : {}),
    },
    ...(styles.success ? { styles: styles.data } : {}),
  };
}

export async function exportDocxCopy(
  json: DocumentJsonNode,
  options: {
    resolveAsset?: DocxAssetResolver;
    /** Draws a figure as a picture. A browser has its own; a server gives one. */
    drawFigure?: (html: string) => Promise<FigurePicture>;
    pageSetup?: DocxPageSetup;
    styles?: DocxStyleCatalogue;
  } = {},
) {
  const drawFigure = options.drawFigure ?? (typeof window === "undefined" ? undefined : (await import("../widgets/figure-picture")).drawFigure);
  const document = Document.create();
  await setPageSetup(document, options.pageSetup);
  // The document's own look becomes real Word styles, so Word lists Title,
  // Heading 1 and Caption in its gallery and the text keeps its typeface.
  const catalogue = options.styles;
  const writtenStyles = (await writeStyleCatalogue(document, catalogue ?? PLAIN_DOCUMENT_STYLES)) ?? new Set<string>();
  const styleIdFor = (id: unknown) =>
    typeof id !== "string" || !id ? undefined : id === catalogue?.defaultStyleId ? undefined : writtenStyles.has(id) ? id : undefined;
  const quoteStyle = catalogue
    ? Object.entries(catalogue.paragraph).find(([id, style]) => style.role === "quote" && writtenStyles.has(id))?.[0]
    : undefined;
  copyColumnEmu = textColumnEmu(options.pageSetup);
  const notes: DocxFidelityNote[] = [];
  writtenNotes.set(document, notes);
  type Look = Partial<DocxParagraphFormat>;
  const headingStyle = (node: DocumentJsonNode) => `Heading${Math.min(6, Math.max(1, Number(record(node.attrs).level) || 2))}`;
  /** One block, and all it holds. `look` is that of the quote or callout it stands in; `next` the block after it. */
  const writeBlock = async (node: DocumentJsonNode, next?: DocumentJsonNode, look?: Look, quoted?: string): Promise<void> => {
    try {
      if (node.type === "table") {
        const rows = node.content ?? [];
        const { placements, columns } = tableGrid(rows);
        const table = document.addTable(Math.max(1, rows.length), columns);
        giveTableGrid(document, table.element);
        for (const { row: rowIndex, column: columnIndex, cell } of placements) {
            const paragraph = table.cell(rowIndex, columnIndex).paragraphElements()[0];
            if (paragraph) {
              clearParagraph(paragraph);
              await appendInlineContent(document, paragraph, cellInline(cell), options.resolveAsset);
              const alignment = (cell.content ?? []).find((child) => child.type === "paragraph")?.attrs?.textAlign;
              if (alignment === "center" || alignment === "right" || alignment === "justify") {
                const pPr = new XmlElement("pPr", paragraph.prefix);
                paragraph.insertBefore(pPr, paragraph.children[0] ?? null);
                const jc = new XmlElement("jc", paragraph.prefix);
                pPr.appendChild(jc);
                jc.setAttributeNs(WML_NAMESPACE, "val", alignment === "justify" ? "both" : alignment);
              }
            }
          }
        // A cell's fill, on every Word cell its merge covers.
        for (const { row: rowIndex, column: columnIndex, rowspan, cell } of placements) {
          const fill = typeof cell.attrs?.background === "string" && /^#[0-9a-f]{6}$/i.test(cell.attrs.background)
            ? cell.attrs.background.slice(1).toUpperCase()
            : undefined;
          if (!fill) continue;
          for (let r = rowIndex; r < rowIndex + rowspan; r += 1) {
            const element = table.cell(r, columnIndex).element;
            let properties = element.find(WML_NAMESPACE, "tcPr");
            if (!properties) {
              properties = new XmlElement("tcPr", element.prefix);
              element.insertBefore(properties, element.children[0] ?? null);
            }
            const shading = new XmlElement("shd", element.prefix);
            shading.setAttribute("w:val", "clear");
            shading.setAttribute("w:color", "auto");
            shading.setAttribute("w:fill", fill);
            properties.appendChild(shading);
          }
        }
        mergeTableCells(table.element, placements);
        writeCopyTableShape(document, table.element, node);
        return;
      }
      if (node.type === "image") {
        await appendParagraph(document, { type: "paragraph", content: [node] }, undefined, options.resolveAsset, look);
        return;
      }
      if (node.type === "chart") {
        const paragraph = await appendParagraph(document, { type: "paragraph", attrs: { blockId: record(node.attrs).blockId } }, undefined, options.resolveAsset, look);
        await appendDocxChart(document, paragraph.element, placedChartSchema.parse({ data: record(node.attrs).data, widthEmu: record(node.attrs).widthEmu ?? DOCUMENT_CHART_SIZE.widthEmu, heightEmu: record(node.attrs).heightEmu ?? DOCUMENT_CHART_SIZE.heightEmu }));
        return;
      }
      if (node.type === "visual") {
        const title = String(record(node.attrs).title || "");
        const picture = await drawFigure?.(String(record(node.attrs).html ?? "")).catch(() => undefined);
        if (picture) {
          const [width, height] = [picture.shownWidth * EMU_PER_PIXEL, picture.shownHeight * EMU_PER_PIXEL];
          const scale = Math.min(1, copyColumnEmu / width, MOST_FIGURE_HEIGHT_EMU / height);
          await appendParagraph(document, {
            type: "paragraph",
            attrs: { textAlign: "center" },
            content: [{ type: "image", attrs: { alt: title, widthEmu: Math.round(width * scale), heightEmu: Math.round(height * scale) } }],
          }, undefined, async () => (picture.svg ? { bytes: picture.bytes, svg: picture.svg } : picture.bytes));
          // Its name stands under it, as on the page, unless the writer's own caption does.
          const nextStyle = String(record(next?.attrs).styleId ?? "");
          const captioned = nextStyle === "Caption" || catalogue?.paragraph[nextStyle]?.role === "caption";
          if (title && !captioned)
            await appendParagraph(document, { type: "paragraph", attrs: { textAlign: "center" }, content: [{ type: "text", text: title }] }, styleIdFor("Caption"), options.resolveAsset);
          return;
        }
        // Word has nothing that runs: the copy names it where it stood.
        const label = `${title || "Visual"} (an interactive visual, in Spectra)`;
        await appendParagraph(document, { type: "paragraph", content: [{ type: "text", text: label, marks: [{ type: "italic" }] }] }, undefined, options.resolveAsset);
        notes.push({ scope: "visual", level: "adapted", message: "The copy names the visual where it stood; it runs in Spectra." });
        return;
      }
      if (node.type === "spectraReference" || node.type === "spectraCitation") {
        const attrs = record(node.attrs);
        const label = String(
          attrs.label ??
            (node.type === "spectraReference" ? "Spectra reference" : "Citation"),
        );
        await appendParagraph(
          document,
          { type: "paragraph", content: [{ type: "text", text: label }] },
          undefined,
          options.resolveAsset,
        );
        notes.push({
          scope: node.type,
          level: "adapted",
          message:
            "The copy keeps the reference label as editable Word text; Spectra embed insertion remains owned by the embed workflow.",
        });
        return;
      }
      if (node.type === "bulletList" || node.type === "orderedList") {
        const sources = listItemParts(node, 0);
        const marked = sources.filter((source) => source.marked);
        const items = marked.map((source) => ({ text: "", level: source.level }));
        if (!items.length) return;
        const paragraphs =
          node.type === "bulletList"
            ? document.addBulletList(items)
            : document.addNumberedList(items);
        shapeListLevels(document, paragraphs[0]?.element, marked, node.type === "orderedList");
        let at = -1;
        for (const source of sources) {
          const level = Math.min(8, source.level + 1);
          if (!source.marked) {
            // What else an item holds stands under its words, as far in as they are, with no number of its own.
            const under = paragraphs[at + 1]?.element;
            const write = () => writeBlock(source.node, undefined, { ...look, indentLevel: level }, quoted);
            if (under) await writeBefore(document, under, write);
            else await write();
            continue;
          }
          const paragraph = paragraphs[(at += 1)]!;
          clearParagraph(paragraph.element);
          await appendInlineContent(document, paragraph.element, source.node.content ?? [], options.resolveAsset);
          applyNodeParagraphFormat(document, paragraph, source.node);
          if (look) applyParagraphFormat(document, paragraph, { ...look, indentLevel: undefined } as DocxParagraphFormat);
        }
        return;
      }
      if (node.type === "heading") {
        await appendParagraph(document, node, headingStyle(node), options.resolveAsset, look);
        return;
      }
      if (node.type === "equation") {
        const attrs = record(node.attrs);
        await appendParagraph(document, {
          type: "paragraph",
          content: [
            { type: "inlineEquation", attrs: { latex: String(attrs.latex ?? ""), display: attrs.display === "inline" ? "inline" : "block", ...(typeof attrs.ommlXml === "string" && attrs.ommlXml ? { ommlXml: attrs.ommlXml } : {}), ...(typeof attrs.ommlSourceLatex === "string" ? { ommlSourceLatex: attrs.ommlSourceLatex } : {}) } },
          ],
        }, undefined, options.resolveAsset, look);
        return;
      }
      if (node.type === "blockquote" || node.type === "callout") {
        const children = node.content ?? [];
        const own = node.type === "blockquote" ? quoteStyle : undefined;
        const inside: Look = { ...look, ...(node.type === "callout" ? CALLOUT_LOOK : own ? {} : QUOTE_LOOK) };
        // Older content has the words straight in the quote.
        if (children.length && children.every((child) => child.type === "text" || child.type === "hardBreak")) {
          await appendParagraph(document, { type: "paragraph", content: children }, own, options.resolveAsset, inside);
          return;
        }
        if (node.type === "callout" && children.some((child) => child.type !== "paragraph" && child.type !== "heading")) {
          // Word draws a frame round each stretch of like paragraphs: one that holds a list or a picture is a box of its own.
          const box = document.addTable(1, 1);
          giveTableGrid(document, box.element);
          // eslint-disable-next-line spectra/no-raw-hex-in-styles -- the colour of a line in the Word file
          writeCopyTableShape(document, box.element, { type: "table", attrs: { lines: "outer", lineColor: "#C9D7EC" } });
          const cell = box.cell(0, 0).element;
          let properties = cell.find(WML_NAMESPACE, "tcPr");
          if (!properties) cell.insertBefore((properties = new XmlElement("tcPr", cell.prefix)), cell.children[0] ?? null);
          const ground = new XmlElement("shd", cell.prefix);
          ground.setAttribute("w:val", "clear");
          ground.setAttribute("w:color", "auto");
          ground.setAttribute("w:fill", CALLOUT_LOOK.shading);
          properties.appendChild(ground);
          properties.appendChild(parseXml(`<w:tcMar xmlns:w="${WML_NAMESPACE}"><w:top w:w="100" w:type="dxa"/><w:left w:w="140" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tcMar>`).root);
          for (const empty of cell.findAll(WML_NAMESPACE, "p")) cell.removeChild(empty);
          const body = document.body(), before = new Set(body.elements());
          const column = copyColumnEmu;
          copyColumnEmu -= BOX_ROOM_EMU;
          try {
            for (const [index, child] of children.entries()) await writeBlock(child, children[index + 1]);
          } finally {
            copyColumnEmu = column;
          }
          for (const added of body.elements().filter((element) => !before.has(element))) { body.removeChild(added); cell.appendChild(added); }
          // A cell ends in a paragraph, and what follows the box must not join it.
          if (cell.elements().at(-1)?.localName !== "p") cell.appendChild(new XmlElement("p", cell.prefix));
          await appendParagraph(document, { type: "paragraph" }, undefined, options.resolveAsset);
          return;
        }
        for (const [index, child] of children.entries()) await writeBlock(child, children[index + 1], inside, own);
        return;
      }
      if (node.type === "codeBlock") {
        await appendParagraph(document, monospace(node), undefined, options.resolveAsset, { ...look, ...CODE_LOOK });
        return;
      }
      if (node.type === "horizontalRule") {
        // Word's own divider: an empty paragraph with a bottom border.
        await appendParagraph(document, { type: "paragraph", content: [] }, undefined, options.resolveAsset, DIVIDER_LOOK);
        return;
      }
      if (node.type === "pageBreak") {
        const paragraph = await appendParagraph(document, { type: "paragraph", content: [] }, undefined, options.resolveAsset);
        const run = new XmlElement("r", "w");
        const pageBreak = new XmlElement("br", "w");
        pageBreak.setAttribute("w:type", "page");
        run.appendChild(pageBreak);
        paragraph.element.appendChild(run);
        return;
      }
      if (node.type === "taskList") {
        // Word has no checklist outside content controls; a ballot box keeps the state readable.
        const deeper = (steps: number): Look | undefined => {
          const indentLevel = Math.min(8, (look?.indentLevel ?? 0) + steps);
          return indentLevel || look ? { ...look, ...(indentLevel ? { indentLevel } : {}) } : undefined;
        };
        for (const item of node.content ?? []) {
          const [first, ...rest] = item.content ?? [];
          const words = first?.type === "paragraph" ? first : { type: "paragraph" };
          const box: DocumentJsonNode = { type: "text", text: item.attrs?.checked === true ? "☒ " : "☐ " };
          await appendParagraph(document, { ...words, content: [box, ...(words.content ?? [])] }, undefined, options.resolveAsset, deeper(0));
          for (const child of first && words !== first ? [first, ...rest] : rest) await writeBlock(child, undefined, deeper(1), quoted);
        }
        return;
      }
      if (node.type !== "paragraph") throw new Error("Word has no way to hold it.");
      await appendParagraph(document, node, styleIdFor(record(node.attrs).styleId) ?? quoted, options.resolveAsset, look);
    } catch (error) {
      // A missing/revoked durable image is a failed export, not an unsupported
      // node. Replacing it with a text placeholder would silently drop user
      // media while reporting a successful Word copy.
      const hasAcademicNode = (value: DocumentJsonNode): boolean => ["footnote", "endnote", "wordRevision", "wordCommentBoundary", "wordField"].includes(value.type ?? "") || Boolean(value.type === "spectraCitation" && value.attrs?.native) || Boolean(value.content?.some(hasAcademicNode));
      if (node.type === "image" || hasAcademicNode(node)) throw error;
      // What it says is kept, whatever it was.
      const words = (value: DocumentJsonNode): string => value.text ?? (value.content ?? []).map(words).join(value.content?.some((child) => child.type === "text") ? "" : " ");
      const label = words(node).trim() || String(record(node.attrs).label ?? record(node.attrs).title ?? "").trim();
      if (label) await appendParagraph(document, { type: "paragraph", content: [{ type: "text", text: label }] }, undefined, options.resolveAsset, look);
      noteOnce(document, {
        scope: node.type ?? "document node",
        level: "unsupported",
        message: `${label ? "Something is kept as its words alone" : "Something was left out"}. ${error instanceof Error && !error.message.startsWith("[") ? error.message : "Word has no way to hold it."}`,
      });
    }
  };
  for (const [index, node] of (json.content ?? []).entries()) await writeBlock(node, json.content?.[index + 1]);
  // A cross-reference finds its heading by the heading's block id, which named its paragraph.
  const blockByParaId = new Map<string, string>();
  const collectBlockIds = (node: DocumentJsonNode) => {
    const blockId = record(node.attrs).blockId;
    if (typeof blockId === "string" && blockId) blockByParaId.set(stableParaId(blockId), blockId);
    node.content?.forEach(collectBlockIds);
  };
  collectBlockIds(json);
  markCrossReferenceTargets(document, (paragraph) => {
    const blockId = blockByParaId.get(paragraph.getAttributeNs(W14_NAMESPACE, "paraId") ?? "");
    return blockId ? [blockId] : [];
  });
  declareWordml2010(document);
  writeForCurrentWord(document);
  const bytes = await document.save();
  notes.unshift({
    scope: "Word structure, rich runs, links, lists, tables, and supported media",
    level: "exact",
    message: "Created through the shared @ariadng/office DOCX adapter.",
  });
  return { bytes, conversion: { notes } };
}

export const docxFormatAdapter = {
  open: docxLens.open.bind(docxLens),
  mutate: docxLens.mutate.bind(docxLens),
  materialize: docxLens.materialize.bind(docxLens),
  diffExternal: docxLens.diffExternal.bind(docxLens),
  import: importDocxPayload,
  exportCopy: exportDocxCopy,
};
