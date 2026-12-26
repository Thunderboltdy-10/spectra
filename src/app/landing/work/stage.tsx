"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { follow, stillness } from "./film/engine";
import { compose } from "./film/score";
import { BEAT, BEATS, CLASSMATES, linesFor, RESTS } from "./film/script";
import { FRIEND, keptBeside, type Subject } from "./film/subjects";
import { Board, Brief, Draft, Notes, Source } from "./sheets";
import { ClassSleeve, KeptCard, SleeveFront } from "./sleeve";
import { Calendar, CoachNote, HandInQuestion, IslandField, ManageBac, MarkingDesk, SchoolTask, StudioFoot, TaskRow, WordFoot } from "./windows";
import { StudioTop, WordChrome } from "./workbars";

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

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="wk-page" data-k="page">
      {children}
    </div>
  );
}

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

export function Stage({ subject, name, foot, children }: { subject: Subject; name: string; foot: ReactNode; children: ReactNode }) {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const redraw = useRef<() => void>(() => undefined);
  const shown = useRef(false);
  const lines = linesFor(subject);

  useIsoLayoutEffect(() => {
    const section = sectionRef.current;
    const root = stageRef.current;
    const world = worldRef.current;
    if (!section || !root || !world) return;
    const stage = { root, world, subject };
    let score = compose(stage);
    const still = stillness();
    // Another subject keeps the sleeve and changes what falls into it.
    const from = shown.current ? 0.3 : 0;
    shown.current = true;
    let intro = still || window.scrollY > window.innerHeight * 0.4 ? 1 : from;
    const lean = { x: 0, y: 0 };
    const playhead = follow(section, BEATS, RESTS, (p) => score.play(p, intro, lean));
    // The opening, once: the sleeve arrives and its papers drop into it.
    let opening = 0;
    if (intro < 1) {
      let began = 0;
      const open = (now: number) => {
        began ||= now;
        intro = Math.min(1, from + (now - began) / 1900);
        playhead.redraw();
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
      playhead.redraw();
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
        playhead.redraw();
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
    // The backdrop is fixed behind the page; past the end of the shot it leaves with it.
    const back = document.querySelector<HTMLElement>("[data-k=back]");
    const part = () => {
      const past = Math.min(0, section.getBoundingClientRect().bottom - window.innerHeight);
      if (back) back.style.translate = `0 ${past}px`;
    };
    window.addEventListener("scroll", part, { passive: true });
    part();
    root.dataset.ready = "true";
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(opening);
      cancelAnimationFrame(turning);
      window.removeEventListener("pointermove", point);
      window.removeEventListener("scroll", part);
      observer.disconnect();
      playhead.stop();
      score.leave();
    };
  }, [subject]);

  // A name of a different length moves what is measured from it.
  useEffect(() => redraw.current(), [name]);

  return (
    <section ref={sectionRef} className="wk-shot" style={{ height: `${BEATS * BEAT * 100 + 100}vh` }} aria-label="One assignment, from the day you get it to the day it comes back">
      <div ref={stageRef} className="wk-stage" data-k="stage">
        <div key={subject.id} ref={worldRef} className="wk-world" aria-hidden>
          <div className="wk-mb-place" data-k="mb"><ManageBac subject={subject} name={name} /></div>
          <div className="wk-task-place" data-k="task"><SchoolTask subject={subject} name={name} /></div>
          <div className="wk-ticket" data-k="ticket"><TaskRow day={12} month="Mar" title={name} kind="Summative" time="Friday, 23:59" /></div>

          <Calendar subject={subject} name={name} />

          <div className="wk-wall" data-k="wall">
            {CLASSMATES.map((_, index) => (
              <ClassSleeve key={index} index={index} />
            ))}
          </div>

          {keptBeside(subject.id).map((kept) => (
            <div key={kept.title} className="wk-kept-place" data-k="kept">
              <KeptCard kept={kept} />
            </div>
          ))}

          <MarkingDesk subject={subject} name={name} />

          {/* The assignment. */}
          <div className="wk-sleeve-back" data-body="back" />
          <div className="wk-sleeve-flap" data-body="flap">
            <span>
              <i>
                <Icon name="check" size={30} />
              </i>
            </span>
          </div>
          <div className="wk-sheet" data-sheet="0"><Brief subject={subject} name={name} /></div>
          <div className="wk-sheet" data-sheet="1"><Source subject={subject} /></div>
          <div className="wk-doc" data-sheet="2">
            <span className="wk-doc-mat" data-k="mat" />
            <div className="wk-view" data-view="spectra">
              <div className="wk-chrome-wrap"><StudioTop kind="document" title={name} /></div>
              <Page><Draft subject={subject} name={name} /></Page>
              <div className="wk-foot-wrap"><StudioFoot words={412} /></div>
              <IslandField thread={name} />
            </div>
            <div className="wk-view" data-view="word">
              <div className="wk-chrome-wrap"><WordChrome name={name} /></div>
              <Page><Draft subject={subject} name={name} /></Page>
              <div className="wk-foot-wrap"><WordFoot words={412} /></div>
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
            <div className="wk-sleeve-ours" data-k="ours">
              <b>You</b>
              <small>Handed in</small>
            </div>
          </div>
          <HandInQuestion subject={subject} name={name} />

          {subject.labels.map(([title, from], index) => (
            <p key={title} className="wk-label" data-label={index}>
              <b>{title}</b>
              {from}
            </p>
          ))}
          <span className="wk-quote" data-k="quote">{subject.source.key}</span>
          {subject.coach.map((note) => <CoachNote key={note.said} teacher={subject.teacher} {...note} />)}
          <Hand who="leo" name={FRIEND} />
          <Hand who="you" name="You" />
          <Hand who="spectra" name="Spectra" ai />
          <Hand who="teacher" name={subject.teacher} />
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
        <div className="wk-hero" data-k="hero">{children}</div>
        <div className="wk-hero-foot" data-k="hero-foot">{foot}</div>
      </div>
    </section>
  );
}
