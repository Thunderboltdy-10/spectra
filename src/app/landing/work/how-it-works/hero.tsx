/* eslint-disable spectra/no-raw-hex-in-styles -- The landing draws its own colours, the same in any theme. */
"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { IconName } from "@/components/icons";
import { SuggestionRow } from "@/features/spectra/components/suggestion-row";
import { WhenReady } from "@/features/spectra/showcase/showcase-provider";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { InlineStudio } from "../../kit/inline-studio";
import { islandField } from "../../kit/landing-island";
import { useWorld } from "../../kit/world-context";
import { PEOPLE, useHands, type Hand } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import type { Reply } from "../../world/replies";
import { LAB_BLOCK, type WireItem } from "../../world/school";
import { TODAY } from "../../world/story";
import { WORKS } from "../../world/works";
import { CalendarApplication, blocksIn } from "./calendar";
import { GuideProvider, Isle, useGuide } from "./guide";
import { told } from "./how-world";
import { LAB_TIME } from "./island-replies";
import { useTheirs } from "./theirs";
import { tone } from "./thought";
import { useWritten } from "./written";

/*
 * Spectra as it is: the page you are on, the island in front of it, and
 * Spectra doing what you ask on that page. It asks by itself, round and
 * round, until the visitor asks something.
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

const DAY = 24 * HOUR * 60_000;
type Spot = [number, number];

/** Where the calendar draws a time, from the corner of the stage it stands on. */
function spotOf(root: HTMLElement | null, time: number): Spot | null {
  const stage = root?.closest(".hw-top")?.getBoundingClientRect();
  const hours = root?.querySelector("[data-calendar-hours]")?.getBoundingClientRect();
  const heads = [...(root?.querySelectorAll(".spectra-calendar-day-head") ?? [])];
  const today = heads.findIndex((head) => head.classList.contains("is-today"));
  const midnight = (of: number) => new Date(of).setHours(0, 0, 0, 0);
  const column = heads[today + Math.round((midnight(time) - midnight(TODAY)) / DAY)]?.getBoundingClientRect();
  if (!stage || !hours || !column || today < 0) return null;
  return [column.left - stage.left + column.width / 2, hours.top - stage.top + ((time - midnight(time)) / DAY) * hours.height];
}

/** What the deck starts from: one card with nothing on it yet. */
type Cards = { cards: Array<{ id: string; front: string; back: string }> };
const DECK = told(WORKS.cards).content as Cards;
const BLANK = { ...DECK, cards: [{ ...DECK.cards[0]!, front: "", back: "" }] };
const NEW_DECK = { ...told(WORKS.cards), content: BLANK } as SpectraArtifact;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function Hero() {
  /** What is on the page behind the island: the notes and the deck beside them, or the calendar. */
  const [page, setPage] = useState<Page>("notes");
  const [made, setMade] = useState(false);
  const world = useWorld();
  const heard = useRef<Heard>({ start: () => undefined, answer: () => undefined });
  return (
    <GuideProvider onStart={(reply) => heard.current.start(reply)} onAnswer={(reply) => heard.current.answer(reply)}>
      <Top page={page} made={made} onPage={setPage} onMade={setMade} heard={heard} world={world} />
    </GuideProvider>
  );
}
type Heard = { start: (reply: Reply) => void; answer: (reply: Reply) => void };

function Top({ page, made, onPage, onMade, heard, world }: { page: Page; made: boolean; onPage: (page: Page) => void; onMade: (made: boolean) => void; heard: { current: Heard }; world: ReturnType<typeof useWorld> }) {
  const ref = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const guide = useGuide();
  const theirs = useTheirs();
  const { layer, hand } = useHands();
  const { work: deck, lay, write, face } = useWritten("how-top-deck");
  const [at, setAt] = useState<number | null>(null);
  const mine = useRef<AbortController | null>(null);
  /** Spectra on the page, from when it is asked until it is done. */
  const acting = useRef<{ key: string; stop: AbortController; spectra: Hand } | null>(null);
  const rowOf = (index: number) => ref.current?.querySelectorAll<HTMLElement>(".suggestion-row-title")[index] ?? null;
  const leave = () => {
    acting.current?.stop.abort();
    acting.current?.spectra.remove();
    acting.current = null;
  };
  const reset = () => {
    leave();
    onMade(false);
    world.unplace(BLOCK.id);
  };
  useEffect(() => leave, []);
  // The deck is there before it is needed, out of sight.
  useEffect(() => {
    if (made && deck) return;
    const timer = window.setTimeout(() => lay(calm() ? told(WORKS.cards) : NEW_DECK), made ? 0 : 120);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new one is laid when the old one is put away, not when it is written in
  }, [lay, made]);

  /** While it works, it goes over the page: what it reads takes its light. */
  const start = async (reply: Reply) => {
    if (reply.key === "how-else" || !roomRef.current) return;
    leave();
    onPage(reply.key === "how-cards" ? "notes" : "calendar");
    if (reply.key !== "how-time") world.unplace(BLOCK.id);
    if (calm()) return;
    const stop = new AbortController();
    const spectra = hand(PEOPLE.spectra, stop.signal);
    acting.current = { key: reply.key, stop, spectra };
    const field = islandField();
    await pause(60);
    if (field && !stop.signal.aborted) await spectra.show(field, [0.12, 0.4]);
    if (stop.signal.aborted) return;
    if (reply.key === "how-cards") {
      spectra.say("Reading");
      for (const part of [...(notesRef.current?.querySelectorAll<HTMLElement>(".ProseMirror :is(h2, h3)") ?? [])].slice(0, 3)) {
        await spectra.move(part, { aim: [0.24, 0.6], ms: 340 });
        if (stop.signal.aborted) return;
        flash({ el: part, rx: 300, ry: 80, strength: 0.6, hues: [4.4, 6], hold: 380 });
        await pause(90);
      }
      return;
    }
    // Free time is in the afternoons, and what is due is due in the mornings. It looks along them, from tomorrow on.
    const free = reply.key === "how-time";
    spectra.say("Looking");
    if (!free) {
      calendarRef.current?.querySelector(".spectra-calendar-scroll")?.scrollTo({ top: 7.4 * HOUR, behavior: "smooth" });
      await pause(420);
    }
    const width = roomRef.current.offsetWidth;
    for (let ahead = 1; ahead <= 4; ahead += 1) {
      const spot = spotOf(calendarRef.current, TODAY + (ahead + (free ? 16.5 : 12) / 24) * DAY);
      if (spot && spot[0] < width) await spectra.move(spot, { ms: 300, overshoot: false });
      if (stop.signal.aborted) return;
      await pause(60);
    }
  };

  // Then the page shows what it did, whoever asked.
  const show = async (reply: Reply) => {
    // Only what has nothing to show on this page is answered in words.
    if (reply.key === "how-else") return;
    // Something else has been asked since.
    if (acting.current && acting.current.key !== reply.key) return;
    void guide.clear();
    const spectra = acting.current?.spectra;
    const over = acting.current?.stop.signal;
    if (reply.key === "how-cards") {
      onMade(true);
      spectra?.say("Making cards");
      if (!spectra || !over) return;
      await pause(300);
      await spectra.move(roomRef.current, { aim: [0.76, 0.4] });
      await pause(420);
      if (over.aborted) return;
      void spectra.hide();
      const first = { ...DECK, cards: DECK.cards.slice(0, 1) };
      await write(NEW_DECK, BLANK, first, { wait: pause, signal: over });
      if (!over.aborted) lay({ ...NEW_DECK, content: DECK }, true);
      return;
    }
    if (reply.key === "how-time") {
      const slot = spotOf(calendarRef.current, LAB_TIME);
      spectra?.say("Adding it");
      if (spectra && slot) await spectra.move(slot, { ms: 520 });
      if (over?.aborted) return;
      void spectra?.press({ light: false });
      world.place(BLOCK);
      await pause(120);
    }
    const names = reply.key === "how-time" ? [BLOCK.title] : [...DUE, BLOCK.title];
    for (const [index, name] of names.entries())
      for (const block of blocksIn(calendarRef.current, name)) {
        if (over?.aborted) return;
        const room = calendarRef.current!.getBoundingClientRect();
        const box = block.getBoundingClientRect();
        if (box.right > room.right + 8 || box.top < room.top || box.bottom > room.bottom) continue;
        if (reply.key !== "how-time" && spectra) {
          spectra.say("Due");
          await spectra.move(block, { ms: 460 });
        }
        flash({ el: block, rx: 170, ry: 110, strength: 0.7, hues: [2.6 + index, 3.6 + index], hold: 900 });
        block.animate([{ scale: reply.key === "how-time" ? 0.7 : 0.9 }, { scale: 1.08 }, { scale: 1 }], { duration: 620, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.1)" });
        await pause(380);
      }
    spectra?.say(null);
    await pause(500);
    if (!over?.aborted) void spectra?.hide();
  };
  useEffect(() => void (heard.current = { start: (reply) => void start(reply), answer: (reply) => void show(reply) }));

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
      await wait(250);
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
      await wait(round ? 420 : 60);
      if (theirs.now()) return;
      const answer = await guide.ask(ASKS[index]!.text, { from: rowOf(index), signal });
      if (!answer) return wait(5000);
      await wait(4600);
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
          <WhenReady>
            <div ref={notesRef} className="hw-top-page" data-open={page === "notes" || undefined} inert={page !== "notes"}>
              <InlineStudio work={WORKS.notes} instanceKey="how-top-notes" label="Biology SL" className="sp-studio" />
              <div className="hw-top-beside" data-open={made || undefined} inert={!made}>
                {face}
              </div>
            </div>
            <div ref={calendarRef} className="hw-top-page sp-calendar" data-open={page === "calendar" || undefined} inert={page !== "calendar"}>
              {page === "calendar" ? <CalendarApplication startAt={TODAY} still /> : null}
            </div>
          </WhenReady>
        </Window>
        <WhenReady><Isle /></WhenReady>
        {layer}
      </div>
    </section>
  );
}
