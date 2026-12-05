import { createHash } from "node:crypto";
import type { Palette } from "../document-lens";
import { commonOrder, normalizeSpans, ownPart, spansText, type Region, type Span, type TableRow } from "../regions";

/*
 * Google Docs as regions (docs/connectors/README.md "Google Docs"). A Google
 * Doc has no block ids, only character indexes, so ids are kept by aligning
 * each read with the base: an unchanged paragraph is found by its content, a
 * changed one by its place between unchanged ones. Writes are index ranges,
 * built from the end of the document backwards so every index stays true,
 * sent as one batchUpdate fenced by the revision that was read.
 *
 * What Docs can't hold is sent as its nearest form and kept as Spectra's own
 * on the way back (a code block goes as monospaced text and stays a code
 * block in Spectra); what Docs holds that Spectra can't edit (equations,
 * people chips, suggestions) is read-only in Spectra.
 */

// ------------------------------------------------------------------ types

type DocsColor = { color?: { rgbColor?: { red?: number; green?: number; blue?: number } } };
export type DocsTextStyle = {
  bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean;
  link?: { url?: string };
  foregroundColor?: DocsColor; backgroundColor?: DocsColor;
  weightedFontFamily?: { fontFamily?: string };
};
type ParagraphElement = {
  startIndex?: number; endIndex: number;
  textRun?: { content?: string; textStyle?: DocsTextStyle; suggestedInsertionIds?: string[]; suggestedDeletionIds?: string[] };
  inlineObjectElement?: { inlineObjectId?: string };
  horizontalRule?: unknown; equation?: unknown; footnoteReference?: unknown; pageBreak?: unknown; columnBreak?: unknown; autoText?: unknown;
  person?: { personProperties?: { name?: string; email?: string } };
  richLink?: { richLinkProperties?: { title?: string; uri?: string } };
};
type Paragraph = {
  elements?: ParagraphElement[];
  paragraphStyle?: { namedStyleType?: string };
  bullet?: { listId?: string; nestingLevel?: number };
  suggestedParagraphStyleChanges?: unknown; suggestedBulletChanges?: unknown;
};
export type DocsCell = { startIndex: number; endIndex: number; content?: StructuralElement[] };
export type DocsTable = { rows: number; columns: number; tableRows?: Array<{ startIndex: number; endIndex: number; tableCells?: DocsCell[] }> };
export type StructuralElement = {
  startIndex?: number; endIndex: number;
  paragraph?: Paragraph; table?: DocsTable; sectionBreak?: unknown; tableOfContents?: unknown;
};
export type GoogleDocument = {
  documentId: string;
  title?: string;
  revisionId?: string;
  body?: { content?: StructuralElement[] };
  lists?: Record<string, { listProperties?: { nestingLevels?: Array<{ glyphType?: string; glyphSymbol?: string; glyphFormat?: string; startNumber?: number }> } }>;
  inlineObjects?: Record<string, {
    inlineObjectProperties?: { embeddedObject?: { title?: string; description?: string; imageProperties?: { contentUri?: string } } };
  }>;
};

type ListKind = "bulleted" | "numbered" | "todo";

/** One body element as read: its region (no children yet), where it sits, and what writing needs. */
export type DocEntry = {
  region: Region;
  depth: number;
  start: number;
  end: number;
  element: "paragraph" | "table" | "other";
  namedStyle?: string;
  list?: ListKind;
  table?: DocsTable;
};

export type DocRead = { entries: DocEntry[]; bodyEnd: number; firstParagraph?: DocEntry };

// ---------------------------------------------------------------- palette

const HEX = /^#[0-9a-f]{6}$/;

/** Docs holds any colour, so Spectra's hex goes as it is. */
export const docsPalette: Palette = {
  name: (hex) => {
    const value = hex.trim().toLowerCase();
    if (HEX.test(value)) return value;
    if (/^#[0-9a-f]{3}$/.test(value)) return `#${[...value.slice(1)].map((digit) => digit + digit).join("")}`;
    return undefined;
  },
  hex: (name) => (HEX.test(name) ? name : undefined),
};

const channel = (value: number | undefined) => Math.round(Math.max(0, Math.min(1, value ?? 0)) * 255).toString(16).padStart(2, "0");
const colorOf = (color: DocsColor | undefined) => {
  const rgb = color?.color?.rgbColor;
  return rgb ? `#${channel(rgb.red)}${channel(rgb.green)}${channel(rgb.blue)}` : undefined;
};
const rgbOf = (hex: string) => ({
  color: { rgbColor: { red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 } },
});

const MONOSPACE = new Set([
  "courier new", "roboto mono", "source code pro", "consolas", "courier", "inconsolata", "fira code", "jetbrains mono",
  "ubuntu mono", "space mono", "ibm plex mono", "cousine", "menlo", "monaco", "pt mono", "noto sans mono",
]);
export const CODE_FONT = "Roboto Mono";

// ---------------------------------------------------------------- reading

const NUMBERED_GLYPHS = new Set(["DECIMAL", "ZERO_DECIMAL", "ALPHA", "UPPER_ALPHA", "ROMAN", "UPPER_ROMAN"]);

function listKind(doc: GoogleDocument, bullet: Paragraph["bullet"]): ListKind | undefined {
  if (!bullet?.listId) return undefined;
  const level = doc.lists?.[bullet.listId]?.listProperties?.nestingLevels?.[bullet.nestingLevel ?? 0];
  if (level?.glyphType && NUMBERED_GLYPHS.has(level.glyphType)) return "numbered";
  if (level?.glyphSymbol) return "bulleted";
  // A document exported from another app can number with no glyph type: a number format, or only a start number.
  if (level && level.glyphType !== "NONE" && ((level.glyphFormat && /%\d\s*[.)]|\(%\d/.test(level.glyphFormat)) || level.startNumber !== undefined)) return "numbered";
  // A checklist has neither a numbering glyph, a number nor a symbol.
  return level && level.glyphType !== "NONE" ? "todo" : "bulleted";
}

function headingLevel(style: string | undefined) {
  if (style === "TITLE") return 1;
  if (style === "SUBTITLE") return 2;
  const match = /^HEADING_([1-6])$/.exec(style ?? "");
  return match ? Math.min(4, Number(match[1])) : 0;
}

function runSpan(text: string, style: DocsTextStyle | undefined): Span {
  const span: Span = { text: text.replace(/\u000b/g, "\n") };
  if (style?.bold) span.bold = true;
  if (style?.italic) span.italic = true;
  if (style?.strikethrough) span.strike = true;
  if (style?.underline && !style.link?.url) span.underline = true;
  if (style?.link?.url) span.link = style.link.url;
  const font = style?.weightedFontFamily?.fontFamily?.toLowerCase();
  if (font && MONOSPACE.has(font)) span.code = true;
  const color = colorOf(style?.foregroundColor);
  if (color && color !== "#000000") span.color = color;
  const highlight = colorOf(style?.backgroundColor);
  if (highlight && highlight !== "#ffffff") span.highlight = highlight;
  return span;
}

type ReadOptions = { mediaUrl: (objectId: string) => string };

function paragraphEntry(doc: GoogleDocument, element: StructuralElement, options: ReadOptions): DocEntry {
  const paragraph = element.paragraph!;
  const spans: Span[] = [];
  let readOnly = !!(paragraph.suggestedBulletChanges || paragraph.suggestedParagraphStyleChanges);
  let images: string[] = [];
  let rule = false;
  let pageBreak = false;
  const parts = paragraph.elements ?? [];
  parts.forEach((part, index) => {
    const run = part.textRun;
    if (run) {
      if (run.suggestedInsertionIds?.length || run.suggestedDeletionIds?.length) readOnly = true;
      if (run.suggestedDeletionIds?.length) return;
      let text = run.content ?? "";
      if (index === parts.length - 1) text = text.replace(/\n$/, "");
      if (text) spans.push(runSpan(text, run.textStyle));
      return;
    }
    if (part.inlineObjectElement?.inlineObjectId) images = [...images, part.inlineObjectElement.inlineObjectId];
    else if (part.horizontalRule) rule = true;
    else if (part.pageBreak || part.columnBreak) pageBreak = true;
    else if (part.person) {
      readOnly = true;
      spans.push({ text: part.person.personProperties?.name || part.person.personProperties?.email || "Person" });
    } else if (part.richLink) {
      readOnly = true;
      const link = part.richLink.richLinkProperties;
      spans.push({ text: link?.title || link?.uri || "Link", ...(link?.uri ? { link: link.uri } : {}) });
    } else readOnly = true;
  });
  const normalized = normalizeSpans(spans);
  const textOnly = !spansText(normalized).trim();
  const start = element.startIndex ?? 0;
  const base = { start, end: element.endIndex, element: "paragraph" as const, namedStyle: paragraph.paragraphStyle?.namedStyleType };
  const id = "";
  if (images.length === 1 && textOnly && !rule) {
    const object = doc.inlineObjects?.[images[0]!]?.inlineObjectProperties?.embeddedObject;
    const alt = object?.description || object?.title;
    return { ...base, depth: 0, region: { id, type: "image", url: options.mediaUrl(images[0]!), ...(alt ? { spans: [{ text: alt }] } : {}) } };
  }
  if (rule && textOnly && !images.length) return { ...base, depth: 0, region: { id, type: "divider" } };
  if (pageBreak && textOnly && !images.length) return { ...base, element: "other", depth: 0, region: { id, type: "preserved", label: "Page break" } };
  if (images.length || rule || pageBreak) readOnly = true;
  const kind = listKind(doc, paragraph.bullet);
  const flags = readOnly ? { readOnly: true as const } : {};
  if (kind)
    return { ...base, list: kind, depth: Math.max(0, paragraph.bullet?.nestingLevel ?? 0), region: { id, type: kind, spans: normalized, ...flags } };
  const level = headingLevel(base.namedStyle);
  if (level) return { ...base, depth: 0, region: { id, type: "heading", level, spans: normalized, ...flags } };
  return { ...base, depth: 0, region: { id, type: "paragraph", spans: normalized, ...flags } };
}

export function cellSpans(cell: DocsCell): Span[] {
  const spans: Span[] = [];
  (cell.content ?? []).forEach((element, index) => {
    if (!element.paragraph) return;
    if (index > 0) spans.push({ text: "\n" });
    const parts = element.paragraph.elements ?? [];
    parts.forEach((part, at) => {
      if (!part.textRun?.content || part.textRun.suggestedDeletionIds?.length) return;
      const text = at === parts.length - 1 ? part.textRun.content.replace(/\n$/, "") : part.textRun.content;
      if (text) spans.push(runSpan(text, part.textRun.textStyle));
    });
  });
  return normalizeSpans(spans);
}

/** The document's body as entries in order, ids still to be given. */
export function readDocument(doc: GoogleDocument, options: ReadOptions): DocRead {
  const content = doc.body?.content ?? [];
  const all: DocEntry[] = [];
  for (const element of content) {
    if (element.sectionBreak) continue;
    if (element.paragraph) all.push(paragraphEntry(doc, element, options));
    else if (element.table) {
      const table = element.table;
      const rows: TableRow[] = (table.tableRows ?? []).map((row) => ({ id: "", cells: (row.tableCells ?? []).map(cellSpans) }));
      all.push({ region: { id: "", type: "table", rows }, depth: 0, start: element.startIndex ?? 0, end: element.endIndex, element: "table", table });
    } else if (element.tableOfContents)
      all.push({ region: { id: "", type: "preserved", label: "Table of contents" }, depth: 0, start: element.startIndex ?? 0, end: element.endIndex, element: "other" });
  }
  const bodyEnd = content.at(-1)?.endIndex ?? 1;
  // Docs keeps an empty paragraph at the end and around every table; neither is the student's.
  const structural = (entry: DocEntry, index: number) =>
    entry.element === "paragraph" && entry.region.type === "paragraph" && !entry.region.readOnly && !spansText(entry.region.spans) &&
    (!entry.namedStyle || entry.namedStyle === "NORMAL_TEXT") &&
    (index === all.length - 1 || all[index - 1]?.element === "table" || all[index + 1]?.element === "table");
  return {
    entries: all.filter((entry, index) => !structural(entry, index)),
    bodyEnd,
    firstParagraph: all.find((entry) => entry.element === "paragraph"),
  };
}

// --------------------------------------------------------------- identity

const shortHash = (value: string) => createHash("sha256").update(value).digest("base64url").replace(/[-_]/g, "").slice(0, 12);

type Aligned = { id: string; sig: string; type: string };

/**
 * Ids for a fresh read: what matches the base exactly keeps its id (longest
 * common run), what sits in a gap between matches takes the id of the base
 * item of the same type in the same gap, and the rest get an id from their
 * content and place, the same on every read.
 */
export function alignIds(base: Aligned[], fresh: Array<{ sig: string; type: string }>, prefix: string): string[] {
  const n = base.length;
  const m = fresh.length;
  const pairs: Array<[number, number]> = [];
  if (n * m <= 4_000_000) {
    const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1)
      for (let j = m - 1; j >= 0; j -= 1)
        table[i]![j] = base[i]!.sig === fresh[j]!.sig ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (base[i]!.sig === fresh[j]!.sig) {
        pairs.push([i, j]);
        i += 1;
        j += 1;
      } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1;
      else j += 1;
    }
  } else {
    const first = new Map<string, number[]>();
    base.forEach((item, index) => first.set(item.sig, [...(first.get(item.sig) ?? []), index]));
    let last = -1;
    fresh.forEach((item, j) => {
      const at = (first.get(item.sig) ?? []).find((index) => index > last);
      if (at !== undefined) {
        pairs.push([at, j]);
        last = at;
      }
    });
  }
  const ids = new Array<string>(m).fill("");
  const used = new Set<string>();
  for (const [i, j] of pairs) {
    ids[j] = base[i]!.id;
    used.add(base[i]!.id);
  }
  // The gaps: changed items keep their place's id.
  const bounds: Array<[number, number]> = [[-1, -1], ...pairs, [n, m]];
  for (let k = 0; k + 1 < bounds.length; k += 1) {
    const [bi, fj] = bounds[k]!;
    const [bn, fn] = bounds[k + 1]!;
    let pointer = bi + 1;
    for (let j = fj + 1; j < fn; j += 1) {
      for (let i = pointer; i < bn; i += 1) {
        if (base[i]!.type === fresh[j]!.type && !used.has(base[i]!.id)) {
          ids[j] = base[i]!.id;
          used.add(base[i]!.id);
          pointer = i + 1;
          break;
        }
      }
    }
  }
  let previous = "start";
  for (let j = 0; j < m; j += 1) {
    if (ids[j]) {
      previous = ids[j]!;
      continue;
    }
    let id = `${prefix}${shortHash(`${previous}|${fresh[j]!.sig}`)}`;
    for (let extra = 1; used.has(id); extra += 1) id = `${prefix}${shortHash(`${previous}|${fresh[j]!.sig}|${extra}`)}`;
    ids[j] = id;
    used.add(id);
    previous = id;
  }
  return ids;
}

const entrySig = (region: Region, depth: number) => `${depth}|${ownPart({ ...region, id: "" })}`;

/** A region tree as the flat, depth-tagged list Docs holds. */
export function flatten(regions: Region[], depth = 0, out: Array<{ region: Region; depth: number }> = []) {
  for (const region of regions) {
    const { children, ...own } = region;
    out.push({ region: own, depth });
    if (children?.length) flatten(children, depth + 1, out);
  }
  return out;
}

/** List items nested by depth; anything else sits at the top. */
export function nest(flat: Array<{ region: Region; depth: number }>): Region[] {
  const top: Region[] = [];
  const chain: Region[] = [];
  for (const { region: source, depth } of flat) {
    const region: Region = { ...source };
    const isItem = region.type === "bulleted" || region.type === "numbered" || region.type === "todo";
    const parent = isItem && depth > 0 ? chain[Math.min(depth, chain.length) - 1] : undefined;
    if (parent) parent.children = [...(parent.children ?? []), region];
    else top.push(region);
    chain.length = parent ? Math.min(depth, chain.length) : 0;
    chain.push(region);
  }
  return top;
}

/** Gives a read its ids from the regions it should line up with (the base, or what was just written). */
export function identify(read: DocRead, against: Region[]): DocEntry[] {
  const baseFlat = flatten(against);
  const ids = alignIds(
    baseFlat.map(({ region, depth }) => ({ id: region.id, sig: entrySig(region, depth), type: region.type })),
    read.entries.map(({ region, depth }) => ({ sig: entrySig(region, depth), type: region.type })),
    "g",
  );
  const baseById = new Map(baseFlat.map(({ region }) => [region.id, region]));
  return read.entries.map((entry, index) => {
    const id = ids[index]!;
    const region: Region = { ...entry.region, id };
    if (region.type === "table" && region.rows) {
      const baseRows = baseById.get(id)?.rows ?? [];
      const rowIds = alignIds(
        baseRows.map((row) => ({ id: row.id, sig: JSON.stringify(row.cells), type: "row" })),
        region.rows.map((row) => ({ sig: JSON.stringify(row.cells), type: "row" })),
        `${id}-r`,
      );
      region.rows = region.rows.map((row, at) => ({ ...row, id: rowIds[at]! }));
    }
    return { ...entry, region };
  });
}

export const docRegions = (entries: DocEntry[]) => nest(entries.map(({ region, depth }) => ({ region, depth })));

// ------------------------------------------------------------------ shape

const LISTS = new Set(["bulleted", "numbered", "todo"]);

type Sources = Map<string, unknown>;

/** One Spectra region as Docs can hold it (its children aside). */
function shapeOwn(region: Region, known: Set<string>, sources: Sources): Region {
  const spans = (region.spans ?? []).map(({ equation, ...span }) => (equation ? { ...span, code: true as const } : span));
  switch (region.type) {
    case "paragraph":
    case "bulleted":
    case "numbered":
      return { ...region, spans: normalizeSpans(spans) };
    case "heading":
      return { ...region, level: Math.min(4, Math.max(1, region.level ?? 1)), spans: normalizeSpans(spans) };
    case "todo":
      // Docs keeps a checklist's ticks to itself; Spectra's stay Spectra's.
      return { id: region.id, type: "todo", spans: normalizeSpans(spans), ...(region.readOnly ? { readOnly: true } : {}) };
    case "quote":
    case "callout":
      return { id: region.id, type: "paragraph", spans: normalizeSpans(spans) };
    case "code":
      return { id: region.id, type: "paragraph", spans: normalizeSpans([{ text: spansText(region.spans), code: true }]) };
    case "equation":
      return { id: region.id, type: "paragraph", spans: normalizeSpans([{ text: region.expression ?? "", code: true }]) };
    case "table":
      return {
        id: region.id, type: "table",
        rows: (region.rows ?? []).map((row) => ({ id: row.id, cells: row.cells.map((cell) => normalizeSpans(cell.map(({ equation: _equation, ...span }) => span))) })),
      };
    case "divider":
    case "image":
      // Docs can't be sent a new rule or picture; one it already has stays.
      return known.has(region.id) ? region : { id: region.id, type: "extension", node: sources.get(region.id) };
    default:
      return region;
  }
}

/** Spectra's regions as Docs can hold them: list items nest, anything else under a block comes after it. */
export function docsShape(regions: Region[], known: Set<string>, sources: Sources): Region[] {
  const out: Region[] = [];
  for (const region of regions) {
    const own = shapeOwn({ ...region, children: undefined }, known, sources);
    delete own.children;
    const children = region.children?.length ? docsShape(region.children, known, sources) : [];
    if (LISTS.has(own.type)) {
      const items = children.filter((child) => LISTS.has(child.type));
      out.push(items.length ? { ...own, children: items } : own, ...children.filter((child) => !LISTS.has(child.type)));
    } else out.push(own, ...children);
  }
  return out;
}

/** The way back: a region Docs holds as Spectra sent it becomes Spectra's own again. */
export function unshape(regions: Region[], local: Map<string, Region>, known: Set<string>, sources: Sources): Region[] {
  return regions.map((region) => {
    const children = region.children ? unshape(region.children, local, known, sources) : undefined;
    const mine = local.get(region.id);
    if (mine && ownPart(shapeOwn({ ...mine, children: undefined }, known, sources)) === ownPart(region)) {
      const { children: _ignored, ...own } = mine;
      return children?.length ? { ...own, children } : own;
    }
    const kept = region.type === "todo" && mine?.type === "todo" ? { ...region, checked: mine.checked } : region;
    return children?.length ? { ...kept, children } : { ...kept, children: undefined };
  });
}

// ----------------------------------------------------------------- writes

type Request = Record<string, unknown>;
type Op = { at: number; priority: number; requests: Request[] };

const TEXT_FIELDS = "bold,italic,underline,strikethrough,link,foregroundColor,backgroundColor,weightedFontFamily";
const PRESET: Record<ListKind, string> = {
  bulleted: "BULLET_DISC_CIRCLE_SQUARE",
  numbered: "NUMBERED_DECIMAL_ALPHA_ROMAN",
  todo: "BULLET_CHECKBOX",
};

const docsText = (spans: Span[] | undefined) => (spans ?? []).map((span) => span.text.replace(/\n/g, "\u000b")).join("");

function styleOf(span: Span) {
  const style: DocsTextStyle = {};
  const fields: string[] = [];
  if (span.bold) { style.bold = true; fields.push("bold"); }
  if (span.italic) { style.italic = true; fields.push("italic"); }
  if (span.underline) { style.underline = true; fields.push("underline"); }
  if (span.strike) { style.strikethrough = true; fields.push("strikethrough"); }
  if (span.link && /^(https?:|mailto:)/i.test(span.link)) { style.link = { url: span.link }; fields.push("link"); }
  if (span.code) { style.weightedFontFamily = { fontFamily: CODE_FONT }; fields.push("weightedFontFamily"); }
  if (span.color && HEX.test(span.color)) { style.foregroundColor = rgbOf(span.color); fields.push("foregroundColor"); }
  if (span.highlight && HEX.test(span.highlight)) { style.backgroundColor = rgbOf(span.highlight); fields.push("backgroundColor"); }
  return { style, fields };
}

/** The text styles for spans written at `at`: cleared once, then each styled run. */
export function textStyleRequests(spans: Span[] | undefined, at: number): Request[] {
  const length = docsText(spans).length;
  if (!length) return [];
  const requests: Request[] = [{ updateTextStyle: { range: { startIndex: at, endIndex: at + length }, textStyle: {}, fields: TEXT_FIELDS } }];
  let offset = at;
  for (const span of spans ?? []) {
    const size = span.text.length;
    const { style, fields } = styleOf(span);
    if (fields.length && size)
      requests.push({ updateTextStyle: { range: { startIndex: offset, endIndex: offset + size }, textStyle: style, fields: fields.join(",") } });
    offset += size;
  }
  return requests;
}

function namedStyleFor(region: Region, current?: string) {
  if (region.type !== "heading") return "NORMAL_TEXT";
  const level = region.level ?? 1;
  return current && headingLevel(current) === level ? current : `HEADING_${level}`;
}

const listOf = (region: Region): ListKind | undefined => (LISTS.has(region.type) ? (region.type as ListKind) : undefined);

/**
 * Writes one paragraph's content at `at` (text already cleared there): its
 * text, its named style, its runs' styles and its list, in that order, the
 * list last because creating bullets eats the leading tabs that set nesting.
 */
function paragraphRequests(
  target: { region: Region; depth: number },
  at: number,
  inherited: { list?: ListKind; depth: number; namedStyle?: string } | undefined,
  options: { newline: "before" | "after" | "none" },
): Request[] {
  const list = listOf(target.region);
  const keepList = !!list && inherited?.list === list && inherited.depth === target.depth;
  const tabs = list && !keepList ? "\t".repeat(target.depth) : "";
  const body = docsText(target.region.spans);
  const text = options.newline === "before" ? `\n${tabs}${body}` : options.newline === "after" ? `${tabs}${body}\n` : `${tabs}${body}`;
  const start = options.newline === "before" ? at + 1 : at;
  const range = { startIndex: start, endIndex: start + tabs.length + body.length + 1 };
  const requests: Request[] = [];
  if (text) requests.push({ insertText: { location: { index: at }, text } });
  const named = namedStyleFor(target.region, inherited?.namedStyle);
  if (!list) {
    if (inherited?.list !== undefined || !inherited) requests.push({ deleteParagraphBullets: { range } });
    if (named !== inherited?.namedStyle || inherited?.list)
      requests.push({ updateParagraphStyle: { range, paragraphStyle: { namedStyleType: named }, fields: "namedStyleType,indentStart,indentFirstLine" } });
  } else if (inherited?.namedStyle !== "NORMAL_TEXT") {
    requests.push({ updateParagraphStyle: { range, paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, fields: "namedStyleType" } });
  }
  requests.push(...textStyleRequests(target.region.spans, start + tabs.length));
  if (list && !keepList) {
    if (inherited?.list) requests.push({ deleteParagraphBullets: { range } });
    requests.push({ createParagraphBullets: { range, bulletPreset: PRESET[list] } });
  }
  return requests;
}

const editable = (region: Region) =>
  !region.readOnly && ["paragraph", "heading", "bulleted", "numbered", "todo"].includes(region.type);

const tableWidth = (region: Region) => Math.max(1, ...(region.rows ?? []).map((row) => row.cells.length));

/**
 * Requests that turn the read body into the target (both flat, with ids).
 * New tables go in empty; their cells and every table's rows are a second
 * pass (`tableRequests`), on a fresh read.
 */
export function bodyRequests(read: DocRead, entries: DocEntry[], target: Array<{ region: Region; depth: number }>): Request[] {
  const ops: Op[] = [];
  const currentIds = entries.map((entry) => entry.region.id);
  const targetIds = target.map((item) => item.region.id);
  const common = new Set(commonOrder(currentIds, targetIds));
  const byId = new Map(entries.map((entry) => [entry.region.id, entry]));
  const contentOrder = entries;
  const wanted = new Set(targetIds);

  contentOrder.forEach((entry, index) => {
    if (common.has(entry.region.id) || entry.region.type === "preserved") return;
    // Moved but not something Spectra can write back (a picture, a chip): it stays where Docs has it.
    if (!editable(entry.region) && entry.region.type !== "table" && wanted.has(entry.region.id)) return;
    const last = entry.end >= read.bodyEnd;
    const next = contentOrder[index + 1];
    const beforeTable = entry.element === "paragraph" && (next?.element === "table" && next.start === entry.end);
    const end = entry.element === "paragraph" && (last || beforeTable) ? entry.end - 1 : entry.end;
    const requests: Request[] = end > entry.start ? [{ deleteContentRange: { range: { startIndex: entry.start, endIndex: end } } }] : [];
    if (end < entry.end && entry.element === "paragraph") {
      // Docs keeps this newline, and with it the paragraph's list and style:
      // made plain, the empty paragraph is the structural one readers skip.
      const range = { startIndex: entry.start, endIndex: entry.start + 1 };
      if (entry.list) requests.push({ deleteParagraphBullets: { range } });
      if ((entry.namedStyle ?? "NORMAL_TEXT") !== "NORMAL_TEXT")
        requests.push({ updateParagraphStyle: { range, paragraphStyle: { namedStyleType: "NORMAL_TEXT" }, fields: "namedStyleType" } });
    }
    if (requests.length) ops.push({ at: entry.start, priority: 1, requests });
  });

  for (const item of target) {
    const entry = byId.get(item.region.id);
    if (!entry || !common.has(item.region.id) || !editable(entry.region) || !editable(item.region)) continue;
    const sameText = JSON.stringify(entry.region.spans ?? []) === JSON.stringify(item.region.spans ?? []);
    const sameList = listOf(entry.region) === listOf(item.region) && (!listOf(item.region) || entry.depth === item.depth);
    const sameStyle = namedStyleFor(item.region, entry.namedStyle) === (entry.namedStyle ?? "NORMAL_TEXT") || !!listOf(item.region);
    if (sameText && sameList && sameStyle) continue;
    const requests: Request[] = [];
    const oldLength = entry.end - 1 - entry.start;
    if (oldLength > 0) requests.push({ deleteContentRange: { range: { startIndex: entry.start, endIndex: entry.end - 1 } } });
    requests.push(...paragraphRequests(item, entry.start, { list: entry.list, depth: entry.depth, namedStyle: entry.namedStyle ?? "NORMAL_TEXT" }, { newline: "none" }));
    ops.push({ at: entry.start, priority: 2, requests });
  }

  // New items, grouped after the kept item they follow, inserted last-first at one index.
  let anchor: DocEntry | undefined;
  let group: Array<{ region: Region; depth: number }> = [];
  const flush = () => {
    if (!group.length) return;
    const items = group;
    group = [];
    const splits = anchor?.element === "paragraph";
    const at = !anchor ? 1 : splits ? anchor.end - 1 : anchor.end;
    const inherited = splits
      ? { list: anchor!.list, depth: anchor!.depth, namedStyle: anchor!.namedStyle ?? "NORMAL_TEXT" }
      : undefined;
    const requests: Request[] = [];
    for (const item of [...items].reverse()) {
      if (item.region.type === "table") {
        const rows = Math.max(1, item.region.rows?.length ?? 1);
        requests.push({ insertTable: { rows, columns: tableWidth(item.region), location: { index: at } } });
        continue;
      }
      if (!editable({ ...item.region, readOnly: undefined })) continue;
      requests.push(...paragraphRequests(item, at, inherited, { newline: splits ? "before" : "after" }));
    }
    ops.push({ at, priority: splits ? 0 : 3, requests });
  };
  for (const item of target) {
    if (common.has(item.region.id)) {
      flush();
      anchor = byId.get(item.region.id);
    } else group.push(item);
  }
  flush();

  return ops
    .sort((left, right) => right.at - left.at || left.priority - right.priority)
    .flatMap((op) => op.requests);
}

/** Row and column changes to the tables both sides have (rows matched by id), last table first. */
export function tableStructureRequests(entries: DocEntry[], target: Map<string, Region>): Request[] {
  const requests: Request[] = [];
  for (const entry of [...entries].sort((left, right) => right.start - left.start)) {
    const want = target.get(entry.region.id);
    if (entry.element !== "table" || !want || want.type !== "table") continue;
    const tableStart = { index: entry.start };
    const have = (entry.region.rows ?? []).map((row) => row.id);
    const wanted = (want.rows ?? []).map((row) => row.id);
    const keep = new Set(commonOrder(have, wanted));
    const cell = (rowIndex: number, columnIndex = 0) => ({ tableCellLocation: { tableStartLocation: tableStart, rowIndex, columnIndex } });
    // Never delete every row: a table needs one, and the cells pass fills it.
    const removable = have.map((id, index) => ({ id, index })).filter(({ id }) => !keep.has(id));
    const leave = keep.size === 0 && removable.length ? 1 : 0;
    for (const { index } of removable.slice(leave).reverse()) requests.push({ deleteTableRow: cell(index) });
    const rows = have.filter((id, index) => keep.has(id) || (leave && index === removable[0]!.index));
    let previous = -1;
    for (const id of wanted) {
      const at = rows.indexOf(id);
      if (at >= 0) {
        previous = at;
        continue;
      }
      if (leave && rows.length === 1 && !keep.has(rows[0]!) && previous === -1) {
        rows[0] = id;
        previous = 0;
        continue;
      }
      requests.push({ insertTableRow: { ...cell(Math.max(0, previous)), insertBelow: previous >= 0 } });
      rows.splice(previous + 1, 0, id);
      previous += 1;
    }
    const columns = entry.table?.columns ?? 1;
    const width = tableWidth(want);
    for (let column = columns; column < width; column += 1) requests.push({ insertTableColumn: { ...cell(0, columns - 1), insertRight: true } });
    for (let column = columns - 1; column >= width; column -= 1) requests.push({ deleteTableColumn: cell(0, column) });
  }
  return requests;
}

/** Cell text for tables whose shape already matches the target, last cell first. */
export function tableCellRequests(entries: DocEntry[], target: Map<string, Region>): Request[] {
  const cells: Array<{ at: number; requests: Request[] }> = [];
  for (const entry of entries) {
    const want = target.get(entry.region.id);
    if (entry.element !== "table" || !want?.rows || !entry.table) continue;
    (entry.table.tableRows ?? []).forEach((row, rowIndex) => {
      const wantedRow = want.rows![rowIndex];
      if (!wantedRow) return;
      (row.tableCells ?? []).forEach((cell, column) => {
        const spans = wantedRow.cells[column] ?? [];
        if (JSON.stringify(cellSpans(cell)) === JSON.stringify(normalizeSpans(spans))) return;
        const paragraphs = (cell.content ?? []).filter((element) => element.paragraph);
        const first = paragraphs[0]?.startIndex ?? cell.startIndex + 1;
        const last = paragraphs.at(-1)?.endIndex ?? first + 1;
        const requests: Request[] = [];
        if (last - 1 > first) requests.push({ deleteContentRange: { range: { startIndex: first, endIndex: last - 1 } } });
        const text = spans.map((span) => span.text).join("");
        if (text) {
          requests.push({ insertText: { location: { index: first }, text } });
          requests.push(...textStyleRequests(spans.map((span) => ({ ...span, text: span.text })), first));
        }
        cells.push({ at: first, requests });
      });
    });
  }
  return cells.sort((left, right) => right.at - left.at).flatMap((cell) => cell.requests);
}
