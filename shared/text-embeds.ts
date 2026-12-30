/*
 * Artifacts embedded in the words of another: a quiz question, a card's face,
 * a task's description. These words are stored as text (their field's HTML,
 * or Markdown), so the embed is written in it. In HTML it is the same element
 * a document's embed is; in Markdown a line of its own, `[[embed:id|artifact]]`.
 */

/** The kinds of artifact whose text holds embeds. */
export const TEXT_HOLDS_EMBEDS: ReadonlySet<string> = new Set(["quiz", "flashcard_deck", "planner_task"]);

/** The fields of them written as text an embed can stand in. */
export const EMBED_FIELDS: Record<string, readonly string[]> = {
  quiz: ["prompt", "explanation"],
  flashcard_deck: ["front", "back", "explanation"],
  planner_task: ["description"],
};

export type TextEmbed = { embedId: string; /** The artifact it shows. */ workId?: string };

/**
 * One embed as it is written: its element, whose quoted values may hold a ">", or its line of Markdown.
 * An id holds no "[", so a long run of openings that never close is read once, not once for each of them.
 */
const WRITTEN = /<div\b(?:[^<>"]|"[^"]*")*>[^<]*<\/div>|\[\[embed:([^[\]|]+)(?:\|([^[\]]*))?\]\]/g;
const attribute = (element: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`, "i").exec(element)?.[1] || undefined;
const mayHold = (text: string) => text.includes("data-spectra-reference") || text.includes("[[embed:");
const inHtml = (text: string) => /^\s*<[a-z]/i.test(text);

/** The text with each of its embeds as `change` writes it. */
export function replaceTextEmbeds(text: string, change: (embed: TextEmbed, written: string, at: number) => string): string {
  if (!mayHold(text)) return text;
  return text.replace(WRITTEN, (written: string, id: string | undefined, work: string | undefined, at: number) => {
    if (id) return change({ embedId: id, ...(work ? { workId: work } : {}) }, written, at);
    if (!/\sdata-spectra-reference(?=[\s=>])/.test(written)) return written;
    const embedId = attribute(written, "data-reference-id") ?? attribute(written, "embedid") ?? "";
    const workId = attribute(written, "sourceartifactid");
    return change({ embedId, ...(workId ? { workId } : {}) }, written, at);
  });
}

/** Every string in some content, however deep. */
function changed(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) {
    const next = value.map((item) => changed(item, change));
    return next.some((item, index) => item !== value[index]) ? next : value;
  }
  if (!value || typeof value !== "object") return value;
  let differs = false;
  const next = Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const now = changed(item, change);
    differs ||= now !== item;
    return [key, now];
  }));
  return differs ? next : value;
}

/** The embeds written in this content, in order, as often as they stand there. */
export function textEmbeds(content: unknown): TextEmbed[] {
  const found: TextEmbed[] = [];
  changed(content, (text) => replaceTextEmbeds(text, (embed, written) => {
    if (embed.embedId) found.push(embed);
    return written;
  }));
  return found;
}

/** Which embeds are written in this content, each once. */
export const textEmbedIds = (content: unknown) => [...new Set(textEmbeds(content).map(({ embedId }) => embedId))];

/** The content without this embed, the same object when it isn't in it. */
export function withoutTextEmbed<T>(content: T, embedId: string): T {
  return changed(content, (text) => (text.includes(embedId) ? replaceTextEmbeds(text, (embed, written) => (embed.embedId === embedId ? "" : written)) : text)) as T;
}

/** The content with each embed's record replaced: a copy holds embeds of its own. One given none is left out. */
export function withTextEmbeds<T>(content: T, given: ReadonlyMap<string, string | null>): T {
  return changed(content, (text) => replaceTextEmbeds(text, ({ embedId }, written) => {
    const next = given.get(embedId);
    return next === undefined ? written : next === null ? "" : written.split(embedId).join(next);
  })) as T;
}

/** Every embed some content holds, in its words or as a block, a shape or a slide's object of its own. */
export function heldEmbedIds(content: unknown): string[] {
  const found = new Set(textEmbedIds(content));
  const look = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(look);
    if (!value || typeof value !== "object") return;
    const { embedId } = value as { embedId?: unknown };
    if (typeof embedId === "string" && embedId) found.add(embedId);
    Object.values(value).forEach(look);
  };
  look(content);
  return [...found];
}

/** The content of a copy, its embeds naming the records `given` for them and the artifact they stand in now. */
export function withOwnEmbeds<T>(content: T, given: Readonly<Record<string, string>>, hostId: string): T {
  const own = (value: unknown): unknown => {
    if (typeof value === "string")
      return replaceTextEmbeds(value, ({ embedId }, written) => (given[embedId] ? written.split(embedId).join(given[embedId]).replace(/(\scontainerid=")[^"]*"/i, `$1${hostId}"`) : written));
    if (Array.isArray(value)) return value.map(own);
    if (!value || typeof value !== "object") return value;
    const next = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, own(item)]));
    const mine = typeof next.embedId === "string" ? given[next.embedId] : undefined;
    return mine ? { ...next, embedId: mine, ...("containerId" in next ? { containerId: hostId } : {}) } : next;
  };
  return own(content) as T;
}

/**
 * What a public link gives of some content: one artifact alone. Another one
 * standing in it is a place with nothing said of it, not its name, nor which it is.
 */
export function withoutEmbedded<T>(content: T): T {
  const bare = (value: unknown): unknown => {
    if (typeof value === "string") return wordsWithoutEmbeds(value);
    if (Array.isArray(value)) return value.map(bare);
    if (!value || typeof value !== "object") return value;
    const { embedId } = value as { embedId?: unknown };
    // The record of an embed itself: a board's or a slide's object, a document's block.
    if (typeof embedId === "string" && embedId) return { embedId };
    const next = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, bare(item)]));
    const held = (value as { content?: { embedId?: unknown } }).content;
    if ((next as { type?: unknown }).type === "embed" && (typeof held?.embedId === "string" || next.sourceBinding)) {
      for (const said of ["semanticLabel", "altText", "sourceBinding"]) delete next[said];
      next.content = typeof held?.embedId === "string" ? { embedId: held.embedId } : {};
    }
    return next;
  };
  return bare(content) as T;
}

/** The words alone: for a name, a preview, a search, a file of plain text. */
export const wordsWithoutEmbeds = (text: string) => replaceTextEmbeds(text, () => " ");

/** An embed as Spectra's AI reads and writes it, in HTML too. */
const mark = ({ embedId }: TextEmbed) => `[[embed:${embedId}]]`;
export const withEmbedMarks = (text: string) => replaceTextEmbeds(text, mark);

/** An embed written into words, in the form they are stored in. */
export function writtenEmbed(embed: TextEmbed & { hostId?: string }, html: boolean): string {
  if (!html) return `[[embed:${embed.embedId}${embed.workId ? `|${embed.workId}` : ""}]]`;
  const named = [["embedid", embed.embedId], ["containerid", embed.hostId], ["sourceartifactid", embed.workId], ["interaction", "interact"], ["data-spectra-reference", ""], ["data-reference-id", embed.embedId], ["role", "group"], ["aria-label", "Embed"], ["contenteditable", "false"]] as const;
  return `<div ${named.flatMap(([name, value]) => (value === undefined ? [] : [`${name}="${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`])).join(" ")}>Embed</div>`;
}

/** The blocks of a field's words, whole: an embed goes between two of them. */
function blocksOf(text: string): string[] {
  if (inHtml(text)) {
    const blocks: string[] = [];
    let depth = 0, from = 0;
    for (const tag of text.matchAll(/<(\/?)([a-z][\w-]*)\b(?:[^<>"]|"[^"]*")*>/gi)) {
      if (/^(?:br|img|hr|input|col|wbr)$/i.test(tag[2]!) || tag[0].endsWith("/>")) { if (depth || !/^hr$/i.test(tag[2]!)) continue; }
      else if (!tag[1]) { depth += 1; continue; }
      else if (depth > 0) depth -= 1;
      if (depth) continue;
      const to = tag.index + tag[0].length;
      blocks.push(text.slice(from, to));
      from = to;
    }
    if (text.slice(from).trim()) blocks.push(text.slice(from));
    return blocks;
  }
  const blocks: string[] = [];
  let fenced = false;
  for (const part of text.trim().split(/\n[ \t]*\n+/)) {
    // A blank line inside a fence ends nothing.
    if (fenced) blocks[blocks.length - 1] += `\n\n${part}`;
    else if (part.trim()) blocks.push(part);
    if ((part.match(/^[ \t]*(?:```|~~~)/gm)?.length ?? 0) % 2 === 1) fenced = !fenced;
  }
  return blocks;
}

const joined = (blocks: readonly string[], html: boolean) => blocks.join(html ? "" : "\n\n");
const plain = (block: string) => wordsWithoutEmbeds(block).replace(/<[^<>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&amp;/g, "&").replace(/[*_~`\\]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Whether some words are the ones this field holds, however they are formatted. */
export const saysWords = (text: string, words: string) => Boolean(plain(words)) && plain(text).includes(plain(words));

/** The words with an embed in them: beside the block that says some words, first, or last. */
export function withEmbedAt(text: string, embed: TextEmbed & { hostId?: string }, place: { after?: string; before?: string; at?: "start" | "end" } = {}): string {
  const html = inHtml(text);
  const blocks = blocksOf(text);
  const beside = place.after ?? place.before;
  let index = place.at === "start" ? 0 : blocks.length;
  if (beside) {
    const hits = blocks.flatMap((block, at) => (saysWords(block, beside) ? [at] : []));
    if (hits.length !== 1) throw new Error(hits.length ? `"${beside}" appears in ${hits.length} places there. Quote more of it.` : `Nothing there reads "${beside}". Quote a few of its words.`);
    index = hits[0]! + (place.after ? 1 : 0);
  }
  return joined([...blocks.slice(0, index), writtenEmbed(embed, html), ...blocks.slice(index)], html);
}

/**
 * Rewritten words with the embeds the old ones held. One named by its mark goes
 * where the mark is; one the new words say nothing of stays first when it was
 * first, last otherwise. `elsewhere` holds those now standing in another field.
 */
export function keptTextEmbeds(before: string, after: string, elsewhere: ReadonlySet<string> = new Set()): string {
  const held = new Map<string, { embed: TextEmbed; written: string; leads: boolean }>();
  replaceTextEmbeds(before, (embed, written, at) => {
    held.set(embed.embedId, { embed, written, leads: !plain(before.slice(0, at)) });
    return written;
  });
  if (!held.size && !mayHold(after)) return after;
  const html = inHtml(after);
  const form = (embed: TextEmbed, written?: string) => (written && inHtml(written) === html ? written : writtenEmbed(embed, html));
  const named = new Set<string>();
  let next = replaceTextEmbeds(after, (embed, written) => {
    const known = held.get(embed.embedId);
    named.add(embed.embedId);
    // In Markdown an embed is a line of its own.
    return known ? (html ? form(known.embed, known.written) : `\n\n${form(known.embed, known.written)}\n\n`) : written;
  });
  if (!html && named.size) next = joined(blocksOf(next).map((block) => block.replace(/^ (?=\S)|[ \t]+$/g, "")), false);
  for (const { embed, written, leads } of [...held.values()].reverse()) {
    if (named.has(embed.embedId) || elsewhere.has(embed.embedId) || !leads) continue;
    next = joined([form(embed, written), ...blocksOf(next)], html);
  }
  for (const { embed, written, leads } of held.values()) {
    if (named.has(embed.embedId) || elsewhere.has(embed.embedId) || leads) continue;
    next = joined([...blocksOf(next), form(embed, written)], html);
  }
  return next;
}
