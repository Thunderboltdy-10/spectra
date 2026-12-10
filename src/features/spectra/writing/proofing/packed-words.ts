/*
 * A language's every word form, packed for the browser: sorted, and each word
 * written as how many letters it shares with the one before (one character,
 * from "0") and the rest. Every BLOCK-th word is written whole, so a lookup
 * finds its block by binary search and reads at most BLOCK words. Spanish's
 * 657,000 forms fit in a few megabytes; nothing is expanded in memory.
 */

export const BLOCK = 32;
const ZERO = 48;

/** Packs sorted, distinct words (scripts/build-spelling-languages.mjs). */
export function packWords(sorted: readonly string[]): string {
  const lines: string[] = [];
  let previous = "";
  sorted.forEach((word, index) => {
    let shared = 0;
    if (index % BLOCK !== 0) {
      const most = Math.min(previous.length, word.length, 60);
      while (shared < most && previous[shared] === word[shared]) shared += 1;
    }
    lines.push(String.fromCharCode(ZERO + shared) + word.slice(shared));
    previous = word;
  });
  return lines.join("\n");
}

export class PackedWords {
  private readonly starts: Int32Array;

  constructor(private readonly text: string) {
    const starts: number[] = [];
    let line = 0;
    for (let at = 0; at <= text.length; line += 1) {
      if (line % BLOCK === 0) starts.push(at);
      const end = text.indexOf("\n", at);
      if (end < 0) break;
      at = end + 1;
    }
    this.starts = Int32Array.from(starts);
  }

  get size() {
    return this.starts.length * BLOCK;
  }

  private head(block: number) {
    const at = this.starts[block]!;
    const end = this.text.indexOf("\n", at);
    return this.text.slice(at + 1, end < 0 ? this.text.length : end);
  }

  /** Whether the list holds this exact form. */
  has(word: string): boolean {
    if (!word) return false;
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.head(middle) <= word) low = middle;
      else high = middle - 1;
    }
    let at = this.starts[low]!;
    let previous = "";
    for (let read = 0; read < BLOCK && at < this.text.length; read += 1) {
      const end = this.text.indexOf("\n", at);
      const stop = end < 0 ? this.text.length : end;
      const shared = this.text.charCodeAt(at) - ZERO;
      const current = previous.slice(0, shared) + this.text.slice(at + 1, stop);
      if (current === word) return true;
      if (current > word) return false;
      previous = current;
      at = stop + 1;
    }
    return false;
  }
}
