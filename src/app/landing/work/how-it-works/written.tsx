"use client";

import { useCallback, useRef, useState } from "react";
import type { ActorIdentity, InteractionState } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { documentContentToProseMirrorJson } from "@/features/spectra/lenses/document-projection";
import { editorIn, waitForEditor } from "../../kit/doc-hand";
import { InlineStudio } from "../../kit/inline-studio";
import { perform } from "../../kit/perform";
import { Surface, usePresence } from "../../kit/presence";
import { SPECTRA } from "./how-world";

/* An artifact in its own editor, written while it is looked at. */

export type Clock = { wait: (ms: number) => Promise<void>; signal: AbortSignal };
type Deck = { slides: Array<{ id: string; objects: Array<{ id: string }> }> };

/** Keeps the end of what is being written in sight. */
function follow(page: HTMLElement) {
  let room: HTMLElement | null = page.parentElement;
  // The desk under the page is what moves.
  while (room && (room.scrollHeight <= room.clientHeight + 1 || !/auto|scroll|hidden/.test(getComputedStyle(room).overflowY))) room = room.parentElement;
  const end = page.lastElementChild;
  if (!room || !end) return;
  const box = room.getBoundingClientRect();
  const over = end.getBoundingClientRect().bottom - box.bottom + 72;
  if (over > 0) room.scrollTop += over / (box.height / room.offsetHeight || 1);
}

/** `lay` puts one down, and `write` or `build` changes it in front of the reader, by whoever is at it. */
export function useWritten(surface: string, onClose?: () => void, compact = false) {
  const { states, put, leave } = usePresence(surface);
  const [work, setWork] = useState<SpectraArtifact | null>(null);
  const turn = useRef(0);
  const roomRef = useRef<HTMLDivElement>(null);
  /** `on` puts it in the editor that is already open, instead of opening another. */
  const lay = useCallback((next: SpectraArtifact | null, on = false) => {
    if (on && next) return setWork((was) => was && { ...next, _id: was._id, updatedAt: was.updatedAt + 1 });
    turn.current += 1;
    setWork(next && { ...next, _id: `${next._id}-${surface}-${turn.current}` });
  }, [surface]);
  const write = useCallback(
    async (on: SpectraArtifact, from: unknown, to: unknown, { wait, signal }: Clock, actor: ActorIdentity = SPECTRA) => {
      const mine = turn.current;
      const page = () => roomRef.current;
      const apply = (content: unknown, whole = false) => {
        if (mine !== turn.current) return;
        if (on.blueprintKey !== "document") return setWork((was) => was && { ...was, content, updatedAt: was.updatedAt + 1 });
        // A document keeps its words in its own editor, so they are written there.
        const editor = editorIn(page());
        if (!editor) return;
        editor.commands.setContent(documentContentToProseMirrorJson(content as Record<string, unknown>), { emitUpdate: whole });
        follow(editor.view.dom);
      };
      if (on.blueprintKey === "document") await waitForEditor(page, signal).catch(() => null);
      try {
        await perform(on, from, to, actor, `${surface}-${mine}-${JSON.stringify(to).length}`, { surface, show: (state: InteractionState | null) => put("henryAi", state), apply, wait, signal });
        // Once it is all there the editor is told, so it counts it as written.
        if (!signal.aborted) apply(to, true);
        await wait(500);
      } finally {
        leave();
      }
    },
    [leave, put, surface],
  );
  /** Puts a slide together one thing after another, then adds the rest of the slides. */
  const build = useCallback(
    async (on: SpectraArtifact, to: Deck, { wait }: Clock) => {
      const mine = turn.current;
      const lay = (slides: Deck["slides"]) => mine === turn.current && setWork((was) => was && { ...was, content: { ...to, slides }, updatedAt: was.updatedAt + 1 });
      const [first, ...rest] = to.slides;
      const from = (on.content as Deck).slides[0]!.objects.length;
      for (let tries = 0; !roomRef.current?.querySelector('button[aria-label="Next slide"]') && tries < 40; tries += 1) await wait(150);
      try {
        for (let count = from + 1; count <= first!.objects.length; count += 1) {
          lay([{ ...first!, objects: first!.objects.slice(0, count) }]);
          put("henryAi", { v: 2, actor: SPECTRA, act: { kind: "create" }, lifecycle: "active", target: { artifactId: surface, path: `/slides/0/objects/${count - 1}`, primitive: "canvasObject" }, at: Date.now() } as InteractionState);
          await wait(230);
        }
        for (let count = 1; count <= rest.length; count += 1) {
          lay([first!, ...rest.slice(0, count)]);
          await wait(260);
        }
        await wait(500);
      } finally {
        leave();
      }
    },
    [leave, put, surface],
  );
  const face = work ? (
    <Surface id={surface} states={states} className="hw-written">
      <div ref={roomRef}>
        <InlineStudio key={work._id} work={work} instanceKey={work._id} label="Biology SL" className="sp-studio" compact={compact} onClose={onClose} />
      </div>
    </Surface>
  ) : null;
  return { work, lay, write, build, face };
}

