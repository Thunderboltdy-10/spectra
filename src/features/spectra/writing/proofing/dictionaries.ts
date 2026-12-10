import { loadWordList, suggestions as englishSuggestions, wordList } from "../spelling";
import { PackedWords } from "./packed-words";
import type { ProofLanguage } from "./language";

/*
 * The word lists proofing checks against: English (writing/spelling.ts) and
 * the packed Spanish and French forms (public/spelling, built by
 * scripts/build-spelling-languages.mjs). Each is read the first time a
 * paragraph in that language is written and stays on the device.
 */

const FILES: Partial<Record<ProofLanguage, string>> = { es: "/spelling/es.txt?v=1", fr: "/spelling/fr.txt?v=1" };
const lists = new Map<ProofLanguage, PackedWords>();
const loading = new Map<ProofLanguage, Promise<boolean>>();
const listeners = new Set<() => void>();

/** Called once a list arrives, so what was waiting for it is checked. */
export function onDictionaryLoaded(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Whether the language's list is here; asks for it (once) when not. */
export function dictionaryReady(language: ProofLanguage): boolean {
  if (language === "en") {
    if (wordList()) return true;
    if (!loading.has("en")) loading.set("en", loadWordList().then((list) => { loading.delete("en"); if (list) listeners.forEach((listener) => listener()); return Boolean(list); }));
    return false;
  }
  if (lists.has(language)) return true;
  const file = FILES[language];
  if (!file || loading.has(language)) return false;
  loading.set(
    language,
    fetch(file)
      .then((response) => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
      .then((text) => {
        lists.set(language, new PackedWords(text));
        listeners.forEach((listener) => listener());
        return true;
      })
      // Offline: no marks in that language rather than wrong ones; the next paragraph asks again.
      .catch(() => false)
      .finally(() => loading.delete(language)),
  );
  return false;
}

const ELISION = /^(?:l|d|j|m|n|s|t|c|qu|jusqu|lorsqu|puisqu|quoiqu)['’]/i;

/** Whether the word is one in this language. */
export function knowsWord(language: ProofLanguage, word: string): boolean {
  if (language === "en") {
    const list = wordList();
    return !list || list.knows(word);
  }
  const list = lists.get(language);
  if (!list) return true;
  const plain = word.replace(/’/g, "'");
  const lower = plain.toLowerCase();
  if (list.has(plain) || list.has(lower)) return true;
  if (language === "fr") {
    const bare = lower.replace(ELISION, "");
    if (bare !== lower && (list.has(bare) || bare === "")) return true;
  }
  // "bien-être", "porte-monnaie": each part a word.
  if (lower.includes("-")) return lower.split("-").every((part) => !part || list.has(part));
  return false;
}

const ACCENTS: Record<string, string> = { a: "áàâä", e: "éèêë", i: "íìîï", o: "óòôö", u: "úùûü", n: "ñ", c: "ç", y: "ÿ" };
const PLAIN: Record<string, string> = Object.fromEntries(Object.entries(ACCENTS).flatMap(([plain, marked]) => [...marked].map((letter) => [letter, plain])));
const LETTERS: Partial<Record<ProofLanguage, string>> = {
  es: "abcdefghijklmnopqrstuvwxyzáéíóúüñ",
  fr: "abcdefghijklmnopqrstuvwxyzàâçéèêëîïôùûüÿœ",
};

/** What a word that is not one was likely meant to be, likeliest first. */
export function suggestWords(language: ProofLanguage, word: string, most = 5): string[] {
  if (language === "en") {
    const list = wordList();
    return list ? englishSuggestions(list, word, most) : [];
  }
  const list = lists.get(language);
  const letters = LETTERS[language];
  if (!list || !letters) return [];
  const plain = word.toLowerCase().replace(/’/g, "'");
  const best = new Map<string, number>();
  const offer = (candidate: string, cost: number) => {
    if (candidate === plain || candidate.length < 1 || !list.has(candidate)) return;
    if (cost < (best.get(candidate) ?? Infinity)) best.set(candidate, cost);
  };
  // Accents left off or put on the wrong letter come first: they are what students miss most.
  const chars = [...plain];
  chars.forEach((letter, at) => {
    const base = PLAIN[letter] ?? letter;
    for (const marked of (ACCENTS[base] ?? "") + base) if (marked !== letter) offer(chars.slice(0, at).join("") + marked + chars.slice(at + 1).join(""), 0.2);
  });
  for (let at = 0; at < chars.length; at += 1) {
    const here = chars[at]!;
    const next = chars[at + 1];
    if (next && next !== here) offer(chars.slice(0, at).join("") + next + here + chars.slice(at + 2).join(""), 0.6);
    offer(chars.slice(0, at).join("") + chars.slice(at + 1).join(""), chars[at - 1] === here ? 0.4 : 0.8);
    for (const letter of letters) {
      if (letter !== here) offer(chars.slice(0, at).join("") + letter + chars.slice(at + 1).join(""), at === 0 ? 1.6 : 1);
      offer(chars.slice(0, at + 1).join("") + letter + chars.slice(at + 1).join(""), 0.9);
    }
    if (at === 0) for (const letter of letters) offer(letter + plain, 1.4);
  }
  const cased = (candidate: string) =>
    word.length > 1 && word === word.toUpperCase() ? candidate.toUpperCase() : word[0] !== word[0]!.toLowerCase() ? candidate[0]!.toUpperCase() + candidate.slice(1) : candidate;
  return [...best].sort((a, b) => a[1] - b[1] || a[0].length - b[0].length).slice(0, most).map(([candidate]) => cased(candidate));
}
