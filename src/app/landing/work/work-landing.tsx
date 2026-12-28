"use client";

import "../../../styles/spectra-landing.css";
import "../../../styles/spectra-landing-work.css";
import "../../../styles/spectra-landing-work-outside.css";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { LightField } from "../spectra/light/light-field";
import { stillness } from "./film/engine";
import { topOf } from "./film/director";
import { SUBJECTS, type Subject, type SubjectId } from "./film/subjects";
import { Ending } from "./ending";
import { Header } from "./header";
import { outsideFonts } from "./outside/fonts";
import { Stage, type Piece } from "./stage";

const TITLE = "Open your work and everything is there.".split(" ");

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
  const onward = () => window.scrollTo({ top: topOf(1), behavior: stillness() ? "auto" : "smooth" });

  // The front page goes round by itself until the visitor takes hold of it.
  const [held, setHeld] = useState(false);

  const onTaken = (at: number, end: boolean) => {
    const was = order[0]!;
    // From the front page they go round a ring: the first goes to the other side, and what was there passes behind.
    const third = order[2 - at]!;
    if (end) setOrder(order.map((subject, index) => (index === 0 ? order[at + 1]! : index === at + 1 ? was : subject)));
    else setOrder(at ? [order[2]!, was, third] : [order[1]!, third, was]);
    setTaking(null);
    setFinished((all) => all.filter((id) => id !== order[at + 1]!.id && id !== was.id).concat(end || all.includes(was.id) ? was.id : []));
  };

  return (
    <div className={`sp-root wk-root ${outsideFonts}`} style={{ "--wk-a": front.colours[0], "--wk-b": front.colours[1] } as CSSProperties}>
      <div className="wk-light" aria-hidden><span data-k="light-other" /></div>
      <LightField />
      <Header />
      <main className="sp-main">
        <Stage piece={pieceOf(order[0]!)} others={order.slice(1).map(pieceOf)} cycling={!held} onTaking={(at) => setTaking(order[at + 1]!)} onTaken={onTaken}>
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
        </Stage>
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
