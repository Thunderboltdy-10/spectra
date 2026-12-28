"use client";

import { useRef, useState } from "react";
import { AiYouUse } from "@/features/spectra/onboarding/ai-you-use";
import { useWorld } from "../../kit/world-context";
import { flash } from "../../spectra/light/light";
import { useHands } from "../../spectra/hands";
import { useLoop } from "../../spectra/loop";
import { YOU, type HowWorld } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { APPS } from "./chat";
import { otherOf, useChosen } from "./chosen";

/*
 * Adding it: Spectra's own page for the AI someone already uses. A hand goes
 * through it, one part after another, and each is done as it is pressed.
 */

type Picked = Parameters<typeof AiYouUse>[0]["picked"];
const ADDRESS = "https://mcp.spectra.ink/mcp";
const PLAN = { ready: false, onSetUp: () => document.getElementById("start")?.scrollIntoView({ behavior: "smooth" }) };

export function Connect() {
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const theirs = useTheirs();
  const { app } = useChosen();
  const [picked, setPicked] = useState<Picked>(APPS[app].name);
  const find = (selector: string) => roomRef.current?.querySelector<HTMLElement>(selector) ?? null;
  const pickOf = (name: string) => [...(roomRef.current?.querySelectorAll<HTMLElement>(".ai-pick-one") ?? [])].find((each) => each.textContent === name) ?? null;

  useLoop(sceneRef, {
    threshold: 0.3,
    open: ({ still }) => {
      if (still) world.link({ joined: [APPS[app].name], brought: [] });
    },
    round: async (beat) => {
      await theirs.done(beat);
      const { wait, signal } = beat;
      const over = () => signal.aborted || theirs.now();
      if (over()) return;
      const you = hand(YOU, signal);
      const press = async (target: HTMLElement | null, aim: [number, number], then: () => void) => {
        if (!target || over()) return;
        await you.move(target, { aim });
        if (over()) return;
        await you.press();
        then();
      };
      for (const each of [app, otherOf(app)]) {
        const { name } = APPS[each];
        world.link({ joined: [], brought: [] });
        const tab = pickOf(name);
        if (tab?.getAttribute("aria-pressed") !== "true") await press(tab, [0.5, 0.6], () => tab?.click());
        await wait(500);
        // Their own page opens in the real one; here it is as if they had been and come back.
        await press(find(".cx-host-add"), [0.6, 0.6], () => {
          world.link({ joined: [name], brought: [] });
          const beam = find(".ai-link");
          if (beam) flash({ el: beam, rx: 420, ry: 120, strength: 0.7, hues: [2.6, 5.6], hold: 700 });
        });
        await wait(1500);
        await press(find(".setup-way:last-of-type .setup-way-body button"), [0.5, 0.6], () => world.link({ joined: [name], brought: [name] }));
        await wait(2600);
        if (over()) break;
      }
      await you.hide();
      you.remove();
      await wait(300);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene ca-connect" data-lay="left" {...tone("#48c997", "#9176e8")} aria-labelledby="ca-connect">
      <div className="hw-copy">
        <Thought id="ca-connect" text="Connect it once.">
          Pick the one you use and press its button. The rest comes one step at a time, and after that you just ask.
        </Thought>
      </div>
      <div className="hw-stage">
        <div ref={roomRef} className="ca-connect-room" {...theirs.on}>
          <AiYouUse address={ADDRESS} plan={PLAN} picked={picked} onPick={setPicked} />
        </div>
        {layer}
      </div>
    </section>
  );
}
