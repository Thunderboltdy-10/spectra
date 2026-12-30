import "server-only";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ApartEnded, runApart } from "@/lib/apart";
import { packageFolder } from "@/lib/package-folder";
import { FigureError } from "./figure";
import { MOST_FIGURE_PIXELS as MOST_PIXELS } from "./figure-picture";

let fonts: Promise<void> | undefined;

/**
 * The fonts figures are lettered with. A server has none of its own, so the
 * ones that come with the app are named to the drawing library before it first
 * looks (they are kept in the deployment by next.config).
 */
function withFonts() {
  return (fonts ??= (async () => {
    if (process.env.FONTCONFIG_FILE || process.env.FONTCONFIG_PATH) return;
    const folders = [packageFolder("pdfjs-dist", "standard_fonts"), packageFolder("katex", "dist", "fonts")];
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

/** Drawing takes a second or so; past this it is one made to never end. */
const LIMITS = { within: 25_000, memory: 900 };

const DRAWING = `
exports.work = async ({ drawing, density, side, clear, pixels }, bytes) => {
  const sharp = require(drawing);
  sharp.cache(false);
  sharp.concurrency(1);
  if (side) {
    const { width = side, height = side } = await sharp(bytes, { limitInputPixels: false }).metadata();
    density = Math.max(1, 72 * Math.min(8, side / Math.max(width, height, 1)));
  }
  const drawn = sharp(bytes, { density, limitInputPixels: pixels });
  return (clear ? drawn : drawn.flatten({ background: "#ffffff" })).png({ compressionLevel: 9 }).toBuffer();
};`;

/**
 * Draws in a process of its own (src/lib/apart.ts): a few lines of SVG (blur
 * on blur, a shape used of a shape used) can keep the drawing library busy for
 * hours. That process is given the fonts and nothing else of this one's.
 * `side`: about that many pixels, for a drawing somebody brought in; `clear`
 * keeps what it leaves see-through.
 */
export async function drawSvg(svg: string | Uint8Array, how: { density: number } | { side: number; clear?: boolean }, within = LIMITS.within): Promise<Buffer> {
  await withFonts();
  const env: Record<string, string> = {};
  for (const name of ["FONTCONFIG_FILE", "FONTCONFIG_PATH"]) if (process.env[name]) env[name] = process.env[name]!;
  try {
    return await runApart({
      code: DRAWING, about: { drawing: packageFolder("sharp"), pixels: MOST_PIXELS * MOST_PIXELS, ...how }, bytes: typeof svg === "string" ? Buffer.from(svg) : svg,
      limits: { ...LIMITS, within }, reads: [packageFolder()], addons: true, env,
    });
  } catch (error) {
    if (error instanceof ApartEnded) throw new FigureError("The drawing takes too long to turn into a picture. Use fewer blurs, shadows, see-through groups and repeated shapes.");
    const said = error instanceof Error ? error.message : "";
    throw new FigureError(`The drawing can't be read as SVG (${said.split("\n")[0]!.slice(0, 160)}). Check that every tag is closed and every quote is matched.`);
  }
}
