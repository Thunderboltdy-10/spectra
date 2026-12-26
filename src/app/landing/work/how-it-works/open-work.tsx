"use client";

import { useRef, useState } from "react";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { showOverview } from "@/features/spectra/work-units/open-work";
import { WorkFrame } from "@/features/spectra/work-units/work-page";
import { InlineStudio } from "../../kit/inline-studio";
import { useWorld } from "../../kit/world-context";
import { useHands } from "../../spectra/hands";
import { useLoop } from "../../spectra/loop";
import { Window } from "../../spectra/window";
import { YOU, type HowWorld } from "./how-world";
import { Thought, tone } from "./thought";

/*
 * A piece of work, open: its own page, and a tab for each thing in it. A hand
 * goes through the tabs until the visitor does.
 */

const UNIT = "unit-lab";
const TOUR = ["Yeast lab results", "Lab report criteria", "Yeast lab report"];
const noop = () => undefined;

export function OpenWork() {
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const { layer, hand } = useHands();
  const [open, setOpen] = useState<SpectraArtifact | null>(null);
  const [seen, setSeen] = useState<SpectraArtifact[]>([]);
  const mine = useRef(false);

  const show = ({ id }: { id: string }) => {
    const work = world.works.get(id);
    if (!work) return;
    showOverview(UNIT, false);
    setOpen(work);
    setSeen((was) => (was.some((each) => each._id === id) ? was : [...was, work]));
  };

  useLoop(sceneRef, {
    threshold: 0.35,
    open: ({ wait }) => wait(1200),
    round: async ({ wait, signal }) => {
      while (mine.current && !signal.aborted) {
        mine.current = false;
        await wait(12_000);
      }
      const tab = (name: string | null) =>
        [...(roomRef.current?.querySelectorAll<HTMLElement>(".work-tab") ?? [])].find((each) => (name ? !each.hasAttribute("data-page") && each.textContent?.trim() === name : each.hasAttribute("data-page")));
      await wait(3400);
      const you = hand(YOU, signal);
      for (const name of [...TOUR, null]) {
        const target = tab(name);
        if (mine.current || signal.aborted || !target) break;
        await you.move(target, { aim: [0.5, 0.6] });
        await you.press();
        if (mine.current || signal.aborted) break;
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
      <div
        ref={roomRef}
        className="hw-stage hw-window hw-open-work"
        onPointerDownCapture={(event) => {
          if (event.isTrusted) mine.current = true;
        }}
      >
        <Window at="library" width={1100} height={680} shortest={520} label="A piece of work in Spectra">
          <WorkFrame unitId={UNIT} open={open ? [open._id] : []} lead={null} onTitle={noop} onGone={noop} onShow={show} onBeside={show} onPutAway={noop}>
            {seen.map((work) => (
              <div key={work._id} className="hw-open-work-file" data-open={open?._id === work._id || undefined} inert={open?._id !== work._id}>
                <InlineStudio work={work} instanceKey={`how-work-${work._id}`} label="Yeast lab report" className="sp-studio" compact />
              </div>
            ))}
          </WorkFrame>
        </Window>
        {layer}
      </div>
    </section>
  );
}
