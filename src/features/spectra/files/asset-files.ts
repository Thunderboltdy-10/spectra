import { requestSpectra } from "../data/request";
import type { ExportNotes } from "./export-notes";

/** Pictures a file takes along: each is read once, and one that can't be read is said. */
export function assetReader(notes: ExportNotes) {
  const read = new Map<string, Promise<{ bytes: Uint8Array; mediaType: string } | null>>();
  return (assetId: string) => {
    const reading = read.get(assetId) ?? requestSpectra(`/api/spectra/assets/content?assetId=${encodeURIComponent(assetId)}`, { cache: "no-store" }).then(
      async (response) => (response.ok ? { bytes: new Uint8Array(await response.arrayBuffer()), mediaType: (response.headers.get("content-type") ?? "image/png").split(";")[0]! } : null),
      () => null,
    ).then((found) => {
      if (!found) notes.add("a picture", "pictures", "left out, as it couldn't be read", assetId);
      return found;
    });
    read.set(assetId, reading);
    return reading;
  };
}

export const pictureExtension = (mediaType: string) => ({ "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" })[mediaType] ?? "png";

export function base64Of(bytes: Uint8Array) {
  let out = "";
  for (let at = 0; at < bytes.length; at += 0x8000) out += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(out);
}
