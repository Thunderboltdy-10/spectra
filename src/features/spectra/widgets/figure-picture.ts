import { plainFigure } from "./figure";

/** A figure as a picture, with the size it has on the page. */
export type FigurePicture = { bytes: Uint8Array; shownWidth: number; shownHeight: number; /** The drawing itself, where the program it goes to can show it. */ svg?: string };

/** Pixels for each unit of the drawing: sharp in print at the width of a page. */
export const FIGURE_SHARPNESS = 3;
export const MOST_FIGURE_PIXELS = 3_600;

/** Draws a visual as a PNG on white paper, in the browser that shows it. A server uses figure-picture-server. */
export async function drawFigure(html: string): Promise<FigurePicture> {
  const { svg, width, height } = plainFigure(html);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const scale = Math.min(FIGURE_SHARPNESS, MOST_FIGURE_PIXELS / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const paper = canvas.getContext("2d")!;
  paper.fillStyle = "#ffffff";
  paper.fillRect(0, 0, canvas.width, canvas.height);
  paper.drawImage(image, 0, 0, canvas.width, canvas.height);
  const made = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!made) throw new Error("The figure couldn't be drawn.");
  return { bytes: new Uint8Array(await made.arrayBuffer()), shownWidth: width, shownHeight: height };
}
