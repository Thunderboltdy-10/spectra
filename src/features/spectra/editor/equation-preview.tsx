"use client";

import katex from "katex";
import { wordsAsText } from "./math-words";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

/*
 * How an equation is drawn, everywhere: in the document and field editors'
 * equation nodes and in every read-only render of the shared rich content.
 *
 * An equation that has been drawn stays drawn, so nothing beside it moves as
 * the page scrolls. The first ones are drawn with the text they sit in; a long
 * work draws the rest while the browser is idle, all of them, in order, with
 * whatever is about to be seen ahead of the queue.
 */

const CACHED = 3_000;
const drawn = new Map<string, string>();

const keyOf = (latex: string, displayMode: boolean, bare: boolean) => `${displayMode ? "d" : "i"}${bare ? "b" : ""}|${latex}`;

/* KaTeX's faces come down when the first equation needs them, so the rest don't redraw as each arrives. */
let facesAsked = false;
function askForFaces() {
  if (facesAsked || typeof document === "undefined" || !document.fonts?.load) return;
  facesAsked = true;
  for (const face of ["16px KaTeX_Main", "italic 16px KaTeX_Math", "16px KaTeX_Size1", "16px KaTeX_Size2", "16px KaTeX_Size3", "16px KaTeX_Size4", "16px KaTeX_AMS"])
    void document.fonts.load(face).catch(() => undefined);
}

function renderEquation(latex: string, displayMode: boolean, bare: boolean) {
  const key = keyOf(latex, displayMode, bare);
  const known = drawn.get(key);
  if (known !== undefined) return known;
  const html = katex.renderToString(wordsAsText(latex) || (displayMode ? "\\text{New equation}" : "\\text{equation}"), {
    throwOnError: false,
    displayMode,
    strict: "ignore",
    output: bare ? "html" : "htmlAndMathml",
  });
  if (drawn.size >= CACHED) drawn.delete(drawn.keys().next().value!);
  drawn.set(key, html);
  return html;
}

/* Drawing with the text: as much as fits in part of a frame, then the rest waits. */
const FRAME_SHARE_MS = 14;
let frameSpent = 0;
let frameReset = false;

function roomInFrame() {
  if (!frameReset) {
    frameReset = true;
    setTimeout(() => {
      frameSpent = 0;
      frameReset = false;
    }, 16);
  }
  return frameSpent < FRAME_SHARE_MS;
}

function drawNow(latex: string, displayMode: boolean, bare: boolean) {
  const started = performance.now();
  askForFaces();
  const html = renderEquation(latex, displayMode, bare);
  frameSpent += performance.now() - started;
  return html;
}

/* The rest, while the browser is idle. */
const waiting = new Map<Element, () => void>();
let idleScheduled = false;

function whenIdle(run: (remaining: () => number) => void) {
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback((deadline) => run(() => deadline.timeRemaining()), { timeout: 400 });
    return;
  }
  setTimeout(() => {
    const until = performance.now() + 8;
    run(() => until - performance.now());
  }, 32);
}

function drain() {
  if (idleScheduled || !waiting.size) return;
  idleScheduled = true;
  whenIdle((remaining) => {
    idleScheduled = false;
    let done = 0;
    for (const [element, draw] of waiting) {
      waiting.delete(element);
      seen?.unobserve(element);
      draw();
      done += 1;
      if (done >= 4 && remaining() < 3) break;
    }
    drain();
  });
}

let seen: IntersectionObserver | null = null;

function waitToDraw(element: Element, draw: () => void) {
  if (typeof IntersectionObserver === "undefined") {
    draw();
    return () => undefined;
  }
  seen ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const ahead = waiting.get(entry.target);
        waiting.delete(entry.target);
        seen?.unobserve(entry.target);
        ahead?.();
      }
    },
    { rootMargin: "1600px 0px" },
  );
  waiting.set(element, draw);
  seen.observe(element);
  drain();
  return () => {
    waiting.delete(element);
    seen?.unobserve(element);
  };
}

function estimatedEquationHeight(latex: string, displayMode: boolean) {
  if (!displayMode) return 24;
  const rows = Math.max(1, latex.split(/(?:\r?\n|\\\\)/).length);
  const wrappedRows = Math.ceil(latex.length / 100);
  return Math.min(240, Math.max(42, rows * 28 + Math.min(5, wrappedRows) * 14));
}

export function EquationPreview({
  latex,
  displayMode,
  forceRender,
  bare = false,
}: {
  latex: string;
  displayMode: boolean;
  forceRender: boolean;
  /**
   * Without KaTeX's hidden second copy in MathML, a quarter of all the boxes in a document of equations. A page that is
   * copied from by selecting keeps it (clean-copy.ts); an editor copies from its own document, and the label is read out.
   */
  bare?: boolean;
}) {
  const elementRef = useRef<HTMLSpanElement>(null);
  const [ready, setReady] = useState(() => forceRender || drawn.has(keyOf(latex, displayMode, bare)) || roomInFrame());
  const shouldRender = ready || forceRender;

  useEffect(() => {
    if (ready) return;
    const element = elementRef.current;
    if (!element) return;
    return waitToDraw(element, () => setReady(true));
  }, [ready]);

  const html = useMemo(() => (shouldRender ? drawNow(latex, displayMode, bare) : null), [bare, displayMode, latex, shouldRender]);

  // A stand-in holds roughly the equation's place. Once drawn, the equation is as
  // tall and as wide as it is, so no gap follows it.
  const style: CSSProperties = displayMode
    ? {
        display: "block",
        width: "100%",
        ...(html === null ? { minHeight: `${estimatedEquationHeight(latex, true)}px` } : {}),
      }
    : {
        display: "inline-block",
        ...(html === null ? { minWidth: `${Math.min(80, Math.max(1, Math.ceil(latex.length * 0.5)))}ch`, minHeight: "1.25em" } : {}),
        verticalAlign: "middle",
      };

  return (
    <span
      ref={elementRef}
      className="spectra-equation-preview"
      data-equation-preview-pending={shouldRender ? undefined : "true"}
      role="math"
      aria-label={latex || "New equation"}
      style={style}
      dangerouslySetInnerHTML={html === null ? undefined : { __html: html }}
    />
  );
}
