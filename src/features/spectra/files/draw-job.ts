import type { DeviceJobHandler } from "../device-jobs/kinds";
import { readDrawRequest, type DrawAnswer } from "../../../../shared/drawn-pages";
import { drawArtifactPages } from "./draw-page";

/*
 * Pages of an artifact for the AI to look at, drawn on an open page of the
 * person's by what an export uses, so it sees what they would.
 */

const QUALITY = 0.86;

/** A picture to look at once: as JPEG it is a fraction of the size, on its way there and back. */
async function lighter(png: Uint8Array): Promise<Blob> {
  const bitmap = await createImageBitmap(new Blob([png as unknown as BlobPart], { type: "image/png" }));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("That page couldn't be drawn."))), "image/jpeg", QUALITY));
  } finally {
    bitmap.close();
  }
}

export const runDrawJob: DeviceJobHandler = async ({ input, signal }) => {
  const asked = readDrawRequest(input);
  if (!asked) throw new Error("That isn't something Spectra can draw.");
  const { drawn, pages: of, notes } = await drawArtifactPages({ artifactId: asked.artifactId, title: asked.title, kind: asked.kind }, (count) => (asked.pages.length ? asked.pages.filter((page) => page <= count) : Array.from({ length: Math.min(count, asked.first) }, (_, index) => index + 1)), { width: asked.width, signal });
  if (!drawn.length) throw new Error(`“${asked.title}” has ${of} ${of === 1 ? "page" : "pages"}, so there is no page ${asked.pages.join(", ")}.`);
  return {
    answer: { pages: drawn.map(({ page, width, height }) => ({ page, width, height })), of, notes } satisfies DrawAnswer,
    files: await Promise.all(drawn.map(async ({ png, page }) => ({ name: `page-${page}.jpg`, mediaType: "image/jpeg", bytes: await lighter(png) }))),
  };
};
