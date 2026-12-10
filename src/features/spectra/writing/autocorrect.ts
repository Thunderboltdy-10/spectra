/*
 * What is put right as someone writes, the way Word does it: the slips, the
 * capital at the start of a sentence, the quotes and dashes. A correction is
 * made when a word ends, is a step of its own to undo, and one that is undone
 * is not made again.
 */

import { ENGLISH_PAIRS, ENGLISH_WORDS, SPANISH_WORDS } from "./autocorrect-table";
import { certain, type WordList } from "./spelling";
import { detectLanguage } from "./proofing/language";

export type AutocorrectChoices = {
  /** Misspelt words. */
  words: boolean;
  /** The first letter of a sentence, and the days. */
  capitals: boolean;
  /** Curly quotes, dashes, arrows and fractions. */
  punctuation: boolean;
  /** Words this person put back, or added, in lower case. */
  ignored: ReadonlySet<string>;
};

/** Where it is written: some places are only ever corrected where there is no doubt. */
export type AutocorrectPlace = {
  /** What was written before this paragraph, to tell the language. */
  earlier?: string;
  /** Only the slips nobody can mean (a message being sent, a title). */
  sureOnly?: boolean;
  list?: WordList | null;
  /** The language when there is nothing yet to tell it by. */
  language?: string;
};

const set = (words: string) => new Set(words.split(" "));
const ENGLISH_MARKS = set("the of and to is in that it was for on are with as at be this have from or by not but what all were when we there can an your which their if do will how about out up who so my you they she he his her i");
const SPANISH_MARKS = set("que de la el los las y en un una por con para es se del al lo como más pero sus su le ya o este esta sí porque cuando muy sin sobre también hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto antes algunos qué unos yo otro otras otra él tanto son fue ha era está hola ser tiene");
/** A full stop after these does not end a sentence. */
const SHORTENED = set("e.g i.e etc vs dr mr mrs ms prof st no nos fig figs eq eqs approx p pp vol ed eds cf al ch sec min max jan feb mar apr jun jul aug sep sept oct nov dec a.m p.m u.s u.k inc ltd sr sra dra pág ej núm");
const OPENERS = "([{“‘\"'¿¡—–";
const WORD = /[\p{L}\p{M}][\p{L}\p{M}'’]*$/u;

/** Which language this is, from the words before: what one writes next is nearly always in the same. */
export function languageOf(text: string, list?: WordList | null): "english" | "spanish" | "other" | null {
  const words = (text.toLowerCase().match(/[\p{L}'’]+/gu) ?? []).slice(-40);
  if (words.length < 3) return null;
  const share = (marks: ReadonlySet<string>) => words.filter((word) => marks.has(word)).length / words.length;
  const english = share(ENGLISH_MARKS);
  const spanish = share(SPANISH_MARKS);
  if (spanish > english && spanish >= 0.2) return "spanish";
  const known = list ? words.filter((word) => list.knows(word)).length / words.length : english * 2.5;
  if (known >= 0.6 && english >= spanish) return "english";
  return words.length < 5 ? null : "other";
}

const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);

/** Whether the word about to follow opens a sentence. */
function opensSentence(text: string) {
  const before = text.replace(new RegExp(`[${OPENERS.replace(/[[\]]/g, "\\$&")}]+$`), "");
  if (!before.trim()) return true;
  const ended = /([^\s]*?)([.!?])[)"”’'\]]*\s+$/u.exec(before);
  if (!ended) return false;
  // “Really?” she said: a question inside a sentence does not end it.
  if (ended[2] !== ".") return !/[)"”’'\]]\s+$/u.test(ended[0]);
  const last = ended[1]!.replace(/^[^\p{L}\d]+/u, "").toLowerCase();
  // An ellipsis trails off; an initial or a shortened word goes on.
  return Boolean(last) && !last.endsWith(".") && !SHORTENED.has(last) && !/^\p{L}$/u.test(last);
}

/** The words of `text` put right, its last one just ended. */
function words(text: string, choices: AutocorrectChoices, place: AutocorrectPlace): string {
  const found = WORD.exec(text);
  if (!found) return text;
  // The mark that closes a quotation is not the word's.
  const typed = found[0].replace(/['’]+$/, "");
  const tail = found[0].slice(typed.length);
  const start = found.index;
  const ahead = text.slice(0, start);
  const beforeIt = ahead.at(-1);
  // An address, a name in code, a number's unit: not prose.
  if (!typed || (beforeIt && !/\s/.test(beforeIt) && !OPENERS.includes(beforeIt))) return text;
  const plain = typed.toLowerCase().replace(/’/g, "'");
  if (choices.ignored.has(plain)) return text;

  // The paragraph's own words come first: a Spanish paragraph after English ones is Spanish, and its words are not English typos.
  const own = detectLanguage(ahead, /^es/i.test(place.language ?? "") ? "es" : "en");
  const language = own === "es" ? "spanish" : own && own !== "en" ? "other" : languageOf(`${place.earlier ?? ""} ${ahead}`, place.list);
  const english = language === "english" || (language === null && !/^(?!en)/i.test(place.language ?? "en"));
  const spanish = language === "spanish" || (language === null && /^es/i.test(place.language ?? ""));
  const lower = typed === typed.toLowerCase();
  const titled = !lower && typed.slice(1) === typed.slice(1).toLowerCase() && typed[0] !== typed[0]!.toLowerCase();
  let word = typed;

  if (choices.words && (lower || titled)) {
    let right: string | null | undefined;
    if (english) {
      right = ENGLISH_WORDS.get(plain);
      if (right && right.toLowerCase() === plain && !choices.capitals) right = undefined;
      if (!right && !place.sureOnly && place.list && !new RegExp(`(^|[^\\p{L}])${plain}(?![\\p{L}])`, "iu").test(`${place.earlier ?? ""} ${ahead}`))
        right = language === "english" ? certain(place.list, plain) : null;
      const pair = /([\p{L}]+) $/u.exec(ahead);
      const pairRight = pair && !right ? ENGLISH_PAIRS.get(`${pair[1]!.toLowerCase()} ${plain}`) : undefined;
      if (pairRight) right = pairRight.split(" ")[1];
    } else if (spanish) {
      right = SPANISH_WORDS.get(plain) ?? (/^[a-zñáéíóú]{3,}[cst]ion$/.test(plain) ? `${plain.slice(0, -2)}ón` : null);
    }
    if (right) word = titled ? capital(right) : right;
  } else if (choices.words && english && place.list && /^\p{Lu}{2}(?!s$)\p{Ll}+$/u.test(typed) && place.list.knows(typed)) {
    // Shift held a letter too long.
    word = capital(plain);
  } else if (choices.words && english && place.list && /^\p{Ll}\p{Lu}{2,}$/u.test(typed) && place.list.knows(typed)) {
    word = capital(plain);
  }

  if (choices.capitals) {
    if (english && plain === "i") word = "I";
    else if (
      word[0] === word[0]!.toLowerCase() &&
      word === word.toLowerCase() &&
      word.length > 1 &&
      !place.sureOnly &&
      !choices.ignored.has(`^${plain}`) &&
      opensSentence(ahead)
    )
      word = capital(word);
  }
  return ahead + word + tail;
}

const FRACTIONS: Record<string, string> = { "1/2": "½", "1/4": "¼", "3/4": "¾" };

/** Dashes and fractions, once what follows them is written. */
function marks(text: string): string {
  return text
    .replace(/(^|[\s([])(1\/2|1\/4|3\/4)$/u, (_, before: string, fraction: string) => before + FRACTIONS[fraction])
    .replace(/(\p{L}{2,}|\p{L}['’”")\]])(--)(\p{L}+)$/u, "$1—$3")
    .replace(/(\p{L}{2,}['’”")\]]?) -{1,2} ([“‘"']?\p{L}{2,})$/u, "$1 – $2");
}

/**
 * What the character just typed makes of the paragraph before it: the text up
 * to it and itself, put right, or `null` where there is nothing to do.
 * `ended` is a whole word's end (a space, a full stop, the next line).
 */
export function autocorrect(
  before: string,
  typed: string,
  choices: AutocorrectChoices,
  place: AutocorrectPlace = {},
): { before: string; typed: string } | null {
  let text = before;
  let mark = typed;
  if (endsWord(typed)) {
    if (choices.punctuation) text = marks(text);
    if (choices.words || choices.capitals) text = words(text, choices, place);
  }
  if (choices.punctuation) {
    const last = before.at(-1);
    const opens = !last || /\s/.test(last) || OPENERS.includes(last);
    if (typed === '"') mark = opens ? "“" : "”";
    else if (typed === "'") mark = opens ? "‘" : "’";
    else if (typed === "." && /(^|[^.])\.\.$/.test(text)) [text, mark] = [text.slice(0, -2), "…"];
    else if (typed === ">" && /(^|[^-<])-{1,2}$/.test(text)) [text, mark] = [text.replace(/-{1,2}$/, ""), "→"];
    else if (typed === "-" && /(^|\s)<$/.test(text)) [text, mark] = [text.slice(0, -1), "←"];
    else if (typed === ">" && /(^|\s)=$/.test(text)) [text, mark] = [text.slice(0, -1), "⇒"];
    else if (typed === ")" && /\(tm$/i.test(text)) [text, mark] = [text.slice(0, -3), "™"];
  }
  return text === before && mark === typed ? null : { before: text, typed: mark };
}

export const endsWord = (typed: string) => /^[\s.,;:!?)\]}"”…]$/u.test(typed);

/** The part of two texts that differs: replacing only it keeps the formatting around it. */
export function difference(from: string, to: string) {
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start += 1;
  let end = 0;
  while (end < from.length - start && end < to.length - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end += 1;
  return { from: start, to: from.length - end, text: to.slice(start, to.length - end) };
}

/** The word a correction changed, as it was typed; a capital undone is only that. */
export function ignoredAfterUndo(typedText: string, correctedText: string): string | null {
  const { from } = difference(typedText, correctedText);
  const start = typedText.slice(0, from + 1).search(/[\p{L}'’]+$/u);
  const word = /^[\p{L}'’]+/u.exec(typedText.slice(start < 0 ? from : start))?.[0]?.toLowerCase().replace(/’/g, "'");
  if (!word) return null;
  const onlyCapital = typedText.toLowerCase() === correctedText.toLowerCase();
  return onlyCapital && !ENGLISH_WORDS.has(word) && word !== "i" ? `^${word}` : word;
}
