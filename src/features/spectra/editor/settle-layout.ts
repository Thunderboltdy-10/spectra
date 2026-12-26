"use client";

import type { Editor } from "@tiptap/core";
import { useEffect, type RefObject } from "react";

/*
 * A long document opens with only what is on screen laid out (the
 * `content-visibility` rule in spectra-document-desk.css). Left at that, every
 * block is laid out for the first time as it scrolls into view, at a guessed
 * height, so the page jumps and fills in under the reader. Instead the rest is
 * laid out right after opening, a few blocks at a time while the browser is
 * idle, from the top down; once all of it has been, nothing waits for a scroll.
 *
 * The progress is a stylesheet, never a change to the editor's own elements:
 * the editor watches those.
 */

const BLOCKS = ["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "blockquote", "pre", ".tableWrapper"];
const FIRST_STEP = 24;
const STEP = 48;
/** Longer than this, blocks out of view stay unpainted, at the exact size they were measured. */
const KEEP_ALL = 1_500;
/** Shorter than this, a change of width is cheap enough to lay out whole, every frame. */
const CHEAP = 120;
const RESIZE_QUIET_MS = 180;

let sequence = 0;

export function useSettledLayout(editor: Editor | null, root: RefObject<HTMLElement | null>, enabled: boolean) {
  useEffect(() => {
    const host = root.current;
    if (!editor || editor.isDestroyed || !host || !enabled) return;
    const prose = editor.view.dom as HTMLElement;
    const id = `settle-${(sequence += 1)}`;
    const sheet = document.createElement("style");
    document.head.append(sheet);
    host.dataset.settle = id;
    let laidOut = 0;
    let total = 0;
    let cancel: (() => void) | undefined;

    const idle = (run: () => void) => {
      if (typeof window.requestIdleCallback === "function") {
        const handle = window.requestIdleCallback(run, { timeout: 300 });
        cancel = () => window.cancelIdleCallback(handle);
      } else {
        const handle = window.setTimeout(run, 32);
        cancel = () => window.clearTimeout(handle);
      }
    };
    const step = () => {
      const from = laidOut + 1;
      laidOut += laidOut ? STEP : FIRST_STEP;
      total = prose.childElementCount;
      if (from <= total) {
        // Named by their tags: a rule for "any child" would restyle the whole app at every step. Each step adds
        // a rule for its own blocks alone: one that grew would restyle everything already laid out, every time.
        const range = `:nth-child(n + ${from}):nth-child(-n + ${laidOut})`;
        const rules = sheet.sheet;
        rules?.insertRule(`${BLOCKS.map((tag) => `[data-settle="${id}"] .ProseMirror > ${tag}${range}`).join(",")} { content-visibility: visible !important; }`, rules.cssRules.length);
        idle(step);
        return;
      }
      if (total <= KEEP_ALL) host.dataset.settled = "true";
      sheet.textContent = "";
    };
    const start = () => {
      cancel?.();
      laidOut = 0;
      sheet.textContent = "";
      idle(step);
    };
    start();

    // Opening a side panel or going full screen animates the width: a long
    // document lays out only what is seen until that ends, then the rest again.
    let width = prose.clientWidth;
    let quiet: number | undefined;
    const observer = new ResizeObserver(() => {
      const next = prose.clientWidth;
      if (next === width) return;
      width = next;
      if (prose.childElementCount <= CHEAP) return;
      delete host.dataset.settled;
      sheet.textContent = "";
      cancel?.();
      window.clearTimeout(quiet);
      quiet = window.setTimeout(start, RESIZE_QUIET_MS);
    });
    observer.observe(prose);

    // A shared document's words can arrive after the editor opens: they settle the same way.
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged || prose.childElementCount < total + CHEAP) return;
      delete host.dataset.settled;
      start();
    };
    editor.on("transaction", onTransaction);

    return () => {
      editor.off("transaction", onTransaction);
      observer.disconnect();
      window.clearTimeout(quiet);
      cancel?.();
      sheet.remove();
      delete host.dataset.settle;
      delete host.dataset.settled;
    };
  }, [editor, enabled, root]);
}
