"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { layerRoot } from "@/components/ui/layer-root";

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

/** How long the light keeps drifting after something happened to it. */
const ALIVE_MS = 9000;

/** True for a while after `moment` changes, and at first. */
function useAlive(moment: string) {
  const [alive, setAlive] = useState(true);
  useEffect(() => {
    setAlive(true);
    const timer = window.setTimeout(() => setAlive(false), ALIVE_MS);
    return () => window.clearTimeout(timer);
  }, [moment]);
  return alive;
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
  const alive = useAlive(`${level}:${writing}`);
  // Kept once finished, the swell makes the browser build the page's layers again on every frame.
  const [swelling, setSwelling] = useState(true);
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
      data-alive={alive || undefined}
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
        {swelling ? <div className="island-light-swell" onAnimationEnd={() => setSwelling(false)} /> : null}
        {/* While Spectra works: a tide under the light, slowly turning between blue, violet and orchid. */}
        <div className="island-light-tide">
          <div className="island-light-current" data-current="blue" />
          <div className="island-light-current" data-current="violet" />
          <div className="island-light-current" data-current="orchid" />
        </div>
      </div>
    </div>,
    slot ?? layerRoot(),
  );
}

const LAP_MS = 2300;
const SPARK_GAP_MS = 26;

/**
 * Once round a rounded rectangle, clockwise from the middle of its left edge:
 * where a light is, and how far along. Corners are walked in short straight steps.
 */
export function lapPath(width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const points: Array<[number, number]> = [[0, height / 2]];
  const corner = (cx: number, cy: number, from: number) => {
    for (let step = 0; step <= 5; step += 1) {
      const angle = from + (step / 5) * (Math.PI / 2);
      points.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
    }
  };
  corner(r, r, Math.PI);
  corner(width - r, r, -Math.PI / 2);
  corner(width - r, height - r, 0);
  corner(r, height - r, Math.PI / 2);
  points.push([0, height / 2]);
  const along = [0];
  for (let index = 1; index < points.length; index += 1)
    along.push(along[index - 1] + Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1]));
  const total = along.at(-1) || 1;
  return points.map(([x, y], index) => ({ x, y, offset: along[index] / total }));
}

/**
 * One lap of light round the island's edge: it sets off from beside
 * Spectra's icon, runs the whole way round with a fading tail, then leaves
 * the edge for the prism, which brightens and splits it into a small
 * spectrum that fades into the field. Played once per `lap`; give it `key={lap}`.
 */
export function IslandLap({ lap }: { lap: number }) {
  const box = useRef<HTMLDivElement>(null);

  // The lights move by transform alone, so the lap keeps its pace while the page under it is busy.
  useLayoutEffect(() => {
    const element = box.current;
    if (!lap || !element) return;
    const { width, height } = element.getBoundingClientRect();
    if (!width || !height) return;
    const path = lapPath(width, height, parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0);
    const running = Array.from(element.querySelectorAll<HTMLElement>(".island-lap-spark")).flatMap((spark) => {
      if (typeof spark.animate !== "function") return [];
      const order = Number(spark.dataset.spark);
      const glow = Boolean(spark.closest(".island-lap-glow"));
      const half = (glow ? 46 : 84) / 2;
      const alpha = glow ? 0.2 : 0.78 - order * 0.095;
      const timing = { duration: LAP_MS, delay: order * SPARK_GAP_MS, fill: "both" as const };
      return [
        spark.animate(
          path.map(({ x, y, offset }) => ({ transform: `translate(${x - half}px, ${y - half}px)`, offset })),
          { ...timing, easing: "cubic-bezier(0.55, 0.05, 0.25, 1)" },
        ),
        spark.animate([{ opacity: 0 }, { opacity: alpha, offset: 0.1 }, { opacity: alpha, offset: 0.86 }, { opacity: 0 }], timing),
      ];
    });
    return () => running.forEach((animation) => animation.cancel());
  }, [lap]);

  if (!lap) return null;
  return (
    <div ref={box} aria-hidden className="island-lap" data-ready data-phase={lap % 2 ? "a" : "b"}>
      {/* The streak, seen only along the edge; its glow, a little wider and softer, off it. */}
      <div className="island-lap-edge">
        {SPARKS.map((index) => (
          <span key={index} className="island-lap-spark" data-spark={index} />
        ))}
      </div>
      <div className="island-lap-glow">
        <span className="island-lap-spark" data-spark={0} />
      </div>
    </div>
  );
}
