import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { crossReferenceAnchor, internalAnchor, isCrossReferenceAnchor } from "../lenses/word-bookmarks";

/*
 * Links that lead somewhere in their own document: a cross-reference Spectra
 * made, or a row of the contents Word laid out.
 */

/** A row of contents as Word writes it: its words, a tab, the page. */
export const CONTENTS_ROW = /^(.*\S)\s*\t\s*(\d{1,5}|[ivxlc]{1,8})\s*$/iu;

const plain = (text: string) => text.replace(/\s+/gu, " ").trim().toLocaleLowerCase();
const unnumbered = (text: string) => text.replace(/^(?:[\divxlc]+[.)]?)(?:[\d.]*)\s+(?=\p{L})/iu, "");

/** Where a link inside the document leads: the block it names, or the heading with its words. */
export function placeInDocument(doc: ProseMirrorNode, href: string, words: string): number | null {
  const name = internalAnchor(href);
  if (!name) return null;
  const title = plain(CONTENTS_ROW.exec(words)?.[1] ?? words);
  let found: number | null = null;
  let near: number | null = null;
  doc.descendants((node, pos) => {
    if (found !== null) return false;
    if (isCrossReferenceAnchor(name)) {
      if (typeof node.attrs.blockId === "string" && crossReferenceAnchor(node.attrs.blockId) === name) found = pos;
    } else if (node.type.name === "heading") {
      const heading = plain(node.textContent);
      if (heading && heading === title) found = pos;
      else if (heading && near === null && unnumbered(heading) === unnumbered(title)) near = pos;
    }
    return !node.isTextblock;
  });
  return found ?? near;
}

/** Brings a block to the top of the view. */
export function showPlace(view: EditorView, pos: number) {
  const place = view.nodeDOM(pos);
  if (!(place instanceof HTMLElement)) return false;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  place.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
  return true;
}
