import { Extension } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { yUndoPluginKey } from "@tiptap/y-tiptap";
import { autocorrect, difference, endsWord, ignoredAfterUndo } from "../writing/autocorrect";
import { autocorrectChoices, ignoreWord, writersLanguage } from "../writing/autocorrect-state";
import { loadWordList, suggestions, wordList } from "../writing/spelling";

/*
 * Autocorrect in an editor: what is written is put right when the word ends,
 * as a step of its own. Undo gives back what was typed and keeps the rest;
 * so does Backspace straight after, and the word is then left alone.
 */

const leaf = (node: ProseMirrorNode) => (node.type.name === "hardBreak" ? "\n" : "￼");

/** The paragraph's text up to the caret, position for position; `null` where nothing is corrected. */
function written(view: EditorView, pos: number) {
  const $pos = view.state.doc.resolve(pos);
  const { parent } = $pos;
  if (!parent.isTextblock || parent.type.spec.code) return null;
  if ($pos.marks().some((mark) => mark.type.spec.code || mark.type.name === "link")) return null;
  const text = parent.textBetween(0, $pos.parentOffset, undefined, leaf);
  return text.length === $pos.parentOffset ? { text, start: $pos.start() } : null;
}

const ORDINAL = /(?:^|[\s([])\d*(?:1st|2nd|3rd|\dth)$/;
const MARKS = "\"'.>-)";

type Done = { doc: ProseMirrorNode; caret: number; from: number; to: number; typed: string; word: string | null };
/** The correction each editor made last, while it can still be taken back. */
const last = new WeakMap<EditorView, Done>();

/** Where one step to undo ends, in a shared document. */
const apart = (view: EditorView) => yUndoPluginKey.getState(view.state)?.undoManager?.stopCapturing();

function correct(view: EditorView, caret: number, typed: string, before: { text: string; start: number }) {
  const choices = autocorrectChoices();
  const right = autocorrect(before.text, typed, choices, {
    earlier: view.state.doc.textBetween(Math.max(0, before.start - 400), before.start, " ", " "),
    list: wordList(),
    language: writersLanguage(),
  });
  const superscript = choices.punctuation && endsWord(typed) && ORDINAL.test(before.text) ? view.state.schema.marks.superscript : undefined;
  if (!right && !superscript) return;
  // On Enter nothing has been typed yet.
  const ownTyped = typed === "\n" ? "" : typed;
  const full = before.text + ownTyped;
  const corrected = right ? right.before + (ownTyped && right.typed) : full;
  const change = difference(full, corrected);
  const transaction = closeHistory(view.state.tr);
  const from = before.start + change.from;
  if (change.text) transaction.insertText(change.text, from, before.start + change.to);
  else if (change.to > change.from) transaction.delete(from, before.start + change.to);
  if (superscript && !right) {
    const end = before.start + before.text.length;
    transaction.addMark(end - 2, end, superscript.create());
    transaction.removeStoredMark(superscript);
  }
  if (!transaction.steps.length) return;
  apart(view);
  view.dispatch(transaction);
  apart(view);
  view.dispatch(closeHistory(view.state.tr));
  if (right)
    last.set(view, {
      doc: view.state.doc,
      caret: caret + corrected.length - full.length,
      from,
      to: from + change.text.length,
      typed: full.slice(change.from, change.to),
      word: ignoredAfterUndo(full, corrected),
    });
}

/** The keys come before any that split or join lines. */
const AutocorrectKeys = Extension.create({
  name: "spectraAutocorrectKeys",
  priority: 1000,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("spectraAutocorrectKeys"),
        props: {
          handleKeyDown(view, event) {
            const { selection, doc } = view.state;
            if (event.key === "Enter" && !event.isComposing && !event.ctrlKey && !event.metaKey && selection.empty) {
              const before = view.editable ? written(view, selection.from) : null;
              if (before?.text) correct(view, selection.from, "\n", before);
              return false;
            }
            if (event.key !== "Backspace" || event.ctrlKey || event.metaKey || event.altKey) return false;
            const undone = last.get(view);
            last.delete(view);
            if (!undone || !undone.doc.eq(doc) || !selection.empty || selection.from !== undone.caret) return false;
            const transaction = closeHistory(view.state.tr);
            if (undone.typed) transaction.insertText(undone.typed, undone.from, undone.to);
            else transaction.delete(undone.from, undone.to);
            apart(view);
            view.dispatch(transaction);
            if (undone.word) ignoreWord(undone.word);
            return true;
          },
        },
      }),
    ];
  },
});

export const Autocorrect = Extension.create({
  name: "spectraAutocorrect",
  // After the input rules: "- " starts a list before anything is corrected.
  priority: 40,
  addExtensions() {
    return [AutocorrectKeys];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("spectraAutocorrect"),
        props: {
          handleDOMEvents: {
            focus() {
              void loadWordList();
              return false;
            },
          },
          handleTextInput(view, from, to, text) {
            last.delete(view);
            if (view.composing || text.length !== 1 || !view.editable) return false;
            const { words, capitals, punctuation } = autocorrectChoices();
            if (!words && !capitals && !punctuation) return false;
            if (!endsWord(text) && !MARKS.includes(text)) return false;
            const before = written(view, from);
            if (!before) return false;
            view.dispatch(view.state.tr.insertText(text, from, to).scrollIntoView());
            correct(view, from + 1, text, before);
            return true;
          },
        },
      }),
    ];
  },
});

/** The word at a place in the text when it is not one, and what it may have been meant to be. */
export function misspelling(view: EditorView, pos: number): { from: number; to: number; word: string; offers: string[] } | null {
  const list = wordList();
  const $pos = view.state.doc.resolve(pos);
  const { parent } = $pos;
  if (!list || !parent.isTextblock || parent.type.spec.code) return null;
  const text = parent.textBetween(0, parent.content.size, undefined, leaf);
  if (text.length !== parent.content.size) return null;
  const start = $pos.parentOffset - /[A-Za-z'’]*$/.exec(text.slice(0, $pos.parentOffset))![0].length;
  const run = /^[A-Za-z'’]*/.exec(text.slice(start))![0];
  const word = run.replace(/^['’]+|['’]+$/g, "");
  if (word.length < 3 || list.knows(word) || autocorrectChoices().ignored.has(word.toLowerCase())) return null;
  const at = start + run.indexOf(word);
  // Part of an accented word or of a code: not English to judge.
  if (/[\p{L}\d]/u.test(text[at - 1] ?? "") || /[\p{L}\d]/u.test(text[at + word.length] ?? "")) return null;
  return { from: $pos.start() + at, to: $pos.start() + at + word.length, word, offers: suggestions(list, word) };
}
