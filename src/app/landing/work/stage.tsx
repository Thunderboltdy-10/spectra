"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { LivePrism } from "../spectra/prism/live-prism";
import { follow, stillness } from "./film/engine";
import { compose } from "./film/score";
import { ARTICLE as NEWS, BEAT, BEATS, CLASSMATES, DAYS, LINES, MARK, RESTS, REVIEW, WEEK } from "./film/script";
import { Article, Board, Brief, Draft, Notes, SpectraChrome, WordChrome } from "./sheets";
import { ClassSleeve, KEPT, KeptCard, SleeveFront } from "./sleeve";

/*
 * The stage: one window that stays while the reader scrolls, with everything
 * the story needs already on it. Nothing here moves by itself; the score
 * (film/score.ts) places each `data-` body for the beat the scroll is at.
 */

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

const LABELS = [
  ["Instructions", "from your teacher"],
  ["Article", "a PDF from the web"],
  ["Your draft", "a Word document"],
  ["Diagram", "on a whiteboard"],
  ["Class notes", "from OneNote"],
] as const;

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

/** A caption, each word written in the colour of the light it stands in and dried to ink. */
function Caption({ id, place, words }: { id: string; place: string; words: string }) {
  const parts = words.split(" ");
  return (
    <p className="wk-line" data-line={id} data-place={place} aria-hidden>
      {parts.map((word, index) => (
        <span key={index} data-word style={{ "--hue": `var(--wk-spectrum-${Math.min(5, Math.floor((index / parts.length) * 6))})` } as React.CSSProperties}>
          {word}
          {index < parts.length - 1 ? " " : ""}
        </span>
      ))}
    </p>
  );
}

const hours = Array.from({ length: WEEK.to - WEEK.from }, (_, index) => WEEK.from + index);
const span = (at: number, long: number) => ({
  top: `${((at - WEEK.from) / (WEEK.to - WEEK.from)) * 100}%`,
  height: `${(long / (WEEK.to - WEEK.from)) * 100}%`,
});

function Week({ name }: { name: string }) {
  return (
    <div className="wk-week" data-k="week">
      <div className="wk-week-hours" aria-hidden>
        {hours.map((hour) => (
          <span key={hour} style={{ top: `${((hour - WEEK.from) / hours.length) * 100}%` }}>{hour}:00</span>
        ))}
      </div>
      {DAYS.map((day, index) => (
        <div key={day.name} className="wk-week-day" data-week-row>
          <p>
            <b>{day.name}</b>
            <b>{day.short}</b>
          </p>
          <div className="wk-week-lane">
            {WEEK.busy.filter((each) => each.day === index).map((each) => (
              <span key={each.name} className="wk-week-busy" data-week-busy style={span(each.at, each.for)}>
                {each.name}
              </span>
            ))}
          </div>
        </div>
      ))}
      <div className="wk-week-over">
        {WEEK.work.map((each) => (
          <span key={each.name} className="wk-week-work" data-week-work style={{ ...span(each.at, each.for), left: `${each.day * 20}%` }}>
            <b>{each.name}</b>
            <small>{name}</small>
          </span>
        ))}
      </div>
    </div>
  );
}

export function Stage({ name, children }: { name: string; children: ReactNode }) {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const redraw = useRef<() => void>(() => undefined);

  useIsoLayoutEffect(() => {
    const section = sectionRef.current;
    const root = stageRef.current;
    const world = worldRef.current;
    if (!section || !root || !world) return;
    let score = compose({ root, world });
    const still = stillness();
    let intro = still || window.scrollY > window.innerHeight * 0.4 ? 1 : 0;
    const lean = { x: 0, y: 0 };
    const playhead = follow(section, BEATS, RESTS, (t) => score.play(t, intro, lean));
    // The opening, once: the sleeve arrives and its papers drop into it.
    let opening = 0;
    if (intro < 1) {
      let began = 0;
      const open = (now: number) => {
        began ||= now;
        intro = Math.min(1, (now - began) / 1900);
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
        score = compose({ root, world });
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
    root.dataset.ready = "true";
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(opening);
      cancelAnimationFrame(turning);
      window.removeEventListener("pointermove", point);
      observer.disconnect();
      playhead.stop();
      score.leave();
    };
  }, []);

  // A name of a different length moves what is measured from it.
  useEffect(() => redraw.current(), [name]);

  return (
    <section ref={sectionRef} className="wk-shot" style={{ height: `${BEATS * BEAT * 100 + 100}vh` }} aria-label="One assignment, from the day you get it to the day it comes back">
      <div ref={stageRef} className="wk-stage" data-k="stage">
        <div ref={worldRef} className="wk-world" aria-hidden>
          <Week name={name} />

          <div className="wk-wall" data-k="wall">
            {CLASSMATES.map((_, index) => (
              <ClassSleeve key={index} index={index} />
            ))}
          </div>

          {KEPT.map((kept) => (
            <div key={kept.title} className="wk-kept-place" data-k="kept">
              <KeptCard kept={kept} />
            </div>
          ))}

          {/* The assignment. */}
          <div className="wk-sleeve-back" data-body="back" />
          <div className="wk-sleeve-flap" data-body="flap">
            <span>
              <i>
                <Icon name="check" size={30} />
              </i>
            </span>
          </div>
          <div className="wk-sheet" data-sheet="0"><Brief name={name} /></div>
          <div className="wk-sheet" data-sheet="1"><Article /></div>
          <div className="wk-doc" data-sheet="2">
            <span className="wk-doc-mat" data-k="mat" />
            <div className="wk-view" data-view="spectra">
              <div className="wk-chrome-wrap"><SpectraChrome name={name} /></div>
              <Page><Draft name={name} /></Page>
              <div className="wk-island" data-k="island">
                <LivePrism width="54px" />
                <span data-k="island-text" />
              </div>
            </div>
            <div className="wk-view" data-view="word">
              <div className="wk-chrome-wrap"><WordChrome name={name} /></div>
              <Page><Draft name={name} /></Page>
            </div>
            <span className="wk-seam" data-k="seam" />
            <span className="wk-tag" data-k="tag-you">You wrote this</span>
            <span className="wk-tag" data-k="tag-ai">Spectra wrote this</span>
            <span className="wk-score" data-k="score">
              <b>{MARK.score}</b>
              <small>out of {MARK.of}</small>
            </span>
          </div>
          <div className="wk-sheet wk-sheet-board" data-sheet="3">
            <Board>
              <span className="wk-board-label" data-k="label-buyers"><b /></span>
              <span className="wk-board-label" data-k="label-sellers"><b /></span>
            </Board>
          </div>
          <div className="wk-sheet" data-sheet="4"><Notes /></div>
          <div className="wk-sleeve-front" data-body="front">
            <SleeveFront name={name} />
            <div className="wk-sleeve-ours" data-k="ours">
              <b>You</b>
              <small>Handed in</small>
            </div>
          </div>

          {LABELS.map(([title, from], index) => (
            <p key={title} className="wk-label" data-label={index}>
              <b>{title}</b>
              {from}
            </p>
          ))}
          <span className="wk-quote" data-k="quote">{NEWS.key}</span>
          {REVIEW.map((review) => (
            <div key={review.criterion} className="wk-review" data-k="review">
              <p>
                <b>{review.criterion}</b>
                <span>{review.mark}</span>
              </p>
              <p>{review.said}</p>
              <small>
                <Icon name="agent" size={15} />
                Ms Gonzalez&rsquo;s agent
              </small>
            </div>
          ))}
          <Hand who="leo" name="Leo" />
          <Hand who="you" name="You" />
          <Hand who="spectra" name="Spectra" ai />
          <Hand who="teacher" name="Ms Gonzalez" />
        </div>

        {LINES.map((line) => (
          <Caption key={line.id} {...line} />
        ))}
        {/* The same sentences for a screen reader, which has no use for where the scroll is. */}
        <div className="sr-only">
          {LINES.map((line) => (
            <h2 key={line.id}>{line.words}</h2>
          ))}
        </div>
        <div className="wk-hero" data-k="hero">{children}</div>

        <div className="wk-rail" data-k="rail" aria-hidden>
          <span className="wk-rail-line"><i data-k="rail-fill" /></span>
          {DAYS.map((day) => (
            <span key={day.name} data-day>{day.short}</span>
          ))}
        </div>
      </div>
    </section>
  );
}
