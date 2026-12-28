import { canonicalSemanticValue, semanticallyEqual } from "../../../../shared/canonical-json";
import type { ArtifactTypeKey } from "../artifacts/types";
import { documentBlocksFromJson, documentContentToProseMirrorJson, type DocumentJsonNode } from "../lenses/document-projection";
import { mergeThreeWay } from "../lenses/three-way-merge";

/*
 * An AI edit is worked out on the work as it was read, and saved a moment
 * later. What anyone wrote in between is in neither side of it, so saving the
 * edit as it is would take their words away again. Here the edit is brought
 * onto the work as it is now: what it changed goes in, everything else stays as
 * the others have it. In a paragraph both are in, the words of both are kept.
 */

type Json = Record<string, unknown>;

/** Above this many pairs to compare, a list is taken as the edit has it. */
const MAX_PAIRS = 1_000_000;

const isRecord = (value: unknown): value is Json => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const written = (value: unknown) => JSON.stringify(canonicalSemanticValue(value)) ?? "";

/** The place in `base` each item of `side` comes from: the same item, or the one it was changed from; -1 for a new one. */
function placesIn(base: readonly string[], side: readonly string[]): number[] {
  const places = new Array<number>(side.length).fill(-1);
  let start = 0;
  while (start < base.length && start < side.length && base[start] === side[start]) places[start] = start++;
  let end = 0;
  while (end < base.length - start && end < side.length - start && base[base.length - 1 - end] === side[side.length - 1 - end]) {
    end += 1;
    places[side.length - end] = base.length - end;
  }
  const [rows, columns] = [base.length - start - end, side.length - start - end];
  if (rows > 0 && columns > 0 && rows * columns <= MAX_PAIRS) {
    const table = Array.from({ length: rows + 1 }, () => new Uint32Array(columns + 1));
    for (let row = rows - 1; row >= 0; row -= 1)
      for (let column = columns - 1; column >= 0; column -= 1)
        table[row]![column] = base[start + row] === side[start + column]
          ? table[row + 1]![column + 1]! + 1
          : Math.max(table[row + 1]![column]!, table[row]![column + 1]!);
    for (let row = 0, column = 0; row < rows && column < columns; ) {
      if (base[start + row] === side[start + column]) places[start + column++] = start + row++;
      else if (table[row + 1]![column]! >= table[row]![column + 1]!) row += 1;
      else column += 1;
    }
  }
  // As many items in a gap as there were: each was changed in its place.
  for (let index = 0; index < side.length; index += 1) {
    if (places[index] !== -1) continue;
    let until = index;
    while (until < side.length && places[until] === -1) until += 1;
    const from = index ? places[index - 1]! + 1 : 0;
    const to = until < side.length ? places[until]! : base.length;
    if (to - from === until - index) for (let at = index; at < until; at += 1) places[at] = from + at - index;
    index = until;
  }
  return places;
}

function idOf(value: unknown): string {
  if (!isRecord(value)) return "";
  const own = isRecord(value.attrs) ? value.attrs.blockId : value.id;
  return typeof own === "string" ? own : "";
}

type Named<T> = { name: string; value: T };

/** The three lists with one name for what is the same item in each. */
function named<T>(base: readonly T[], ours: readonly T[], live: readonly T[], keyOf: (value: T) => string): [Named<T>[], Named<T>[], Named<T>[]] {
  const ids = base.map(idOf);
  if (ids.every(Boolean) && new Set(ids).size === ids.length) {
    const byId = (side: readonly T[], who: string) => {
      const seen = new Set<string>();
      return side.map((value, index) => {
        const id = idOf(value);
        const name = id && !seen.has(id) ? `id:${id}` : `${who}:${index}`;
        seen.add(id);
        return { name, value };
      });
    };
    return [byId(base, "base"), byId(ours, "ours"), byId(live, "live")];
  }
  const keys = base.map(keyOf);
  const byPlace = (side: readonly T[], who: string) => {
    const places = placesIn(keys, side.map(keyOf));
    return side.map((value, index) => ({ name: places[index] === -1 ? `${who}:${index}` : `at:${places[index]}`, value }));
  };
  return [base.map((value, index) => ({ name: `at:${index}`, value })), byPlace(ours, "ours"), byPlace(live, "live")];
}

function mergeList<T>(base: readonly T[], ours: readonly T[], live: readonly T[], keyOf: (value: T) => string, both: (base: T | undefined, ours: T, live: T) => T): T[] {
  const [from, edited, now] = named(base, ours, live, keyOf);
  return mergeThreeWay<Named<T>>({
    base: from,
    ours: edited,
    theirs: now,
    id: (item) => item.name,
    equal: (left, right) => (!left || !right ? left === right : keyOf(left.value) === keyOf(right.value)),
    conflictResolution: "ours",
    // Taken out on one side and written in on the other: the words stay.
    mergeRegion: (was, mine, theirs) => (mine && theirs ? { name: mine.name, value: both(was?.value, mine.value, theirs.value) } : theirs ?? mine),
  }).value.map((item) => item.value);
}

/** Words, the spaces between them and the marks, one by one. */
const wordsOf = (text: string) => text.match(/\s+|[\p{L}\p{N}_'’-]+|[^\s\p{L}\p{N}_'’-]/gu) ?? [];

function mergeText(base: string, ours: string, live: string): string {
  // The same word changed by both: the one a person typed.
  return mergeList(wordsOf(base), wordsOf(ours), wordsOf(live), (word) => word, (_was, _mine, theirs) => theirs).join("");
}

/** Any content, field by field and item by item. */
function mergeValue(base: unknown, ours: unknown, live: unknown): unknown {
  if (semanticallyEqual(ours, base)) return live;
  if (semanticallyEqual(live, base) || semanticallyEqual(ours, live)) return ours;
  if (isRecord(ours) && isRecord(live)) {
    const was = isRecord(base) ? base : {};
    return Object.fromEntries(
      [...new Set([...Object.keys(live), ...Object.keys(ours)])]
        .map((key) => [key, mergeValue(was[key], ours[key], live[key])] as const)
        .filter(([, value]) => value !== undefined),
    );
  }
  if (Array.isArray(ours) && Array.isArray(live))
    return mergeList<unknown>(Array.isArray(base) ? base : [], ours, live, written, mergeValue);
  // Only running text has words to put together; a colour, a date or a link is one or the other.
  if (typeof base === "string" && typeof ours === "string" && typeof live === "string" && /\s/.test(base.trim())) return mergeText(base, ours, live);
  return ours === undefined ? live : ours;
}

const isInline = (node: DocumentJsonNode) => (node.content ?? []).some((child) => child.type === "text");

/** A paragraph's words, each with the look it has. */
const inlineWords = (node: DocumentJsonNode): DocumentJsonNode[] =>
  (node.content ?? []).flatMap((child) => (child.type === "text" ? wordsOf(child.text ?? "").map((text) => ({ ...child, text })) : [child]));

function joined(words: readonly DocumentJsonNode[]): DocumentJsonNode[] {
  const runs: DocumentJsonNode[] = [];
  for (const word of words) {
    const last = runs.at(-1);
    if (word.type === "text" && last?.type === "text" && written(last.marks ?? []) === written(word.marks ?? [])) runs[runs.length - 1] = { ...last, text: `${last.text ?? ""}${word.text ?? ""}` };
    else runs.push(word);
  }
  return runs;
}

function mergeNode(base: DocumentJsonNode | undefined, ours: DocumentJsonNode, live: DocumentJsonNode): DocumentJsonNode {
  if (base && semanticallyEqual(ours, base)) return live;
  if ((base && semanticallyEqual(live, base)) || semanticallyEqual(ours, live)) return ours;
  const was: DocumentJsonNode = base ?? { type: ours.type };
  const { content: _was, ...baseRest } = was;
  const { content: _ours, ...oursRest } = ours;
  const { content: _live, ...liveRest } = live;
  const rest = mergeValue(baseRest, oursRest, liveRest) as DocumentJsonNode;
  const inline = isInline(ours) || isInline(live) || isInline(was);
  const content = inline
    ? joined(mergeList(inlineWords(was), inlineWords(ours), inlineWords(live), written, (_was, _mine, theirs) => theirs))
    : mergeList(was.content ?? [], ours.content ?? [], live.content ?? [], written, mergeNode);
  return { ...rest, ...(content.length ? { content } : {}) };
}

/** `edited`, worked out on `read`, brought onto `live`: the work as it is now. */
export function keepOthersWriting(type: ArtifactTypeKey, read: unknown, edited: unknown, live: unknown): unknown {
  if (!isRecord(read) || !isRecord(edited) || !isRecord(live) || semanticallyEqual(read, live)) return edited;
  if (type !== "document") return mergeValue(read, edited, live);
  // A document is its page; its blocks and outline are read off it again.
  const parts = ({ tiptap: _tiptap, blocks: _blocks, outline: _outline, ...rest }: Json) => rest;
  const page = mergeNode(...([read, edited, live].map((content) => documentContentToProseMirrorJson(content)) as [DocumentJsonNode, DocumentJsonNode, DocumentJsonNode]));
  return { ...(mergeValue(parts(read), parts(edited), parts(live)) as Json), tiptap: page, blocks: documentBlocksFromJson(page) };
}
