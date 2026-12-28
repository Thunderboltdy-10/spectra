"use client";

import { createRoot } from "react-dom/client";
import { SlideCanvas } from "../components/presentation-slide-canvas";
import type { SpectraArtifact, SpectraArtifactAsset } from "../data/api";
import { pictureBytes } from "../presentation/io";
import type { PresentationContent } from "../presentation/model";

/*
 * A deck's slides as pages. They are drawn by the same component the studio
 * shows them with, out of sight, so a PDF, a print or a picture of a slide is
 * the slide: its graphs, tables, lines and pictures, not a likeness of them.
 */

/** Slides are a thousand units across, drawn here one pixel to a unit. */
const WIDTH = 1_000;
export const slidePageHeight = (deck: PresentationContent) => (deck.settings?.aspectRatio === "4:3" ? 750 : 562.5);
/** How long fonts and pictures may take before a slide is taken as it is. */
const SETTLE_MS = 8_000;

const until = (work: Promise<unknown>) => Promise.race([work, new Promise((resolve) => window.setTimeout(resolve, SETTLE_MS))]);

/** Draws every slide out of sight, hands them over, and puts them away. */
async function withSlides<T>(deck: PresentationContent, assets: SpectraArtifactAsset[], artifacts: SpectraArtifact[], take: (pages: HTMLElement, root: HTMLElement) => Promise<T>): Promise<T> {
  const host = document.createElement("div");
  host.className = "spectra-deck-pages";
  host.setAttribute("aria-hidden", "true");
  host.inert = true;
  const height = slidePageHeight(deck);
  // A picture shown by its link can't always be read again by the page, so each is held here first.
  const held: string[] = [];
  const ready = await Promise.all(assets.map(async (asset) => {
    if (!/^https?:/i.test(asset.downloadUrl ?? "") || !JSON.stringify(deck.slides).includes(asset.assetId)) return asset;
    const bytes = await pictureBytes(asset.downloadUrl!).catch(() => undefined);
    if (!bytes) return asset;
    const url = URL.createObjectURL(bytes);
    held.push(url);
    return { ...asset, downloadUrl: url };
  }));
  document.body.append(host);
  const root = createRoot(host);
  try {
    await new Promise<void>((resolve) => root.render(
      <div className="spectra-deck-pages-list" ref={(node) => { if (node) resolve(); }}>
        {deck.slides.map((slide) => (
          <div key={slide.id} className="spectra-deck-page" style={{ width: WIDTH, height }}>
            <SlideCanvas slide={slide} deck={deck} assets={ready} artifacts={artifacts} readOnly compact showSlideNumber />
          </div>
        ))}
      </div>,
    ));
    // Two frames: what a slide measures of itself is settled after the first.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await until(Promise.all([document.fonts?.ready, ...[...host.querySelectorAll("img")].map((image) => image.decode().catch(() => undefined))]));
    return await take(host.firstElementChild as HTMLElement, host);
  } finally {
    // Printing can go on reading its own copy; the pictures it shows are let go a little later.
    window.setTimeout(() => held.forEach((url) => URL.revokeObjectURL(url)), 60_000);
    root.unmount();
    host.remove();
  }
}

/** Opens the browser's print window with a slide on each page; the words stay words. */
export async function printDeck(deck: PresentationContent, assets: SpectraArtifactAsset[], title: string, artifacts: SpectraArtifact[] = []) {
  const { printAsPdf } = await import("./print-pdf");
  const height = slidePageHeight(deck);
  await withSlides(deck, assets, artifacts, (pages, root) => printAsPdf({
    root, inner: pages, title,
    page: { width: `${WIDTH}px`, height: `${height}px`, margin: "0" },
    extraCss: ".spectra-deck-pages { position: static !important; }",
  }));
}

export type SlideWord = { text: string; x: number; y: number; width: number; height: number };
export type SlidePicture = { canvas: HTMLCanvasElement; words: SlideWord[] };

/** Where each word stands on its slide, so a PDF of pictures can still be searched and copied from. */
function wordsOn(page: HTMLElement): SlideWord[] {
  const frame = page.getBoundingClientRect(), words: SlideWord[] = [], range = document.createRange();
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const found of (node.nodeValue ?? "").matchAll(/\S+/g)) {
      range.setStart(node, found.index);
      range.setEnd(node, found.index + found[0].length);
      const box = range.getBoundingClientRect();
      if (box.width && box.height) words.push({ text: found[0], x: box.x - frame.x, y: box.y - frame.y, width: box.width, height: box.height });
    }
  }
  return words;
}

/** The words of a pictured slide, written unseen where they stand. */
export function unseenWords(pdf: { setFontSize(size: number): unknown; getTextWidth(text: string): number; setFont(name: string, style?: string): unknown; text(text: string, x: number, y: number, options?: object): unknown }, words: readonly SlideWord[]) {
  pdf.setFont("helvetica", "normal");
  for (const word of words) {
    pdf.setFontSize(word.height * 0.8);
    const wide = pdf.getTextWidth(word.text);
    if (wide > 0) pdf.text(word.text, word.x, word.y + word.height * 0.8, { renderingMode: "invisible", horizontalScale: word.width / wide });
  }
}

/** Every slide as its own PNG, together in a zip. */
export async function deckPngArchive(deck: PresentationContent, assets: SpectraArtifactAsset[], artifacts: SpectraArtifact[] = []) {
  const { zipSync } = await import("fflate");
  const files: Record<string, Uint8Array> = {};
  await deckPictures(deck, assets, 2, async ({ canvas }, index) => {
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Slide image export failed.")), "image/png"));
    files[`slide-${String(index + 1).padStart(3, "0")}.png`] = new Uint8Array(await blob.arrayBuffer());
  }, artifacts);
  return new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: "application/zip" });
}

/** Each slide as a picture, `scale` times its size. */
export async function deckPictures(deck: PresentationContent, assets: SpectraArtifactAsset[], scale: number, each: (picture: SlidePicture, index: number) => Promise<void> | void, artifacts: SpectraArtifact[] = []) {
  const { domToCanvas } = await import("modern-screenshot");
  await withSlides(deck, assets, artifacts, async (pages) => {
    for (const [index, page] of ([...pages.children] as HTMLElement[]).entries())
      // eslint-disable-next-line spectra/no-raw-hex-in-styles -- the paper of a printed page, in any theme
      await each({ canvas: await domToCanvas(page, { scale, width: WIDTH, height: slidePageHeight(deck), backgroundColor: "#ffffff" }), words: wordsOn(page) }, index);
  });
}
