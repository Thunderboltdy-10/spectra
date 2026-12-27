import type { Editor } from "@tiptap/core";
import { DOMParser, DOMSerializer } from "@tiptap/pm/model";

/*
 * One document on two pages. Whatever changes on one is put on the other in
 * the same frame: only the part that differs is touched, so nothing on it
 * moves that did not change.
 */

/** Makes Spectra's page say what `page` does. */
export function toEditor(editor: Editor, page: HTMLElement) {
  const next = DOMParser.fromSchema(editor.schema).parse(page, { preserveWhitespace: "full" }).content;
  const { doc, tr } = editor.state;
  const from = doc.content.findDiffStart(next);
  const ends = doc.content.findDiffEnd(next);
  if (from === null || !ends) return;
  const twice = Math.max(0, from - Math.min(ends.a, ends.b));
  const slice = editor.schema.topNodeType.create(null, next).slice(from, ends.b + twice);
  editor.view.dispatch(tr.replace(from, ends.a + twice, slice).setMeta("addToHistory", false));
}

/** Makes `page` say what Spectra's page does. */
export function fromEditor(editor: Editor, page: HTMLElement) {
  const next = document.createElement("div");
  next.append(DOMSerializer.fromSchema(editor.schema).serializeFragment(editor.state.doc.content));
  copy(next, page);
}

/** Puts the lines of `from` on `to`, leaving alone the ones that are the same. */
export function copy(from: HTMLElement, to: HTMLElement) {
  const lines = [...from.children];
  lines.forEach((line, index) => {
    const there = to.children[index];
    if (!there) to.append(line.cloneNode(true));
    else if (there.outerHTML !== line.outerHTML) there.replaceWith(line.cloneNode(true));
  });
  while (to.children.length > lines.length) to.lastElementChild!.remove();
}

/** A place on a page: its line, and how many letters into it. */
export type Place = { line: number; at: number };

export function placeRect(page: HTMLElement | null | undefined, { line, at }: Place): { left: number; top: number; height: number } | null {
  const node = page?.children[line];
  if (!node) return null;
  const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let left = at;
  let last: Text | null = null;
  for (let text = words.nextNode() as Text | null; text; text = words.nextNode() as Text | null) {
    last = text;
    if (left <= text.length) break;
    left -= text.length;
  }
  const range = document.createRange();
  if (!last) range.selectNodeContents(node);
  else range.setStart(last, Math.min(left, last.length));
  const box = (last ? [...range.getClientRects()].at(-1) : null) ?? range.getBoundingClientRect();
  const own = box.height ? box : node.getBoundingClientRect();
  return { left: own.left, top: own.top, height: own.height };
}

/** Where the caret is on Word's page. */
export function placeIn(page: HTMLElement): Place | null {
  const chosen = window.getSelection();
  if (!chosen?.focusNode || !page.contains(chosen.focusNode)) return null;
  const line = [...page.children].findIndex((each) => each.contains(chosen.focusNode));
  if (line < 0) return null;
  const range = document.createRange();
  range.selectNodeContents(page.children[line]!);
  range.setEnd(chosen.focusNode, chosen.focusOffset);
  return { line, at: range.toString().length };
}

/** Where it is on Spectra's. */
export function placeOf(editor: Editor): Place {
  const { $head } = editor.state.selection;
  return { line: $head.index(0), at: $head.parentOffset };
}

/** Brings a line into sight by moving only the page it is on, never the page around that. */
export function keep(page: HTMLElement | null | undefined, { line }: Place) {
  const node = page?.children[line];
  let room = page?.parentElement;
  while (room && !room.classList.contains("dk-window") && (room.scrollHeight <= room.clientHeight + 1 || !/auto|scroll|hidden/.test(getComputedStyle(room).overflowY))) room = room.parentElement;
  if (!node || !room || room.classList.contains("dk-window")) return;
  const box = room.getBoundingClientRect();
  const at = node.getBoundingClientRect();
  const over = Math.max(0, at.bottom + 10 - box.bottom) || Math.min(0, at.top - 10 - box.top);
  if (over) room.scrollTop += over / (box.height / room.offsetHeight || 1);
}
