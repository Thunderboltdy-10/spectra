"use client";

import { useCallback, useRef, useState } from "react";
import type { ActorIdentity, InteractionState } from "@/features/spectra/collaboration/interaction-model";
import { InlineStudio } from "../../kit/inline-studio";
import { perform } from "../../kit/perform";
import { Surface, usePresence } from "../../kit/presence";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { WORKS } from "../../world/works";
import { LEO, SPECTRA, told } from "./how-world";
import { Thought, tone } from "./thought";

/*
 * One deck, three of you in it. Leo writes on a slide and asks for something,
 * and Spectra does it on the slide with its own cursor. The visitor can edit
 * the same slide while they do.
 */

type Deck = { slides: Array<{ id: string; objects: Array<{ id: string }> }> };
const SLIDES = (told(WORKS.deck).content as Deck).slides;
const STAGES = SLIDES.findIndex((slide) => slide.id === "s3");
/** It opens on the slide they are working on. */
const OPENED = {
  ...WORKS.deck,
  _id: "how-together",
  title: "Respiration, group presentation",
  content: { ...(WORKS.deck.content as object), slides: [...SLIDES.slice(STAGES), ...SLIDES.slice(0, STAGES)] },
} as typeof WORKS.deck;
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

export function Together() {
  const sceneRef = useRef<HTMLElement>(null);
  const studioRef = useRef<HTMLDivElement>(null);
  const { states, put, leave } = usePresence("how-together");
  const [deck, setDeck] = useState(OPENED);
  const mine = useRef(false);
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

  useLoop(sceneRef, {
    round: async (beat) => {
      const { wait, signal } = beat;
      for (let tries = 0; !studioRef.current?.querySelector('button[aria-label="Next slide"]') && tries < 50 && !signal.aborted; tries += 1) await wait(120);
      // The slide is the visitor's while they work on it.
      while (mine.current && !signal.aborted) {
        mine.current = false;
        await wait(20_000);
      }
      if (signal.aborted) return;
      const spectra = { surface: "how-together", show: (state: InteractionState | null) => put("henryAi", state), apply: (content: unknown) => (mine.current ? undefined : show(content)), wait, signal };
      at("maya", LEO, "s3-card-0", "I'll present this one");
      await wait(500);
      at("henryAi", SPECTRA, "s3-card-2", "Checking this against your notes");
      await wait(800);
      await perform(OPENED, START, ONE, SPECTRA, "how-one", spectra);
      await wait(500);
      await say("s3-title", "can you add the total?", beat);
      await wait(700);
      await perform(OPENED, ONE, TWO, SPECTRA, "how-two", spectra);
      await wait(700);
      leave("henryAi");
      await say("s3-title", "perfect, thanks", beat);
      await wait(2400);
      leave("maya");
      await wait(900);
      if (!mine.current) show(START);
      await wait(500);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="middle" {...tone("#ff8a5c", "#ff647f")} aria-labelledby="hw-together">
      <Thought id="hw-together" text="You can work on it together.">
        You, your friends and Spectra can be in the same artifact at the same time. Nobody has to send versions around.
      </Thought>
      <div className="hw-stage hw-together" onPointerDownCapture={() => { mine.current = true; }}>
        <Scaled width={1160} height={584} shortest={340} least={0.5}>
          <Surface id="how-together" states={states} className="hw-deck">
          <div ref={studioRef} className="hw-deck-studio">
            <InlineStudio work={deck} instanceKey="how-together" label="Library" className="sp-studio" />
          </div>
          </Surface>
        </Scaled>
      </div>
    </section>
  );
}
