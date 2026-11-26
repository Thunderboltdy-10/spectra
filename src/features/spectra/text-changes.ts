/*
 * Where one text differs from another, word by word, and what look the words
 * written in a changed place take. A blank ("......", "____") filled in, a word
 * swapped or a phrase reworded keeps the look of what it replaced.
 */

export type TextChange = { from: number; to: number; newFrom: number; newTo: number };

/** Words, runs of space, and punctuation; a row of the same mark is one token. */
function tokens(text: string): string[] {
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’]*|\s+|([^])\1*/gu) ?? [];
}

const MAX_PAIRS = 400_000;

/** Offsets where each part starts, and where the last one ends. */
function offsets(parts: readonly string[]) {
  const out = [0];
  for (const part of parts) out.push(out[out.length - 1]! + part.length);
  return out;
}

/** The changed stretches between two texts, in order, as offsets into each. */
export function textChanges(before: string, after: string): TextChange[] {
  if (before === after) return [];
  const left = tokens(before);
  const right = tokens(after);
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start += 1;
  let end = 0;
  while (
    end < left.length - start && end < right.length - start &&
    left[left.length - 1 - end] === right[right.length - 1 - end]
  ) end += 1;
  const rows = left.length - start - end;
  const columns = right.length - start - end;
  const width = columns + 1;
  const matched: Array<[number, number]> = [];
  if (rows && columns && rows * columns <= MAX_PAIRS) {
    // Longer words weigh more, so a shared space never decides what lines up.
    const best = new Uint32Array((rows + 1) * width);
    const weight = (token: string) => (/[\p{L}\p{N}]/u.test(token) ? 4 + token.length : 1);
    for (let row = rows - 1; row >= 0; row -= 1)
      for (let column = columns - 1; column >= 0; column -= 1) {
        const skip = Math.max(best[(row + 1) * width + column]!, best[row * width + column + 1]!);
        const token = left[start + row]!;
        best[row * width + column] = token === right[start + column]
          ? Math.max(skip, best[(row + 1) * width + column + 1]! + weight(token))
          : skip;
      }
    for (let row = 0, column = 0; row < rows && column < columns;) {
      const here = best[row * width + column]!;
      const token = left[start + row]!;
      if (token === right[start + column] && here === best[(row + 1) * width + column + 1]! + weight(token)) {
        matched.push([row, column]);
        row += 1;
        column += 1;
      } else if (here === best[(row + 1) * width + column]!) row += 1;
      else column += 1;
    }
  }
  const leftAt = offsets(left);
  const rightAt = offsets(right);
  const changes: TextChange[] = [];
  let row = 0;
  let column = 0;
  for (const [nextRow, nextColumn] of [...matched, [rows, columns] as [number, number]]) {
    if (nextRow > row || nextColumn > column)
      changes.push({
        from: leftAt[start + row]!,
        to: leftAt[start + nextRow]!,
        newFrom: rightAt[start + column]!,
        newTo: rightAt[start + nextColumn]!,
      });
    row = nextRow + 1;
    column = nextColumn + 1;
  }
  return changes;
}

export type CarriedLook<T> = { look: T | undefined; kept: boolean };

function changedLook<T>(
  before: string,
  looks: readonly T[],
  change: TextChange,
  key: (look: T) => string,
  unsure: "before" | "none",
): T | undefined {
  const replaced: T[] = [];
  for (let at = change.from; at < change.to; at += 1) if (!/\s/u.test(before[at]!)) replaced.push(looks[at]!);
  if (!replaced.length) for (let at = change.from; at < change.to; at += 1) replaced.push(looks[at]!);
  if (replaced.length && replaced.every((look) => key(look) === key(replaced[0]!))) return replaced[0];
  const previous = change.from > 0 ? looks[change.from - 1] : undefined;
  const following = change.to < looks.length ? looks[change.to] : undefined;
  if (!replaced.length && previous !== undefined && following !== undefined && key(previous) === key(following)) return previous;
  if (unsure === "none") return undefined;
  // Words of several looks: the first one's. Words put between others: those before them, as typing does.
  return replaced.length ? replaced[0] : (previous ?? following);
}

/**
 * The look each character of `after` takes. A kept character keeps its own. A
 * changed stretch takes the look of what it replaced when that was one look,
 * and an insertion that of the words on both sides when they share it. Where
 * neither says, `unsure` decides: the nearest look, or none.
 */
export function carriedLooks<T>(
  before: string,
  looks: readonly T[],
  after: string,
  key: (look: T) => string,
  unsure: "before" | "none",
): Array<CarriedLook<T>> {
  const out: Array<CarriedLook<T>> = new Array(after.length);
  let oldAt = 0;
  let newAt = 0;
  const keep = (until: number) => {
    for (; newAt < until; newAt += 1, oldAt += 1) out[newAt] = { look: looks[oldAt], kept: true };
  };
  for (const change of textChanges(before, after)) {
    keep(change.newFrom);
    const look = changedLook(before, looks, change, key, unsure);
    for (; newAt < change.newTo; newAt += 1) out[newAt] = { look, kept: false };
    oldAt = change.to;
  }
  keep(after.length);
  return out;
}

/** How much of the wording two texts share, from 0 to 1. */
export function sharedWording(before: string, after: string) {
  const letters = (value: string) => (value.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const most = Math.max(letters(before), letters(after));
  if (!most) return 1;
  const changed = textChanges(before, after).reduce((sum, change) => sum + letters(after.slice(change.newFrom, change.newTo)), 0);
  return (letters(after) - changed) / most;
}
