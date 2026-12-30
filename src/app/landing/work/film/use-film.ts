"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { stillness } from "./engine";
import { direct, type Director } from "./director";
import type { Chapter } from "./script";
import { compose, HALF_OUT, type Shift, type Show } from "./score";
import type { Subject } from "./subjects";
import type { Playhead } from "../live/playhead";

/*
 * One stage of the page: read for its size, placed by the score and played by
 * the director. The top of the page and every scene under it run through here.
 */

export const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Taking another one to the front, in milliseconds. */
const TAKING = 1050;

export type Film = {
  director: RefObject<Director | null>;
  /** Reads the stage again: something on it has another size. */
  measure: () => void;
  /** Brings one of the two that wait to the front; `done` once it is there. */
  take: (at: number, end: boolean, done: () => void) => boolean;
};

export function useFilm({ chapter, section, stage, world, subject, waiting = "", head, onPages, onView, breathe }: {
  chapter: Chapter;
  section: RefObject<HTMLElement | null>;
  stage: RefObject<HTMLDivElement | null>;
  world: (id: string) => HTMLElement | null | undefined;
  subject: Subject;
  /** The two that wait, by id, with a `+` on one that is finished. */
  waiting?: string;
  head: Playhead;
  /** Whether there is room for the draft as pages. */
  onPages?: (pages: boolean) => void;
  onView?: (share: number) => void;
  /** The top of the page: how far its papers stand out, a moment on. */
  breathe?: (show: Show, seconds: number, taking: boolean) => void;
}): Film {
  const director = useRef<Director | null>(null);
  const measure = useRef<() => void>(() => undefined);
  const shift = useRef<Shift | null>(null);
  const opened = useRef(false);
  const calls = useRef({ world, onPages, onView, breathe });
  useIsoLayoutEffect(() => void (calls.current = { world, onPages, onView, breathe }));

  useIsoLayoutEffect(() => {
    const place = section.current;
    const root = stage.current;
    const body = calls.current.world(subject.id);
    if (!place || !root || !body) return;
    const others = waiting ? waiting.split(",").map((id, index) => ({ node: root.querySelector<HTMLElement>(`[data-other="${index}"]`)!, done: id.endsWith("+"), id: id.replace("+", "") as Subject["id"] })) : [];
    const on = { chapter, root, world: body, subject, head, others };
    let score = compose(on);
    calls.current.onPages?.(root.dataset.narrow !== "true");
    const still = stillness();
    const breathes = Boolean(calls.current.breathe);
    // The opening, once: work comes in from all over and stands together. One taken from the others is in its place already.
    let intro = still || !breathes || opened.current || window.scrollY > window.innerHeight * 0.4 ? 1 : 0;
    opened.current = true;
    const lean = { x: 0, y: 0 };
    const show: Show = { bloom: breathes ? (still || intro < 1 ? 1 : HALF_OUT) : 0, seconds: 0 };
    let before = 0;
    let began = 0;
    const film = direct(place, chapter, {
      breathes,
      onView: (share) => calls.current.onView?.(share),
      draw: (p, now) => {
        const dt = Math.max(0, Math.min(0.05, before ? (now - before) / 1000 : 0.016));
        before = now;
        if (intro < 1) {
          began ||= now;
          intro = Math.min(1, (now - began) / 1500);
        }
        if (!still) calls.current.breathe?.(show, dt, Boolean(shift.current));
        score.play(p, intro, lean, shift.current, show);
      },
    });
    director.current = film;
    film.redraw();

    // The pointer, followed with a delay so the sleeve turns like something held.
    const aim = { x: 0, y: 0 };
    let turning = 0;
    const turn = () => {
      turning = 0;
      lean.x += (aim.x - lean.x) * 0.09;
      lean.y += (aim.y - lean.y) * 0.09;
      // The top of the page is being drawn anyway.
      if (!breathes) film.redraw();
      if (Math.abs(aim.x - lean.x) + Math.abs(aim.y - lean.y) > 0.004) turning = requestAnimationFrame(turn);
    };
    const point = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || !film.playing) return;
      aim.x = (event.clientX / window.innerWidth) * 2 - 1;
      aim.y = (event.clientY / window.innerHeight) * 2 - 1;
      if (!turning) turning = requestAnimationFrame(turn);
    };
    if (!still && chapter.held) window.addEventListener("pointermove", point, { passive: true });

    let size = `${root.clientWidth}x${root.clientHeight}`;
    let raf = 0;
    const again = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        size = `${root.clientWidth}x${root.clientHeight}`;
        score = compose(on);
        calls.current.onPages?.(root.dataset.narrow !== "true");
        film.redraw();
      });
    };
    measure.current = again;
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
      cancelAnimationFrame(turning);
      window.removeEventListener("pointermove", point);
      observer.disconnect();
      film.stop();
      score.leave();
      director.current = null;
    };
  }, [chapter, section, stage, subject, waiting, head]);

  const [film] = useState<Film>(() => ({
    director,
    measure: () => measure.current(),
    take(at, end, done) {
      if (shift.current) return false;
      const now: Shift = { at, k: 0, end };
      shift.current = now;
      let began = 0;
      const long = stillness() ? 1 : TAKING;
      const move = (time: number) => {
        began ||= time;
        now.k = Math.min(1, (time - began) / long);
        if (now.k < 1) {
          director.current?.redraw();
          requestAnimationFrame(move);
          return;
        }
        shift.current = null;
        done();
      };
      requestAnimationFrame(move);
      return true;
    },
  }));
  return film;
}
