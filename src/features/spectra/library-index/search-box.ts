import { foldWords, saysNothing, understand, wordsOf, type SearchNames, type SearchPart } from "./understand";

/*
 * What stands in a search box that understands: the phrases already turned
 * into labels, then what is still being typed. Pure, so the rules of when words
 * become a label, and how they come back, are tested without a page.
 *
 * A phrase becomes a label once it is finished: a space after it, or a pause.
 * Typing on right after a pause takes the word up again, so "May" can still
 * become "Maybe".
 */

export type SearchBox = {
  /** Phrases that are labels now, as they were typed. */
  settled: readonly string[];
  text: string;
  /** Phrases (folded) taken back out of a label: searched as words from then on. */
  asWords: readonly string[];
  /** The last label came from a pause, not a space. */
  paused?: boolean;
};

export const EMPTY_BOX: SearchBox = { settled: [], text: "", asWords: [] };

export type SearchLabel = { key: string; label: string; phrase: string };

type Reading = { now: number; names?: SearchNames };

/** Everything typed, labels and words, in the order it was. */
export const boxWords = (box: SearchBox) => [...box.settled, box.text.trim()].filter(Boolean).join(" ");

export const readBox = (box: SearchBox, reading: Reading) => understand(boxWords(box), { ...reading, asWords: box.asWords });

const lengthOf = (phrases: readonly string[]) => phrases.reduce((sum, phrase) => sum + wordsOf(phrase).length, 0);

/** Moves what is finished into labels: every part with something after it, and with `all` the last one too. */
function settle(box: SearchBox, reading: Reading, all: boolean): SearchBox {
  const kept = lengthOf(box.settled);
  const typed = wordsOf(box.text);
  const open = all || /\s$/.test(box.text) ? 0 : 1;
  const { parts } = readBox(box, reading);
  const done = parts.filter((part) => part.end > kept && part.end <= kept + typed.length - open);
  if (!done.length) return box;
  const settled = [...box.settled];
  const taken = new Set<number>();
  for (const part of done) {
    if (part.start < kept) {
      // It grew out of the last labels ("May", then "2025"): they become one.
      while (settled.length && lengthOf(settled) > part.start) settled.pop();
    }
    settled.push(part.phrase);
    for (let at = Math.max(part.start, kept); at < part.end; at++) taken.add(at - kept);
    // The small word that led up to it goes with it ("slides of today").
    for (let at = part.start - kept - 1; at >= 0 && !taken.has(at) && saysNothing(typed[at]!); at--) taken.add(at);
  }
  const left = typed.filter((_, at) => !taken.has(at)).join(" ");
  return { settled, text: left && /\s$/.test(box.text) ? `${left} ` : left, asWords: box.asWords };
}

/** What was typed is now `next`. */
export function typeInBox(box: SearchBox, next: string, reading: Reading): SearchBox {
  if (!next.trim() && !box.settled.length) return next ? { ...EMPTY_BOX, text: next.trimStart() } : EMPTY_BOX;
  // Typing on after a pause: the word wasn't finished.
  if (box.paused && !box.text && next && !/^\s/.test(next))
    return typeInBox({ settled: box.settled.slice(0, -1), text: "", asWords: box.asWords }, `${box.settled.at(-1)}${next}`, reading);
  return settle({ settled: box.settled, text: next.trimStart(), asWords: box.asWords }, reading, false);
}

/** A pause, or leaving the box: what stands at the end is finished too. */
export function pauseBox(box: SearchBox, reading: Reading): SearchBox {
  const next = settle(box, reading, true);
  return next === box ? box : { ...next, paused: !next.text };
}

/** The last label becomes words again, and stays words. */
export function takeBack(box: SearchBox): SearchBox {
  const phrase = box.settled.at(-1);
  if (!phrase) return box;
  return { settled: box.settled.slice(0, -1), text: box.text ? `${phrase} ${box.text}` : phrase, asWords: [...box.asWords, asWordsKey(phrase)] };
}

const asWordsKey = (phrase: string) =>
  wordsOf(phrase)
    .map((word) => foldWords(word).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter(Boolean)
    .join(" ");

/** The labels in the box, each phrase under what it was taken to mean. */
export function labelsOf(box: SearchBox, parts: readonly SearchPart[]): SearchLabel[] {
  let at = 0;
  return box.settled.map((phrase, index) => {
    const start = at;
    at += wordsOf(phrase).length;
    const part = parts.find((entry) => entry.start <= start && entry.end > start);
    // A space renamed since: what was typed is looked for as words, and says so itself.
    return { key: `${index}:${phrase}`, label: part?.label ?? phrase, phrase };
  });
}

export function removeLabel(box: SearchBox, index: number): SearchBox {
  const settled = box.settled.filter((_, at) => at !== index);
  return settled.length || box.text ? { settled, text: box.text, asWords: box.asWords } : EMPTY_BOX;
}
