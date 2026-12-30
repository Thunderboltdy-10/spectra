import { requestSpectra } from "../data/request";
import { sniffOfficeRasterMedia } from "../lenses/office-media";
import { plainFigure } from "../widgets/figure";
import type { LoadedWork } from "./paper-load";
import type { LonePart } from "./paper";
import { stillSource, type Still } from "./stills";

/*
 * Pictures as Office takes them: a PNG or a JPEG, with the drawing itself
 * beside it where there is one, so it stays sharp at any size.
 */

export type OfficePicture = { bytes: Uint8Array; width: number; height: number; svg?: string };

/**
 * Whether a drawing looks the same on another computer: Office sets an SVG's
 * words in the fonts that computer has, and not every version follows a `<use>`
 * (a graph of Python's), so one with either goes as its picture.
 */
const ownFace = (svg: string) => !/<(?:text|foreignObject|use)\b/i.test(svg);

/** Times the size it is shown at: sharp in print. */
const SHARPNESS = 3;
const MOST_SIDE = 6_000;

async function pngOf(source: string, size?: { width: number; height: number }): Promise<OfficePicture> {
  const image = new Image();
  image.src = source;
  await image.decode();
  const width = size?.width ?? (image.naturalWidth || 300), height = size?.height ?? (image.naturalHeight || 150);
  const scale = Math.min(size ? SHARPNESS : 1, MOST_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const made = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!made) throw new Error("The picture couldn't be drawn.");
  return { bytes: new Uint8Array(await made.arrayBuffer()), width, height };
}

/** Any picture the browser can show, as one Office can. Office shows a WebP, a GIF or an SVG file nowhere the same. */
export async function officePicture(blob: Blob): Promise<OfficePicture> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const url = URL.createObjectURL(blob);
  try {
    if (sniffOfficeRasterMedia(bytes)) {
      const image = new Image();
      image.src = url;
      await image.decode();
      return { bytes, width: image.naturalWidth, height: image.naturalHeight };
    }
    const made = await pngOf(url);
    return blob.type.includes("svg") ? { ...(await pngOf(url, made)), svg: new TextDecoder().decode(bytes) } : made;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Reads a picture by where it is kept; nothing where it can't be read. */
export async function readPicture(address: string): Promise<OfficePicture | null> {
  try {
    const at = new URL(address, window.location.href);
    const own = at.origin === window.location.origin && at.pathname.startsWith("/api/spectra");
    const response = await (own ? requestSpectra(at.pathname + at.search, { cache: "no-store" }) : fetch(address, { cache: "no-store" }));
    return response.ok ? await officePicture(await response.blob()) : null;
  } catch {
    return null;
  }
}

/** A still as a picture; one made of shapes alone keeps its drawing. */
export async function stillPicture(still: Still, html?: string): Promise<OfficePicture> {
  const picture = await pngOf(stillSource(still), still);
  const drawing = still.plain ? (html ? plainFigure(html).svg : still.svg) : "";
  return drawing && ownFace(drawing) ? { ...picture, svg: drawing } : picture;
}

/** Embeds and equations drawn one by one, each with the pictures it gives. */
export async function lonePictures(work: LoadedWork, parts: readonly LonePart[]): Promise<Map<string, OfficePicture[]>> {
  const made = new Map<string, OfficePicture[]>();
  if (!parts.length) return made;
  const [{ withLoneParts }, { pagePng }, { pageSvg }] = await Promise.all([import("./paper"), import("./paper-out"), import("./page-svg")]);
  await withLoneParts(work, parts, async (key, pages) => {
    const pictures: OfficePicture[] = [];
    for (const page of pages) {
      if (page.width < 1 || page.height < 1) continue;
      const part = parts.find((one) => one.key === key)!;
      // In a place of its own on a slide, the slide shows round it.
      const bytes = await pagePng(page, SHARPNESS, "box" in part && part.box ? null : undefined);
      const drawing = "latex" in part ? null : await pageSvg(page).catch(() => null);
      pictures.push({ bytes, width: page.width, height: page.height, ...(drawing && ownFace(drawing.svg) ? { svg: drawing.svg } : {}) });
    }
    made.set(key, pictures);
  });
  return made;
}
