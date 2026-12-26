"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ShowcaseProvider } from "@/features/spectra/showcase/showcase-provider";
import { WorldContext } from "../kit/world-context";
import { follow, stillness } from "./film/engine";
import { compose } from "./film/score";
import { BEAT, BEATS, LINES, RESTS } from "./film/script";
import type { Subject } from "./film/subjects";
import { Desk } from "./live/desk";
import { playhead } from "./live/playhead";
import { SpectraWindow } from "./live/spectra-window";
import { finishedDraft } from "./live/works";
import { ManageBac } from "./outside/managebac";
import { WordFoot, WordTop } from "./outside/word";

/*
 * The stage: three windows that take turns in one place while the reader
 * scrolls. ManageBac and Word are copies of the real programs; Spectra's is
 * the app itself (live/), reading a stand-in student's work. The score
 * (film/score.ts) moves them and plays the edits.
 */

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The size the outside programs have on a laptop, wide and on a narrow stage. */
const LAPTOP = { wide: 1240, narrow: 560 };

/** Below this, windows fill the screen and what is in them is laid out for a phone. */
const NARROW = 760;

type Room = { narrow: boolean; top: number; width: number; height: number; line: number; title: number; air: number };

function roomFor(width: number, height: number): Room {
  const narrow = width < NARROW;
  const line = narrow ? Math.min(30, width * 0.076) : Math.max(30, Math.min(46, height * 0.052, width * 0.044));
  const top = narrow ? 64 + line * 2.2 + 26 : 64 + line * 1.1 + 34;
  return {
    narrow,
    top,
    width: narrow ? width - 16 : Math.min(1280, width - 40, (height - top) * 1.95),
    height: height - top - (narrow ? 12 : 26),
    line,
    title: narrow ? Math.min(44, width * 0.112) : Math.max(46, Math.min(78, height * 0.09, width * 0.08)),
    air: Math.max(14, Math.min(40, height * 0.038)),
  };
}

/** A caption, each word written in the subject's colours and dried to ink. */
function Caption({ id, words }: { id: string; words: string }) {
  const parts = words.split(" ");
  return (
    <p className="wk-line" data-line={id} aria-hidden>
      {parts.map((word, index) => (
        <span key={index} data-word style={{ "--hue": index < parts.length / 2 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
          {word}
          {index < parts.length - 1 ? " " : ""}
        </span>
      ))}
    </p>
  );
}

function Word({ subject }: { subject: Subject }) {
  const paragraphs = finishedDraft(subject);
  return (
    <div className="wk-word">
      <WordTop name={subject.draft.title} />
      <div className="wk-word-desk">
        <div className="wk-word-page">
          <h4>{subject.draft.heading}</h4>
          {paragraphs.map((text) => <p key={text}>{text}</p>)}
          <p><span data-k="word-typed" /><i className="wk-word-caret" /></p>
        </div>
      </div>
      <WordFoot words={paragraphs.join(" ").split(/\s+/).length} />
    </div>
  );
}

export function Stage({ subject, name, foot, children }: { subject: Subject; name: string; foot: ReactNode; children: ReactNode }) {
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const [desk] = useState(() => new Desk(typeof window !== "undefined" && window.innerWidth < NARROW));
  const [head] = useState(playhead);
  const showcase = useMemo(() => desk.showcase(), [desk]);
  const [room, setRoom] = useState<Room | null>(null);
  /** Where the opening's words end: the window stands under them, and they take their size once their font is in. */
  const [opening, setOpening] = useState(0);
  const heroRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const opened = useRef(false);

  useIsoLayoutEffect(() => {
    const root = stageRef.current;
    if (!root) return;
    const read = () => setRoom((was) => {
      const next = roomFor(root.clientWidth, root.clientHeight);
      return was && JSON.stringify(was) === JSON.stringify(next) ? was : next;
    });
    const measure = () => {
      const hero = heroRef.current;
      if (hero) setOpening(hero.offsetTop + hero.offsetHeight);
    };
    read();
    const sized = new ResizeObserver(() => {
      read();
      measure();
    });
    sized.observe(root);
    if (heroRef.current) sized.observe(heroRef.current);
    return () => sized.disconnect();
  }, []);

  // Before the parts of the window look: they read the name in effects of their own.
  useIsoLayoutEffect(() => desk.rename(name), [desk, name]);

  useIsoLayoutEffect(() => {
    const section = sectionRef.current;
    const root = stageRef.current;
    const world = worldRef.current;
    if (!section || !root || !world || !room || !opening) return;
    const score = compose({ root, world, head, subject, windowed: room, opening });
    let intro = opened.current || stillness() || window.scrollY > window.innerHeight * 0.4 ? 1 : 0;
    const story = follow(section, BEATS, RESTS, (t) => score.play(t, intro));
    // The opening, once: the window rises to its place under the words.
    let rising = 0;
    const done = () => {
      opened.current = true;
      setReady(true);
    };
    if (intro < 1) {
      let began = 0;
      const open = (now: number) => {
        began ||= now;
        intro = Math.min(1, (now - began) / 1500);
        story.redraw();
        if (intro < 1) rising = requestAnimationFrame(open);
        else done();
      };
      rising = requestAnimationFrame(open);
    } else done();
    return () => {
      cancelAnimationFrame(rising);
      story.stop();
    };
  }, [subject, room, opening, head]);

  const fit = room ? room.width / (room.narrow ? LAPTOP.narrow : LAPTOP.wide) : 1;
  const zoom = room ? (room.narrow ? 0.8 : Math.max(0.84, Math.min(1.12, room.width / 1140))) : 1;
  const rail = room && !room.narrow && room.width > 1040 ? "slim" : "none";
  const size = room
    ? ({ "--top": `${room.top}px`, "--width": `${room.width}px`, "--height": `${room.height}px`, "--line": `${room.line}px`, "--title": `${room.title}px`, "--air": `${room.air}px`, "--fit": fit } as CSSProperties)
    : undefined;

  return (
    <section ref={sectionRef} className="wk-shot" style={{ height: `${BEATS * BEAT * 100 + 100}vh` }} aria-label="One assignment, from the day you get it to the day it is finished">
      <div ref={stageRef} className="wk-stage" data-narrow={room?.narrow || undefined} style={size}>
        <div ref={worldRef} className="wk-world" data-surface-shown aria-hidden inert>
          <div className="wk-glow" data-k="glow" />
          {room ? (
            <>
              <div className="wk-win" data-k="app">
                <ShowcaseProvider world={showcase}>
                  <WorldContext.Provider value={desk.world}>
                    <SpectraWindow desk={desk} name={name} subject={subject} head={head} ready={ready} zoom={zoom} rail={rail} width={room.width} />
                  </WorldContext.Provider>
                </ShowcaseProvider>
              </div>
              <div className="wk-win" data-k="mb"><div className="wk-fit"><ManageBac subject={subject} name={name} /></div></div>
              <div className="wk-win" data-k="word"><div className="wk-fit"><Word subject={subject} /></div></div>
              <svg className="wk-pointer" data-k="pointer" viewBox="0 0 21 30"><path d="M1.500 1.500v22.300l5.300-5 3.400 8.200 3.900-1.700-3.400-8h7.300z" fill="#111" stroke="#fff" strokeWidth="1.600" strokeLinejoin="round" /></svg>
            </>
          ) : null}
        </div>
        {LINES.map((line) => <Caption key={line.id} id={line.id} words={line.words} />)}
        {/* The same sentences for a screen reader, which has no use for where the scroll is. */}
        <div className="sr-only">
          {LINES.map((line) => <h2 key={line.id}>{line.words}</h2>)}
        </div>
        <div ref={heroRef} className="wk-hero" data-k="hero">{children}</div>
        <div className="wk-hero-foot" data-k="hero-foot">{foot}</div>
      </div>
    </section>
  );
}
