import { createHash } from "node:crypto";
import { normalizeSpans, ownPart, sameRegion, spansText, type Region, type Span, type TableRow } from "./regions";

/*
 * Spectra's document editor JSON (ProseMirror, the `tiptap` part of a
 * document's content) to regions and back. A region that comes back
 * unchanged is written as the exact node Spectra had, so alignment, sub- and
 * superscript and anything else a provider can't hold survive a sync.
 */

type PMNode = { type: string; attrs?: Record<string, unknown>; content?: PMNode[]; text?: string; marks?: PMMark[] };
type PMMark = { type: string; attrs?: Record<string, unknown> };

/** How a provider names colours; Spectra's editor holds hex. */
export type Palette = { name: (hex: string, background: boolean) => string | undefined; hex: (name: string) => string | undefined };

export type LensHints = {
  /** A region the provider holds that Spectra shows read-only, by id. */
  known: Map<string, Region>;
  /** A child of a paragraph or heading that Spectra shows after it, by id. */
  parentOf: Map<string, string>;
  /** A heading deeper than Spectra's three levels, by id: shown as level 3, it keeps its own level going back. */
  deepHeadings?: Map<string, number>;
};

/** Spectra's documents have three heading levels. */
const SPECTRA_HEADING_LEVELS = 3;

export function hintsFrom(...trees: Region[][]): LensHints {
  const known = new Map<string, Region>();
  const parentOf = new Map<string, string>();
  const deepHeadings = new Map<string, number>();
  const walk = (regions: Region[], parent?: Region) => {
    for (const region of regions) {
      if (region.type === "preserved" || region.readOnly || region.type === "image") known.set(region.id, region);
      if (region.type === "heading" && (region.level ?? 1) > SPECTRA_HEADING_LEVELS) deepHeadings.set(region.id, region.level!);
      if (parent && (parent.type === "paragraph" || parent.type === "heading")) parentOf.set(region.id, parent.id);
      if (region.children) walk(region.children, region);
    }
  };
  for (const tree of trees) walk(tree);
  return { known, parentOf, deepHeadings };
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

const shortHash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 16);

// ------------------------------------------------------------ to regions

function spansFrom(nodes: PMNode[] | undefined, palette: Palette): Span[] {
  const spans: Span[] = [];
  for (const node of nodes ?? []) {
    if (node.type === "text" && node.text) {
      const span: Span = { text: node.text };
      for (const mark of node.marks ?? []) {
        if (mark.type === "bold") span.bold = true;
        else if (mark.type === "italic") span.italic = true;
        else if (mark.type === "strike") span.strike = true;
        else if (mark.type === "underline") span.underline = true;
        else if (mark.type === "code") span.code = true;
        else if (mark.type === "link" && typeof mark.attrs?.href === "string") span.link = mark.attrs.href;
        else if (mark.type === "textStyle" && typeof mark.attrs?.color === "string") {
          const name = palette.name(mark.attrs.color, false);
          if (name) span.color = name;
        } else if (mark.type === "highlight") {
          const name = palette.name(typeof mark.attrs?.color === "string" ? mark.attrs.color : "#fef08a", true);
          if (name) span.highlight = name;
        }
      }
      spans.push(span);
    } else if (node.type === "hardBreak") spans.push({ text: "\n" });
    else if (node.type === "inlineEquation") {
      const latex = typeof node.attrs?.latex === "string" ? node.attrs.latex : "";
      if (latex) spans.push({ text: latex, equation: true });
    } else if (node.content) spans.push(...spansFrom(node.content, palette));
  }
  return normalizeSpans(spans);
}

const idOf = (node: PMNode, fallback: string) =>
  typeof node.attrs?.blockId === "string" && node.attrs.blockId ? node.attrs.blockId : fallback;

/** An id for a node Spectra hasn't named yet; stable for the same content at the same place. */
const freshId = (node: PMNode, path: string) => `spectra-${shortHash(`${path}:${JSON.stringify(node)}`)}`;

function onlyImage(node: PMNode) {
  const inline = (node.content ?? []).filter((child) => !(child.type === "text" && !child.text?.trim()));
  return inline.length === 1 && inline[0]!.type === "image" ? inline[0]! : null;
}

type Converted = { regions: Region[]; sources: Map<string, PMNode> };

function itemRegions(list: PMNode, type: "bulleted" | "numbered" | "todo", path: string, palette: Palette, hints: LensHints, sources: Map<string, PMNode>) {
  const out: Region[] = [];
  (list.content ?? []).forEach((item, index) => {
    const id = idOf(item, freshId(item, `${path}.${index}`));
    sources.set(id, item);
    const known = hints.known.get(id);
    if (item.attrs?.nativeReadOnly === true && known) {
      out.push(known);
      return;
    }
    const [first, ...rest] = item.content ?? [];
    const text = first?.type === "paragraph" ? first : undefined;
    const children = blockRegions(text ? rest : item.content ?? [], `${path}.${index}`, palette, hints, sources);
    out.push({
      id,
      type,
      spans: spansFrom(text?.content, palette),
      ...(type === "todo" ? { checked: item.attrs?.checked === true } : {}),
      ...(children.length ? { children } : {}),
    });
  });
  return out;
}

function tableRegion(node: PMNode, id: string, palette: Palette): Region {
  const rows: TableRow[] = (node.content ?? []).map((row, index) => ({
    id: idOf(row, `${id}-r${index}`),
    cells: (row.content ?? []).map((cell) => {
      const spans: Span[] = [];
      (cell.content ?? []).forEach((paragraph, at) => {
        if (at > 0) spans.push({ text: "\n" });
        spans.push(...spansFrom(paragraph.content, palette));
      });
      return normalizeSpans(spans);
    }),
  }));
  const header = (node.content?.[0]?.content ?? []).some((cell) => cell.type === "tableHeader");
  return { id, type: "table", rows, header };
}

function blockRegions(nodes: PMNode[], path: string, palette: Palette, hints: LensHints, sources: Map<string, PMNode>): Region[] {
  const out: Region[] = [];
  nodes.forEach((node, index) => {
    const at = `${path}/${index}`;
    if (node.type === "bulletList" || node.type === "orderedList" || node.type === "taskList") {
      const type = node.type === "bulletList" ? "bulleted" : node.type === "orderedList" ? "numbered" : "todo";
      out.push(...itemRegions(node, type, at, palette, hints, sources));
      return;
    }
    const id = idOf(node, freshId(node, at));
    sources.set(id, node);
    const known = hints.known.get(id);
    if (node.attrs?.nativeReadOnly === true && known) {
      out.push(known);
      return;
    }
    switch (node.type) {
      case "paragraph": {
        const image = onlyImage(node);
        if (image) {
          const src = typeof image.attrs?.src === "string" ? image.attrs.src : "";
          // A provider image comes back as it went in; one added in Spectra stays in Spectra.
          if (known?.type === "image" && known.url === src) out.push(known);
          else out.push({ id, type: "extension", node });
          return;
        }
        out.push({ id, type: "paragraph", spans: spansFrom(node.content, palette) });
        return;
      }
      case "heading": {
        const level = Math.min(SPECTRA_HEADING_LEVELS, Math.max(1, Number(node.attrs?.level) || 1));
        const deep = level === SPECTRA_HEADING_LEVELS ? hints.deepHeadings?.get(id) : undefined;
        out.push({ id, type: "heading", level: deep ?? level, spans: spansFrom(node.content, palette) });
        return;
      }
      case "blockquote":
      case "callout": {
        const [first, ...rest] = node.content ?? [];
        const text = first?.type === "paragraph" ? first : undefined;
        const children = blockRegions(text ? rest : node.content ?? [], at, palette, hints, sources);
        const tone = node.attrs?.type === "warning" || node.attrs?.type === "tip" ? node.attrs.type : "info";
        out.push({
          id,
          type: node.type === "blockquote" ? "quote" : "callout",
          spans: spansFrom(text?.content, palette),
          ...(node.type === "callout" ? { tone } : {}),
          ...(children.length ? { children } : {}),
        });
        return;
      }
      case "codeBlock":
        out.push({
          id,
          type: "code",
          spans: [{ text: (node.content ?? []).map((child) => child.text ?? "").join("") }].filter((span) => span.text),
          language: typeof node.attrs?.language === "string" && node.attrs.language ? node.attrs.language : "plain text",
        });
        return;
      case "equation":
        out.push({ id, type: "equation", expression: typeof node.attrs?.latex === "string" ? node.attrs.latex : "" });
        return;
      case "horizontalRule":
        out.push({ id, type: "divider" });
        return;
      case "table":
        out.push(tableRegion(node, id, palette));
        return;
      default:
        out.push({ id, type: "extension", node });
    }
  });
  return out;
}

/** Puts back under its paragraph or heading a child Spectra shows after it. */
function nestChildren(flat: Region[], parentOf: Map<string, string>) {
  if (!parentOf.size) return flat;
  const top: Region[] = [];
  let chain: Region[] = [];
  for (const source of flat) {
    const region = { ...source, ...(source.children ? { children: [...source.children] } : {}) };
    const parentId = parentOf.get(region.id);
    const depth = parentId ? chain.findIndex((entry) => entry.id === parentId) : -1;
    if (depth >= 0) {
      const parent = chain[depth]!;
      parent.children = [...(parent.children ?? []), region];
      chain = [...chain.slice(0, depth + 1), region];
    } else {
      top.push(region);
      chain = [region];
    }
  }
  return top;
}

export function documentToRegions(doc: unknown, palette: Palette, hints: LensHints): Converted {
  const sources = new Map<string, PMNode>();
  const root = record(doc) as PMNode;
  const flat = blockRegions(Array.isArray(root.content) ? root.content : [], "", palette, hints, sources);
  return { regions: nestChildren(flat, hints.parentOf), sources };
}

// -------------------------------------------------------------- to editor

function inlineFrom(spans: Span[] | undefined, palette: Palette): PMNode[] {
  const out: PMNode[] = [];
  for (const span of spans ?? []) {
    if (span.equation) {
      out.push({ type: "inlineEquation", attrs: { latex: span.text } });
      continue;
    }
    const marks: PMMark[] = [];
    if (span.bold) marks.push({ type: "bold" });
    if (span.italic) marks.push({ type: "italic" });
    if (span.strike) marks.push({ type: "strike" });
    if (span.underline) marks.push({ type: "underline" });
    if (span.code) marks.push({ type: "code" });
    if (span.link) marks.push({ type: "link", attrs: { href: span.link, target: "_blank", rel: "noopener noreferrer nofollow", class: null } });
    const color = span.color ? palette.hex(span.color) : undefined;
    if (color) marks.push({ type: "textStyle", attrs: { color } });
    const highlight = span.highlight ? palette.hex(span.highlight) : undefined;
    if (highlight) marks.push({ type: "highlight", attrs: { color: highlight } });
    span.text.split("\n").forEach((part, index) => {
      if (index > 0) out.push({ type: "hardBreak" });
      if (part) out.push({ type: "text", text: part, ...(marks.length ? { marks } : {}) });
    });
  }
  return out;
}

const paragraph = (id: string, spans: Span[] | undefined, palette: Palette, readOnly?: boolean): PMNode => {
  const content = inlineFrom(spans, palette);
  return { type: "paragraph", attrs: { blockId: id, ...(readOnly ? { nativeReadOnly: true } : {}) }, ...(content.length ? { content } : {}) };
};

type Emit = { sources: Map<string, PMNode>; local: Map<string, Region>; palette: Palette };

/** An unchanged region keeps Spectra's own node, so nothing the provider lacks is lost. */
function reused(region: Region, emit: Emit, ownOnly = false) {
  const source = emit.sources.get(region.id);
  const local = emit.local.get(region.id);
  if (!source || !local) return undefined;
  return (ownOnly ? ownPart(local) === ownPart(region) : sameRegion(local, region)) ? source : undefined;
}

function itemNode(region: Region, emit: Emit): PMNode {
  const kept = reused(region, emit);
  if (kept) return kept;
  const readOnly = region.readOnly === true || region.type === "preserved";
  return {
    type: region.type === "todo" ? "taskItem" : "listItem",
    attrs: { blockId: region.id, ...(region.type === "todo" ? { checked: region.checked === true } : {}), ...(readOnly ? { nativeReadOnly: true } : {}) },
    content: [paragraph(`${region.id}-text`, region.spans, emit.palette), ...blockNodes(region.children ?? [], emit)],
  };
}

function preservedNode(region: Region, emit: Emit): PMNode {
  const label = region.label ?? "Something from the linked page";
  const text = spansText(region.spans);
  return paragraph(region.id, [{ text: text ? `${label}: ${text}` : label, italic: true }], emit.palette, true);
}

function regionNode(region: Region, emit: Emit): PMNode[] {
  // A paragraph's or heading's children are shown after it, so only its own part decides.
  const flattens = region.type === "paragraph" || region.type === "heading";
  const kept = reused(region, emit, flattens);
  const children = flattens ? blockNodes(region.children ?? [], emit) : [];
  if (kept) return [kept, ...children];
  const readOnly = region.readOnly === true;
  const id = region.id;
  switch (region.type) {
    case "paragraph":
      return [paragraph(id, region.spans, emit.palette, readOnly), ...children];
    case "heading": {
      const content = inlineFrom(region.spans, emit.palette);
      return [{ type: "heading", attrs: { blockId: id, level: Math.min(SPECTRA_HEADING_LEVELS, region.level ?? 1), ...(readOnly ? { nativeReadOnly: true } : {}) },
        ...(content.length ? { content } : {}) }, ...children];
    }
    case "quote":
    case "callout":
      return [{
        type: region.type === "quote" ? "blockquote" : "callout",
        attrs: { blockId: id, ...(region.type === "callout" ? { type: region.tone ?? "info" } : {}), ...(readOnly ? { nativeReadOnly: true } : {}) },
        content: [paragraph(`${id}-text`, region.spans, emit.palette), ...blockNodes(region.children ?? [], emit)],
      }];
    case "code": {
      const text = spansText(region.spans);
      return [{ type: "codeBlock", attrs: { blockId: id, language: region.language && region.language !== "plain text" ? region.language : null },
        ...(text ? { content: [{ type: "text", text }] } : {}) }];
    }
    case "equation":
      return [{ type: "equation", attrs: { blockId: id, latex: region.expression ?? "", display: "block", alignment: "center" } }];
    case "divider":
      return [{ type: "horizontalRule", attrs: { blockId: id } }];
    case "image":
      return [{ type: "paragraph", attrs: { blockId: id, nativeReadOnly: true },
        content: [{ type: "image", attrs: { src: region.url ?? "", alt: spansText(region.spans) || null } }] }];
    case "table": {
      const rows = region.rows ?? [];
      const width = Math.max(1, ...rows.map((row) => row.cells.length));
      return [{
        type: "table",
        attrs: { blockId: id, ...(readOnly ? { nativeReadOnly: true } : {}) },
        content: rows.map((row, rowIndex) => ({
          type: "tableRow",
          attrs: { blockId: row.id },
          content: Array.from({ length: width }, (_, column) => ({
            type: region.header && rowIndex === 0 ? "tableHeader" : "tableCell",
            attrs: { blockId: `${row.id}-c${column}`, colspan: 1, rowspan: 1, colwidth: null },
            content: [paragraph(`${row.id}-c${column}-p`, row.cells[column], emit.palette)],
          })),
        })),
      }];
    }
    case "extension":
      return region.node ? [region.node as PMNode] : [];
    default:
      return [preservedNode(region, emit)];
  }
}

const LIST_TYPE = { bulleted: "bulletList", numbered: "orderedList", todo: "taskList" } as const;

function blockNodes(regions: Region[], emit: Emit): PMNode[] {
  const out: PMNode[] = [];
  for (let index = 0; index < regions.length; ) {
    const region = regions[index]!;
    if (region.type === "bulleted" || region.type === "numbered" || region.type === "todo") {
      const items: Region[] = [];
      while (index < regions.length && regions[index]!.type === region.type) items.push(regions[index++]!);
      out.push({ type: LIST_TYPE[region.type], attrs: { blockId: `list-${items[0]!.id}` }, content: items.map((item) => itemNode(item, emit)) });
      continue;
    }
    out.push(...regionNode(region, emit));
    index += 1;
  }
  return out;
}

/**
 * The editor document for merged regions. `sources` and `local` come from
 * documentToRegions on Spectra's current document: regions it already had,
 * unchanged, are written as the node it had.
 */
export function regionsToDocument(regions: Region[], palette: Palette, current?: Converted): PMNode {
  const local = new Map<string, Region>();
  const walk = (list: Region[]) => {
    for (const region of list) {
      local.set(region.id, region);
      if (region.children) walk(region.children);
    }
  };
  if (current) walk(current.regions);
  const content = blockNodes(regions, { sources: current?.sources ?? new Map(), local, palette });
  return { type: "doc", content: content.length ? content : [{ type: "paragraph", attrs: { blockId: "intro" } }] };
}
