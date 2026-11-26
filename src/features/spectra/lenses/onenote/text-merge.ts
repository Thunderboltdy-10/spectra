/**
 * Three-way merge of a note's words. Spectra and OneNote can both change the
 * same note between syncs; each side's change is kept when they touch
 * different lines, or different words of the same line. Where both rewrote the
 * very same words, both lines are kept, one after the other: nothing is lost,
 * and nobody has to stop and choose.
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

/**
 * Both sides' changes to `base`. Where they change the same items
 * differently, `settle` says what stands there.
 */
export function merge3(base: string[], ours: string[], theirs: string[], settle: (base: string[], ours: string[], theirs: string[]) => string[] | undefined): string[] | undefined {
  const all = [
    ...hunks(base, ours).map((hunk) => ({ ...hunk, side: 0 as 0 | 1 })),
    ...hunks(base, theirs).map((hunk) => ({ ...hunk, side: 1 as 0 | 1 })),
  ].sort((a, b) => a.start - b.start || a.end - b.end || a.side - b.side);
  // Changes that touch one another are settled together.
  const groups: Array<typeof all> = [];
  for (const hunk of all) {
    const group = groups[groups.length - 1];
    if (group?.some((other) => other.side !== hunk.side && touches(other, hunk))) group.push(hunk);
    else groups.push([hunk]);
  }
  const out: string[] = [];
  let at = 0;
  for (const group of groups) {
    const start = Math.min(...group.map((hunk) => hunk.start)), end = Math.max(...group.map((hunk) => hunk.end));
    // What one side has in this stretch of the base.
    const side = (which: 0 | 1) => {
      const items: string[] = [];
      let from = start;
      for (const hunk of group) {
        if (hunk.side !== which) continue;
        items.push(...base.slice(from, hunk.start), ...hunk.items);
        from = hunk.end;
      }
      return [...items, ...base.slice(from, end)];
    };
    out.push(...base.slice(at, start));
    const one = side(0), other = side(1);
    const mineOnly = group.every((hunk) => hunk.side === 0), theirsOnly = group.every((hunk) => hunk.side === 1);
    const settled = mineOnly ? one : theirsOnly ? other : one.join("\u0000") === other.join("\u0000") ? one : settle(base.slice(start, end), one, other);
    if (!settled) return undefined;
    out.push(...settled);
    at = end;
  }
  out.push(...base.slice(at));
  return out;
}

/** A line without the marks OneNote may write another way. */
const bare = (value: string) => value.replace(/[*_~`\\#>|-]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** A note's text with both sides' edits: by line, then by word. Lines both sides rewrote are both kept. */
export function mergeText(base: string, ours: string, theirs: string) {
  if (ours === base) return theirs;
  if (theirs === base || ours === theirs) return ours;
  const merged = merge3(base.split("\n"), ours.split("\n"), theirs.split("\n"), (b, o, t) => {
    const before = bare(b.join("\n")), mine = bare(o.join("\n")), other = bare(t.join("\n"));
    // Only written another way on one side: the other side's words stand.
    if (other === before || other === mine) return o;
    if (mine === before) return t;
    if (b.length) {
      const words = (lines: string[]) => lines.join("\n").split(/(\s+)/).filter(Boolean);
      const both = merge3(words(b), words(o), words(t), () => undefined);
      if (both) return both.join("").split("\n");
    }
    // One side took the lines out and the other changed them: the change stays.
    if (!other) return o;
    if (!mine) return t;
    const kept = new Set(o.map(bare));
    // A line either side took out is out; what each wrote stays.
    return [...o.filter((line) => !b.includes(line) || t.includes(line)), ...t.filter((line) => !kept.has(bare(line)) && !b.includes(line))];
  });
  return merged!.join("\n");
}
