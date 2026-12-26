"use client";

import { useRef } from "react";
import { showOverview } from "@/features/spectra/work-units/open-work";
import { PEOPLE, useHands } from "../../spectra/hands";
import { flash } from "../../spectra/light/light";
import { pause, useLoop } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { LAB_CRITERIA, LAB_REPORT } from "./how-works";
import { YOU } from "./how-world";
import { useTheirs } from "./theirs";
import { Thought, tone } from "./thought";
import { WorkRoom } from "./work-room";

/*
 * A piece of work, open. A hand goes through what is in it until the visitor
 * does.
 */

const UNIT = "unit-lab";
const TOUR = ["Yeast lab results", "Lab report criteria", "Yeast lab report"];

/** The line in an open editor that says this, once it is drawn. */
async function lineWith(room: HTMLElement, words: string) {
  for (let tries = 0; tries < 60; tries += 1) {
    const lines = [...room.querySelectorAll<HTMLElement>(".hw-work-file[data-open] .ProseMirror :is(p, li)")];
    const line = lines.filter((each) => each.textContent?.includes(words)).pop();
    if (line) return line;
    await pause(120);
  }
  return null;
}

export function OpenWork() {
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const theirs = useTheirs();

  /** Asked to check the draft: it stands beside what it is judged by, and Spectra points at what is missing. */
  const check = async (beside: (left: string, right: string) => void) => {
    beside(LAB_REPORT._id, LAB_CRITERIA._id);
    const says = await lineWith(roomRef.current!, "uses your numbers");
    const lacks = await lineWith(roomRef.current!, "Yeast respires faster");
    if (!says || !lacks) return;
    const spectra = hand(PEOPLE.spectra);
    for (const [line, note] of [[says, "asks for your numbers"], [lacks, "they are not in it yet"]] as const) {
      await spectra.move(line, { aim: [0.3, 0.9] });
      spectra.say(note);
      flash({ el: line, rx: 240, ry: 70, strength: 0.5, hues: [4.6, 5.6], hold: 900 });
      await pause(2200);
    }
    await pause(1600);
    await spectra.hide();
    spectra.remove();
  };

  useLoop(sceneRef, {
    threshold: 0.35,
    open: ({ wait }) => wait(1200),
    round: async (beat) => {
      const { wait, signal } = beat;
      if (await theirs.done(beat)) showOverview(UNIT, true);
      const tab = (name: string | null) =>
        [...(roomRef.current?.querySelectorAll<HTMLElement>(".work-tab") ?? [])].find((each) => (name ? !each.hasAttribute("data-page") && each.textContent?.trim() === name : each.hasAttribute("data-page")));
      await wait(3400);
      const you = hand(YOU, signal);
      for (const name of [...TOUR, null]) {
        const target = tab(name);
        if (theirs.now() || signal.aborted || !target) break;
        await you.move(target, { aim: [0.5, 0.6] });
        if (theirs.now() || signal.aborted) break;
        await you.press();
        target.click();
        await wait(name ? 3400 : 200);
      }
      await you.hide();
      you.remove();
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="right" {...tone("#9176e8", "#4f9fe6")} aria-labelledby="hw-work">
      <div className="hw-copy">
        <Thought id="hw-work" text="Open the work and carry on.">
          Your draft, the criteria and your results are next to each other. It remembers where you stopped and says what to do next.
        </Thought>
      </div>
      <div ref={roomRef} className="hw-stage hw-window" {...theirs.on}>
        <Window at="library" width={1100} height={680} shortest={520} label="A piece of work in Spectra">
          <WorkRoom unitId={UNIT} at="work" onAsk={(_, beside) => void check(beside)} />
        </Window>
        {layer}
      </div>
    </section>
  );
}
