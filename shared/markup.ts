/*
 * Taking markup out of words someone else wrote: an email, an invitation, a
 * school's page. Each of these reads the text once from start to end. The
 * usual patterns for it (`<[^>]+>`, `<style[\s\S]*?</style>`) start over from
 * every `<`, so 200 KB of nothing but `<` keeps a server busy for half a
 * minute.
 */

/** The text without its tags, each replaced by `instead`. A `<` that never closes stays. */
export function withoutTags(text: string, instead = "") {
  let kept = "";
  let at = 0;
  for (;;) {
    const start = text.indexOf("<", at);
    const end = start < 0 ? -1 : text.indexOf(">", start + 2);
    if (end < 0) return kept + text.slice(at);
    if (text[start + 1] === ">") {
      // `<>` is no tag, and what comes after it may be one.
      kept += text.slice(at, start + 2);
      at = start + 2;
      continue;
    }
    kept += text.slice(at, start) + instead;
    at = end + 1;
  }
}

/** The text without these elements and everything in them, each replaced by `instead`. One that is never closed stays. */
export function withoutElements(text: string, names: readonly string[], instead = "") {
  return replaceElements(text, names, () => instead);
}

/** Each of these elements as `change` answers for it, given its attributes and what is in it. */
export function replaceElements(text: string, names: readonly string[], change: (attributes: string, inner: string) => string) {
  const open = new RegExp(`<(${names.join("|")})(?![\\w-])`, "gi");
  // A name with no closing tag further on has none for the next one either.
  const left = new Set(names.map((name) => name.toLowerCase()));
  let kept = "";
  let at = 0;
  for (let found = open.exec(text); found && left.size; found = open.exec(text)) {
    const name = found[1]!.toLowerCase();
    if (!left.has(name)) continue;
    const close = new RegExp(`</${name}\\s{0,20}>`, "gi");
    close.lastIndex = open.lastIndex;
    const end = close.exec(text);
    if (!end) {
      left.delete(name);
      continue;
    }
    const starts = text.indexOf(">", open.lastIndex);
    const inside = starts >= 0 && starts < end.index ? starts : end.index;
    kept += text.slice(at, found.index) + change(text.slice(open.lastIndex, inside), text.slice(inside + 1, end.index));
    at = open.lastIndex = close.lastIndex;
  }
  return kept + text.slice(at);
}

/** Without the spaces and tabs at the ends of lines. */
export const withoutLineEnds = (text: string) => text.replace(/(?<![ \t])[ \t]+\n/g, "\n");

/** Each of these tags on its own as `change` answers for it, given the whole of it. */
export function replaceTags(text: string, name: string, change: (tag: string) => string) {
  const open = new RegExp(`<${name}(?![\\w-])`, "gi");
  let kept = "";
  let at = 0;
  for (let found = open.exec(text); found; found = open.exec(text)) {
    const end = text.indexOf(">", open.lastIndex);
    if (end < 0) break;
    kept += text.slice(at, found.index) + change(text.slice(found.index, end + 1));
    at = open.lastIndex = end + 1;
  }
  return kept + text.slice(at);
}

/** What stands between the first `<body>` and the last `</body>`, or nothing without both. */
export function insideBody(html: string) {
  const open = /<body(?![\w-])/i.exec(html);
  const from = open ? html.indexOf(">", open.index) : -1;
  if (from < 0) return undefined;
  const to = html.toLowerCase().lastIndexOf("</body>");
  return to > from ? html.slice(from + 1, to) : undefined;
}

/** The text without its comments. One that is never closed takes the rest with it, as a browser has it. */
export function withoutComments(text: string) {
  let kept = "";
  for (let at = 0; ; ) {
    const start = text.indexOf("<!--", at);
    if (start < 0) return kept + text.slice(at);
    kept += text.slice(at, start);
    const end = text.indexOf("-->", start + 4);
    if (end < 0) return kept;
    at = end + 3;
  }
}

/** Every piece from `from` to the next `to`, both included. */
export function piecesBetween(text: string, from: string, to: string) {
  const pieces: string[] = [];
  for (let start = text.indexOf(from); start >= 0; ) {
    const end = text.indexOf(to, start + from.length);
    if (end < 0) break;
    pieces.push(text.slice(start, end + to.length));
    start = text.indexOf(from, end + to.length);
  }
  return pieces;
}
