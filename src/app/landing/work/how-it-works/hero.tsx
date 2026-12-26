"use client";

import { useRef, useState, type CSSProperties } from "react";
import { SuggestionRow } from "@/features/spectra/components/suggestion-row";
import type { IconName } from "@/components/icons";
import { useLoop } from "../../spectra/loop";
import { useGuide } from "./guide";
import { tone } from "./thought";

/*
 * The island first: what a student asks it, and it answering. The suggestions
 * are the app's own rows; each goes into the island by itself, round and
 * round, until the visitor asks something.
 */

type Ask = { text: string; why: string; look: { glyph: IconName; color: string; soft: string } };
const ASKS: Ask[] = [
  { text: "What do I have to do this week?", why: "It reads your ManageBac.", look: { glyph: "calendar", color: "#2f6fb0", soft: "#dfebf6" } },
  { text: "Make flashcards from my respiration notes", why: "It reads what you wrote.", look: { glyph: "flashcards", color: "#6a4fd0", soft: "#e8e2fa" } },
  { text: "Find time to write the lab report", why: "It knows your timetable.", look: { glyph: "clock", color: "#1f8a5b", soft: "#dcf1e6" } },
];
const TITLE = "This is how you work in Spectra.".split(" ");

export function Hero() {
  const ref = useRef<HTMLElement>(null);
  const guide = useGuide();
  const [at, setAt] = useState<number | null>(null);
  const mine = useRef<AbortController | null>(null);
  const rowOf = (index: number) => ref.current?.querySelectorAll<HTMLElement>(".suggestion-row-title")[index] ?? null;

  const press = (index: number) => {
    mine.current?.abort();
    mine.current = new AbortController();
    guide.taken.current = true;
    setAt(index);
    void guide.ask(ASKS[index]!.text, { from: rowOf(index), signal: mine.current.signal });
  };

  useLoop(ref, {
    threshold: 0.45,
    open: async ({ wait }) => wait(1300),
    round: async ({ wait, signal, round }) => {
      // The visitor's own question stays until they have been away from it a while.
      while (guide.taken.current && !signal.aborted) {
        guide.taken.current = false;
        await wait(12_000);
      }
      if (signal.aborted) return;
      const index = round % ASKS.length;
      setAt(index);
      await wait(360);
      await guide.ask(ASKS[index]!.text, { from: rowOf(index), signal });
      await wait(3600);
      if (guide.taken.current) return;
      setAt(null);
      await guide.clear();
      await wait(500);
    },
  });

  return (
    <section ref={ref} className="hw-hero" {...tone("#4f9fe6", "#9176e8")}>
      <div className="hw-hero-copy">
        <h1>
          {TITLE.map((word, index) => (
            <span key={index} style={{ "--i": index, "--hue": index < 4 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
              {word}{" "}
            </span>
          ))}
        </h1>
        <p>Ask for what you need. Spectra does it with your own notes, classes and deadlines.</p>
        <ul className="suggestion-rows hw-asks">
          {ASKS.map((ask, index) => (
            <div key={ask.text} data-on={at === index || undefined}>
              <SuggestionRow look={ask.look} title={ask.text} why={ask.why} action="Ask" onPress={() => press(index)} />
            </div>
          ))}
        </ul>
      </div>
      <div className="hw-isle-place" data-isle-place aria-hidden />
    </section>
  );
}
