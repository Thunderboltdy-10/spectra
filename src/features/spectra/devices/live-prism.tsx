"use client";

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { orientation, PRISM_PALETTES, prismSvgMarkup, REST_POSE, type PrismPose } from "@/features/spectra/life/prism";

const BOX = 64;
const REST_YAW = -0.46;
const REST_PITCH = 0.2;
const TURN_MS = 900;

export type LivePrismHandle = {
  /** One turn, as a slip lands: a full revolution about its upright, with a glint. */
  turn(direction?: 1 | -1): void;
};

/** The prism's mood: muted when nothing can move, warm when something needs a person. */
export type PrismMood = "calm" | "busy" | "muted" | "warm";

/*
 * Spectra's prism on the bridge band: the same solid as the mark, posed live.
 * It rests until a slip lands, then turns once about its upright and glints,
 * so the hub's arrivals are felt at the prism the way they are on the island.
 */
export const LivePrism = forwardRef<LivePrismHandle, { size: number; mood: PrismMood }>(function LivePrism({ size, mood }, handle) {
  const host = useRef<SVGSVGElement>(null);
  const yaw = useRef(REST_YAW);
  const target = useRef(REST_YAW);
  const glint = useRef(0);
  const frame = useRef<number | null>(null);
  const moodRef = useRef(mood);
  moodRef.current = mood;

  const pose = useMemo(() => (yawNow: number, glintNow: number): PrismPose => ({
    ...REST_POSE,
    orientation: orientation(yawNow, REST_PITCH, 0),
    glint: glintNow,
    muted: moodRef.current === "muted" ? 0.75 : 0,
    warm: moodRef.current === "warm" ? 0.6 : 0,
    spectrum: moodRef.current === "busy" ? 1 : 0.75,
  }), []);

  const paint = useMemo(() => () => {
    const svg = host.current;
    if (!svg) return;
    const now = pose(yaw.current, glint.current);
    svg.innerHTML =
      `<g class="spectra-mark-light">${prismSvgMarkup(now, { size: BOX, detail: "live", palette: PRISM_PALETTES.light }, { id: "hubl" })}</g>` +
      `<g class="spectra-mark-dark">${prismSvgMarkup(now, { size: BOX, detail: "live", palette: PRISM_PALETTES.dark }, { id: "hubd" })}</g>`;
  }, [pose]);

  useEffect(() => {
    paint();
  }, [paint, mood]);

  useImperativeHandle(handle, () => ({
    turn(direction = 1) {
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      target.current += direction * Math.PI * 2;
      glint.current = 1;
      if (frame.current !== null) return;
      let last = performance.now();
      const step = (time: number) => {
        const dt = Math.min(64, time - last);
        last = time;
        // A critically damped approach: quick to start, settling without a bounce.
        const k = 1 - Math.exp(-dt / (TURN_MS / 5));
        yaw.current += (target.current - yaw.current) * k;
        glint.current = Math.max(0, glint.current - dt / 700);
        paint();
        if (Math.abs(target.current - yaw.current) > 0.002 || glint.current > 0) frame.current = requestAnimationFrame(step);
        else {
          // Back at the resting angle, a whole number of turns round.
          yaw.current = target.current;
          frame.current = null;
        }
      };
      frame.current = requestAnimationFrame(step);
    },
  }), [paint]);

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  return <svg ref={host} viewBox={`0 0 ${BOX} ${BOX}`} width={size} height={size} aria-hidden className="spectra-mark hub-prism-solid" />;
});
