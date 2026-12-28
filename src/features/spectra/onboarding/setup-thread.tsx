"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { cn } from "@/lib/utils";
import { KeepableFigures } from "../components/reply-blocks";
import { SAID_BUBBLE } from "../components/said-bubble";
import { SpectraRichContent } from "../components/spectra-rich-content";
import { useSpectraMotion } from "../motion";
import { useRevealPreferences } from "../runs/streaming/use-streaming-reveal";

/*
 * Setup's thread: written words, said the way any reply is. They arrive a
 * little at a time through the same renderer as Spectra's own replies, so
 * text streams and a figure draws itself line by line; nothing pops in done.
 */

/** Characters a second: words at a pace to read along with, a figure's markup as fast as it is drawn. */
const WORDS_A_SECOND = 210;
const DRAWN_A_SECOND = 1_500;
/** The moment before it starts, as a reply has. */
const THINKING_MS = 520;

/** Whether each character is in a fenced figure, as the places where that changes. */
function stretches(text: string) {
  const list: { end: number; drawn: boolean }[] = [];
  let at = 0;
  let drawn = false;
  for (const match of text.matchAll(/```/g)) {
    const end = match.index + (drawn ? 3 : 0);
    list.push({ end, drawn });
    at = end;
    drawn = !drawn;
  }
  if (at < text.length) list.push({ end: text.length, drawn });
  return list;
}

/** How much of the text has been said after this long. */
export function saidAfter(text: string, ms: number) {
  let left = ms / 1000;
  let at = 0;
  for (const { end, drawn } of stretches(text)) {
    const rate = drawn ? DRAWN_A_SECOND : WORDS_A_SECOND;
    const needs = (end - at) / rate;
    if (left < needs) return Math.floor(at + left * rate);
    left -= needs;
    at = end;
  }
  return text.length;
}

/** One reply. `live` is said now, once `ready`; otherwise it is there whole. */
export function SpokenReply({ text, live, ready = true, onSaid }: { text: string; live: boolean; ready?: boolean; onSaid?: () => void }) {
  const motion = useSpectraMotion();
  const { streamingReveal } = useRevealPreferences();
  const atOnce = !live || motion.reduced || motion.disabled || !streamingReveal;
  const [said, setSaid] = useState(atOnce ? text.length : 0);
  const finished = useEffectEvent(() => onSaid?.());

  useEffect(() => {
    if (!live || !ready) return;
    if (atOnce) {
      setSaid(text.length);
      const timer = window.setTimeout(finished, 0);
      return () => window.clearTimeout(timer);
    }
    let frame = 0;
    const from = performance.now() + THINKING_MS;
    const step = (now: number) => {
      const next = now < from ? 0 : saidAfter(text, now - from);
      setSaid(next);
      if (next < text.length) frame = requestAnimationFrame(step);
      else finished();
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [atOnce, live, ready, text]);

  const whole = !live || said >= text.length;
  if (live && !said)
    return (
      <p className="setup-thinking" role="status">
        <PrismLoader size={16} optics="working" />
        <span className="sr-only">Spectra is writing</span>
      </p>
    );
  return (
    <div className={whole ? undefined : "spectra-stream-active"} aria-busy={!whole || undefined}>
      <KeepableFigures.Provider value={false}>
        <SpectraRichContent reply content={whole ? text : text.slice(0, said)} streaming={!whole} className="text-body leading-7 text-[var(--text-primary)]" />
      </KeepableFigures.Provider>
    </div>
  );
}

/** What the person answered, as their message. */
export function SaidByYou({ children }: { children: ReactNode }) {
  return (
    <div className="setup-you">
      <div className={SAID_BUBBLE}>{children}</div>
    </div>
  );
}

/** The thread's column: it keeps its newest words in view, unless someone has scrolled up to read. */
export function ThreadScroll({ children, className }: { children: ReactNode; className?: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const follows = useRef(true);
  const was = useRef(0);
  useLayoutEffect(() => {
    const box = scroller.current;
    const inside = column.current;
    if (!box || !inside || typeof ResizeObserver === "undefined") return;
    const keep = () => {
      if (follows.current) box.scrollTop = box.scrollHeight;
    };
    keep();
    const observer = new ResizeObserver(keep);
    observer.observe(inside);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={scroller}
      className={cn("setup-scroll", className)}
      onScroll={(event) => {
        const box = event.currentTarget;
        const below = box.scrollHeight - box.scrollTop - box.clientHeight;
        // Only a scroll up lets go: the thread growing by itself also leaves something below for a moment.
        if (below < 80) follows.current = true;
        else if (box.scrollTop < was.current - 2) follows.current = false;
        was.current = box.scrollTop;
      }}
    >
      <div ref={column} className="setup-column">
        {children}
      </div>
    </div>
  );
}

/** Read out once a reply is whole: its words without its drawing. */
export function useReadOut(text: string) {
  return useMemo(() => text.replace(/```[^]*?```/g, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim(), [text]);
}
