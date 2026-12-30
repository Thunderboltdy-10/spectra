"use client";

import { startTransition, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { HALF_OUT } from "./film/score";
import { HERO } from "./film/script";
import { SUBJECTS } from "./film/subjects";
import { useFilm } from "./film/use-film";
import { Choice } from "./choice";
import { playhead } from "./live/playhead";
import { Waiting, World, type Piece } from "./world";

/*
 * The top of the page: one piece of work with its papers standing out of it,
 * and two more beside it. They come round by themselves while the top of the
 * page is what is looked at, or as they are taken.
 */

/** Seconds its papers take to stand out and to go back, and how long they are held out. */
const OUT = 0.95;
const BACK = 0.5;
const HELD = 3.4;
/** So much of it in view, it is what is being looked at. */
const LOOKED_AT = 0.84;

export function Hero({ piece, others, cycling, onTaking, onTaken, onLooked, children }: {
  piece: Piece;
  others: Piece[];
  /** They come round by themselves. */
  cycling: boolean;
  onTaking: (at: number) => void;
  onTaken: (at: number) => void;
  /** Whether it is what is being looked at, or the page has gone on. */
  onLooked: (looked: boolean) => void;
  children: ReactNode;
}) {
  const { subject, name } = piece;
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const worlds = useRef(new Map<string, HTMLDivElement>());
  const keep = useCallback((id: string, node: HTMLDivElement | null) => void (node ? worlds.current.set(id, node) : worlds.current.delete(id)), []);
  const looked = useRef(true);
  const [head] = useState(playhead);
  // Built once each and kept: building one again whenever it came round held up the page. The next is built while this one is shown.
  const [built, setBuilt] = useState<string[]>([subject.id]);
  if (!built.includes(subject.id)) setBuilt([...built, subject.id]);

  const film = useFilm({
    chapter: HERO,
    section: sectionRef,
    stage: stageRef,
    world: (id) => worlds.current.get(id),
    subject,
    waiting: others.map((other) => `${other.subject.id}${other.done ? "+" : ""}`).join(),
    head,
    onView: (share) => {
      const now = share >= LOOKED_AT;
      if (now === looked.current) return;
      looked.current = now;
      onLooked(now);
    },
    // Its papers stand out, are held a while and go back in; then the next one comes round.
    breathe: (show, dt, taking) => {
      show.seconds += dt;
      const leaving = taking || (cycling && looked.current && show.seconds > HELD);
      show.bloom = leaving ? Math.max(0, show.bloom - dt / BACK) : Math.min(1, show.bloom + dt / OUT);
      if (leaving && !taking && show.bloom < HALF_OUT - 0.02) take(1);
    },
  });

  const take = (at: number) => {
    if (film.take(at, false, () => flushSync(() => onTaken(at)))) onTaking(at);
  };
  const takeRef = useRef(take);
  useEffect(() => void (takeRef.current = take));
  const onTake = useCallback((at: number) => takeRef.current(at), []);

  const upNext = others[1]!.subject.id;
  useEffect(() => {
    if (built.includes(upNext)) return;
    let idle = 0;
    const later = typeof window.requestIdleCallback === "function" ? (run: () => void) => (idle = window.requestIdleCallback(run, { timeout: 800 })) : (run: () => void) => (idle = window.setTimeout(run, 60));
    const timer = window.setTimeout(() => later(() => startTransition(() => setBuilt((ids) => (ids.includes(upNext) ? ids : [...ids, upNext])))), 1700);
    return () => {
      window.clearTimeout(timer);
      if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, [built, upNext]);
  // Laid out while it is still away, so that nothing is left to do when it comes to the front.
  useEffect(() => {
    for (const each of worlds.current.values()) if (each.dataset.away) void each.querySelector<HTMLElement>("[data-body=front]")?.offsetWidth;
  }, [built]);

  // A name of a different length moves what is measured from it.
  useEffect(() => film.measure(), [film, name]);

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
    <section ref={sectionRef} className="wk-shot" aria-label="Your work in Spectra">
      <div ref={stageRef} className="wk-stage" data-surface-shown>
        <div className="wk-people">
          {SUBJECTS.filter(({ id }) => built.includes(id)).map((each) => (
            <World key={each.id} subject={each} name={all.find((one) => one.subject.id === each.id)?.name ?? name} parts={HERO.parts} away={each.id !== subject.id} keep={keep} />
          ))}
        </div>
        <div className="wk-others">
          {/* In one order, so that none is moved in the page; the one at the front is among them once it is built, for when it goes back. */}
          {SUBJECTS.map((each) => {
            const at = others.findIndex((other) => other.subject.id === each.id);
            const of = at < 0 ? piece : others[at]!;
            return at < 0 && built.length < 2 ? null : <Waiting key={each.id} subject={of.subject} name={of.name} done={of.done} at={at} onTake={onTake} />;
          })}
        </div>
        <div className="wk-hero">
          {children}
          {choice}
        </div>
        {/* A small window has it at its foot, under the sleeves. */}
        <div className="wk-hero-foot">{choice}</div>
      </div>
    </section>
  );
}
