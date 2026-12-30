"use client";

import "../../../styles/spectra-landing.css";
import "../../../styles/spectra-landing-work.css";
import "../../../styles/spectra-landing-work-outside.css";
import { Fragment, startTransition, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { LightField } from "../spectra/light/light-field";
import { stillness } from "./film/engine";
import { CHAPTERS, type Chapter } from "./film/script";
import { SUBJECTS, type Subject, type SubjectId } from "./film/subjects";
import { Ending } from "./ending";
import { Header } from "./header";
import { Hero } from "./hero";
import { outsideFonts } from "./outside/fonts";
import { Scene } from "./scene";
import type { Piece } from "./world";

const TITLE = "Open your work and everything is there.".split(" ");

const inOrder = (order: Subject[], at: number) => {
  // They go round a ring: the first goes to the other side, and what was there passes behind.
  const [was, one, two] = order as [Subject, Subject, Subject];
  return at ? [two, was, one] : [one, two, was];
};

export function WorkLanding() {
  // The one at the front, and the two that wait; taking one of those puts the first in its place.
  const [order, setOrder] = useState<Subject[]>(SUBJECTS);
  const [taking, setTaking] = useState<Subject | null>(null);
  const [finished, setFinished] = useState<SubjectId[]>([]);
  // Until the visitor writes a name of their own, each has its subject's.
  const [named, setNamed] = useState<Partial<Record<SubjectId, string>>>({});
  const front = taking ?? order[0]!;
  const typed = named[front.id] ?? front.work;
  const pieceOf = (subject: Subject): Piece => ({ subject, name: (named[subject.id] ?? subject.work).trim() || "Your work", done: finished.includes(subject.id) });
  const rename = (name: string) => setNamed((names) => ({ ...names, [front.id]: name }));
  const scenesRef = useRef<HTMLDivElement>(null);
  const onward = () => scenesRef.current?.scrollIntoView({ behavior: stillness() ? "auto" : "smooth" });

  // The front page goes round by itself until the visitor takes hold of it, or goes on.
  const [held, setHeld] = useState(false);
  const [looked, setLooked] = useState(true);
  // What the scenes are about: the one that was at the front when the visitor went on. While the top goes round they stay as they are.
  const [told, setTold] = useState(order);
  if (!looked && !taking && told !== order) setTold(order);

  // The editor two of the scenes open is most of the page's weight: read once the top is up and quiet, long before it is needed.
  useEffect(() => {
    const read = () => void import("./live/open").catch(() => undefined);
    const timer = window.setTimeout(() => (typeof window.requestIdleCallback === "function" ? window.requestIdleCallback(read, { timeout: 2000 }) : read()), 2400);
    return () => window.clearTimeout(timer);
  }, []);

  const lightRef = useRef<HTMLSpanElement>(null);
  const onHere = useCallback((chapter: Chapter) => void (lightRef.current && (lightRef.current.style.opacity = chapter.second ? "1" : "0")), []);
  const onLooked = useCallback((now: boolean) => {
    startTransition(() => setLooked(now));
    if (now && lightRef.current) lightRef.current.style.opacity = "0";
  }, []);

  const onTaken = (at: number) => {
    setOrder(inOrder(order, at));
    setTaking(null);
    // One that was finished is opened again.
    setFinished((all) => all.filter((id) => id !== order[at + 1]!.id));
  };
  // Taken at the end, once the first is finished: the two change places, and the top of the page is written anew.
  const [round, setRound] = useState(0);
  const onNext = (at: number) => {
    const was = order[0]!;
    const next = order[at + 1]!;
    const now = order.map((subject) => (subject === was ? next : subject === next ? was : subject));
    setOrder(now);
    setTold(now);
    setTaking(null);
    setFinished((all) => all.filter((id) => id !== next.id && id !== was.id).concat(was.id));
    setRound((count) => count + 1);
  };

  return (
    <div className={`sp-root wk-root ${outsideFonts}`} style={{ "--wk-a": front.colours[0], "--wk-b": front.colours[1] } as CSSProperties}>
      <div className="wk-light" aria-hidden><span ref={lightRef} /></div>
      <LightField />
      <Header />
      <main className="sp-main">
        <Hero piece={pieceOf(order[0]!)} others={order.slice(1).map(pieceOf)} cycling={!held} onTaking={(at) => setTaking(order[at + 1]!)} onTaken={onTaken} onLooked={onLooked}>
          <Fragment key={round}>
            <h1>
              {TITLE.map((word, index) => (
                <span key={index} style={{ "--i": index, "--hue": index < 4 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>
                  {word}{" "}
                </span>
              ))}
            </h1>
            <form
              className="wk-ask"
              onSubmit={(event) => {
                event.preventDefault();
                (document.activeElement as HTMLElement | null)?.blur();
                onward();
              }}
            >
              <label htmlFor="wk-name">What are you working on?</label>
              <div>
                <Name id="wk-name" subject={front.id} value={typed} written={named[front.id] === undefined} onHold={setHeld} onName={rename} />
                <button type="submit" className="wk-button">Show me</button>
              </div>
            </form>
          </Fragment>
        </Hero>
        <div ref={scenesRef}>
          {CHAPTERS.map((chapter) => (
            <Scene key={`${chapter.id}-${told[0]!.id}`} chapter={chapter} piece={pieceOf(told[0]!)} others={told.slice(1).map(pieceOf)} onHere={onHere} onTaking={(at) => setTaking(told[at + 1]!)} onTaken={onNext} />
          ))}
        </div>
        <Ending />
      </main>
    </div>
  );
}

/** The name of the work: written in as each comes round, and the visitor's to change. */
function Name({ id, subject, value, written, onHold, onName }: { id: string; subject: SubjectId; value: string; written: boolean; onHold: (held: boolean) => void; onName: (name: string) => void }) {
  const [shown, setShown] = useState(value.length);
  const first = useRef(subject);
  useEffect(() => {
    if (first.current === subject || !written || stillness()) return;
    first.current = subject;
    let at = 0;
    const timer = window.setInterval(() => {
      at += 1;
      setShown(at);
      if (at >= value.length) window.clearInterval(timer);
    }, 34);
    return () => window.clearInterval(timer);
    // The name is whatever it was when the work came round.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject]);
  return (
    <input
      id={id}
      value={written ? value.slice(0, Math.max(shown, 0)) : value}
      maxLength={34}
      autoComplete="off"
      spellCheck={false}
      onChange={(event) => onName(event.target.value)}
      onFocus={(event) => {
        onHold(true);
        setShown(99);
        event.target.select();
      }}
      onBlur={() => !value.trim() || written ? onHold(false) : undefined}
    />
  );
}
