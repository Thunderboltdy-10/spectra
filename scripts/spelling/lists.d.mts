export const SPELLING_DIR: string;
export function spellingPath(language: "en" | "es" | "fr"): string;
export function ensureSpellingLists(languages?: Array<"en" | "es" | "fr">): Promise<string[]>;
export function readSpellingList(language: "en" | "es" | "fr"): string;
