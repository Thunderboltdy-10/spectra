import "server-only";
import { drawSvg } from "./draw-svg-server";
import { plainFigure } from "./figure";
import { FIGURE_SHARPNESS as SHARPNESS, MOST_FIGURE_PIXELS as MOST_PIXELS } from "./figure-picture";

/** A visual drawn as a PNG on white paper, with the size it has on the page. */
export async function drawFigure(html: string, within?: number) {
  const figure = plainFigure(html);
  const scale = Math.min(SHARPNESS, MOST_PIXELS / Math.max(figure.width, figure.height));
  const bytes = await drawSvg(figure.svg, { density: 72 * scale }, within);
  const { default: sharp } = await import("sharp");
  const { width, height } = await sharp(bytes).metadata();
  return { bytes, mediaType: "image/png" as const, width: width!, height: height!, shownWidth: figure.width, shownHeight: figure.height };
}
