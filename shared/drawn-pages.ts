/*
 * Pages of an artifact as pictures, for the AI to look at: what the run asks
 * an open page of the person's to draw (files/draw-job.ts), and what comes back.
 */

/** More at once than anybody looks at closely; the rest is asked for by number. */
export const MOST_DRAWN = 8;

export type DrawRequest = {
  artifactId: string;
  title: string;
  kind: string;
  /** From 1. Empty: from the first on, `MOST_DRAWN` at most. */
  pages: number[];
  /** How many when `pages` is empty. */
  first: number;
  /** Pixels across. */
  width: number;
};

/** `files` of the answer are the pictures, in the order of `pages`. */
export type DrawAnswer = { pages: Array<{ page: number; width: number; height: number }>; of: number; notes: string[] };

const whole = (value: unknown, least: number, most: number, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.min(most, Math.max(least, Math.round(value))) : fallback);

export function readDrawRequest(value: unknown): DrawRequest | null {
  const raw = (value ?? {}) as Partial<Record<keyof DrawRequest, unknown>>;
  if (typeof raw.artifactId !== "string" || !raw.artifactId || typeof raw.kind !== "string") return null;
  return {
    artifactId: raw.artifactId,
    title: typeof raw.title === "string" ? raw.title : "",
    kind: raw.kind,
    pages: Array.isArray(raw.pages) ? [...new Set(raw.pages.filter((page): page is number => Number.isInteger(page) && page > 0))].slice(0, MOST_DRAWN) : [],
    first: whole(raw.first, 1, MOST_DRAWN, MOST_DRAWN),
    width: whole(raw.width, 300, 2_000, 1_000),
  };
}

/** Made on the person's device, so read like anything from outside. */
export function readDrawAnswer(value: unknown): DrawAnswer | null {
  const raw = (value ?? {}) as { pages?: unknown; of?: unknown; notes?: unknown };
  if (!Array.isArray(raw.pages) || !raw.pages.length) return null;
  const pages = raw.pages.slice(0, MOST_DRAWN).map((entry) => {
    const { page, width, height } = (entry ?? {}) as Record<string, unknown>;
    return { page: whole(page, 1, 100_000, 1), width: whole(width, 1, 4_000, 1), height: whole(height, 1, 8_000, 1) };
  });
  return { pages, of: whole(raw.of, 1, 100_000, pages.length), notes: Array.isArray(raw.notes) ? raw.notes.filter((note): note is string => typeof note === "string").slice(0, 8).map((note) => note.slice(0, 300)) : [] };
}
