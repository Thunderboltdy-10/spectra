"use client";

import type { Editor } from "@tiptap/core";
import { useLayoutEffect, useRef, type RefObject } from "react";

/*
 * The reader's place in a document, kept when its editor is built again: the
 * live room arriving, or the rest of a long document taking over from its first
 * screens. The page empties for a moment then, which put them back at the top.
 *
 * The place is a block and how far it sits from the top of the view, never a
 * number of pixels scrolled: blocks not seen yet have only a guessed height.
 */

type Place = { block: number; offset: number };

export function scrollerOf(element: HTMLElement): HTMLElement | null {
  let scroller = element.parentElement;
  while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  return scroller;
}

/** The document's own blocks: the gaps between sheets come and go with the layout. */
const blocksOf = (prose: HTMLElement) => [...prose.children].filter((child) => !child.classList.contains("page-flow-gap"));

/** The first block whose foot is in view; found by halves, so a long document is not measured whole. */
export function placeIn(prose: HTMLElement, viewTop: number): Place | null {
  const blocks = blocksOf(prose);
  let low = 0;
  let high = blocks.length - 1;
  if (high < 0) return null;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (blocks[middle]!.getBoundingClientRect().bottom > viewTop) high = middle;
    else low = middle + 1;
  }
  return { block: low, offset: blocks[low]!.getBoundingClientRect().top - viewTop };
}

/** Keeps the reader at the same words when the editor they are reading is replaced. */
export function useKeptPlace(editor: Editor | null, desk: RefObject<HTMLElement | null>) {
  const place = useRef<Place | null>(null);
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    let stop: (() => void) | undefined;
    const start = () => {
      if (editor.isDestroyed || !desk.current) return;
      const prose = editor.view.dom as HTMLElement;
      const scroller = scrollerOf(prose);
      if (!scroller) return;
      const kept = place.current;
      const block = kept && blocksOf(prose)[kept.block];
      if (kept && block) scroller.scrollTop += block.getBoundingClientRect().top - scroller.getBoundingClientRect().top - kept.offset;
      let resting: ReturnType<typeof setTimeout> | undefined;
      const note = () => {
        // The page being emptied scrolls too; that is not the reader moving.
        if (!prose.isConnected || editor.isDestroyed) return;
        place.current = scroller.scrollTop > 1 ? placeIn(prose, scroller.getBoundingClientRect().top) : null;
      };
      // Read when the page comes to rest, not on every frame of the scroll.
      const moved = () => {
        clearTimeout(resting);
        resting = setTimeout(note, 80);
      };
      scroller.addEventListener("scroll", moved, { passive: true });
      stop = () => {
        clearTimeout(resting);
        scroller.removeEventListener("scroll", moved);
      };
    };
    if (editor.isInitialized) start();
    else editor.once("create", start);
    return () => {
      editor.off("create", start);
      stop?.();
    };
  }, [desk, editor]);
}
