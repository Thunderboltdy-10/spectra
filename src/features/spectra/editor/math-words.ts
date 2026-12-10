/*
 * Words written straight into an equation ("v = d/t where d is distance")
 * come out in maths italics with the spaces lost. This puts the prose in
 * \text{}, as it should have been written, and leaves the maths alone:
 * single letters, products like "ab", commands, function names, labels and
 * all-capital names (points, matrices) stay maths.
 */

/** Commands whose braced argument is a name, not maths: it is passed over as written. */
const NAME_ARGUMENT = new Set([
  "begin", "end", "color", "textcolor", "colorbox", "label", "ref", "eqref", "href", "url",
  "operatorname", "text", "textrm", "textbf", "textit", "textsf", "texttt", "textnormal",
  "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathbb", "mathcal", "mathfrak", "mathscr",
  "mbox", "hbox", "tag", "unit", "si",
]);

/** Written without a backslash, still maths. */
const FUNCTIONS = new Set([
  "sinh", "cosh", "tanh", "coth", "sech", "csch", "arcsin", "arccos", "arctan", "arcsec",
  "arccsc", "arccot", "limsup", "liminf", "argmax", "argmin", "sgn", "span", "rank", "trace",
]);

/** Short words that join prose beside them, but are never prose alone. */
const JOINERS = new Set([
  "a", "an", "and", "or", "if", "is", "as", "of", "to", "in", "at", "by", "on", "per", "the",
  "for", "not", "all", "any", "so", "we", "be", "it", "are", "was", "has", "with", "then", "else",
  "de", "la", "el", "en", "es", "un", "le", "et", "ou",
]);

const isProse = (word: string) =>
  word.length >= 4 && !FUNCTIONS.has(word.toLowerCase()) && /^[A-Za-zÀ-ÿ][a-zà-ÿ]+$/.test(word);
const isJoiner = (word: string) => JOINERS.has(word.toLowerCase()) || isProse(word);

type Piece = { kind: "word"; text: string } | { kind: "space"; text: string } | { kind: "other"; text: string };

/** Skip a braced group starting at `at` ("{...}" with nesting); returns the index after it. */
function skipGroup(source: string, at: number) {
  let depth = 0;
  for (let index = at; index < source.length; index += 1) {
    const char = source[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return source.length;
}

function pieces(source: string): Piece[] {
  const out: Piece[] = [];
  let index = 0;
  const push = (kind: Piece["kind"], text: string) => {
    const last = out.at(-1);
    if (last && last.kind === kind && kind !== "word") last.text += text;
    else out.push({ kind, text } as Piece);
  };
  while (index < source.length) {
    const char = source[index]!;
    if (char === "\\") {
      const command = /^\\([A-Za-z]+|.)/.exec(source.slice(index));
      const name = command?.[1] ?? "";
      let end = index + (command?.[0].length ?? 1);
      if (NAME_ARGUMENT.has(name)) {
        // \textcolor{red}{x} names its colour first; the maths after it stays maths.
        while (source[end] === " ") end += 1;
        if (source[end] === "{") end = skipGroup(source, end);
        if (name === "begin" && source[end] === "{") end = skipGroup(source, end);
      }
      push("other", source.slice(index, end));
      index = end;
      continue;
    }
    if (/\s/.test(char)) {
      const run = /^\s+/.exec(source.slice(index))![0];
      push("space", run);
      index += run.length;
      continue;
    }
    const word = /^[A-Za-zÀ-ÿ]+/.exec(source.slice(index));
    if (word) {
      out.push({ kind: "word", text: word[0] });
      index += word[0].length;
      continue;
    }
    push("other", char);
    index += 1;
  }
  return out;
}

export function wordsAsText(latex: string) {
  if (!/[A-Za-z]{4}/.test(latex)) return latex;
  const list = pieces(latex);
  if (!list.some((piece) => piece.kind === "word" && isProse(piece.text))) return latex;
  // A word is in a phrase when it is prose, or a joiner whose run of words holds prose.
  const inPhrase = new Array<boolean>(list.length).fill(false);
  let runStart = -1;
  const closeRun = (end: number) => {
    if (runStart < 0) return;
    const words = list.slice(runStart, end).filter((piece) => piece.kind === "word");
    if (words.some((piece) => isProse(piece.text)))
      for (let index = runStart; index < end; index += 1) if (list[index]!.kind === "word") inPhrase[index] = true;
    runStart = -1;
  };
  list.forEach((piece, index) => {
    if (piece.kind === "word" && isJoiner(piece.text)) {
      if (runStart < 0) runStart = index;
    } else if (piece.kind !== "space") closeRun(index);
  });
  closeRun(list.length);
  let out = "";
  for (let index = 0; index < list.length; index += 1) {
    if (!inPhrase[index]) {
      out += list[index]!.text;
      continue;
    }
    // The phrase: these words and the spaces between them, with the spaces on either side kept inside.
    let end = index;
    while (end + 2 < list.length && list[end + 1]!.kind === "space" && inPhrase[end + 2]) end += 2;
    const before = list[index - 1]?.kind === "space" && index > 1 ? " " : "";
    const after = list[end + 1]?.kind === "space" && end + 2 < list.length ? " " : "";
    const words = list.slice(index, end + 1).map((piece) => (piece.kind === "space" ? " " : piece.text)).join("");
    out += `\\text{${before}${words}${after}}`;
    index = end;
  }
  return out;
}
