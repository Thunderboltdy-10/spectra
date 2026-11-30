import { textHunks } from "./hand/text";

export type WordDiffSegment = { kind: "same" | "added" | "removed"; text: string };

/**
 * Two versions of one text as runs of kept, removed and added words, in
 * reading order: what a person would mark up by hand.
 */
export function wordDiff(before: string, after: string): WordDiffSegment[] {
  if (before === after) return before ? [{ kind: "same", text: before }] : [];
  const segments: WordDiffSegment[] = [];
  const push = (kind: WordDiffSegment["kind"], text: string) => {
    if (!text) return;
    const last = segments.at(-1);
    if (last?.kind === kind) last.text += text;
    else segments.push({ kind, text });
  };
  let at = 0;
  for (const hunk of textHunks(before, after)) {
    push("same", before.slice(at, hunk.start));
    push("removed", hunk.removed);
    push("added", hunk.inserted);
    at = hunk.start + hunk.removed.length;
  }
  push("same", before.slice(at));
  return segments;
}

/** Long unchanged stretches folded to their ends, so the changes stay in view. */
export function foldUnchanged(segments: readonly WordDiffSegment[], keep = 80): WordDiffSegment[] {
  return segments.map((segment, index) => {
    if (segment.kind !== "same" || segment.text.length <= keep * 2 + 12) return segment;
    const first = index === 0;
    const last = index === segments.length - 1;
    const head = first ? "" : segment.text.slice(0, keep);
    const tail = last ? "" : segment.text.slice(-keep);
    return { kind: "same", text: `${head}${head || tail ? " … " : "…"}${tail}`.trim() || "…" };
  });
}

export type TextSpan = { start: number; end: number };

/**
 * Where the changes sit in each text, as character ranges: removed words in
 * `before`, added words in `after`. Edges are trimmed so a tint never starts
 * or ends on a space.
 */
export function changedRanges(segments: readonly WordDiffSegment[]): { before: TextSpan[]; after: TextSpan[] } {
  const before: TextSpan[] = [];
  const after: TextSpan[] = [];
  let atBefore = 0;
  let atAfter = 0;
  const mark = (spans: TextSpan[], at: number, text: string) => {
    const start = at + (text.length - text.trimStart().length);
    const end = at + text.trimEnd().length;
    if (end > start) spans.push({ start, end });
  };
  for (const segment of segments) {
    if (segment.kind === "same") {
      atBefore += segment.text.length;
      atAfter += segment.text.length;
    } else if (segment.kind === "removed") {
      mark(before, atBefore, segment.text);
      atBefore += segment.text.length;
    } else {
      mark(after, atAfter, segment.text);
      atAfter += segment.text.length;
    }
  }
  return { before, after };
}
