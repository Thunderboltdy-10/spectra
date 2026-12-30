import { requestSpectra } from "../data/request";
import type { ExportNotes } from "./export-notes";

/*
 * Every picture a drawn page shows, held on the device before the page is
 * taken: one read by its address once can't always be read again.
 */

const WAIT_MS = 15_000;
const AT_ONCE = 6;

async function pictureAt(src: string) {
  const own = src.startsWith("blob:") || new URL(src, window.location.href).origin === window.location.origin;
  const { pathname, search } = new URL(src, window.location.href);
  const signal = AbortSignal.timeout(WAIT_MS);
  const response = await (own && pathname.startsWith("/api/spectra") ? requestSpectra(pathname + search, { signal }) : fetch(src, { credentials: own ? "include" : "omit", signal }));
  if (!response.ok) throw new Error(String(response.status));
  const blob = await response.blob();
  if (!blob.size) throw new Error("empty");
  return blob;
}

/** Holds the pictures in `host` and returns the addresses to let go of afterwards. One that can't be read is said. */
export async function holdPictures(host: HTMLElement, notes: ExportNotes): Promise<string[]> {
  const images = [...host.querySelectorAll("img")].filter((image) => !image.dataset.held);
  for (const image of images) image.loading = "eager";
  const held: string[] = [];
  const read = new Map<string, Promise<string | null>>();
  const work = images.map((image) => async () => {
    image.dataset.held = "";
    const src = image.currentSrc || image.src;
    if (src && !src.startsWith("data:")) {
      const reading = read.get(src) ?? pictureAt(src).then((blob) => { const url = URL.createObjectURL(blob); held.push(url); return url; }, () => null);
      read.set(src, reading);
      const url = await reading;
      if (url) { image.removeAttribute("srcset"); image.src = url; }
    }
    const shown = await image.decode().then(() => true, () => image.naturalWidth > 0);
    if (!shown) notes.add("a picture", "pictures", "left out, as it couldn't be read", src || undefined);
  });
  for (let at = 0; at < work.length; at += AT_ONCE) await Promise.all(work.slice(at, at + AT_ONCE).map((one) => one()));
  return held;
}
