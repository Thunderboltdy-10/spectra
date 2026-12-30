/*
 * Looking for the mark that closes another one, in words somebody else wrote.
 * Every `[` or `*` that is never closed is looked for to the end of the text,
 * so 200 KB of nothing but `[` takes minutes. The searches of one reading
 * share an allowance no real text comes near; once it is spent, what is left
 * is read as plain words.
 */

let left = 0;
let open = 0;
const DEEPEST = 120;

/** Reads `text`, on one allowance however many readings are inside it. */
export function sparingly<T>(text: string, read: () => T): T {
  if (!open) left = 5_000_000 + text.length * 40;
  open += 1;
  try {
    return read();
  } finally {
    open -= 1;
  }
}

/** Takes from the allowance; true once nothing is left of it. */
export const spent = (steps = 1) => (left -= steps) < 0;

/** Readings inside readings, past anything a person nests. */
export const tooDeep = () => open > DEEPEST;

/** `indexOf`, from the allowance. */
export function findSparingly(text: string, piece: string, from: number) {
  if (left < 0) return -1;
  const found = text.indexOf(piece, from);
  left -= (found < 0 ? text.length : found) - from + 1;
  return found;
}
