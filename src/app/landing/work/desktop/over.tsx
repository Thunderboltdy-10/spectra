"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/components/icons";
import { SpectraMark } from "@/components/spectra-mark";
import { presentNode } from "@/features/spectra/artifacts/presentation";
import type { SpectraArtifact } from "@/features/spectra/data/api";
import { nameScore } from "@/features/spectra/find/find-places";
import { OverlayIsland } from "@/features/spectra/find/overlay-island";
import { looksLikePrompt } from "@/features/spectra/find/prompt-like";
import type { TreeNode } from "@/features/spectra/organization/tree-client";
import { useWorld } from "../../kit/world-context";
import { useLoop } from "../../spectra/loop";
import { WORKS } from "../../world/works";
import { SpectraHere, type Front } from "../chatgpt-and-claude/beside";
import { SUBJECTS } from "../film/subjects";
import { LAB_REPORT } from "../how-it-works/how-works";
import type { HowWorld } from "../how-it-works/how-world";
import { useTheirs } from "../how-it-works/theirs";
import { Thought, tone } from "../how-it-works/thought";
import { useWritten } from "../how-it-works/written";
import { ManageBac } from "../outside/managebac";
import { Computer, Fit, OwnWindow } from "./computer";
import { doc, type Block } from "./paper";
import { KEYS, useWhich } from "./which";

/*
 * Something else is open, and two keys bring Spectra over it. The keys go
 * down, light falls out from under them, and where it lands Spectra opens and
 * fills itself in. What is typed finds one of their things, or asks for
 * something to be done; the box grows into Spectra's own window with it open.
 */

const BIOLOGY = SUBJECTS.find(({ id }) => id === "biology")!;
const FIRST = (LAB_REPORT.content as { blocks: Block[] }).blocks;
const ADDED: Block[] = FIRST.flatMap((block) => (block.id === "r-a2" ? [{ id: "r-a3", type: "paragraph", text: "At 45 °C the yeast made 12.1 cm³, about two thirds of what it made at 35 °C." }, block] : [block]));
const ASK = "Add my 45 °C result to the lab report";
type Turn = { type: string; work: SpectraArtifact; to?: Block[] };
const TURNS: Turn[] = [
  { type: "yeast", work: LAB_REPORT },
  { type: ASK, work: LAB_REPORT, to: ADDED },
  { type: "respiration", work: WORKS.deck },
];
const KINDS: [RegExp, SpectraArtifact][] = [[/quiz|test me/i, WORKS.quiz], [/card/i, WORKS.cards], [/slide|present/i, WORKS.deck], [/table|chart|graph|spreadsheet/i, WORKS.sheet], [/note|summar/i, WORKS.notes]];
const SIZES = [
  { from: 1000, width: 1240, height: 720 },
  { from: 600, width: 900, height: 700 },
  { from: 0, width: 430, height: 700 },
];
type Shown = "away" | "find" | "leaving" | "landing" | "spectra";
/** Where Spectra's box stands on the screen (spectra-landing-desktop.css), at each size of it. */
const BOX = { width: 660, side: 28, head: 58, top: [104, 104, 78] };
const later = (ms: number) => new Promise<unknown>((done) => setTimeout(done, ms));
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Over() {
  const { os, called } = useWhich();
  const world = useWorld() as HowWorld;
  const sceneRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const beamRef = useRef<HTMLSpanElement>(null);
  const cameRef = useRef<HTMLDivElement>(null);
  const theirs = useTheirs();
  const { work, lay, write, face } = useWritten(`dk-over-${os}`);
  const [shown, setShown] = useState<Shown>("away");
  const [query, setQuery] = useState("");
  const [down, setDown] = useState(false);
  const [front, setFront] = useState<Front>("work");
  const running = useRef<AbortController | null>(null);

  const [fresh, setFresh] = useState<"box" | "window" | null>(null);
  const shownNow = useRef<Shown>("away");
  const is = useCallback((what: Shown) => shownNow.current === what, []);
  const show = useCallback((next: Shown) => {
    shownNow.current = next;
    setShown(next);
  }, []);

  /** The box's place on the page, and what the screen is drawn at. */
  const boxAt = useCallback(() => {
    const screen = stageRef.current?.querySelector<HTMLElement>(".dk-computer");
    if (!screen) return null;
    const room = screen.getBoundingClientRect();
    const scale = room.width / screen.offsetWidth;
    const size = Number(screen.closest<HTMLElement>("[data-fit]")?.dataset.fit ?? 0);
    const width = Math.min(BOX.width, screen.offsetWidth - BOX.side);
    return { screen, scale, width, left: (screen.offsetWidth - width) / 2, top: BOX.top[size]!, room };
  }, []);

  /** Light falls from under the space bar to where the box will be. */
  const fall = useCallback(() => {
    const beam = beamRef.current;
    const stage = stageRef.current?.getBoundingClientRect();
    const key = stageRef.current?.querySelector('[data-key="space"]')?.getBoundingClientRect();
    const box = boxAt();
    if (!beam || !stage || !key || !box) return;
    const left = box.room.left + box.left * box.scale;
    const wide = box.width * box.scale;
    const top = key.bottom - 4;
    beam.style.left = `${left - stage.left}px`;
    beam.style.top = `${top - stage.top}px`;
    beam.style.width = `${wide}px`;
    beam.style.height = `${box.room.top + (box.top + 6) * box.scale - top}px`;
    beam.style.setProperty("--from", `${((key.left - left) / wide) * 100}%`);
    beam.style.setProperty("--to", `${((key.right - left) / wide) * 100}%`);
    beam.animate(
      [
        { clipPath: "inset(0 -60px 100% -60px)", opacity: 1 },
        { clipPath: "inset(0 -60px 0% -60px)", opacity: 1, offset: 0.34, easing: "linear" },
        { clipPath: "inset(0 -60px 0% -60px)", opacity: 0.9, offset: 0.55, easing: "cubic-bezier(0.5, 0, 0.8, 0.5)" },
        { clipPath: "inset(100% -60px 0% -60px)", opacity: 0 },
      ],
      { duration: 900, easing: "cubic-bezier(0.55, 0, 0.9, 0.5)" },
    );
  }, [boxAt]);

  const press = useCallback(async (wait: (ms: number) => Promise<unknown> = later) => {
    setDown(true);
    if (is("find")) {
      show("leaving");
      await wait(260);
      setDown(false);
      if (is("leaving")) show("away");
      return;
    }
    show("away");
    setQuery("");
    if (!still()) {
      await wait(90);
      fall();
      await wait(290);
    }
    setFresh("box");
    show("find");
    await wait(180);
    setDown(false);
    await wait(420);
    setFresh((was) => (was === "box" ? null : was));
  }, [fall, is, show]);

  /** The box grows into Spectra's window, which fills itself in with the thing open. */
  const open = useCallback(async (next: SpectraArtifact, wait: (ms: number) => Promise<unknown> = later) => {
    lay(next);
    setFront("work");
    show("landing");
    setFresh("window");
    await wait(110);
    show("spectra");
    const window = cameRef.current;
    const box = boxAt();
    if (window && box && !still()) {
      const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = window;
      window.animate(
        [
          { clipPath: `inset(${Math.max(0, box.top - y)}px ${Math.max(0, x + w - box.left - box.width)}px ${Math.max(0, y + h - box.top - BOX.head)}px ${Math.max(0, box.left - x)}px round 24px)` },
          { clipPath: "inset(0px 0px 0px 0px round 11px)", offset: 0.7 },
          { clipPath: "inset(-120px -120px -120px -120px round 11px)" },
        ],
        { duration: 760, easing: "cubic-bezier(0.3, 0.75, 0.2, 1)" },
      );
    }
    await wait(900);
    setFresh((was) => (was === "window" ? null : was));
  }, [boxAt, lay, show]);

  const ask = useCallback(async (text: string) => {
    // Something of a kind they already have opens that; anything else is done to the report.
    const known = KINDS.find(([words]) => words.test(text));
    if (known) return open(known[1]);
    await open(LAB_REPORT);
    await write(LAB_REPORT, doc(FIRST), doc(ADDED), { wait: (ms) => new Promise((done) => setTimeout(done, ms)), signal: new AbortController().signal });
  }, [open, write]);

  // The real keys do it too: the page comes back to here, and it is theirs to type in.
  const heard = useRef(0);
  useEffect(() => {
    if (called === heard.current) return;
    heard.current = called;
    const had = theirs.now();
    running.current?.abort();
    theirs.on.onKeyDownCapture({ isTrusted: true } as never);
    // What the page was playing starts over for them; what they brought up themselves goes away.
    if (!had) show("away");
    const stage = stageRef.current;
    const box = stage?.getBoundingClientRect();
    const far = !box || box.top < 60 || box.top > window.innerHeight * 0.3;
    if (far) sceneRef.current?.scrollIntoView({ block: "start", behavior: still() ? "instant" : "smooth" });
    void (async () => {
      for (let last = -1, tries = 0; far && tries < 40 && last !== window.scrollY; tries += 1) {
        last = window.scrollY;
        await later(90);
      }
      await press();
    })();
  }, [called, press, show, theirs]);

  useLoop(sceneRef, {
    threshold: 0.3,
    open: async ({ wait, still }) => {
      if (still) {
        setQuery("yeast");
        show("find");
      }
      await wait(150);
    },
    round: async (beat) => {
      const { wait, signal, round } = beat;
      await theirs.done(beat);
      if (signal.aborted) return;
      const { type, work: next, to } = TURNS[round % TURNS.length]!;
      running.current = new AbortController();
      const own = running.current.signal;
      const over = () => signal.aborted || own.aborted || theirs.now();
      show("away");
      await wait(round ? 700 : 200);
      if (over()) return;
      await press(wait);
      await wait(80);
      for (let end = 1; end <= type.length; end += 1) {
        if (over()) return;
        setQuery(type.slice(0, end));
        await wait(type[end - 1] === " " ? 30 : type.length > 20 ? 15 : 45);
      }
      await wait(620);
      if (over()) return;
      await open(next, wait);
      if (to) {
        await wait(250);
        if (over()) return;
        await write(next, doc(FIRST), doc(to), { wait, signal: own });
      }
      await wait(2600);
    },
  });

  const keys = KEYS[os];
  return (
    <section ref={sceneRef} className="hw-scene dk-over" data-shown={shown} data-fresh={fresh ?? undefined} data-lay="middle" {...tone("#8f77e6", "#5fa8e8")} aria-labelledby="dk-over">
      <Thought id="dk-over" text="Two keys to open up.">
        Spectra comes up over whatever is open. Find something you have made, or ask for something to be done.
      </Thought>
      <div
        ref={stageRef}
        className="hw-stage"
        onPointerDownCapture={(event) => {
          theirs.on.onPointerDownCapture(event);
          if (event.isTrusted) running.current?.abort();
        }}
        onKeyDownCapture={(event) => {
          theirs.on.onKeyDownCapture(event);
          if (event.key === "Escape") show("away");
        }}
      >
        <button type="button" className="dk-keys" data-down={down || undefined} aria-label={`${keys[0]} and ${keys[1]}: ${shown === "find" ? "put Spectra away" : "bring Spectra up"}`} onClick={() => void press()}>
          <span className="dk-key"><kbd data-key={os}>{os === "mac" ? <i>⌃</i> : null}{keys[0]}</kbd></span>
          <span className="dk-key"><kbd data-key="space">{keys[1]}</kbd></span>
        </button>
        <Fit sizes={SIZES} className="dk-screen">
          <Computer
            os={os}
            app="Chrome"
            dock={false}
            over={shown === "find" || shown === "leaving" || shown === "landing" ? <Find os={os} mine={theirs.now} landing={shown === "landing" ? 26 : shown === "leaving" ? -44 : null} query={query} onQuery={setQuery} onAway={() => show("away")} onOpen={(next) => void open(next)} onAsk={(text) => void ask(text)} world={world} /> : null}
          >
            <div className="dk-window dk-at-page"><ManageBac subject={BIOLOGY} name="Yeast lab report" os={os} /></div>
            <div ref={cameRef} className="dk-window dk-at-came" data-open={shown === "spectra" || undefined} inert={shown !== "spectra"}>
              <OwnWindow os={os}>
                <div className="dk-spectra">
                  <SpectraHere work={work} front={front} onFront={setFront} onOpen={(next) => { lay(next); setFront("work"); }} onShut={() => setFront("library")}>{face}</SpectraHere>
                </div>
              </OwnWindow>
            </div>
          </Computer>
        </Fit>
        <span ref={beamRef} className="dk-beam" aria-hidden />
      </div>
    </section>
  );
}

const Key = ({ children }: { children: string }) => <kbd className="find-key">{children}</kbd>;

/** What is under the box: their things by name, then asking Spectra (components/universal-kbar). */
function Find({ os, mine, landing, query, onQuery, onAway, onOpen, onAsk, world }: { os: string; mine: () => boolean; landing: number | null; query: string; onQuery: (query: string) => void; onAway: () => void; onOpen: (work: SpectraArtifact) => void; onAsk: (text: string) => void; world: HowWorld }) {
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  // Called by the visitor it is theirs to type in; played, it leaves the page's focus alone.
  useEffect(() => {
    if (mine()) field.current?.focus({ preventScroll: true });
  }, [mine]);
  const term = query.trim();
  const prompting = looksLikePrompt(query);
  const found = useMemo(() => {
    const rows = world.rows();
    if (!term) return rows.slice(0, 5);
    return rows.map((row) => ({ row, score: nameScore(row.name, term) })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 5).map(({ row }) => row);
  }, [term, world]);
  const count = found.length + (term ? 1 : 0);
  const chosen = Math.min(at, Math.max(0, count - 1));
  const run = (index: number) => {
    const work = found[index] && !prompting ? world.workOf(found[index]) : null;
    if (work) onOpen(work);
    else if (term) onAsk(term);
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowDown") setAt((chosen + 1) % count);
    else if (event.key === "ArrowUp") setAt((chosen - 1 + count) % count);
    else if (event.key === "Enter") run(event.shiftKey ? count : chosen);
    else return;
    event.preventDefault();
  };
  return (
    <OverlayIsland landing={landing === null ? null : { x: 0, y: landing }} reduced={false} tabs={[]} onTab={() => undefined} onAway={onAway} onKeyDown={onKey} key={os}>
      <div className="find-head" data-prompting={prompting || undefined}>
        <span className="find-head-glyph" aria-hidden>
          <Icon name="search" size={18} className="find-head-search" />
          <SpectraMark size={18} className="find-head-mark" />
        </span>
        <input ref={field} className="find-input" value={query} placeholder="Find anything, or ask Spectra" aria-label="Find anything, or ask Spectra" spellCheck={false} onChange={(event) => { onQuery(event.target.value); setAt(0); }} />
        <button type="button" aria-label="Close" className="find-close" onClick={onAway}><Icon name="close" size={16} /></button>
      </div>
      <div className="find-list" role="listbox" aria-label="Results" hidden={prompting}>
        {found.length ? (
          <div className="find-group">
            <p className="find-group-title">{term ? "In your Library" : "Recent"}</p>
            {found.map((row, index) => <Row key={row.nodeId} row={row} term={term} active={index === chosen} onHover={() => setAt(index)} onRun={() => run(index)} />)}
          </div>
        ) : null}
        {term ? (
          <div className="find-group" data-group="ask">
            <div role="option" aria-selected={chosen === found.length} className="find-row" data-kind="ask" data-active={chosen === found.length || undefined} onMouseMove={() => setAt(found.length)} onClick={() => run(found.length)}>
              {chosen === found.length ? <span className="find-cursor" aria-hidden /> : null}
              <span className="find-tile" data-kind="ask" aria-hidden><SpectraMark size={18} /></span>
              <span className="find-text"><span className="find-label"><span className="find-ask-lead">Ask Spectra</span> <span className="find-ask-words">“{term}”</span></span></span>
              {chosen === found.length ? <Icon name="send" size={14} className="find-go" /> : null}
            </div>
          </div>
        ) : null}
      </div>
      <div className="find-foot">
        <span className="find-keys" aria-hidden>
          {prompting ? <><Key>Enter</Key><span>Send to Spectra</span></> : <><Key>↑</Key><Key>↓</Key><span>Move</span><Key>Enter</Key><span>{chosen === found.length ? "Ask" : "Open"}</span></>}
          <Key>Esc</Key><span>Close</span>
        </span>
      </div>
    </OverlayIsland>
  );
}

function Row({ row, term, active, onHover, onRun }: { row: TreeNode; term: string; active: boolean; onHover: () => void; onRun: () => void }) {
  const look = presentNode(row.typeKey, row.name, row.source?.nativeFormat);
  const from = term ? row.name.toLowerCase().indexOf(term.toLowerCase()) : -1;
  return (
    <div role="option" aria-selected={active} className="find-row" data-kind="thing" data-active={active || undefined} onMouseMove={onHover} onClick={onRun}>
      {active ? <span className="find-cursor" aria-hidden /> : null}
      <span className="find-tile" data-kind="thing" style={{ color: look.color }} aria-hidden><Icon name={look.glyph} size={18} /></span>
      <span className="find-text">
        <span className="find-label">{from < 0 ? row.name : <>{row.name.slice(0, from)}<mark className="find-mark">{row.name.slice(from, from + term.length)}</mark>{row.name.slice(from + term.length)}</>}</span>
        <span className="find-within">{row.parentPath?.[0]}</span>
      </span>
      {active ? <Icon name="arrowRight" size={14} className="find-go" /> : null}
    </div>
  );
}
