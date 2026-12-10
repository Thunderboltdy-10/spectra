"use client";

import type { AutocorrectChoices } from "./autocorrect";

/*
 * This person's choices, held here for the places that correct as they write
 * (an editor's plugin outlives the render that made it).
 */

let choices: AutocorrectChoices = { words: true, capitals: true, punctuation: true, ignored: new Set() };
let remember: (word: string) => void = () => {};

export const autocorrectChoices = () => choices;

export function setAutocorrect(next: AutocorrectChoices, save: (word: string) => void) {
  choices = next;
  remember = save;
}

/** A word put back, or added by the person: it is left alone from now on. */
export function ignoreWord(word: string) {
  if (!word || choices.ignored.has(word)) return;
  choices = { ...choices, ignored: new Set([...choices.ignored, word]) };
  remember(word);
}

/** The language to go by before anything has been written. */
export const writersLanguage = () =>
  typeof navigator === "undefined"
    ? "en"
    : (navigator.languages?.find((language) => /^(en|es|fr)/i.test(language)) ?? navigator.language ?? "en");
