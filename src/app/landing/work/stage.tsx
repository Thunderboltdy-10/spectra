"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Icon } from "@/components/icons";
import type { InteractionState } from "@/features/spectra/collaboration/interaction-model";
import { Surface } from "../kit/presence";
import { follow, stillness } from "./film/engine";
import { compose, type Shift } from "./film/score";
import { BEAT, BEATS, FINISHED, linesFor, OPENS, RESTS, storyAt } from "./film/script";
import { FRIEND, SUBJECTS, type Subject } from "./film/subjects";
import { Choice } from "./choice";
import { AgentMaker, AgentNotes, Agents } from "./agents";
import { Desk, draftId } from "./live/draft";
import { LiveDraft } from "./live/live-draft";
import { playhead } from "./live/playhead";
import { ManageBacMark } from "./outside/chrome";
import { ManageBac, TaskLine, taskOf } from "./outside/managebac";
import { WordFoot, WordTop } from "./outside/word";
import { Board, Brief, Draft, Notes, Source } from "./sheets";
import { SleeveFlap, SleeveFront } from "./sleeve";
import { Calendar, IslandField, SchoolTask } from "./windows";
import { DocumentTop } from "./workbars";

/*
 * The stage: one window that stays while the reader scrolls, with everything
 * the story needs already on it. Nothing here moves by itself; the score
 * (film/score.ts) places each `data-` body for the beat the scroll is at.
 */

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const ARROW = "M2.2 1.6 13.4 8 8.2 9.3 5.6 14.2z";
const PRISM = "M8 1.2 14.2 8 8 14.8 1.8 8z";

function Hand({ who, name, ai = false }: { who: string; name: string; ai?: boolean }) {
  return (
    <span className="wk-hand" data-hand={who} aria-hidden>
      <svg viewBox="0 0 16 16" width="22" height="22">
        <path d={ai ? PRISM : ARROW} fill="currentColor" stroke="#fff" strokeWidth="0.9" strokeLinejoin="round" />
      </svg>
      <span>{name}</span>
    </span>
  );
}

/** Where each paper comes from, by the mark its program is known by. */
const FROM = [
  <ManageBacMark key="0" />,
  <svg key="1" viewBox="0 0 16 16" width="16" height="16"><path d="M3 .5h7l3.5 3.5v11.5H3z" fill="#fff" stroke="#b9b4ac" /><rect y="6.5" width="13" height="6.5" rx="1.2" fill="#d93025" /><path d="M2 11.5V8h1a1 1 0 0 1 0 2H2m3.5-2v3.5h.6a1.7 1.7 0 0 0 0-3.5zM11 8H9.300v3.5m0-1.7h1.400" fill="none" stroke="#fff" strokeWidth="0.9" /></svg>,
  <Icon key="2" name="document" style={{ color: "var(--type-document)" }} size={18} />,
  <Icon key="3" name="whiteboard" size={18} />,
  <Icon key="4" name="onenote" size={18} />,
];

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="wk-page" data-k="page">
      {children}
    </div>
  );
}

const wordsIn = ({ draft }: Subject) => Object.values({ ...draft, clearer: "" }).join(" ").split(/\s+/).filter(Boolean).length;

/** A caption, each word written in the colours of the sleeve and dried to ink. */
function Caption({ id, place, words }: { id: string; place: string; words: string }) {
  const parts = words.split(" ");
  return (
    <p className="wk-line" data-line={id} data-place={place} aria-hidden>
      {parts.map((word, index) => (
        <span key={index} data-word style={{ "--hue": index < parts.length / 2 ? "var(--wk-a)" : "var(--wk-b)" } as React.CSSProperties}>
          {word}
          {index < parts.length - 1 ? " " : ""}
        </span>
      ))}
    </p>
  );
}

/** The draft as Spectra shows it, with its header, at any size. */
function DraftSheet({ subject, name }: { subject: Subject; name: string }) {
  return (
    <>
      <div className="wk-doc-top" data-k="doc-top"><DocumentTop title={name} /></div>
      <Page><Draft subject={subject} look="spectra" /></Page>
    </>
  );
}

/** Another piece of work, in a sleeve like the first one's, waiting to be taken. */
function Waiting({ subject, name, done, at, onTake }: { subject: Subject; name: string; done: boolean; at: number; onTake: (at: number) => void }) {
  return (
    <div className="wk-other" data-other={at} style={{ "--wk-a": subject.colours[0], "--wk-b": subject.colours[1] } as CSSProperties}>
      <div aria-hidden>
        <div className="wk-sleeve-back" data-body="back" />
        <div className="wk-sleeve-flap" data-body="flap"><SleeveFlap /></div>
        <div className="wk-sheet" data-sheet="0"><Brief subject={subject} name={name} /></div>
        <div className="wk-sheet" data-sheet="1"><Source subject={subject} /></div>
        <div className="wk-doc" data-sheet="2">
          <span className="wk-doc-mat" />
          <div className="wk-view" data-view="spectra"><DraftSheet subject={subject} name={name} /></div>
        </div>
        <div className="wk-sheet wk-sheet-board" data-sheet="3"><Board subject={subject} /></div>
        <div className="wk-sheet" data-sheet="4"><Notes subject={subject} /></div>
        <div className="wk-sleeve-front" data-body="front"><SleeveFront subject={subject} name={name} /></div>
      </div>
      <button type="button" className="wk-take" onClick={() => onTake(at)} aria-label={done ? `${name}, finished. Open it again` : `Open ${name}`} />
    </div>
  );
}

export type Piece = { subject: Subject; name: string; done: boolean };
/** How long taking another one to the front is, in milliseconds. */
const TAKING = 1150;

export function Stage({ piece, others, onTaking, onTaken, children }: { piece: Piece; others: Piece[]; onTaking: (at: number) => void; onTaken: (at: number, finished: boolean) => void; children: ReactNode }) {
  const { subject, name } = piece;
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const redraw = useRef<() => void>(() => undefined);
  const draw = useRef<() => void>(() => undefined);
  const place = useRef(0);
  const shown = useRef(false);
  const shift = useRef<Shift | null>(null);
  const lines = linesFor(subject, others.every((other) => other.done));
  // The draft in the app's own editor, how far its edits are, and who is in it.
  const [desk] = useState(() => new Desk());
  const [head] = useState(playhead);
  const [pages, setPages] = useState<boolean | null>(null);
  // The editor opens once the sleeves have settled: nobody sees it before the scroll begins.
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setOpened(subject.id), 700);
    return () => window.clearTimeout(timer);
  }, [subject]);
  const [people, setPeople] = useState<InteractionState[]>([]);
  const measured = useRef<string | null>(null);
  const waiting = others.map((other) => `${other.subject.id}${other.done ? "+" : ""}`).join();
  const settled = useCallback(() => {
    // The place for the diagram in the text may have come just now.
    if (measured.current === subject.id) return draw.current();
    measured.current = subject.id;
    redraw.current();
  }, [subject]);

  useIsoLayoutEffect(() => {
    const section = sectionRef.current;
    const root = stageRef.current;
    const world = worldRef.current;
    if (!section || !root || !world) return;
    const nodes = [...root.querySelectorAll<HTMLElement>("[data-other]")];
    const stage = { root, world, subject, head, others: waiting.split(",").map((id, index) => ({ node: nodes[index]!, done: id.endsWith("+"), id: id.replace("+", "") as Subject["id"] })) };
    let score = compose(stage);
    setPages(root.dataset.narrow !== "true");
    measured.current = null;
    const still = stillness();
    // One that was taken from the others is in its place already.
    let intro = still || shown.current || window.scrollY > window.innerHeight * 0.4 ? 1 : 0;
    shown.current = true;
    const lean = { x: 0, y: 0 };
    const film = follow(section, BEATS, RESTS, (p) => {
      if (!shift.current) place.current = p;
      score.play(place.current, intro, lean, shift.current);
    });
    // At once: this may be the frame after another one was taken.
    if (intro === 1) film.redraw();
    draw.current = () => film.redraw();
    // The opening, once: the sleeve arrives and its papers drop into it.
    let opening = 0;
    if (intro < 1) {
      let began = 0;
      const open = (now: number) => {
        began ||= now;
        intro = Math.min(1, (now - began) / 1900);
        film.redraw();
        if (intro < 1) opening = requestAnimationFrame(open);
      };
      opening = requestAnimationFrame(open);
    }
    // The pointer, followed with a delay so the sleeve turns like something held.
    const aim = { x: 0, y: 0 };
    let turning = 0;
    const turn = () => {
      turning = 0;
      lean.x += (aim.x - lean.x) * 0.09;
      lean.y += (aim.y - lean.y) * 0.09;
      film.redraw();
      if (Math.abs(aim.x - lean.x) + Math.abs(aim.y - lean.y) > 0.004) turning = requestAnimationFrame(turn);
    };
    const point = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      aim.x = (event.clientX / window.innerWidth) * 2 - 1;
      aim.y = (event.clientY / window.innerHeight) * 2 - 1;
      if (!turning) turning = requestAnimationFrame(turn);
    };
    if (!still) window.addEventListener("pointermove", point, { passive: true });
    let size = `${root.clientWidth}x${root.clientHeight}`;
    let raf = 0;
    const again = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        size = `${root.clientWidth}x${root.clientHeight}`;
        score = compose(stage);
        film.redraw();
      });
    };
    redraw.current = again;
    const observer = new ResizeObserver(() => {
      if (size !== `${root.clientWidth}x${root.clientHeight}`) again();
    });
    observer.observe(root);
    // The first measure may have been in a stand-in font.
    let alive = true;
    void document.fonts?.ready.then(() => alive && again());
    root.dataset.ready = "true";
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(opening);
      cancelAnimationFrame(turning);
      window.removeEventListener("pointermove", point);
      observer.disconnect();
      film.stop();
      score.leave();
    };
  }, [subject, waiting, head]);

  /** Brings one of the others to the front, and the top of the page with it when this one is finished. */
  const take = (at: number) => {
    const section = sectionRef.current;
    if (shift.current || !section) return;
    const t = storyAt(place.current);
    const end = t > FINISHED - 0.6;
    if (!end && t > OPENS + 0.6) return;
    // The stage may have begun to leave the window.
    if (end) window.scrollTo({ top: section.offsetTop + section.offsetHeight - window.innerHeight, behavior: stillness() ? "auto" : "smooth" });
    onTaking(at);
    const now: Shift = { at, k: 0, end };
    shift.current = now;
    let began = 0;
    const long = stillness() ? 1 : TAKING;
    const move = (time: number) => {
      began ||= time;
      now.k = Math.min(1, (time - began) / long);
      if (now.k < 1) {
        draw.current();
        requestAnimationFrame(move);
        return;
      }
      window.scrollTo({ top: 0, behavior: "instant" });
      shift.current = null;
      place.current = 0;
      flushSync(() => onTaken(at, end));
    };
    requestAnimationFrame(move);
  };

  // A name of a different length moves what is measured from it.
  useEffect(() => redraw.current(), [name]);

  const all = [piece, ...others];
  const choice = (
    <Choice
      label="See it for another piece of work"
      hideLabel
      className="wk-hero-choice"
      of={SUBJECTS.map(({ id, label }) => ({ id, name: label }))}
      at={subject.id}
      onPick={(id) => take(all.findIndex((each) => each.subject.id === id) - 1)}
    />
  );

  return (
    <section ref={sectionRef} className="wk-shot" style={{ height: `${BEATS * BEAT * 100 + 100}vh` }} aria-label="One piece of work, from the day you get it to the day it is finished">
      <div ref={stageRef} className="wk-stage" data-surface-shown data-k="stage">
        <Surface id={draftId(subject.id)} states={people} className="wk-people">
        <div key={subject.id} ref={worldRef} className="wk-world" aria-hidden style={{ "--wk-a": subject.colours[0], "--wk-b": subject.colours[1] } as CSSProperties}>
          <div className="wk-mb-place" data-k="mb"><ManageBac subject={subject} name={name} /></div>
          <div className="wk-task-place" data-k="task"><SchoolTask subject={subject} name={name} /></div>
          <div className="wx-ticket" data-k="ticket"><TaskLine task={taskOf(subject, name)} /></div>

          <Calendar subject={subject} name={name} />

          {/* The piece of work. */}
          <div className="wk-sleeve-back" data-body="back" />
          <div className="wk-sleeve-flap" data-body="flap"><SleeveFlap /></div>
          <div className="wk-sheet" data-sheet="0"><Brief subject={subject} name={name} /></div>
          <div className="wk-sheet" data-sheet="1"><Source subject={subject} /></div>
          <div className="wk-doc" data-sheet="2">
            <span className="wk-doc-mat" data-k="mat" />
            <div className="wk-view" data-view="spectra">
              <DraftSheet subject={subject} name={name} />
              <div className="wk-live" data-k="live">
                {pages === null || opened !== subject.id ? null : <LiveDraft key={subject.id} desk={desk} subject={subject} name={name} head={head} pages={pages} onStates={setPeople} onReady={settled} />}
              </div>
              <i className="wk-scan" data-k="scan" />
              <IslandField thread={name} />
            </div>
            <div className="wk-view" data-view="word">
              <div className="wk-chrome-wrap"><WordTop name={name} /></div>
              <Page><Draft subject={subject} look="word" /></Page>
              <div className="wk-foot-wrap"><WordFoot words={wordsIn(subject)} /></div>
            </div>
            <span className="wk-seam" data-k="seam" />
          </div>
          <div className="wk-sheet wk-sheet-board" data-sheet="3">
            <Board subject={subject}>
              {[subject.board.you, subject.board.leo].map((note, index) => (
                <span key={note.text} className="wk-board-label" data-k={index ? "label-leo" : "label-you"} style={{ left: `${note.x}%`, top: `${note.y}%`, color: note.ink }}><b /></span>
              ))}
            </Board>
          </div>
          <div className="wk-sheet" data-sheet="4"><Notes subject={subject} /></div>
          <div className="wk-sleeve-front" data-body="front">
            <SleeveFront subject={subject} name={name} />
          </div>
          <span className="wk-burst" data-k="burst">
            {Array.from({ length: 32 }, (_, index) => <i key={index} style={{ "--turn": `${index * 11.25}deg`, "--far": 0.7 + ((index * 7) % 11) / 11 } as CSSProperties} />)}
          </span>
          <IslandField thread={subject.agents.reader.name} agent />
          <AgentNotes subject={subject} />
          <Agents subject={subject} />
          <AgentMaker subject={subject} />

          {subject.labels.map(([title, from], index) => (
            <p key={title} className="wk-label" data-label={index}>
              <b>{title}</b>
              {FROM[index]}{from}
            </p>
          ))}
          <span className="wk-quote" data-k="quote">{subject.source.key}</span>
          <Hand who="leo" name={FRIEND} />
          <Hand who="you" name="You" />
          <Hand who="spectra" name="Spectra" ai />
        </div>
        </Surface>
        <div className="wk-others">
          {others.map((other, at) => (
            <Waiting key={other.subject.id} {...other} at={at} onTake={take} />
          ))}
        </div>

        {lines.map((line) => (
          <Caption key={`${subject.id}-${line.id}`} id={line.id} place={line.place} words={line.words} />
        ))}
        {/* The same sentences for a screen reader, which has no use for where the scroll is. */}
        <div className="sr-only">
          {lines.map((line) => (
            <h2 key={line.id}>{line.words}</h2>
          ))}
        </div>
        <div className="wk-hero" data-k="hero">
          {children}
          {choice}
        </div>
        {/* A small window has it at its foot, under the sleeves. */}
        <div className="wk-hero-foot" data-k="hero-foot">{choice}</div>
      </div>
    </section>
  );
}
