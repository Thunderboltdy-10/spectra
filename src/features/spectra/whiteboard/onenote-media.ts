import { createContext } from "react";

/** The board's own id, for pictures the board reads from its OneNote family. */
export const BoardArtifactContext = createContext<string | undefined>(undefined);

export function onenoteMediaUrl(artifactId: string, sha: string) {
  return `/api/spectra/lenses/onenote/media?artifactId=${encodeURIComponent(artifactId)}&sha=${sha}`;
}

/**
 * Text from OneNote names a picture in a paragraph as
 * `onenote-object:<key>/<sha>`; shown, that is the picture itself. The stored
 * text keeps the name, which is what writing back reads.
 */
export function withOnenotePictures(text: string, artifactId: string | undefined) {
  if (!artifactId || !text.includes("onenote-object:")) return text;
  return text.replace(/\(onenote-object:[a-f0-9]{16}\/([a-f0-9]{64})\)/g, (_match, sha: string) => `(${onenoteMediaUrl(artifactId, sha)})`);
}
