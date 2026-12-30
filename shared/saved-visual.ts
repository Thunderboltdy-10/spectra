/*
 * A visual is one standalone piece: a drawing, a diagram, something interactive
 * saved from a chat or made to be kept. It is stored as code, since only code
 * keeps it running, and told apart from a code project by how it was made, so
 * ones saved before this read as visuals too. Its code is never shown.
 */

export const SAVED_VISUAL = "Saved from a Spectra widget";

/** Stands where a work's file format does wherever its name and icon are drawn. Never stored. */
export const VISUAL = "visual";

type Work = { blueprintKey?: string; nativeFormat?: string | null; createdFrom?: { contextSummary?: string } | null };

export const isSavedVisual = (work: Work | null | undefined) =>
  work?.blueprintKey === "code" && work.createdFrom?.contextSummary?.startsWith(SAVED_VISUAL) === true;

/** The kind a filter or a search goes by: code projects and visuals are both kept as code. */
export const shownType = <Key extends string | undefined>(typeKey: Key, nativeFormat: string | null | undefined): Key | typeof VISUAL =>
  typeKey === "code" && nativeFormat === VISUAL ? VISUAL : typeKey;

export const shownFormat = (work: Work | null | undefined) => work?.nativeFormat ?? (isSavedVisual(work) ? VISUAL : undefined);
