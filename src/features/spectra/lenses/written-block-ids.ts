/*
 * A block written in Spectra has an id of its own; the paragraph a save writes
 * for it has Word's (`w14:paraId`). Word's is made from Spectra's, so the two
 * are one block wherever they meet: a later save changes the paragraph it
 * wrote before, and words changed only in Word merge instead of clashing.
 */

/** Enough for a block that was written again and again before the two were matched. */
const SALTS = 32;

/** A stable 31-bit Word id: with the sign bit set, Word calls the file damaged. */
export function stableHex(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) & 0x7fffffff).toString(16).padStart(8, "0").toUpperCase();
}

/** The Word id a block is written with; `salt` counts up while another paragraph has it. */
export function writtenBlockHex(blockId: string, salt = 0) {
  return stableHex(`spectra-docx-insert:${blockId}${salt ? `:${salt}` : ""}`);
}

const FROM_WORD = /^docx:/;

const idInFile = (block: { id: string; type: string }, salt: number) =>
  `docx:${block.type === "table" ? "table" : "paragraph"}:${writtenBlockHex(block.id, salt).toLowerCase()}`;

/** The id a Word file gives this block, unless another paragraph has it already. */
export const firstIdInFile = (block: { id: string; type: string }) => (FROM_WORD.test(block.id) ? block.id : idInFile(block, 0));

/** The one of `ids` that is this block: its own, or the one the file has for it. */
export function idAmong(block: { id: string; type: string }, ids: ReadonlySet<string>): string | undefined {
  if (ids.has(block.id)) return block.id;
  if (!block.id || !ids.size || FROM_WORD.test(block.id)) return undefined;
  for (let salt = 0; salt < SALTS; salt += 1) if (ids.has(idInFile(block, salt))) return idInFile(block, salt);
  return undefined;
}

type Named = { id: string; type: string };

/**
 * The file's id for each block written in Spectra: the paragraph an earlier
 * save wrote for it when `inFile` has one, else the id this save gives it.
 * A paragraph another block already stands for (`used`) is never taken twice, nor one
 * of another kind (a table, a list of the other sort).
 */
export function idsForFile(blocks: readonly Named[], inFile: ReadonlyMap<string, Named>, used: Iterable<string>): Map<string, string> {
  const taken = new Set(used);
  const ids = new Map<string, string>();
  const kindOf = (type: string) => (type === "table" || type.startsWith("list") ? type : "paragraph");
  for (const block of blocks) {
    if (!block.id || FROM_WORD.test(block.id) || inFile.has(block.id) || ids.has(block.id)) continue;
    let written: string | undefined;
    let free: string | undefined;
    for (let salt = 0; salt < SALTS && !written; salt += 1) {
      const id = idInFile(block, salt);
      if (taken.has(id)) continue;
      const there = inFile.get(id);
      if (there && kindOf(there.type) === kindOf(block.type)) written = id;
      else if (!there) free ??= id;
    }
    const id = written ?? free;
    if (!id) continue;
    taken.add(id);
    ids.set(block.id, id);
  }
  return ids;
}

/** The region id a Word file will give the paragraph written for `blockId`. */
export function writtenParagraphId(blockId: string) {
  return `docx:paragraph:${writtenBlockHex(blockId).toLowerCase()}`;
}
