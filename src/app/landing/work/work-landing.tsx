"use client";

import "../../../styles/spectra-landing.css";
import "../../../styles/spectra-landing-work.css";
import "../../../styles/spectra-landing-work-outside.css";
import { useState, type CSSProperties } from "react";
import { LightField } from "../spectra/light/light-field";
import { stillness } from "./film/engine";
import { BEAT } from "./film/script";
import { SUBJECTS, type Subject, type SubjectId } from "./film/subjects";
import { Ending, type Paper } from "./ending";
import { Header } from "./header";
import { outsideFonts } from "./outside/fonts";
import { Stage, type Piece } from "./stage";

const papersOf = ({ notes, draft, brief, course }: Subject): [Paper, Paper, Paper] => [
  { title: notes.title, lines: notes.lines },
  { title: draft.heading, lines: [draft.opening] },
  { title: course, lines: [brief.task] },
];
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
  const onward = () => window.scrollTo({ top: window.innerHeight * BEAT * 2.5, behavior: stillness() ? "auto" : "smooth" });

  const onTaken = (at: number, end: boolean) => {
    const was = order[0]!;
    setOrder(order.map((subject, index) => (index === 0 ? order[at + 1]! : index === at + 1 ? was : subject)));
    setTaking(null);
    setFinished((all) => all.filter((id) => id !== order[at + 1]!.id && id !== was.id).concat(end || all.includes(was.id) ? was.id : []));
  };

  return (
    <div className={`sp-root wk-root ${outsideFonts}`} style={{ "--wk-a": front.colours[0], "--wk-b": front.colours[1] } as CSSProperties}>
      <div className="wk-light" aria-hidden><span data-k="light-other" /></div>
      <LightField />
      <Header />
      <main className="sp-main">
        <Stage piece={pieceOf(order[0]!)} others={order.slice(1).map(pieceOf)} onTaking={(at) => setTaking(order[at + 1]!)} onTaken={onTaken}>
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
              <input id="wk-name" value={typed} maxLength={34} autoComplete="off" spellCheck={false} onChange={(event) => rename(event.target.value)} onFocus={(event) => event.target.select()} />
              <button type="submit" className="wk-button">Show me</button>
            </div>
          </form>
        </Stage>
        <Ending name={pieceOf(order[0]!).name} papers={papersOf(order[0]!)} onName={rename} typed={typed} />
      </main>
    </div>
  );
}
