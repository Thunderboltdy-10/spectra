import { createContext } from "react";
import type { WhiteboardNode } from "./model";

/** The board's own id, for pictures the board reads from its OneNote family. */
export const BoardArtifactContext = createContext<string | undefined>(undefined);

export function onenoteMediaUrl(artifactId: string, sha: string) {
  return `/api/spectra/lenses/onenote/media?artifactId=${encodeURIComponent(artifactId)}&sha=${sha}`;
}

/** For a thumbnail: also resolve by object while the picture hash is unknown. */
export function nativePictureUrl(artifactId: string) {
  return (node: Pick<WhiteboardNode, "type" | "content" | "provenance">) => {
    const sha = node.type === "image" && node.content && typeof node.content === "object" ? (node.content as { nativeBlob?: unknown }).nativeBlob : undefined;
    if (typeof sha === "string" && /^[a-f0-9]{64}$/.test(sha)) return onenoteMediaUrl(artifactId, sha);
    const object = node.type === "image" && node.provenance?.source === "onenote" ? node.provenance.sourceId : undefined;
    return object && /^[a-f0-9]{16}$/.test(object) ? onenoteObjectMediaUrl(artifactId, object) : undefined;
  };
}

/** A picture by its OneNote object, for one the board has not learnt the hash of. */
export function onenoteObjectMediaUrl(artifactId: string, object: string) {
  return `/api/spectra/lenses/onenote/media?artifactId=${encodeURIComponent(artifactId)}&object=${encodeURIComponent(object)}`;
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

/** A OneNote paragraph's picture, by its stored name, as the board shows it. */
export function onenotePictureSrc(artifactId: string | undefined) {
  return (src: string) => {
    const match = /^onenote-object:([a-f0-9]{16})(?:\/([a-f0-9]{64}))?$/.exec(src);
    if (!artifactId || !match) return undefined;
    return match[2] ? onenoteMediaUrl(artifactId, match[2]) : undefined;
  };
}
