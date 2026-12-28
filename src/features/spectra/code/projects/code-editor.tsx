"use client";

import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language";
import { unifiedMergeView } from "@codemirror/merge";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorState, Text, type StateEffect, type TransactionSpec } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from "@codemirror/view";
import { useEffect, useLayoutEffect, useRef } from "react";
import { codeColors } from "../../components/code/code-colors";
import { languageOf } from "./code-language";
import type { Held, OpenFile, Place } from "./place";

/*
 * The editor itself (CodeMirror, as in Spectra's other code editors), fetched
 * when the first file opens. A file's words, its undo steps and where the
 * person was in it are kept in `Words` while another tab is in front.
 */

const FromComputer = Annotation.define<boolean>();
const language = new Compartment();
const comparison = new Compartment();

const look = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "var(--text-primary)", fontSize: "var(--text-caption)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "21px", scrollbarWidth: "thin" },
  ".cm-content": { caretColor: "var(--text-primary)", padding: "6px 0 40vh" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text-primary)" },
  ".cm-gutters": { backgroundColor: "var(--bg-primary)", color: "var(--text-tertiary)", border: "0" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 14px" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in oklab, var(--text-primary) 4%, transparent)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": { backgroundColor: "color-mix(in oklab, var(--accent-cyan) 26%, transparent)" },
  ".cm-selectionMatch": { backgroundColor: "color-mix(in oklab, var(--accent-cyan) 14%, transparent)" },
  ".cm-searchMatch": { backgroundColor: "color-mix(in oklab, var(--warning) 28%, transparent)" },
  ".cm-searchMatch-selected": { backgroundColor: "color-mix(in oklab, var(--warning) 55%, transparent)" },
  ".cm-foldPlaceholder": { backgroundColor: "var(--bg-hover)", border: "0", color: "var(--text-secondary)", padding: "0 6px" },
});

/** What the file indents with already. */
function indentOf(text: string) {
  const first = /^(\t| {2,8})(?=\S)/m.exec(text.slice(0, 20_000))?.[1];
  return first === "\t" ? "\t" : " ".repeat(first ? (first.length % 4 === 0 ? 4 : 2) : 2);
}

/** The one stretch that differs, so the place, the marks and the undo steps around it stay. */
export function changeTo(doc: Text, text: string): TransactionSpec {
  const old = doc.toString();
  let from = 0;
  const shorter = Math.min(old.length, text.length);
  while (from < shorter && old.charCodeAt(from) === text.charCodeAt(from)) from += 1;
  let end = 0;
  while (end < shorter - from && old.charCodeAt(old.length - 1 - end) === text.charCodeAt(text.length - 1 - end)) end += 1;
  return { changes: { from, to: old.length - end, insert: Text.of(text.slice(from, text.length - end).split("\n")) } };
}

export class Words implements Held {
  private view: EditorView | null = null;
  private state: EditorState;
  private scroll: StateEffect<unknown> | undefined;
  private base: { text: string; doc: Text };
  onSave: () => void = () => undefined;

  constructor(private readonly place: Place, private readonly path: string, text: string) {
    this.state = EditorState.create({
      doc: Text.of(text.split("\n")),
      extensions: [
        // Only this ends a line, so a file with other ends in it is saved as it came.
        EditorState.lineSeparator.of("\n"),
        EditorView.clipboardInputFilter.of((pasted) => pasted.replace(/\r\n?/g, "\n")),
        lineNumbers(), foldGutter(), highlightSpecialChars(), history(), drawSelection(), rectangularSelection(), indentOnInput(), bracketMatching(), closeBrackets(),
        highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), search({ top: true }),
        EditorState.allowMultipleSelections.of(true),
        EditorState.tabSize.of(4),
        EditorState.phrases.of({ next: "Next", previous: "Previous", all: "Select all", "match case": "Match case", regexp: "Pattern", "by word": "Whole word", replace: "Replace", "replace all": "Replace all" }),
        indentUnit.of(indentOf(text)),
        keymap.of([
          { key: "Mod-s", preventDefault: true, run: () => (this.onSave(), true) },
          // Tab writes a tab; Escape first lets it move on, for whoever has only the keyboard.
          { key: "Escape", run: (view) => (view.setTabFocusMode(2000), false) },
          ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab,
        ]),
        look, codeColors, language.of([]), comparison.of([]),
        EditorView.contentAttributes.of({ "aria-label": path, spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((step) => step.annotation(FromComputer))) this.place.edited(this.path, !update.state.doc.eq(this.saved()));
        }),
      ],
    });
    this.base = { text, doc: this.state.doc };
    void languageOf(path)?.().then((loaded) => this.apply({ effects: language.reconfigure(loaded) }), () => undefined);
  }

  private saved() {
    const text = this.place.file(this.path)?.text ?? "";
    if (text !== this.base.text) this.base = { text, doc: Text.of(text.split("\n")) };
    return this.base.doc;
  }
  private apply(change: TransactionSpec) {
    if (this.view) this.view.dispatch(change);
    else this.state = this.state.update(change).state;
  }

  text = () => (this.view?.state ?? this.state).doc.toString();
  take = (text: string) => this.apply({ ...changeTo((this.view?.state ?? this.state).doc, text), annotations: FromComputer.of(true) });

  /** Beside the words on the computer, each difference with its two answers. */
  compare(other: string | null) {
    this.apply({ effects: comparison.reconfigure([]) });
    if (other === null) return;
    const answer = (type: "accept" | "reject", act: (event: MouseEvent) => void) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "code-merge-answer";
      button.textContent = type === "accept" ? "Keep mine" : "Take the other";
      button.addEventListener("mousedown", act);
      return button;
    };
    this.apply({ effects: comparison.reconfigure(unifiedMergeView({ original: Text.of(other.split("\n")), mergeControls: answer, gutter: true, collapseUnchanged: { margin: 3, minSize: 8 } })) });
  }

  show(parent: HTMLElement) {
    this.view = new EditorView({ state: this.state, parent, scrollTo: this.scroll });
    this.view.focus();
  }
  hide() {
    if (!this.view) return;
    this.scroll = this.view.scrollSnapshot();
    this.state = this.view.state;
    this.view.destroy();
    this.view = null;
  }
}

export default function CodeEditor({ place, file, comparing, onSave }: { place: Place; file: OpenFile; comparing: boolean; onSave: () => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const words = useRef<Words | null>(null);
  const { path } = file;
  useLayoutEffect(() => {
    let mine = place.heldOf(path) as Words | undefined;
    if (!mine) place.hold(path, (mine = new Words(place, path, place.file(path)?.text ?? "")));
    words.current = mine;
    mine.show(frame.current!);
    return () => mine.hide();
  }, [place, path]);
  useEffect(() => {
    if (words.current) words.current.onSave = onSave;
  }, [onSave]);
  const other = comparing ? (file.clash?.text ?? null) : null;
  useEffect(() => {
    const mine = words.current;
    if (other === null || !mine) return;
    mine.compare(other);
    return () => mine.compare(null);
  }, [other]);
  return <div ref={frame} className="code-editor" />;
}
