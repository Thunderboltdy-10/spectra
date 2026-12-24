import "server-only";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FigureError, plainFigure } from "./figure";

/** Pixels for each unit of the drawing: sharp in print at the width of a page. */
const SHARPNESS = 3;
const MOST_PIXELS = 3_600;

let fonts: Promise<void> | undefined;

/**
 * The fonts figures are lettered with. A server has none of its own, so the
 * ones that come with the app are named to the drawing library before it first
 * looks (they are kept in the deployment by next.config).
 */
function withFonts() {
  return (fonts ??= (async () => {
    if (process.env.FONTCONFIG_FILE || process.env.FONTCONFIG_PATH) return;
    const require = createRequire(import.meta.url);
    const folders = [join(dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts"), join(dirname(require.resolve("katex/package.json")), "dist", "fonts")];
    const home = join(tmpdir(), "spectra-figure-fonts");
    await mkdir(home, { recursive: true });
    const same = ["sans-serif", "Figtree", "system-ui", "Arial", "Helvetica", "serif", "Newsreader", "Georgia", "monospace"]
      .map((name) => `<match target="pattern"><test name="family" qual="any"><string>${name}</string></test><edit name="family" mode="append" binding="same"><string>Liberation Sans</string></edit></match>`)
      .join("");
    await writeFile(join(home, "fonts.conf"), `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>${folders.map((folder) => `<dir>${folder}</dir>`).join("")}<cachedir>${join(home, "cache")}</cachedir>${same}</fontconfig>`);
    process.env.FONTCONFIG_FILE = join(home, "fonts.conf");
  })().catch((error) => {
    fonts = undefined;
    throw error;
  }));
}

/** A visual drawn as a PNG on white paper, with the size it has on the page. */
export async function drawFigure(html: string) {
  const figure = plainFigure(html);
  await withFonts();
  const { default: sharp } = await import("sharp");
  const scale = Math.min(SHARPNESS, MOST_PIXELS / Math.max(figure.width, figure.height));
  const made = await sharp(Buffer.from(figure.svg), { density: 72 * scale, limitInputPixels: MOST_PIXELS * MOST_PIXELS })
    .flatten({ background: "#ffffff" })
    .png({ compressionLevel: 9 })
    .toBuffer({ resolveWithObject: true })
    .catch((error: unknown) => {
      throw new FigureError(`The drawing can't be read as SVG (${String(error instanceof Error ? error.message : error).split("\n")[0]!.slice(0, 160)}). Check that every tag is closed and every quote is matched.`);
    });
  return { bytes: made.data, mediaType: "image/png" as const, width: made.info.width, height: made.info.height, shownWidth: figure.width, shownHeight: figure.height };
}
