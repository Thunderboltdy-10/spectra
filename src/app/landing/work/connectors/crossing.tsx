"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { IconName } from "@/components/icons";
import { GlyphTile } from "@/features/spectra/connections/parts";
import { shine } from "../../spectra/light/light";
import { useLoop } from "../../spectra/loop";
import { useTheirs } from "../how-it-works/theirs";
import type { Story } from "./branches";
import { along, boxOf, drawn } from "./traces";
import { landing } from "./travel";

/*
 * A provider's own programs, in pieces all round its mark, as they are
 * without Spectra. A line of light goes over them, and each is the same thing
 * in Spectra; only then are they joined to the mark, by lines that run
 * between the pieces as the traces on a circuit board do. The switch under
 * the mark goes from one to the other.
 */

export type Piece = {
  id: string;
  /** The program it comes from: its icon stands where the line meets the piece. */
  icon: ReactNode;
  name: string;
  /** What goes along the line, where it is not that icon. */
  carries?: ReactNode;
  theirs: ReactNode;
  ours: ReactNode;
};

type Trace = { id: string; d: string; end: [number, number] };
const TURN = 720;
const ROUND = 16;

/** A line that runs along the gaps, with its corners rounded. */
function route(points: [number, number][]) {
  let d = `M${points[0]!.join(" ")}`;
  for (let index = 1; index < points.length; index += 1) {
    const [x, y] = points[index]!;
    const next = points[index + 1];
    if (!next) {
      d += ` L${x} ${y}`;
      break;
    }
    const [px, py] = points[index - 1]!;
    const bend = Math.min(ROUND, Math.hypot(x - px, y - py) / 2, Math.hypot(next[0] - x, next[1] - y) / 2);
    const short = (tx: number, ty: number): [number, number] => {
      const far = Math.hypot(tx - x, ty - y) || 1;
      return [x + ((tx - x) / far) * bend, y + ((ty - y) / far) * bend];
    };
    d += ` L${short(px, py).join(" ")} Q${x} ${y} ${short(...next).join(" ")}`;
  }
  return d;
}

function useTraces(stageRef: RefObject<HTMLElement | null>) {
  const [traces, setTraces] = useState<Trace[]>([]);
  useEffect(
    () => drawn(stageRef, (stage, hub) => {
      const from = boxOf(hub, stage);
      const gap = parseFloat(getComputedStyle(stage).rowGap) || 0;
      setTraces(
        [...stage.querySelectorAll<HTMLElement>("[data-branch]")].map((piece) => {
          const to = boxOf(piece, stage);
          const up = to.y < from.y;
          const start = up ? from.top - 8 : from.bottom + 8;
          const edge = up ? to.bottom : to.top;
          let points: [number, number][];
          if (to.left < from.x && to.right > from.x) points = [[from.x, start], [from.x, edge]];
          else if (to.top < from.y && to.bottom > from.y) {
            const left = to.x < from.x;
            points = [[left ? from.left - 8 : from.right + 8, from.y], [left ? to.right : to.left, from.y]];
          } else {
            const side = Math.sign(to.x - from.x);
            const x = from.x + side * 26;
            const lane = edge + (up ? gap / 2 : -gap / 2);
            const port = to.x - side * to.width * 0.16;
            points = [[x, start], [x, lane], [port, lane], [port, edge]];
          }
          const [x, y] = points.at(-1)!;
          const [px, py] = points.at(-2)!;
          // The icon stands on the line, just before the piece.
          return { id: piece.dataset.branch!, d: route(points), end: [x - Math.sign(x - px) * 14, y - Math.sign(y - py) * 6] as [number, number] };
        }),
      );
    }),
    [stageRef],
  );
  return traces;
}

export function Crossing({ id, glyph, tint, name, hues, pieces, onStart, story }: {
  /** The section it is in, so what is pressed on the map can land on its mark. */
  id: string;
  glyph: IconName;
  tint: string;
  name: string;
  hues: [number, number];
  pieces: Piece[];
  /** Puts everything in Spectra back as it was, while the provider's own is what is seen. */
  onStart: () => void;
  story: (story: Story) => Promise<void>;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const traces = useTraces(stageRef);
  const theirs = useTheirs();
  const [ours, setOurs] = useState(false);
  /** Whether they have been in Spectra yet: what comes back from there is seen to. */
  const [turned, setTurned] = useState(false);
  const [joined, setJoined] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  /** Set by the switch: it stays on what they picked until they let it be. */
  const picked = useRef(0);

  useEffect(() => {
    const hub = stageRef.current?.querySelector("[data-hub]");
    if (hub) shine(`cn-${id}`, { el: hub, at: [0.5, 0.5], rx: 620, ry: 420, strength: 0.4, hues, flow: 0.4, ease: 1200 });
    // The colours are the section's own and never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  // The heading says which of the two is seen.
  useEffect(() => void stageRef.current?.closest("section")?.setAttribute("data-now", ours ? "ours" : "theirs"), [ours]);

  /** The line of light goes over them from left to right, or back. */
  const turn = useCallback((to: boolean) => {
    const stage = stageRef.current;
    if (!stage) return;
    for (const piece of stage.querySelectorAll<HTMLElement>("[data-branch]")) {
      const at = (piece.offsetLeft + piece.offsetTop * 0.35) / (stage.offsetWidth || 1);
      piece.style.setProperty("--wait", `${Math.round((to ? at : 1 - Math.min(1, at)) * 420)}ms`);
    }
    if (to) setTurned(true);
    else setJoined(false);
    setOurs(to);
  }, []);

  useLoop(stageRef, {
    threshold: 0.18,
    open: async ({ still }) => {
      if (still) {
        setOurs(true);
        setJoined(true);
      } else await landing(id);
    },
    round: async (beat) => {
      const { wait, signal } = beat;
      const mine = picked.current;
      const over = () => signal.aborted || theirs.now() || picked.current !== mine;
      await theirs.done(beat);
      if (signal.aborted) return;
      onStart();
      turn(false);
      await wait(beat.round ? 3400 : 2500);
      if (over()) return;
      turn(true);
      await wait(TURN + 330);
      if (over()) return;
      setJoined(true);
      await wait(1150);
      if (over()) return;
      await story({ ...beat, send: (to, back) => along(stageRef.current, to, back), over });
    },
  });

  const pick = (to: boolean) => {
    picked.current += 1;
    turn(to);
    if (to) window.setTimeout(() => setJoined(true), TURN + 330);
  };

  return (
    <div ref={stageRef} className="hw-stage cn-grid" data-of={id} data-joined={joined || undefined} data-ours={ours || undefined} data-turned={turned || undefined} data-lit={lit ?? undefined} style={{ "--cn-tint": tint } as CSSProperties} {...theirs.on}>
      <svg className="cn-lines" aria-hidden>
        {traces.map(({ id: to, d }, index) => (
          <g key={to} data-line={to} data-out={joined || undefined} data-lit={lit === to || undefined} style={{ "--i": index } as CSSProperties}>
            <path d={d} pathLength={100} className="cn-line" />
            <path d={d} pathLength={100} className="cn-line-light" data-light="" />
          </g>
        ))}
      </svg>
      <div className="cn-centre">
        <div className="cn-core" data-hub>
          <GlyphTile glyph={glyph} tint={tint} size={76} />
          <div className="cn-switch" role="group" aria-label={`${name}, or the same in Spectra`}>
            <button type="button" aria-pressed={!ours} onClick={() => pick(false)}>{name}</button>
            <button type="button" aria-pressed={ours} onClick={() => pick(true)}>Spectra</button>
          </div>
        </div>
      </div>
      {pieces.map(({ id: each, name: called, theirs: before, ours: after }, index) => (
        <div
          key={each}
          className="cn-piece"
          data-branch={each}
          data-lit={lit === each || undefined}
          style={{ gridArea: each, "--i": index } as CSSProperties}
          // Only a hand that moves points: the page may just have brought this under one that rests.
          onPointerMove={(event) => (event.movementX || event.movementY) && event.pointerType === "mouse" && setLit(each)}
          onPointerLeave={() => setLit(null)}
        >
          <span className="sr-only">{called}</span>
          <div className="cn-theirs" aria-hidden inert>{before}</div>
          <div className="cn-ours" inert={!ours}>{after}</div>
          <i className="cn-edge" aria-hidden />
        </div>
      ))}
      {traces.map(({ id: each, end }) => (
        <span key={each} className="cn-meet" data-branch-icon={each} style={{ left: end[0], top: end[1] }} aria-hidden>{pieces.find((piece) => piece.id === each)?.icon}</span>
      ))}
      {pieces.map(({ id: each, icon, carries }) => <span key={each} className="cn-rider" data-rider={each} aria-hidden>{carries ?? icon}</span>)}
    </div>
  );
}
