"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { GlyphTile } from "@/features/spectra/connections/parts";
import type { IconName } from "@/components/icons";
import { shine } from "../../spectra/light/light";
import { useLoop, type Beat } from "../../spectra/loop";
import { useTheirs } from "../how-it-works/theirs";
import { along, boxOf, drawn } from "./traces";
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
  /** The same thing as the provider has it: what is seen first, until it turns into Spectra's. */
  before?: ReactNode;
  children: ReactNode;
};
/** `send` lets something come along a branch's line, or go `back` along it; it resolves as it gets there. */
export type Story = Beat & { send: (id: string, back?: boolean) => Promise<void>; over: () => boolean };

type Line = { id: string; d: string };

function useLines(stageRef: RefObject<HTMLElement | null>) {
  const [lines, setLines] = useState<Line[]>([]);
  useEffect(
    () => drawn(stageRef, (stage, hub) => {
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
    }),
    [stageRef],
  );
  return lines;
}

export function Branches({ id, glyph, mark, tint, name, way, hues, branches, foot, still: settled, story }: {
  /** The section it is in, so what is pressed on the map can land on its mark. */
  id: string;
  glyph?: IconName;
  /** What stands in the middle, where it is not an app's own mark. */
  mark?: ReactNode;
  tint: string;
  name: string;
  /** Whether its lines run across to its sides, or up and down. */
  way: "across" | "down";
  hues: [number, number];
  branches: Branch[];
  /** What stands under it all. */
  foot?: ReactNode;
  /** How it is left for someone who asked for less motion. */
  still?: () => void;
  story: (story: Story) => Promise<void>;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const lines = useLines(stageRef);
  const theirs = useTheirs();
  const [out, setOut] = useState(0);
  const crossing = branches.some(({ before }) => before);
  const [ours, setOurs] = useState(!crossing);
  const [turned, setTurned] = useState(false);
  // The heading says which of the two is seen.
  useEffect(() => {
    if (crossing) stageRef.current?.closest("section")?.setAttribute("data-now", ours ? "ours" : "theirs");
  }, [crossing, ours]);
  const [lit, setLit] = useState<string | null>(null);

  useEffect(() => {
    const hub = stageRef.current?.querySelector("[data-hub]");
    if (hub) shine(`cn-${id}`, { el: hub, at: [0.5, 0.5], rx: 560, ry: 360, strength: 0.42, hues, flow: 0.4, ease: 1200 });
    // The colours are the section's own and never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const send = useCallback((to: string, back = false) => along(stageRef.current, to, back), []);

  /** The lines go out to them, one after another. */
  const join = async ({ wait, signal }: Pick<Beat, "wait" | "signal">) => {
    for (let index = 1; index <= branches.length && !signal.aborted; index += 1) {
      setOut(index);
      await wait(crossing ? 90 : 170);
    }
    await wait(crossing ? 1100 : 1900);
  };

  useLoop(stageRef, {
    threshold: 0.22,
    open: async ({ still, wait, signal }) => {
      if (still) {
        setOurs(true);
        settled?.();
        return setOut(branches.length);
      }
      await landing(id);
      if (!crossing) await join({ wait, signal });
    },
    round: async (beat) => {
      await theirs.done(beat);
      if (crossing && !beat.signal.aborted) {
        setOut(0);
        setOurs(false);
        await beat.wait(beat.round ? 3000 : 2100);
        setTurned(true);
        setOurs(true);
        await beat.wait(1050);
        await join(beat);
      }
      if (!beat.signal.aborted) await story({ ...beat, send, over: () => beat.signal.aborted || theirs.now() });
    },
  });

  return (
    <div ref={stageRef} className="hw-stage cn-out" data-of={id} data-way={way} data-crossing={crossing || undefined} data-ours={ours || undefined} data-turned={turned || undefined} data-lit={lit ?? undefined} style={{ "--cn-tint": tint } as CSSProperties} {...theirs.on}>
      <svg className="cn-lines" aria-hidden>
        {lines.map(({ id: to, d }) => (
          <g key={to} data-line={to} data-out={branches.findIndex((each) => each.id === to) < out || undefined} data-lit={lit === to || undefined}>
            <path d={d} pathLength={100} className="cn-line" />
            <path d={d} pathLength={100} className="cn-line-light" data-light="" />
          </g>
        ))}
      </svg>
      <div className="cn-hub" data-hub>
        {mark ?? (glyph ? <GlyphTile glyph={glyph} tint={tint} size={84} /> : null)}
        <span className="sr-only">{name}</span>
      </div>
      {branches.map(({ id: each, from, name: called, before, children }, index) => (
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
          {before ? (
            <div className="cn-things cn-row" style={{ "--wait": `${index * 80}ms` } as CSSProperties}>
              <div className="cn-theirs" aria-hidden inert>{before}</div>
              <div className="cn-ours" inert={!ours}>{children}</div>
              <i className="cn-edge" aria-hidden />
            </div>
          ) : <div className="cn-things">{children}</div>}
        </div>
      ))}
      {foot}
      {branches.map(({ id: each, carries }) => (carries ? <span key={each} className="cn-rider" data-rider={each} aria-hidden>{carries}</span> : null))}
    </div>
  );
}
