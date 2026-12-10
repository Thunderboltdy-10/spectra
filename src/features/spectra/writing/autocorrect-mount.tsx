"use client";

import { useEffect, useRef } from "react";
import { useSpectraPreferences } from "../settings/preference-store";
import { cleanCopy } from "../rich-content/clean-copy";
import { autocorrect, difference, endsWord, ignoredAfterUndo } from "./autocorrect";
import { autocorrectChoices, ignoreWord, setAutocorrect, writersLanguage } from "./autocorrect-state";
import { loadWordList, wordList } from "./spelling";
import { FieldProofing } from "./field-proofing";

type Field = HTMLTextAreaElement | HTMLInputElement;

/** Fields that hold something other than prose. */
const NOT_PROSE = /search|find|filter|url|link|address|e-?mail|code|password|user ?name|path|latex|equation|formula|hex|colou?r|token|key\b/i;

/** The field when what is typed in it is prose, as itself. */
export function proseField(target: EventTarget | null): Field | null {
  const multi = target instanceof HTMLTextAreaElement;
  if (!multi && !(target instanceof HTMLInputElement && target.type === "text")) return null;
  const field = target as Field;
  if (field.readOnly || field.disabled || field.closest('[spellcheck="false"]:not([data-field-proofed]), [autocorrect="off"], [data-autocorrect="off"]')) return null;
  if (multi) return field;
  if (field.getAttribute("role") || (field.inputMode && field.inputMode !== "text")) return null;
  if (/(user-?name|email|url|tel|password|one-time|cc-)/.test(field.autocomplete)) return null;
  return NOT_PROSE.test(`${field.getAttribute("aria-label") ?? ""} ${field.placeholder} ${field.name}`) ? null : field;
}

/** Puts text in place of a part of the field, as a step of its own the field can undo. */
function replace(field: Field, from: number, to: number, text: string, caret: number) {
  field.setSelectionRange(from, to);
  const done = text ? document.execCommand?.("insertText", false, text) : document.execCommand?.("delete");
  if (!done) {
    field.setRangeText(text, from, to, "end");
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
  }
  field.setSelectionRange(caret, caret);
}

type Correction = { field: Field; value: string; caret: number; from: number; to: number; typed: string; word: string | null };
let last: Correction | null = null;
let replacing = false;

function put(field: Field, from: number, to: number, text: string, caret: number) {
  replacing = true;
  try {
    replace(field, from, to, text, caret);
  } finally {
    replacing = false;
  }
}

function correct(field: Field, typed: string, sent: boolean) {
  const { value, selectionStart: caret } = field;
  if (caret === null || caret !== field.selectionEnd || /^[=/]/.test(value)) return;
  const ahead = value.slice(0, sent ? caret : caret - typed.length);
  const line = ahead.lastIndexOf("\n") + 1;
  const single = field instanceof HTMLInputElement;
  const choices = autocorrectChoices();
  const before = ahead.slice(line);
  const right = autocorrect(
    before,
    typed,
    { ...choices, capitals: choices.capitals && !single, punctuation: false },
    { earlier: value.slice(Math.max(0, line - 400), line), sureOnly: single || sent, list: wordList(), language: writersLanguage() },
  );
  if (!right) return;
  const change = difference(before, right.before);
  const from = line + change.from;
  const moved = caret + right.before.length - before.length;
  put(field, from, line + change.to, change.text, moved);
  last = {
    field,
    value: field.value,
    caret: moved,
    from,
    to: from + change.text.length,
    typed: before.slice(change.from, change.to),
    word: ignoredAfterUndo(before, right.before),
  };
}

/** Corrects, proofreads and completes what is written in every plain text field; the editors have their own. */
export function AutocorrectMount() {
  const { preferences, update } = useSpectraPreferences();
  const { autocorrect: words, autocorrectCapitals: capitals, autocorrectPunctuation: punctuation, autocorrectIgnored: ignored } = preferences.writing;
  const latest = useRef({ ignored, update });
  // For every page: what is copied leaves without blank lines or the app's look.
  useEffect(() => {
    window.addEventListener("copy", cleanCopy);
    window.addEventListener("cut", cleanCopy);
    return () => {
      window.removeEventListener("copy", cleanCopy);
      window.removeEventListener("cut", cleanCopy);
    };
  }, []);

  useEffect(() => {
    latest.current = { ignored, update };
    setAutocorrect({ words, capitals, punctuation, ignored: new Set(ignored) }, (word) => {
      const { ignored: known, update: save } = latest.current;
      if (!known.includes(word)) save("writing", { autocorrectIgnored: [...known, word].slice(-400) });
    });
  }, [capitals, ignored, punctuation, update, words]);

  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      if (proseField(event.target)) void loadWordList();
    };
    const onInput = (event: Event) => {
      if (replacing) return;
      last = null;
      if (!(event instanceof InputEvent) || event.isComposing) return;
      const typed = event.inputType === "insertLineBreak" ? "\n" : event.inputType === "insertText" ? event.data : null;
      if (!typed || typed.length !== 1 || !endsWord(typed)) return;
      const field = proseField(event.target);
      if (field) correct(field, typed, false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      // Enter sends in many places: only what is beyond doubt is put right on the way.
      if (event.key === "Enter" && !event.shiftKey) {
        const field = proseField(event.target);
        if (field && field.selectionStart === field.value.length) correct(field, "\n", true);
        return;
      }
      if (event.key !== "Backspace" || !last) return;
      const undone = last;
      last = null;
      const { field } = undone;
      if (event.target !== field || field.value !== undone.value || field.selectionStart !== undone.caret || field.selectionEnd !== undone.caret) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      put(field, undone.from, undone.to, undone.typed, undone.caret + undone.typed.length - (undone.to - undone.from));
      if (undone.word) ignoreWord(undone.word);
    };
    document.addEventListener("focusin", onFocus, true);
    document.addEventListener("input", onInput, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("focusin", onFocus, true);
      document.removeEventListener("input", onInput, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);
  return <FieldProofing />;
}
