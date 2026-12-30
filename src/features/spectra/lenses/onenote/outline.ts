/**
 * A OneNote outline as Markdown, and back by surgery.
 *
 * Reading: one paragraph (`one:OE`) is one line. Page quick styles h1–h6 are
 * headings, `one:List` bullets and numbers are list items, a To Do tag is a
 * task, a table is a GFM table, and a paragraph that holds only a picture or
 * handwriting is a placeholder that keeps its place. Spans in `one:T` become
 * bold, italic, strikethrough and links.
 *
 * Writing never rebuilds what did not change: the new lines are aligned with
 * the old ones (longest common subsequence). A line that is the same keeps its
 * paragraph exactly as OneNote wrote it; a changed line keeps its paragraph's
 * id and attributes with new text; a new line is a new paragraph; a line that
 * is gone is left out.
 */
import { normalizeMath } from "../../rich-content/markdown";
import { nativeKey } from "./hash";
import { child, el, elements, textOf, type XmlElement, type XmlNode } from "./xml";

export type PageStyles = {
  /** quickStyleIndex → style name ("h1", "p", "code" …). */
  quick: Map<string, string>;
  /** Style index for a heading level, when the page defines one. */
  headings: Map<number, string>;
  paragraph?: string;
  /** TagDef index of the To Do checkbox, when the page defines one. */
  todo?: string;
  tagSymbols: Map<string, string>;
  /** Elements to add before the outline for new headings or tasks. */
  added: XmlElement[];
  nextQuick: number;
  nextTag: number;
};

export function pageStyles(page: XmlElement): PageStyles {
  const quick = new Map<string, string>();
  const headings = new Map<number, string>();
  let paragraph: string | undefined;
  let nextQuick = 0;
  for (const def of elements(page, "one:QuickStyleDef")) {
    const index = def.attrs.index ?? "";
    const name = (def.attrs.name ?? "").toLowerCase();
    quick.set(index, name);
    nextQuick = Math.max(nextQuick, Number(index) + 1);
    const heading = /^h([1-6])$/.exec(name);
    if (heading) headings.set(Number(heading[1]), index);
    if (name === "p") paragraph = index;
  }
  const tagSymbols = new Map<string, string>();
  let todo: string | undefined;
  let nextTag = 0;
  for (const def of elements(page, "one:TagDef")) {
    const index = def.attrs.index ?? "";
    tagSymbols.set(index, def.attrs.symbol ?? "");
    nextTag = Math.max(nextTag, Number(index) + 1);
    if (todo === undefined && def.attrs.symbol === "3") todo = index;
  }
  return { quick, headings, paragraph, todo, tagSymbols, added: [], nextQuick, nextTag };
}

// ---- inline: OneNote's HTML subset ⇄ Markdown ----

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", "#39": "'" };

function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (/^#x/i.test(entity)) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith("#") && entity !== "#39") return String.fromCodePoint(Number(entity.slice(1)));
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function escapeMarkdown(value: string) {
  // A "<u>" or "<span" typed as words stays words.
  return value.split(new RegExp(`(?<!\\\\)(${MATH_SOURCE})`, "g")).map((part, index) =>
    index % 2 ? part : part.replace(/([\\`*_[\]~|])/g, "\\$1").replace(/<(?=\/?(?:u>|span\b|br\s*\/?\s*>))/gi, "\\<"),
  ).join("");
}

const MATH_SOURCE = String.raw`\$\$[^$]+\$\$|\$(?!\s|\$)(?:\\.|[^$\\\n])+(?<!\s)\$(?![\d$])`;
const LEADING_MATH = new RegExp(`^(?:${MATH_SOURCE})`);

/** A colour Markdown can carry (the same test Spectra's Markdown reads with). */
const RUN_COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,24}|rgba?\([\d\s.,%]+\))$/i;

/** Text in a colour of its own, not the page's plain ink. */
function expressedColor(value: string | undefined) {
  const color = value?.trim() ?? "";
  return RUN_COLOR.test(color) && !/^(black|#000|#000000|automatic|windowtext|inherit|initial)$/i.test(color);
}

/** Words behind a highlighter. */
function expressedHighlight(value: string | undefined) {
  const color = value?.trim() ?? "";
  return RUN_COLOR.test(color) && !/^(none|transparent|automatic|white|#fff|#ffffff|inherit|initial)$/i.test(color);
}

function cssValue(style: string, ...names: string[]) {
  for (const name of names) {
    const match = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, "i").exec(style);
    if (match) return match[1]!.trim();
  }
  return undefined;
}

const RUN_STYLE_TAGS = /<span\s+style\s*=\s*"[^"]*"\s*>|<\/span>|<\/?u>/gi;

/**
 * Words read before Spectra wrote underline, colour and highlight say the same
 * as the same words read with them: a board opened then is not rewritten.
 */
export function sameWordsBeforeRunStyles(older: string, newer: string) {
  if (older === newer) return true;
  if (older.replace(RUN_STYLE_TAGS, "") !== older) return false;
  return older === newer.replace(RUN_STYLE_TAGS, "");
}

/** OneNote T content (an HTML fragment) as inline Markdown. */
export function htmlToMarkdown(html: string) {
  let out = "";
  const marks: string[] = [];
  let link: string | undefined;
  const pattern = /<(\/?)([a-z]+)([^<>]*)>|([^<]+)/gi;
  for (const match of html.matchAll(pattern)) {
    if (match[4] !== undefined) {
      out += escapeMarkdown(decodeEntities(match[4]));
      continue;
    }
    const closing = match[1] === "/";
    const tag = match[2]!.toLowerCase();
    const attrs = match[3] ?? "";
    if (tag === "br") {
      out += " ";
    } else if (tag === "a") {
      if (closing) {
        if (link !== undefined) out += `](${link})`;
        link = undefined;
      } else {
        const href = /href\s*=\s*["']([^"']*)["']/i.exec(attrs)?.[1];
        if (href && /^(https?:|mailto:|onenote:)/i.test(decodeEntities(href))) {
          link = decodeEntities(href).replace(/[()\s]/g, encodeURIComponent);
          out += "[";
        }
      }
    } else if (tag === "span") {
      if (closing) out += marks.pop() ?? "";
      else {
        const raw = /style\s*=\s*(["'])(.*?)\1/i.exec(attrs)?.[2] ?? "";
        const style = raw.toLowerCase();
        let mark = "";
        if (/font-weight\s*:\s*(bold|[6-9]00)/.test(style)) mark += "**";
        if (/font-style\s*:\s*italic/.test(style)) mark += "*";
        if (/text-decoration\s*:[^;]*line-through/.test(style)) mark += "~~";
        if (/font-family\s*:\s*(consolas|courier)/.test(style) && !mark) mark = "`";
        const tokens = [...mark.matchAll(/\*\*|\*|~~|`/g)].map((part) => part[0]);
        let close = [...tokens].reverse().join("");
        if (mark !== "`") {
          // Underline, colour and highlight read as Spectra's Markdown writes them.
          if (/text-decoration\s*:[^;]*underline/.test(style)) {
            mark += "<u>";
            close = "</u>" + close;
          }
          const color = cssValue(raw, "color");
          const highlight = cssValue(raw, "background-color", "background", "mso-highlight");
          const css = [
            expressedColor(color) ? `color:${color}` : "",
            expressedHighlight(highlight) ? `background-color:${highlight}` : "",
          ].filter(Boolean).join(";");
          if (css) {
            mark += `<span style="${css}">`;
            close = "</span>" + close;
          }
        }
        out += mark;
        marks.push(close);
      }
    }
  }
  while (marks.length) out += marks.pop();
  // Marks around nothing, or doubled across adjacent spans, say nothing.
  return out.replace(/\*\*\*\*|~~~~/g, "").replace(/(\*\*|~~)(\s*)\1/g, "$2");
}

function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Inline Markdown as OneNote T content. */
export function markdownToHtml(markdown: string) {
  let out = "";
  let at = 0;
  const open: string[] = [];
  const styles: Record<string, string> = {
    "**": "font-weight:bold",
    "*": "font-style:italic",
    _: "font-style:italic",
    "~~": "text-decoration:line-through",
  };
  while (at < markdown.length) {
    const rest = markdown.slice(at);
    const math = rest[0] === "$" ? LEADING_MATH.exec(rest)?.[0] : undefined;
    if (math) {
      out += escapeHtml(math);
      at += math.length;
      continue;
    }
    if (rest[0] === "\\" && rest.length > 1) {
      out += escapeHtml(rest[1]!);
      at += 2;
      continue;
    }
    const linkMatch = /^\[([^\]]*)\]\(([^)\s]+)\)/.exec(rest);
    if (linkMatch) {
      const href = linkMatch[2]!;
      const safe = /^(https?:|mailto:|onenote:)/i.test(href) ? href : "";
      out += safe ? `<a href="${escapeHtml(safe).replace(/"/g, "&quot;")}">${markdownToHtml(linkMatch[1]!)}</a>` : markdownToHtml(linkMatch[1]!);
      at += linkMatch[0].length;
      continue;
    }
    if (rest.startsWith("<u>") && rest.indexOf("</u>") > 3) {
      open.push("<u>");
      out += "<span style='text-decoration:underline'>";
      at += 3;
      continue;
    }
    const span = /^<span\s+style\s*=\s*"([^"]*)"\s*>/i.exec(rest);
    if (span && rest.indexOf("</span>") > span[0].length) {
      const color = cssValue(span[1]!, "color");
      const highlight = cssValue(span[1]!, "background-color", "background");
      const css = [
        color && RUN_COLOR.test(color) ? `color:${color}` : "",
        highlight && RUN_COLOR.test(highlight) ? `background:${highlight}` : "",
      ].filter(Boolean).join(";");
      open.push("<span>");
      out += `<span style='${css}'>`;
      at += span[0].length;
      continue;
    }
    const closer = rest.startsWith("</u>") ? "<u>" : rest.startsWith("</span>") ? "<span>" : undefined;
    if (closer && open[open.length - 1] === closer) {
      open.pop();
      out += "</span>";
      at += closer === "<u>" ? 4 : 7;
      continue;
    }
    const code = /^`([^`]+)`/.exec(rest);
    if (code) {
      out += `<span style='font-family:Consolas'>${escapeHtml(code[1]!)}</span>`;
      at += code[0].length;
      continue;
    }
    const mark = ["**", "~~", "*", "_"].find((candidate) => rest.startsWith(candidate));
    if (mark) {
      if (open[open.length - 1] === mark) {
        open.pop();
        out += "</span>";
        at += mark.length;
        continue;
      }
      // Opens only when it closes later on the line.
      if (rest.indexOf(mark, mark.length) > mark.length) {
        open.push(mark);
        out += `<span style='${styles[mark]}'>`;
        at += mark.length;
        continue;
      }
    }
    out += escapeHtml(rest[0]!);
    at += 1;
  }
  while (open.pop()) out += "</span>";
  return out;
}

type StyledChar = { ch: string; style: Map<string, string>; href?: string };

/** The style a character has inside nested spans; decorations add up. */
function flatStyle(styles: Array<Array<[string, string]>>) {
  const style = new Map<string, string>();
  for (const [key, value] of styles.flat()) {
    const before = style.get(key);
    style.set(key, key === "text-decoration" && before && !before.includes(value) ? `${before} ${value}` : value);
  }
  return style;
}

/** OneNote T content as characters, each with the span style and link around it. */
function styledChars(html: string): StyledChar[] {
  const out: StyledChar[] = [];
  const styles: Array<Array<[string, string]>> = [];
  const links: Array<string | undefined> = [];
  for (const match of html.matchAll(/<(\/?)([a-z]+)([^<>]*)>|([^<]+)/gi)) {
    if (match[4] !== undefined) {
      const style = flatStyle(styles);
      const href = [...links].reverse().find((link) => link !== undefined);
      for (const ch of decodeEntities(match[4])) out.push({ ch, style, ...(href ? { href } : {}) });
      continue;
    }
    const closing = match[1] === "/";
    const tag = match[2]!.toLowerCase();
    if (tag === "br" && !closing) out.push({ ch: " ", style: new Map(styles.flat()) });
    else if (tag === "span") {
      if (closing) styles.pop();
      else styles.push(((/style\s*=\s*(["'])(.*?)\1/i.exec(match[3] ?? "")?.[2]) ?? "").split(";").flatMap((part) => {
        const at = part.indexOf(":");
        return at > 0 ? [[part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()] as [string, string]] : [];
      }));
    } else if (tag === "a") {
      if (closing) links.pop();
      else links.push(decodeEntities(/href\s*=\s*["']([^"']*)["']/i.exec(match[3] ?? "")?.[1] ?? "") || undefined);
    }
  }
  return out;
}

/** What Markdown says about a run; every other style (font, size, colour, highlight) is OneNote's. */
const MARKDOWN_STYLES = new Set(["font-weight", "font-style", "text-decoration"]);

/**
 * A changed paragraph's text, keeping how OneNote styled the words that did
 * not change. Bold, italic, strikethrough and links come from the Markdown;
 * font, size, colour and highlight stay on each unchanged character, and new
 * words take the style of the word they are typed after.
 */
export function restyledText(oldHtml: string, markdown: string, runStyles = false) {
  const old = styledChars(oldHtml);
  const next = styledChars(markdownToHtml(markdown));
  if (!old.length) return markdownToHtml(markdown);
  const a = old.map((char) => char.ch).join(""), b = next.map((char) => char.ch).join("");
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;
  const source = (index: number) => {
    if (index < prefix) return old[index]!;
    if (index >= b.length - suffix) return old[a.length - (b.length - index)]!;
    return old[Math.max(0, prefix - 1)] ?? old[0]!;
  };
  let out = "";
  let run = "", runKey = "", runHref: string | undefined, runStyle = "";
  const flush = () => {
    if (!run) return;
    let html = escapeHtml(run);
    if (runStyle) html = `<span style='${runStyle.replace(/'/g, "\"")}'>${html}</span>`;
    if (runHref) html = `<a href="${escapeHtml(runHref).replace(/"/g, "&quot;")}">${html}</a>`;
    out += html;
    run = "";
  };
  // Markdown read before Spectra wrote colours and underlines says nothing
  // about them: then OneNote's stay as they were on the words.
  const styled = runStyles || /<span\s+style=|<u>/i.test(markdown);
  next.forEach((char, index) => {
    const style = new Map([...source(index).style].filter(([key, value]) => {
      if (key === "text-decoration") return !styled && /underline/i.test(value) && !/line-through/i.test(value);
      if (MARKDOWN_STYLES.has(key)) return false;
      if (!styled) return true;
      if (key === "color") return !expressedColor(value);
      if (key === "background" || key === "background-color" || key === "mso-highlight") return !expressedHighlight(value);
      return true;
    }));
    // OneNote reads a highlight from either name; the Markdown's wins.
    if (char.style.has("background")) style.delete("background-color");
    // Code is a font: Markdown's wins over OneNote's.
    for (const [key, value] of char.style) style.set(key, value);
    const css = [...style].map(([key, value]) => `${key}:${value}`).join(";");
    const key = `${css}\u0000${char.href ?? ""}`;
    if (key !== runKey) {
      flush();
      runKey = key;
      runStyle = css;
      runHref = char.href;
    }
    run += char.ch;
  });
  flush();
  return out;
}

// ---- lines ----

export type LineKind = "p" | "heading" | "bullet" | "number" | "todo" | "table" | "object";
export type OutlineLine = {
  depth: number;
  kind: LineKind;
  level?: number;
  checked?: boolean;
  /** Inline Markdown, or the whole GFM table for a table line. */
  text: string;
  oe?: XmlElement;
  /** Native key of a paragraph that holds only a picture or handwriting. */
  object?: string;
  /** A picture's bytes in the family (`blobs/<sha>`). */
  sha?: string;
};

function oeText(oe: XmlElement) {
  return elements(oe, "one:T").map((t) => htmlToMarkdown(textOf(t))).join("").trim();
}

function tableCellText(cell: XmlElement) {
  const children = child(cell, "one:OEChildren");
  return children ? elements(children, "one:OE").filter((paragraph) => child(paragraph, "one:T")).map(oeText).join("<br>") : "";
}

function tableMarkdown(table: XmlElement) {
  const rows = elements(table, "one:Row").map((row) =>
    elements(row, "one:Cell").map((cell) => tableCellText(cell).replace(/\|/g, "\\|") || " "),
  );
  if (!rows.length) return "";
  const width = Math.max(...rows.map((row) => row.length));
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, index) => cells[index] ?? " ").join(" | ")} |`;
  return [line(rows[0]!), line(Array.from({ length: width }, () => "---")), ...rows.slice(1).map(line)].join("\n");
}

function readOE(oe: XmlElement, depth: number, styles: PageStyles, out: OutlineLine[]) {
  const table = child(oe, "one:Table");
  const list = child(oe, "one:List");
  const tag = elements(oe, "one:Tag").find((candidate) => {
    const symbol = styles.tagSymbols.get(candidate.attrs.index ?? "");
    return symbol === "3" || candidate.attrs.index === styles.todo;
  });
  const style = styles.quick.get(oe.attrs.quickStyleIndex ?? "") ?? "";
  const heading = /^h([1-6])$/.exec(style);
  const text = oeText(oe);
  if (table) {
    out.push({ depth, kind: "table", text: tableMarkdown(table), oe });
  } else if (!text && elements(oe).some((element) => OBJECT_LABELS[element.name])) {
    const object = elements(oe).find((element) => OBJECT_LABELS[element.name])!;
    const data = child(object, "one:Data");
    const sha = object.name === "one:Image" ? ((data && child(data, "spectra:Blob")) ?? child(object, "spectra:Blob"))?.attrs.sha256 : undefined;
    out.push({ depth, kind: "object", text: OBJECT_LABELS[object.name]!, oe, object: nativeKey(oe.attrs.objectID ?? JSON.stringify(oe.attrs)), ...(sha && /^[a-f0-9]{64}$/.test(sha) ? { sha } : {}) });
  } else if (tag) {
    out.push({ depth, kind: "todo", checked: tag.attrs.completed === "true", text, oe });
  } else if (list && child(list, "one:Number")) {
    out.push({ depth, kind: "number", text, oe });
  } else if (list || depth > 0) {
    out.push({ depth, kind: "bullet", text, oe });
  } else if (heading && depth === 0) {
    out.push({ depth, kind: "heading", level: Number(heading[1]), text, oe });
  } else {
    out.push({ depth, kind: "p", text, oe });
  }
  const children = child(oe, "one:OEChildren");
  if (children) for (const nested of elements(children, "one:OE")) readOE(nested, depth + 1, styles, out);
}

export function outlineLines(outline: XmlElement, styles: PageStyles): OutlineLine[] {
  const out: OutlineLine[] = [];
  const children = child(outline, "one:OEChildren");
  if (children) for (const oe of elements(children, "one:OE")) readOE(oe, 0, styles, out);
  return out;
}

/** What a reader sees for something in a paragraph that only OneNote shows. */
const OBJECT_LABELS: Record<string, string> = {
  "one:Image": "Picture in OneNote",
  "one:InkWord": "Handwriting in OneNote",
  "one:InsertedFile": "File in OneNote",
  "one:MediaFile": "Recording in OneNote",
};

/**
 * A paragraph's object as Markdown. A picture names its bytes too, so the
 * board can show it; the object key alone is what writing back reads.
 */
export const OBJECT_PLACEHOLDER = (key: string, label = "Picture in OneNote", sha?: string) =>
  `![${label}](onenote-object:${key}${sha ? `/${sha}` : ""})`;
export const OBJECT_URL = /onenote-object:([a-f0-9]{16})(?:\/([a-f0-9]{64}))?/g;

export function lineMarkdown(line: OutlineLine) {
  const indent = "  ".repeat(line.depth);
  switch (line.kind) {
    case "heading": return `${"#".repeat(line.level ?? 1)} ${line.text}`;
    case "bullet": return `${indent}- ${line.text}`;
    case "number": return `${indent}1. ${line.text}`;
    case "todo": return `${indent}- [${line.checked ? "x" : " "}] ${line.text}`;
    case "table": return line.text.split("\n").map((row) => indent + row).join("\n");
    case "object": return `${indent}${OBJECT_PLACEHOLDER(line.object!, line.text || undefined, line.sha)}`;
    default: return line.depth ? `${indent}- ${line.text}` : line.text;
  }
}

export function linesMarkdown(lines: OutlineLine[]) {
  return lines.map(lineMarkdown).join("\n");
}

/** A display equation stays in one native outline line. */
export function normalizeOutlineMath(markdown: string) {
  return normalizeMath(markdown.replace(/\r\n?/g, "\n"))
    .replace(/^[ \t]*\$\$[ \t]*\n([\s\S]+?)\n[ \t]*\$\$[ \t]*$/gm, (_, math: string) =>
      `$$${math.trim().replace(/(?<!\s)\s*\n\s*/g, " ")}$$`);
}

/** Markdown as lines. A run of table rows is one line. Blank lines separate nothing. */
export function parseMarkdownLines(markdown: string): OutlineLine[] {
  const out: OutlineLine[] = [];
  const source = normalizeOutlineMath(markdown).split("\n");
  for (let index = 0; index < source.length; index += 1) {
    const raw = source[index]!;
    if (!raw.trim()) continue;
    const indent = /^ */.exec(raw.replace(/\t/g, "  "))![0].length;
    const depth = Math.min(8, Math.floor(indent / 2));
    const body = raw.trim();
    if (body.startsWith("|")) {
      const rows = [body];
      while (index + 1 < source.length && source[index + 1]!.trim().startsWith("|")) rows.push(source[++index]!.trim());
      out.push({ depth, kind: "table", text: rows.join("\n") });
      continue;
    }
    const object = /^!\[([^\]]*)\]\(onenote-object:([a-f0-9]{16})(?:\/([a-f0-9]{64}))?\)$/.exec(body);
    if (object) {
      out.push({ depth, kind: "object", text: object[1] ?? "", object: object[2], ...(object[3] ? { sha: object[3] } : {}) });
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(body);
    if (heading) {
      out.push({ depth: 0, kind: "heading", level: heading[1]!.length, text: heading[2]!.trim() });
      continue;
    }
    const todo = /^[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(body);
    if (todo) {
      out.push({ depth, kind: "todo", checked: todo[1] !== " ", text: todo[2]!.trim() });
      continue;
    }
    const bullet = /^[-*+]\s+(.*)$/.exec(body);
    if (bullet) {
      out.push({ depth, kind: "bullet", text: bullet[1]!.trim() });
      continue;
    }
    const number = /^\d+[.)]\s+(.*)$/.exec(body);
    if (number) {
      out.push({ depth, kind: "number", text: number[1]!.trim() });
      continue;
    }
    out.push({ depth, kind: "p", text: body.replace(/^>\s?/, "") });
  }
  // A line is at most one deeper than the line before it.
  let previous = -1;
  for (const line of out) {
    line.depth = Math.min(line.depth, previous + 1);
    previous = line.depth;
  }
  return out;
}

// ---- writing ----

const signature = (line: OutlineLine) => `${line.depth}|${lineMarkdown(line)}`;

/** Pairs of (old index, new index), in order: equal lines, by LCS. */
function align(before: string[], after: string[]): Array<[number, number]> {
  const n = before.length, m = after.length;
  if (n * m > 4_000_000) {
    // Too large to align exactly: match the common prefix and suffix.
    const pairs: Array<[number, number]> = [];
    let start = 0;
    while (start < n && start < m && before[start] === after[start]) pairs.push([start, start++]);
    let end = 0;
    const tail: Array<[number, number]> = [];
    while (end < n - start && end < m - start && before[n - 1 - end] === after[m - 1 - end]) tail.unshift([n - 1 - end, m - 1 - end++]);
    return [...pairs, ...tail];
  }
  const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1)
    for (let j = m - 1; j >= 0; j -= 1)
      table[i]![j] = before[i] === after[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const pairs: Array<[number, number]> = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) pairs.push([i++, j++]);
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1;
    else j += 1;
  }
  return pairs;
}

function headingStyle(level: number, styles: PageStyles) {
  const existing = styles.headings.get(level);
  if (existing !== undefined) return existing;
  const index = String(styles.nextQuick++);
  const sizes = [16, 13.5, 12, 11, 11, 11];
  styles.added.push(el("one:QuickStyleDef", {
    index, name: `h${level}`, fontColor: level <= 2 ? "#1e4e79" : "#2e75b5", highlightColor: "automatic",
    font: "Calibri", fontSize: sizes[level - 1]!.toFixed(1), spaceBefore: "0.0", spaceAfter: "0.0",
    ...(level >= 3 ? { bold: "true" } : {}),
  }));
  styles.headings.set(level, index);
  styles.quick.set(index, `h${level}`);
  return index;
}

function todoTag(styles: PageStyles) {
  if (styles.todo !== undefined) return styles.todo;
  const index = String(styles.nextTag++);
  styles.added.push(el("one:TagDef", { index, type: index, symbol: "3", fontColor: "automatic", highlightColor: "none", name: "To Do" }));
  styles.todo = index;
  styles.tagSymbols.set(index, "3");
  return index;
}

const PARAGRAPH_REVISION_ATTRS = new Set(["lastModifiedTime", "creationTime", "lastModifiedBy", "lastModifiedByInitials", "lastModifiedByResolutionID"]);

/** Keep existing rows or columns on either side of a structural edit. In
 * equally sized grids, a cell edit keeps the identity at that position. */
function tableOffsets(before: string[], after: string[]) {
  if (before.length === after.length) return after.map((_, index) => index);
  const mapped: Array<number | undefined> = Array.from({ length: after.length });
  let oldStart = 0, newStart = 0;
  for (const [oldEnd, newEnd] of [...align(before, after), [before.length, after.length] as const]) {
    for (let offset = 0; oldStart + offset < oldEnd && newStart + offset < newEnd; offset++)
      mapped[newStart + offset] = oldStart + offset;
    if (newEnd < after.length) mapped[newEnd] = oldEnd;
    oldStart = oldEnd + 1;
    newStart = newEnd + 1;
  }
  return mapped;
}

function tableParagraphEdits(markdown: string, before: string[]) {
  const after = markdown.replace(/\\[\s\S]|<br\s*\/?>/gi, (match) => match[0] === "\\" ? match : "\n").split("\n");
  if (after.length > 1 || before.length < 2) return after;
  // A single-line draft from an older board can still keep its surrounding native paragraphs.
  let first = 0, last = before.length - 1;
  let remainder = markdown;
  while (first < last) {
    const line = `${before[first]} `;
    if (!before[first] || !remainder.startsWith(line)) break;
    remainder = remainder.slice(line.length);
    first += 1;
  }
  while (first < last) {
    const line = ` ${before[last]}`;
    if (!before[last] || !remainder.endsWith(line)) break;
    remainder = remainder.slice(0, -line.length);
    last -= 1;
  }
  return first === last ? [...before.slice(0, first), remainder, ...before.slice(last + 1)] : after;
}

function writeTableCell(markdown: string, base: XmlElement | undefined, runStyles: boolean): XmlElement {
  const children = base && child(base, "one:OEChildren");
  const paragraphs = children ? elements(children, "one:OE").filter((paragraph) => child(paragraph, "one:T")) : [];
  const before = paragraphs.map(oeText);
  // Older boards represented these paragraphs on a single line.
  if (base && (before.join("<br>") === markdown || before.filter(Boolean).join(" ") === markdown)) return base;
  const after = tableParagraphEdits(markdown, before);
  const offsets = tableOffsets(before, after);
  const replacements = after.map((line, index) => {
    const offset = offsets[index];
    if (offset === undefined) return el("one:OE", {}, [el("one:T", {}, [markdownToHtml(line)])]);
    const paragraph = paragraphs[offset]!;
    if (before[offset] === line) return paragraph;
    const attrs = Object.fromEntries(Object.entries(paragraph.attrs).filter(([key]) => !PARAGRAPH_REVISION_ATTRS.has(key)));
    const first = child(paragraph, "one:T");
    const html = restyledText(elements(paragraph, "one:T").map(textOf).join(""), line, runStyles);
    return { ...paragraph, attrs, children: paragraph.children.flatMap((part): XmlNode[] => {
      if (typeof part === "string" || part.name !== "one:T") return [part];
      return part === first ? [{ ...part, children: [html] }] : [];
    }) };
  });
  const newPositions = new Map(offsets.flatMap((oldIndex, newIndex) => oldIndex === undefined ? [] : [[paragraphs[oldIndex]!, newIndex] as const]));
  const oldParagraphs = new Set(paragraphs);
  const next: XmlNode[] = [];
  let cursor = 0;
  for (const node of children?.children ?? []) {
    if (typeof node === "string" || !oldParagraphs.has(node)) {
      next.push(node);
      continue;
    }
    const position = newPositions.get(node);
    if (position !== undefined) {
      next.push(...replacements.slice(cursor, position + 1));
      cursor = position + 1;
    } else {
      const objects = elements(node).filter((element) => element.name !== "one:T");
      if (objects.length) next.push({ ...node, children: objects });
    }
  }
  next.push(...replacements.slice(cursor));
  const nextChildren = el("one:OEChildren", children?.attrs, next);
  return base
    ? { ...base, children: children ? base.children.map((node) => node === children ? nextChildren : node) : [...base.children, nextChildren] }
    : el("one:Cell", {}, [nextChildren]);
}

function tableElement(markdown: string, base: XmlElement | undefined, runStyles: boolean) {
  const rows = markdown.split("\n")
    .filter((row) => !/^\|?(\s*:?-{3,}:?\s*\|)*\s*:?-{3,}:?\s*\|?$/.test(row.trim()))
    .map((row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|")));
  const width = Math.max(1, ...rows.map((row) => row.length));
  const oldRows = base ? elements(base, "one:Row") : [];
  const oldCells = oldRows.map((row) => elements(row, "one:Cell"));
  const prior = oldCells.map((row) => row.map(tableCellText));
  const rowOffsets = tableOffsets(prior.map((row) => JSON.stringify(row)), rows.map((row) => JSON.stringify(row)));
  const oldWidth = Math.max(0, ...prior.map((row) => row.length));
  const oldAlignedRows: string[][] = [], newAlignedRows: string[][] = [];
  rowOffsets.forEach((oldIndex, newIndex) => {
    if (oldIndex === undefined) return;
    oldAlignedRows.push(prior[oldIndex]!);
    newAlignedRows.push(rows[newIndex]!);
  });
  const columnsOf = (source: string[][], length: number) => Array.from({ length }, (_, index) =>
    JSON.stringify(source.map((row) => row[index] ?? "")),
  );
  const columnOffsets = tableOffsets(columnsOf(oldAlignedRows, oldWidth), columnsOf(newAlignedRows, width));
  const baseColumns = base && child(base, "one:Columns");
  const oldColumns = baseColumns ? elements(baseColumns, "one:Column") : [];
  const columns = el("one:Columns", baseColumns?.attrs, columnOffsets.map((offset, index) =>
    el("one:Column", { width: "120", ...(offset === undefined ? undefined : oldColumns[offset]?.attrs), index }),
  ));
  return el("one:Table", base?.attrs ?? { bordersVisible: "true" }, [
    columns,
    ...rows.map((row, rowIndex) => {
      const oldIndex = rowOffsets[rowIndex];
      const oldRow = oldIndex === undefined ? undefined : oldRows[oldIndex];
      return el("one:Row", oldRow?.attrs, columnOffsets.map((offset, index) =>
        writeTableCell(row[index] ?? "", oldIndex === undefined || offset === undefined ? undefined : oldCells[oldIndex]?.[offset], runStyles),
      ));
    }),
  ]);
}

/** A paragraph for a line: the old one when nothing changed, else rebuilt around its id. */
function paragraphFor(line: OutlineLine, base: OutlineLine | undefined, same: boolean, styles: PageStyles, runStyles: boolean): XmlElement {
  if (base?.oe && same) {
    return { ...base.oe, children: base.oe.children.filter((node) => typeof node === "string" || node.name !== "one:OEChildren") };
  }
  if (line.kind === "object" && base?.oe) return { ...base.oe, children: base.oe.children.filter((node) => typeof node === "string" || node.name !== "one:OEChildren") };
  const attrs: Record<string, string> = {};
  if (base?.oe) {
    for (const [key, value] of Object.entries(base.oe.attrs))
      if (key !== "quickStyleIndex" && !PARAGRAPH_REVISION_ATTRS.has(key)) attrs[key] = value;
  }
  if (line.kind === "heading") attrs.quickStyleIndex = headingStyle(line.level ?? 1, styles);
  else if (base?.oe?.attrs.quickStyleIndex && base.kind !== "heading") attrs.quickStyleIndex = base.oe.attrs.quickStyleIndex;
  else if (styles.paragraph !== undefined) attrs.quickStyleIndex = styles.paragraph;
  const children: XmlNode[] = [];
  if (line.kind === "todo") {
    const index = todoTag(styles);
    const old = base?.oe && elements(base.oe, "one:Tag").find((tag) => tag.attrs.index === index);
    children.push(el("one:Tag", { ...(old?.attrs ?? {}), index, completed: line.checked ? "true" : "false", disabled: "false" }));
  } else if (base?.oe) {
    // Other tags (important, question …) stay with their paragraph.
    children.push(...elements(base.oe, "one:Tag").filter((tag) => styles.tagSymbols.get(tag.attrs.index ?? "") !== "3"));
  }
  const baseList = base?.oe && child(base.oe, "one:List");
  if (line.kind === "bullet" && !(base?.kind === "bullet" && !baseList && line.depth > 0)) {
    children.push(baseList && child(baseList, "one:Bullet") ? baseList : el("one:List", {}, [el("one:Bullet", { bullet: "2", fontSize: "11.0" })]));
  } else if (line.kind === "number") {
    children.push(baseList && child(baseList, "one:Number") ? baseList : el("one:List", {}, [el("one:Number", { numberSequence: "0", numberFormat: "##.", fontSize: "11.0" })]));
  }
  if (line.kind === "table") {
    children.push(tableElement(line.text, base?.oe && child(base.oe, "one:Table"), runStyles));
  } else {
    // Pictures and handwriting inside a paragraph stay; its text is replaced.
    if (base?.oe) children.push(...elements(base.oe).filter((element) => ["one:Image", "one:InkWord", "one:InsertedFile", "one:MediaFile"].includes(element.name)));
    const oldText = base?.oe && base.kind !== "table" && base.kind !== "object"
      ? elements(base.oe, "one:T").map(textOf).join("") : "";
    children.push(el("one:T", {}, [oldText ? restyledText(oldText, line.text, runStyles) : markdownToHtml(line.text)]));
  }
  return el("one:OE", attrs, children);
}

function nest(paragraphs: XmlElement[], depths: number[]) {
  const root: XmlElement[] = [];
  const stack: XmlElement[] = [];
  paragraphs.forEach((paragraph, index) => {
    const depth = depths[index]!;
    stack.length = depth;
    const parent = stack[depth - 1];
    if (!parent) root.push(paragraph);
    else {
      let children = child(parent, "one:OEChildren");
      if (!children) {
        children = el("one:OEChildren");
        parent.children.push(children);
      }
      children.children.push(paragraph);
    }
    stack[depth] = paragraph;
  });
  return root;
}

export type OutlinePlacement = { x: number; y: number; width: number; height?: number; z?: number };

/**
 * The outline element a change set sends for this Markdown. With a base, the
 * outline keeps its id and every unchanged paragraph; without, it is new.
 */
export function writeOutline(base: XmlElement | undefined, markdown: string, styles: PageStyles, placement: OutlinePlacement, runStyles = false) {
  const allOld = base ? outlineLines(base, styles) : [];
  // OneNote's empty paragraphs space a page out. Markdown has no empty
  // lines to carry them, so they stay where they were: after the line they
  // followed, for as long as that line is there.
  const blank = (line: OutlineLine) => !line.object && line.kind !== "table" && !line.text.trim() && Boolean(line.oe);
  const oldLines = allOld.filter((line) => !blank(line));
  const newLines = parseMarkdownLines(markdown);
  // Placeholders for pictures pair with their paragraph by key.
  const byObject = new Map(oldLines.filter((line) => line.object).map((line) => [line.object!, line]));
  const pairs = align(oldLines.map(signature), newLines.map(signature));
  const matched = new Map<number, OutlineLine>();
  const same = new Set<number>();
  let previousOld = -1, previousNew = -1;
  const pairRun = (oldEnd: number, newEnd: number) => {
    // Lines between two matches: changed in place, one for one, in order.
    const olds = oldLines.slice(previousOld + 1, oldEnd).filter((line) => !line.object);
    let cursor = 0;
    for (let index = previousNew + 1; index < newEnd; index += 1) {
      const line = newLines[index]!;
      if (line.object) continue;
      const candidate = olds[cursor];
      if (candidate) {
        matched.set(index, candidate);
        cursor += 1;
      }
    }
  };
  for (const [oldIndex, newIndex] of pairs) {
    pairRun(oldIndex, newIndex);
    matched.set(newIndex, oldLines[oldIndex]!);
    same.add(newIndex);
    previousOld = oldIndex;
    previousNew = newIndex;
  }
  pairRun(oldLines.length, newLines.length);
  const paragraphs: XmlElement[] = [];
  const depths: number[] = [];
  newLines.forEach((line, index) => {
    if (line.kind === "object") {
      const old = byObject.get(line.object!);
      if (!old?.oe) return; // A placeholder for nothing on this page.
      paragraphs.push(paragraphFor(line, old, true, styles, runStyles));
      depths.push(line.depth);
      return;
    }
    paragraphs.push(paragraphFor(line, matched.get(index), same.has(index), styles, runStyles));
    depths.push(line.depth);
  });
  // Each kept line's new place, for the empty paragraphs that follow it.
  const placeOf = new Map<OutlineLine, number>();
  let cursor = 0;
  newLines.forEach((line, index) => {
    if (line.kind === "object" && !byObject.get(line.object!)?.oe) return;
    const old = line.kind === "object" ? byObject.get(line.object!) : matched.get(index);
    if (old) placeOf.set(old, cursor);
    cursor += 1;
  });
  let anchor: OutlineLine | undefined;
  const spacers: Array<{ after: number; line: OutlineLine }> = [];
  for (const line of allOld) {
    if (!blank(line)) {
      if (placeOf.has(line)) anchor = line;
      continue;
    }
    if (paragraphs.length) spacers.push({ after: anchor ? placeOf.get(anchor)! : -1, line });
  }
  spacers.sort((a, b) => a.after - b.after);
  for (const { after, line } of spacers.reverse()) {
    const at = after + 1;
    // No deeper than the line before it allows.
    const depth = Math.min(line.depth, at > 0 ? depths[at - 1]! + 1 : 0);
    paragraphs.splice(at, 0, paragraphFor(line, line, true, styles, runStyles));
    depths.splice(at, 0, depth);
  }
  if (!paragraphs.length) paragraphs.push(el("one:OE", styles.paragraph !== undefined ? { quickStyleIndex: styles.paragraph } : {}, [el("one:T", {}, [""])]));
  const basePosition = base && child(base, "one:Position");
  const baseSize = base && child(base, "one:Size");
  const round = (value: number) => (Math.round(value * 1000) / 1000).toString();
  // OneNote sends any object updated with a z to the very back (measured: an
  // outline at z 10 sent back with z 10 lands at 0, under a printout). An
  // object it already holds keeps its place when no z is given.
  const position = el("one:Position", {
    x: round(placement.x), y: round(placement.y),
    ...(placement.z !== undefined ? { z: String(placement.z) } : base ? {} : { z: String(basePosition?.attrs.z ?? 0) }),
  });
  const size = el("one:Size", {
    width: round(Math.max(20, placement.width)),
    height: round(Math.max(13, placement.height ?? Number(baseSize?.attrs.height ?? 13))),
    isSetByUser: "true",
  });
  const attrs: Record<string, string> = {};
  if (base?.attrs.objectID) attrs.objectID = base.attrs.objectID;
  return el("one:Outline", attrs, [position, size, el("one:OEChildren", {}, nest(paragraphs, depths))]);
}
