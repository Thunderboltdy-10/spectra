"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { SheetsContent } from "@/features/spectra/sheets/model";
import { Scaled, Window } from "../../spectra/window";
import { useHands } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { FIRST, NAME, useReading, write } from "./book";
import { ExcelWeb, GoogleSheets } from "./sheet-apps";
import { Studio } from "./studio";
import { useWhich } from "./which";

const SheetsStudio = dynamic(() => import("@/features/spectra/components/sheets-studio").then((module) => module.SheetsStudio), { ssr: false, loading: () => <div className="sp-calendar-ghost" /> });

/*
 * One spreadsheet open in Google Sheets or Excel and in Spectra. A number put
 * in either is in the other as it is typed, and the columns of both move with it.
 */
export function Files() {
  const ref = useRef<HTMLElement>(null);
  const { of } = useWhich();
  const google = of === "google";
  return (
    <section ref={ref} className="hw-scene cn-files" data-lay="middle" {...tone("#3fae74", "#4f9fe6")} aria-labelledby="cn-files">
      <div className="hw-copy">
        <Thought id="cn-files" text={google ? "Your Google files, in both." : "Your Office files, in both."}>
          {google ? "Open a Doc, a Sheet or Slides from Drive in Spectra. Type in either and it is in both." : "Open Word, Excel or PowerPoint from OneDrive in Spectra. Type in either and it is in both."}
        </Thought>
      </div>
      <Both key={of} google={google} />
    </section>
  );
}

function Both({ google }: { google: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [book, setBook] = useState(FIRST);
  const [at, setAt] = useState("B4");
  const read = useReading(book);
  const theirs = useTheirs();
  const { layer, hand } = useHands();
  const onWrite = useCallback((address: string, text: string) => setBook((was) => write(was, address, text)), []);
  const App = google ? GoogleSheets : ExcelWeb;

  useEffect(() => {
    if (stageRef.current) shine("cn-files", { el: stageRef.current, at: [0.5, 0.5], rx: 760, ry: 380, strength: 0.42, hues: [2.8, 4.2], flow: 0.4, ease: 1200 });
  }, []);

  const cell = (side: "app" | "spectra", address: string) =>
    stageRef.current?.querySelector<HTMLElement>(side === "app" ? `.cn-files-app [data-cell="${address}"]` : `.cn-files-spectra [data-address="${address}"]`);
  const type = async (address: string, text: string, { wait, signal }: Beat) => {
    for (let to = 1; to <= text.length && !signal.aborted && !theirs.now(); to += 1) {
      if (text[to - 1] !== ".") setBook((was: SheetsContent) => write(was, address, text.slice(0, to)));
      await wait(150);
    }
  };
  /** A number is put in on one side; the same cell lights up on the other. */
  const put = async (side: "app" | "spectra", address: string, text: string, beat: Beat) => {
    const target = cell(side, address);
    if (!target || theirs.now() || beat.signal.aborted) return;
    const you = hand(YOU, beat.signal);
    await you.show(target, [0.7, 0.6]);
    await you.press();
    await beat.wait(0);
    if (theirs.now() || beat.signal.aborted) return void you.remove();
    if (side === "app") setAt(address);
    else {
      // The cell takes the keyboard as it would from a person; it goes back to where the visitor had it.
      const had = document.activeElement as HTMLElement | null;
      const point = { bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: 1, isPrimary: true };
      target.dispatchEvent(new PointerEvent("pointerdown", point));
      window.dispatchEvent(new PointerEvent("pointerup", point));
      if (document.activeElement !== had) {
        (document.activeElement as HTMLElement | null)?.blur();
        if (had !== document.body) had?.focus({ preventScroll: true });
      }
    }
    await beat.wait(200);
    const other = cell(side === "app" ? "spectra" : "app", address);
    if (other) flash({ el: other, rx: 150, ry: 70, strength: 0.7, hues: [2.6, 3.6], hold: 900 });
    await type(address, text, beat);
    void you.hide().then(() => you.remove());
  };

  useLoop(stageRef, {
    threshold: 0.4,
    open: ({ still }) => {
      if (still) setBook((was) => write(write(was, "B4", "17.5"), "B6", "2.3"));
    },
    round: async (beat) => {
      await theirs.done(beat);
      setBook(FIRST);
      await beat.wait(700);
      await put("app", "B4", "17.5", beat);
      await beat.wait(1300);
      await put("spectra", "B6", "2.3", beat);
      await beat.wait(3000);
    },
  });

  return (
    <div ref={stageRef} className="hw-stage cn-pair" {...theirs.on}>
      <div className="cn-pair-app cn-files-app" data-of={google ? "google" : "microsoft"}>
        <Scaled width={720} height={670} shortest={420} least={0.62}><App title={google ? NAME : `${NAME}.xlsx`} read={read} at={at} onAt={setAt} onWrite={onWrite} /></Scaled>
      </div>
      <div className="cn-files-spectra">
        <Window at="library" width={720} height={670} shortest={420} label="Spectra">
          <Studio id="connect-sheet" type="sheets" title={NAME}><SheetsStudio artifactId="connect-sheet" content={book} onChange={(next) => setBook(next as SheetsContent)} mode="split" /></Studio>
        </Window>
      </div>
      {layer}
    </div>
  );
}
