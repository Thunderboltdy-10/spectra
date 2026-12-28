"use client";

import { useRef, useState, type CSSProperties } from "react";
import { WorkspaceTiles } from "@/features/spectra/organization/library-shelf";
import { LibraryNote } from "@/features/spectra/organization/library-note";
import { WorkUnitCard } from "@/features/spectra/work-units/work-unit-card";
import { useWorld } from "../../kit/world-context";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { STORY } from "../../world/story";
import { folderOf } from "../../world/classes";
import type { HowWorld } from "./how-world";
import { Steps, type Step } from "./steps";
import { Thought, tone } from "./thought";

/*
 * The three words of Spectra, shown with the things themselves: artifacts
 * lie about, each goes into its class, and the four a lab report needs come
 * back out of it and into the work.
 */

const STEPS: Step[] = [
  { name: "Artifact", ink: "#4f9fe6", text: "Anything you make or bring in. A document, some slides, a quiz, a Word file." },
  { name: "Workspace", ink: "#3cbd8a", text: "One for each class, already made from your ManageBac. Every artifact lives in one." },
  { name: "Work", ink: "#9176e8", text: "One thing you have to finish, like a lab report, with every artifact you need for it." },
];

/** Where each artifact lies, on a stage of 800 by 640, and how far back it stands in its class; the first four are what the lab report needs. */
const LIE: { id: string; x: number; y: number; turn: number; lab?: boolean; deep: number }[] = [
  { id: "how-lab-report", x: 6, y: 26, turn: -4, lab: true, deep: 0 },
  { id: "work-sheet", x: 292, y: 4, turn: 2, lab: true, deep: 1 },
  { id: "how-lab-method", x: 566, y: 34, turn: 5, lab: true, deep: 2 },
  { id: "how-lab-criteria", x: 150, y: 318, turn: 3, lab: true, deep: 3 },
  { id: "work-ia", x: 420, y: 330, turn: -3, deep: 0 },
  { id: "work-essay", x: 604, y: 350, turn: 6, deep: 0 },
];
/** The workspaces, across the foot of the stage. */
const TILES = ["biology", "history", "english"] as const;
const noop = () => undefined;
/** How long each is shown: the first two only long enough to be read. */
const HOLD = [1300, 1500, 3600];

export function Places() {
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const [at, setAt] = useState(0);
  const skip = useRef<(() => void) | null>(null);
  const next = useRef<number | null>(null);
  const rows = new Map(world.rows().map((row) => [row.sourceId, row]));
  const nodes = world.places.filter((place) => TILES.some((key) => folderOf(key) === place.nodeId));

  const hold = ({ wait }: Beat, ms: number) => Promise.race([wait(ms), new Promise<void>((resolve) => (skip.current = resolve))]);
  useLoop(sceneRef, {
    threshold: 0.2,
    open: async ({ still }) => {
      if (still) setAt(2);
    },
    round: async (beat) => {
      for (let index = next.current ?? 0; index < STEPS.length && !beat.signal.aborted; index += 1) {
        setAt(index);
        const chosen = next.current !== null;
        next.current = null;
        await hold(beat, chosen ? 7000 : HOLD[index]!);
        if (next.current !== null) return;
      }
    },
  });

  return (
    <section ref={sceneRef} className="hw-scene hw-places-scene" data-lay="left" {...tone("#48c997", "#9176e8")} aria-labelledby="hw-places">
      <div className="hw-copy">
        <Thought id="hw-places" text="Everything has a place." />
        <Steps
          label="How Spectra is organised"
          steps={STEPS}
          at={at}
          onPick={(index) => {
            next.current = index;
            setAt(index);
            skip.current?.();
          }}
        />
      </div>
      <div className="hw-stage">
        <Scaled width={800} height={640} least={0.42}>
          <div className="hw-places" data-step={at} inert>
            <div className="hw-places-work">
              <WorkUnitCard unit={world.units[0]!} />
            </div>
            {LIE.map(({ id, x, y, turn, lab, deep }, index) => {
              const row = rows.get(id);
              if (!row) return null;
              const tile = Math.max(0, nodes.findIndex((node) => node.nodeId === row.parentId));
              return (
                <div
                  key={id}
                  className="hw-lying"
                  data-lab={lab || undefined}
                  style={{ "--x": `${x}px`, "--y": `${y}px`, "--turn": `${turn}deg`, "--tile": tile, "--deep": deep, "--i": index } as CSSProperties}
                >
                  <LibraryNote node={row} place={null} now={STORY.evening} onOpen={noop} onMenu={noop} />
                </div>
              );
            })}
            <div className="hw-places-tiles">
              <WorkspaceTiles nodes={nodes} now={STORY.evening} onOpen={noop} onMenu={noop} />
            </div>
          </div>
        </Scaled>
      </div>
    </section>
  );
}

