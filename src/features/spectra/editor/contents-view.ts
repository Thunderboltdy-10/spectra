import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import type { NodeView } from "@tiptap/pm/view";
import { isLocalCollaborativeDocumentChange } from "./collaboration-change";
import { pagesOfBlocks } from "./page-flow";
import { documentHeadings, isOwnContents, isTocField, wordTocField, type ListedHeading } from "./word-fields";

/*
 * A contents page as the document stands: its headings and the pages they are
 * on, kept up as either changes, each a way to its place. The list the file
 * carries follows whoever is writing, so a preview of the file reads the same;
 * Word lays its own out when it opens.
 */

/** How long the writing rests before the pages are counted again on a view that has none. */
const COUNT_AFTER_MS = 1_200;

const views = new WeakMap<Editor, Set<{ count: () => void }>>();

/** Brings the page numbers of every contents page up to date now, before the document is printed. */
export function countContentsPages(editor: Editor) {
  views.get(editor)?.forEach((view) => view.count());
}

export function contentsView(editor: Editor, getPos: () => number | undefined): NodeView {
  const dom = document.createElement("span");
  dom.className = "document-contents";
  dom.setAttribute("data-word-field", "");
  dom.setAttribute("role", "navigation");
  dom.setAttribute("aria-label", "Contents");
  dom.contentEditable = "false";
  let listed: ListedHeading[] = [];
  let drawn = "";
  let pages: Array<number | null> = [];
  let timer = 0;
  let frame = 0;
  /** What was counted last: the same headings on a page as tall have the same numbers. */
  let counted = "";
  /** This person changed the document since the file's list was last brought up to date. */
  let wrote = false;

  const read = () => {
    // Word lists three levels of heading.
    listed = documentHeadings(editor.state.doc, getPos() ?? 0).filter((heading) => heading.level <= 3);
  };
  /**
   * The file's own list, brought up to what the page shows. Only the person
   * writing does it, or whoever can when it has no pages yet, so two people
   * with different screens never correct each other.
   */
  const keepInFile = () => {
    const pos = getPos();
    const node = pos === undefined ? null : editor.state.doc.nodeAt(pos);
    const native = node?.attrs.native as unknown;
    if (pos === undefined || !editor.isEditable || editor.view.composing || !isOwnContents(native)) return;
    if (!listed.length || listed.some((_, index) => !pages[index])) return;
    if (!wrote && /\t\d+(?:\n|$)/u.test(native.text)) return;
    wrote = false;
    const next = wordTocField(listed.map((heading, index) => ({ ...heading, page: pages[index] })), native.fieldId);
    if (next.text !== native.text)
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node!.attrs, native: next }).setMeta("addToHistory", false));
  };
  const draw = () => {
    const least = Math.min(...listed.map((heading) => heading.level));
    const rows = listed.map((heading, index) => ({ title: heading.title, depth: Math.min(4, heading.level - least), page: pages[index] ?? null }));
    const key = JSON.stringify(rows);
    if (key === drawn) return;
    drawn = key;
    dom.replaceChildren(...(rows.length ? rows.map((row, index) => {
      const line = document.createElement("span");
      line.className = "document-contents-row";
      line.dataset.row = String(index);
      line.style.setProperty("--depth", String(row.depth));
      const title = document.createElement("span");
      title.className = "document-contents-title";
      title.textContent = row.title;
      const page = document.createElement("span");
      page.className = "document-contents-page";
      page.textContent = row.page === null ? "" : String(row.page);
      line.append(title, page);
      return line;
    }) : [Object.assign(document.createElement("span"), { className: "document-contents-empty", textContent: "Headings you add are listed here." })]));
  };
  const count = () => {
    window.clearTimeout(timer);
    if (editor.isDestroyed || !dom.isConnected) return;
    read();
    pages = pagesOfBlocks(editor.view, listed.map((heading) => heading.pos));
    counted = shape();
    draw();
    keepInFile();
  };
  const shape = () => `${(editor.view.dom as HTMLElement).offsetHeight}|${(editor.view.dom as HTMLElement).offsetWidth}|${listed.map((heading) => `${heading.level}${heading.title}`).join("|")}`;
  const onPage = () => dom.closest<HTMLElement>("[data-layout]")?.dataset.layout === "page";
  const later = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (editor.isDestroyed) return;
      const run = () => { if (!editor.isDestroyed && (shape() !== counted || pages.length !== listed.length)) count(); };
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(run, { timeout: 1_000 });
      else run();
    }, COUNT_AFTER_MS);
  };
  const changed = ({ transaction }: { transaction: Transaction }) => {
    if (transaction.docChanged) {
      if (isLocalCollaborativeDocumentChange(transaction)) wrote = true;
      read();
      if (pages.length !== listed.length) pages = [];
      draw();
      later();
    } else if (onPage()) {
      // The words were carried on to their sheets: the numbers follow at once.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(count);
    }
  };

  read();
  draw();
  frame = requestAnimationFrame(count);
  void document.fonts?.ready.then(() => { if (!editor.isDestroyed) later(); });
  editor.on("transaction", changed);
  const own = { count };
  views.set(editor, (views.get(editor) ?? new Set()).add(own));

  dom.addEventListener("click", (event) => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-row]") : null;
    const heading = row && listed[Number(row.dataset.row)];
    const place = heading && editor.view.nodeDOM(heading.pos);
    if (!(place instanceof HTMLElement)) return;
    event.preventDefault();
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    place.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  });

  return {
    dom,
    update: (node) => node.type.name === "wordField" && isTocField((node.attrs.native as { instruction?: unknown } | null)?.instruction),
    selectNode: () => dom.classList.add("ProseMirror-selectednode"),
    deselectNode: () => dom.classList.remove("ProseMirror-selectednode"),
    ignoreMutation: () => true,
    destroy() {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      editor.off("transaction", changed);
      views.get(editor)?.delete(own);
    },
  };
}
