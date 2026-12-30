import { firstIdInFile, idAmong } from "../lenses/written-block-ids";
import { richInlineText } from "../../../../shared/document-projection.mjs";
import type { ArtifactLiveValue } from "./artifact-yjs-model";

/*
 * The blocks of an AI edit, as the room has them.
 *
 * A performance names a new block by the id Spectra gave it. When the document
 * is a Word file, the save gives that paragraph the file's own id, so the block
 * on screen answers to another name. Everything that looks for a block of an
 * edit (the hand, the words written so far, whether the edit has landed) asks here.
 */

export type RoomBlock = { id: string; type: string; text: string; record: Record<string, unknown> };

export function blocksOf(value: ArtifactLiveValue | null | undefined): RoomBlock[] {
  const blocks = (value?.content as { blocks?: unknown } | undefined)?.blocks;
  if (!Array.isArray(blocks)) return [];
  return blocks.flatMap((block) => {
    if (!block || typeof block !== "object") return [];
    const record = block as Record<string, unknown>;
    if (typeof record.id !== "string" || !record.id) return [];
    return [{
      id: record.id,
      type: typeof record.type === "string" ? record.type : "paragraph",
      text: typeof record.text === "string" ? record.text : "",
      record,
    }];
  });
}

/** A table's cells, when the block is one. */
function rowsOf(record: Record<string, unknown>): string[][] | null {
  const rows = record.type === "table" ? record.rows : null;
  return Array.isArray(rows) && rows.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === "string")) ? rows : null;
}

/** A block's words in the order the page has them, a line for each cell of a table (ai-speculation-decoration.ts reads them the same way). */
export function wordsOnPage(block: RoomBlock): string {
  return rowsOf(block.record)?.map((row) => row.join("\n")).join("\n") ?? block.text;
}

/**
 * What a block's text says for the things drawn in it rather than typed: an
 * equation, a contents page, a caption's number, a citation. The page has them
 * whole, not letter by letter.
 */
function drawnIn(block: RoomBlock): Array<[from: number, to: number]> {
  if (block.type === "equation") return block.text ? [[0, block.text.length]] : [];
  const content = block.record.inlineContent;
  if (!Array.isArray(content)) return [];
  const drawn: Array<[number, number]> = [];
  let at = 0;
  for (const item of content as Array<Record<string, unknown>>) {
    const text = richInlineText([item]) as string;
    if (block.text.slice(at, at + text.length) !== text) return [];
    if (item.kind !== "text" && text) drawn.push([at, at + text.length]);
    at += text.length;
  }
  return drawn;
}

const lettersOf = (text: string, drawn: ReadonlyArray<readonly [number, number]>) =>
  drawn.reduceRight((rest, [from, to]) => rest.slice(0, from) + rest.slice(to), text);

/** The words so far as the finished block has its lines: a list with bold words in it is written with its items run together. */
function inLinesOf(end: string, text: string) {
  if (end.startsWith(text) || !end.includes("\n")) return text;
  let [at, read] = [0, 0];
  while (read < text.length) {
    if (end[at] === text[read]) read += 1;
    else if (end[at] !== "\n") return text;
    at += 1;
  }
  return end.slice(0, at);
}

/** The letters of a block an edit changes: before it, after it, and as far as the hand has got. */
export function lettersWritten(start: RoomBlock | undefined, current: RoomBlock | undefined, end: RoomBlock) {
  const drawn = drawnIn(end);
  const from = start ? lettersOf(wordsOnPage(start), drawnIn(start)) : "";
  const to = lettersOf(wordsOnPage(end), drawn);
  if (!current) return { from, to, text: from };
  if (!drawn.length && from === (start ? wordsOnPage(start) : "")) return { from, to, text: inLinesOf(to, wordsOnPage(current)) };
  // Written so far, up to where the next drawn thing stands; words changed around one land together.
  return { from, to, text: end.text.startsWith(current.text) ? lettersOf(current.text, drawn) : from };
}

/**
 * The document before an edit, with each table's own text already as the edit
 * leaves it. That text only repeats the cells and is nowhere on the page, so
 * the hand works in the cells alone.
 */
export function withTablesRead(base: ArtifactLiveValue, desired: ArtifactLiveValue): ArtifactLiveValue {
  const after = new Map(blocksOf(desired).map((block) => [block.id, block]));
  const stale = blocksOf(base).filter((block) => rowsOf(block.record) && after.has(block.id) && rowsOf(after.get(block.id)!.record) && after.get(block.id)!.text !== block.text);
  if (!stale.length) return base;
  const texts = new Map(stale.map((block) => [block.id, after.get(block.id)!.text]));
  const content = base.content as { blocks: Array<Record<string, unknown>> };
  return { ...base, content: { ...content, blocks: content.blocks.map((block) => (texts.has(block?.id as string) ? { ...block, text: texts.get(block.id as string) } : block)) } } as ArtifactLiveValue;
}

/** The same value, however it is written out: the order of its fields says nothing, nor does an empty one. */
export function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) return false;
  if (Array.isArray(left)) return left.length === (right as unknown[]).length && left.every((item, index) => sameValue(item, (right as unknown[])[index]));
  const [one, other] = [left as Record<string, unknown>, right as Record<string, unknown>];
  return [...new Set([...Object.keys(one), ...Object.keys(other)])].every((key) => sameValue(one[key], other[key]));
}

export type EditBlocks = {
  /** The blocks this edit adds, by the id it gave them. */
  added: ReadonlyMap<string, RoomBlock>;
  /** Blocks that were there and that it changes: what they read before and after. */
  changed: ReadonlyMap<string, { before: RoomBlock; after: RoomBlock }>;
  removed: ReadonlySet<string>;
  /** The document's order once the edit is in. */
  order: readonly RoomBlock[];
};

export function editBlocks(base: ArtifactLiveValue, desired: ArtifactLiveValue): EditBlocks {
  const before = new Map(blocksOf(base).map((block) => [block.id, block]));
  const order = blocksOf(desired);
  const added = new Map<string, RoomBlock>();
  const changed = new Map<string, { before: RoomBlock; after: RoomBlock }>();
  for (const block of order) {
    const was = before.get(block.id);
    if (!was) added.set(block.id, block);
    else if (!sameValue(was.record, block.record)) changed.set(block.id, { before: was, after: block });
  }
  const kept = new Set(order.map((block) => block.id));
  return { added, changed, removed: new Set([...before.keys()].filter((id) => !kept.has(id))), order };
}

const plain = (text: string) => text.replace(/\s+/g, "");

/** The id each added block has in the room; one that is not there yet has none. */
export function idsInRoom(edit: EditBlocks, live: ArtifactLiveValue | null): Map<string, string> {
  const names = new Map<string, string>();
  if (!edit.added.size) return names;
  const room = blocksOf(live);
  const ids = new Set(room.map((block) => block.id));
  const known = new Set(edit.order.map((block) => block.id));
  edit.order.forEach((block, index) => {
    if (!edit.added.has(block.id)) return;
    const own = idAmong(block, ids);
    if (own) {
      names.set(block.id, own);
      return;
    }
    // Under a name of its own altogether: the new block just after its neighbour, with these words.
    const before = edit.order[index - 1];
    const neighbour = before ? names.get(before.id) ?? before.id : undefined;
    const at = neighbour ? room.findIndex((entry) => entry.id === neighbour) : -1;
    if (neighbour && at < 0) return;
    const there = room[at + 1];
    if (there && !known.has(there.id) && !edit.removed.has(there.id) && plain(there.text) === plain(block.text))
      names.set(block.id, there.id);
  });
  return names;
}

/** Every name a block may turn up under, so what is said about it holds from the frame it arrives. */
export function namesOf(block: { id: string; type: string }, names?: ReadonlyMap<string, string>): string[] {
  return [...new Set([block.id, firstIdInFile(block), names?.get(block.id)].filter((id): id is string => Boolean(id)))];
}
