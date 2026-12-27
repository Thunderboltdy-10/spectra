"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { documentContentToProseMirrorJson } from "@/features/spectra/lenses/document-projection";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { editorIn, findText, waitForEditor } from "../../kit/doc-hand";
import { useHands } from "../../spectra/hands";
import { flash, shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { SpectraHere, type Front } from "../chatgpt-and-claude/beside";
import { Choice } from "../choice";
import { LAB_REPORT } from "../how-it-works/how-works";
import { YOU } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { tone } from "../how-it-works/thought";
import { useWritten } from "../how-it-works/written";
import { Computer, Fit, FolderWindow, OwnWindow, type OnDisk } from "./computer";
import { Download } from "./download";
import { useCrossing } from "./light";
import { bring, doc, Paper, readEditor, readPaper, same, WordWindow, wordsOf, type Block } from "./paper";
import { OPTIONS, useWhich } from "./which";

/*
 * Their computer, with one lab report on it twice: the Word file in its
 * folder, and the same report open in Spectra. A line is written in Word and
 * the file is closed, and the line is in Spectra. Spectra adds to it, and
 * when the file is opened again that is in it. Both are there to be written
 * in, and each finds its way to the other.
 */

const FIRST = (LAB_REPORT.content as { blocks: Block[] }).blocks.map((block) => (block.id === "r-title" ? { ...block, text: "Yeast and temperature" } : block));
const REPORT: OnDisk = { id: "report", name: LAB_REPORT.title, kind: "docx" };
const FOLDER: OnDisk[] = [REPORT, { id: "results", name: "Yeast lab results", kind: "xlsx" }, { id: "slides", name: "Respiration slides", kind: "pptx" }, { id: "method", name: "Yeast lab method", kind: "docx" }];
const START = { ...LAB_REPORT, title: `${LAB_REPORT.title}.docx`, content: doc(FIRST) } as SpectraArtifact;

/** What you add in Word, then what Spectra adds to it. */
const LINE = " At 45 °C the yeast made 12.1 cm³.";
const YOURS: Block[] = FIRST.map((block) => (block.id === "r-b1" ? { ...block, text: block.text + LINE } : block));
const BOTH: Block[] = [
  ...YOURS,
  { id: "r-c", type: "heading", text: "What I would do better", attrs: { level: 2 } },
  { id: "r-c1", type: "paragraph", text: "I would measure each temperature three times and use the average." },
];
const SIZES = [
  { from: 1080, width: 1360, height: 740 },
  { from: 600, width: 980, height: 760 },
  { from: 0, width: 430, height: 860 },
];
type Where = "word" | "spectra";

export function Hero() {
  const { os, choose } = useWhich();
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
        <Download />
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
  const wordRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const spectraRef = useRef<HTMLDivElement>(null);
  const { layer: hands, hand } = useHands();
  const { cross, layer, prism } = useCrossing(stageRef, "top");
  const { lay, write, face } = useWritten(`dk-top-${os}`);
  const theirs = useTheirs();
  // The file as it is on the disk, and as Word last had it open.
  const [file, setFile] = useState<{ blocks: Block[]; was?: Block[]; turn: number }>({ blocks: FIRST, turn: 0 });
  const [open, setOpen] = useState(true);
  const [state, setState] = useState("Saved");
  const [front, setFront] = useState<Front>("work");
  const now = useRef({ blocks: FIRST, open: true, busy: false, hush: false });
  const running = useRef<AbortController | null>(null);
  const later = useRef(0);

  const icon = () => stageRef.current?.querySelector(`[data-file="${REPORT.id}"] .dk-file-icon`) ?? null;
  const reports = () => editorIn(spectraRef.current);

  /** Word's window goes into its file, or comes out of it. */
  const turnWord = useCallback(async (to: boolean) => {
    const word = wordRef.current;
    const from = icon()?.getBoundingClientRect();
    if (now.current.open === to) return;
    now.current.open = to;
    if (to) setOpen(true);
    if (word && from && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const box = word.getBoundingClientRect();
      const scale = box.width / word.offsetWidth;
      const small = {
        transform: `translate(${(from.left + from.width / 2 - box.left - box.width / 2) / scale}px, ${(from.top + from.height / 2 - box.top - box.height / 2) / scale}px) scale(${from.width / box.width}, ${from.height / box.height})`,
        opacity: 0,
      };
      const frames = [{ transform: "none", opacity: 1 }, { ...small, opacity: 0.9, offset: 0.86 }, small];
      await word.animate(frames, { duration: to ? 460 : 420, easing: to ? "cubic-bezier(0.7, 0, 0.8, 0.3)" : "cubic-bezier(0.5, 0, 0.75, 0.4)", direction: to ? "reverse" : "normal", fill: "backwards" }).finished.catch(() => undefined);
    }
    if (!to) setOpen(false);
  }, []);

  /** Puts `blocks` in Spectra's page, and lights what is new there. */
  const put = useCallback((blocks: Block[]) => {
    const editor = editorIn(spectraRef.current);
    if (!editor) return;
    const were = readEditor(editor);
    now.current.hush = true;
    editor.commands.setContent(documentContentToProseMirrorJson(doc(blocks) as Record<string, unknown>), { emitUpdate: true });
    now.current.hush = false;
    const fresh = blocks.find((block) => !were.some((old) => old.text === block.text));
    const at = fresh && findText(editor, fresh.text.slice(0, 40));
    const line = at ? editor.view.nodeDOM(editor.state.doc.resolve(at.from).before()) : null;
    if (line instanceof HTMLElement) {
      bring(line);
      line.animate([{ backgroundColor: "rgb(125 99 224 / 0.2)", boxShadow: "0 0 0 6px rgb(125 99 224 / 0.2)" }, { backgroundColor: "rgb(125 99 224 / 0)", boxShadow: "0 0 0 6px rgb(125 99 224 / 0)" }], { duration: 2200, easing: "ease" });
      flash({ el: line, rx: 300, ry: 90, strength: 0.6, hues: [3.6, 5.2], hold: 500 });
    }
  }, []);

  /** Saves what is in Word, closes it, and carries it to Spectra. */
  const save = useCallback(async (signal?: AbortSignal) => {
    if (!now.current.open || now.current.busy) return;
    now.current.busy = true;
    window.clearTimeout(later.current);
    const blocks = readPaper(pageRef.current, now.current.blocks);
    const changed = !same(blocks, now.current.blocks);
    setState("Saved");
    await turnWord(false);
    if (changed) {
      now.current.blocks = blocks;
      setFile((was) => ({ blocks, turn: was.turn + 1 }));
      await cross(icon(), spectraRef.current, signal);
      put(blocks);
    }
    now.current.busy = false;
  }, [cross, put, turnWord]);

  /** Carries what Spectra has to the file, which says it when it is opened again. */
  const keep = useCallback(async (signal?: AbortSignal) => {
    const editor = editorIn(spectraRef.current);
    if (!editor || now.current.busy) return;
    const blocks = readEditor(editor);
    if (same(blocks, now.current.blocks)) return;
    now.current.busy = true;
    await turnWord(false);
    await cross(spectraRef.current, icon(), signal);
    const was = now.current.blocks;
    now.current.blocks = blocks;
    setFile((last) => ({ blocks, was, turn: last.turn + 1 }));
    const file = icon();
    if (file) {
      flash({ el: file, rx: 130, ry: 100, strength: 0.7, hues: [4.4, 5.6], hold: 500 });
      file.animate([{ scale: 1 }, { scale: 1.14 }, { scale: 1 }], { duration: 520, easing: "cubic-bezier(0.3, 0.9, 0.3, 1)" });
    }
    now.current.busy = false;
  }, [cross, turnWord]);

  /** What they change themselves goes across once they have stopped for a moment. */
  const soon = useCallback((where: Where) => {
    if (!theirs.now() || now.current.hush) return;
    window.clearTimeout(later.current);
    if (where === "word") setState("Edited");
    later.current = window.setTimeout(async () => {
      if (where === "word") await save();
      else await keep();
      await new Promise((done) => setTimeout(done, 1300));
      if (!now.current.busy) await turnWord(true);
    }, where === "word" ? 3200 : 1600);
  }, [keep, save, theirs, turnWord]);

  useEffect(() => () => window.clearTimeout(later.current), []);
  useEffect(() => {
    // What is typed in Spectra by the visitor.
    const room = spectraRef.current;
    if (!room) return;
    const typed = () => soon("spectra");
    room.addEventListener("input", typed);
    return () => room.removeEventListener("input", typed);
  }, [soon]);

  /** Types on Word's page, as they would. */
  const type = async (block: string, words: string, wait: (ms: number) => Promise<void>, over: () => boolean) => {
    const line = pageRef.current?.querySelector(`[data-block="${block}"]`);
    if (!line) return;
    const typed = document.createElement("span");
    typed.className = "dk-typed";
    line.append(typed);
    setState("Edited");
    for (const letter of words) {
      if (over()) break;
      typed.textContent += letter;
      await wait(letter === " " ? 58 : 34);
    }
  };

  useLoop(scene, {
    threshold: 0.2,
    open: async ({ wait, still, signal }) => {
      lay(still ? { ...START, content: doc(BOTH) } : START);
      if (still) setFile({ blocks: BOTH, turn: 1 });
      await waitForEditor(() => spectraRef.current, signal).catch(() => null);
      await wait(700);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      const back = await theirs.done(beat);
      if (signal.aborted) return;
      running.current = new AbortController();
      const own = running.current.signal;
      const over = () => signal.aborted || own.aborted || theirs.now();
      if (round || back) {
        // Everything goes back to how it was, behind a closed file.
        setFront("work");
        await turnWord(false);
        now.current.blocks = FIRST;
        setFile((was) => ({ blocks: FIRST, turn: was.turn + 1 }));
        put(FIRST);
        await wait(700);
        if (over()) return;
      }
      setState("Saved");
      await turnWord(true);
      await wait(500);
      const you = hand(YOU, own);
      try {
        const last = pageRef.current?.querySelector('[data-block="r-b1"]');
        await you.show(last, [0.5, 1.6]);
        await you.click(last, { aim: [0.6, 0.72], ms: 620 });
        if (over()) return;
        await type("r-b1", LINE, wait, over);
        await wait(420);
        if (over()) return;
        await you.click(wordRef.current?.querySelector('button[aria-label="Close"]'), { ms: 760 });
        if (over()) return;
        await save(own);
        await wait(1500);
        if (over() || !reports()) return;
        void you.move(icon(), { ms: 900, aim: [0.7, 0.8] });
        await write(START, doc(YOURS), doc(BOTH), { wait, signal: own });
        await wait(500);
        if (over()) return;
        await keep(own);
        await wait(700);
        if (over()) return;
        await you.click(icon(), { ms: 500 });
        await you.press({ light: false });
        await turnWord(true);
        await you.hide();
        await wait(4600);
      } finally {
        you.remove();
      }
    },
  });

  const name = REPORT.name;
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
        if (event.key.toLowerCase() === "s" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          if (pageRef.current?.contains(event.target as Node)) void save();
        }
      }}
    >
      <Fit sizes={SIZES} className="dk-screen">
        <Computer os={os} app={open ? "Word" : "Finder"}>
          <div className="dk-window dk-at-folder">
            <FolderWindow os={os} name="Biology" files={FOLDER} chosen={REPORT.id} onOpen={(each) => each.id === REPORT.id && !now.current.busy && void turnWord(true)} />
          </div>
          <div ref={wordRef} className="dk-window dk-at-word" data-open={open || undefined} inert={!open}>
            <WordWindow os={os} name={name} state={state} words={wordsOf(file.blocks)} onClose={() => void save()}>
              <Paper key={file.turn} blocks={file.blocks} was={file.was} pageRef={pageRef} onType={() => soon("word")} label={`${name}, in Word`} />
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
      {layer}
      <div className="dk-prism">{prism}</div>
      {hands}
    </div>
  );
}
