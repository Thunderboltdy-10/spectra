"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import type { ActorIdentity, InteractionState } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { documentContentToProseMirrorJson } from "@/features/spectra/lenses/document-projection";
import { editorIn, waitForEditor } from "../../kit/doc-hand";
import { InlineStudio } from "../../kit/inline-studio";
import { perform } from "../../kit/perform";
import { Surface, usePresence } from "../../kit/presence";
import { pause } from "../../spectra/loop";
import { SPECTRA } from "../how-it-works/how-world";
import { answerTo, type Answering } from "./answers";
import { Chat, type AppId } from "./chat";
import { useTalk, type Wait } from "./talk";

/*
 * One conversation in ChatGPT or Claude with Spectra in it: what is said, and
 * what Spectra has open beside it, written there live. The page plays it, and
 * a visitor can take it over at any point.
 */

/** Ends what was playing when something else is asked. */
class Stopped extends Error {}
type Deck = { slides: Array<{ id: string; objects: Array<{ id: string }> }> };
type Clock = { wait: Wait; signal: AbortSignal };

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

/** An artifact that is written while it is looked at, by whoever is at it. */
export function useWritten(surface: string, onClose?: () => void) {
  const { states, put, leave } = usePresence(surface);
  const [work, setWork] = useState<SpectraArtifact | null>(null);
  const turn = useRef(0);
  const roomRef = useRef<HTMLDivElement>(null);
  const lay = useCallback((next: SpectraArtifact | null) => {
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
    <Surface id={surface} states={states} className="ca-written">
      <div ref={roomRef}>
        <InlineStudio key={work._id} work={work} instanceKey={work._id} label="Biology SL" className="sp-studio" onClose={onClose} />
      </div>
    </Surface>
  ) : null;
  return { work, lay, write, build, face };
}

export function useRoom(id: string) {
  const { lines, draft, setDraft, talk } = useTalk();
  const [open, setOpen] = useState(false);
  const shut = useCallback(() => setOpen(false), []);
  const { lay, write, build, face } = useWritten(id, shut);
  const running = useRef<AbortController | null>(null);

  /** Plays something in it; false when it was stopped for something else. */
  const play = useCallback(async (part: (clock: Clock) => Promise<void>, outer?: Clock) => {
    running.current?.abort();
    const own = new AbortController();
    running.current = own;
    const wait: Wait = async (ms) => {
      await (outer?.wait ?? pause)(ms);
      if (own.signal.aborted || outer?.signal.aborted) throw new Stopped();
    };
    try {
      await part({ wait, signal: own.signal });
      return true;
    } catch (reason) {
      if (reason instanceof Stopped) return false;
      throw reason;
    }
  }, []);
  const stop = useCallback(() => running.current?.abort(), []);

  const take = useCallback(() => {
    if (talk.take()) stop();
  }, [stop, talk]);

  const answering = useMemo<Answering>(
    () => ({
      talk,
      write,
      build,
      bring: (work) => {
        lay(work);
        setOpen(true);
      },
      open: () => setOpen(true),
    }),
    [build, lay, talk, write],
  );
  const reset = useCallback(() => {
    setOpen(false);
    talk.start();
  }, [talk]);
  /** Someone asks for something, and it is done. */
  const ask = useCallback((text: string, outer?: Clock) => play(async (clock) => {
    talk.send(text);
    await answerTo(text)(answering, clock);
  }, outer), [answering, play, talk]);

  return { lines, draft, setDraft, talk, face, open, shut, play, take, stop, ask, reset, answering };
}

export function Room({ app, title, room, foot }: { app: AppId; title: string; room: ReturnType<typeof useRoom>; foot?: ReactNode }) {
  return (
    <>
      <Chat app={app} title={title} lines={room.lines} draft={room.draft} onDraft={room.setDraft} onSend={(text) => void room.ask(text)} onTake={room.take} beside={room.face} open={room.open} onShut={room.shut} />
      {foot}
    </>
  );
}
