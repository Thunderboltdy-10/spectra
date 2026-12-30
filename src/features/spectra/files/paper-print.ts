import type { PaperPage } from "./paper-cut";

/*
 * Drawn pages (files/paper.tsx) sent to the printer: copied into a frame of
 * their own, each on a sheet of its own size, with words that stay words.
 */

/** How long fonts and pictures may take before the pages are printed as they are. */
const SETTLE_MS = 12_000;

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);

/** The page's own fonts are named by classes on <html>. Paper is always light, whatever the screen is. */
function rootAttributes() {
  return [...document.documentElement.attributes].flatMap(({ name, value }) => {
    if (name === "style" || name === "data-spectra-dark") return [];
    return [`${name}="${escapeHtml(name === "class" ? value.split(/\s+/).filter((word) => word !== "dark").join(" ") : value)}"`];
  }).join(" ");
}

async function settled(target: Document) {
  // A style sheet still on its way would let the pages print bare.
  const sheets = [...target.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((link) => (link.sheet ? undefined : new Promise((resolve) => { link.onload = link.onerror = resolve; })));
  const pictures = [...target.images].map((image) => (image.complete ? undefined : image.decode().catch(() => undefined)));
  await Promise.race([Promise.all([target.fonts?.ready, ...sheets, ...pictures]), new Promise((resolve) => window.setTimeout(resolve, SETTLE_MS))]);
}

/** These pages are laid out already: the app's rules for printing its own screen would move things on them. */
function withoutPrintRules(rules: CSSRuleList) {
  for (const rule of [...rules]) {
    const media = (rule as Partial<CSSMediaRule>).media;
    if (media && /\bprint\b/.test(media.mediaText)) media.mediaText = "not all";
    else if ("cssRules" in rule) withoutPrintRules(rule.cssRules as CSSRuleList);
  }
}

export class PaperPrint {
  private readonly sheets: Array<{ html: HTMLElement; size: string }> = [];

  /** Keeps a copy of a page: the one drawn is put away again. */
  page({ element, width, height }: PaperPage) {
    const holder = document.createElement("div");
    // Its colours are set on the host the page was drawn in (files/paper-light.ts).
    const host = element.closest<HTMLElement>(".spectra-paper");
    if (host) holder.style.cssText = host.style.cssText;
    const copy = element.cloneNode(true) as HTMLElement;
    // What a copy of an element doesn't hold: a drawn canvas is a picture, a ticked box says so.
    const canvases = [...element.querySelectorAll("canvas")], boxes = [...element.querySelectorAll<HTMLInputElement>("input[type=checkbox], input[type=radio]")];
    copy.querySelectorAll("canvas").forEach((canvas, index) => {
      const picture = document.createElement("img");
      picture.src = canvases[index]!.toDataURL("image/png");
      picture.className = canvas.className;
      picture.style.cssText = canvas.style.cssText;
      picture.width = canvases[index]!.clientWidth || canvas.width;
      canvas.replaceWith(picture);
    });
    copy.querySelectorAll("input[type=checkbox], input[type=radio]").forEach((box, index) => box.toggleAttribute("checked", boxes[index]!.checked));
    copy.style.width = `${width}px`;
    copy.style.height = `${height}px`;
    holder.append(copy);
    this.sheets.push({ html: holder, size: `${width}px ${height}px` });
  }

  get pages() {
    return this.sheets.length;
  }

  /** Opens the browser's print window, named `title`. Resolves once it is closed. */
  async print(title: string) {
    if (!this.sheets.length) throw new Error("There was nothing to print.");
    const sizes = [...new Set(this.sheets.map((sheet) => sheet.size))];
    const styles = [...document.querySelectorAll<HTMLElement>('link[rel="stylesheet"], style')].map((node) => node.outerHTML).join("");
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
    // A page rule of the app has no name; those here have one for each size, so they win.
    frame.srcdoc = `<!doctype html><html ${rootAttributes()}><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><base href="${escapeHtml(window.location.href)}">${styles}<style data-own>
${sizes.map((size, index) => `@page sheet${index} { size: ${size}; margin: 0; }\n.print-sheet[data-size="${index}"] { page: sheet${index}; }`).join("\n")}
@page { size: ${sizes[0]}; margin: 0; }
html, body, body:not(#paper) { width: auto !important; min-width: 0 !important; height: auto !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; background: white !important; }
.print-sheet { break-after: page; }
.print-sheet:last-child { break-after: auto; }
.print-sheet > .paper-page { overflow: hidden !important; break-inside: avoid; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
</style></head><body></body></html>`;
    const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
    document.body.append(frame);
    const before = document.title;
    try {
      await loaded;
      const target = frame.contentDocument, view = frame.contentWindow;
      if (!target || !view) throw new Error("The pages couldn't be prepared for the printer. Export a PDF and print that.");
      for (const { html, size } of this.sheets) {
        const sheet = target.importNode(html, true);
        sheet.className = "print-sheet";
        sheet.dataset.size = String(sizes.indexOf(size));
        target.body.append(sheet);
      }
      await settled(target);
      for (const sheet of target.styleSheets) if (!(sheet.ownerNode as HTMLElement | null)?.hasAttribute("data-own")) withoutPrintRules(sheet.cssRules);
      // Some browsers name the PDF after the page that asked, not the frame.
      document.title = title;
      view.focus();
      view.print();
    } finally {
      document.title = before;
      // Printing can return before the window is done reading the frame.
      window.setTimeout(() => frame.remove(), 60_000);
    }
  }
}
