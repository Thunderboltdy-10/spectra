"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { IconName } from "@/components/icons";
import { SuggestionRow } from "@/features/spectra/components/suggestion-row";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { flash, shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import type { Reply } from "../../world/replies";
import { LAB_BLOCK, type WireItem } from "../../world/school";
import { TODAY } from "../../world/story";
import { WORKS } from "../../world/works";
import { CalendarApplication, blocksIn } from "./calendar";
import { GuideProvider, Isle, useGuide } from "./guide";
import { LAB_TIME } from "./island-replies";
import { useTheirs } from "./theirs";
import { tone } from "./thought";

/*
 * Spectra as it is: the page you are on, the island in front of it, and what
 * you ask for turning up on the page. It asks by itself, round and round,
 * until the visitor asks something.
 */

type Page = "notes" | "calendar";
type Ask = { text: string; page: Page; look: { glyph: IconName; color: string; soft: string } };
const ASKS: Ask[] = [
  { text: "Make flashcards from my respiration notes", page: "notes", look: { glyph: "flashcards", color: "#6a4fd0", soft: "#e8e2fa" } },
  { text: "Find time to write the lab report", page: "calendar", look: { glyph: "clock", color: "#1f8a5b", soft: "#dcf1e6" } },
  { text: "What do I have to do this week?", page: "calendar", look: { glyph: "calendar", color: "#2f6fb0", soft: "#dfebf6" } },
];
const TITLE = "This is how you work in Spectra.".split(" ");
const BLOCK: WireItem = { ...LAB_BLOCK, id: "how-top-lab", title: "Write the lab report", startAt: LAB_TIME, endAt: LAB_TIME + 75 * 60_000 };
const DUE = ["Unit test", "Problem set 4"];
const HOUR = 60;

export function Hero() {
  /** What is on the page behind the island: the deck beside the notes, or the time in the calendar. */
  const [page, setPage] = useState<Page>("notes");
  const [made, setMade] = useState(false);
  const world = useWorld();
  const answered = useRef<(reply: Reply) => void>(() => undefined);
  return (
    <GuideProvider onAnswer={(reply) => answered.current(reply)}>
      <Top page={page} made={made} onPage={setPage} onMade={setMade} answered={answered} world={world} />
    </GuideProvider>
  );
}

function Top({ page, made, onPage, onMade, answered, world }: { page: Page; made: boolean; onPage: (page: Page) => void; onMade: (made: boolean) => void; answered: { current: (reply: Reply) => void }; world: ReturnType<typeof useWorld> }) {
  const ref = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const guide = useGuide();
  const theirs = useTheirs();
  const [at, setAt] = useState<number | null>(null);
  const mine = useRef<AbortController | null>(null);
  const rowOf = (index: number) => ref.current?.querySelectorAll<HTMLElement>(".suggestion-row-title")[index] ?? null;
  const reset = () => {
    onMade(false);
    world.unplace(BLOCK.id);
  };

  // The page behind shows what the answer did, whoever asked.
  const show = async (reply: Reply) => {
    if (reply.key === "how-else") return;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    guide.fold();
    if (reply.key === "how-cards") {
      onPage("notes");
      onMade(true);
      return;
    }
    onPage("calendar");
    if (reply.key === "how-time") world.place(BLOCK);
    await new Promise((resolve) => setTimeout(resolve, 420));
    const names = reply.key === "how-time" ? [BLOCK.title] : [...DUE, BLOCK.title];
    for (const [index, name] of names.entries())
      for (const block of blocksIn(calendarRef.current, name)) {
        flash({ el: block, rx: 170, ry: 110, strength: 0.7, hues: [2.6 + index, 3.6 + index], hold: 700 });
        block.animate([{ scale: 0.86 }, { scale: 1.07 }, { scale: 1 }], { duration: 700, delay: index * 160, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.1)" });
      }
  };
  useEffect(() => void (answered.current = (reply) => void show(reply)));

  const press = (index: number) => {
    mine.current?.abort();
    mine.current = new AbortController();
    setAt(index);
    reset();
    onPage(ASKS[index]!.page);
    void guide.ask(ASKS[index]!.text, { from: rowOf(index), signal: mine.current.signal });
  };

  useEffect(() => {
    if (roomRef.current) shine("how-top", { el: roomRef.current, at: [0.5, 1], rx: 620, ry: 260, strength: 0.42, hues: page === "notes" ? [4.4, 5.6] : [2.8, 4.2], flow: 0.5, ease: 1200 });
  }, [page]);
  // The calendar opens on the afternoon, where there is time.
  useEffect(() => {
    if (page !== "calendar") return;
    const timer = window.setInterval(() => {
      const scroller = calendarRef.current?.querySelector(".spectra-calendar-scroll");
      if (!scroller || !calendarRef.current?.querySelector(".spectra-calendar-block")) return;
      window.clearInterval(timer);
      scroller.scrollTo({ top: 11.7 * HOUR });
    }, 60);
    return () => window.clearInterval(timer);
  }, [page]);

  useLoop(ref, {
    threshold: 0.3,
    open: async ({ wait, still }) => {
      if (still) onMade(true);
      await wait(1500);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      if (await theirs.done(beat)) {
        setAt(null);
        await guide.clear();
      }
      if (signal.aborted) return;
      const index = round % ASKS.length;
      reset();
      setAt(index);
      onPage(ASKS[index]!.page);
      await wait(900);
      if (theirs.now()) return;
      const answer = await guide.ask(ASKS[index]!.text, { from: rowOf(index), signal });
      if (!answer) return wait(5000);
      await wait(6400);
      if (theirs.now()) return;
      setAt(null);
      await guide.clear();
      await wait(400);
    },
  });

  return (
    <section ref={ref} className="hw-hero" {...tone("#4f9fe6", "#9176e8")} {...theirs.on}>
      <div className="hw-hero-copy">
        <h1>
          {TITLE.map((word, index) => (
            <span key={index} style={{ "--i": index, "--hue": index < 4 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
              {word}{" "}
            </span>
          ))}
        </h1>
        <p>Ask for what you need. Spectra does it with your own notes, classes and deadlines.</p>
      </div>
      <ul className="suggestion-rows hw-asks" data-small>
        {ASKS.map((ask, index) => (
          <div key={ask.text} data-on={at === index || undefined}>
            <SuggestionRow small look={ask.look} title={ask.text} action="Ask" onPress={() => press(index)} />
          </div>
        ))}
      </ul>
      <div ref={roomRef} className="hw-top">
        <Window at="library" width={1080} height={880} shortest={600} label="Spectra">
          <div className="hw-top-page" data-open={page === "notes" || undefined} inert={page !== "notes"}>
            <InlineStudio work={WORKS.notes} instanceKey="how-top-notes" label="Biology SL" className="sp-studio" />
            <div className="hw-top-beside" data-open={made || undefined} inert={!made}>
              {made ? <InlineStudio work={WORKS.cards} instanceKey="how-top-cards" label="Biology SL" className="sp-studio" /> : null}
            </div>
          </div>
          <div ref={calendarRef} className="hw-top-page sp-calendar" data-open={page === "calendar" || undefined} inert={page !== "calendar"}>
            {page === "calendar" ? <CalendarApplication startAt={TODAY} still /> : null}
          </div>
        </Window>
        <Isle />
      </div>
    </section>
  );
}
