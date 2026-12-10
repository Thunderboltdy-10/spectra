"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

/**
 * The island's light: a soft violet glow rising from under the island, as if
 * it were lit from below. It says where a conversation starts without saying
 * it (spectra-island.css, "The island's light").
 *
 * - home: Home, where the island is the way in, at its fullest.
 * - rest: the island resting open over any other page, a little lower.
 * - low: the island opened for a moment from its icon or the screen's edge.
 * - off: folded away; the light goes quickly, without a cut.
 *
 * It grows up from the bottom when the page loads, dims while someone
 * writes, and when the field is taken a streak of light runs once round the
 * island's edge and goes into Spectra's icon (IslandLap).
 */
export type IslandLightLevel = "off" | "low" | "rest" | "home";

const LAP_REST_MS = 9000;
/** The streak's head and the lights of its tail, each a little later and fainter. */
const SPARKS = Array.from({ length: 7 }, (_, index) => index);

/** Whether the island's field is being written in, and a count that rises each time it is taken (at most once every few seconds). */
export function useIslandWriting(level: IslandLightLevel) {
  const [writing, setWriting] = useState(false);
  const [lap, setLap] = useState(0);
  const lastLap = useRef(0);
  const levelRef = useRef(level);
  levelRef.current = level;

  useEffect(() => {
    const inField = () => Boolean(document.activeElement?.closest("[data-island] [data-composer-text]"));
    // Only the user's own taking of the field laps: not the cursor Home puts there on arrival.
    let touched = 0;
    const touch = () => {
      touched = performance.now();
    };
    const update = (event: FocusEvent) => {
      const now = inField();
      setWriting(now);
      if (event.type !== "focusin" || !now || levelRef.current === "off") return;
      if (performance.now() - touched > 600) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const at = performance.now();
      if (lastLap.current && at - lastLap.current < LAP_REST_MS) return;
      lastLap.current = at;
      setLap((count) => count + 1);
    };
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    document.addEventListener("pointerdown", touch, true);
    document.addEventListener("keydown", touch, true);
    return () => {
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      document.removeEventListener("pointerdown", touch, true);
      document.removeEventListener("keydown", touch, true);
    };
  }, []);

  return { writing, lap };
}

/**
 * The glow at the foot of the page. It sits under the page's content (the
 * shell's light slot), so cards, the week and the island stand over it and it
 * shows round them; without the slot (the overlay), over the foot of the window.
 */
export function IslandLight({ level, writing, running }: { level: IslandLightLevel; writing: boolean; running: boolean }) {
  const [x, setX] = useState<number | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById("spectra-light-slot")), []);

  // The light comes from under the island's middle.
  useEffect(() => {
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const bar = document.querySelector<HTMLElement>("[data-island] [data-island-bar]")?.getBoundingClientRect();
        const box = layer.current?.getBoundingClientRect();
        if (!box) return;
        const middle = bar && bar.width ? bar.left + bar.width / 2 : window.innerWidth / 2;
        setX(Math.round(middle - box.left));
      });
    };
    place();
    const observer = new ResizeObserver(place);
    const bar = document.querySelector<HTMLElement>("[data-island] [data-island-bar]");
    if (bar) observer.observe(bar);
    if (layer.current) observer.observe(layer.current);
    window.addEventListener("resize", place);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", place);
    };
    // Moved into the slot, it measures again from there.
  }, [slot]);

  const style = (x === null ? undefined : { "--light-x": `${x}px` }) as CSSProperties | undefined;
  return createPortal(
    <div
      ref={layer}
      aria-hidden
      className="island-light"
      data-level={level}
      data-writing={(writing && level !== "off" && !running) || undefined}
      data-running={(running && level !== "off") || undefined}
      data-placed={x !== null || undefined}
      data-slotted={slot ? "" : undefined}
      style={style}
    >
      <div className="island-light-rise">
        <div className="island-light-glow" data-light="core" />
        <div className="island-light-glow" data-light="west" />
        <div className="island-light-glow" data-light="east" />
        <div className="island-light-glow" data-light="lobe-a" />
        <div className="island-light-glow" data-light="lobe-b" />
        <div className="island-light-glow" data-light="lobe-c" />
        <div className="island-light-swell" />
        {/* While Spectra works: a tide under the light, slowly turning between blue, violet and orchid. */}
        <div className="island-light-tide">
          <div className="island-light-current" data-current="blue" />
          <div className="island-light-current" data-current="violet" />
          <div className="island-light-current" data-current="orchid" />
        </div>
      </div>
    </div>,
    slot ?? document.body,
  );
}

/**
 * One lap of light round the island's edge: it sets off from beside
 * Spectra's icon, runs the whole way round with a fading tail, then leaves
 * the edge for the prism, which brightens and splits it into a small
 * spectrum that fades into the field. Played once per `lap`; give it `key={lap}`.
 */
export function IslandLap({ lap }: { lap: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = box.current;
    if (!lap || !element) return;
    // The path runs clockwise from the top left; the icon sits at the middle of the left edge.
    const { width, height } = element.getBoundingClientRect();
    const perimeter = 2 * (width + height);
    setFrom(perimeter ? ((perimeter - height / 2) / perimeter) * 100 : 98);
  }, [lap]);

  if (!lap) return null;
  const style = (from === null ? undefined : { "--lap-from": `${from}%` }) as CSSProperties | undefined;
  return (
    <div ref={box} aria-hidden className="island-lap" data-ready={from !== null || undefined} data-phase={lap % 2 ? "a" : "b"} style={style}>
      {/* The streak, seen only along the edge; its glow, a little wider and softer, off it. */}
      <div className="island-lap-edge">
        {SPARKS.map((index) => (
          <span key={index} className="island-lap-spark" style={{ "--spark": index } as CSSProperties} />
        ))}
      </div>
      <div className="island-lap-glow">
        <span className="island-lap-spark" style={{ "--spark": 0 } as CSSProperties} />
      </div>
    </div>
  );
}
