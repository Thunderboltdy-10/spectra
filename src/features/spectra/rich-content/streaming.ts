/*
 * What a reply looks like while it is still being written.
 *
 * Markdown cut mid-construct reads as something else: `\[` as brackets, a table's
 * first line as bars, "**" as asterisks. Here what is open at the end is either
 * closed, when the words inside are already worth reading, or held back until it
 * is whole, so nothing drawn has to turn into something else.
 */

/** Past this, the opener was never one: show the text as it is. */
const HELD_MAX = 2_400;

function openFence(source: string) {
  let open = "";
  for (const line of source.split("\n")) {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (!fence) continue;
    if (!open) open = fence;
    else if (fence[0] === open[0] && fence.length >= open.length) open = "";
  }
  return open;
}

const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

function cutOpenDisplayMath(source: string) {
  const bracket = source.search(/(?<!\\)\\\[(?![\s\S]*(?<!\\)\\\])/);
  if (bracket >= 0 && source.length - bracket < HELD_MAX) return source.slice(0, bracket);
  const dollars = [...source.matchAll(/(?<!\\)\$\$/g)];
  if (dollars.length % 2 === 1) {
    const at = dollars[dollars.length - 1]!.index;
    if (source.length - at < HELD_MAX) return source.slice(0, at);
  }
  return source;
}

/** A table is drawn from its third line on, whole rows only, so its columns settle once a row. */
function cutOpenTable(source: string) {
  const lines = source.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  let start = lines.length;
  while (start > 0 && /^\s*\|/.test(lines[start - 1]!)) start -= 1;
  const rows = lines.slice(start);
  if (!rows.length) return source;
  if (rows.length < 3) return lines.slice(0, start).join("\n");
  if (!/\|\s*$/.test(rows[rows.length - 1]!)) return lines.slice(0, -1).join("\n");
  return source;
}

/** The markers of a block whose words have not come yet. */
const BARE_MARKER =
  /^\s*(?:>\s*)*(?:#{1,6}|[-*+=_]{1,3}|\d{1,3}[.)]?|>|\\|`{1,3}|~{1,3}|[-*+]\s+(?:\[[ xX]?\]?)?|!?\[|>\s*\[!?\w*)\s*$/;

function settleLine(line: string) {
  if (BARE_MARKER.test(line)) return "";
  let text = line;
  // Code first: nothing inside it is anything else.
  if (count(text, /`/g) % 2) return /`\s*$/.test(text) ? text.replace(/`\s*$/, "") : `${text}\``;
  // Held whole: citations, references, pictures, tags and inline equations.
  text = text
    .replace(/\[\[(?:(?!\]\])[^\n])*$/, "")
    .replace(/!\[[^\]\n]*(?:\](?:\([^)\n]*)?)?$/, "")
    .replace(/\[\^?([^\]\n]{0,80})\]\([^)\s]*$/, "$1")
    .replace(/(?<!\\)\[([^\]\n]{0,80})$/, "$1")
    .replace(/<\/?[a-z][^>\n]*$|<\/?$/i, "")
    .replace(/(?<!\\)\\\((?:(?!\\\))[^\n])*$/, "")
    .replace(/\\$/, "");
  const dollars = [...text.matchAll(/(?<!\\)\$/g)];
  if (dollars.length % 2) {
    const at = dollars[dollars.length - 1]!.index;
    // "$5" is money until something closes it.
    if (/^\$(?:$|[^\s\d])/.test(text.slice(at)) && text.length - at < 240) text = text.slice(0, at);
  }
  for (const [tag, opens, closes] of [
    ["span", /<span[\s>]/gi, /<\/span>/gi],
    ["u", /<u>/gi, /<\/u>/gi],
  ] as const) {
    if (count(text, opens) > count(text, closes)) text += `</${tag}>`;
  }
  return closeEmphasis(text);
}

/** Bold words are bold as they come, so the line is measured once. */
function closeEmphasis(line: string) {
  let text = line;
  for (const [mark, marks, half] of [
    ["**", /(?<![\\*])\*\*(?!\*)/g, /(?<!\*)\*$/],
    ["~~", /(?<!\\)~~/g, /(?<!~)~$/],
  ] as const) {
    if (count(text, marks) % 2 === 0) continue;
    const at = text.lastIndexOf(mark);
    if (!text.slice(at + 2).replace(half, "").trim()) text = text.slice(0, at);
    else text = `${text.trimEnd().replace(half, "").trimEnd()}${mark}`;
  }
  const single = [...text.replace(/^(\s*)\*(?=\s)/, "$1 ").matchAll(/(?<![\\*])\*(?!\*)/g)];
  if (single.length % 2) {
    const at = single[single.length - 1]!.index;
    const inside = text.slice(at + 1);
    const opens = !/[\p{L}\p{N}]/u.test(text[at - 1] ?? " ");
    if (!inside) text = text.slice(0, at);
    else if (/^\S/.test(inside) && opens) text = `${text.trimEnd()}*`;
  }
  return text;
}

/** The part of an unfinished reply that can be drawn as it will stay. */
export function drawableWhileStreaming(source: string) {
  if (openFence(source)) return source;
  const text = cutOpenTable(cutOpenDisplayMath(source));
  const at = text.lastIndexOf("\n") + 1;
  return text.slice(0, at) + settleLine(text.slice(at));
}

/**
 * Where everything before is finished for good: after a blank line, at a line
 * that starts something of its own, with no fence or equation open.
 */
export function settledLength(source: string, from: number) {
  let best = from;
  const boundary = /\n[ \t]*\n(?=[^\s\-*+>|\d])/g;
  boundary.lastIndex = from;
  for (let match = boundary.exec(source); match; match = boundary.exec(source)) {
    const end = match.index + match[0].length;
    const part = source.slice(best, end);
    if (openFence(part)) continue;
    if (count(part, /(?<!\\)\$\$/g) % 2) continue;
    if (count(part, /(?<!\\)\\\[/g) !== count(part, /(?<!\\)\\\]/g)) continue;
    if (count(part, /(?<!\\)\\\(/g) !== count(part, /(?<!\\)\\\)/g)) continue;
    best = end;
  }
  return best;
}
