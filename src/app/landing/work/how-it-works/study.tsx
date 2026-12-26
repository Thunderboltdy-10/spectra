"use client";

import { useRef, useState, type CSSProperties } from "react";
import { PrismLoader } from "@/components/spectra-prism-optic";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { InlineStudio } from "../../kit/inline-studio";
import { flash } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { GALLERY } from "../../world/gallery";
import { WORKS } from "../../world/works";
import { told } from "./how-world";
import { Thought, tone } from "./thought";

/*
 * One page of notes, made into anything. The lines of the notes leave the
 * page and become the thing chosen, and that thing opens in its own editor.
 */

/** The notes say what warmth does to yeast; this lets it be tried. */
const WARMER = told(GALLERY.code, [
  ["Catalase activity and temperature", "Yeast respiration and temperature"],
  ["Catalase and temperature", "Yeast and temperature"],
  ["Catalase activity", "Yeast respiration"],
  ["Bubbles of oxygen per minute from hydrogen peroxide. Drag the water bath.", "Bubbles of carbon dioxide per minute. Drag the water bath."],
  ['<html><head>', '<html lang="en"><head><title>Yeast and temperature</title>'],
  ['<svg id="c"', '<svg id="c" style="max-height:225px" role="img" aria-label="Bubbles per minute at each temperature"'],
  ['<input id="t"', '<input id="t" aria-label="Water bath temperature"'],
]);

type Kind = { key: string; name: string; doing: string; ink: string; hue: number; work: SpectraArtifact; full?: boolean };
const KINDS: Kind[] = [
  { key: "cards", name: "Flashcards", doing: "Writing flashcards from your notes", ink: "#9176e8", hue: 5.1, work: GALLERY.flashcard_deck },
  { key: "quiz", name: "Quiz", doing: "Writing questions from your notes", ink: "#ff647f", hue: 0.1, work: GALLERY.quiz },
  { key: "slides", name: "Slides", doing: "Making slides from your notes", ink: "#ff9d3c", hue: 1, work: told(GALLERY.presentation) },
  { key: "board", name: "Diagram", doing: "Drawing the cycle from your notes", ink: "#dcb21c", hue: 2, work: GALLERY.whiteboard, full: true },
  { key: "sheet", name: "Spreadsheet", doing: "Putting your results in a table", ink: "#3cbd8a", hue: 3, work: GALLERY.sheets },
  { key: "code", name: "Simulation", doing: "Building something you can move", ink: "#4a4852", hue: 3.6, work: WARMER },
];
const SLIPS = 7;
const ease = "cubic-bezier(0.5, 0, 0.15, 1)";

export function Study() {
  const sceneRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const madeRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set());
  const turn = useRef(0);
  const mine = useRef(false);

  /** The lines of the notes, as slips of paper, on their way into what they become. */
  const send = async (kind: Kind, quick: boolean) => {
    const stage = stageRef.current;
    const made = madeRef.current;
    const lines = [...(notesRef.current?.querySelectorAll<HTMLElement>(".ProseMirror :is(h1, h2, h3, p, li)") ?? [])].filter((node) => node.textContent?.trim()).slice(0, SLIPS);
    if (!stage || !made || quick) return;
    const room = stage.getBoundingClientRect();
    const to = made.getBoundingClientRect();
    await Promise.all(
      lines.map(async (line, index) => {
        const box = line.getBoundingClientRect();
        if (box.bottom < room.top || box.top > room.bottom) return;
        const slip = document.createElement("span");
        slip.className = "hw-slip";
        slip.textContent = line.textContent;
        slip.style.setProperty("--kind", kind.ink);
        slip.style.left = `${box.left - room.left}px`;
        slip.style.top = `${box.top - room.top}px`;
        slip.style.width = `${Math.min(box.width, 420)}px`;
        stage.append(slip);
        const column = index % 3;
        const dx = to.left + to.width * (0.2 + column * 0.3) - box.left - 60;
        const dy = to.top + to.height * (0.3 + Math.floor(index / 3) * 0.2) - box.top;
        const lift = -70 - (index % 2) * 46;
        await slip
          .animate(
            [
              { transform: "none", opacity: 0, offset: 0 },
              { transform: "translate(10px, -6px) rotate(-1deg)", opacity: 1, offset: 0.16 },
              { transform: `translate(${dx * 0.55}px, ${dy * 0.5 + lift}px) rotate(${index % 2 ? 5 : -5}deg) scale(0.96)`, opacity: 1, offset: 0.62 },
              { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(0.7)`, opacity: 0, offset: 1 },
            ],
            { duration: 1500, delay: index * 110, easing: ease, fill: "both" },
          )
          .finished.catch(() => undefined);
        slip.remove();
      }),
    );
  };

  const pick = async (next: number, quick = false) => {
    const mineNow = (turn.current += 1);
    const known = seen.has(next);
    setAt(next);
    if (known) return setMaking(false);
    setSeen((was) => new Set(was).add(next));
    if (quick) return;
    setMaking(true);
    const kind = KINDS[next]!;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    await send(kind, quick || window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (turn.current !== mineNow) return;
    if (madeRef.current) flash({ el: madeRef.current, rx: 420, ry: 260, strength: 0.45, hues: [kind.hue - 0.5, kind.hue + 0.5], hold: 420 });
    setMaking(false);
  };

  useLoop(sceneRef, {
    open: async ({ wait, still }) => {
      if (still) return void pick(0, true);
      // The notes are read first, then the first thing is made from them.
      for (let tries = 0; !notesRef.current?.querySelector(".ProseMirror p") && tries < 60; tries += 1) await wait(100);
      await wait(700);
      if (!mine.current) await pick(0);
    },
  });

  const kind = at === null ? null : KINDS[at]!;
  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#ff9d3c", "#9176e8")} aria-labelledby="hw-study">
      <div className="hw-copy">
        <Thought id="hw-study" text="I have a test this week.">
          You already have the notes. Pick how you want to study, and Spectra makes it from them. You can change everything it makes.
        </Thought>
      </div>
      <div className="hw-kinds" role="tablist" aria-label="Make your notes into">
        {KINDS.map((each, index) => (
          <button
            key={each.key}
            type="button"
            role="tab"
            aria-selected={at === index}
            style={{ "--kind": each.ink } as CSSProperties}
            onClick={() => {
              mine.current = true;
              void pick(index);
            }}
          >
            {each.name}
          </button>
        ))}
      </div>
      <div ref={stageRef} className="hw-stage hw-study" data-open={at !== null || undefined} data-making={making || undefined} style={{ "--kind": kind?.ink ?? "#4f9fe6" } as CSSProperties}>
        <div ref={notesRef} className="hw-notes">
          <Scaled width={620} height={600} least={0.62}>
            <div className="hw-paper"><InlineStudio work={WORKS.notes} instanceKey="how-study-notes" label="Library" className="sp-studio" /></div>
          </Scaled>
        </div>
        <div ref={madeRef} className="hw-made" role="tabpanel" aria-label={kind?.name ?? "What Spectra makes"}>
          <Scaled width={860} height={640} shortest={460} least={0.66}>
            {KINDS.map((each, index) =>
              seen.has(index) ? (
                <div key={each.key} className="hw-paper" data-on={(at === index && !making) || undefined} inert={at !== index || making}>
                  <InlineStudio work={each.work} instanceKey={`how-study-${each.key}`} label="Library" className="sp-studio" compact={!each.full} />
                </div>
              ) : null,
            )}
            <div className="hw-place" data-on={making || at === null || undefined}>
              <i /><i /><i /><i /><i /><i />
              <p data-prism-host>{making ? <><PrismLoader size={20} optics="working" />{kind?.doing}</> : null}</p>
            </div>
          </Scaled>
        </div>
      </div>
    </section>
  );
}
