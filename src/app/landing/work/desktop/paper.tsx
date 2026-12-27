"use client";

import { memo, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import { documentContentToProseMirrorJson } from "@/features/spectra/lenses/document-projection";
import { WordFoot, WordTop } from "../outside/word";
import type { Os } from "../outside/os";

/* A document as its blocks: in Word on the computer, and in Spectra's editor. */

export type Block = { id: string; type: string; text: string; attrs?: Record<string, unknown> };
export const doc = (blocks: Block[]) => ({ blocks });
export const wordsOf = (blocks: Block[]) => blocks.reduce((sum, { text }) => sum + text.split(/\s+/).filter(Boolean).length, 0);

/** What Word's page says now, as blocks. A line split in two gets a name of its own. */
export function readPaper(page: HTMLElement | null, was: Block[]): Block[] {
  if (!page) return was;
  const seen = new Set<string>();
  return [...page.children].flatMap((node, index) => {
    const text = (node.textContent ?? "").replace(/\u00a0/g, " ").trim();
    if (!text) return [];
    let id = (node as HTMLElement).dataset.block ?? `new-${index}`;
    if (seen.has(id)) id = `${id}-${index}`;
    seen.add(id);
    const known = was.find((block) => block.id === (node as HTMLElement).dataset.block);
    const level = /^H([3-6])$/.exec(node.tagName)?.[1];
    return [{ id, type: level ? "heading" : "paragraph", text, ...(level ? { attrs: known?.attrs ?? { level: Number(level) - 2 } } : {}) }];
  });
}

/** What Spectra's editor says now, as blocks. */
export function readEditor(editor: Editor): Block[] {
  const blocks: Block[] = [];
  editor.state.doc.forEach((node, _offset, index) => {
    const text = node.textBetween(0, node.content.size, " ").trim();
    if (!text) return;
    const id = String(node.attrs.blockId ?? node.attrs.id ?? `line-${index}`);
    blocks.push({ id, type: node.type.name === "heading" ? "heading" : "paragraph", text, ...(node.type.name === "heading" ? { attrs: { level: Number(node.attrs.level ?? 2) } } : {}) });
  });
  return blocks;
}

/** Where one line starts to differ from another, and how much of its end is the same. */
function between(was: string, is: string): [number, number] {
  let from = 0;
  while (from < was.length && from < is.length && was[from] === is[from]) from += 1;
  let end = 0;
  while (end < was.length - from && end < is.length - from && was.at(-1 - end) === is.at(-1 - end)) end += 1;
  return [from, end];
}

/** Makes Spectra's page say what `blocks` do, changing only the letters that differ. Answers where the change ends. */
export function patchEditor(editor: Editor, blocks: Block[]): number | null {
  const lines: { text: string; at: number; head: boolean }[] = [];
  editor.state.doc.forEach((node, offset) => {
    const text = node.textBetween(0, node.content.size, " ");
    if (text.trim()) lines.push({ text, at: offset + 1, head: node.type.name === "heading" });
  });
  if (lines.length !== blocks.length || lines.some(({ head }, index) => head !== (blocks[index]!.type === "heading"))) {
    editor.commands.setContent(documentContentToProseMirrorJson(doc(blocks) as Record<string, unknown>), { emitUpdate: true });
    return editor.state.doc.content.size - 1;
  }
  const { tr } = editor.state;
  let end: number | null = null;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const { text, at } = lines[index]!;
    const next = blocks[index]!.text;
    if (text.trim() === next) continue;
    const [from, same] = between(text, next);
    const words = next.slice(from, next.length - same);
    if (words) tr.insertText(words, at + from, at + text.length - same);
    else tr.delete(at + from, at + text.length - same);
    end = at + from + words.length;
  }
  if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false));
  return end;
}

/** The same for Word's page. Answers the line that changed, and where in it the change ends. */
export function patchPaper(page: HTMLElement, blocks: Block[]): { line: HTMLElement; at: number } | null {
  let changed: { line: HTMLElement; at: number } | null = null;
  const lines = [...page.children] as HTMLElement[];
  blocks.forEach((block, index) => {
    const tag = block.type === "heading" ? (Number(block.attrs?.level ?? 1) > 1 ? "h4" : "h3") : "p";
    let line = lines[index];
    if (line?.localName !== tag) {
      const made = document.createElement(tag);
      if (line) line.replaceWith(made);
      else page.append(made);
      line = made;
    }
    line.dataset.block = block.id;
    const was = line.textContent ?? "";
    if (was === block.text) return;
    changed = { line, at: block.text.length - between(was, block.text)[1] };
    line.textContent = block.text;
  });
  for (const line of lines.slice(blocks.length)) line.remove();
  return changed;
}

/** Brings `line` into sight by moving only the page it is on, never the page around that. */
export function bring(line: HTMLElement) {
  let room = line.parentElement;
  while (room && (room.scrollHeight <= room.clientHeight + 1 || !/auto|scroll|hidden/.test(getComputedStyle(room).overflowY))) room = room.parentElement;
  if (!room || room === document.documentElement || room === document.body) return;
  const box = room.getBoundingClientRect();
  const at = line.getBoundingClientRect();
  const scale = box.height / room.offsetHeight || 1;
  const over = at.bottom + 40 - box.bottom;
  const under = at.top - 20 - box.top;
  if (over > 0) room.scrollTo({ top: room.scrollTop + over / scale, behavior: "smooth" });
  else if (under < 0) room.scrollTo({ top: room.scrollTop + under / scale, behavior: "smooth" });
}

/** The page itself, to be typed on. What it says after that is the page's own. */
export const Paper = memo(function Paper({ blocks, pageRef, onType, label }: { blocks: Block[]; pageRef: RefObject<HTMLDivElement | null>; onType: () => void; label: string }) {
  return (
    <div ref={pageRef} className="dk-paper" contentEditable suppressContentEditableWarning spellCheck={false} role="textbox" aria-multiline aria-label={label} onInput={onType}>
      {blocks.map((block) => {
        const Tag = block.type === "heading" ? (Number(block.attrs?.level ?? 1) > 1 ? "h4" : "h3") : "p";
        return <Tag key={block.id} data-block={block.id}>{block.text}</Tag>;
      })}
    </div>
  );
});

/** Word with a file open in it. */
export function WordWindow({ os, name, state, words, onClose, children }: { os: Os; name: string; state: string; words: number; onClose?: () => void; children: React.ReactNode }) {
  return (
    <div className="dk-word" data-os={os}>
      <WordTop name={name} os={os} state={state} onClose={onClose} />
      <div className="dk-word-desk">{children}</div>
      <WordFoot words={words} os={os} />
    </div>
  );
}
