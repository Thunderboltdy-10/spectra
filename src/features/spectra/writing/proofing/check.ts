import { autocorrectChoices } from "../autocorrect-state";
import { dictionaryReady, knowsWord } from "./dictionaries";
import { checkGrammar, type ProofIssue } from "./grammar";
import { CHECKED_LANGUAGES, detectLanguage, LANGUAGE_NAME, wordLooksForeign, type ProofLanguage } from "./language";

/*
 * One paragraph proofread: its language, then each word against that
 * language's list and the grammar rules. Documents draw every finding; plain
 * fields offer the spelling ones on right-click. Runs on the device.
 */

export type CheckedParagraph = { text: string; language: ProofLanguage | null; findings: ProofIssue[] };

const WORD = /[\p{L}][\p{L}\p{M}'’-]*[\p{L}\p{M}]|[\p{L}]/gu;
/** Addresses, handles, files, units and codes: not words to judge. */
const SKIP = /https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+|[#@]\w+|\b\w+\.(?:pdf|docx?|xlsx?|pptx?|png|jpe?g|txt|csv|py|js|ts|html?)\b|\b[\p{L}]*\d[\p{L}\d]*\b/giu;
const SENTENCE_START = /(^|[.!?…:]\s+["“'‘(«¿¡]*|\n["“'‘(«¿¡]*)$/;

/** How much of a text a language's list knows, from 0 to 1. */
function shareKnown(text: string, language: ProofLanguage) {
  const words = text.match(WORD) ?? [];
  return words.length ? words.filter((word) => knowsWord(language, word.replace(/['’-]+$/, ""))).length / words.length : 0;
}
/** Fewer words than this and one that two languages share can point to the wrong one. */
const SHORT_LINE = 8;

const cache = new Map<string, CheckedParagraph>();

/** The words of a paragraph its language's list doesn't know, or `null` while that list is still arriving. */
export function checkParagraph(text: string, fallback: ProofLanguage, excluded: ReadonlyArray<readonly [number, number]> = [], options: { grammar?: boolean } = {}): CheckedParagraph | null {
  const grammar = options.grammar !== false;
  const cacheKey = `${fallback}:${grammar ? 1 : 0}:${excluded.join(";")}:${text}`;
  const known = cache.get(cacheKey);
  if (known) return known;
  let detected = detectLanguage(text, fallback) ?? (text.trim().split(/\s+/).length < 4 ? fallback : null);
  // Too few common words to tell (a heading, a title, a short note): the writer's language, when its list knows most of them.
  if (detected === null && CHECKED_LANGUAGES.includes(fallback)) {
    if (!dictionaryReady(fallback)) return null;
    if (shareKnown(text, fallback) >= 0.6) detected = fallback;
  }
  // "Car on flat road" has two small French words and is English: in a short line, the list that knows more of it decides.
  else if (detected && detected !== fallback && CHECKED_LANGUAGES.includes(fallback) && text.trim().split(/\s+/).length < SHORT_LINE) {
    if (!dictionaryReady(fallback) || (CHECKED_LANGUAGES.includes(detected) && !dictionaryReady(detected))) return null;
    const known = shareKnown(text, fallback);
    if (known >= 0.6 && known > (CHECKED_LANGUAGES.includes(detected) ? shareKnown(text, detected) : 0.8)) detected = fallback;
  }
  const language = detected;
  const spelling = language !== null && CHECKED_LANGUAGES.includes(language);
  if (spelling && !dictionaryReady(language)) return null;
  const outside = (from: number, to: number) => !excluded.some(([start, end]) => from < end && to > start);
  const skip: Array<[number, number]> = [];
  for (const match of text.matchAll(SKIP)) skip.push([match.index, match.index + match[0].length]);
  const findings: ProofIssue[] = [];
  if (spelling) {
    for (const match of text.matchAll(WORD)) {
      // A trailing hyphen or apostrophe is punctuation ("pre- and post-war", "students'").
      const word = match[0].replace(/['’-]+$/, "");
      const from = match.index;
      const to = from + word.length;
      if (!outside(from, to) || skip.some(([start, end]) => from < end && to > start)) continue;
      // Parts of codes, names in code or paths: "x_2", "file/name", "a.b".
      if (/[\d_/\\]/.test(text[from - 1] ?? "") || /[\d_/\\]/.test(text[to] ?? "") || (text[to] === "." && /\p{L}/u.test(text[to + 1] ?? ""))) continue;
      if (word.length < 2 || (word === word.toUpperCase() && word.length <= 6) || /\p{Ll}\p{Lu}/u.test(word.slice(1))) continue;
      if (wordLooksForeign(word, language)) continue;
      if (autocorrectChoices().ignored.has(word.toLowerCase())) continue;
      if (knowsWord(language, word)) continue;
      // A capitalised word inside a sentence is most likely a name: Spectra leaves names alone.
      if (word[0] !== word[0]!.toLowerCase() && !SENTENCE_START.test(text.slice(0, from))) continue;
      // Starting a sentence, a name is still a name: "Kigali is…" is left when its lower case is no word either and it reads as one.
      if (word[0] !== word[0]!.toLowerCase() && word.slice(1) === word.slice(1).toLowerCase() && looksLikeName(text, word)) continue;
      findings.push({ from, to, kind: "spelling", rule: "spelling", message: `“${word}” isn't in the ${LANGUAGE_NAME[language]} dictionary.`, replacements: [] });
    }
  }
  if (grammar)
    for (const issue of checkGrammar(text, language)) {
      if (!outside(issue.from, Math.max(issue.to, issue.from + 1))) continue;
      const overlapping = findings.filter((found) => found.from < issue.to && issue.from < found.to);
      // "alot", "dont": a rule that knows the fix says more than "not in the dictionary".
      if (overlapping.length && !(issue.replacements.length && overlapping.every((found) => found.kind === "spelling" && found.from >= issue.from && found.to <= issue.to))) continue;
      for (const found of overlapping) findings.splice(findings.indexOf(found), 1);
      findings.push(issue);
    }
  findings.sort((a, b) => a.from - b.from);
  const paragraph = { text, language, findings };
  if (cache.size > 3_000) cache.clear();
  cache.set(cacheKey, paragraph);
  return paragraph;
}

/** The same capitalised word again later in the text, not at a sentence's start: a name. */
function looksLikeName(text: string, word: string) {
  let at = text.indexOf(word);
  while (at >= 0) {
    if (!SENTENCE_START.test(text.slice(0, at)) && !/\p{L}/u.test(text[at - 1] ?? "") && !/\p{L}/u.test(text[at + word.length] ?? "")) return true;
    at = text.indexOf(word, at + word.length);
  }
  return false;
}

/** Forgets what was checked: a word was added, a list arrived. */
export const forgetChecked = () => cache.clear();
