"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";

/* A conversation, told line by line: what is typed, what is sent, and the answer as it streams in. */

export type Line = { id: number } & ({ who: "you"; text: string } | { who: "it"; text: string; done: boolean } | { who: "app"; node: ReactNode } | { who: "wait" });
export type Wait = (ms: number) => Promise<void>;
export type Talk = {
  type: (text: string, wait: Wait) => Promise<void>;
  /** Someone puts their own words in the box: what was being typed there goes. False when nothing was. */
  take: () => boolean;
  /** Sends it, and the answer is waited for. */
  send: (text: string) => void;
  say: (text: string, wait: Wait) => Promise<void>;
  /** Something of Spectra's, drawn in the conversation. */
  put: (node: ReactNode) => void;
  /** Starts the conversation again, with these lines in it. */
  start: (lines?: Told[]) => void;
};
type Told = { you: string } | { it: string } | { app: ReactNode };

export function useTalk() {
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const count = useRef(0);
  const typing = useRef(false);
  const talk = useMemo<Talk>(() => {
    const settled = (was: Line[]) => was.filter((line) => line.who !== "wait");
    return {
      type: async (text, wait) => {
        typing.current = true;
        for (let length = 1; length <= text.length && typing.current; length += 1) {
          setDraft(text.slice(0, length));
          await wait(text[length - 1] === " " ? 44 : 27);
        }
      },
      take: () => {
        const was = typing.current;
        typing.current = false;
        if (was) setDraft("");
        return was;
      },
      send: (text) => {
        typing.current = false;
        setDraft("");
        setLines((was) => [...settled(was), { id: count.current++, who: "you", text }, { id: count.current++, who: "wait" }]);
      },
      say: async (text, wait) => {
        const id = count.current++;
        const words = text.split(/(?<= )/);
        for (let length = 1; length <= words.length; length += 1) {
          const line: Line = { id, who: "it", text: words.slice(0, length).join(""), done: length === words.length };
          setLines((was) => (length === 1 ? [...settled(was), line] : was.map((each) => (each.id === id ? line : each))));
          await wait(38);
        }
      },
      put: (node) => setLines((was) => [...settled(was), { id: count.current++, who: "app", node }]),
      start: (told = []) => {
        typing.current = false;
        setDraft("");
        setLines(told.map((each) => ({ id: count.current++, ...("you" in each ? { who: "you", text: each.you } : "it" in each ? { who: "it", text: each.it, done: true } : { who: "app", node: each.app }) }) as Line));
      },
    };
  }, []);
  return { lines, draft, setDraft, talk };
}
