"use client";

import { useRef, useState, type CSSProperties } from "react";
import { EmbedFace } from "@/features/spectra/components/artifact-embed-faces";
import { SheetsChartView } from "@/features/spectra/components/sheets-chart-view";
import { sheetsCalculation } from "@/features/spectra/sheets/model";
import { pause, useLoop, type Beat } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { BOOK, EMBEDS, KINDS, RESULTS } from "../how-it-works/artifacts";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import type { Os } from "../outside/os";
import { Download, fileFor, reduced } from "./download";
import { FileIcon, type FileKind } from "./marks";
import { useWhich } from "./which";

/*
 * What having Spectra on the computer is for: a file they already have, and
 * what it becomes. The file's page leaves it, turns over, and is cards, a
 * quiz, a chart or slides. Spectra is downloaded right here.
 */

type Turn = { key: string; name: string; kind: FileKind; becomes: string };
const TURNS: Turn[] = [
  { key: "cards", name: "Key words.docx", kind: "docx", becomes: "Flashcards" },
  { key: "quiz", name: "Respiration slides.pptx", kind: "pptx", becomes: "A quiz" },
  { key: "sheet", name: "Yeast lab results.xlsx", kind: "xlsx", becomes: "A chart" },
  { key: "slides", name: "Respiration notes.docx", kind: "docx", becomes: "Slides" },
];
const SPOT = TURNS.map(({ key }) => KINDS.findIndex((kind) => kind.key === key));
const AFTER: Record<Os, string> = {
  mac: "Open the file and drag Spectra into Applications. If your Mac won't open it, go to System Settings, then Privacy & Security, and choose Open Anyway.",
  windows: "Open the file and Spectra installs itself. If Windows stops it, choose More info, then Run anyway.",
};

export function Get() {
  const { os, away } = useWhich();
  const [got, setGot] = useState<Os | null>(null);
  const order: Os[] = os === "windows" ? ["windows", "mac"] : ["mac", "windows"];
  return (
    <section className="hw-scene dk-yours" data-lay="middle" {...tone("#5a8fd8", "#f0a07c")} aria-labelledby="dk-yours">
      <Thought id="dk-yours" text="Study from your own files.">
        Get Spectra for desktop, and your notes become flashcards, your slides become a quiz and your results become a chart.
      </Thought>
      <div className="dk-get">
        {away ? <Download /> : order.map((each, index) => <Download key={each} os={each} second={index > 0} onGet={() => setGot(each)} />)}
      </div>
      {away ? null : (
        <p className="dk-got" role="status">
          {got ? AFTER[got] : <a href={`${fileFor("mac")}?arch=x64`} rel="noopener" onClick={() => setGot("mac")}>For a Mac with an Intel chip</a>}
        </p>
      )}
      <Becoming />
    </section>
  );
}

function Becoming() {
  const stageRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const leafRef = useRef<HTMLDivElement>(null);
  const theirs = useTheirs();
  const [at, setAt] = useState(0);
  const [out, setOut] = useState(false);
  const [seen, setSeen] = useState<number[]>([0]);
  const [turn, setTurn] = useState(0);
  const next = useRef<number | null>(null);
  const skip = useRef<(() => void) | null>(null);

  /** The file's page comes out of it and turns over, and the other side is what it became. */
  const become = async (index: number, { wait, still }: Pick<Beat, "wait" | "still">) => {
    setOut(false);
    setAt(index);
    setSeen((was) => (was.includes(index) ? was : [...was, index]));
    setTurn((count) => count + 1);
    if (still) return setOut(true);
    await wait(60);
    const icon = stageRef.current?.querySelectorAll(".dk-turns .dk-file-icon")[index]?.getBoundingClientRect();
    const leaf = leafRef.current;
    const room = roomRef.current?.getBoundingClientRect();
    if (icon && leaf && room) {
      const x = icon.left + icon.width / 2 - room.left - room.width / 2;
      const y = icon.top + icon.height / 2 - room.top - room.height / 2;
      const small = icon.width / leaf.offsetWidth;
      const flight = leaf.animate(
        [
          { transform: `perspective(1600px) translate(${x}px, ${y}px) rotate(0deg) scale(${small}) rotateY(0deg)`, opacity: 0 },
          { transform: `perspective(1600px) translate(${x}px, ${y - icon.height * 0.7}px) rotate(-5deg) scale(${small * 1.3}) rotateY(0deg)`, opacity: 1, offset: 0.28, easing: "cubic-bezier(0.45, 0, 0.35, 1)" },
          { transform: "perspective(1600px) translate(0px, 0px) rotate(0deg) scale(0.94) rotateY(18deg)", opacity: 1, offset: 0.82, easing: "cubic-bezier(0.5, 0, 1, 0.6)" },
          { transform: "perspective(1600px) translate(0px, 0px) rotate(0deg) scale(0.96) rotateY(90deg)", opacity: 1 },
        ],
        { duration: 600, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
      );
      // What it became is the other side of the page.
      await flight.finished.catch(() => undefined);
    }
    setOut(true);
  };

  useLoop(stageRef, {
    threshold: 0.2,
    open: ({ still }) => {
      if (still) setOut(true);
    },
    round: async (beat) => {
      const { wait, signal } = beat;
      await theirs.done(beat);
      for (let index = next.current ?? 0; index < TURNS.length && !signal.aborted; index += 1) {
        next.current = null;
        await become(index, beat);
        // It is drawn in by now, whether or not it has been turned to yet.
        await wait(60);
        const pane = roomRef.current?.querySelector<HTMLElement>(`.dk-became[data-kind="${TURNS[index]!.key}"]`);
        const gone = new Promise<void>((resolve) => (skip.current = resolve));
        const play = KINDS[SPOT[index]!]!.play;
        const watch: Beat = { ...beat, wait: (ms) => Promise.race([wait(ms), gone.then(() => new Promise<void>(() => undefined))]) };
        // Long enough to see what it is; the rest of what it does is theirs to try.
        await Promise.race([Promise.all([wait(1900), pane && play ? play(pane, watch) : undefined]).then(() => wait(300)), wait(3000), gone]);
        if (next.current !== null) index = next.current - 1;
        else if (theirs.now()) return;
      }
    },
  });

  return (
    <div ref={stageRef} className="hw-stage dk-becoming" style={{ "--kind": KINDS[SPOT[at]!]!.ink } as CSSProperties}>
      <ul className="dk-turns" aria-label="Your files">
        {TURNS.map((each, index) => (
          <li key={each.key} data-on={index === at || undefined}>
            <button
              type="button"
              aria-pressed={index === at}
              onClick={() => {
                if (reduced()) return void become(index, { wait: pause, still: true });
                next.current = index;
                theirs.back();
                skip.current?.();
              }}
            >
              <FileIcon kind={each.kind} size={62} />
              <span><b>{each.name}</b><small>{each.becomes}</small></span>
            </button>
          </li>
        ))}
      </ul>
      <div
        ref={roomRef}
        className="dk-room"
        onPointerDownCapture={(event) => {
          theirs.on.onPointerDownCapture(event);
          if (event.isTrusted) skip.current?.();
        }}
        onKeyDownCapture={theirs.on.onKeyDownCapture}
      >
        <Scaled width={720} height={470} least={0.5}>
          {TURNS.map((each, index) =>
            seen.includes(index) ? (
              <div key={each.key} className="hw-result dk-became" data-kind={each.key} data-open={(index === at && out) || undefined} inert={index !== at || !out} aria-label={`${each.becomes}, from ${each.name}`}>
                {each.key === "sheet" ? (
                  RESULTS.charts?.[0] ? <div className="hw-result-chart dk-chart"><SheetsChartView sheets={BOOK.sheets} sheet={RESULTS} chart={RESULTS.charts[0]} calculated={sheetsCalculation(BOOK)} /></div> : null
                ) : (
                  <div key={index === at ? turn : "waiting"} className="hw-result-face work-embed" data-mode="expanded"><EmbedFace embed={EMBEDS[SPOT[index]!]!} /></div>
                )}
              </div>
            ) : null,
          )}
        </Scaled>
        <div ref={leafRef} className="dk-leaf" aria-hidden><i /><i /><i /><i /><i /></div>
      </div>
    </div>
  );
}
