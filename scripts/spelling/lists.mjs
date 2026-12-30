/*
 * The spelling lists on this computer, for tests and tools: kept in
 * .spectra-local/spelling/ (git-ignored) under their R2 names. A missing one
 * is read once from the blobs Worker; offline, the caller is told which are
 * missing and decides what to skip.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SPELLING_FILES, spellingUrl } from "../../shared/spelling-files.ts";

/** From the repository's root, wherever the caller was started. */
export const SPELLING_DIR = join(dirname(fileURLToPath(import.meta.url)), "../../.spectra-local/spelling");

export const spellingPath = (language) => join(SPELLING_DIR, SPELLING_FILES[language]);

/** Reads every missing list once; returns the languages still missing. */
export async function ensureSpellingLists(languages = Object.keys(SPELLING_FILES)) {
  mkdirSync(SPELLING_DIR, { recursive: true });
  const missing = [];
  for (const language of languages) {
    if (existsSync(spellingPath(language))) continue;
    try {
      const response = await fetch(spellingUrl(language), { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(String(response.status));
      writeFileSync(spellingPath(language), await response.text());
    } catch {
      missing.push(language);
    }
  }
  return missing;
}

export const readSpellingList = (language) => readFileSync(spellingPath(language), "utf8");
