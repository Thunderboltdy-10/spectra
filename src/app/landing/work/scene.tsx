"use client";

import { Component, startTransition, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { InteractionState } from "@/features/spectra/collaboration/interaction-model";
import { SURFACE_ATTRIBUTE } from "@/features/spectra/collaboration/interaction-geometry";
import { atRest, useNearAtRest } from "../kit/build";
import { stillness } from "./film/engine";
import { FINISHED, lineFor, storyAt, type Chapter } from "./film/script";
import { draftId } from "./film/subjects";
import { useFilm } from "./film/use-film";
import type { Desk } from "./live/draft";
import { playhead } from "./live/playhead";
import { Waiting, World, type Piece } from "./world";

/*
 * One scene of the front page: a sentence, and what it is about happening
 * beside it. It is as high as the window and scrolls like the rest of the page.
 * It is built as the reader nears it, plays while it is in view and goes round.
 */

/** Words, one after another out of the colours of the work. */
function Words({ children }: { children: string }) {
  const parts = children.split(" ");
  return (
    <span aria-hidden>
      {parts.map((word, index) => (
        <span key={index}>
          <span className="wk-word" style={{ "--i": index, "--hue": index < parts.length / 2 ? "var(--wk-a)" : "var(--wk-b)" } as CSSProperties}>{word}</span>{" "}
        </span>
      ))}
    </span>
  );
}

/** An editor that could not be read leaves the draft's picture in its place, not a broken page. */
class OrPicture extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Live = Pick<typeof import("./live/open"), "LiveDraft" | "InteractionLayer"> & { desk: Desk };

export function Scene({ chapter, piece, others, onHere, onTaking, onTaken }: {
  chapter: Chapter;
  piece: Piece;
  /** The other two, for the end, where one of them can be taken. */
  others: Piece[];
  /** It is the one being looked at. */
  onHere: (chapter: Chapter) => void;
  onTaking?: (at: number) => void;
  onTaken?: (at: number) => void;
}) {
  const { subject } = piece;
  const line = lineFor(chapter.id, subject, others.every((other) => other.done));
  const ref = useRef<HTMLElement>(null);
  const near = useNearAtRest(ref);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let here = false;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)!;
        // Whatever is above the window counts as reached, so a quick scroll past one never leaves it unwritten.
        if (entry.intersectionRatio >= 0.3 || (!entry.isIntersecting && entry.boundingClientRect.top < 0)) setSeen(true);
        const now = entry.intersectionRatio >= 0.5;
        if (now && !here) onHere(chapter);
        here = now;
      },
      { threshold: [0, 0.3, 0.5] },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [chapter, onHere]);

  return (
    <section ref={ref} className="wk-shot wk-scene" data-scene={chapter.id} data-seen={seen || undefined} data-place={line.place} style={{ "--wk-a": subject.colours[0], "--wk-b": subject.colours[1] } as CSSProperties}>
      <div className="wk-line">
        <h2 aria-label={line.words}><Words>{line.words}</Words></h2>
        {line.then ? <p>{line.then}</p> : null}
      </div>
      {near ? <Told key={subject.id} chapter={chapter} section={ref} piece={piece} others={chapter.id === "done" ? others : NONE} onTaking={onTaking} onTaken={onTaken} /> : null}
    </section>
  );
}
const NONE: Piece[] = [];

/** What happens in it. */
function Told({ chapter, section, piece, others, onTaking, onTaken }: { chapter: Chapter; section: React.RefObject<HTMLElement | null>; piece: Piece; others: Piece[]; onTaking?: (at: number) => void; onTaken?: (at: number) => void }) {
  const { subject, name } = piece;
  const stageRef = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement | null>(null);
  const keep = useCallback((_: string, node: HTMLDivElement | null) => void (world.current = node), []);
  const [head] = useState(playhead);
  const [pages, setPages] = useState<boolean | null>(null);
  const [people, setPeople] = useState<InteractionState[]>([]);

  // The draft in the app's own editor. Opening it holds the page for a moment, so it waits for the scroll to rest.
  const opens = chapter.parts.includes("editor");
  const [live, setLive] = useState<Live | null>(null);
  useEffect(() => {
    if (!opens) return;
    let gone = false;
    let cancel = () => {};
    import("./live/open").then(
      ({ Desk, LiveDraft, InteractionLayer }) => {
        if (!gone) cancel = atRest(() => startTransition(() => setLive({ desk: new Desk(), LiveDraft, InteractionLayer })));
      },
      // Without it the scene shows the draft's picture.
      () => undefined,
    );
    return () => {
      gone = true;
      cancel();
    };
  }, [opens]);

  const film = useFilm({
    chapter,
    section,
    stage: stageRef,
    world: () => world.current,
    subject,
    waiting: others.map((other) => `${other.subject.id}${other.done ? "+" : ""}`).join(),
    head,
    onPages: setPages,
  });
  const measured = useRef(false);
  const onReady = useCallback(() => {
    // The place for the diagram in the text may have come just now.
    if (measured.current) return film.director.current?.redraw();
    measured.current = true;
    film.measure();
  }, [film]);
  useEffect(() => film.measure(), [film, name]);

  /** At the end: brings one of the others to the front, and the top of the page with it. */
  const take = (at: number) => {
    const place = section.current;
    if (!place || storyAt(film.director.current?.p ?? 0) < FINISHED - 0.6) return;
    const done = () => {
      window.scrollTo({ top: 0, behavior: "instant" });
      flushSync(() => onTaken?.(at));
    };
    if (!film.take(at, true, done)) return;
    onTaking?.(at);
    window.scrollTo({ top: place.offsetTop, behavior: stillness() ? "auto" : "smooth" });
  };
  const takeRef = useRef(take);
  useEffect(() => void (takeRef.current = take));
  const onTake = useCallback((at: number) => takeRef.current(at), []);

  return (
    <div ref={stageRef} className="wk-stage" data-surface-shown>
      <div {...{ [SURFACE_ATTRIBUTE]: draftId(subject.id) }} className="wk-people">
        <World
          subject={subject}
          name={name}
          parts={chapter.parts}
          keep={keep}
          live={live && pages !== null ? <OrPicture><live.LiveDraft desk={live.desk} subject={subject} name={name} head={head} pages={pages} onStates={setPeople} onReady={onReady} /></OrPicture> : null}
        />
        {live ? <live.InteractionLayer states={people} anchor="static" /> : null}
      </div>
      {others.length ? (
        <>
          <div className="wk-others">
            {others.map((other, index) => <Waiting key={other.subject.id} subject={other.subject} name={other.name} done={other.done} at={index} onTake={onTake} />)}
          </div>
          <canvas className="wk-burst" data-k="burst" aria-hidden />
        </>
      ) : null}
    </div>
  );
}
