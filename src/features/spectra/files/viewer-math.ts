/*
 * The arithmetic behind Spectra's PDF and image viewers, kept apart from the
 * drawing so it can be tested: zoom steps, fitting, finding words across a
 * PDF's pages, and which pieces of a page's text a match covers.
 */

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 6;
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6];

export function clampZoom(zoom: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** The next zoom step up or down from where it is now (which may sit between steps). */
export function stepZoom(zoom: number, direction: 1 | -1) {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > zoom + 0.001) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.001) ?? MIN_ZOOM;
}

/** The scale at which something `width` × `height` fits inside `box`, never enlarged past `cap`. */
export function fitScale(width: number, height: number, box: { width: number; height: number }, cap = 1) {
  if (width <= 0 || height <= 0 || box.width <= 0 || box.height <= 0) return 1;
  return Math.min(cap, box.width / width, box.height / height);
}

/** A percentage people read: "125%". */
export function zoomLabel(zoom: number) {
  return `${Math.round(zoom * 100)}%`;
}

/** A page's words as pdf.js gives them: one string per piece of text, and whether a line ends after it. */
export type PageText = { items: string[]; ends?: boolean[]; unreadable?: boolean };

/** Where each piece starts in the page's joined text (pieces that end a line are followed by a space). */
export function joinPage(page: PageText) {
  const starts: number[] = [];
  let text = "";
  page.items.forEach((item, index) => {
    starts.push(text.length);
    text += item;
    if (page.ends?.[index] && !item.endsWith(" ")) text += " ";
  });
  return { text, starts };
}

export type FoundWord = { page: number; start: number; end: number };

/** Past this many matches the count reads "10000+" rather than claim to be complete. */
export const MOST_PDF_MATCHES = 10_000;

/**
 * Lower case that keeps every letter where it was: a letter whose lower case
 * is longer (Turkish İ becomes i + a dot) stays as it is, so a match's place
 * in the folded text is its place on the page.
 */
export function foldCase(text: string) {
  let folded = "";
  for (const letter of text) {
    const lower = letter.toLowerCase();
    folded += lower.length === letter.length ? lower : letter;
  }
  return folded;
}

/** Every place `term` occurs, page by page, ignoring case. */
export function findInPages(pages: PageText[], term: string, limit = MOST_PDF_MATCHES): FoundWord[] {
  const needle = foldCase(term.trim());
  if (!needle) return [];
  const found: FoundWord[] = [];
  pages.forEach((page, pageIndex) => {
    const haystack = foldCase(joinPage(page).text);
    let at = haystack.indexOf(needle);
    while (at !== -1 && found.length < limit) {
      found.push({ page: pageIndex, start: at, end: at + needle.length });
      at = haystack.indexOf(needle, at + needle.length);
    }
  });
  return found;
}

/** The pieces of a page's text a match covers, each as a range within that piece. */
export function matchPieces(page: PageText, match: { start: number; end: number }) {
  const { starts } = joinPage(page);
  const pieces: Array<{ item: number; from: number; to: number }> = [];
  page.items.forEach((item, index) => {
    const begin = starts[index]!;
    const from = Math.max(match.start, begin) - begin;
    const to = Math.min(match.end, begin + item.length) - begin;
    if (to > from) pieces.push({ item: index, from, to });
  });
  return pieces;
}

/** The page shown most at a given scroll position, from each page's top and height. */
export function pageAt(tops: number[], heights: number[], scrollTop: number, viewport: number) {
  const line = scrollTop + viewport * 0.4;
  for (let index = 0; index < tops.length; index++) {
    if (line < tops[index]! + heights[index]!) return index;
  }
  return Math.max(0, tops.length - 1);
}
