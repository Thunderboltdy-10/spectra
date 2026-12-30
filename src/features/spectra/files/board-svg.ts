import { EXPORT_FORMATS, exportFileNames } from "./export-plan";
import type { MadeFile } from "./export-works";
import type { LoadedWork } from "./paper-load";

/** A board as SVG, a file for each of its pages, with its letters in the file. */
export async function boardSvgFiles(loaded: LoadedWork): Promise<MadeFile[]> {
  const [{ withPaper }, { pageSvg }] = await Promise.all([import("./paper"), import("./page-svg")]);
  const pages: string[] = [];
  await withPaper(loaded, async (drawn) => {
    for (const page of drawn) pages.push((await pageSvg(page, { fonts: true })).svg);
  });
  const { extension, mediaType } = EXPORT_FORMATS.svg;
  return pages.map((svg, index) => ({ name: exportFileNames([pages.length > 1 ? `${loaded.title} ${index + 1}` : loaded.title], extension)[0]!, mediaType, bytes: new TextEncoder().encode(svg) }));
}
