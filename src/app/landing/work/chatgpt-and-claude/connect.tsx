"use client";

import { useRef, useState } from "react";
import { AiYouUse } from "@/features/spectra/onboarding/ai-you-use";
import { useHands } from "../../spectra/hands";
import { useLoop } from "../../spectra/loop";
import { YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { APPS } from "./chat";
import { otherOf, useChosen } from "./chosen";

/* Adding it: Spectra's own page for the AI someone already uses, with what to press in each. */

type Picked = Parameters<typeof AiYouUse>[0]["picked"];
const ADDRESS = "https://mcp.spectra.ink/mcp";
const PLAN = { ready: false, onSetUp: () => document.getElementById("start")?.scrollIntoView({ behavior: "smooth" }) };

export function Connect() {
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const theirs = useTheirs();
  const { app } = useChosen();
  const [picked, setPicked] = useState<Picked>(APPS[app].name);
  const tileOf = (name: string) => [...(roomRef.current?.querySelectorAll<HTMLElement>(".setup-account") ?? [])].find((tile) => tile.textContent?.startsWith(name)) ?? null;
  const way = (index: number) => roomRef.current?.querySelectorAll<HTMLElement>(".setup-way-row")[index] ?? null;

  useLoop(sceneRef, {
    threshold: 0.35,
    open: async ({ wait, still }) => {
      if (still) way(0)?.click();
      await wait(900);
    },
    round: async (beat) => {
      await theirs.done(beat);
      const { wait, signal } = beat;
      const over = () => signal.aborted || theirs.now();
      if (over()) return;
      const you = hand(YOU, signal);
      const press = async (target: HTMLElement | null, aim: [number, number]) => {
        if (!target || over()) return;
        await you.move(target, { aim });
        if (over()) return;
        await you.press();
        target.click();
      };
      for (const each of [app, otherOf(app)]) {
        const { name } = APPS[each];
        const tile = tileOf(name);
        if (tile?.getAttribute("aria-expanded") !== "true") await press(tile, [0.5, 0.6]);
        await wait(700);
        await press(way(0), [0.4, 0.5]);
        await wait(5200);
        if (over()) break;
      }
      await you.hide();
      you.remove();
      await wait(400);
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene ca-connect" data-lay="left" {...tone("#48c997", "#9176e8")} aria-labelledby="ca-connect">
      <div className="hw-copy">
        <Thought id="ca-connect" text="Connect it once.">
          Press the button for the one you use and choose what it may do. After that, just ask.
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
