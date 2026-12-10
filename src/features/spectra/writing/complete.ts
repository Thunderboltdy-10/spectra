/*
 * The rest of the word being written, offered as grey text Tab takes: first a
 * word already used in the same writing (a name, a term), then, in English,
 * the commonest word with that start. Nothing is offered for a start that is
 * already a common word by itself, nor for fewer than three letters.
 */

import { languageOf } from "./autocorrect";
import { writersLanguage } from "./autocorrect-state";
import { loadWordList, wordList } from "./spelling";

const WORD = /[\p{L}][\p{L}'’-]*$/u;
const WORDS = /[\p{L}][\p{L}'’-]*[\p{L}]/gu;

export type Completion = { rest: string; word: string };

function cased(typed: string, word: string) {
  if (typed.length > 1 && typed === typed.toUpperCase()) return word.toUpperCase();
  if (typed[0] !== typed[0]!.toLowerCase()) return typed + word.slice(typed.length);
  return typed + word.slice(typed.length).toLowerCase();
}

/** The words of a text and how often each comes, kept for the last text read. */
let counted: { text: string; words: Map<string, { count: number; as: string }> } | null = null;
function wordsOf(text: string) {
  if (counted?.text === text) return counted.words;
  const words = new Map<string, { count: number; as: string }>();
  for (const match of text.matchAll(WORDS)) {
    const word = match[0];
    if (word.length < 5) continue;
    const key = word.toLowerCase();
    const seen = words.get(key);
    // A word kept as it is mostly written: "Bourdieu", "ATP".
    if (seen) seen.count += 1;
    else words.set(key, { count: 1, as: word });
  }
  counted = { text, words };
  return words;
}

/**
 * The completion for the text before the caret, `after` being what follows it
 * (a completion is only offered at a word's end). `text` is the whole writing,
 * for its own words; `language` the writing's, when known.
 */
export function completionFor(before: string, after: string, text: string, language: string | null): Completion | null {
  if (/^[\p{L}\d]/u.test(after)) return null;
  const found = WORD.exec(before);
  if (!found) return null;
  const typed = found[0];
  const beforeIt = before[found.index - 1];
  // An address, a mention, a command, a name in code: not prose.
  if (beforeIt && !/[\s(“"'‘¿¡«—–-]/.test(beforeIt)) return null;
  if (typed.length < 3 || /['’-]$/.test(typed)) return null;
  const prefix = typed.toLowerCase();
  const list = wordList();
  const english = !language || language === "en";
  const common = english && list ? list.tier(prefix) : -1;
  if (common >= 0 && common <= 2) return null;

  // The writing's own words, the one being typed left out.
  const own = wordsOf(text);
  let best: { word: string; count: number } | null = null;
  for (const [key, { count, as }] of own) {
    if (!key.startsWith(prefix) || key.length < prefix.length + 2) continue;
    const times = count - (before.toLowerCase().endsWith(key) ? 1 : 0);
    if (times < 1) continue;
    if (!best || times > best.count || (times === best.count && as.length < best.word.length)) best = { word: as, count: times };
  }
  let word = best && (best.word === best.word.toLowerCase() || best.word[0] === best.word[0]!.toUpperCase()) ? best.word : null;
  if (word && word.toLowerCase() === word) word = cased(typed, word);
  else if (word) word = typed + word.slice(typed.length);
  if (!word && english && list && common < 0) {
    const dictionary = list.complete(prefix, prefix.length < 4 ? 1 : 3);
    if (dictionary) word = cased(typed, dictionary);
  }
  if (!word || word.length < typed.length + 2) return null;
  return { rest: word.slice(typed.length), word };
}

const LANGUAGE = { english: "en", spanish: "es", french: "fr", other: "other" } as const;

/**
 * The completion at the caret of any writing: its language read from the
 * words around the caret (else the person's own), the word list fetched the
 * first time it is needed.
 */
export function wordCompletion(before: string, after: string, text = before + after): Completion | null {
  if (!wordList()) void loadWordList();
  const read = languageOf(before.slice(-400), wordList());
  const language = read ? LANGUAGE[read] : writersLanguage().slice(0, 2).toLowerCase();
  return completionFor(before, after, text, language);
}
