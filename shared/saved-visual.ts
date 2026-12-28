/*
 * Something interactive saved from a chat is stored as code, since only code
 * keeps it running. It is told apart by how it was saved, so ones saved before
 * this read as visuals too, and it stays free to be kept anywhere.
 */

export const SAVED_VISUAL = "Saved from a Spectra widget";

/** Stands where a work's file format does wherever its name and icon are drawn. Never stored. */
export const VISUAL = "visual";

type Work = { blueprintKey?: string; nativeFormat?: string | null; createdFrom?: { contextSummary?: string } | null };

export const isSavedVisual = (work: Work | null | undefined) =>
  work?.blueprintKey === "code" && work.createdFrom?.contextSummary?.startsWith(SAVED_VISUAL) === true;

export const shownFormat = (work: Work | null | undefined) => work?.nativeFormat ?? (isSavedVisual(work) ? VISUAL : undefined);
