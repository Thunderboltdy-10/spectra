"use client";

import { useEffect, useMemo, useRef, type RefObject, type SyntheticEvent } from "react";
import { spectraBus } from "@/features/spectra/events";
import type { Beat } from "../../spectra/loop";

/*
 * What the page does by itself, and what the visitor does, on the same parts.
 * From their first press or key in one it is theirs, until they have let it
 * be for a while.
 */

const LET_BE = 40_000;

export function useTheirs() {
  const last = useRef(0);
  return useMemo(() => {
    const touch = (event: SyntheticEvent) => {
      if (event.isTrusted) last.current = performance.now();
    };
    return {
      on: { onPointerDownCapture: touch, onKeyDownCapture: touch },
      /** Whether the visitor has it now. */
      now: () => last.current > 0,
      /** Gives it back to the page, as when they pick what to be shown. */
      back: () => void (last.current = 0),
      /** Waits for them to be done; false where nobody was using it. */
      async done({ wait, signal }: Pick<Beat, "wait" | "signal">) {
        if (!last.current) return false;
        while (!signal.aborted && last.current && performance.now() - last.current < LET_BE) await wait(400);
        last.current = 0;
        return true;
      },
    };
  }, []);
}

/** Where the last press was, kept as it was then: what was pressed may be gone by the time it is answered. */
let pressed: EventTarget[] = [];
if (typeof document !== "undefined") document.addEventListener("click", (event) => void (pressed = event.composedPath()), { capture: true });

type Asked = { text?: string; prompt?: string };
/**
 * What a press inside `ref` opens or asks for. In the app the shell around a
 * page answers these; here the scene the press was in does.
 */
export function usePresses(ref: RefObject<HTMLElement | null>, { onOpen, onAsk }: { onOpen?: (workId: string) => void; onAsk?: (text: string) => void }) {
  const latest = useRef({ onOpen, onAsk });
  useEffect(() => void (latest.current = { onOpen, onAsk }));
  useEffect(() => {
    const here = () => ref.current !== null && pressed.includes(ref.current);
    const opens = spectraBus.handle("work.open", ({ workId }) => {
      if (here()) latest.current.onOpen?.(workId);
      return { status: "completed", message: "Opened." };
    });
    // What is asked of a work's chat is answered by the scene, so there is no chat to go to.
    const chats = spectraBus.handle("run.openConversation", () => ({ status: "completed", message: "Opened." }));
    const asks = spectraBus.on("island.compose", (given: Asked) => {
      if (here() && given.text) latest.current.onAsk?.(given.text);
    });
    return () => {
      opens();
      chats();
      asks();
    };
  }, [ref]);
}
