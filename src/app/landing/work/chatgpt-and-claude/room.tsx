"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { pause } from "../../spectra/loop";
import { useWritten, type Clock } from "../how-it-works/written";
import { answerTo, type Answering } from "./answers";
import { SpectraHere, type Front } from "./beside";
import { Chat, type AppId } from "./chat";
import { useTalk, type Wait } from "./talk";

/*
 * One conversation in ChatGPT or Claude with Spectra in it: what is said, and
 * what Spectra has open beside it, written there live. The page plays it, and
 * a visitor can take it over at any point.
 */

/** Ends what was playing when something else is asked. */
class Stopped extends Error {}

export function useRoom(id: string) {
  const { lines, draft, setDraft, talk } = useTalk();
  const [open, setOpen] = useState(false);
  // What Spectra has in front beside it: the Library, or what was opened from it or from the chat.
  const [front, setFront] = useState<Front>("work");
  const shut = useCallback(() => setOpen(false), []);
  const away = useCallback(() => setFront("library"), []);
  const { work, lay, write, build, face } = useWritten(id, away);
  const running = useRef<AbortController | null>(null);

  /** Plays something in it; false when it was stopped for something else. */
  const play = useCallback(async (part: (clock: Clock) => Promise<void>, outer?: Clock) => {
    running.current?.abort();
    const own = new AbortController();
    running.current = own;
    const gone = new Promise<void>((resolve) => own.signal.addEventListener("abort", () => resolve()));
    const wait: Wait = async (ms) => {
      await Promise.race([(outer?.wait ?? pause)(ms), gone]);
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
        setFront("work");
        setOpen(true);
      },
      open: () => {
        setFront("work");
        setOpen(true);
      },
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

  const beside = work ? (
    <SpectraHere work={work} front={front} onFront={setFront} onOpen={answering.bring} onShut={away}>
      {face}
    </SpectraHere>
  ) : null;
  return { lines, draft, setDraft, talk, beside, work, setFront, open, shut, play, take, stop, ask, reset, answering };
}

export function Room({ app, title, room, bare, alone, onSend = (text) => void room.ask(text) }: { app: AppId; title: string; room: ReturnType<typeof useRoom>; bare?: "sheet"; /** The chat is away, and Spectra has the whole window. */ alone?: boolean; onSend?: (text: string) => void }) {
  return <Chat app={app} title={title} bare={bare} alone={alone} lines={room.lines} draft={room.draft} onDraft={room.setDraft} onSend={onSend} onTake={room.take} beside={room.beside} open={room.open} onShut={room.shut} />;
}
