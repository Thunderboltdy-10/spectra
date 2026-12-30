/*
 * What of a work an embed shows. A work made of parts (a notebook's pages, a
 * deck's slides, a quiz's questions, a code project's pages) is shown one part
 * at a time with a stepper, all of them one after another, or only the parts
 * chosen for that place. The choice lives in the embed's display preferences.
 */

import { withoutTags } from "./markup";
import { wordsWithoutEmbeds } from "./text-embeds";

export type EmbedSection = { id: string; name: string };

/** One part at a time with a stepper, every part in order, or only the chosen parts. */
export const EMBED_SHOWS = ["one", "all", "section"] as const;
export type EmbedShow = (typeof EMBED_SHOWS)[number];

/**
 * What an embed was asked to show: its parts, and of a spreadsheet, instead of
 * whole sheets, one graph (by id) or some cells ("Results!A1:C9").
 */
export type EmbedShown = { show: EmbedShow; sections: string[]; range?: string; chart?: string };

type Json = Record<string, unknown>;

const record = (value: unknown): Json =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
const records = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record) : []);

const MOST_SECTIONS = 400;
const NAME_LENGTH = 72;

function words(value: unknown): string {
  const text =
    typeof value === "string"
      ? value
      : Array.isArray(value)
        ? value.map(words).join("")
        : value && typeof value === "object"
          ? words((value as Json).text ?? (value as Json).content)
          : "";
  return withoutTags(wordsWithoutEmbeds(text), " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function named(value: unknown, fallback: string) {
  const name = words(value).replace(/^[#\s]+/, "").replace(/\*\*|__/g, "");
  return (name.length > NAME_LENGTH ? `${name.slice(0, NAME_LENGTH - 1)}…` : name) || fallback;
}

/** A part's id: its own, or its place when the work gives its parts none. */
function idOf(part: Json, prefix: string, index: number) {
  return typeof part.id === "string" && part.id ? part.id : `${prefix}${index}`;
}

const numbered = (parts: Json[], prefix: string, name: (part: Json, index: number) => string): EmbedSection[] =>
  parts.slice(0, MOST_SECTIONS).map((part, index) => ({ id: idOf(part, prefix, index), name: name(part, index) }));

/** The pages of a code project: its HTML pages, or the React files that start a page of their own. */
export function codePages(content: unknown): EmbedSection[] {
  const code = record(content);
  const files = records(code.files);
  const pages =
    code.runtime === "react"
      ? files.filter(
          (file) =>
            file.id === code.entryFileId ||
            (/\.(?:tsx|jsx|ts|js)$/i.test(String(file.path ?? "")) &&
              /\b(?:createRoot|hydrateRoot)\s*\(/.test(String(file.source ?? ""))),
        )
      : code.runtime === "browser"
        ? files.filter((file) => /\.html?$/i.test(String(file.path ?? "")))
        : [];
  if (pages.length < 2) return [];
  const entry = pages.findIndex((file) => file.id === code.entryFileId);
  const ordered = entry > 0 ? [pages[entry]!, ...pages.filter((_, index) => index !== entry)] : pages;
  return ordered.slice(0, MOST_SECTIONS).map((file, index) => {
    const path = String(file.path ?? "");
    const title = /<title[^>]{0,400}>([\s\S]{0,4000}?)<\/title>/i.exec(String(file.source ?? ""))?.[1];
    const base = (path.split("/").pop() ?? path).replace(/\.\w+$/, "").replace(/[-_]+/g, " ");
    return { id: String(file.id ?? path), name: named(title, named(base, `Page ${index + 1}`)) };
  });
}

/** The page a link in another of the project's pages leads to. */
export function codePageLinked(content: unknown, fromPageId: string | undefined, href: string): string | undefined {
  const code = record(content);
  const files = records(code.files);
  const from = String(files.find((file) => file.id === (fromPageId ?? code.entryFileId))?.path ?? "");
  const parts = href.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const raw of href.split(/[?#]/, 1)[0]!.split("/")) {
    // A link writes a space in a name as %20; the file is named with the space.
    let part = raw;
    try {
      part = decodeURIComponent(raw);
    } catch {
      // A stray % stays as written.
    }
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  const path = parts.join("/").toLowerCase();
  const file = files.find((entry) => String(entry.path ?? "").toLowerCase() === path);
  return codePages(content).find((page) => page.id === file?.id)?.id;
}

/**
 * The project as it runs from one of its pages: that page starts it, and the
 * other HTML pages stand aside so the sandbox opens the one asked for.
 */
export function codeAtPage<T extends { runtime: string; entryFileId: string; files: Array<{ id: string; path: string }> }>(content: T, pageId: string | undefined): T {
  if (!pageId || !codePages(content).some((page) => page.id === pageId)) return content;
  return {
    ...content,
    entryFileId: pageId,
    files:
      content.runtime === "browser"
        ? content.files.filter((file) => file.id === pageId || !/\.html?$/i.test(file.path))
        : content.files,
  };
}

/** A document's blocks gathered under their top headings; what comes before the first is its opening. */
export function documentSections(blocks: readonly unknown[]): Array<EmbedSection & { from: number; to: number }> {
  const rows = blocks.map(record);
  // A heading's level can be told only by its Word style ("Heading2").
  const levelOf = (block: Json) => {
    const attrs = record(block.attrs);
    return Number(block.level ?? attrs.level ?? /^Heading([1-6])$/i.exec(String(block.styleId ?? attrs.styleId ?? ""))?.[1] ?? 1) || 1;
  };
  const isHeading = (block: Json) => block.type === "heading" && Boolean(words(block.text ?? block.content));
  const headings = rows.flatMap((block, index) => (isHeading(block) ? [{ index, level: levelOf(block) }] : []));
  if (!headings.length) return [];
  // A single title over everything is not a section: the headings under it are.
  const levels = [...new Set(headings.map((heading) => heading.level))].sort((a, b) => a - b);
  const level = levels.find((candidate) => headings.filter((heading) => heading.level <= candidate).length > 1) ?? levels[0]!;
  // A heading with nothing under it (a title over the first part) opens the next part rather than being a page alone.
  const starts = headings
    .filter((heading) => heading.level <= level)
    .map((heading) => heading.index)
    .filter((start, index, all) => index === 0 || rows.slice(all[index - 1]! + 1, start).some((block) => words(block.text ?? block.content)));
  if (starts.length < 2) return [];
  const opening = rows.slice(0, starts[0]!).some((block) => words(block.text ?? block.content));
  const bounds = (opening ? [0, ...starts] : starts).map((from, index, all) => ({ from, to: all[index + 1] ?? rows.length }));
  return bounds.slice(0, MOST_SECTIONS).map(({ from, to }, index) => {
    const block = rows[from]!;
    const id = typeof block.id === "string" ? block.id : record(block.attrs).blockId;
    return {
      id: typeof id === "string" && id ? id : `h${index}`,
      name: opening && index === 0 ? "Opening" : named(block.text ?? block.content, `Section ${index + 1}`),
      from,
      to,
    };
  });
}

/** A document's blocks, or the page's own nodes where it was written without them. */
function documentBlocks(value: Json): readonly unknown[] {
  if (Array.isArray(value.blocks) && value.blocks.length) return value.blocks;
  return records(record(value.tiptap).content);
}

/** The parts of a work an embed can show on their own. Empty when it has only one. */
export function embedSections(type: string, content: unknown): EmbedSection[] {
  const value = record(content);
  const sections = (() => {
    switch (type) {
      case "document":
        return documentSections(documentBlocks(value)).map(({ id, name }) => ({ id, name }));
      case "whiteboard":
        return numbered(records(value.pages), "page", (page, index) => named(page.name, `Page ${index + 1}`));
      case "presentation":
        return numbered(records(value.slides), "slide", (slide, index) => named(slide.title ?? slide.name, `Slide ${index + 1}`));
      case "flashcard_deck":
        return numbered(records(value.cards), "c", (card, index) => named(card.front, `Card ${index + 1}`));
      case "quiz":
        return numbered(records(value.questions), "q", (question, index) => named(question.prompt, `Question ${index + 1}`));
      case "sheets":
        return numbered(records(value.sheets).filter((sheet) => sheet.hidden !== true && sheet.visible !== false), "sheet", (sheet, index) => named(sheet.name, `Sheet ${index + 1}`));
      case "code":
        return codePages(value);
      default:
        return [];
    }
  })();
  return sections.length > 1 ? sections : [];
}

const NOUNS: Record<string, [one: string, many: string]> = {
  document: ["section", "sections"],
  whiteboard: ["page", "pages"],
  presentation: ["slide", "slides"],
  flashcard_deck: ["card", "cards"],
  quiz: ["question", "questions"],
  sheets: ["sheet", "sheets"],
  code: ["page", "pages"],
};

/** What a type calls its parts: "slide", "slides". */
export function sectionNoun(type: string, many = false) {
  return NOUNS[type]?.[many ? 1 : 0] ?? (many ? "parts" : "part");
}

/** Whether a type has parts to choose between at all. */
export function hasSections(type: string) {
  return type in NOUNS;
}

const RANGE = /^\$?[A-Z]{1,3}\$?[0-9]{1,7}(?::\$?[A-Z]{1,3}\$?[0-9]{1,7})?$/i;

/** Cells as an embed keeps them: the sheet's name, plain, and the range ("Results!A1:C9"); null when it names no cells. */
export function sheetRange(value: unknown): { sheet?: string; cells: string } | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/^=/, "");
  const at = text.lastIndexOf("!");
  const cells = text.slice(at + 1).replaceAll("$", "").toUpperCase();
  if (!RANGE.test(cells)) return null;
  const sheet = at > 0 ? text.slice(0, at).trim().replace(/^'|'$/g, "").replaceAll("''", "'") : undefined;
  return { ...(sheet ? { sheet } : {}), cells };
}

/** The graphs of a spreadsheet, with the sheet each lies on. */
export function sheetGraphs(content: unknown): Array<EmbedSection & { sheet: string }> {
  let number = 0;
  return records(record(content).sheets).flatMap((sheet, index) =>
    records(sheet.charts).flatMap((chart) => {
      number += 1;
      return typeof chart.id === "string" && chart.id
        ? [{ id: chart.id, name: named(chart.title, `Graph ${number}`), sheet: named(sheet.name, `Sheet ${index + 1}`) }]
        : [];
    }),
  );
}

/** The graph an id, a title or a number names. */
export function sheetGraph(content: unknown, wanted: string) {
  return findSection(sheetGraphs(content), wanted) as ReturnType<typeof sheetGraphs>[number] | undefined;
}

/** The embed's choice as kept in its display preferences. */
export function embedShown(displayPreferences: unknown): EmbedShown {
  const value = record(displayPreferences);
  if (typeof value.chart === "string" && value.chart) return { show: "one", sections: [], chart: value.chart };
  if (sheetRange(value.range)) return { show: "one", sections: [], range: String(value.range) };
  const sections = Array.isArray(value.sections) ? value.sections.filter((id): id is string => typeof id === "string" && Boolean(id)) : [];
  const show = EMBED_SHOWS.find((candidate) => candidate === value.show) ?? "one";
  return show === "section" && !sections.length ? { show: "one", sections: [] } : { show, sections: show === "section" ? sections : [] };
}

/** The preferences with a new choice, everything else in them kept. */
export function withEmbedShown(displayPreferences: unknown, shown: { show: EmbedShow; sections?: readonly string[]; range?: string; chart?: string }): Json {
  const { sections: _sections, range: _range, chart: _chart, ...kept } = record(displayPreferences);
  return {
    ...kept,
    show: shown.show,
    ...(shown.show === "section" && shown.sections?.length ? { sections: [...shown.sections] } : {}),
    ...(shown.chart ? { chart: shown.chart } : shown.range ? { range: shown.range } : {}),
  };
}

/** A size given to an embed by hand, in the page's own pixels. A side left out follows from what it shows. */
export type EmbedSize = { width?: number; height?: number };
const SMALLEST = { width: 160, height: 90 };
const LARGEST = 4_000;

export function embedSize(displayPreferences: unknown): EmbedSize {
  const { width, height } = record(displayPreferences);
  const side = (value: unknown, least: number) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(Math.min(LARGEST, Math.max(least, value))) : undefined;
  const wide = side(width, SMALLEST.width);
  const tall = side(height, SMALLEST.height);
  return { ...(wide ? { width: wide } : {}), ...(tall ? { height: tall } : {}) };
}

/** The preferences with a new size; nothing given is its own size again. */
export function withEmbedSize(displayPreferences: unknown, size: EmbedSize): Json {
  const { width: _width, height: _height, ...kept } = record(displayPreferences);
  return { ...kept, ...embedSize(size) };
}

/** The part an id, a name or a number names. */
function findSection(sections: readonly EmbedSection[], wanted: string) {
  const plain = (value: string) => value.trim().toLowerCase();
  return (
    sections.find((section) => section.id === wanted) ??
    sections.find((section) => plain(section.name) === plain(wanted)) ??
    (/^\d+$/.test(wanted.trim()) ? sections[Number(wanted.trim()) - 1] : undefined) ??
    sections.find((section) => plain(section.name).includes(plain(wanted)))
  );
}

/**
 * The parts to draw and whether they are stepped through. Parts chosen and
 * since deleted drop out; with none left the whole work shows again.
 */
export function shownSections(sections: readonly EmbedSection[], shown: EmbedShown): { sections: EmbedSection[]; step: boolean } {
  if (shown.show === "all") return { sections: [...sections], step: false };
  if (shown.show === "section") {
    const chosen = [...new Set(shown.sections.flatMap((wanted) => findSection(sections, wanted) ?? []))];
    if (chosen.length) return { sections: chosen, step: false };
  }
  return { sections: [...sections], step: sections.length > 1 };
}

/** The sections named by ids or by their names, in the order asked for; throws naming what exists. */
export function resolveSections(type: string, content: unknown, wanted: readonly string[]): string[] {
  const sections = embedSections(type, content);
  return wanted.map((entry) => {
    const match = findSection(sections, entry);
    if (!match)
      throw new Error(
        sections.length
          ? `No ${sectionNoun(type)} "${entry}". It has: ${sections.slice(0, 30).map((section) => `"${section.name}"`).join(", ")}.`
          : `This ${type.replaceAll("_", " ")} has only one ${sectionNoun(type)}, so it always shows whole.`,
      );
    return match.id;
  });
}

/**
 * What was asked of an embed, checked against the work: the sections named, or
 * how all of them show. A work whose words are kept apart from its record is
 * taken at its word, as its sections are only known once it is read.
 */
export function resolveShown(
  type: string,
  content: unknown,
  asked: { show?: EmbedShow; sections?: readonly string[]; range?: string; chart?: string },
  /** Where the work itself is kept: on a computer, its record here holds only a stand-in. */
  home?: string,
): EmbedShown | undefined {
  if (asked.chart || asked.range) {
    if (type !== "sheets") throw new Error("Only a spreadsheet has graphs and cells to show. Use sections for the parts of other artifacts.");
    const value = record(content);
    const known = home !== "device" && records(value.sheets).length > 0;
    if (asked.chart) {
      const graphs = sheetGraphs(value);
      const graph = sheetGraph(value, asked.chart);
      if (!graph && known)
        throw new Error(graphs.length ? `No graph "${asked.chart}". It has: ${graphs.map((entry) => `"${entry.name}"`).join(", ")}.` : "This spreadsheet has no graph yet. Add one to it first, then embed it.");
      return { show: "one", sections: [], chart: graph?.id ?? asked.chart };
    }
    const range = sheetRange(asked.range);
    if (!range) throw new Error(`"${asked.range}" names no cells. Write them as "Results!A1:C9".`);
    const sheet = range.sheet && known ? records(value.sheets).find((entry) => String(entry.name).toLowerCase() === range.sheet!.toLowerCase()) : undefined;
    if (range.sheet && known && !sheet) throw new Error(`No sheet "${range.sheet}". It has: ${records(value.sheets).map((entry) => `"${String(entry.name)}"`).join(", ")}.`);
    const name = sheet ? String(sheet.name) : range.sheet;
    return { show: "one", sections: [], range: name ? `${name}!${range.cells}` : range.cells };
  }
  if (asked.sections?.length && type === "resource") {
    // A file's pages are known by their number; how many it has is known once it is opened.
    const pages = asked.sections.map((entry) => /\d+/.exec(entry)?.[0]);
    if (pages.some((page) => !page || Number(page) < 1)) throw new Error("Name a file's pages by number, like \"3\".");
    return { show: "section", sections: pages.map((page) => String(Number(page))) };
  }
  if (asked.sections?.length) {
    const value = record(content);
    const unread = home === "device" || type === "document" && !documentBlocks(value).length;
    return { show: "section", sections: unread ? [...asked.sections] : resolveSections(type, content, asked.sections) };
  }
  if (asked.show === "section") throw new Error(`Say which ${sectionNoun(type, true)} to show, in sections.`);
  return asked.show ? { show: asked.show, sections: [] } : undefined;
}
