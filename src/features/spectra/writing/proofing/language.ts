/*
 * Which language a paragraph is written in, from its commonest small words
 * (and a few letters only some languages use). Short or mixed text says
 * nothing; the paragraph then goes by the document's language.
 */

export type ProofLanguage = "en" | "es" | "fr" | "de" | "it" | "pt" | "nl" | "ca" | "la";

/** Languages proofing can check word by word; the rest are left alone, never marked wrong. */
export const CHECKED_LANGUAGES: readonly ProofLanguage[] = ["en", "es", "fr"];

export const LANGUAGE_NAME: Record<ProofLanguage, string> = {
  en: "English",
  es: "Spanish",
  fr: "French",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
  nl: "Dutch",
  ca: "Catalan",
  la: "Latin",
};

const COMMON: Record<ProofLanguage, string> = {
  en: "the and of to a in is it that was for on are with as i his they be at one have this from or had by but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first been who its now find long down did get come made may part over also after just because most our should such through very well where why",
  es: "el la de que y en los se del las un por con no una su para es al lo como más pero sus le ya o fue este ha sí porque esta son entre cuando muy sin sobre también me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto mí antes algunos qué unos yo otro otras otra él tanto esa estos mucho quienes nada muchos cual poco ella estar estas algunas algo nosotros mi mis tú te ti tu tus ellas vosotros os mío también aunque está están era eran fueron será hace hacer tiene tienen",
  fr: "le la les de des du un une et est en que qui dans pour pas sur au aux ce cette ces il elle ils elles nous vous je tu on ne se sa son ses leur leurs avec par plus mais ou où donc car comme tout tous très bien être avoir fait faire été était sont ont avait c'est d'un d'une qu'il l'on aussi même encore alors après avant chez sans sous entre lui y moi toi",
  de: "der die das und ist nicht ein eine einen einem einer zu den von mit sich des auf für im dem auch es an als wie ich er sie wir ihr aus bei nach war hat haben wird werden oder aber wenn noch nur so über kann sind schon vom zum zur durch dass mehr",
  it: "il lo la i gli le di del della dei degli delle che e è un una per non con sono si ma come più anche questo questa ha hanno nel nella al alla ai dal dalla da sul sulla essere stato era tra fra se perché quando molto tutto tutti cosa ci mi ti",
  pt: "o a os as de do da dos das que e é um uma para com não por mais como mas foi ao aos ele ela eles elas seu sua seus suas pelo pela isso este esta está são tem também já muito quando há nos nós você eu ou ser era foram então sobre entre depois",
  nl: "de het een en van in is dat op te zijn met voor niet aan er om ook als bij door maar uit dan wat nog wel naar of hij zij wij ze je ik was werd worden kan moet geen meer heeft hebben deze dit",
  // Only the words Catalan does not share with Spanish and French, so it never wins on "la" and "de".
  ca: "els amb és són però seu seva seus seves aquest aquesta aquests hi ho li ja molt quan perquè fins sense nosaltres vosaltres doncs mentre",
  la: "et in est non cum ad sed ut quod qui quae esse sunt enim autem etiam vel atque ac ab ex per pro sub inter quam tamen nec neque erat fuit hoc haec ille illa ipse nos vos ego tu",
};

const WORDS = Object.fromEntries(
  Object.entries(COMMON).map(([language, words]) => [language, new Set(words.split(" "))]),
) as Record<ProofLanguage, Set<string>>;

/** What finding a word says: a word five languages share ("la", "de") says a fifth of what one language's own does. */
const WORD_WEIGHT = new Map<string, number>();
for (const words of Object.values(WORDS)) for (const word of words) WORD_WEIGHT.set(word, (WORD_WEIGHT.get(word) ?? 0) + 1);

/** Letters that point to a language on their own. */
const MARKS: Array<[RegExp, ProofLanguage, number]> = [
  [/ñ|¿|¡/g, "es", 3],
  [/[ãõ]|ção|ções/g, "pt", 3],
  [/[ßäöü]/g, "de", 2],
  [/[èêëçœæ]|(?<!\p{L})à(?!\p{L})/gu, "fr", 1.5],
  [/\b(?:l|d|qu|c|n|s|j)['’]\p{L}/gu, "fr", 1],
  [/l·l|ny\b/g, "ca", 2],
];

/**
 * The paragraph's language, or `null` when it is too short or too mixed to
 * tell. `fallback` (the document's language) wins a close call.
 */
export function detectLanguage(text: string, fallback: ProofLanguage = "en"): ProofLanguage | null {
  const lower = text.toLowerCase();
  const words = lower.match(/[\p{L}'’]+/gu) ?? [];
  if (words.length < 3) return null;
  const score = new Map<ProofLanguage, number>();
  let common = 0;
  for (const raw of words) {
    const word = raw.replace(/’/g, "'");
    const shared = WORD_WEIGHT.get(word);
    if (!shared) continue;
    common += 1;
    for (const language of Object.keys(WORDS) as ProofLanguage[])
      if (WORDS[language].has(word)) score.set(language, (score.get(language) ?? 0) + 0.25 + 0.75 / shared);
  }
  for (const [pattern, language, weight] of MARKS) {
    const found = lower.match(pattern)?.length ?? 0;
    if (found) score.set(language, (score.get(language) ?? 0) + found * weight);
  }
  const ranked = [...score].sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  // Enough small words overall, and enough of them this language's.
  if (!best || best[1] < Math.max(0.9, Math.max(common, 1) * 0.3) || best[1] < words.length * 0.07) return null;
  if (second && second[1] >= best[1] * 0.8) {
    if (best[0] === fallback || second[0] === fallback) return fallback;
    return null;
  }
  return best[0];
}

/** A single word's language when its letters say so plainly (a Spanish name in an English sentence). */
export function wordLooksForeign(word: string, language: ProofLanguage): boolean {
  if (language !== "en") return false;
  return /[^\x00-\x7F’]/.test(word);
}
