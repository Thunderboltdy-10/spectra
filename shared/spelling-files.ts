/*
 * The word lists proofing and autocorrect read (scripts/spelling/build.mjs).
 * They live in R2, not in git, and the browser reads them from the blobs
 * Worker's public /spelling/ route. Each name carries its content's hash, so a
 * browser keeps a list for good and a new build is a new name.
 */

export const SPELLING_FILES = {
  en: "en-94d7d4efc2.txt",
  es: "es-25f28b48e5.txt",
  fr: "fr-79181869f6.txt",
} as const;

export type SpellingLanguage = keyof typeof SPELLING_FILES;

/** A name the Worker serves: one of the lists, or its licence. */
export const SPELLING_NAME = /^(?:(?:en|es|fr)-[0-9a-f]{10}\.txt|(?:en|es|fr)-LICENSE\.txt)$/;

const DEFAULT_ORIGIN = "https://spectra-blobs.pablo-martinez-dovale.workers.dev";

/** Where a list is read from: the Worker, or another place set for local work. */
export function spellingUrl(language: SpellingLanguage, origin = (typeof process !== "undefined" ? process.env.NEXT_PUBLIC_SPELLING_ORIGIN : undefined) || DEFAULT_ORIGIN) {
  return `${origin.replace(/\/$/, "")}/spelling/${SPELLING_FILES[language]}`;
}
