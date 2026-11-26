/*
 * The English word list, and what a mistyped word was meant to be. The list
 * (`public/spelling/en.txt`, built by `scripts/build-spelling.ts`) is read the
 * first time something is written and stays on the device: no word is sent
 * anywhere. Each line is a word and how common it is (0 the commonest, 7 rare;
 * 9 a word that is only there so that it is left alone).
 */

const FILE = "/spelling/en.txt?v=1";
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
  loading ??= fetch(FILE)
    .then((response) => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
    .then((text) => (loaded = new WordList(text)))
    .catch(() => {
      // Offline before it was ever read: the table still corrects, and the next writing tries again.
      loading = null;
      return null;
    });
  return loading;
}
