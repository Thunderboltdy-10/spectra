"use client";

import { memo, type RefObject } from "react";
import { WordFoot, WordTop } from "../outside/word";
import type { Os } from "../outside/os";

/* A document in Word on the computer. */

export type Block = { id: string; type: string; text: string; attrs?: Record<string, unknown> };
export const doc = (blocks: Block[]) => ({ blocks });

/** The page itself, to be typed on. What it says after `html` is the page's own. */
export const Paper = memo(function Paper({ html, pageRef, onType, label }: { html: string; pageRef: RefObject<HTMLDivElement | null>; onType: () => void; label: string }) {
  return <div ref={pageRef} className="dk-paper" contentEditable suppressContentEditableWarning spellCheck={false} role="textbox" aria-multiline aria-label={label} onInput={onType} dangerouslySetInnerHTML={{ __html: html }} />;
});

/** Word with a file open in it. */
export function WordWindow({ os, name, state, words, font, children }: { os: Os; name: string; state: string; words: number; font?: string; children: React.ReactNode }) {
  return (
    <div className="dk-word" data-os={os}>
      <WordTop name={name} os={os} state={state} font={font} />
      <div className="dk-word-desk">{children}</div>
      <WordFoot words={words} os={os} />
    </div>
  );
}
