import type { ProofLanguage } from "./language";

/*
 * Grammar, punctuation and clarity in a paragraph, the way Word's Editor
 * reads it: each finding says what is wrong in a sentence and offers the fix.
 * Rules are plain patterns, run on the device; nothing is sent anywhere.
 */

export type ProofKind = "spelling" | "grammar" | "punctuation" | "clarity";

export type ProofIssue = {
  /** Offsets in the paragraph's text. */
  from: number;
  to: number;
  kind: ProofKind;
  /** Which rule found it: "Ignore" on one leaves that rule alone for that text. */
  rule: string;
  message: string;
  replacements: string[];
};

const LONG_SENTENCE_WORDS = 45;

function matchCase(model: string, replacement: string) {
  if (!model) return replacement;
  if (model.length > 1 && model === model.toUpperCase() && /\p{L}/u.test(model)) return replacement.toUpperCase();
  if (model[0] !== model[0]!.toLowerCase()) return replacement[0]!.toUpperCase() + replacement.slice(1);
  return replacement;
}

type Finder = (text: string, push: (issue: ProofIssue) => void) => void;

function each(pattern: RegExp, text: string, found: (match: RegExpExecArray) => void) {
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  for (let match = global.exec(text); match; match = global.exec(text)) {
    found(match);
    if (match[0].length === 0) global.lastIndex += 1;
  }
}

/* ---- Every language ---- */

const repeatedWord: Finder = (text, push) =>
  each(/(?<![\p{L}\d'’])([\p{L}'’]+)(\s+)\1(?![\p{L}\d'’])/giu, text, (match) => {
    const word = match[1]!;
    // "had had", "that that" and "is is" in a quotation can be right; numbers and single letters are not words to judge.
    if (/^(had|that)$/i.test(word) || word.length < 2) return;
    const from = match.index + word.length;
    push({ from, to: match.index + match[0].length, kind: "grammar", rule: "repeated-word", message: `"${word}" is written twice.`, replacements: [""] });
  });

const doubleSpace: Finder = (text, push) =>
  each(/(?<=\S)( {2,})(?=\S)/g, text, (match) =>
    push({ from: match.index, to: match.index + match[0].length, kind: "punctuation", rule: "double-space", message: "There is more than one space here.", replacements: [" "] }),
  );

const sentenceCapital = (language: ProofLanguage): Finder => (text, push) => {
  const starts: number[] = [];
  const first = /^[\s"“'‘(«¿¡]*/.exec(text)![0].length;
  starts.push(first);
  each(/[.!?…]["”’»)]*\s+["“'‘(«¿¡]*/g, text, (match) => starts.push(match.index + match[0].length));
  for (const at of starts) {
    const word = /^[\p{L}][\p{L}'’-]*/u.exec(text.slice(at))?.[0];
    if (!word) continue;
    const letter = word[0]!;
    if (letter === letter.toUpperCase()) continue;
    // A label or a unit on its own ("rad", "m/s") and a symbol ("m is the mass") aren't sentences to start.
    if (at === first && !/[.!?…]\s*$/.test(text) && text.trim().split(/\s+/).length < 4) continue;
    if (/^[/^·]/.test(text.slice(at + word.length)) || (word.length === 1 && !/[aàeiouy]/i.test(word))) continue;
    // A sentence after "e.g." or "etc." goes on; "iPhone", "eBay" and a lone "i" are their own rules.
    const before = text.slice(Math.max(0, at - 6), at);
    if (/\b(e\.g|i\.e|etc|vs|approx|cf|p|pp|no|fig|ca)\.\s*$/i.test(before)) continue;
    if (/^[a-z][A-Z]/.test(word) || (language === "en" && word === "i")) continue;
    push({ from: at, to: at + word.length, kind: "grammar", rule: "sentence-capital", message: "Start the sentence with a capital letter.", replacements: [letter.toUpperCase() + word.slice(1)] });
  }
};

const spaceBeforePunctuation = (marks: string): Finder => (text, push) =>
  each(new RegExp(`(?<=[\\p{L}\\d)\\]"”’])( +)(?=[${marks}](?:\\s|$))`, "gu"), text, (match) =>
    push({ from: match.index, to: match.index + match[0].length, kind: "punctuation", rule: "space-before-punctuation", message: "Remove the space before the punctuation mark.", replacements: [""] }),
  );

const missingSpaceAfter: Finder = (text, push) => {
  each(/(?<=\p{Ll}[,;])(?=\p{L})/gu, text, (match) =>
    push({ from: match.index - 1, to: match.index, kind: "punctuation", rule: "space-after-punctuation", message: "Add a space after the punctuation mark.", replacements: [`${text[match.index - 1]} `] }),
  );
  // "end.Next": not a web address, a decimal or an abbreviation like "U.S.".
  each(/(?<=\p{Ll}{2}[.!?])(?=\p{Lu}\p{Ll})/gu, text, (match) => {
    if (/\S*\.(com|org|net|io|ai|edu|gov)/i.test(text.slice(Math.max(0, match.index - 30), match.index + 4))) return;
    push({ from: match.index - 1, to: match.index, kind: "punctuation", rule: "space-after-punctuation", message: "Add a space after the end of the sentence.", replacements: [`${text[match.index - 1]} `] });
  });
};

const unbalanced: Finder = (text, push) => {
  const open = (text.match(/\(/g) ?? []).length;
  const close = (text.match(/\)/g) ?? []).length;
  if (open > close) {
    const at = text.lastIndexOf("(");
    push({ from: at, to: at + 1, kind: "punctuation", rule: "unclosed-parenthesis", message: "This parenthesis is never closed.", replacements: [] });
  } else if (close > open) {
    const at = text.indexOf(")");
    // "1) First" and "a)" list markers are fine.
    if (!/^\s*[\p{L}\d]{1,3}\)/u.test(text.slice(Math.max(0, at - 3), at + 1)))
      push({ from: at, to: at + 1, kind: "punctuation", rule: "unopened-parenthesis", message: "This parenthesis is never opened.", replacements: [] });
  }
};

const longSentence: Finder = (text, push) =>
  each(/[^.!?…]+[.!?…]*/g, text, (match) => {
    const words = match[0].match(/[\p{L}\d'’-]+/gu)?.length ?? 0;
    if (words < LONG_SENTENCE_WORDS) return;
    const from = match.index + /^\s*/.exec(match[0])![0].length;
    push({ from, to: match.index + match[0].trimEnd().length, kind: "clarity", rule: "long-sentence", message: `This sentence is ${words} words long. Splitting it may make it easier to read.`, replacements: [] });
  });

/* ---- English ---- */

/** "dont" → "don't", "theyre" → "they're", "im" → "I'm". */
function withApostrophe(word: string) {
  if (word === "im") return "I'm";
  if (word === "ive") return "I've";
  return word.replace(/(n)(t)$|(re|ve|ll|s|d)$/, (_all, n: string | undefined, _t, end: string | undefined) => (n ? "n't" : `'${end}`));
}

type Swap = { pattern: RegExp; to: (match: RegExpExecArray) => string[]; message: string; kind?: ProofKind; rule: string; group?: number };

const ENGLISH_SWAPS: Swap[] = [
  { rule: "could-of", pattern: /\b(could|would|should|must|might) of\b/gi, to: (m) => [`${m[1]} have`], message: `After "could", "would" or "should", write "have", not "of".` },
  { rule: "a-lot", pattern: /\balot\b/gi, to: (m) => [matchCase(m[0], "a lot")], message: `"A lot" is two words.` },
  {
    rule: "apostrophe",
    kind: "punctuation",
    // Only where the bare form is no word of its own ("wont", "lets", "its", "were" are).
    pattern: /\b(dont|doesnt|didnt|cant|isnt|wasnt|arent|werent|couldnt|shouldnt|wouldnt|havent|hasnt|hadnt|mustnt|ive|youve|theyre|theyve|weve|thats|whats|theres|heres|wheres|shes|hes|itll|youll|theyll|youd|theyd)\b/gi,
    to: (m) => [matchCase(m[0], withApostrophe(m[0].toLowerCase()))],
    message: "This needs an apostrophe.",
  },
  // Lowercase only: "IM" is a message.
  { rule: "apostrophe", kind: "punctuation", pattern: /\b[iI]m\b/g, to: () => ["I'm"], message: "This needs an apostrophe." },
  { rule: "can-not", pattern: /\bcan not\b/gi, to: (m) => [matchCase(m[0], "cannot")], message: `"Cannot" is one word.` },
  { rule: "irregardless", pattern: /\birregardless\b/gi, to: (m) => [matchCase(m[0], "regardless")], message: `Use "regardless".` },
  { rule: "its-is", pattern: /\b(its)(?= (a|an|the|not|been|going|very|so|too|just|also|important|clear|possible|likely|true|time)\b)/gi, to: (m) => [matchCase(m[1]!, "it's")], message: `"Its" shows belonging; "it's" means "it is".` },
  { rule: "your-are", pattern: /\b(your)(?= (welcome|going|doing|not|being|right|wrong|able|the best|so|very)\b)/gi, to: (m) => [matchCase(m[1]!, "you're")], message: `"Your" shows belonging; "you're" means "you are".` },
  { rule: "their-there", pattern: /\b(their)(?= (is|are|was|were|will be|has been|have been)\b)/gi, to: (m) => [matchCase(m[1]!, "there")], message: `"There is", not "their is": "their" shows belonging.` },
  { rule: "then-than", pattern: /\b(more|less|better|worse|rather|other|greater|fewer|bigger|smaller|higher|lower|faster|slower|older|younger|larger|easier|harder) (then)\b/gi, group: 2, to: () => ["than"], message: `Comparisons take "than"; "then" is about time.` },
  { rule: "affect-effect", pattern: /\b(an|the|positive|negative|significant|major|side) (affects?)\b/gi, group: 2, to: (m) => [m[2]!.endsWith("s") ? "effects" : "effect"], message: `The noun is "effect"; "affect" is usually the verb.` },
  { rule: "lowercase-i", pattern: /(?<![\p{L}\d'’.-])i(?=[ ,;:!?]|'m|’m|'ve|’ve|'ll|’ll|'d|’d|$)/gu, to: () => ["I"], message: `"I" is always a capital.` },
  { rule: "agreement", pattern: /\b(he|she|it) (don't|don’t)\b/gi, group: 2, to: (m) => [m[2]!.includes("’") ? "doesn’t" : "doesn't"], message: `With "he", "she" or "it", use "doesn't".` },
  { rule: "agreement", pattern: /\b(we|they|you) (was)\b/gi, group: 2, to: () => ["were"], message: `With "we", "they" or "you", use "were".` },
  { rule: "agreement", pattern: /\b(he|she|it) (have)\b(?! to\b)/gi, group: 2, to: () => ["has"], message: `With "he", "she" or "it", use "has".` },
  { rule: "agreement", pattern: /\b(he|she|it) (are)\b/gi, group: 2, to: () => ["is"], message: `With "he", "she" or "it", use "is".` },
  { rule: "agreement", pattern: /\b(they|we) (is)\b/gi, group: 2, to: () => ["are"], message: `With "they" or "we", use "are".` },
  { rule: "agreement", pattern: /\b(I) (is|are)\b/g, group: 2, to: () => ["am"], message: `With "I", use "am".` },
  { rule: "agreement", pattern: /\b(there) (is|was) (many|several|two|three|four|five|lots|a few|few|some) \b/gi, group: 2, to: (m) => [m[2]!.toLowerCase() === "is" ? "are" : "were"], message: "The verb should agree with the plural that follows." },
  { rule: "everyday", pattern: /\b(everyday)(?=[.,;!?]|$| (and|but|or)\b)/gi, to: (m) => [matchCase(m[1]!, "every day")], message: `As "each day", write "every day"; "everyday" means ordinary.` },
  { rule: "day-capital", pattern: /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|april|june|july|august|september|october|november|december|english|spanish|french|german)\b/g, to: (m) => [m[1]![0]!.toUpperCase() + m[1]!.slice(1)], message: "Days, months and languages take a capital letter." },
  // Wordiness, as Word's Editor calls it "conciseness".
  { rule: "concise", kind: "clarity", pattern: /\bin order to\b/gi, to: (m) => [matchCase(m[0], "to")], message: `Wordy: "to" says the same in fewer words.` },
  { rule: "concise", kind: "clarity", pattern: /\bdue to the fact that\b/gi, to: (m) => [matchCase(m[0], "because")], message: `Wordy: "because" says the same in fewer words.` },
  { rule: "concise", kind: "clarity", pattern: /\bin spite of the fact that\b/gi, to: (m) => [matchCase(m[0], "although")], message: `Wordy: "although" says the same in fewer words.` },
  { rule: "concise", kind: "clarity", pattern: /\bat this point in time\b/gi, to: (m) => [matchCase(m[0], "now")], message: `Wordy: "now" says the same in fewer words.` },
  { rule: "concise", kind: "clarity", pattern: /\b(a large number of|a great number of)\b/gi, to: (m) => [matchCase(m[0], "many")], message: `Wordy: "many" says the same in fewer words.` },
  { rule: "concise", kind: "clarity", pattern: /\bfor the purpose of\b/gi, to: (m) => [matchCase(m[0], "for"), matchCase(m[0], "to")], message: "Wordy: a shorter phrase says the same." },
  { rule: "concise", kind: "clarity", pattern: /\b(has|have) the ability to\b/gi, to: () => ["can"], message: `Wordy: "can" says the same in fewer words.` },
  { rule: "concise", kind: "clarity", pattern: /\bin the event that\b/gi, to: (m) => [matchCase(m[0], "if")], message: `Wordy: "if" says the same in fewer words.` },
  { rule: "concise", kind: "clarity", pattern: /\bwith regards? to\b/gi, to: (m) => [matchCase(m[0], "about"), matchCase(m[0], "regarding")], message: "Wordy: a shorter phrase says the same." },
  { rule: "concise", kind: "clarity", pattern: /\b(each and every)\b/gi, to: (m) => [matchCase(m[0], "each"), matchCase(m[0], "every")], message: "One of the two is enough." },
  { rule: "concise", kind: "clarity", pattern: /\b(very unique|completely unique|totally unique)\b/gi, to: (m) => [matchCase(m[0], "unique")], message: `Something is unique or it isn't.` },
  { rule: "concise", kind: "clarity", pattern: /\bend result\b/gi, to: (m) => [matchCase(m[0], "result")], message: `Wordy: "result" says the same in fewer words.` },
  { rule: "concise", kind: "clarity", pattern: /\bpast history\b/gi, to: (m) => [matchCase(m[0], "history")], message: `Wordy: "history" says the same in fewer words.` },
];

/** Letters an abbreviation reads with a vowel sound: "an MRI", "an FBI agent". */
const VOWEL_LETTERS = new Set("aefhilmnorsx");
// "a unit", "a user", "a European", "a one-off"; but "an unusual", "an unimportant", "an umbrella".
const CONSONANT_SOUND = /^(uni(?!m|n|den)|unan|use|usu|uti|ura|eu|ewe|one|once|ubiq|u[bcdfgklrstvz][aeiou])/i;
const SILENT_H = /^(hour|honest|honou?r|heir)/i;

const articles: Finder = (text, push) =>
  each(/\b(a|an|A|An|AN) ([\p{L}\d][\p{L}\d'’-]*)/gu, text, (match) => {
    const article = match[1]!;
    const word = match[2]!;
    let vowelSound: boolean;
    // A capital "A" inside a sentence is a name ("device A appears", "Plan A"), not the article.
    if (article === "A" && !/(^|[.!?:]["”’)]*\s+|["“(]\s*)$/.test(text.slice(0, match.index))) return;
    if (/^\d/.test(word)) vowelSound = /^(8|11|18|80)/.test(word);
    // Read letter by letter: "an MRI", "an S5", "a D16".
    else if (word.length > 1 && /^[A-Z][A-Z\d]*$/.test(word) && /^[A-Z](?:[A-Z]|\d)/.test(word))
      vowelSound = VOWEL_LETTERS.has(word[0]!.toLowerCase());
    else if (SILENT_H.test(word)) vowelSound = true;
    else if (CONSONANT_SOUND.test(word)) vowelSound = false;
    else vowelSound = /^[aeiou]/i.test(word);
    const wantAn = vowelSound;
    const isAn = article.toLowerCase() === "an";
    if (wantAn === isAn) return;
    // A letter as a letter ("a B grade", "Plan A") is left alone.
    if (word.length === 1) return;
    push({
      from: match.index,
      to: match.index + article.length,
      kind: "grammar",
      rule: "article",
      message: wantAn ? `Use "an" before a vowel sound.` : `Use "a" before a consonant sound.`,
      replacements: [matchCase(article, wantAn ? "an" : "a")],
    });
  });

const englishSwaps: Finder = (text, push) => {
  for (const swap of ENGLISH_SWAPS)
    each(swap.pattern, text, (match) => {
      const group = swap.group ?? 0;
      const part = match[group]!;
      const from = match.index + (group ? match[0].indexOf(part, group > 1 ? match[1]!.length : 0) : 0);
      push({ from, to: from + part.length, kind: swap.kind ?? "grammar", rule: swap.rule, message: swap.message, replacements: swap.to(match) });
    });
};

/* ---- Spanish and French ---- */

const spanishOpening: Finder = (text, push) =>
  each(/(^|[.!?…]\s+)([^.!?…¿¡]*?)([?!])/g, text, (match) => {
    const body = match[2]!;
    if (!/\p{L}/u.test(body)) return;
    const from = match.index + match[1]!.length;
    const opening = match[3] === "?" ? "¿" : "¡";
    push({ from, to: from, kind: "punctuation", rule: "spanish-opening", message: `In Spanish a ${match[3] === "?" ? "question" : "exclamation"} opens with "${opening}".`, replacements: [opening] });
  });

const SPANISH_SWAPS: Swap[] = [
  { rule: "es-haber", pattern: /\b(a)(?= (sido|hecho|estado|tenido|dicho|visto|ido|venido|podido|querido)\b)/gi, to: (m) => [matchCase(m[1]!, "ha")], message: `Before a participle, "ha" (from "haber"), not "a".` },
];

const swaps = (list: Swap[]): Finder => (text, push) => {
  for (const swap of list)
    each(swap.pattern, text, (match) => {
      const replacements = swap.to(match).filter((replacement) => replacement !== match[swap.group ?? 0]);
      if (!swap.message || !replacements.length) return;
      const group = swap.group ?? 0;
      const part = match[group]!;
      const from = match.index + (group ? match[0].indexOf(part) : 0);
      push({ from, to: from + part.length, kind: swap.kind ?? "grammar", rule: swap.rule, message: swap.message, replacements });
    });
};

const FINDERS: Record<"en" | "es" | "fr" | "other", Finder[]> = {
  en: [repeatedWord, doubleSpace, sentenceCapital("en"), spaceBeforePunctuation(",.;:!?"), missingSpaceAfter, unbalanced, longSentence, articles, englishSwaps],
  es: [repeatedWord, doubleSpace, sentenceCapital("es"), spaceBeforePunctuation(",.;:!?"), missingSpaceAfter, unbalanced, longSentence, spanishOpening, swaps(SPANISH_SWAPS)],
  // French sets a space before ; : ! ? so only commas and full stops are judged.
  fr: [repeatedWord, doubleSpace, sentenceCapital("fr"), spaceBeforePunctuation(",."), unbalanced, longSentence],
  other: [repeatedWord, doubleSpace, unbalanced],
};

/** Everything the rules find in one paragraph, in order, one finding per place. */
export function checkGrammar(text: string, language: ProofLanguage | null): ProofIssue[] {
  if (!text.trim()) return [];
  const finders = FINDERS[language === "en" || language === "es" || language === "fr" ? language : "other"];
  const issues: ProofIssue[] = [];
  const push = (issue: ProofIssue) => {
    if (issue.from < 0 || issue.to > text.length || issue.from > issue.to) return;
    if (issues.some((known) => known.from < Math.max(issue.to, issue.from + 1) && issue.from < Math.max(known.to, known.from + 1) && known.kind !== "clarity" && issue.kind !== "clarity")) return;
    issues.push(issue);
  };
  for (const find of finders) find(text, push);
  return issues.sort((a, b) => a.from - b.from || a.to - b.to);
}
