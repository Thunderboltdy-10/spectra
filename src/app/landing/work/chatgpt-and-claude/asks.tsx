"use client";

import { useRef } from "react";
import { flash } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Chrome } from "../outside/chrome";
import { ASKS } from "./answers";
import { APPS, AppMark, type AppId } from "./chat";
import { Room, useRoom } from "./room";

/*
 * What only the student's own things can answer, asked in both: what is due,
 * what their notes say, their flashcards. Each keeps its own time, and
 * anyone can ask one of them something else.
 */

const PARTS: Record<AppId, { title: string; asks: string[]; late: number }> = {
  chatgpt: { title: "This week", asks: [ASKS.due, ASKS.cards], late: 0 },
  claude: { title: "Respiration", asks: [ASKS.oxygen, ASKS.due], late: 2600 },
};

export function Asks() {
  return (
    <section className="hw-scene" data-lay="middle" {...tone("#ffab4a", "#4f9fe6")} aria-labelledby="ca-asks">
      <Thought id="ca-asks" text="Now they know your classes.">
        What is due on ManageBac, what you wrote in your notes, the cards you keep getting wrong. Ask, and the answer comes from your own things.
      </Thought>
      <div className="hw-stage ca-pair">
        <One app="chatgpt" />
        <One app="claude" />
      </div>
    </section>
  );
}

function One({ app }: { app: AppId }) {
  const ref = useRef<HTMLDivElement>(null);
  const room = useRoom(`ca-asks-${app}`);
  const theirs = useTheirs();
  const { title, asks, late } = PARTS[app];

  useLoop(ref, {
    threshold: 0.3,
    open: async ({ wait, still, signal }: Beat) => {
      if (still) await room.ask(asks[0]!, { wait: () => Promise.resolve(), signal });
      else await wait(700 + late);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      await theirs.done(beat);
      if (signal.aborted) return;
      const text = asks[round % asks.length]!;
      room.reset();
      const whole = await room.play(async (clock) => {
        await clock.wait(700);
        await room.talk.type(text, clock.wait);
        await clock.wait(350);
      }, beat);
      if (!whole || !(await room.ask(text, beat))) return;
      const drawn = ref.current?.querySelector(".ca-of");
      if (drawn) flash({ el: drawn, rx: 260, ry: 160, strength: 0.4, hues: app === "chatgpt" ? [2.6, 3.6] : [0.4, 1.4], hold: 500 });
      if (text === ASKS.cards) {
        await wait(1500);
        if (!theirs.now()) ref.current?.querySelector<HTMLElement>(".work-embed-flashcard")?.click();
      }
      await wait(5600);
    },
  });

  return (
    <div ref={ref} className="ca-one" data-app-of={app} {...theirs.on}>
      <Scaled width={620} height={690} least={0.72} shortest={560}>
        <Chrome tab={APPS[app].name} mark={<AppMark app={app} size={16} />} host={APPS[app].host} path={app === "chatgpt" ? "/c/this-week" : "/chat/respiration"}>
          <Room app={app} title={title} room={room} />
        </Chrome>
      </Scaled>
    </div>
  );
}
