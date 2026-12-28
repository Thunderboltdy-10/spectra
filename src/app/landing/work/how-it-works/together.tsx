"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ActorIdentity, InteractionState } from "@/features/spectra/collaboration/interaction-model";
import { InlineStudio } from "../../kit/inline-studio";
import { perform } from "../../kit/perform";
import { Surface, usePresence } from "../../kit/presence";
import { PEOPLE, useHands, type Hand } from "../../spectra/hands";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { LEO, PRESENTATION, SPECTRA } from "./how-world";
import { Thought, tone } from "./thought";

/*
 * One deck, three of you in it. Leo writes on a slide and asks for something,
 * and Spectra does it on the slide with its own cursor. The visitor can edit
 * the same slide while they do. Their cursors come in from the sides with the
 * scroll, so they are at work by the time the deck is in the middle.
 */

type Deck = { slides: Array<{ id: string; objects: Array<{ id: string }> }> };
const SLIDES = (PRESENTATION.content as Deck).slides;
const STAGES = SLIDES.findIndex((slide) => slide.id === "s3");
/** It opens on the slide they are working on. */
const OPENED = {
  ...PRESENTATION,
  _id: "how-together",
  title: "Respiration, group presentation",
  content: { ...(PRESENTATION.content as object), slides: [...SLIDES.slice(STAGES), ...SLIDES.slice(0, STAGES)] },
} as typeof PRESENTATION;
const START = OPENED.content as Deck;

/** The deck with one text saying something else. */
function withText(deck: Deck, object: string, from: string, to: string): Deck {
  const swap = (value: unknown): unknown =>
    value === from ? to : Array.isArray(value) ? value.map(swap) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, swap(entry)])) : value;
  return { ...deck, slides: deck.slides.map((slide) => ({ ...slide, objects: slide.objects.map((entry) => (entry.id === object ? (swap(entry) as typeof entry) : entry)) })) };
}
const ONE = withText(START, "s3-yield-2", "2 ATP, 6 NADH", "2 ATP, 6 NADH, 2 FADH2");
const TWO = withText(ONE, "s3-title", "Four stages", "Four stages, about 32 ATP");
const pathOf = (object: string) => `/slides/0/objects/${START.slides[0]!.objects.findIndex((entry) => entry.id === object)}`;

/** Where each cursor comes in to, and from which side. */
const ENTER = [
  { object: "s3-card-0", side: -1, aim: [0.72, 0.6] },
  { object: "s3-card-2", side: 1, aim: [0.72, 0.6] },
] as const;

export function Together() {
  const sceneRef = useRef<HTMLElement>(null);
  const studioRef = useRef<HTMLDivElement>(null);
  const { states, put, leave } = usePresence("how-together");
  const [deck, setDeck] = useState(OPENED);
  const mine = useRef(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  /** Called to have both cursors at the deck, wherever the scroll is; resolves once they are. */
  const arrive = useRef<() => Promise<void>>(async () => undefined);
  const show = useCallback((content: unknown) => setDeck((was) => ({ ...was, content, updatedAt: was.updatedAt + 1 })), []);

  const at = (who: "maya" | "henryAi", actor: ActorIdentity, object: string, note?: string) =>
    put(who, { v: 2, actor, act: { kind: "focus" }, lifecycle: "active", target: { artifactId: "how-together", path: pathOf(object), primitive: "canvasObject" }, note, at: Date.now() } as InteractionState);
  const say = async (object: string, note: string, { wait }: Beat) => {
    for (let length = 1; length < note.length; length += 2) {
      at("maya", LEO, object, note.slice(0, length));
      await wait(30);
    }
    at("maya", LEO, object, note);
  };

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let hands: Hand[] = [];
    let raf = 0;
    let hurried = 0;
    let there: () => void = () => undefined;
    const arrived = new Promise<void>((resolve) => (there = resolve));
    const leaveHands = () => {
      for (const each of hands) each.remove();
      hands = [];
    };
    const draw = () => {
      raf = 0;
      const box = stage.getBoundingClientRect();
      const height = window.innerHeight;
      const along = Math.max((height - box.top) / (height * 0.62), hurried ? (performance.now() - hurried) / 620 : 0);
      if (along <= 0 || !stage.querySelector("[data-spectra-target]")) return hurried ? ask() : undefined;
      if (!hands.length) hands = [hand(PEOPLE.leo), hand(PEOPLE.spectra)];
      ENTER.forEach(({ object, side, aim }, index) => {
        const k = 1 - Math.pow(1 - Math.min(1, along), 2.4);
        const target = stage.querySelector(`[data-spectra-target="${pathOf(object)}"]`)?.getBoundingClientRect();
        const to = target ? [target.left - box.left + target.width * aim[0], target.top - box.top + target.height * aim[1]] : [box.width * (0.4 + index * 0.25), box.height * 0.5];
        const from = side < 0 ? -box.left - 90 : window.innerWidth - box.left + 20;
        hands[index]!.stand([from + (to[0]! - from) * k, to[1]! + (1 - k) * (index ? -190 : 150)], side * -10 * Math.sin(Math.PI * k));
      });
      if (along < 1) return hurried ? ask() : undefined;
      window.removeEventListener("scroll", ask);
      there();
    };
    const ask = () => void (raf ||= requestAnimationFrame(draw));
    arrive.current = async () => {
      hurried ||= performance.now();
      ask();
      await arrived;
      window.setTimeout(leaveHands, 90);
    };
    window.addEventListener("scroll", ask, { passive: true });
    ask();
    return () => {
      window.removeEventListener("scroll", ask);
      cancelAnimationFrame(raf);
      leaveHands();
    };
  }, [hand]);

  useLoop(sceneRef, {
    threshold: 0.24,
    round: async (beat) => {
      const { wait, signal } = beat;
      for (let tries = 0; !studioRef.current?.querySelector("[data-spectra-target]") && tries < 50 && !signal.aborted; tries += 1) await wait(120);
      // The slide is the visitor's while they work on it.
      while (mine.current && !signal.aborted) {
        mine.current = false;
        await wait(20_000);
      }
      if (signal.aborted) return;
      const spectra = { surface: "how-together", show: (state: InteractionState | null) => put("henryAi", state), apply: (content: unknown) => (mine.current ? undefined : show(content)), wait, signal };
      await arrive.current();
      at("maya", LEO, "s3-card-0", "I'll present this one");
      at("henryAi", SPECTRA, "s3-card-2", "Checking this against your notes");
      await wait(620);
      await perform(OPENED, START, ONE, SPECTRA, "how-one", spectra);
      await wait(500);
      await say("s3-title", "can you add the total?", beat);
      await wait(700);
      await perform(OPENED, ONE, TWO, SPECTRA, "how-two", spectra);
      await wait(700);
      leave("henryAi");
      await say("s3-title", "perfect, thanks", beat);
      await wait(1800);
      leave("maya");
      await wait(600);
      if (!mine.current) show(START);
      await wait(500);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="middle" {...tone("#ff8a5c", "#ff647f")} aria-labelledby="hw-together">
      <Thought id="hw-together" text="You can work on it together.">
        You, your friends and Spectra can be in the same artifact at the same time. Nobody has to send versions around.
      </Thought>
      <div ref={stageRef} className="hw-stage hw-together" onPointerDownCapture={() => { mine.current = true; }}>
        <Scaled width={1160} height={584} shortest={340} least={0.5}>
          <Surface id="how-together" states={states} className="hw-deck">
          <div ref={studioRef} className="hw-deck-studio">
            <InlineStudio work={deck} instanceKey="how-together" label="Library" className="sp-studio" />
          </div>
          </Surface>
        </Scaled>
        {layer}
      </div>
    </section>
  );
}
