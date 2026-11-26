import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

export type TextCase = "sentence" | "lower" | "upper" | "title";
export const isTextCase = (value: unknown): value is TextCase =>
  value === "sentence" || value === "lower" || value === "upper" || value === "title";

/** Stands for anything in a line that is not text (an equation, a picture). */
const OBJECT = "￼";
const LETTER = /[\p{L}\p{N}]/u;
const APOSTROPHE = /['’]/u;

/** One run of text in a case, knowing whether a sentence starts with it or a word goes on into it. */
function recase(text: string, to: TextCase, startsSentence: boolean, insideWord: boolean) {
  if (to === "upper") return text.toLocaleUpperCase();
  const lower = text.toLocaleLowerCase();
  if (to === "lower") return lower;
  let word = insideWord;
  let sentence = startsSentence;
  return [...lower]
    .map((letter) => {
      const isLetter = LETTER.test(letter);
      const first = isLetter && !word;
      // An apostrophe keeps a word going ("don't"), as a letter does.
      word = isLetter || (word && APOSTROPHE.test(letter));
      if (to === "title") return first ? letter.toLocaleUpperCase() : letter;
      const begins = isLetter && sentence;
      if (isLetter) sentence = false;
      else if (/[.!?…\n]/u.test(letter)) sentence = true;
      return begins ? letter.toLocaleUpperCase() : letter;
    })
    .join("");
}

/** The words the selection covers, or the word the caret is in. */
function reach(editor: Editor) {
  const { selection } = editor.state;
  if (!selection.empty) return { from: selection.from, to: selection.to };
  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;
  const text = $from.parent.textBetween(0, $from.parent.content.size, undefined, OBJECT);
  const partOfWord = (at: number) => LETTER.test(text[at] ?? "") || APOSTROPHE.test(text[at] ?? "");
  let start = $from.parentOffset;
  let end = start;
  while (start > 0 && partOfWord(start - 1)) start -= 1;
  while (end < text.length && partOfWord(end)) end += 1;
  return start === end ? null : { from: $from.start() + start, to: $from.start() + end };
}

/** Changes the case of the selected words, keeping how every part of them looks. */
export function changeCase(editor: Editor, to: TextCase) {
  const range = reach(editor);
  if (!range) return false;
  const { state } = editor;
  const edits: { from: number; to: number; text: string }[] = [];
  state.doc.nodesBetween(range.from, range.to, (block, position) => {
    if (!block.isTextblock) return true;
    const content = position + 1;
    let seen = block.textBetween(0, Math.max(0, Math.min(range.from - content, block.content.size)), undefined, OBJECT);
    block.forEach((child, offset) => {
      const start = content + offset;
      const from = Math.max(range.from, start);
      const end = Math.min(range.to, start + child.nodeSize);
      if (from >= end) return;
      if (!child.isText || !child.text) {
        seen += OBJECT;
        return;
      }
      const old = child.text.slice(from - start, end - start);
      const text = recase(
        old,
        to,
        /(?:^|[.!?…]["”’)]*)\s*$/u.test(seen),
        /[\p{L}\p{N}]['’]?$/u.test(seen),
      );
      seen += old;
      if (text !== old) edits.push({ from, to: end, text });
    });
    return false;
  });
  if (!edits.length) return false;
  const { tr, schema } = state;
  for (const edit of edits.reverse())
    tr.replaceWith(edit.from, edit.to, schema.text(edit.text, tr.doc.nodeAt(edit.from)?.marks));
  // "ß" in capitals is two letters: the end moves with what was written.
  if (!state.selection.empty)
    tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(range.from, -1), tr.mapping.map(range.to, 1)));
  editor.view.dispatch(tr);
  return true;
}

/** Shift+F3: lower, UPPER, then Each Word, as Word goes round. */
export function cycleCase(editor: Editor) {
  const range = reach(editor);
  if (!range) return false;
  const text = editor.state.doc.textBetween(range.from, range.to, " ", " ");
  const upper = text === text.toLocaleUpperCase();
  const lower = text === text.toLocaleLowerCase();
  if (upper && lower) return false;
  return changeCase(editor, lower ? "upper" : upper ? "title" : "lower");
}
