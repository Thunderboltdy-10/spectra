import { normalizeSpans, spansText, type Region, type Span } from "../regions";
import type { Palette } from "../document-lens";

/*
 * Notion blocks to regions and back (docs/connectors/README.md, Fidelity).
 * A region's id is the Notion block id without dashes. What Notion holds and
 * Spectra can't edit (mentions, toggles, synced blocks, child pages…) comes
 * through read-only and is never written back.
 */

export type NotionRichText = {
  type: "text" | "equation" | "mention";
  plain_text?: string;
  href?: string | null;
  text?: { content: string; link?: { url: string } | null };
  equation?: { expression: string };
  annotations?: { bold?: boolean; italic?: boolean; strikethrough?: boolean; underline?: boolean; code?: boolean; color?: string };
};

export type NotionTreeBlock = {
  id: string;
  type: string;
  has_children?: boolean;
  children?: NotionTreeBlock[];
  [key: string]: unknown;
};

const TEXT_COLORS: Record<string, string> = {
  gray: "#787774", brown: "#9f6b53", orange: "#d9730d", yellow: "#cb912f", green: "#448361",
  blue: "#337ea9", purple: "#9065b0", pink: "#c14c8a", red: "#d44c47",
};
const BACKGROUNDS: Record<string, string> = {
  gray: "#f1f1ef", brown: "#f4eeee", orange: "#fbecdd", yellow: "#fbf3db", green: "#edf3ec",
  blue: "#e7f3f8", purple: "#f4f0f7", pink: "#f9eef3", red: "#fdebec",
};

function rgb(hex: string) {
  const match = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!match) return null;
  const value = match[1]!.length === 3 ? match[1]!.split("").map((part) => part + part).join("") : match[1]!;
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
}

function nearest(hex: string, table: Record<string, string>) {
  const target = rgb(hex);
  if (!target) return undefined;
  let best: string | undefined;
  let distance = Infinity;
  for (const [name, value] of Object.entries(table)) {
    const [r, g, b] = rgb(value)!;
    const next = (r - target[0]) ** 2 + (g - target[1]) ** 2 + (b - target[2]) ** 2;
    if (next < distance) {
      distance = next;
      best = name;
    }
  }
  return best;
}

/** Notion has nine colours for text and nine for backgrounds; Spectra's hex snaps to the closest. */
export const notionPalette: Palette = {
  name: (hex, background) => {
    if (/^(#000000|#000|black)$/i.test(hex.trim())) return undefined;
    const name = nearest(hex, background ? BACKGROUNDS : TEXT_COLORS);
    return name ? (background ? `${name}_background` : name) : undefined;
  },
  hex: (name) => (name.endsWith("_background") ? BACKGROUNDS[name.slice(0, -11)] : TEXT_COLORS[name]),
};

// ------------------------------------------------------------- reading

export const dashless = (id: string) => id.replace(/-/g, "").toLowerCase();

function spansOf(items: NotionRichText[] | undefined): { spans: Span[]; readOnly: boolean } {
  let readOnly = false;
  const spans: Span[] = [];
  for (const item of items ?? []) {
    if (item.type === "mention") readOnly = true;
    const notes = item.annotations ?? {};
    if (item.type === "equation") {
      spans.push({ text: item.equation?.expression ?? item.plain_text ?? "", equation: true });
      continue;
    }
    const span: Span = { text: item.type === "text" ? item.text?.content ?? "" : item.plain_text ?? "" };
    if (notes.bold) span.bold = true;
    if (notes.italic) span.italic = true;
    if (notes.strikethrough) span.strike = true;
    if (notes.underline) span.underline = true;
    if (notes.code) span.code = true;
    const color = notes.color && notes.color !== "default" ? notes.color : undefined;
    if (color?.endsWith("_background")) span.highlight = color;
    else if (color) span.color = color;
    const link = item.type === "text" ? item.text?.link?.url : item.href;
    if (link) span.link = link;
    spans.push(span);
  }
  return { spans: normalizeSpans(spans), readOnly };
}

const LABELS: Record<string, string> = {
  toggle: "Toggle", column_list: "Columns", synced_block: "Synced block", child_page: "Page", child_database: "Database",
  embed: "Embed", bookmark: "Bookmark", file: "File", pdf: "PDF", video: "Video", audio: "Audio", link_preview: "Link",
  link_to_page: "Link to page", table_of_contents: "Table of contents", breadcrumb: "Breadcrumb", template: "Template button",
  unsupported: "Something Notion can't share",
};

/** Blocks whose children are Notion's to show; Spectra never reads below them. */
export const OPAQUE_BLOCKS = new Set(["child_page", "child_database", "synced_block", "column_list", "toggle", "template", "unsupported"]);

function calloutTone(block: Record<string, unknown>): Region["tone"] {
  const icon = (block.icon as { emoji?: string } | undefined)?.emoji ?? "";
  if (/[⚠❗‼🚨⛔]/u.test(icon)) return "warning";
  if (/[💡✨✅🌟]/u.test(icon)) return "tip";
  return "info";
}

export type ReadOptions = { mediaUrl: (blockId: string) => string };

export function blockToRegion(block: NotionTreeBlock, options: ReadOptions): Region {
  const id = dashless(block.id);
  const body = (block[block.type] ?? {}) as Record<string, unknown>;
  const rich = spansOf(body.rich_text as NotionRichText[] | undefined);
  const children = (block.children ?? []).map((child) => blockToRegion(child, options));
  const withChildren = children.length ? { children } : {};
  const readOnly = rich.readOnly ? { readOnly: true as const } : {};
  const hasUnreadChildren = block.has_children && !block.children;
  switch (hasUnreadChildren ? "preserved" : block.type) {
    case "paragraph":
      return { id, type: "paragraph", spans: rich.spans, ...readOnly, ...withChildren };
    case "heading_1":
    case "heading_2":
    case "heading_3":
    case "heading_4":
      return { id, type: "heading", level: Number(block.type.slice(-1)), spans: rich.spans, ...readOnly, ...withChildren };
    case "bulleted_list_item":
      return { id, type: "bulleted", spans: rich.spans, ...readOnly, ...withChildren };
    case "numbered_list_item":
      return { id, type: "numbered", spans: rich.spans, ...readOnly, ...withChildren };
    case "to_do":
      return { id, type: "todo", spans: rich.spans, checked: body.checked === true, ...readOnly, ...withChildren };
    case "quote":
      return { id, type: "quote", spans: rich.spans, ...readOnly, ...withChildren };
    case "callout":
      return { id, type: "callout", spans: rich.spans, tone: calloutTone(body), ...readOnly, ...withChildren };
    case "code":
      return { id, type: "code", spans: [{ text: spansText(rich.spans) }].filter((span) => span.text),
        language: typeof body.language === "string" ? body.language : "plain text" };
    case "equation":
      return { id, type: "equation", expression: typeof body.expression === "string" ? body.expression : "" };
    case "divider":
      return { id, type: "divider" };
    case "table": {
      const rows = (block.children ?? []).filter((row) => row.type === "table_row").map((row) => ({
        id: dashless(row.id),
        cells: (((row.table_row as { cells?: NotionRichText[][] } | undefined)?.cells) ?? []).map((cell) => spansOf(cell).spans),
      }));
      const mention = (block.children ?? []).some((row) =>
        ((row.table_row as { cells?: NotionRichText[][] } | undefined)?.cells ?? []).some((cell) => cell.some((item) => item.type === "mention")));
      return { id, type: "table", rows, header: body.has_column_header === true, ...(mention ? { readOnly: true as const } : {}) };
    }
    case "image": {
      const external = (body.external as { url?: string } | undefined)?.url;
      const caption = spansOf(body.caption as NotionRichText[] | undefined).spans;
      return { id, type: "image", url: body.type === "external" && external ? external : options.mediaUrl(id),
        ...(caption.length ? { spans: caption } : {}) };
    }
    default: {
      const title = typeof body.title === "string" ? body.title : spansText(rich.spans);
      const label = LABELS[block.type] ?? (hasUnreadChildren ? "Nested Notion block" : "Notion block");
      return { id, type: "preserved", label, ...(title ? { spans: [{ text: title }] } : {}) };
    }
  }
}

// ------------------------------------------------------------- writing

const MAX_TEXT = 2_000;
const MAX_ITEMS = 100;

export function richText(spans: Span[] | undefined): NotionRichText[] {
  const items: NotionRichText[] = [];
  for (const span of spans ?? []) {
    if (span.equation) {
      items.push({ type: "equation", equation: { expression: span.text.slice(0, 1_000) } });
      continue;
    }
    const annotations = {
      bold: !!span.bold, italic: !!span.italic, strikethrough: !!span.strike, underline: !!span.underline, code: !!span.code,
      color: span.color ?? span.highlight ?? "default",
    };
    for (let at = 0; at < span.text.length; at += MAX_TEXT)
      items.push({ type: "text", text: { content: span.text.slice(at, at + MAX_TEXT), link: span.link ? { url: span.link } : null }, annotations });
  }
  if (items.length <= MAX_ITEMS) return items;
  // Past Notion's limit the tail goes as one plain run: the words survive, its marks don't.
  const tail = items.slice(MAX_ITEMS - 1).map((item) => item.text?.content ?? item.equation?.expression ?? "").join("");
  const kept = items.slice(0, MAX_ITEMS - 1);
  for (let at = 0; at < tail.length && kept.length < MAX_ITEMS; at += MAX_TEXT)
    kept.push({ type: "text", text: { content: tail.slice(at, at + MAX_TEXT) } });
  return kept;
}

const LIST_TYPES = { bulleted: "bulleted_list_item", numbered: "numbered_list_item", todo: "to_do" } as const;
const TONE_ICONS = { info: "ℹ️", warning: "⚠️", tip: "💡" } as const;

/** Spectra regions Notion can hold. Preserved ones are Notion's; extensions Spectra's. */
export const writable = (region: Region) => region.type !== "preserved" && region.type !== "extension" && !region.readOnly;

/** The Notion block type a region becomes, keeping a heading 4 Notion already has. */
export function notionType(region: Region, current?: string) {
  switch (region.type) {
    case "heading": {
      const level = Math.min(4, Math.max(1, region.level ?? 1));
      if (level === 4) return current === "heading_4" ? "heading_4" : "heading_3";
      return `heading_${level}`;
    }
    case "bulleted":
    case "numbered":
    case "todo":
      return LIST_TYPES[region.type];
    default:
      return region.type;
  }
}

/** The body of one block as a write sends it (no children, except a table's rows). */
export function blockBody(region: Region, current?: string): Record<string, unknown> {
  const type = notionType(region, current);
  switch (region.type) {
    case "code":
      return { [type]: { rich_text: richText(region.spans), language: notionLanguage(region.language) } };
    case "equation":
      return { [type]: { expression: region.expression ?? "" } };
    case "divider":
      return { [type]: {} };
    case "image":
      return { [type]: { type: "external", external: { url: region.url ?? "" }, caption: richText(region.spans) } };
    case "todo":
      return { [type]: { rich_text: richText(region.spans), checked: region.checked === true } };
    case "callout":
      return { [type]: { rich_text: richText(region.spans), icon: { type: "emoji", emoji: TONE_ICONS[region.tone ?? "info"] } } };
    case "table": {
      const width = Math.max(1, ...(region.rows ?? []).map((row) => row.cells.length));
      return {
        [type]: {
          table_width: width,
          has_column_header: region.header === true,
          has_row_header: false,
          children: (region.rows ?? []).map((row) => ({ type: "table_row", table_row: { cells: cellsFor(row.cells, width) } })),
        },
      };
    }
    default:
      return { [type]: { rich_text: richText(region.spans) } };
  }
}

export function cellsFor(cells: Span[][], width: number) {
  return Array.from({ length: width }, (_, index) => richText(cells[index] ?? []));
}

/** A new block, as `children` of an append takes it. */
export const newBlock = (region: Region) => ({ object: "block", type: notionType(region), ...blockBody(region) });

const LANGUAGES = new Set(("abap arduino bash basic c clojure coffeescript c++ c# css dart diff docker elixir elm erlang flow " +
  "fortran f# gherkin glsl go graphql groovy haskell html java javascript json julia kotlin latex less lisp livescript lua " +
  "makefile markdown markup matlab mermaid nix objective-c ocaml pascal perl php powershell prolog protobuf python r reason " +
  "ruby rust sass scala scheme scss shell sql swift typescript verilog vhdl webassembly xml yaml").split(" "));
const LANGUAGE_ALIASES: Record<string, string> = { js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript",
  py: "python", sh: "shell", zsh: "shell", cpp: "c++", csharp: "c#", cs: "c#", md: "markdown", yml: "yaml", rb: "ruby",
  rs: "rust", kt: "kotlin", tex: "latex", ps1: "powershell", dockerfile: "docker", golang: "go" };

/** Notion's code languages; anything else is written as plain text. */
export function notionLanguage(language: string | undefined) {
  const value = (language ?? "").trim().toLowerCase();
  const named = LANGUAGE_ALIASES[value] ?? value;
  return LANGUAGES.has(named) ? named : "plain text";
}

/**
 * Spectra's regions as Notion would hold them, so comparing with the base
 * doesn't see a difference Notion would erase anyway (a heading 6, `js`).
 */
export function notionShape(regions: Region[]): Region[] {
  return regions.map((region) => {
    const next: Region = { ...region };
    if (region.type === "code") next.language = notionLanguage(region.language);
    if (region.type === "heading") next.level = Math.min(4, Math.max(1, region.level ?? 1));
    if (region.children) next.children = notionShape(region.children);
    return next;
  });
}

export function titleProperty(page: { properties?: Record<string, { type?: string }> }) {
  for (const [name, property] of Object.entries(page.properties ?? {})) if (property?.type === "title") return name;
  return "title";
}
