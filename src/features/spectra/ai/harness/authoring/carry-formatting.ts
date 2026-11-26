import { carriedLooks, sharedWording, type CarriedLook } from "../../../text-changes";
import { isWrittenMark, parseInline, serializeInline, type PmMark, type PmNode } from "./markdown";

/*
 * An edit changes words, not their look. The assistant writes Markdown, which
 * says some of a look (bold, colour) and not the rest (a font, a size), and it
 * often leaves out even what it could have said: a bold "......" comes back as a
 * plain word. Words that stayed keep their look and words written over others
 * take the look of those, unless the edit plainly says otherwise.
 */

/** Looks that belong to the words they were on: replaced words do not become a link or code. */
const WORDS_OWN = new Set(["link", "code", "math"]);

/** A colour the Markdown wrote and a font the words had share one text-style mark, as the editor keeps them. */
export function combineMarks(written: readonly PmMark[], kept: readonly PmMark[]): PmMark[] {
  const out = [...written];
  for (const mark of kept) {
    const same = out.findIndex((other) => other.type === mark.type);
    if (same < 0) out.push(mark);
    else if (mark.type === "textStyle") out[same] = { ...mark, attrs: { ...(mark.attrs ?? {}), ...(out[same]!.attrs ?? {}) } };
  }
  return out;
}

const OBJECT = "￼";
const isInline = (nodes: readonly PmNode[] | undefined) => nodes?.some((node) => node.type === "text") ?? false;
const textOf = (node: PmNode) => (node.type === "text" ? (node.text ?? "") : OBJECT);
const plainText = (nodes: readonly PmNode[]) => nodes.map(textOf).join("");
const looksOf = (nodes: readonly PmNode[]) =>
  nodes.flatMap((node) => Array.from({ length: textOf(node).length }, () => node.marks ?? []));
const key = (marks: readonly PmMark[]) => JSON.stringify(marks.map((mark) => JSON.stringify(mark)).sort());
const written = (marks: readonly PmMark[] | undefined) => (marks ?? []).filter(isWrittenMark);
const unwritten = (marks: readonly PmMark[] | undefined) => (marks ?? []).filter((mark) => !isWrittenMark(mark));
const deepText = (node: PmNode): string => (node.type === "text" ? (node.text ?? "") : (node.content ?? []).map(deepText).join(" "));

/** Below this much shared wording a line is new text, and only a look it had all over says anything about it. */
const SAME_LINE = 0.35;

/** New writing of some inline content, each piece with the look of the words it stands for. */
export function carriedInline(next: readonly PmNode[], old: readonly PmNode[]): PmNode[] {
  const before = plainText(old);
  const after = plainText(next);
  if (!before || !after) return [...next];
  const oldLooks = looksOf(old);
  const unsaid = carriedLooks(before, oldLooks.map(unwritten), after, key, "before");
  // The same words with less on them is the edit: someone asked for the bold to go.
  const same = before === after;
  const rewritten = !same && sharedWording(before, after) < SAME_LINE;
  const oldWritten = oldLooks.map((marks) => written(marks).filter((mark) => !WORDS_OWN.has(mark.type)));
  const uniform = oldWritten.every((marks) => key(marks) === key(oldWritten[0]!)) ? oldWritten[0] : undefined;
  const said: Array<CarriedLook<PmMark[]>> = same
    ? []
    : rewritten
      ? Array.from({ length: after.length }, () => ({ look: uniform, kept: false }))
      : carriedLooks(before, oldWritten, after, key, "none");
  // Written with no formatting at all: it was left out, not taken off.
  const bare = !next.some((node) => written(node.marks).length);
  const out: PmNode[] = [];
  let at = 0;
  for (const node of next) {
    if (node.type !== "text") {
      out.push(node);
      at += 1;
      continue;
    }
    const own = written(node.marks);
    for (const char of node.text ?? "") {
      const carried = said[at];
      const look = carried?.look && !own.length && (bare || !carried.kept) ? carried.look : [];
      const marks = combineMarks([...own, ...look], unsaid[at]?.look ?? []);
      at += char.length;
      const last = out[out.length - 1];
      if (last?.type === "text" && key(last.marks ?? []) === key(marks)) last.text = `${last.text}${char}`;
      else out.push({ type: "text", text: char, ...(marks.length ? { marks } : {}) });
    }
  }
  return out;
}

/** Each new child beside the old one it stands for: the same text first, then the same place. */
function pairs(next: readonly PmNode[], old: readonly PmNode[]): Array<PmNode | undefined> {
  const free = new Set(old.map((_, index) => index));
  const found = next.map((child) => {
    const text = deepText(child);
    const at = old.findIndex((other, index) => free.has(index) && other.type === child.type && deepText(other) === text);
    if (at >= 0) free.delete(at);
    return at;
  });
  return next.map((child, index) => {
    if (found[index]! >= 0) return old[found[index]!];
    const before = Math.max(-1, ...found.slice(0, index));
    const after = found.slice(index + 1).filter((at) => at > before);
    const end = after.length ? Math.min(...after) : old.length;
    const at = [...free].sort((a, b) => a - b).find((candidate) => candidate > before && candidate < end && old[candidate]!.type === child.type);
    if (at === undefined) return undefined;
    free.delete(at);
    return old[at];
  });
}

/** A rewritten block in the look of the block it replaced, through lists and tables too. */
export function withLookOfOldWords(next: PmNode, old: PmNode): PmNode {
  if (!next.content?.length || !old.content?.length) return next;
  if (isInline(next.content) || isInline(old.content))
    return isInline(next.content) && isInline(old.content) ? { ...next, content: carriedInline(next.content, old.content) } : next;
  const matched = pairs(next.content, old.content);
  return {
    ...next,
    content: next.content.map((child, index) => (matched[index] ? withLookOfOldWords(child, matched[index]) : child)),
  };
}

const LINE_START = /^(\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)*)([^]*)$/;

/** The same for text kept as Markdown: a card, a question, words on a board. */
export function carriedMarkdown(before: string, after: string): string {
  if (before === after || !/[*_~=^`<{[]/.test(before)) return after;
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start += 1;
  let end = 0;
  while (
    end < oldLines.length - start && end < newLines.length - start &&
    oldLines[oldLines.length - 1 - end] === newLines[newLines.length - 1 - end]
  ) end += 1;
  return newLines
    .map((line, index) => {
      if (index < start || index >= newLines.length - end || index >= oldLines.length - end) return line;
      const oldWords = LINE_START.exec(oldLines[index]!)?.[2] ?? "";
      const [, lead = "", words = ""] = LINE_START.exec(line) ?? [];
      const oldNodes = parseInline(oldWords);
      const nodes = parseInline(words);
      // Only where Markdown reads back as it was written, so nothing else on the line moves.
      if (!words || serializeInline(nodes) !== words || serializeInline(oldNodes) !== oldWords) return line;
      return `${lead}${serializeInline(carriedInline(nodes, oldNodes))}`;
    })
    .join("\n");
}
