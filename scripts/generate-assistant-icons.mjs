import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";

/*
 * Spectra's icon as ChatGPT and Claude take it, written inline because Claude
 * reads no icon from an address:
 *
 *   node scripts/generate-assistant-icons.mjs
 *
 * The output is committed; run this again whenever the prism changes.
 */

const colour = await sharp(resolve("public", "icon.svg"), { density: 72 })
  .resize(96, 96)
  .png({ compressionLevel: 9, palette: true, quality: 90 })
  .toBuffer();

// ChatGPT's sidebar keeps no colour: what is dark shows, what is light doesn't.
// So the prism goes there as a line drawing, as heavy as the icons around it.
const line = await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64"><path d="M28 8 5 51l41 6zM28 8h10l21 38-13 11" fill="none" stroke="#000" stroke-width="4.8" stroke-linejoin="round" stroke-linecap="round"/></svg>`,
  ),
  { density: 576 },
)
  .resize(64, 64)
  .png({ compressionLevel: 9, palette: true })
  .toBuffer();

if (colour.length > 10_000) throw new Error(`Claude takes an icon of up to 10 KB; this one is ${colour.length} bytes.`);
const uri = (png) => `data:image/png;base64,${png.toString("base64")}`;
await writeFile(
  resolve("src/features/spectra/assistants/icons.ts"),
  `/* Written by scripts/generate-assistant-icons.mjs. */

/** The prism, in colour. */
export const PRISM = { src: "${uri(colour)}", mimeType: "image/png", sizes: ["96x96"] };

/** The prism as a line drawing, for ChatGPT's sidebar, which keeps one tone. */
export const PRISM_LINE = { src: "${uri(line)}", mimeType: "image/png", sizes: ["64x64"] };
`,
);
console.log(`Icons written: colour ${colour.length} bytes, line ${line.length} bytes.`);
