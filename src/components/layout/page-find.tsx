"use client";

import { Icon } from "@/components/icons";
import { IconButton } from "@/components/ui/icon-button";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

/*
 * Find on this page (Ctrl+F / ⌘F), on every page (08, "Search"). It looks
 * through the text the page shows and marks matches with the CSS highlight
 * API, so the page itself is never rewritten. A place with its own find (the
 * document editor, a PDF) handles the keys first and this stays out of its
 * way. Pressed again, it selects the term; reopened, it starts with the last
 * term selected, so typing replaces it and Enter repeats it.
 */

const ALL = "spectra-find";
const CURRENT = "spectra-find-current";
const MAX_MATCHES = 500;
/** Places that answer Ctrl+F themselves. */
const OWN_FIND = "[data-own-find], .ProseMirror, [contenteditable='true'], .cm-editor";

type HighlightRegistry = { set: (name: string, value: unknown) => void; delete: (name: string) => void };
type HighlightConstructor = new (...ranges: Range[]) => unknown;

function registry(): { highlights: HighlightRegistry; Highlight: HighlightConstructor } | null {
  // Not every browser (or test page) has CSS highlights.
  const highlights = typeof CSS === "undefined" ? undefined : (CSS as unknown as { highlights?: HighlightRegistry } | undefined)?.highlights;
  const Highlight = (window as unknown as { Highlight?: HighlightConstructor }).Highlight;
  return highlights && Highlight ? { highlights, Highlight } : null;
}

function visible(element: Element) {
  if (element.closest("[aria-hidden='true'], [hidden], script, style, noscript, [data-page-find]")) return false;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}

/** Every place the term appears in the page's visible text, in reading order. */
export function findRanges(root: Element, term: string): Range[] {
  const needle = term.toLocaleLowerCase();
  if (!needle) return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement;
      if (!parent || !node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
      return visible(parent) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  for (let node = walker.nextNode(); node && ranges.length < MAX_MATCHES; node = walker.nextNode()) {
    const text = node.nodeValue!.toLocaleLowerCase();
    for (let at = text.indexOf(needle); at >= 0 && ranges.length < MAX_MATCHES; at = text.indexOf(needle, at + needle.length)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

function scrollToRange(range: Range) {
  const element = range.startContainer.parentElement;
  element?.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
}

let lastTerm = "";

export function PageFind() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [count, setCount] = useState(0);
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const rangesRef = useRef<Range[]>([]);

  const clear = useCallback(() => {
    const found = registry();
    found?.highlights.delete(ALL);
    found?.highlights.delete(CURRENT);
    rangesRef.current = [];
  }, []);

  const mark = useCallback((ranges: Range[], current: number) => {
    const found = registry();
    if (!found) return;
    found.highlights.set(ALL, new found.Highlight(...ranges));
    if (ranges[current]) found.highlights.set(CURRENT, new found.Highlight(ranges[current]));
    else found.highlights.delete(CURRENT);
  }, []);

  const search = useCallback(
    (next: string, keepIndex = false) => {
      const root = document.querySelector("[data-spectra-app-surface]") ?? document.body;
      const ranges = findRanges(root, next.trim());
      rangesRef.current = ranges;
      setCount(ranges.length);
      const at = keepIndex ? Math.min(index, Math.max(0, ranges.length - 1)) : 0;
      setIndex(at);
      mark(ranges, at);
      if (ranges[at] && !keepIndex) scrollToRange(ranges[at]);
    },
    [index, mark],
  );

  const step = useCallback(
    (by: 1 | -1) => {
      // The page may have changed under the bar: look again before moving.
      if (!rangesRef.current.length || !rangesRef.current[0].startContainer.isConnected) search(term, true);
      const ranges = rangesRef.current;
      if (!ranges.length) return;
      const next = (index + by + ranges.length) % ranges.length;
      setIndex(next);
      mark(ranges, next);
      scrollToRange(ranges[next]);
    },
    [index, mark, search, term],
  );

  const close = useCallback(() => {
    setOpen(false);
    clear();
  }, [clear]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(OWN_FIND)) return;
      // A dialog over the page is what is being read; its own text is not the page.
      if (document.querySelector("[role='dialog'][data-state='open']") && !target?.closest("[data-page-find]")) return;
      event.preventDefault();
      setOpen(true);
      if (!term && lastTerm) setTerm(lastTerm);
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [term]);

  // Reopened with the last term: its matches show again at once.
  useEffect(() => {
    if (open && term) search(term);
    // Only on opening; typing searches through onChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Another page: the old matches mean nothing there.
  useEffect(() => close(), [pathname, close]);
  useEffect(() => clear, [clear]);

  if (!open) return null;
  return (
    <div data-page-find="" role="search" aria-label="Find on this page" className="spectra-page-find">
      <Icon name="search" size={15} aria-hidden="true" className="shrink-0 text-[var(--text-tertiary)]" />
      <input
        ref={inputRef}
        value={term}
        aria-label="Find on this page"
        placeholder="Find on this page"
        spellCheck={false}
        onChange={(event) => {
          const next = event.target.value;
          setTerm(next);
          lastTerm = next;
          search(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
        className="min-w-0 flex-1 bg-transparent text-ui text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
      />
      <span aria-live="polite" className="shrink-0 tabular-nums text-micro text-[var(--text-tertiary)]">
        {term.trim() ? (count ? `${index + 1} of ${count}${count >= MAX_MATCHES ? "+" : ""}` : "No matches") : ""}
      </span>
      <IconButton icon="chevronUp" label="Previous match" shortcut="Shift Enter" size="compact" disabled={!count} onClick={() => step(-1)} />
      <IconButton icon="chevronDown" label="Next match" shortcut="Enter" size="compact" disabled={!count} onClick={() => step(1)} />
      <IconButton icon="close" label="Close find" shortcut="Esc" size="compact" onClick={close} />
    </div>
  );
}
