/**
 * Three-way merge of a note's words. Spectra and OneNote can both change the
 * same note between syncs; each side's change is kept when they touch
 * different lines, or different words of the same line. Only an edit to the
 * very same words on both sides leaves Spectra's version, which the next write
 * sends back to OneNote.
 */

type Hunk = { start: number; end: number; items: string[] };

/** Equal items of two lists, in order (longest common subsequence). */
function pairs(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length, m = b.length;
  let start = 0;
  while (start < n && start < m && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < n - start && end < m - start && a[n - 1 - end] === b[m - 1 - end]) end += 1;
  const head = Array.from({ length: start }, (_, index) => [index, index] as [number, number]);
  const tail = Array.from({ length: end }, (_, index) => [n - end + index, m - end + index] as [number, number]);
  const midA = a.slice(start, n - end), midB = b.slice(start, m - end);
  if (midA.length * midB.length > 1_000_000) return [...head, ...tail];
  const table = Array.from({ length: midA.length + 1 }, () => new Uint32Array(midB.length + 1));
  for (let i = midA.length - 1; i >= 0; i -= 1)
    for (let j = midB.length - 1; j >= 0; j -= 1)
      table[i]![j] = midA[i] === midB[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const middle: Array<[number, number]> = [];
  let i = 0, j = 0;
  while (i < midA.length && j < midB.length) {
    if (midA[i] === midB[j]) middle.push([start + i++, start + j++]);
    else if (table[i + 1]![j]! >= table[i]![j + 1]!) i += 1;
    else j += 1;
  }
  return [...head, ...middle, ...tail];
}

/** What changed from `base` to `next`: ranges of base replaced by items. */
function hunks(base: string[], next: string[]): Hunk[] {
  const out: Hunk[] = [];
  let i = 0, j = 0;
  for (const [bi, ni] of [...pairs(base, next), [base.length, next.length] as [number, number]]) {
    if (bi > i || ni > j) out.push({ start: i, end: bi, items: next.slice(j, ni) });
    i = bi + 1;
    j = ni + 1;
  }
  return out;
}

const touches = (a: Hunk, b: Hunk) =>
  a.start < b.end && b.start < a.end || // overlapping ranges
  a.start === b.start && (a.start === a.end || b.start === b.end) || // an insert where the other edits
  a.start === a.end && a.start > b.start && a.start < b.end ||
  b.start === b.end && b.start > a.start && b.start < a.end;

/** Both sides' changes to `base`, or undefined when they change the same items differently. */
export function merge3(base: string[], ours: string[], theirs: string[]): string[] | undefined {
  const mine = hunks(base, ours), other = hunks(base, theirs);
  const all: Array<Hunk & { side: 0 | 1 }> = [...mine.map((hunk) => ({ ...hunk, side: 0 as const })), ...other.map((hunk) => ({ ...hunk, side: 1 as const }))]
    .sort((a, b) => a.start - b.start || a.end - b.end || a.side - b.side);
  const applied: Hunk[] = [];
  for (const hunk of all) {
    const last = applied[applied.length - 1];
    if (last && touches(last, hunk)) {
      // The same change made on both sides is one change.
      if (last.start === hunk.start && last.end === hunk.end && last.items.join("\u0000") === hunk.items.join("\u0000")) continue;
      return undefined;
    }
    applied.push(hunk);
  }
  const out: string[] = [];
  let at = 0;
  for (const hunk of applied) {
    out.push(...base.slice(at, hunk.start), ...hunk.items);
    at = hunk.end;
  }
  out.push(...base.slice(at));
  return out;
}

/** A note's text with both sides' edits: by line, then by word; Spectra's when they clash. */
export function mergeText(base: string, ours: string, theirs: string) {
  if (ours === base) return theirs;
  if (theirs === base || ours === theirs) return ours;
  const lines = merge3(base.split("\n"), ours.split("\n"), theirs.split("\n"));
  if (lines) return lines.join("\n");
  const words = (value: string) => value.split(/(\s+)/).filter(Boolean);
  const merged = merge3(words(base), words(ours), words(theirs));
  return merged ? merged.join("") : ours;
}
