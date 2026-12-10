import { mayTry, noteFailure, readWordFile } from "./proofing/word-files";

/*
 * The English word list, and what a mistyped word was meant to be. The list
 * (built by scripts/spelling/build.mjs, kept in R2) is read the first time
 * something is written and stays on the device: no word is sent anywhere.
 * Each line is a word and how common it is (0 the commonest, 7 rare; 8 a word
 * that is known but never offered in place of another).
 */

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const VOWELS = "aeiou";
const KEY_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
/** Only words this common are offered in place of another. */
const COMMON = 2;
const RARE = 4;

export class WordList {
  constructor(private readonly lines: string) {}

  /** How common a word is, or -1 when it is not one. */
  tier(word: string): number {
    const text = this.lines;
    let low = 0;
    let high = text.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const start = text.lastIndexOf("\n", middle - 1) + 1;
      let end = text.indexOf("\n", middle);
      if (end < 0) end = text.length;
      const found = text.slice(start, end - 1);
      if (found === word) return Number(text[end - 1]);
      if (found < word) low = end + 1;
      else high = start;
    }
    return -1;
  }

  /** The commonest word that starts with `prefix` and is longer by two letters or more (Tab completes it). */
  complete(prefix: string, commonest = 3): string | null {
    const text = this.lines;
    let low = 0;
    let high = text.length;
    // The first line at or after the prefix.
    while (low < high) {
      const middle = (low + high) >> 1;
      const start = text.lastIndexOf("\n", middle - 1) + 1;
      let end = text.indexOf("\n", middle);
      if (end < 0) end = text.length;
      if (text.slice(start, end - 1) < prefix) low = end + 1;
      else high = start;
    }
    let best: { word: string; tier: number } | null = null;
    for (let start = low, seen = 0; start < text.length && seen < 6000; seen += 1) {
      let end = text.indexOf("\n", start);
      if (end < 0) end = text.length;
      const word = text.slice(start, end - 1);
      if (!word.startsWith(prefix)) break;
      const tier = Number(text[end - 1]);
      if (tier <= commonest && word.length >= prefix.length + 2 && !word.includes("'") && (!best || tier < best.tier || (tier === best.tier && word.length < best.word.length)))
        best = { word, tier };
      start = end + 1;
    }
    return best?.word ?? null;
  }

  /** The words that start with `prefix` and their tiers, at most `most` lines read. */
  withPrefix(prefix: string, most = 8000): Array<[string, number]> {
    const text = this.lines;
    let low = 0;
    let high = text.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const start = text.lastIndexOf("\n", middle - 1) + 1;
      let end = text.indexOf("\n", middle);
      if (end < 0) end = text.length;
      if (text.slice(start, end - 1) < prefix) low = end + 1;
      else high = start;
    }
    const found: Array<[string, number]> = [];
    for (let start = low; start < text.length && found.length < most; ) {
      let end = text.indexOf("\n", start);
      if (end < 0) end = text.length;
      const word = text.slice(start, end - 1);
      if (!word.startsWith(prefix)) break;
      found.push([word, Number(text[end - 1])]);
      start = end + 1;
    }
    return found;
  }

  /** Whether it is a word, its possessive and its contractions included. */
  knows(word: string) {
    const plain = word.toLowerCase().replace(/’/g, "'");
    if (this.tier(plain) >= 0) return true;
    const stem = plain.replace(/'(s|d|ll|ve|re|m)?$|n't$/, "");
    return stem !== plain && (stem === "" || this.tier(stem) >= 0);
  }
}

function beside(a: string, b: string) {
  for (let row = 0; row < KEY_ROWS.length; row += 1) {
    const at = KEY_ROWS[row]!.indexOf(a);
    if (at < 0) continue;
    if (Math.abs(KEY_ROWS[row]!.indexOf(b) - at) === 1 && KEY_ROWS[row]!.includes(b)) return true;
  }
  return false;
}

type Candidate = { word: string; cost: number };

/** Every word one slip away, and how likely that slip is. The first letter is nearly always right. */
function oneSlip(list: WordList, word: string, commonest: number): Candidate[] {
  const best = new Map<string, number>();
  const offer = (candidate: string, slip: number) => {
    if (candidate === word || candidate.length < 2) return;
    const tier = list.tier(candidate);
    if (tier < 0 || tier > commonest) return;
    const cost = slip + tier;
    if (cost < (best.get(candidate) ?? Infinity)) best.set(candidate, cost);
  };
  for (let at = 0; at < word.length; at += 1) {
    const here = word[at]!;
    const next = word[at + 1];
    // Two letters the wrong way round.
    if (next && next !== here) offer(word.slice(0, at) + next + here + word.slice(at + 2), 0);
    // A letter too many.
    if (at > 0) {
      const twice = word[at - 1] === here;
      offer(word.slice(0, at) + word.slice(at + 1), twice ? 0.2 : beside(word[at - 1]!, here) ? 0.5 : 0.8);
    }
    for (const letter of LETTERS) {
      // One letter for another.
      if (at > 0 && letter !== here) {
        const vowels = VOWELS.includes(letter) && VOWELS.includes(here);
        offer(word.slice(0, at) + letter + word.slice(at + 1), vowels ? 0.6 : beside(here, letter) ? 0.8 : 1.6);
      }
      // A letter left out.
      offer(word.slice(0, at + 1) + letter + word.slice(at + 1), letter === here || letter === next ? 0.2 : 0.7);
    }
  }
  return [...best].map(([candidate, cost]) => ({ word: candidate, cost })).sort((a, b) => a.cost - b.cost);
}

/** How sure one has to be, by length: a short word is one slip from many others. */
const limit = (length: number) => (length < 5 ? 1 : length === 5 ? 1.9 : length === 6 ? 2.9 : 3.8);

/** What a word that is not one must have been, when there is no doubt; `null` otherwise. */
export function certain(list: WordList, word: string): string | null {
  if (word.length < 4 || word.length > 24 || !/^[a-z]+$/.test(word) || list.tier(word) >= 0) return null;
  const [first, second] = oneSlip(list, word, COMMON);
  if (!first || first.cost > limit(word.length)) return null;
  return second && second.cost - first.cost < 0.8 ? null : first.word;
}

/** How a word sounds, roughly: the spellings students mix up made one ("photosintetik" and "photosynthetic" agree). */
export function soundOf(word: string) {
  return word
    .toLowerCase()
    .replace(/^(?:kn|gn)/, "n")
    .replace(/^wr/, "r")
    .replace(/^ps/, "s")
    .replace(/ph/g, "f")
    .replace(/ck|q/g, "k")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/c/g, "k")
    .replace(/y/g, "i")
    .replace(/z/g, "s")
    .replace(/([^aeiou])h/g, "$1")
    .replace(/([a-z])\1+/g, "$1");
}

/** Letters to change, put in, take out or swap to turn one word into another. */
function distance(a: string, b: string) {
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i += 1)
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  return rows[a.length]![b.length]!;
}

/** Where a word's sound-alikes may start: the same two letters, or the letters that make the same first sound. */
const OTHER_STARTS: Record<string, string[]> = { f: ["ph"], k: ["c", "ch", "kn"], c: ["k", "ch"], s: ["c", "ps", "sc"], n: ["kn", "gn"], r: ["wr"], w: ["wh"] };

/** Words that sound like one written by ear, for when one or two slips find nothing. */
function soundsLike(list: WordList, word: string): Candidate[] {
  const sound = soundOf(word);
  const starts = [word.slice(0, 2), ...(OTHER_STARTS[word[0]!] ?? [])];
  const found: Candidate[] = [];
  for (const start of starts)
    for (const [candidate, tier] of list.withPrefix(start)) {
      // Sounding the same is strong enough to offer a rarer word ("photosynthetic").
      if (tier > 7 || Math.abs(candidate.length - word.length) > 3 || candidate.includes("'")) continue;
      const apart = distance(soundOf(candidate), sound);
      if (apart > (tier > RARE ? 0 : 1) || distance(candidate, word) > 4) continue;
      found.push({ word: candidate, cost: 2.5 + apart + tier * 0.3 });
    }
  return found;
}

/** The likeliest words for one that is not, for a person to choose from. */
export function suggestions(list: WordList, word: string, most = 4): string[] {
  const plain = word.toLowerCase();
  if (!/^[a-z']+$/.test(plain) || list.knows(plain)) return [];
  const found = oneSlip(list, plain, RARE + 3);
  if (found.length < most && plain.length > 4 && plain.length < 16) {
    const further = new Map<string, number>();
    for (let at = 1; at < plain.length; at += 1) {
      // Two slips: one of them a letter too many or two swapped, the other any.
      for (const step of [plain.slice(0, at) + plain.slice(at + 1), plain.slice(0, at - 1) + plain[at] + plain[at - 1] + plain.slice(at + 1)])
        for (const candidate of oneSlip(list, step, RARE)) further.set(candidate.word, Math.min(further.get(candidate.word) ?? Infinity, candidate.cost + 2));
      for (const vowel of VOWELS)
        for (const candidate of oneSlip(list, plain.slice(0, at) + vowel + plain.slice(at), COMMON)) further.set(candidate.word, Math.min(further.get(candidate.word) ?? Infinity, candidate.cost + 2));
    }
    for (const [candidate, cost] of further) if (!found.some((known) => known.word === candidate)) found.push({ word: candidate, cost });
    found.sort((a, b) => a.cost - b.cost);
  }
  if (found.length < most && plain.length >= 5 && plain.length < 20) {
    for (const candidate of soundsLike(list, plain)) if (!found.some((known) => known.word === candidate.word)) found.push(candidate);
    found.sort((a, b) => a.cost - b.cost);
  }
  const cased = (candidate: string) =>
    word === word.toUpperCase() && word.length > 1
      ? candidate.toUpperCase()
      : word[0] !== word[0]!.toLowerCase()
        ? candidate[0]!.toUpperCase() + candidate.slice(1)
        : candidate;
  return found.slice(0, most).map(({ word: candidate }) => cased(candidate));
}

let loaded: WordList | null = null;
let loading: Promise<WordList | null> | null = null;

/** The word list once it has been read; `null` until then. */
export const wordList = () => loaded;

export function loadWordList(): Promise<WordList | null> {
  if (loaded) return Promise.resolve(loaded);
  if (!loading && !mayTry("en")) return Promise.resolve(null);
  loading ??= readWordFile("en")
    .then((text) => (loaded = new WordList(text)))
    .catch(() => {
      // Offline before it was ever read: the table still corrects, and a later writing tries again, after a wait.
      noteFailure("en");
      loading = null;
      return null;
    });
  return loading;
}

/** Puts a list in place directly (tests, and a list read another way). */
export function useWordList(text: string) {
  loaded = new WordList(text);
  return loaded;
}
