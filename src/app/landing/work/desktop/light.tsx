"use client";

import { useCallback, useMemo, useRef, type RefObject } from "react";
import { BridgePrism, newDrive, pulse } from "../../spectra/prism/bridge-prism";
import { sleep } from "../../spectra/hands";

/*
 * What goes from one place to another goes through Spectra's prism: a line of
 * light runs into it, it turns, and the light runs on out of it.
 */

const LIGHT = ["#4f9fe6", "#48c997", "#ffd866", "#ff9d5c", "#ff7690", "#9176e8"];
type Point = [number, number];

export function useCrossing(stageRef: RefObject<HTMLElement | null>, id: string) {
  const svgRef = useRef<SVGSVGElement>(null);
  const coreRef = useRef<HTMLDivElement>(null);
  const drive = useMemo(() => newDrive(), []);

  const run = useCallback(async (from: Point, to: Point, ease: string) => {
    const svg = svgRef.current;
    if (!svg) return;
    const across = Math.abs(to[0] - from[0]) >= Math.abs(to[1] - from[1]);
    const bend = across ? (to[0] - from[0]) * 0.55 : (to[1] - from[1]) * 0.55;
    const way = across
      ? `M${from[0]} ${from[1]}C${from[0] + bend} ${from[1]} ${to[0] - bend} ${to[1]} ${to[0]} ${to[1]}`
      : `M${from[0]} ${from[1]}C${from[0]} ${from[1] + bend} ${to[0]} ${to[1] - bend} ${to[0]} ${to[1]}`;
    const lines = ["glow", "line"].map((kind) => {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", way);
      path.setAttribute("pathLength", "1");
      path.setAttribute("class", `dk-spark dk-spark-${kind}`);
      path.setAttribute("stroke", `url(#dk-light-${id})`);
      svg.append(path);
      return path;
    });
    await Promise.all(lines.map((path) => path.animate([{ strokeDashoffset: 0.42 }, { strokeDashoffset: -1.02 }], { duration: 620, easing: ease, fill: "both" }).finished.catch(() => undefined)));
    for (const path of lines) path.remove();
  }, [id]);

  /** From the middle of one thing, through the prism, to the middle of another. */
  const cross = useCallback(
    async (from: Element | null, to: Element | null, signal?: AbortSignal) => {
      const stage = stageRef.current?.getBoundingClientRect();
      const core = coreRef.current?.getBoundingClientRect();
      if (!stage || !core || !from || !to || document.hidden) return;
      const middle = (box: DOMRect): Point => [box.left - stage.left + box.width / 2, box.top - stage.top + box.height / 2];
      const prism = middle(core);
      await run(middle(from.getBoundingClientRect()), prism, "cubic-bezier(0.5, 0, 0.7, 0.6)");
      if (signal?.aborted) return;
      pulse(drive, "#9a7cff");
      await sleep(120, signal);
      await run(prism, middle(to.getBoundingClientRect()), "cubic-bezier(0.3, 0.4, 0.4, 1)");
    },
    [drive, run, stageRef],
  );

  const layer = (
    <svg ref={svgRef} className="dk-crossing" aria-hidden>
      <defs>
        <linearGradient id={`dk-light-${id}`} x1="0" x2="100%" y1="0" y2="0" gradientUnits="userSpaceOnUse">
          {LIGHT.map((colour, index) => <stop key={colour} offset={index / (LIGHT.length - 1)} stopColor={colour} />)}
        </linearGradient>
      </defs>
    </svg>
  );
  const prism = <BridgePrism drive={drive} anchorRef={coreRef} />;
  return { cross, layer, prism };
}
