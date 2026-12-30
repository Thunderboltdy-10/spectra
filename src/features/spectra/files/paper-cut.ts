/*
 * Drawn work cut into pages. Each page is an element of its own with exactly
 * what stands on it, so a long work costs what each of its pages costs, and a
 * PDF, a print and a picture are made from the same pages.
 */

export type PaperPage = { element: HTMLElement; width: number; height: number };

function pageElement(width: number, height: number) {
  const page = document.createElement("div");
  page.className = "paper-page";
  page.dataset.paperPage = "";
  page.style.width = `${width}px`;
  page.style.height = `${height}px`;
  return page;
}

/** An element without what is in it. */
const shell = (element: HTMLElement) => element.cloneNode(false) as HTMLElement;

/** How far down a block reaches, a picture floated beside it included. */
function reach(block: HTMLElement) {
  let bottom = block.getBoundingClientRect().bottom;
  for (const float of block.querySelectorAll("img[data-wrap], [data-float]")) bottom = Math.max(bottom, float.getBoundingClientRect().bottom);
  return bottom;
}

/** A document laid out on `count` sheets, one under the other, as pages. */
export function cutSheets(studio: HTMLElement, into: HTMLElement, count: number, width: number, height: number): PaperPage[] {
  const surface = studio.querySelector<HTMLElement>(".ProseMirror");
  const paper = studio.querySelector<HTMLElement>(".document-page");
  if (!surface || !paper) return [];
  const top = surface.getBoundingClientRect().top;
  const blocks = [...surface.children].map((child) => {
    const element = child as HTMLElement;
    return { element, top: element.getBoundingClientRect().top - top, bottom: reach(element) - top };
  });
  const line: HTMLElement[] = [];
  for (let node = surface.parentElement; node && node !== studio.parentElement; node = node.parentElement) line.unshift(node);
  const margins = getComputedStyle(surface);
  const head = parseFloat(margins.paddingTop) || 0, foot = parseFloat(margins.paddingBottom) || 0;
  const styles = [...studio.querySelectorAll("style")];
  const heads = [...paper.querySelectorAll<HTMLElement>(".document-page-chrome-sheet")];
  const pages: PaperPage[] = [];
  for (let sheet = 0; sheet < count; sheet += 1) {
    const from = sheet * height, to = from + height;
    let first = blocks.findIndex((block) => block.bottom > from + 0.5 && block.top < to - 0.5);
    let last = first;
    if (first >= 0) {
      for (let at = first; at < blocks.length && blocks[at]!.top < to - 0.5; at += 1) last = at;
      // What is floated from further up still makes room for itself beside the first lines here.
      for (let at = first - 1; at >= 0; at -= 1) if (blocks[at]!.bottom > blocks[first]!.top + 0.5) first = at;
    }
    const page = pageElement(width, height);
    let inner: HTMLElement = page;
    for (const level of line) {
      const copy = shell(level);
      if (level === paper) {
        copy.style.setProperty("--doc-pages", "1");
        const chromeHere = heads[sheet];
        if (chromeHere) {
          const chrome = document.createElement("div");
          chrome.className = "document-page-chrome";
          const own = chromeHere.cloneNode(true) as HTMLElement;
          own.style.setProperty("--sheet", "0");
          chrome.append(own);
          copy.append(chrome);
        }
      }
      if (level.classList.contains("document-desk")) copy.append(...styles.map((style) => style.cloneNode(true)));
      inner.append(copy);
      inner = copy;
    }
    const words = shell(surface);
    words.removeAttribute("contenteditable");
    words.style.position = "absolute";
    words.style.top = "0px";
    words.style.left = "0px";
    words.style.width = `${width}px`;
    if (first >= 0) {
      words.append(...blocks.slice(first, last + 1).map((block) => {
        const copy = block.element.cloneNode(true) as HTMLElement;
        // A callout, a quote or a table that runs over ends at the margin and goes on under the next one: its colour stays off the edge of the sheet.
        const above = Math.max(0, from + head - block.top), below = Math.max(0, block.bottom - (to - foot));
        if ((above || below) && block.element.querySelector(".page-flow-gap")) copy.style.clipPath = `inset(${block.top < from ? above : 0}px -40px ${block.bottom > to ? below : 0}px -40px)`;
        return copy;
      }));
    }
    words.querySelectorAll("[contenteditable]").forEach((node) => node.removeAttribute("contenteditable"));
    words.querySelectorAll(".ProseMirror-gapcursor, .ProseMirror-separator, .ProseMirror-trailingBreak").forEach((node) => node.remove());
    inner.append(words);
    into.append(page);
    if (first >= 0) {
      // Set to where it stood: the first block alone has no neighbour above to lean on.
      const stands = (words.firstElementChild as HTMLElement).getBoundingClientRect().top - page.getBoundingClientRect().top;
      words.style.top = `${blocks[first]!.top - from - stands}px`;
    }
    pages.push({ element: page, width, height });
  }
  return pages;
}

/** Things that stand one after another (cards, questions, lines of code) as pages, none of them cut. */
export function flowPages(list: HTMLElement, into: HTMLElement, size: { width: number; height: number; margin: number }): PaperPage[] {
  const room = size.height - size.margin * 2;
  const items = [...list.querySelectorAll<HTMLElement>("[data-paper-item]")].filter((item) => !item.parentElement?.closest("[data-paper-item]"));
  const pages: PaperPage[] = [];
  let body: HTMLElement | null = null;
  let start = 0;
  /** Nothing on this page yet but headings of what comes next. */
  let headed = true;
  const open = () => {
    const page = pageElement(size.width, size.height);
    page.style.padding = `${size.margin}px`;
    body = shell(list);
    page.append(body);
    into.append(page);
    pages.push({ element: page, width: size.width, height: size.height });
  };
  const box = (item: HTMLElement) => item.getBoundingClientRect();
  items.forEach((item, index) => {
    const { top, bottom } = box(item);
    // A heading stays with what it is the heading of.
    let end = bottom;
    for (let at = index; items[at]?.hasAttribute("data-keep") && items[at + 1]; at += 1) end = box(items[at + 1]!).bottom;
    if (!body || item.hasAttribute("data-new-page") || (top > start && !headed && end - start > room)) { open(); start = top; headed = true; }
    const copy = item.cloneNode(true) as HTMLElement;
    // Taller than what its heading leaves of a page: drawn smaller, so nothing of it is cut off.
    const left = room - (top - start);
    if (bottom - top > left) copy.style.zoom = String(left / (bottom - top));
    headed &&= item.hasAttribute("data-keep");
    body!.append(copy);
  });
  if (!pages.length) open();
  return pages;
}
