"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Pencil, Play } from "@/components/icons/glyph-icons";
import { EmbedFace } from "@/features/spectra/components/artifact-embed-faces";
import { SheetsChartView } from "@/features/spectra/components/sheets-chart-view";
import { normalizeSheetsContent, sheetsCalculation } from "@/features/spectra/sheets/model";
import { SurfaceViewSwitch } from "@/features/spectra/organization/surface-chrome";
import type { SpectraArtifact, SpectraArtifactEmbed } from "@/features/spectra/data/api";
import { atRest } from "../../kit/build";
import { InlineStudio } from "../../kit/inline-studio";
import { shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { GALLERY } from "../../world/gallery";
import { WORKS } from "../../world/works";
import { told } from "./how-world";
import { useTheirs } from "./theirs";
import { Thought, tone } from "./thought";

/*
 * Every kind of artifact, as it is once it is made: the slides turn, a
 * question is answered, a card is flipped. Then its editor, which anyone can
 * write in. The list keeps its own time.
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

export const KINDS: Kind[] = [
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
type Look = "result" | "editor";
const LOOKS = [{ key: "result", label: "Result", icon: Play }, { key: "editor", label: "Editor", icon: Pencil }] as const;
const HOLD: Record<Look, number> = { result: 4600, editor: 3800 };
/** Pressing what these made is pressing on it to change it. */
const WRITTEN = new Set(["document", "sheet", "board"]);
/** Editors kept open behind the one shown, besides those somebody has written in. */
const KEPT = 2;
export const BOOK = normalizeSheetsContent(GALLERY.sheets.content);
export const RESULTS = BOOK.sheets[0]!;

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
export const EMBEDS = KINDS.map(embedOf);

export function Artifacts() {
  const sceneRef = useRef<HTMLElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set([0]));
  /** Counts the openings, so a kind that comes round again starts from its first page. */
  const [turn, setTurn] = useState(0);
  const next = useRef<number | null>(null);
  const skip = useRef<(() => void) | null>(null);
  const [look, setLook] = useState<Look>("result");
  const [editors, setEditors] = useState<number[]>([]);
  const written = useRef(new Set<number>());
  const theirs = useTheirs();
  const kind = KINDS[at]!;

  const edit = (index: number) =>
    setEditors((was) => {
      const rest = was.filter((each) => each !== index);
      const spare = rest.filter((each) => !written.current.has(each)).slice(-KEPT);
      return [...rest.filter((each) => written.current.has(each) || spare.includes(each)), index];
    });
  const turnTo = (to: Look) => {
    if (to === "editor") edit(at);
    setLook(to);
  };
  const backToResult = useCallback(() => setLook("result"), []);
  const open = (index: number) => {
    setAt(index);
    setLook("result");
    setSeen((was) => new Set(was).add(index));
    setTurn((count) => count + 1);
  };
  // The next one is drawn out of sight while this one is looked at.
  useEffect(() => {
    const coming = at + 1;
    if (coming >= KINDS.length || seen.has(coming)) return;
    return atRest(() => setSeen((was) => new Set(was).add(coming)));
  }, [at, seen]);
  // Its editor opens behind the result, so turning to it is at once.
  useEffect(() => atRest(() => edit(at)), [at]);
  useEffect(() => {
    if (roomRef.current) shine("how-made", { el: roomRef.current, at: [0.5, 0.5], rx: 420, ry: 320, strength: 0.34, hues: [kind.hue - 0.6, kind.hue + 0.6], flow: 0.5, ease: 1200 });
  }, [kind.hue]);

  useLoop(sceneRef, {
    threshold: 0.35,
    round: async (beat) => {
      const { wait, signal } = beat;
      await theirs.done(beat);
      for (let index = next.current ?? 0; index < KINDS.length && !signal.aborted; index += 1) {
        next.current = null;
        open(index);
        await wait(80);
        const pane = roomRef.current?.querySelector<HTMLElement>("[data-open]");
        const gone = new Promise<void>((resolve) => (skip.current = resolve));
        const playing = KINDS[index]!.play;
        const watch: Beat = { ...beat, wait: (ms) => Promise.race([wait(ms), gone.then(() => new Promise<void>(() => undefined))]) };
        await Promise.race([Promise.all([wait(HOLD.result), pane && playing ? playing(pane, watch) : undefined]), gone]);
        if (theirs.now()) return;
        if (next.current === null) {
          setLook("editor");
          await Promise.race([wait(HOLD.editor), gone]);
          if (theirs.now()) return;
        }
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
                  theirs.back();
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
          theirs.on.onPointerDownCapture(event);
          if (!event.isTrusted) return;
          if (look === "editor") written.current.add(at);
          skip.current?.();
        }}
        onKeyDownCapture={theirs.on.onKeyDownCapture}
      >
        <div className="hw-look">
          <SurfaceViewSwitch<Look> view={look} onChange={turnTo} views={LOOKS} />
        </div>
        <Scaled width={820} height={620} least={0.5}>
          {KINDS.map((each, index) =>
            seen.has(index) ? (
              <div key={each.key} className="hw-result" data-kind={each.key} data-open={(index === at && look === "result") || undefined} inert={index !== at || look !== "result"} onClick={() => WRITTEN.has(each.key) && turnTo("editor")}>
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
          {editors.map((index) => {
            const shown = index === at && look === "editor";
            return (
              <div key={`edit-${KINDS[index]!.key}`} className="hw-result hw-edit-room" data-kind={KINDS[index]!.key} data-open={shown || undefined} inert={!shown}>
                <InlineStudio work={KINDS[index]!.work} instanceKey={`how-edit-${KINDS[index]!.key}`} label="Your Library" className="sp-studio" compact={KINDS[index]!.key !== "board"} onClose={backToResult} />
              </div>
            );
          })}
        </Scaled>
      </div>
    </section>
  );
}
