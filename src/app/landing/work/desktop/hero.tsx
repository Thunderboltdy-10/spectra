"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as Pointer, type RefObject } from "react";
import type { Editor } from "@tiptap/core";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { editorIn } from "../../kit/doc-hand";
import { shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { SpectraHere, type Front } from "../chatgpt-and-claude/beside";
import { Choice } from "../choice";
import { LAB_REPORT } from "../how-it-works/how-works";
import { useTheirs } from "../how-it-works/theirs";
import { tone } from "../how-it-works/thought";
import { useWritten } from "../how-it-works/written";
import { Computer, Fit, OwnWindow } from "./computer";
import { Download, DownloadNow } from "./download";
import { doc, Paper, WordWindow } from "./paper";
import { copy, fromEditor, keep, placeIn, placeOf, placeRect, toEditor, type Place } from "./sync";
import wave from "./wave.webp";
import { OPTIONS, useWhich } from "./which";

/*
 * Their computer, with one essay open twice: in Word and in Spectra, laid out
 * the same. A picture pulled larger, words typed, a line marked, a title
 * coloured: whatever is done in one is done in the other in the same frame.
 * Both are there to be worked in.
 */

const NAME = "The Great Wave";
const SIZES = [
  { from: 1080, width: 1360, height: 740 },
  { from: 600, width: 980, height: 760 },
  { from: 0, width: 430, height: 860 },
];

/* ---- What the essay says ------------------------------------------------ */

type Says = { text: string; marked?: [number, number]; blue?: number };
type Essay = { title: Says; words: Says };
const WORDS = "Hokusai made this print around 1831. A wave rises over three fishing boats, and Mount Fuji looks small behind them.";
const BLUE = " The deep blue was a new colour, brought from Europe.";
const AGE = " He was about seventy years old when he made it.";
const FIRST: Essay = { title: { text: NAME }, words: { text: WORDS } };
const LAST: Essay = { title: { text: NAME, blue: NAME.length }, words: { text: WORDS + BLUE, marked: where("three fishing boats") } };
const SMALL = 54;
/** How wide the picture is pulled, on the widest screen they are drawn for and on the smallest. */
const LARGE = [100, 100, 62];

function where(words: string): [number, number] {
  const from = WORDS.indexOf(words);
  return [from, from + words.length];
}
const safe = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
function line({ text, marked, blue }: Says) {
  const from = marked?.[0] ?? blue ?? 0;
  if (blue) return `<span style="color: #1d5c96">${safe(text.slice(0, blue))}</span>${safe(text.slice(blue))}`;
  if (marked) return `${safe(text.slice(0, from))}<mark data-color="#ffe27a" style="background-color: #ffe27a; color: inherit">${safe(text.slice(from, marked[1]))}</mark>${safe(text.slice(marked[1]))}`;
  return safe(text);
}
const page = ({ title, words }: Essay) =>
  `<h1 data-block-id="w-title">${line(title)}</h1><p data-block-id="w-picture"><img data-wrap="break" src="${wave.src}" alt="The Great Wave, by Hokusai"></p><p data-block-id="w-words">${line(words)}</p>`;
const START = {
  ...LAB_REPORT,
  _id: "desktop-wave",
  title: `${NAME}.docx`,
  content: doc([{ id: "w-title", type: "heading", text: NAME, attrs: { level: 1 } }, { id: "w-words", type: "paragraph", text: WORDS }]),
} as SpectraArtifact;

type Side = "word" | "spectra";
const slow = (part: number) => (part < 0.5 ? 2 * part * part : 1 - (-2 * part + 2) ** 2 / 2);

export function Hero() {
  const { os, away, choose } = useWhich();
  const roomRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (roomRef.current) shine("dk-top", { el: roomRef.current, at: [0.5, 0.45], rx: 820, ry: 440, strength: 0.4, hues: [3.6, 5.6], flow: 0.5, ease: 1200 });
  }, []);
  return (
    <section ref={ref} className="ca-hero dk-hero" {...tone("#5a8fd8", "#f0a07c")}>
      <h1>
        {"The files on your computer, in Spectra.".split(" ").map((word, index) => (
          <span key={index} style={{ "--i": index, "--hue": index < 5 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
            {word}{" "}
          </span>
        ))}
      </h1>
      <p>Work in Word or work in Spectra. It is one file, always the same in both.</p>
      <div className="dk-get">
        {away ? <Download /> : <DownloadNow />}
        <Choice label="My computer is" hideLabel of={OPTIONS} at={os} onPick={choose} />
      </div>
      <div ref={roomRef} className="ca-top dk-top">
        <OneFile scene={ref} />
      </div>
    </section>
  );
}

function OneFile({ scene }: { scene: RefObject<HTMLElement | null> }) {
  const { os } = useWhich();
  const stageRef = useRef<HTMLDivElement>(null);
  const wordRef = useRef<HTMLDivElement>(null);
  const spectraRef = useRef<HTMLDivElement>(null);
  /** Spectra's page as it stands until its editor is there, so there is never a wait for it. */
  const stillRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  const { lay, face } = useWritten("dk-top");
  const theirs = useTheirs();
  const [words, setWords] = useState(WORDS.split(" ").length + 3);
  const [front, setFront] = useState<Front>("work");
  const [ready, setReady] = useState(false);
  const editor = useRef<Editor | null>(null);
  /** One side is being changed because the other was. */
  const copying = useRef(false);
  const running = useRef<AbortController | null>(null);
  const essay = useRef<Essay>(FIRST);
  const wide = useRef(SMALL);
  const pointer = useRef<[number, number]>([0, 0]);
  const resting = useRef(0);
  const start = useMemo(() => page(FIRST), []);

  const pageOf = useCallback((side: Side) => (side === "word" ? wordRef.current : editor.current ? editor.current.view.dom : stillRef.current), []);
  const part = useCallback((name: string) => stageRef.current?.querySelector<HTMLElement>(name) ?? null, []);

  /** Shows where it is being written, on the side it is written and on the side it appears. */
  const point = useCallback((side: Side, place: Place | null, hold = 900) => {
    const stage = stageRef.current?.getBoundingClientRect();
    if (!stage) return;
    for (const each of ["word", "spectra"] as const) {
      if (place) keep(pageOf(each), place);
      const caret = part(`.dk-caret[data-side="${each}"]`);
      const at = place && placeRect(pageOf(each), place);
      if (!caret) continue;
      if (!at) {
        delete caret.dataset.on;
        continue;
      }
      caret.style.transform = `translate(${at.left - stage.left}px, ${at.top - stage.top}px)`;
      caret.style.height = `${at.height}px`;
      caret.dataset.on = each === side ? "here" : "there";
    }
    window.clearTimeout(resting.current);
    if (place) resting.current = window.setTimeout(() => point(side, null), hold);
  }, [pageOf, part]);

  const count = useCallback(() => setWords((wordRef.current?.textContent ?? "").split(/\s+/).filter(Boolean).length), []);

  /** Word's page has changed, so Spectra's does. */
  const toSpectra = useCallback(() => {
    const from = wordRef.current;
    if (!from || copying.current) return;
    copying.current = true;
    if (stillRef.current) copy(from, stillRef.current);
    if (editor.current && !editor.current.isDestroyed) toEditor(editor.current, from);
    copying.current = false;
    count();
  }, [count]);

  /** The picture is as wide on both pages as this one number says. */
  const size = useCallback((percent: number) => {
    wide.current = percent;
    const stage = stageRef.current;
    if (!stage) return;
    // Set on the pages alone, so nothing else on the screen is worked out again.
    for (const on of [wordRef.current, stillRef.current, editor.current?.view.dom.parentElement]) on?.style.setProperty("--wide", `${percent}%`);
    const room = stage.getBoundingClientRect();
    for (const side of ["word", "spectra"] as const) {
      const box = pageOf(side)?.querySelector("img[data-wrap]")?.getBoundingClientRect();
      const frame = part(`.dk-frame[data-side="${side}"]`);
      if (!box || !frame) continue;
      frame.style.transform = `translate(${box.left - room.left}px, ${box.top - room.top}px)`;
      frame.style.width = `${box.width}px`;
      frame.style.height = `${box.height}px`;
    }
  }, [pageOf, part]);
  const frames = useCallback((on: boolean) => {
    for (const side of ["word", "spectra"]) part(`.dk-frame[data-side="${side}"]`)?.toggleAttribute("data-on", on);
  }, [part]);

  /** Puts the essay on both pages as it is now. */
  const put = useCallback((next: Partial<Essay>) => {
    essay.current = { ...essay.current, ...next };
    const [title, , said] = wordRef.current?.children ?? [];
    if (!title || !said) return;
    if (next.title) title.innerHTML = line(next.title);
    if (next.words) said.innerHTML = line(next.words);
    toSpectra();
  }, [toSpectra]);
  const again = useCallback(() => {
    essay.current = FIRST;
    if (wordRef.current) wordRef.current.innerHTML = page(FIRST);
    toSpectra();
    size(SMALL);
  }, [size, toSpectra]);

  useEffect(() => {
    lay(START);
    // Its editor comes in behind the page that is already there, and takes over from it.
    const look = window.setInterval(() => {
      const now = editorIn(spectraRef.current);
      if (!now) return;
      window.clearInterval(look);
      editor.current = now;
      size(wide.current);
      if (wordRef.current) {
        copying.current = true;
        toEditor(now, wordRef.current);
        copying.current = false;
      }
      now.on("transaction", ({ transaction }) => {
        if (!transaction.docChanged || copying.current || !wordRef.current) return;
        copying.current = true;
        fromEditor(now, wordRef.current);
        copying.current = false;
        count();
        point("spectra", placeOf(now));
      });
      requestAnimationFrame(() => requestAnimationFrame(() => setReady(true)));
    }, 60);
    return () => {
      window.clearInterval(look);
      window.clearTimeout(resting.current);
    };
  }, [count, lay, point, size]);

  /* ---- What is done to it by itself ------------------------------------ */

  useLoop(scene, {
    threshold: 0.2,
    open: ({ still }) => {
      size(still ? 100 : SMALL);
      if (still) put(LAST);
    },
    round: async (beat) => {
      const { wait, signal } = beat;
      if (await theirs.done(beat)) again();
      if (signal.aborted) return;
      const own = (running.current = new AbortController()).signal;
      const over = () => signal.aborted || own.aborted;
      setFront("work");

      const large = LARGE[Number(part("[data-fit]")?.dataset.fit ?? 0)]!;
      /** Runs `draw` from 0 to 1, a frame at a time. */
      const play = (ms: number, draw: (part: number) => void) =>
        new Promise<void>((done) => {
          const from = performance.now();
          const step = (now: number) => {
            if (over()) return done();
            const at = Math.min(1, Math.max(0, now - from) / ms);
            draw(at);
            if (at < 1) requestAnimationFrame(step);
            else done();
          };
          requestAnimationFrame(step);
        });
      const place = ([x, y]: [number, number]) => {
        pointer.current = [x, y];
        if (pointerRef.current) pointerRef.current.style.transform = `translate(${x}px, ${y}px)`;
      };
      const show = (as: "arrow" | "beam" | "pull" | null) => {
        if (pointerRef.current) pointerRef.current.dataset.as = as ?? "";
      };
      /** Goes to a place on the stage, wherever that has got to by then. */
      const go = (to: () => [number, number] | null, ms: number) => {
        const [x, y] = pointer.current;
        return play(ms, (at) => {
          const end = to();
          if (end) place([x + (end[0] - x) * slow(at), y + (end[1] - y) * slow(at)]);
        });
      };
      const inStage = (box: { left: number; top: number } | null | undefined, x = 0, y = 0): [number, number] | null => {
        const stage = stageRef.current?.getBoundingClientRect();
        return stage && box ? [box.left - stage.left + x, box.top - stage.top + y] : null;
      };
      const corner = () => {
        const box = pageOf("word")?.querySelector("img[data-wrap]")?.getBoundingClientRect();
        return inStage(box, box?.width, box?.height);
      };
      const letter = (side: Side, at: Place) => () => {
        const box = placeRect(pageOf(side), at);
        return inStage(box, 0, (box?.height ?? 0) * 0.55);
      };

      const pull = async (to: number) => {
        show("arrow");
        await go(corner, 420);
        if (over()) return;
        const from = wide.current;
        size(from);
        frames(true);
        show("pull");
        await play(1000, (at) => {
          size(from + (to - from) * slow(at));
          const end = corner();
          if (end) place(end);
        });
        await wait(260);
        frames(false);
        show("arrow");
      };
      const said = () => essay.current.words;
      const type = async (side: Side, more: string) => {
        const end = () => ({ line: 2, at: said().text.length });
        show("beam");
        await go(letter(side, end()), 460);
        if (over()) return;
        show(null);
        point(side, end(), 1400);
        await wait(140);
        for (const each of more) {
          if (over()) return;
          put({ words: { ...said(), text: said().text + each } });
          point(side, end(), 1100);
          await wait(26);
        }
      };
      const unsay = async (side: Side) => {
        const end = () => ({ line: 2, at: said().text.length });
        show(null);
        while (said().text.length > WORDS.length) {
          if (over()) return;
          put({ words: { ...said(), text: said().text.slice(0, Math.max(WORDS.length, said().text.length - 3)) } });
          point(side, end());
          await wait(18);
        }
      };
      /** Draws over some letters, one after another. */
      const sweep = async (side: Side, row: number, [from, to]: [number, number], ms: number, draw: (at: number) => void) => {
        show("beam");
        await go(letter(side, { line: row, at: from }), 420);
        await play(ms, (at) => {
          const now = Math.round(from + (to - from) * at);
          draw(now);
          const spot = letter(side, { line: row, at: now })();
          if (spot) place(spot);
        });
      };
      const mark = (side: Side, what: string) => {
        const [from, to] = where(what);
        return sweep(side, 2, [from, to], 520, (now) => put({ words: { ...said(), marked: now > from ? [from, now] : undefined } }));
      };
      const colour = (side: Side, blue: boolean) =>
        sweep(side, 0, [0, NAME.length], 480, (now) => put({ title: { text: NAME, blue: blue ? now || undefined : undefined } }));

      const acts = [
        () => pull(large),
        () => type("spectra", BLUE),
        () => mark("word", "three fishing boats"),
        () => colour("spectra", true),
        () => pull(SMALL),
        async () => {
          await unsay("spectra");
          if (!over()) await type("spectra", AGE);
        },
        () => mark("word", "Mount Fuji"),
        () => pull(large),
        () => colour("spectra", false),
        async () => {
          await unsay("word");
          put({ words: { text: WORDS } });
        },
        () => pull(SMALL),
      ];
      // The pointer is on the picture already, so it moves as soon as it is seen.
      if (beat.round === 0) {
        const at = corner();
        if (at) place([at[0] + 60, at[1] + 46]);
      }
      for (const act of acts) {
        await act();
        if (over()) break;
        await wait(320);
      }
      if (over()) {
        show(null);
        frames(false);
        point("word", null);
      }
    },
  });

  /* ---- What they do to it ---------------------------------------------- */

  /** The picture is pulled larger or smaller, on either page. */
  const pulled = (event: Pointer) => {
    const picture = event.target as HTMLElement;
    if (!picture.matches("img[data-wrap]") || !picture.closest(".dk-paper, .ProseMirror")) return;
    event.preventDefault();
    event.stopPropagation();
    const box = picture.getBoundingClientRect();
    const room = (box.width / wide.current) * 100;
    const middle = box.left + box.width / 2;
    const out = Math.abs(event.clientX - middle) || 1;
    const from = wide.current;
    size(from);
    frames(true);
    const move = ({ clientX }: PointerEvent) => size(Math.min(100, Math.max(24, from + ((Math.abs(clientX - middle) - out) * 200) / room)));
    const done = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
      frames(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  };

  return (
    <div
      ref={stageRef}
      className="dk-stage"
      onPointerDownCapture={(event) => {
        theirs.on.onPointerDownCapture(event);
        if (event.isTrusted) running.current?.abort();
        pulled(event);
      }}
      onKeyDownCapture={(event) => {
        theirs.on.onKeyDownCapture(event);
        if (event.isTrusted) running.current?.abort();
        if (event.key.toLowerCase() === "s" && (event.metaKey || event.ctrlKey)) event.preventDefault();
      }}
    >
      <Fit sizes={SIZES} className="dk-screen">
        <Computer os={os} app="Word">
          <div className="dk-window dk-at-word">
            <WordWindow os={os} name={NAME} state="Saved" words={words} font="Figtree">
              <Paper
                html={start}
                pageRef={wordRef}
                label={`${NAME}, in Word`}
                onType={() => {
                  toSpectra();
                  if (wordRef.current) point("word", placeIn(wordRef.current));
                }}
              />
            </WordWindow>
          </div>
          <div className="dk-window dk-at-spectra">
            <OwnWindow os={os}>
              <div ref={spectraRef} className="dk-spectra">
                <SpectraHere work={START} front={front} onFront={setFront} onOpen={() => setFront("work")} onShut={() => setFront("library")}>
                  {face}
                  <div className="dk-still" data-gone={ready || undefined} aria-hidden inert><StillPage html={start} pageRef={stillRef} /></div>
                </SpectraHere>
              </div>
            </OwnWindow>
          </div>
        </Computer>
      </Fit>
      <div className="dk-on" aria-hidden>
        <span className="dk-frame" data-side="word">{GRIPS.map((at) => <i key={at} />)}</span>
        <span className="dk-frame" data-side="spectra" />
        <span className="dk-caret" data-side="word" />
        <span className="dk-caret" data-side="spectra" />
        <span ref={pointerRef} className="dk-pointer">
          <svg data-of="arrow" viewBox="0 0 16 16" width="22" height="22"><path d="M2.2 1.6 13.4 8 8.2 9.3 5.6 14.2z" fill="#111" stroke="#fff" strokeWidth="1.1" strokeLinejoin="round" /></svg>
          <svg data-of="beam" viewBox="0 0 16 22" width="16" height="22"><path d="M4 2c2 0 4 .6 4 2.400v13.200C8 19.400 6 20 4 20M12 2c-2 0-4 .6-4 2.400v13.200C8 19.400 10 20 12 20" fill="none" stroke="#fff" strokeWidth="3" /><path d="M4 2c2 0 4 .6 4 2.400v13.200C8 19.400 6 20 4 20M12 2c-2 0-4 .6-4 2.400v13.200C8 19.400 10 20 12 20" fill="none" stroke="#111" strokeWidth="1.3" /></svg>
          <svg data-of="pull" viewBox="0 0 22 22" width="22" height="22"><path d="M4 4h6L8 6l8 8 2-2v6h-6l2-2-8-8-2 2z" fill="#111" stroke="#fff" strokeWidth="1.2" strokeLinejoin="round" /></svg>
        </span>
      </div>
    </div>
  );
}

const GRIPS = [0, 1, 2, 3, 4, 5, 6, 7];

function StillPageRaw({ html, pageRef }: { html: string; pageRef: RefObject<HTMLDivElement | null> }) {
  return <div ref={pageRef} className="dk-still-page" dangerouslySetInnerHTML={{ __html: html }} />;
}
const StillPage = memo(StillPageRaw);
