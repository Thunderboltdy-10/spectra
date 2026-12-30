import { exportNotes } from "./export-notes";
import type { ExportWork } from "./export-plan";
import { loadPaperWork } from "./paper-load";

/*
 * One page of an artifact as a picture, as an export shows it: a document's
 * sheet, a slide, a board's page, a sheet's printed page. For anything that
 * needs to see a page without writing a file.
 */

export type DrawnPage = { png: Uint8Array; width: number; height: number; /** This page, from 1. */ page: number; /** How many the artifact has. */ pages: number; notes: string[] };

/** Draws the pages `choose` picks, given how many there are (both from 1), each `width` pixels wide. The artifact is read and laid out once. */
export async function drawArtifactPages(work: ExportWork, choose: (pages: number) => number[], { width = 1_400, signal }: { width?: number; signal?: AbortSignal } = {}): Promise<{ drawn: Array<Pick<DrawnPage, "png" | "width" | "height" | "page">>; pages: number; notes: string[] }> {
  const notes = exportNotes();
  const [loaded, { withPaper }, { pagePng }] = await Promise.all([loadPaperWork(work, notes), import("./paper"), import("./paper-out")]);
  signal?.throwIfAborted();
  const drawn: Array<Pick<DrawnPage, "png" | "width" | "height" | "page">> = [];
  let count = 0;
  let chosen: number[] = [];
  await withPaper(loaded, async (pages, { before, total } = { before: 0, total: pages.length }) => {
    if (!total) throw new Error(`“${loaded.title}” has no pages to draw yet.`);
    if (!before) {
      count = total;
      chosen = choose(total);
    }
    for (const page of chosen) {
      signal?.throwIfAborted();
      const sheet = pages[page - 1 - before];
      if (!sheet) continue;
      const scale = width / sheet.width;
      drawn.push({ png: await pagePng(sheet, scale), width: Math.round(sheet.width * scale), height: Math.round(sheet.height * scale), page });
    }
  });
  // As they were asked for, whichever run each came in.
  drawn.sort((a, b) => chosen.indexOf(a.page) - chosen.indexOf(b.page));
  return { drawn, pages: count, notes: notes.list() };
}

/** Draws page `page` (from 1), `width` pixels wide; a page past the last is the last. */
export async function drawArtifactPage(work: ExportWork, page = 1, options: { width?: number; signal?: AbortSignal } = {}): Promise<DrawnPage> {
  const { drawn, pages, notes } = await drawArtifactPages(work, (count) => [Math.min(Math.max(1, Math.round(page)), count)], options);
  return { ...drawn[0]!, pages, notes };
}
