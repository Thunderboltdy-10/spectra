/*
 * What a page says to the person's computer before it says something to
 * Spectra (docs/workspace/12-code.md, "From another device"). The page makes a
 * word up, tells the computer its fingerprint, and gives the word itself to
 * the server with the message. The server passes on only the fingerprint, so
 * nobody who reads what is kept can use it a second time.
 */

export async function fingerprint(word: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(word)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A request of a page brings `word`, and `computer` when what it says is for a project there. */
export type GoAhead = { word: string; computer?: string };

export const readGoAhead = (value: unknown): GoAhead | undefined => {
  const { word, computer } = (value && typeof value === "object" ? value : {}) as { word?: unknown; computer?: unknown };
  if (typeof word !== "string" || word.length < 32 || word.length > 200) return undefined;
  return { word, ...(typeof computer === "string" && computer.length <= 100 ? { computer } : {}) };
};

/** A refusal of the computer, or of Convex for it, whatever stands before it. */
export const NOT_LET_IN = /\bNOT_LET_IN: /;
