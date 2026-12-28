"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { createWhiteboardNode, normalizeWhiteboardContent, type WhiteboardContent } from "@/features/spectra/whiteboard/model";
import { strokePath } from "@/features/spectra/whiteboard/ink";
import { ShowcaseWatch } from "@/features/spectra/collaboration/local-only";
import { addInkStroke, placedStrokes } from "@/features/spectra/whiteboard/ink-edit";
import { InlineStudio } from "../../kit/inline-studio";
import { useLoop } from "../../spectra/loop";
import { Scaled } from "../../spectra/window";
import { GALLERY } from "../../world/gallery";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { Buttons } from "../outside/chrome";
import { Glyph } from "./glyphs";
import written from "./ink.json";

/*
 * A page of OneNote and the same page in Spectra. What is written on either
 * with a pen is on the other as ink, stroke by stroke. Both are there to be
 * written on: the page in the pen they pick, the board with its own pen
 * already in hand.
 */

type Line = [number, number][];
type Ink = { colour: string; width: number; line: Line; /** It was drawn in Spectra, so the page draws it as it comes. */ came?: boolean };
const PENS = { ink: "#1f1f1f", violet: "#7a4fb5", rose: "#d0458e", blue: "#2f5fb3" } as const;
type Pen = keyof typeof PENS;
const GROUPS = (written as { c: string; l: number[][][] }[]).map(({ c, l }) => l.map((line): Ink => ({ colour: PENS[c as Pen], width: c === "ink" ? 2.6 : 3.4, line: line as Line })));
/** The cell part is drawn already; what is beside it is written as they watch. */
const BEFORE = GROUPS.slice(0, 2).flat();
const AFTER = GROUPS.slice(2);
const PAGE = { width: 720, height: 430 };
const TITLE = "Mitochondria";
const NOTE = "Respiration happens in here. This is where the ATP is made.";

const BOARD = (() => {
  const base = normalizeWhiteboardContent({ pages: [{ id: "page", name: TITLE }], layers: [{ id: "ink", pageId: "page", name: "Notebook", visible: true, locked: false }], nodes: [], edges: [] });
  const text = (id: string, words: string, x: number, y: number, width: number, size: number) => ({ ...createWhiteboardNode("text", "page", "ink", x, y), id, width, content: { text: words }, style: { color: "var(--text-primary)", fontSize: size } });
  return { ...base, nodes: [text("title", TITLE, 40, 20, 640, 34), text("note", NOTE, 40, 372, 640, 19)] };
})();

/** A board with these lines of ink added to it. */
function boardWith(ink: Ink[], on: WhiteboardContent = BOARD): WhiteboardContent {
  const board = structuredClone(on) as WhiteboardContent;
  for (const { colour, width, line } of ink)
    addInkStroke(board, { pageId: "page", layerId: "ink", tool: "pen", color: colour, width, points: { x: Float64Array.from(line, ([x]) => x), y: Float64Array.from(line, ([, y]) => y) } });
  return board;
}
/** The lines of ink on a board, whoever drew them. */
const inkOf = (board: WhiteboardContent): Ink[] =>
  board.nodes.filter((node) => node.type === "drawing").flatMap((node) => placedStrokes(node).map(({ color, width, points }) => ({ colour: color, width, line: Array.from(points.x, (x, index): [number, number] => [x, points.y[index]!]) })));
const wordsOf = (board: WhiteboardContent, id: string) => String((board.nodes.find((node) => node.id === id)?.content as { text?: unknown } | undefined)?.text ?? "");
/** The same line, however it was packed on its way. */
const sameLine = (a: Ink, b: Ink) => a.colour === b.colour && Math.hypot(a.line[0]![0] - b.line[0]![0], a.line[0]![1] - b.line[0]![1]) < 1.5 && Math.hypot(a.line.at(-1)![0] - b.line.at(-1)![0], a.line.at(-1)![1] - b.line.at(-1)![1]) < 1.5;
const workWith = (ink: Ink[], turn: number): SpectraArtifact => ({ ...GALLERY.whiteboard, _id: `dk-notebook-${turn}`, title: TITLE, content: boardWith(ink) as never });
const wayOf = (line: Line) => strokePath(Float64Array.from(line, ([x]) => x), Float64Array.from(line, ([, y]) => y));

export function Notebook() {
  const sceneRef = useRef<HTMLElement>(null);
  const pageRef = useRef<SVGSVGElement>(null);
  const theirs = useTheirs();
  const [ink, setInk] = useState<Ink[]>(BEFORE);
  const [live, setLive] = useState<Ink | null>(null);
  const [pen, setPen] = useState<Pen>("blue");
  const [work, setWork] = useState(() => workWith(BEFORE, 0));
  const turn = useRef(0);
  const all = useRef(BEFORE);
  const board = useRef(work.content as unknown as WhiteboardContent);
  const boardRef = useRef<HTMLDivElement>(null);
  const [words, setWords] = useState({ title: TITLE, note: NOTE });
  const running = useRef<AbortController | null>(null);

  const lay = useCallback((next: WhiteboardContent) => {
    board.current = next;
    setWork((was) => ({ ...was, content: next as never, updatedAt: was.updatedAt + 1 }));
  }, []);
  /** Drawn on the page, it is on the board with whatever else is there. */
  const add = useCallback((next: Ink) => {
    all.current = [...all.current, next];
    setInk(all.current);
    lay(boardWith([next], board.current));
  }, [lay]);
  const fresh = useCallback(() => {
    turn.current += 1;
    all.current = BEFORE;
    setInk(BEFORE);
    setWords({ title: TITLE, note: NOTE });
    lay(boardWith(BEFORE));
  }, [lay]);
  /** And what is drawn, rubbed out or written on the board is on the page. */
  const heard = useCallback((_id: string, content: unknown) => {
    const next = content as WhiteboardContent;
    if (next === board.current || !Array.isArray(next?.nodes)) return;
    board.current = next;
    const there = inkOf(next);
    const was = all.current;
    if (there.length !== was.length || !there.every((line, index) => sameLine(line, was[index]!))) {
      all.current = there.map((line) => was.find((each) => sameLine(each, line)) ?? { ...line, came: true });
      setInk(all.current);
    }
    setWords((said) => {
      const now = { title: wordsOf(next, "title"), note: wordsOf(next, "note") };
      return now.title === said.title && now.note === said.note ? said : now;
    });
  }, []);
  // Spectra's own pen is in hand on the board, so the first press on it draws.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const pen = [...(boardRef.current?.querySelectorAll<HTMLButtonElement>('button[aria-label="Pen"]') ?? [])].find((button) => button.offsetParent && button.getBoundingClientRect().width > 0);
      if (!pen) return;
      window.clearInterval(timer);
      if (pen.getAttribute("aria-pressed") !== "true") pen.click();
    }, 300);
    return () => window.clearInterval(timer);
  }, []);

  useLoop(sceneRef, {
    threshold: 0.25,
    open: async ({ wait, still }) => {
      if (still) {
        for (const each of AFTER.flat()) add(each);
      }
      await wait(250);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      const back = await theirs.done(beat);
      if (signal.aborted) return;
      if (round || back) {
        fresh();
        await wait(500);
      }
      running.current = new AbortController();
      const own = running.current.signal;
      const over = () => signal.aborted || own.aborted;
      for (const [index, group] of AFTER.entries()) {
        for (const each of group) {
          // The last of it is drawn in Spectra, and the page has it from there.
          if (index === AFTER.length - 1) {
            if (over()) return;
            all.current = [...all.current, { ...each, came: true }];
            lay(boardWith([each], board.current));
            await wait(150);
            setInk(all.current);
            await wait(170);
            continue;
          }
          const step = Math.max(1, Math.round(each.line.length / 7));
          for (let end = 2; end < each.line.length + step; end += step) {
            if (over()) return setLive(null);
            setLive({ ...each, line: each.line.slice(0, end) });
            await wait(12);
          }
          add(each);
          setLive(null);
          await wait(34);
        }
        await wait(260);
        if (over()) return;
      }
      await wait(4200);
    },
  });

  /* The visitor's own pen. */
  const drawing = useRef<Line | null>(null);
  const at = (event: PointerEvent): [number, number] => {
    const box = pageRef.current!.getBoundingClientRect();
    return [((event.clientX - box.left) / box.width) * PAGE.width, ((event.clientY - box.top) / box.height) * PAGE.height];
  };
  const start = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = [at(event)];
  };
  const move = (event: PointerEvent) => {
    if (!drawing.current) return;
    drawing.current.push(at(event));
    setLive({ colour: PENS[pen], width: 3, line: [...drawing.current] });
  };
  const end = () => {
    const line = drawing.current;
    drawing.current = null;
    setLive(null);
    if (!line || line.length < 3) return;
    add({ colour: PENS[pen], width: 3, line });
  };

  return (
    <section ref={sceneRef} className="hw-scene" data-lay="top" {...tone("#a05ac8", "#e58a5c")} aria-labelledby="dk-notebook">
      <Thought id="dk-notebook" text="Your OneNote as well.">
        On Windows, your OneNote notebooks come too, with your handwriting. Draw on either of these and it is on the other as you draw.
      </Thought>
      <div
        className="hw-stage dk-pages"
        onPointerDownCapture={(event) => {
          theirs.on.onPointerDownCapture(event);
          if (event.isTrusted) running.current?.abort();
        }}
        onKeyDownCapture={theirs.on.onKeyDownCapture}
      >
        <Scaled width={760} height={600} least={0.72} shortest={400} className="dk-pages-one">
          <div className="dk-note">
            <div className="dk-note-title">
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden><rect x="5" y="2" width="13" height="16" rx="2" fill="#ca64ea" /><path d="M14 6.5h4v3.5h-4zM14 10h4v4h-4z" fill="#8a2da5" /><rect x="1" y="5" width="11" height="11" rx="1.5" fill="#7719aa" /><path d="M4 13V8l5 5V8" fill="none" stroke="#fff" strokeWidth="1.5" /></svg>
              <b>{words.title} - OneNote</b>
              <Buttons />
            </div>
            <div className="dk-note-tabs">{["File", "Home", "Insert", "Draw", "History", "Review", "View", "Help"].map((tab) => <span key={tab} data-on={tab === "Draw" ? "" : undefined}>{tab}</span>)}</div>
            <div className="dk-note-ribbon">
              <Glyph of="lasso" size={20} /><Glyph of="rubber" size={20} /><i />
              <span role="radiogroup" aria-label="Pen">
                {(Object.keys(PENS) as Pen[]).map((each) => (
                  <button key={each} type="button" role="radio" aria-checked={each === pen} aria-label={{ ink: "Black", violet: "Violet", rose: "Pink", blue: "Blue" }[each]} style={{ "--ink": PENS[each] } as CSSProperties} onClick={() => setPen(each)}>
                    <svg viewBox="0 0 20 40" width="20" height="40" aria-hidden><path d="M5 40V15h10v25z" fill="var(--ink)" /><path d="M5 15 9 4.5h2L15 15z" fill="#e6e2ea" stroke="#c9c4cf" strokeWidth=".6" /><path d="M8.7 5.2 10 1.5l1.3 3.7z" fill="var(--ink)" /></svg>
                  </button>
                ))}
              </span>
              <i /><Glyph of="undo" size={18} /><Glyph of="redo" size={18} />
            </div>
            <div className="dk-note-sections"><span><Glyph of="book" size={16} />Biology<Glyph of="chevronDown" size={12} /></span><b>Cells</b><span>Enzymes</span><span>Respiration</span><Glyph of="add" size={14} /></div>
            <div className="dk-note-page">
              <h3>{words.title}</h3>
              <p>Tuesday, March 2, 2027<span>10:42 AM</span></p>
              <svg ref={pageRef} className="dk-note-ink" viewBox={`0 0 ${PAGE.width} ${PAGE.height}`} role="img" aria-label="A drawing of a mitochondrion. Draw on the page with the pointer." onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
                <rect width={PAGE.width} height={PAGE.height} fill="transparent" />
                {[...ink, ...(live ? [live] : [])].map(({ colour, width, line, came }, index) => <path key={index} pathLength={came ? 1 : undefined} className={came ? "dk-ink-came" : undefined} d={wayOf(line)} fill="none" stroke={colour} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />)}
              </svg>
              <p className="dk-note-typed">{words.note}</p>
            </div>
          </div>
        </Scaled>
        <div ref={boardRef} className="dk-pages-two">
          <Scaled width={680} height={600} least={0.8} shortest={420}>
            <ShowcaseWatch.Provider value={heard}>
              <InlineStudio work={work} instanceKey={work._id} label="Biology SL" className="sp-studio" />
            </ShowcaseWatch.Provider>
          </Scaled>
        </div>
      </div>
    </section>
  );
}
