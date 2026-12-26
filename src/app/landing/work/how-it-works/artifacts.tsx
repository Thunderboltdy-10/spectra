"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { EmbedFace } from "@/features/spectra/components/artifact-embed-faces";
import { SheetsChartView } from "@/features/spectra/components/sheets-chart-view";
import { normalizeSheetsContent, sheetsCalculation } from "@/features/spectra/sheets/model";
import type { SpectraArtifact, SpectraArtifactEmbed } from "@/features/spectra/data/api";
import { atRest } from "../../kit/build";
import { shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { GALLERY } from "../../world/gallery";
import { WORKS } from "../../world/works";
import { told } from "./how-world";
import { Thought, tone } from "./thought";

/*
 * Every kind of artifact, as it is once it is made: the slides turn, a
 * question is answered, a card is flipped. The list keeps its own time.
 */

/** The simulation moves its own slider until somebody takes it. */
const SELF = `let own=true,k=0;t.addEventListener('pointerdown',()=>{own=false});t.addEventListener('keydown',()=>{own=false});setInterval(()=>{if(!own||document.hidden)return;k+=.02;t.value=37-Math.cos(k)*30;draw()},40);draw();`;
const WARMER = told(GALLERY.code, [
  ["Catalase activity and temperature", "Yeast respiration and temperature"],
  ["Catalase and temperature", "Yeast and temperature"],
  ["Catalase activity", "Yeast respiration"],
  ["Bubbles of oxygen per minute from hydrogen peroxide. Drag the water bath.", "Bubbles of carbon dioxide per minute. Drag the water bath."],
  ["<html><head>", '<html lang="en"><head><title>Yeast and temperature</title>'],
  ['<svg id="c"', '<svg id="c" role="img" aria-label="Bubbles per minute at each temperature"'],
  ['<input id="t"', '<input id="t" aria-label="Water bath temperature"'],
  ["t.oninput=draw;draw();", `t.oninput=draw;${SELF}`],
]);

type Kind = { key: string; name: string; line: string; ink: string; hue: number; work: SpectraArtifact; play?: (room: HTMLElement, beat: Beat) => Promise<void> };
const press = (node: Element | null | undefined) => (node as HTMLElement | null | undefined)?.click();
const forward = (room: HTMLElement) => press([...room.querySelectorAll<HTMLButtonElement>(".work-embed-stage button")].find((button) => /^next/i.test(button.getAttribute("aria-label") ?? "")));

const KINDS: Kind[] = [
  { key: "document", name: "Documents", line: "Essays, notes and lab reports. Your Word files open here too.", ink: "#4f9fe6", hue: 4.2, work: WORKS.notes },
  {
    key: "slides",
    name: "Slides",
    line: "Make them together and present from here.",
    ink: "#ff9d3c",
    hue: 1,
    work: told(GALLERY.presentation),
    play: async (room, { wait }) => {
      for (let turn = 0; turn < 3; turn += 1) {
        await wait(1500);
        forward(room);
      }
    },
  },
  {
    key: "quiz",
    name: "Quizzes",
    line: "Answer it here. It marks you and says why.",
    ink: "#ff647f",
    hue: 0.1,
    work: GALLERY.quiz,
    play: async (room, { wait }) => {
      await wait(1500);
      press(room.querySelector(".work-embed-choice"));
      await wait(1100);
      forward(room);
      await wait(1100);
      press(room.querySelectorAll(".work-embed-choice")[1]);
    },
  },
  {
    key: "cards",
    name: "Flashcards",
    line: "Turn them over until you know them.",
    ink: "#9176e8",
    hue: 5.1,
    work: GALLERY.flashcard_deck,
    play: async (room, { wait }) => {
      for (let turn = 0; turn < 2; turn += 1) {
        await wait(1000);
        press(room.querySelector(".work-embed-flashcard"));
        await wait(1500);
        forward(room);
      }
    },
  },
  { key: "sheet", name: "Spreadsheets", line: "Your results, with formulas and charts.", ink: "#3cbd8a", hue: 3, work: GALLERY.sheets },
  { key: "board", name: "Diagrams", line: "Draw how something works, or ask for it.", ink: "#dcb21c", hue: 2, work: GALLERY.whiteboard },
  { key: "code", name: "Simulations", line: "Move something and see what changes.", ink: "#4a4852", hue: 3.6, work: WARMER },
];
const HOLD = 5600;
const BOOK = normalizeSheetsContent(GALLERY.sheets.content);
const RESULTS = BOOK.sheets[0]!;

const embedOf = ({ key, work }: Kind): SpectraArtifactEmbed => ({
  embedId: `how-made-${work._id}`,
  containerType: "thread",
  containerId: "how-made",
  containerRegionId: "reply:how-made",
  sourceArtifactId: work._id,
  mode: "expanded",
  interaction: "interact",
  versionPolicy: "live",
  contextPolicy: "none",
  state: "ready",
  displayPreferences: { show: key === "document" ? "all" : "one" },
  source: { artifactId: work._id, title: work.title, blueprintKey: work.blueprintKey, updatedAt: work.updatedAt, snapshot: { title: work.title, content: work.content } },
});
const EMBEDS = KINDS.map(embedOf);

export function Artifacts() {
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([0]));
  /** Counts the openings, so a kind that comes round again starts from its first page. */
  const [turn, setTurn] = useState(0);
  const next = useRef<number | null>(null);
  const skip = useRef<(() => void) | null>(null);
  const mine = useRef(false);
  const kind = KINDS[at]!;

  const open = (index: number) => {
    setAt(index);
    setSeen((was) => new Set(was).add(index));
    setTurn((count) => count + 1);
  };
  // The next one is drawn out of sight while this one is looked at.
  useEffect(() => {
    const coming = at + 1;
    if (coming >= KINDS.length || seen.has(coming)) return;
    return atRest(() => setSeen((was) => new Set(was).add(coming)));
  }, [at, seen]);
  useEffect(() => {
    if (roomRef.current) shine("how-made", { el: roomRef.current, at: [0.5, 0.5], rx: 420, ry: 320, strength: 0.34, hues: [kind.hue - 0.6, kind.hue + 0.6], flow: 0.5, ease: 1200 });
  }, [kind.hue]);

  useLoop(sceneRef, {
    threshold: 0.35,
    round: async (beat) => {
      const { wait, signal } = beat;
      // What the visitor is trying stays until they have let it be for a while.
      while (mine.current && !signal.aborted) {
        mine.current = false;
        await wait(12_000);
      }
      for (let index = next.current ?? 0; index < KINDS.length && !signal.aborted; index += 1) {
        next.current = null;
        open(index);
        await wait(80);
        const pane = roomRef.current?.querySelector<HTMLElement>("[data-open]");
        const gone = new Promise<void>((resolve) => (skip.current = resolve));
        const playing = KINDS[index]!.play;
        const watch: Beat = { ...beat, wait: (ms) => Promise.race([wait(ms), gone.then(() => new Promise<void>(() => undefined))]) };
        await Promise.race([Promise.all([wait(HOLD), pane && playing ? playing(pane, watch) : undefined]), gone]);
        if (mine.current) return;
        if (next.current !== null) index = next.current - 1;
      }
    },
  });

  return (
    <section ref={sceneRef} id="hw-artifacts" className="hw-scene" data-lay="made" {...tone("#ff9d3c", "#ff647f")} aria-labelledby="hw-made">
      <div className="hw-copy">
        <Thought id="hw-made" text="Everything you can make.">
          Start it yourself, or ask for it. Spectra can make any of these from your notes.
        </Thought>
        <ul className="hw-kinds" aria-label="Kinds of artifact">
          {KINDS.map((each, index) => (
            <li key={each.key} data-on={index === at || undefined} style={{ "--kind": each.ink } as CSSProperties}>
              <button
                type="button"
                aria-current={index === at || undefined}
                onClick={() => {
                  next.current = index;
                  mine.current = false;
                  open(index);
                  skip.current?.();
                }}
              >
                {each.name}
              </button>
              <p>{each.line}</p>
            </li>
          ))}
        </ul>
      </div>
      <div
        ref={roomRef}
        className="hw-stage hw-made"
        style={{ "--kind": kind.ink } as CSSProperties}
        onPointerDownCapture={(event) => {
          if (!event.isTrusted) return;
          mine.current = true;
          skip.current?.();
        }}
      >
        <Scaled width={800} height={620} least={0.5}>
          {KINDS.map((each, index) =>
            seen.has(index) ? (
              <div key={each.key} className="hw-result" data-kind={each.key} data-open={index === at || undefined} inert={index !== at}>
                <div key={index === at ? turn : "waiting"} className="hw-result-face work-embed" data-mode="expanded">
                  <EmbedFace embed={EMBEDS[index]!} />
                  {each.key === "sheet" && index === at && RESULTS.charts?.length ? (
                    <div className="hw-result-chart">
                      <SheetsChartView sheets={BOOK.sheets} sheet={RESULTS} chart={RESULTS.charts![0]!} calculated={sheetsCalculation(BOOK)} />
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null,
          )}
        </Scaled>
      </div>
    </section>
  );
}
