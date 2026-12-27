"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import type { Editor } from "@tiptap/core";
import type { ActorIdentity } from "@/features/spectra/collaboration/interaction-model";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { editorIn, waitForEditor } from "../../kit/doc-hand";
import { useHands } from "../../spectra/hands";
import { shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { SpectraHere, type Front } from "../chatgpt-and-claude/beside";
import { Choice } from "../choice";
import { LAB_REPORT } from "../how-it-works/how-works";
import { YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { tone } from "../how-it-works/thought";
import { useWritten } from "../how-it-works/written";
import { Computer, Fit, OwnWindow } from "./computer";
import { Download, DownloadNow } from "./download";
import { bring, doc, Paper, patchEditor, patchPaper, readEditor, readPaper, WordWindow, wordsOf, type Block } from "./paper";
import { OPTIONS, useWhich } from "./which";

/*
 * Their computer, with one lab report open twice: in Word and in Spectra.
 * Whatever is written in one is there in the other as it is written, letter
 * by letter, whoever writes it. Both are there to be written in.
 */

const FIRST = (LAB_REPORT.content as { blocks: Block[] }).blocks.map((block) => (block.id === "r-title" ? { ...block, text: "Yeast and temperature" } : block));
const WRITER: ActorIdentity = { clientId: "dk-you", kind: "human", name: "You", accountId: "you" };
const START = { ...LAB_REPORT, title: `${LAB_REPORT.title}.docx`, content: doc(FIRST) } as SpectraArtifact;

/** What you write in Word, what you go on to write in Spectra, and what Spectra adds. */
const IN_WORD = " At 45 °C the yeast made 12.1 cm³.";
const IN_SPECTRA = " That is less than at 35 °C.";
const adding = (blocks: Block[], words: string) => blocks.map((block) => (block.id === "r-b1" ? { ...block, text: block.text + words } : block));
const ONE = adding(FIRST, IN_WORD);
const TWO = adding(ONE, IN_SPECTRA);
const THREE: Block[] = [
  ...TWO,
  { id: "r-c", type: "heading", text: "What I would do better", attrs: { level: 2 } },
  { id: "r-c1", type: "paragraph", text: "I would measure each temperature three times and use the average." },
];
const SIZES = [
  { from: 1080, width: 1360, height: 740 },
  { from: 600, width: 980, height: 760 },
  { from: 0, width: 430, height: 860 },
];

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
      <p>Spectra for desktop keeps them the same in both places. Write in Word or write in Spectra, and it is one file.</p>
      <div className="dk-get">
        {away ? <Download /> : <DownloadNow />}
        <Choice label="My computer is" hideLabel of={OPTIONS} at={os} onPick={choose} />
      </div>
      <div ref={roomRef} className="ca-top dk-top">
        <OneFile key={os} scene={ref} />
      </div>
    </section>
  );
}

function OneFile({ scene }: { scene: React.RefObject<HTMLElement | null> }) {
  const { os } = useWhich();
  const stageRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const spectraRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLSpanElement>(null);
  const { layer: hands, hand } = useHands();
  const { lay, write, face } = useWritten(`dk-top-${os}`);
  const theirs = useTheirs();
  const [words, setWords] = useState(() => wordsOf(FIRST));
  const [front, setFront] = useState<Front>("work");
  /** Which side is being changed because the other one was. */
  const copying = useRef(false);
  const editor = useRef<Editor | null>(null);
  const running = useRef<AbortController | null>(null);
  const resting = useRef(0);

  /** The caret on the side that is following: it stands where the last letter arrived. */
  const follow = useCallback((at: { left: number; top: number; bottom: number }, line: Element | null, side: "word" | "spectra") => {
    const stage = stageRef.current?.getBoundingClientRect();
    const caret = caretRef.current;
    if (!stage || !caret) return;
    caret.style.transform = `translate(${at.left - stage.left}px, ${at.top - stage.top}px)`;
    caret.style.height = `${at.bottom - at.top}px`;
    caret.style.setProperty("--trail", `${Math.min(120, Math.max(0, at.left - (line?.getBoundingClientRect().left ?? at.left)))}px`);
    caret.dataset.side = side;
    caret.dataset.on = "";
    window.clearTimeout(resting.current);
    resting.current = window.setTimeout(() => delete caret.dataset.on, 700);
  }, []);

  const toSpectra = useCallback(() => {
    const at = editor.current;
    if (!at || at.isDestroyed || copying.current) return;
    const blocks = readPaper(pageRef.current, readEditor(at));
    copying.current = true;
    const end = patchEditor(at, blocks);
    copying.current = false;
    setWords(wordsOf(blocks));
    if (end !== null) follow(at.view.coordsAtPos(end), at.view.dom.lastElementChild, "spectra");
  }, [follow]);

  const toWord = useCallback(() => {
    const page = pageRef.current;
    if (!page || !editor.current || copying.current) return;
    const blocks = readEditor(editor.current);
    copying.current = true;
    const changed = patchPaper(page, blocks);
    copying.current = false;
    setWords(wordsOf(blocks));
    if (!changed) return;
    bring(changed.line);
    const letter = changed.line.firstChild;
    if (!letter) return;
    const range = document.createRange();
    range.setStart(letter, Math.min(changed.at, letter.textContent?.length ?? 0));
    follow(range.getBoundingClientRect(), changed.line, "word");
  }, [follow]);

  /** Listens to Spectra's page once it is there. */
  const listen = useCallback(() => {
    const now = editorIn(spectraRef.current);
    if (!now || now === editor.current) return;
    editor.current = now;
    now.on("transaction", ({ transaction }) => {
      if (transaction.docChanged) toWord();
    });
  }, [toWord]);
  useEffect(() => () => window.clearTimeout(resting.current), []);

  /** Types on Word's page, as they would. */
  const type = async (block: string, said: string, wait: (ms: number) => Promise<void>, over: () => boolean) => {
    const line = pageRef.current?.querySelector(`[data-block="${block}"]`);
    if (!line) return;
    const typed = document.createElement("span");
    typed.className = "dk-typed";
    line.append(typed);
    for (const letter of said) {
      if (over()) break;
      typed.textContent += letter;
      toSpectra();
      await wait(letter === " " ? 74 : 46);
    }
    // The caret goes; the words are the line's own.
    await wait(500);
    typed.classList.remove("dk-typed");
  };

  /** Shows the end of Spectra's page, where it is written. */
  const lineInSpectra = (index: number) => {
    const line = spectraRef.current?.querySelectorAll<HTMLElement>(".ProseMirror > *")[index];
    if (line) bring(line);
    return line;
  };

  useLoop(scene, {
    threshold: 0.2,
    open: async ({ wait, still, signal }) => {
      lay(still ? { ...START, content: doc(THREE) } : START);
      if (still && pageRef.current) patchPaper(pageRef.current, THREE);
      await waitForEditor(() => spectraRef.current, signal).catch(() => null);
      listen();
      await wait(700);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      const back = await theirs.done(beat);
      if (signal.aborted) return;
      running.current = new AbortController();
      const own = running.current.signal;
      const over = () => signal.aborted || own.aborted || theirs.now();
      listen();
      setFront("work");
      if ((round || back) && editor.current && pageRef.current) {
        copying.current = true;
        patchEditor(editor.current, FIRST);
        patchPaper(pageRef.current, FIRST);
        copying.current = false;
        setWords(wordsOf(FIRST));
        await wait(900);
        if (over()) return;
      }
      const you = hand(YOU, own);
      try {
        const last = pageRef.current?.querySelector('[data-block="r-b1"], p:last-child');
        lineInSpectra(FIRST.length - 1);
        await you.show(last, [0.5, 1.6]);
        await you.click(last, { aim: [0.6, 0.72], ms: 620 });
        if (over()) return;
        await type(last?.getAttribute("data-block") ?? "r-b1", IN_WORD, wait, over);
        await wait(500);
        if (over()) return;
        // Then the same sentence goes on, over in Spectra.
        await you.click(lineInSpectra(FIRST.length - 1), { aim: [0.55, 0.78], ms: 900 });
        void you.hide();
        if (over()) return;
        await write(START, doc(ONE), doc(TWO), { wait, signal: own }, WRITER);
        await wait(700);
        if (over()) return;
        await write(START, doc(TWO), doc(THREE), { wait, signal: own });
        await wait(5200);
      } finally {
        you.remove();
      }
    },
  });

  return (
    <div
      ref={stageRef}
      className="dk-stage"
      onPointerDownCapture={(event) => {
        theirs.on.onPointerDownCapture(event);
        if (event.isTrusted) running.current?.abort();
      }}
      onKeyDownCapture={(event) => {
        theirs.on.onKeyDownCapture(event);
        if (event.key.toLowerCase() === "s" && (event.metaKey || event.ctrlKey)) event.preventDefault();
      }}
    >
      <Fit sizes={SIZES} className="dk-screen">
        <Computer os={os} app="Word">
          <div className="dk-window dk-at-word">
            <WordWindow os={os} name={LAB_REPORT.title} state="Saved" words={words}>
              <Paper blocks={FIRST} pageRef={pageRef} onType={toSpectra} label={`${LAB_REPORT.title}, in Word`} />
            </WordWindow>
          </div>
          <div className="dk-window dk-at-spectra">
            <OwnWindow os={os}>
              <div ref={spectraRef} className="dk-spectra">
                <SpectraHere work={START} front={front} onFront={setFront} onOpen={() => setFront("work")} onShut={() => setFront("library")}>{face}</SpectraHere>
              </div>
            </OwnWindow>
          </div>
        </Computer>
      </Fit>
      <span ref={caretRef} className="dk-follow" aria-hidden />
      {hands}
    </div>
  );
}
