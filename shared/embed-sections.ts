/*
 * What of a work an embed shows. A work made of parts (a notebook's pages, a
 * deck's slides, a quiz's questions, a code project's pages) is shown one part
 * at a time with a stepper, all of them one after another, or only the parts
 * chosen for that place. The choice lives in the embed's display preferences.
 */

export type EmbedSection = { id: string; name: string };

/** One part at a time with a stepper, every part in order, or only the chosen parts. */
export const EMBED_SHOWS = ["one", "all", "section"] as const;
export type EmbedShow = (typeof EMBED_SHOWS)[number];

export type EmbedShown = { show: EmbedShow; sections: string[] };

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
  return text
    .replace(/<[^>]*>/g, " ")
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
    const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(file.source ?? ""))?.[1];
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

/** The parts of a work an embed can show on their own. Empty when it has only one. */
export function embedSections(type: string, content: unknown): EmbedSection[] {
  const value = record(content);
  const sections = (() => {
    switch (type) {
      case "document":
        return documentSections(Array.isArray(value.blocks) ? value.blocks : []).map(({ id, name }) => ({ id, name }));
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

/** The embed's choice as kept in its display preferences. */
export function embedShown(displayPreferences: unknown): EmbedShown {
  const value = record(displayPreferences);
  const sections = Array.isArray(value.sections) ? value.sections.filter((id): id is string => typeof id === "string" && Boolean(id)) : [];
  const show = EMBED_SHOWS.find((candidate) => candidate === value.show) ?? "one";
  return show === "section" && !sections.length ? { show: "one", sections: [] } : { show, sections: show === "section" ? sections : [] };
}

/** The preferences with a new choice, everything else in them kept. */
export function withEmbedShown(displayPreferences: unknown, shown: { show: EmbedShow; sections?: readonly string[] }): Json {
  const next: Json = { ...record(displayPreferences), show: shown.show };
  if (shown.show === "section" && shown.sections?.length) next.sections = [...shown.sections];
  else delete next.sections;
  return next;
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
  asked: { show?: EmbedShow; sections?: readonly string[] },
): EmbedShown | undefined {
  if (asked.sections?.length) {
    const value = record(content);
    const unread = type === "document" && !(Array.isArray(value.blocks) && value.blocks.length);
    return { show: "section", sections: unread ? [...asked.sections] : resolveSections(type, content, asked.sections) };
  }
  if (asked.show === "section") throw new Error(`Say which ${sectionNoun(type, true)} to show, in sections.`);
  return asked.show ? { show: asked.show, sections: [] } : undefined;
}
