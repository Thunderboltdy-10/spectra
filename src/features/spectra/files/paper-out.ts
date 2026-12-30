import type { PaperPage } from "./paper-cut";

/*
 * Pages of paper turned into files: a PDF, sharp pictures, or the browser's
 * own print window. All three take the same drawn pages.
 */

export type PageWord = { text: string; x: number; y: number; width: number; height: number };
export type PageLink = { href: string; x: number; y: number; width: number; height: number };

/** Points to a CSS pixel. */
const PT = 0.75;
/** Pixels to one of the page's own: sharp in print at the size of a page. */
const SHARPNESS = 2.25;
/** The most a browser draws in one picture without giving up. */
const MOST_PIXELS = 48_000_000;
const MOST_SIDE = 14_000;

const PAPER = "#ffffff";

/** Where each word stands on its page, so a PDF of pictures can still be searched and copied from. */
export function wordsOn(page: HTMLElement): PageWord[] {
  const frame = page.getBoundingClientRect(), words: PageWord[] = [], range = document.createRange();
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest("style, script, .katex-mathml, .sr-only") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const found of (node.nodeValue ?? "").matchAll(/\S+/g)) {
      range.setStart(node, found.index);
      range.setEnd(node, found.index + found[0].length);
      // A word broken over two lines stands in both; the first is where it is found.
      const box = range.getClientRects()[0];
      if (!box?.width || !box.height) continue;
      const at = { x: box.x - frame.x, y: box.y - frame.y };
      if (at.x > frame.width || at.y > frame.height || at.x + box.width < 0 || at.y + box.height < 0) continue;
      words.push({ text: found[0], ...at, width: box.width, height: box.height });
    }
  }
  return words;
}

export function linksOn(page: HTMLElement): PageLink[] {
  const frame = page.getBoundingClientRect();
  return [...page.querySelectorAll<HTMLAnchorElement>("a[href]")].flatMap((link) => {
    const { href } = link;
    if (!/^(?:https?|mailto|tel):/i.test(href)) return [];
    return [...link.getClientRects()].flatMap((box) => {
      const at = { x: box.x - frame.x, y: box.y - frame.y, width: box.width, height: box.height };
      return at.y + at.height > 0 && at.y < frame.height && at.width > 0 ? [{ href, ...at }] : [];
    });
  });
}

/** A page as a picture, `scale` times its size or as large as the browser draws. */
export async function pageCanvas({ element, width, height }: PaperPage, scale = SHARPNESS, ground: string | null = PAPER): Promise<HTMLCanvasElement> {
  const { domToCanvas } = await import("modern-screenshot");
  const most = Math.min(scale, MOST_SIDE / Math.max(width, height), Math.sqrt(MOST_PIXELS / (width * height)));
  return domToCanvas(element, { scale: most, width, height, backgroundColor: ground, style: { transform: "none", margin: "0" }, timeout: 20_000 });
}

type Pdf = InstanceType<(typeof import("jspdf"))["jsPDF"]>;

/** One PDF that takes pages of any size, from one work or several. */
export class PaperPdf {
  private pdf: Pdf | null = null;
  constructor(private readonly title: string) {}

  /** Adds a page: its picture, the words under it unseen, and its links. */
  async page(page: PaperPage) {
    const { jsPDF } = await import("jspdf");
    const canvas = await pageCanvas(page);
    const format: [number, number] = [page.width * PT, page.height * PT];
    const orientation = page.width > page.height ? "landscape" : "portrait";
    if (this.pdf) this.pdf.addPage(format, orientation);
    else {
      this.pdf = new jsPDF({ unit: "pt", format, orientation, compress: true });
      this.pdf.setProperties({ title: this.title, creator: "Spectra" });
    }
    const pdf = this.pdf;
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, format[0], format[1], undefined, "FAST");
    canvas.width = 0;
    pdf.setFont("helvetica", "normal");
    for (const word of wordsOn(page.element)) {
      // The unseen words are written in a font of Western letters; others would be found as nonsense.
      if (!/^[\u0020-\u007e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]+$/.test(word.text)) continue;
      const size = word.height * PT * 0.8;
      pdf.setFontSize(size);
      const wide = pdf.getTextWidth(word.text);
      if (wide > 0) pdf.text(`${word.text} `, word.x * PT, (word.y + word.height * 0.8) * PT, { renderingMode: "invisible", horizontalScale: (word.width * PT) / wide });
    }
    for (const link of linksOn(page.element)) pdf.link(link.x * PT, link.y * PT, link.width * PT, link.height * PT, { url: link.href });
  }

  /** The start of a work, by name in the PDF's own list of contents. */
  mark(title: string) {
    this.pdf?.outline.add(null, title, { pageNumber: this.pdf.getNumberOfPages() });
  }

  get pages() {
    return this.pdf?.getNumberOfPages() ?? 0;
  }

  blob() {
    if (!this.pdf) throw new Error("There was nothing to put in the PDF.");
    return this.pdf.output("blob");
  }
}

/** A page as a PNG; `ground` null leaves what isn't drawn on see-through. */
export async function pagePng(page: PaperPage, scale = SHARPNESS, ground: string | null = PAPER): Promise<Uint8Array> {
  const canvas = await pageCanvas(page, scale, ground);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The picture is too large for this browser to make. Export a PDF instead.");
  return new Uint8Array(await blob.arrayBuffer());
}
