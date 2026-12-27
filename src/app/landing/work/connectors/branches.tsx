"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { GlyphTile } from "@/features/spectra/connections/parts";
import type { IconName } from "@/components/icons";
import { shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { useTheirs } from "../how-it-works/theirs";
import { landing } from "./travel";

/*
 * One connection from the map, opened up: its mark, and a line to each thing
 * it brings. The lines are drawn out from the mark, and what is at the end of
 * each comes out of it. Then something new comes along one of them, again and
 * again. As on the map, pointing at one lifts its line and dims the rest.
 */

export type Branch = {
  id: string;
  /** The program or file it comes from; without one the line goes to the thing itself. */
  from?: ReactNode;
  name?: string;
  /** What goes along the line when something new comes. */
  carries?: ReactNode;
  children: ReactNode;
};
/** `send` lets something come along a branch's line, or go `back` along it; it resolves as it gets there. */
export type Story = Beat & { send: (id: string, back?: boolean) => Promise<void>; over: () => boolean };

type Line = { id: string; d: string };

/** Where things are as laid out, whatever is moving them just then. */
function boxOf(node: HTMLElement, stage: HTMLElement) {
  let left = 0;
  let top = 0;
  for (let each: HTMLElement | null = node; each && each !== stage; each = each.offsetParent as HTMLElement | null) {
    left += each.offsetLeft;
    top += each.offsetTop;
  }
  return { left, top, width: node.offsetWidth, height: node.offsetHeight, x: left + node.offsetWidth / 2, y: top + node.offsetHeight / 2 };
}

function useLines(stageRef: RefObject<HTMLElement | null>) {
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(() => {
    const stage = stageRef.current;
    const hub = stage?.querySelector<HTMLElement>("[data-hub]");
    if (!stage || !hub) return;
    const draw = () => {
      const from = boxOf(hub, stage);
      const reach = from.width / 2 + 6;
      // On a narrower page the things stand at its sides whatever it is.
      const down = stage.dataset.way === "down" && getComputedStyle(stage).getPropertyValue("--cn-way").trim() !== "across";
      setLines(
        [...stage.querySelectorAll<HTMLElement>("[data-branch]")].map((branch) => {
          const to = boxOf(branch.querySelector<HTMLElement>("[data-port]") ?? branch, stage);
          const dx = to.x - from.x;
          const dy = to.y - from.y;
          // It leaves the mark, and meets the thing, on the sides that face each other, as on the map.
          if (down) {
            const y = from.y + Math.sign(dy) * reach;
            const end = to.y - Math.sign(dy) * (to.height / 2 + 6);
            const bend = (end - y) * 0.6;
            return { id: branch.dataset.branch!, d: `M${from.x} ${y} C${from.x} ${y + bend} ${to.x} ${end - bend} ${to.x} ${end}` };
          }
          const side = Math.sign(dx);
          const x = from.x + side * reach;
          const end = to.x - side * (to.width / 2 + 8);
          const bend = (end - x) * 0.58;
          return { id: branch.dataset.branch!, d: `M${x} ${from.y} C${x + bend} ${from.y} ${end - bend} ${to.y} ${end} ${to.y}` };
        }),
      );
    };
    draw();
    const sized = new ResizeObserver(draw);
    sized.observe(stage);
    for (const branch of stage.querySelectorAll("[data-branch]")) sized.observe(branch);
    return () => sized.disconnect();
  }, [stageRef]);
  return lines;
}

const EASE = "cubic-bezier(0.45, 0.05, 0.45, 1)";

export function Branches({ id, glyph, tint, name, way, hues, branches, story }: {
  /** The section it is in, so what is pressed on the map can land on its mark. */
  id: string;
  glyph: IconName;
  tint: string;
  name: string;
  /** Whether its lines run across to its sides, or up and down. */
  way: "across" | "down";
  hues: [number, number];
  branches: Branch[];
  story: (story: Story) => Promise<void>;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const lines = useLines(stageRef);
  const theirs = useTheirs();
  const [out, setOut] = useState(0);
  const [lit, setLit] = useState<string | null>(null);

  useEffect(() => {
    const hub = stageRef.current?.querySelector("[data-hub]");
    if (hub) shine(`cn-${id}`, { el: hub, at: [0.5, 0.5], rx: 560, ry: 360, strength: 0.42, hues, flow: 0.4, ease: 1200 });
    // The colours are the section's own and never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const send = useCallback(async (to: string, back = false) => {
    const line = svgRef.current?.querySelector<SVGPathElement>(`[data-line="${to}"] [data-light]`);
    const branch = stageRef.current?.querySelector<HTMLElement>(`[data-branch="${to}"]`);
    const port = branch?.querySelector<HTMLElement>("[data-port]");
    const hub = stageRef.current?.querySelector<HTMLElement>("[data-hub] > *");
    if (!line || !branch || !line.getAttribute("d") || svgRef.current?.checkVisibility() === false) return;
    const nudge = (node?: HTMLElement | null, delay = 0) => node?.animate([{ scale: 1 }, { scale: 1.1, offset: 0.35 }, { scale: 1 }], { duration: 460, delay, easing: "cubic-bezier(0.3, 0.9, 0.3, 1)" });
    if (!back) nudge(hub);
    const rider = stageRef.current?.querySelector<HTMLElement>(`[data-rider="${to}"]`);
    if (rider) {
      rider.style.offsetPath = `path("${line.getAttribute("d")}")`;
      const [start, near, far, end] = back ? ["100%", "88%", "10%", "0%"] : ["0%", "10%", "90%", "100%"];
      rider.animate(
        [
          { offsetDistance: start, opacity: 0, transform: "scale(0.4)" },
          { offsetDistance: near, opacity: 1, transform: "scale(1)", offset: 0.14 },
          { offsetDistance: far, opacity: 1, transform: "scale(1)", offset: 0.9 },
          { offsetDistance: end, opacity: 0, transform: "scale(0.6)" },
        ],
        { duration: 820, easing: EASE },
      );
    }
    const [a, b] = back ? [-100, 26] : [26, -100];
    await line.animate([{ strokeDashoffset: a, opacity: 1 }, { strokeDashoffset: b, opacity: 1 }], { duration: 760, easing: EASE }).finished.catch(() => undefined);
    if (back) nudge(hub);
    else if (port) nudge(port.querySelector<HTMLElement>("[data-icon]") ?? undefined);
  }, []);

  useLoop(stageRef, {
    threshold: 0.22,
    open: async ({ still, wait, signal }) => {
      if (still) return setOut(branches.length);
      await landing(id);
      for (let index = 1; index <= branches.length && !signal.aborted; index += 1) {
        setOut(index);
        await wait(170);
      }
      await wait(1900);
    },
    round: async (beat) => {
      await theirs.done(beat);
      if (!beat.signal.aborted) await story({ ...beat, send, over: () => beat.signal.aborted || theirs.now() });
    },
  });

  return (
    <div ref={stageRef} className="hw-stage cn-out" data-of={id} data-way={way} data-lit={lit ?? undefined} style={{ "--cn-tint": tint } as CSSProperties} {...theirs.on}>
      <svg ref={svgRef} className="cn-lines" aria-hidden>
        {lines.map(({ id: to, d }) => (
          <g key={to} data-line={to} data-out={branches.findIndex((each) => each.id === to) < out || undefined} data-lit={lit === to || undefined}>
            <path d={d} pathLength={100} className="cn-line" />
            <path d={d} pathLength={100} className="cn-line-light" data-light="" />
          </g>
        ))}
      </svg>
      <div className="cn-hub" data-hub>
        <GlyphTile glyph={glyph} tint={tint} size={84} />
        <span className="sr-only">{name}</span>
      </div>
      {branches.map(({ id: each, from, name: called, children }, index) => (
        <div
          key={each}
          className="cn-branch"
          data-branch={each}
          data-out={index < out || undefined}
          data-lit={lit === each || undefined}
          style={{ gridArea: each }}
          // Only a hand that moves points: the page may just have brought this under one that rests.
          onPointerMove={(event) => (event.movementX || event.movementY) && event.pointerType === "mouse" && setLit(each)}
          onPointerLeave={() => setLit(null)}
        >
          {from ? <span className="cn-port" data-port><span data-icon>{from}</span>{called ? <b>{called}</b> : null}</span> : null}
          <div className="cn-things">{children}</div>
        </div>
      ))}
      {branches.map(({ id: each, carries }) => (carries ? <span key={each} className="cn-rider" data-rider={each} aria-hidden>{carries}</span> : null))}
    </div>
  );
}
