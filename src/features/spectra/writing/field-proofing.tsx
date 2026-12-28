"use client";

import { BookmarkPlus, ClipboardPaste, Copy, ListChecks, Scissors, X } from "@/components/icons/glyph-icons";
import { useEffect, useRef, useState } from "react";
import { arrangeMenu, FloatingMenu, type StudioMenuGroup } from "../components/studio-context-menu";
import { useSpectraPreferences } from "../settings/preference-store";
import { ignoreWord, writersLanguage } from "./autocorrect-state";
import { wordCompletion } from "./complete";
import { checkParagraph, forgetChecked } from "./proofing/check";
import { onDictionaryLoaded, suggestWords } from "./proofing/dictionaries";
import { LANGUAGE_NAME, type ProofLanguage } from "./proofing/language";
import { proseField } from "./autocorrect-mount";

/*
 * Plain text fields (a comment, a title, a task, the composer) are proofread
 * lightly: misspelt words get a wavy line, drawn on a see-through copy of the
 * field laid over it, and a right-click on one offers what to put instead or
 * leaves it be. Tab takes the rest of a word, shown in grey at the caret. The
 * editors (documents, slides) do all of this themselves.
 */

type Field = HTMLTextAreaElement | HTMLInputElement;
export type FieldMark = { from: number; to: number; word: string; language: ProofLanguage | null; message: string };

/** Words left be in this tab ("Ignore"): they stay unmarked until the page is reloaded. */
const ignoredHere = new Set<string>();

/**
 * The misspelt words of a field's text, line by line, leaving out the word
 * the caret is in (it is still being written). `waiting` while a language's
 * list is still on its way.
 */
export function fieldMarks(value: string, caret: number | null, fallback: ProofLanguage): { marks: FieldMark[]; waiting: boolean } {
  const marks: FieldMark[] = [];
  let waiting = false;
  let start = 0;
  for (const line of value.split("\n")) {
    if (line.trim()) {
      const checked = checkParagraph(line, fallback, [], { grammar: false });
      if (!checked) waiting = true;
      for (const finding of checked?.findings ?? []) {
        if (finding.kind !== "spelling") continue;
        const from = start + finding.from;
        const to = start + finding.to;
        if (caret !== null && caret >= from && caret <= to) continue;
        const word = line.slice(finding.from, finding.to);
        if (ignoredHere.has(word.toLowerCase())) continue;
        marks.push({ from, to, word, language: checked!.language, message: finding.message });
      }
    }
    start += line.length + 1;
  }
  return { marks, waiting };
}

const fallbackLanguage = (): ProofLanguage => {
  const own = writersLanguage().slice(0, 2).toLowerCase();
  return own === "es" || own === "fr" ? own : "en";
};

/** What the copy takes from the field so its words fall where the field's do. */
const COPIED = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontStretch",
  "fontVariant",
  "fontFeatureSettings",
  "letterSpacing",
  "wordSpacing",
  "lineHeight",
  "textAlign",
  "textIndent",
  "textTransform",
  "tabSize",
  "direction",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "overflowWrap",
  "wordBreak",
] as const;

/** The stacking a field sits in, so its copy lies just above it. */
function layerOf(field: Element) {
  let top = 0;
  for (let node: Element | null = field; node; node = node.parentElement) {
    const z = Number.parseInt(getComputedStyle(node).zIndex, 10);
    if (Number.isFinite(z)) top = Math.max(top, z);
  }
  return top + 1;
}

/** The part of the window the field shows in, past the scrolling boxes around it. */
function visibleBox(field: Element) {
  let { left, top, right, bottom } = field.getBoundingClientRect();
  for (let node = field.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    const box = node.getBoundingClientRect();
    left = Math.max(left, box.left);
    top = Math.max(top, box.top);
    right = Math.min(right, box.right);
    bottom = Math.min(bottom, box.bottom);
  }
  return { left, top, right: Math.max(left, right), bottom: Math.max(top, bottom) };
}

class FieldLayer {
  readonly box = document.createElement("div");
  private readonly text = document.createElement("div");
  marks: FieldMark[] = [];
  ghost: { at: number; rest: string } | null = null;

  private readonly spellcheck: boolean;

  constructor(readonly field: Field) {
    // The browser's own wavy lines would be drawn twice.
    this.spellcheck = field.spellcheck;
    field.spellcheck = false;
    field.dataset.fieldProofed = "";
    this.box.className = "spectra-field-layer";
    this.box.setAttribute("aria-hidden", "true");
    this.text.className = "spectra-field-layer-text";
    this.box.append(this.text);
    document.body.append(this.box);
    this.place();
  }

  place() {
    const { field, box, text } = this;
    const style = getComputedStyle(field);
    const rect = field.getBoundingClientRect();
    const single = field instanceof HTMLInputElement;
    box.style.zIndex = String(layerOf(field));
    box.style.left = `${rect.left + field.clientLeft}px`;
    box.style.top = `${rect.top + field.clientTop}px`;
    box.style.width = `${field.clientWidth}px`;
    box.style.height = `${field.clientHeight}px`;
    const seen = visibleBox(field);
    box.style.clipPath = `inset(${Math.max(0, seen.top - rect.top - field.clientTop)}px ${Math.max(0, rect.right - field.clientLeft - seen.right)}px ${Math.max(0, rect.bottom - field.clientTop - seen.bottom)}px ${Math.max(0, seen.left - rect.left - field.clientLeft)}px)`;
    for (const property of COPIED) text.style[property] = style[property];
    text.style.whiteSpace = single ? "pre" : "pre-wrap";
    if (single) {
      // An input draws its one line in the middle of its height.
      const inner = field.clientHeight - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom);
      text.style.lineHeight = `${Math.max(inner, 0)}px`;
    }
    this.scroll();
  }

  scroll() {
    this.text.style.transform = `translate(${-this.field.scrollLeft}px, ${-this.field.scrollTop}px)`;
  }

  draw() {
    const value = this.field.value;
    const end = this.ghost ? this.ghost.at : value.length;
    const parts: Node[] = [];
    let at = 0;
    for (const mark of this.marks) {
      if (mark.to > end) break;
      if (mark.from > at) parts.push(document.createTextNode(value.slice(at, mark.from)));
      const span = document.createElement("span");
      span.className = "spectra-field-mark";
      span.dataset.from = String(mark.from);
      span.textContent = value.slice(mark.from, mark.to);
      parts.push(span);
      at = mark.to;
    }
    parts.push(document.createTextNode(value.slice(at, end)));
    if (this.ghost) {
      const span = document.createElement("span");
      span.className = "spectra-field-ghost";
      span.textContent = this.ghost.rest;
      parts.push(span);
    }
    // A last empty line still takes its height.
    parts.push(document.createTextNode("​"));
    this.text.replaceChildren(...parts);
    this.scroll();
  }

  /** The mark under a point, if any. */
  markAt(x: number, y: number) {
    for (const span of this.text.querySelectorAll<HTMLElement>(".spectra-field-mark")) {
      for (const rect of span.getClientRects()) {
        if (x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 2 && y <= rect.bottom + 2) {
          return this.marks.find((mark) => mark.from === Number(span.dataset.from)) ?? null;
        }
      }
    }
    return null;
  }

  destroy() {
    this.field.spellcheck = this.spellcheck;
    delete this.field.dataset.fieldProofed;
    this.box.remove();
  }
}

/** Puts text in place of part of a field as a step the field can undo. */
function putText(field: Field, from: number, to: number, text: string) {
  field.focus({ preventScroll: true });
  field.setSelectionRange(from, to);
  if (!document.execCommand?.("insertText", false, text)) {
    field.setRangeText(text, from, to, "end");
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: text }));
  }
}

const KEEP_OWN_GHOST = "[data-local-autocomplete]";

/** Proofing and Tab completion for every plain text field; mounted once, with autocorrect. */
export function FieldProofing() {
  const { preferences } = useSpectraPreferences();
  const completing = useRef(preferences.writing.smartCompletion);
  const delay = useRef(preferences.writing.delayMs);
  useEffect(() => {
    completing.current = preferences.writing.smartCompletion;
    delay.current = preferences.writing.delayMs;
  }, [preferences.writing.delayMs, preferences.writing.smartCompletion]);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; groups: StudioMenuGroup[]; field: Field; range: [number, number] } | null>(null);
  const menuOpen = useRef(false);
  menuOpen.current = Boolean(menu);

  useEffect(() => {
    let layer: FieldLayer | null = null;
    let checkTimer = 0;
    let ghostTimer = 0;
    let frame = 0;
    let observer: ResizeObserver | null = null;

    const check = () => {
      window.clearTimeout(checkTimer);
      if (!layer) return;
      const { field } = layer;
      const caret = document.activeElement === field && field.selectionStart === field.selectionEnd ? field.selectionStart : null;
      layer.marks = fieldMarks(field.value, caret, fallbackLanguage()).marks;
      layer.draw();
    };
    const checkSoon = () => {
      window.clearTimeout(checkTimer);
      checkTimer = window.setTimeout(check, 300);
    };
    const offerGhost = () => {
      window.clearTimeout(ghostTimer);
      if (!layer || !completing.current || layer.field.closest(KEEP_OWN_GHOST)) return;
      const { field } = layer;
      ghostTimer = window.setTimeout(() => {
        if (!layer || layer.field !== field || document.activeElement !== field) return;
        const caret = field.selectionStart;
        if (caret === null || caret !== field.selectionEnd) return;
        const after = field.value.slice(caret);
        // Grey text only where nothing follows on the line, so nothing has to move for it.
        if (after && !after.startsWith("\n")) return;
        const found = wordCompletion(field.value.slice(0, caret), after, field.value);
        layer.ghost = found ? { at: caret, rest: found.rest } : null;
        layer.draw();
      }, Math.min(delay.current, 300));
    };
    const clearGhost = () => {
      window.clearTimeout(ghostTimer);
      if (layer?.ghost) {
        layer.ghost = null;
        layer.draw();
      }
    };
    const place = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        layer?.place();
      });
    };

    const attach = (field: Field) => {
      if (layer?.field === field) return;
      detach();
      layer = new FieldLayer(field);
      field.addEventListener("scroll", onFieldScroll);
      observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
      observer?.observe(field);
      check();
    };
    const detach = () => {
      if (!layer) return;
      window.clearTimeout(checkTimer);
      window.clearTimeout(ghostTimer);
      layer.field.removeEventListener("scroll", onFieldScroll);
      observer?.disconnect();
      observer = null;
      layer.destroy();
      layer = null;
    };
    const onFieldScroll = () => layer?.scroll();

    const onFocusIn = (event: FocusEvent) => {
      const field = proseField(event.target);
      if (field) attach(field);
      else if (!(event.target instanceof Element && event.target.closest("[data-studio-context-menu]"))) detach();
    };
    const onFocusOut = (event: FocusEvent) => {
      if (!layer || event.target !== layer.field) return;
      // Into the field's own menu: the marks stay.
      if (menuOpen.current || (event.relatedTarget instanceof Element && event.relatedTarget.closest("[data-studio-context-menu]"))) return;
      clearGhost();
      detach();
    };
    const onInput = (event: Event) => {
      if (!layer || event.target !== layer.field) return;
      layer.ghost = null;
      // Marks keep to their words while the new ones are checked.
      layer.marks = [];
      layer.draw();
      checkSoon();
      offerGhost();
    };
    const onSelection = () => {
      if (!layer || document.activeElement !== layer.field) return;
      if (layer.ghost && layer.field.selectionStart !== layer.ghost.at) clearGhost();
      checkSoon();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!layer?.ghost || event.target !== layer.field || event.isComposing) return;
      if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const { at, rest } = layer.ghost;
        layer.ghost = null;
        putText(layer.field, at, at, rest);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      clearGhost();
    };
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented || event.shiftKey) return;
      const field = proseField(event.target);
      if (!field) return;
      attach(field);
      event.preventDefault();
      const mark = layer?.markAt(event.clientX, event.clientY) ?? null;
      const range: [number, number] = [field.selectionStart ?? 0, field.selectionEnd ?? 0];
      const selected = range[0] !== range[1];
      const groups: StudioMenuGroup[] = [];
      if (mark) {
        const offers = mark.language ? suggestWords(mark.language, mark.word, 4) : [];
        groups.push(
          [
            {
              key: "proof-message",
              kind: "note",
              title: mark.language ? `${LANGUAGE_NAME[mark.language]} spelling` : "Spelling",
              tone: "spelling",
              label: mark.message,
              detail: offers.length ? undefined : "No suggestions",
              onSelect: () => undefined,
            },
            ...offers.map((offer) => ({ key: `proof-${offer}`, kind: "suggestion" as const, label: offer, onSelect: () => putText(field, mark.from, mark.to, offer) })),
          ],
          [
            {
              key: "proof-ignore",
              label: "Ignore", icon: X,
              onSelect: () => {
                ignoredHere.add(mark.word.toLowerCase());
                check();
              },
            },
            {
              key: "proof-add",
              label: "Add to dictionary", icon: BookmarkPlus,
              onSelect: () => {
                ignoreWord(mark.word.toLowerCase());
                forgetChecked();
                check();
              },
            },
          ],
        );
      }
      groups.push([
        { key: "cut", kind: "tool", label: "Cut", icon: Scissors, hint: "Ctrl X", disabled: !selected, onSelect: () => void document.execCommand("cut") },
        { key: "copy", kind: "tool", label: "Copy", icon: Copy, hint: "Ctrl C", disabled: !selected, onSelect: () => void document.execCommand("copy") },
        {
          key: "paste",
          kind: "tool",
          label: "Paste", icon: ClipboardPaste,
          hint: "Ctrl V",
          onSelect: () =>
            void navigator.clipboard
              ?.readText()
              .then((text) => text && putText(field, field.selectionStart ?? 0, field.selectionEnd ?? 0, text))
              .catch(() => undefined),
        },
      ]);
      groups.push([{ key: "select-all", label: "Select all", icon: ListChecks, hint: "Ctrl A", onSelect: () => field.select() }]);
      setMenu({ at: { x: event.clientX, y: event.clientY }, groups: arrangeMenu(groups), field, range });
    };

    const stopLoaded = onDictionaryLoaded(() => {
      forgetChecked();
      check();
    });
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("input", onInput, true);
    document.addEventListener("selectionchange", onSelection);
    document.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    window.addEventListener("resize", place);
    if (proseField(document.activeElement)) attach(document.activeElement as Field);
    return () => {
      stopLoaded();
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("selectionchange", onSelection);
      document.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
      cancelAnimationFrame(frame);
      detach();
    };
  }, []);

  if (!menu) return null;
  return (
    <FloatingMenu
      at={menu.at}
      groups={menu.groups}
      label="Text"
      onClose={(picked) => {
        setMenu(null);
        const { field, range } = menu;
        if (!field.isConnected) return;
        field.focus({ preventScroll: true });
        field.setSelectionRange(range[0], range[1]);
        picked?.onSelect();
      }}
    />
  );
}
