import {
  documentBlocksFromJson,
  documentContentToProseMirrorJson,
} from "../../../../../../shared/document-projection.mjs";
import {
  KEEP_MARKER,
  captionNumberIn,
  expressibleInMarkdown,
  isWrittenMark,
  keepMarker,
  parseBlocks,
  serializeBlock,
  serializeInline,
  type PmMark,
  type PmNode,
} from "./markdown";
import { documentChartOf } from "../../../lenses/document-chart";
import { chartDescription } from "../../../lenses/document-chart-words";
import { combineMarks, withLookOfOldWords } from "./carry-formatting";
import { closestText, locateAll, resolveRanges, spliceRanges } from "./locate";
import { pagesNote } from "./page-estimate";
import { withContents, withCountedCaptions } from "./word-parts";
import { FigureError, plainFigure } from "../../../widgets/figure";
import { settleLabels } from "../../../widgets/figure-labels";
import { drawIcons } from "../../../components/figure-icons";
import { AuthoringError, type IdFactory, defaultIdFactory, record, truncate } from "./shared";

/*
 * Documents are authored and edited in Markdown. The canonical content is the
 * editor's ProseMirror JSON (`tiptap`), with `blocks` and `outline` derived
 * from it. An edit re-parses the new Markdown and reuses every top-level node
 * whose Markdown did not change, so block ids, comments anchors and formatting
 * Markdown cannot express survive untouched sections.
 */

const BLOCK_GAP = "\n\n";

export type DocumentChunk = { id: string; node: PmNode; markdown: string };

function blockIdOf(node: PmNode, index: number) {
  const id = node.attrs?.blockId;
  return typeof id === "string" && id ? id : `block-${index + 1}`;
}

/** The document's top-level nodes with their Markdown form. */
export function documentChunks(content: unknown): DocumentChunk[] {
  const doc = documentContentToProseMirrorJson(content) as PmNode;
  const seen = new Set<string>();
  return (doc.content ?? []).map((node, index) => {
    let id = blockIdOf(node, index);
    while (seen.has(id)) id = `${id}~`;
    seen.add(id);
    // A blank paragraph has no Markdown of its own and would vanish on the way
    // back, so it travels as a marker like anything else Markdown cannot say.
    const written = expressibleInMarkdown(node) ? serializeBlock(node) : "";
    const markdown = written.trim() ? written : keepMarker(id, node);
    return { id, node, markdown };
  });
}

export function documentToMarkdown(content: unknown) {
  return documentChunks(content)
    .map((chunk) => chunk.markdown)
    .join("\n\n");
}

const VISUAL_READ_LIMIT = 1_200;

/** The document to read whole: a long visual is named, and its source shows when its section is read. */
export function documentForReading(content: unknown) {
  return documentChunks(content)
    .map(({ id, node, markdown }) =>
      node.type === "visual" && markdown.length > VISUAL_READ_LIMIT
        ? `<!-- keep:${id} visual ${String(node.attrs?.title ?? "").replace(/--+|[<>]/g, "-")} (read its section for its HTML) -->`
        : markdown,
    )
    .join("\n\n");
}

function headingText(node: PmNode) {
  return serializeInline(node.content).replace(/[*_~=`]/g, "").trim();
}

export function documentOutline(doc: PmNode) {
  return (doc.content ?? []).flatMap((node, index) =>
    node.type === "heading"
      ? [{ id: blockIdOf(node, index), title: headingText(node), level: Number(node.attrs?.level) || 2 }]
      : [],
  );
}

function textNodes(node: PmNode): PmNode[] {
  return node.type === "text" ? [node] : (node.content ?? []).flatMap(textNodes);
}

/** The marks Markdown cannot say that cover every word of a block, like a Word paragraph's font. */
function wholeUnwrittenMarks(node: PmNode) {
  const texts = textNodes(node);
  if (!texts.length) return [];
  return (texts[0]!.marks ?? []).filter(
    (mark) =>
      !isWrittenMark(mark) &&
      texts.every((text) => text.marks?.some((other) => JSON.stringify(other) === JSON.stringify(mark))),
  );
}

/** A rewritten block keeps the look its words had all over: new words wear it too. */
function withWholeMarks(node: PmNode, marks: readonly PmMark[]): PmNode {
  if (!marks.length) return node;
  if (node.type === "text") {
    const own = node.marks ?? [];
    const combined = combineMarks(own, marks);
    return JSON.stringify(combined) === JSON.stringify(own) ? node : { ...node, marks: combined };
  }
  return node.content ? { ...node, content: node.content.map((child) => withWholeMarks(child, marks)) } : node;
}

/**
 * What the Markdown shows of a block (its alignment, being a caption) is what
 * it is: a rewrite that leaves {.center} out makes the block left-aligned again.
 */
function shownAttributesCleared(old: PmNode, next: PmNode): Record<string, unknown> {
  const cleared: Record<string, unknown> = {};
  const align = old.attrs?.textAlign;
  if (typeof align === "string" && ["center", "right", "justify"].includes(align) && !next.attrs?.textAlign) cleared.textAlign = null;
  if (next.type === "paragraph" && !next.attrs?.blockStyle) {
    if (old.attrs?.blockStyle === "caption") cleared.blockStyle = null;
    if (old.attrs?.styleId === "Caption") cleared.styleId = null;
  }
  return cleared;
}

/** The paragraph style a document's Word styles call "caption", if it has one. */
function captionStyleId(styles: unknown) {
  const paragraph = record(record(styles).paragraph);
  return Object.entries(paragraph).find(([, style]) => record(style).role === "caption")?.[0];
}

/**
 * A caption written in a document with Word styles is a paragraph in its
 * Caption style, so Word lists it as a caption; otherwise Spectra's own one.
 */
export function withCatalogueCaptions(nodes: PmNode[], styles: unknown): PmNode[] {
  const id = captionStyleId(styles);
  if (!id) return nodes;
  return nodes.map((node) =>
    node.type === "paragraph" && node.attrs?.blockStyle === "caption"
      ? { ...node, attrs: { ...node.attrs, blockStyle: null, styleId: id } }
      : node,
  );
}

/** Builds document content from Markdown, reusing unchanged nodes of `previous`. */
/** "Figure 1: …" beside a graph or picture, or "Table 1: …" beside a table, is its caption, said or not. */
function readsAsCaption(node: PmNode, beside: Array<PmNode | undefined>) {
  if (node.type !== "paragraph" || node.attrs?.blockStyle || node.attrs?.styleId) return false;
  const text = textNodes(node).map((part) => part.text ?? "").join("");
  const label = text.length <= 400 ? /^(Figure|Table)\s+\d+\s*[:.–—-]\s*\S/iu.exec(text)?.[1]?.toLowerCase() : undefined;
  if (!label) return false;
  return beside.some((near) =>
    label === "table"
      ? near?.type === "table"
      : near && (["chart", "visual", "image"].includes(near.type) || (near.content?.length === 1 && ["image", "nativeDocxImage"].includes(near.content[0]!.type))),
  );
}

const REFERENCE_LIST = /^(?:\d+[.)]?\s*)?(?:references?(?: list)?|bibliography|works cited|list of references|sources)$/iu;

/** Entries written into a reference list hang back half an inch, as APA, MLA and Chicago ask, or stand as the ones already there. */
function hangReferences(nodes: PmNode[], kept: ReadonlySet<string>) {
  for (let at = 0; at < nodes.length; at += 1) {
    if (nodes[at]!.type !== "heading" || !REFERENCE_LIST.test(headingText(nodes[at]!))) continue;
    let end = at + 1;
    while (end < nodes.length && nodes[end]!.type !== "heading") end += 1;
    const isKept = (node: PmNode) => kept.has(String(node.attrs?.blockId));
    const entries = nodes.slice(at + 1, end).filter((node) => node.type === "paragraph" && textNodes(node).length);
    const model = entries.find(isKept);
    const look = model ? { firstLineIndent: model.attrs?.firstLineIndent ?? null, indentLevel: model.attrs?.indentLevel ?? null } : { firstLineIndent: -36, indentLevel: 1 };
    for (const entry of entries)
      if (!isKept(entry) && !entry.attrs?.firstLineIndent && !entry.attrs?.textAlign) entry.attrs = { ...entry.attrs, ...look };
  }
}

export function documentFromMarkdown(
  markdown: string,
  previous?: unknown,
  ids: IdFactory = defaultIdFactory(),
  /** The Word styles a new document is created with. */
  styles?: unknown,
) {
  const before = previous ? documentChunks(previous) : [];
  const wordFile = Object.keys(record(record(previous).nativeBinding)).length > 0;
  // Markdown does not always read back as it was written: a trailing line break
  // or a Word table comes back reworded, or as several blocks. Each block is
  // known by how its own Markdown reads back, so one nobody touched is always
  // recognised, and stays exactly as it was.
  const readsBackAs = (markdown: string) => parseBlocks(markdown).map(serializeBlock);
  const byMarkdown = new Map<string, DocumentChunk[]>();
  let widest = 1;
  for (const chunk of before) {
    const pieces = KEEP_MARKER.test(chunk.markdown) ? [chunk.markdown] : readsBackAs(chunk.markdown);
    widest = Math.max(widest, pieces.length);
    for (const key of new Set([chunk.markdown, pieces.join(BLOCK_GAP)])) {
      const list = byMarkdown.get(key) ?? [];
      list.push(chunk);
      byMarkdown.set(key, list);
    }
  }
  const byId = new Map(before.map((chunk) => [chunk.id, chunk]));
  const oldIndex = new Map(before.map((chunk, index) => [chunk.id, index]));
  const used = new Set<string>();
  // Unchanged blocks are reused whole; the rest are written fresh for now.
  const entries: Array<{ node: PmNode; reused?: string }> = [];
  const parsedBlocks = parseBlocks(markdown);
  for (let at = 0; at < parsedBlocks.length; at += 1) {
    const parsed = parsedBlocks[at]!;
    if (parsed.type === "__keep") {
      const kept = byId.get(String(parsed.attrs?.id));
      if (!kept)
        throw new AuthoringError(
          `The marker keep:${String(parsed.attrs?.id)} does not match anything in this document. Keep markers can only stay or be deleted.`,
        );
      if (!used.has(kept.id)) {
        used.add(kept.id);
        entries.push({ node: kept.node, reused: kept.id });
      }
      continue;
    }
    let reusable: DocumentChunk | undefined;
    let span = 1;
    for (let width = Math.min(widest, parsedBlocks.length - at); width >= 1 && !reusable; width -= 1) {
      const key = parsedBlocks.slice(at, at + width).map(serializeBlock).join(BLOCK_GAP);
      reusable = byMarkdown.get(key)?.find((chunk) => !used.has(chunk.id));
      if (reusable) span = width;
    }
    if (reusable) {
      used.add(reusable.id);
      entries.push({ node: reusable.node, reused: reusable.id });
      at += span - 1;
      continue;
    }
    if (parsed.type !== "visual") {
      entries.push({ node: parsed });
      continue;
    }
    const html = drawIcons(settleLabels(String(parsed.attrs?.html ?? "")), "html");
    // A Word file keeps a figure as a picture (word-figures.ts), so it has to be one that can be drawn.
    if (wordFile) {
      try {
        plainFigure(html);
      } catch (error) {
        throw error instanceof FigureError ? new AuthoringError(`The visual${parsed.attrs?.title ? ` "${String(parsed.attrs.title)}"` : ""}: ${error.message}`) : error;
      }
    }
    entries.push({ node: { ...parsed, attrs: { ...parsed.attrs, html } } });
  }
  entries.forEach((entry, index) => {
    if (!entry.reused && readsAsCaption(entry.node, [entries[index - 1]?.node, entries[index + 1]?.node]))
      entry.node = { ...entry.node, attrs: { ...entry.node.attrs, blockStyle: "caption" } };
  });
  // A rewritten block is still the block it replaced: the old block of the
  // same kind in the same place between unchanged neighbours keeps its id and
  // what Markdown cannot say, so comments, history and anyone's caret on it
  // stay with it.
  const nodes: PmNode[] = [];
  const recounted = new Set<PmNode>();
  let lastAnchor = -1;
  entries.forEach((entry, index) => {
    if (entry.reused) {
      lastAnchor = Math.max(lastAnchor, oldIndex.get(entry.reused) ?? lastAnchor);
      nodes.push(entry.node);
      return;
    }
    const nextReused = entries.slice(index + 1).find((later) => later.reused)?.reused;
    const nextAnchor = nextReused !== undefined ? (oldIndex.get(nextReused) ?? before.length) : before.length;
    const end = nextAnchor > lastAnchor ? nextAnchor : before.length;
    const replaced = before
      .slice(lastAnchor + 1, end)
      .find((chunk) => !used.has(chunk.id) && chunk.node.type === entry.node.type);
    if (replaced) {
      used.add(replaced.id);
      lastAnchor = oldIndex.get(replaced.id) ?? lastAnchor;
      const rewritten = { ...entry.node, attrs: { ...(replaced.node.attrs ?? {}), ...shownAttributesCleared(replaced.node, entry.node), ...(entry.node.attrs ?? {}), blockId: replaced.id } };
      const next = withWholeMarks(withLookOfOldWords(rewritten, replaced.node), wholeUnwrittenMarks(replaced.node));
      if (captionNumberIn(replaced.node)) recounted.add(next);
      nodes.push(next);
      return;
    }
    let id = ids("block");
    while (used.has(id) || byId.has(id)) id = ids("block");
    used.add(id);
    nodes.push({ ...entry.node, attrs: { ...(entry.node.attrs ?? {}), blockId: id } });
  });
  hangReferences(nodes, new Set(entries.flatMap((entry) => entry.reused ?? [])));
  if (!nodes.length) nodes.push({ type: "paragraph", attrs: { blockId: ids("block") } });
  const base = record(previous);
  const catalogue = base.styles ?? styles;
  const captionId = captionStyleId(catalogue);
  // A caption's number is Word's own in a Word file; elsewhere it is the words as written.
  const isCaption = (node: PmNode) => recounted.has(node) || node.attrs?.blockStyle === "caption" || (captionId !== undefined && node.attrs?.styleId === captionId);
  const counted = wordFile ? withCountedCaptions(nodes, isCaption, ids) : nodes;
  const contents = withContents(counted, ids, catalogue).map((node) =>
    typeof node.attrs?.blockId === "string" && node.attrs.blockId ? node : { ...node, attrs: { ...(node.attrs ?? {}), blockId: ids("block") } });
  const doc: PmNode & { content: PmNode[] } = { type: "doc", content: withCatalogueCaptions(contents, catalogue) };
  const { tiptap: _tiptap, blocks: _blocks, outline: _outline, ...rest } = base;
  return {
    ...rest,
    tiptap: doc,
    blocks: documentBlocksFromJson(doc),
    outline: documentOutline(doc),
  };
}

// ---------------------------------------------------------------- edits

export type DocumentEditOp =
  | { op: "replace"; find?: string; from?: string; to?: string; replace?: string; all?: boolean }
  | { op: "insert"; markdown: string; after?: string; before?: string; position?: "start" | "end" }
  | { op: "move_section"; heading: string; after?: string; before?: string; position?: "start" | "end" }
  | { op: "delete_section"; heading: string }
  | { op: "rewrite"; markdown: string };

type Section = { start: number; end: number; level: number; title: string };

function lineOffsets(markdown: string) {
  const offsets: number[] = [];
  let offset = 0;
  for (const line of markdown.split("\n")) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  return offsets;
}

function normaliseTitle(value: string) {
  return value
    .replace(/^#+\s*/, "")
    .replace(/[*_~=`]/g, "")
    .trim()
    .toLowerCase();
}

function sections(markdown: string): Section[] {
  const lines = markdown.split("\n");
  const offsets = lineOffsets(markdown);
  const headings: Array<{ line: number; level: number; title: string }> = [];
  let fenced = false;
  lines.forEach((line, index) => {
    if (/^ {0,3}(```|~~~)/.test(line)) fenced = !fenced;
    const match = !fenced && /^(#{1,6})\s+(.*)$/.exec(line);
    if (match) headings.push({ line: index, level: Math.min(3, match[1]!.length), title: match[2]!.trim() });
  });
  return headings.map((heading, index) => {
    const next = headings.slice(index + 1).find((candidate) => candidate.level <= heading.level);
    return {
      start: offsets[heading.line]!,
      end: next ? offsets[next.line]! : markdown.length,
      level: heading.level,
      title: heading.title,
    };
  });
}

function findSection(markdown: string, heading: string, label: string): Section {
  const wanted = normaliseTitle(heading);
  const all = sections(markdown);
  const exact = all.filter((section) => normaliseTitle(section.title) === wanted);
  const matches = exact.length ? exact : all.filter((section) => normaliseTitle(section.title).includes(wanted));
  if (matches.length === 1) return matches[0]!;
  const titles = all.map((section) => `"${section.title}"`).join(", ") || "none";
  if (!matches.length)
    throw new AuthoringError(`${label}: no heading matches "${heading}". Headings: ${titles}.`);
  throw new AuthoringError(`${label}: "${heading}" matches ${matches.length} headings. Use the full heading text.`);
}

/** The Markdown of one section (its heading and everything under it). */
export function documentSectionMarkdown(markdown: string, heading: string) {
  const section = findSection(markdown, heading, "read");
  return markdown.slice(section.start, section.end).trim();
}

/** Where a place named by a heading, or failing that by unique text, begins and ends. */
function anchored(markdown: string, anchor: string, label: string) {
  const all = sections(markdown);
  const wanted = normaliseTitle(anchor);
  const exact = all.filter((section) => normaliseTitle(section.title) === wanted);
  const headed = exact.length ? exact : all.filter((section) => normaliseTitle(section.title).includes(wanted));
  if (headed.length === 1) return headed[0]!;
  const found = locateAll(markdown, anchor, "prose");
  if (found.length === 1) {
    const before = markdown.lastIndexOf("\n\n", found[0]!.start);
    const after = markdown.indexOf("\n\n", found[0]!.end);
    return { start: before < 0 ? 0 : before + 2, end: after < 0 ? markdown.length : after };
  }
  if (headed.length > 1 || found.length > 1)
    throw new AuthoringError(`${label}: "${anchor}" matches more than one place. Quote more of the text, or the full heading.`);
  const closest = closestText(markdown, anchor);
  throw new AuthoringError(
    `${label}: "${anchor}" is neither a heading nor text in the document.${closest ? ` The closest text is: "${closest}".` : ""} Headings: ${all.map((section) => `"${section.title}"`).join(", ") || "none"}.`,
  );
}

function insertionPoint(
  markdown: string,
  target: { after?: string; before?: string; position?: "start" | "end" },
  label: string,
) {
  if (target.after) return anchored(markdown, target.after, label).end;
  if (target.before) return anchored(markdown, target.before, label).start;
  if (target.position === "start") return 0;
  return markdown.length;
}

function spliceBlock(markdown: string, at: number, block: string) {
  const head = markdown.slice(0, at).replace(/\s+$/, "");
  const tail = markdown.slice(at).trim();
  return [head, block.trim(), tail].filter(Boolean).join("\n\n");
}

/**
 * A passage never ends on a heading: `to: "Conclusion"` means as far as it. The
 * heading, and so what stands under it, stays unless the new text brings it again.
 */
function upToHeading(markdown: string, range: { start: number; end: number }, replacement: string) {
  const line = markdown.lastIndexOf("\n", range.end - 1) + 1;
  const heading = line > range.start ? sections(markdown).find((section) => section.start === line) : undefined;
  if (!heading || sections(replacement).some((section) => normaliseTitle(section.title) === normaliseTitle(heading.title))) return range;
  return { start: range.start, end: markdown.slice(0, line).trimEnd().length };
}

/**
 * An ending that only stands further down takes the next headings with it. New
 * text without a heading of its own was never meant for that, so it is asked again.
 */
function withinItsSection(markdown: string, range: { start: number; end: number }, op: { to?: string; replace?: string }, label: string) {
  if (!op.replace?.trim()) return range;
  const lost = sections(markdown).filter((section) => section.start > range.start && section.start < range.end);
  const written = sections(op.replace).length - (sections(markdown).some((section) => section.start === range.start) ? 1 : 0);
  if (lost.length && written <= 0)
    throw new AuthoringError(
      `${label}: \`to\` ("${op.to}") was first found under "${lost.at(-1)!.title}", so this would also take out the heading${lost.length > 1 ? "s" : ""} ${lost.map((section) => `"${section.title}"`).join(", ")}. Quote the last words of the passage as they stand, or write the headings again in \`replace\`. This edit was left out.`,
    );
  return range;
}

/** Applies edits to the document's Markdown. Throws naming the failing op. */
export function applyDocumentEdits(markdown: string, ops: DocumentEditOp[]) {
  let text = markdown;
  ops.forEach((op, index) => {
    const label = `Edit ${index + 1} (${op.op})`;
    switch (op.op) {
      case "replace": {
        const ranges = resolveRanges(text, op, label, "prose", "the document");
        const passage = op.to === undefined ? ranges : ranges.map((range) => withinItsSection(text, upToHeading(text, range, op.replace ?? ""), op, label));
        text = spliceRanges(text, passage, op.replace ?? "");
        break;
      }
      case "insert": {
        if (!op.markdown?.trim()) throw new AuthoringError(`${label}: \`markdown\` is empty.`);
        text = spliceBlock(text, insertionPoint(text, op, label), op.markdown);
        break;
      }
      case "move_section": {
        const section = findSection(text, op.heading, label);
        const body = text.slice(section.start, section.end);
        const without = `${text.slice(0, section.start)}${text.slice(section.end)}`;
        if ((op.after && normaliseTitle(op.after) === normaliseTitle(section.title)) ||
            (op.before && normaliseTitle(op.before) === normaliseTitle(section.title)))
          throw new AuthoringError(`${label}: a section cannot move relative to itself.`);
        text = spliceBlock(without, insertionPoint(without, op, label), body);
        break;
      }
      case "delete_section": {
        const section = findSection(text, op.heading, label);
        text = [text.slice(0, section.start).replace(/\s+$/, ""), text.slice(section.end).replace(/^\s+/, "")]
          .filter(Boolean)
          .join("\n\n");
        break;
      }
      case "rewrite": {
        text = op.markdown ?? "";
        break;
      }
      default:
        throw new AuthoringError(`${label}: unknown operation. Use replace, insert, move_section, delete_section or rewrite.`);
    }
  });
  return text;
}

// ---------------------------------------------------------------- readback

function words(text: string) {
  return text.split(/\s+/).filter(Boolean).length;
}

/** What the model sees after a create or edit: shape, problems, changed parts. */
export function documentReadback(content: unknown, previous?: unknown) {
  const chunks = documentChunks(content);
  // A rewritten block keeps its id, so a change is a block whose text moved on.
  const beforeById = new Map(previous ? documentChunks(previous).map((chunk) => [chunk.id, chunk.markdown]) : []);
  const shown = ({ node, markdown }: DocumentChunk) => {
    const chart = node.type === "chart" ? documentChartOf(node.attrs?.data) : null;
    return node.type === "visual" ? `(visual: ${String(node.attrs?.title ?? "")})` : chart ? `(${chartDescription(chart)})` : markdown;
  };
  const markdown = chunks.map(shown).join("\n\n");
  const lines: string[] = [];
  const outline = documentOutline(documentContentToProseMirrorJson(content) as PmNode);
  lines.push(
    `${pagesNote(content)} ${chunks.length} blocks, about ${words(markdown)} words${outline.length ? `. Outline: ${outline.map((entry) => `${"#".repeat(entry.level)} ${entry.title}`).join(" / ")}` : ""}.`,
  );
  const problems: string[] = [];
  chunks.forEach((chunk, index) => {
    if (KEEP_MARKER.test(chunk.markdown)) return;
    const bare = chunk.markdown.replace(/^#+\s*|^[-*>]\s*|\[[ x]\]\s*/gm, "").trim();
    if (!bare && chunk.node.type !== "horizontalRule" && !(index === 0 && chunks.length === 1))
      problems.push(`block ${index + 1} (${chunk.node.type}) is empty`);
  });
  if (problems.length) lines.push(`Empty: ${problems.join("; ")}.`);
  if (previous) {
    const now = new Set(outline.flatMap((entry) => [entry.id, normaliseTitle(entry.title)]));
    const gone = documentOutline(documentContentToProseMirrorJson(previous) as PmNode).filter((entry) => entry.title && !now.has(entry.id) && !now.has(normaliseTitle(entry.title)));
    if (gone.length) lines.push(`Headings taken out: ${gone.map((entry) => `"${entry.title}"`).join(", ")}. Put back any the user did not ask to lose.`);
    const changed = chunks.filter((chunk) => beforeById.get(chunk.id) !== chunk.markdown);
    lines.push(
      changed.length
        ? `Changed or new blocks:\n${truncate(changed.map(shown).join("\n\n"), 2_400)}`
        : "No block changed.",
    );
  } else lines.push(`Content:\n${truncate(markdown, 2_400)}`);
  return lines.join("\n");
}
