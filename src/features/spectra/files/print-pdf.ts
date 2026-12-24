/*
 * A work printed as it reads in Spectra: its own fonts, maths, diagrams,
 * pictures and page size, with text that stays text. The rendered work is
 * copied into a frame of its own with the page's styles, so nothing else of
 * the app is on the paper, and the browser's printer makes the PDF; "Save as
 * PDF" asks where to keep it and under what name.
 */

import type { PageChromeTemplates } from "../components/document-page-chrome";

/** How long fonts and pictures may take before the page is printed as it is. */
const SETTLE_MS = 8_000;

function escapeHtml(value: string) {
  return value.replace(/[&<>"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[character]!);
}

/** The styles the page reads with, linked and inline, in order. */
function pageStyles() {
  return [...window.document.querySelectorAll<HTMLElement>('link[rel="stylesheet"], style')].map((node) => node.outerHTML).join("");
}

/** The root's line down to `inner`, each level copied without its children, with `inner` copied whole. */
function copyLine(root: HTMLElement, inner: HTMLElement) {
  const line: HTMLElement[] = [];
  for (let node: HTMLElement | null = inner.parentElement; node && node !== root; node = node.parentElement) line.unshift(node);
  if (!root.contains(inner)) throw new Error("The work is not on the page.");
  const shell = (node: HTMLElement) => {
    const copy = node.cloneNode(false) as HTMLElement;
    // The desk behind the paper stays on screen; on paper it would show as hairlines between pages.
    copy.style.setProperty("background", "none", "important");
    return copy;
  };
  const top = shell(root);
  let parent = top;
  for (const level of line) {
    const copy = shell(level);
    parent.appendChild(copy);
    parent = copy;
  }
  const body = inner.cloneNode(true) as HTMLElement;
  // Visuals drawn in frames are sized to the screen's width; on paper they keep their shape instead.
  const shown = [...inner.querySelectorAll("iframe")];
  body.querySelectorAll("iframe").forEach((frame, index) => {
    const box = shown[index]?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    frame.style.width = "100%";
    frame.style.height = "auto";
    frame.style.aspectRatio = `${Math.round(box.width)} / ${Math.round(box.height)}`;
  });
  body.removeAttribute("contenteditable");
  body.querySelectorAll("[contenteditable]").forEach((node) => node.removeAttribute("contenteditable"));
  // What only helps editing: handles, cursors, widgets.
  body.querySelectorAll(".ProseMirror-gapcursor, .ProseMirror-separator, .ProseMirror-trailingBreak, .drag-handle").forEach((node) => node.remove());
  // A heading row stands again at the top of each page its table runs on to.
  body.querySelectorAll("table").forEach((table) => {
    const first = table.tBodies[0]?.rows[0];
    if (table.tHead || !first || table.rows.length < 2 || [...first.cells].some((cell) => cell.tagName !== "TH" || cell.rowSpan > 1)) return;
    table.createTHead().appendChild(first);
  });
  parent.appendChild(body);
  return top;
}

/** Words for a margin box: its page fields are the printer's own counters. */
function marginWords(lines: string[]) {
  const quoted = (text: string) => `"${text.replace(/[\\"]/g, "\\$&").replace(/</g, "\\3c ")}"`;
  return lines.map((line) => line.split(/(\{(?:PAGE|NUMPAGES|SECTIONPAGES)\})/u).filter(Boolean)
    .map((part) => part === "{PAGE}" ? "counter(page)" : /^\{[A-Z]+\}$/u.test(part) ? "counter(pages)" : quoted(part)).join(" ") || '""').join(' "\\a" ');
}

/**
 * The running head and foot in the page's margins, as the page view draws them:
 * each line on its left, centre and right stops, the first and even pages with
 * their own where the document has them.
 */
export function runningHeads(templates: PageChromeTemplates, look: { header: string; footer: string; font: string }) {
  const boxes = (template: string | undefined, edge: "top" | "bottom") => {
    if (template === undefined) return "";
    const lines = template.split("\n").map((line) => line.split("\t"));
    return (["left", "center", "right"] as const).map((side, index) => {
      const words = lines.map((stops) => index < 2 ? stops[index] ?? "" : stops.slice(2).join(" "));
      return `@${edge}-${side} { content: ${words.some(Boolean) ? marginWords(words) : "none"}; font: 10pt/1.2 ${look.font}; white-space: pre-wrap; text-align: ${side}; vertical-align: ${edge}; padding-${edge}: ${edge === "top" ? look.header : look.footer}; }`;
    }).join(" ");
  };
  const page = (name: string, header: string | undefined, footer: string | undefined) => {
    const inside = boxes(header, "top") + boxes(footer, "bottom");
    return inside ? `@page ${name} { ${inside} }\n` : "";
  };
  return page("", templates.header, templates.footer) + page(":left", templates.evenHeader, templates.evenFooter) + page(":first", templates.firstHeader, templates.firstFooter);
}

async function settled(frame: Document) {
  const pictures = [...frame.images].map((image) => (image.complete ? Promise.resolve() : image.decode().catch(() => undefined)));
  await Promise.race([
    Promise.all([frame.fonts?.ready, ...pictures]),
    new Promise((resolve) => window.setTimeout(resolve, SETTLE_MS)),
  ]);
}

export type PrintPage = { width: string; height: string; margin: string };

/**
 * Prints `inner` (the rendered work) inside `root` (the studio that styles it)
 * on pages of `page`, named `title`. Resolves once the print dialog is closed.
 */
export async function printAsPdf({ root, inner, title, page, extraCss = "" }: { root: HTMLElement; inner: HTMLElement; title: string; page: PrintPage; extraCss?: string }) {
  const frame = window.document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  const html = window.document.documentElement;
  // The page's fonts are named by the classes on <html>; paper is always light.
  const attributes = [...html.attributes]
    .filter((attribute) => attribute.name !== "style" && attribute.name !== "data-spectra-dark")
    .map((attribute) => `${attribute.name}="${escapeHtml(attribute.value)}"`)
    .join(" ");
  frame.srcdoc = `<!doctype html><html ${attributes} data-spectra-dark="false"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><base href="${escapeHtml(window.location.href)}">${pageStyles()}<style>
@page { size: ${page.width} ${page.height}; margin: ${page.margin}; }
html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; height: auto !important; overflow: visible !important; }
/* The body borrows the app's class names for their type rules; an id's weight keeps their colour and padding off the paper. */
body:not(#paper) { padding: 0 !important; background: #fff !important; }
body > * { height: auto !important; min-height: 0 !important; overflow: visible !important; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
${extraCss}
</style></head><body></body></html>`;
  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  window.document.body.appendChild(frame);
  const previousTitle = window.document.title;
  try {
    await loaded;
    const target = frame.contentDocument;
    const view = frame.contentWindow;
    if (!target || !view) throw new Error("The page could not be prepared for printing.");
    // The app's own type rules hang off named wrappers above the studio; their names come along, their layout does not.
    for (let node = root.parentElement; node && node !== window.document.body; node = node.parentElement)
      node.classList.forEach((name) => { if (name.startsWith("spectra-")) target.body.classList.add(name); });
    target.body.appendChild(target.importNode(copyLine(root, inner), true));
    await settled(target);
    // Some browsers name the PDF after the page that asked, not the frame.
    window.document.title = title;
    view.focus();
    view.print();
  } finally {
    window.document.title = previousTitle;
    // Printing can return before the dialog is done reading the frame.
    window.setTimeout(() => frame.remove(), 60_000);
  }
}
