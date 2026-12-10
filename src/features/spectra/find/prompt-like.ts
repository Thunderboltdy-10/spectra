/*
 * When what is typed in Find (Ctrl+K, the Ctrl+Space overlay) is a request for
 * Spectra rather than a name to look for. Only its length decides: names of
 * artifacts, folders and pages are short, a request runs on. A question mark,
 * a "how" or a "please" says nothing either way ("Why the Weimar Republic
 * failed" is a title; "make me a quiz on cells" asks), so none is looked for.
 */

/** Words at which typing reads as a request. */
export const PROMPT_WORDS = 6;
/** Characters at which it does, for long words with few spaces. */
export const PROMPT_CHARS = 46;

export function looksLikePrompt(text: string) {
  const term = text.trim();
  if (!term) return false;
  if (term.includes("\n")) return true;
  const words = term.split(/\s+/).length;
  return words >= PROMPT_WORDS || (words >= 3 && term.length >= PROMPT_CHARS);
}
