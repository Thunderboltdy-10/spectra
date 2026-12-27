"use client";

import { memo, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import { WordFoot, WordTop } from "../outside/word";
import type { Os } from "../outside/os";

/* A document as its blocks: in Word on the computer, and in Spectra's editor. */

export type Block = { id: string; type: string; text: string; attrs?: Record<string, unknown> };
export const doc = (blocks: Block[]) => ({ blocks });
export const wordsOf = (blocks: Block[]) => blocks.reduce((sum, { text }) => sum + text.split(/\s+/).filter(Boolean).length, 0);
export const same = (a: Block[], b: Block[]) => a.length === b.length && a.every((block, index) => block.text === b[index]!.text && block.type === b[index]!.type);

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

/** The page itself, to be typed on. What is typed stays in the page; it is read when the file is saved. */
export const Paper = memo(function Paper({ blocks, was, pageRef, onType, label }: { blocks: Block[]; /** What it said when it was last open here: what is new since is shown. */ was?: Block[]; pageRef: RefObject<HTMLDivElement | null>; onType: () => void; label: string }) {
  return (
    <div ref={pageRef} className="dk-paper" contentEditable suppressContentEditableWarning spellCheck={false} role="textbox" aria-multiline aria-label={label} onInput={onType}>
      {blocks.map((block) => {
        const Tag = block.type === "heading" ? (Number(block.attrs?.level ?? 1) > 1 ? "h4" : "h3") : "p";
        const old = was?.find(({ id }) => id === block.id)?.text;
        const from = !was || old === block.text ? block.text.length : old && block.text.startsWith(old) ? old.length : 0;
        return (
          <Tag key={block.id} data-block={block.id}>
            {block.text.slice(0, from)}
            {from < block.text.length ? <span className="dk-new">{block.text.slice(from)}</span> : null}
          </Tag>
        );
      })}
    </div>
  );
});

/** Word with a file open in it. */
export function WordWindow({ os, name, state, words, onClose, children }: { os: Os; name: string; state: string; words: number; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="dk-word" data-os={os}>
      <WordTop name={name} os={os} state={state} onClose={onClose} />
      <div className="dk-word-desk">{children}</div>
      <WordFoot words={words} os={os} />
    </div>
  );
}
