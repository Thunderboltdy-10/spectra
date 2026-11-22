"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { DeviceTone } from "./devices-model";
import type { DeviceFlow, HubSummary } from "./hub-model";
import { LivePrism } from "@/app/landing/spectra/prism/live-prism";
import type { PrismMode } from "@/features/spectra/life/prism";

/** What a computer's lines show: still, carrying files, paused, broken by being offline, strained by a problem, or being built. */
export type PipeState = "idle" | "flow" | "paused" | "offline" | "problem" | "setup";

/** One synced folder or file, drawn as its own line in its own colour. */
export type BandFolder = { id: string; name: string; ink?: string };

export type BandComputer = {
  key: string;
  name: string;
  /** One short line under the name: "This computer, syncing", "Off since 14:10". */
  sub: string;
  tone: DeviceTone;
  pipe: PipeState;
  flow: DeviceFlow;
  folders: BandFolder[];
  /** Nothing syncs from it yet and folders can be added here. */
  canAdd?: boolean;
};

/** Something that just happened, sent along its folder's line once. */
export type BandArrival = { id: string; key: string; way: "up" | "down"; ink?: string };

type Point = [number, number];
type Strand = { id: string; name: string; ink?: string; from: Point; to: Point; c1: Point; c2: Point };
type Pipe = { key: string; strands: Strand[] };

/** Lines drawn per computer; past this, the rest share the last line. */
const MAX_STRANDS = 7;
/** Slips on one computer's lines at once; more are said by the count. */
const MAX_SLIPS = 6;
const SLIP_MS = 1500;
/** Below this width the diagram stands up: computers above, the prism below. */
const STACK_BELOW = 620;

function bezier(strand: Strand, t: number): Point {
  const u = 1 - t;
  const [a, b, c, d] = [strand.from, strand.c1, strand.c2, strand.to];
  return [
    u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0],
    u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1],
  ];
}

const pathOf = (strand: Strand) => `M${strand.from.join(" ")} C${strand.c1.join(" ")} ${strand.c2.join(" ")} ${strand.to.join(" ")}`;
const middleOf = (pipe: Pipe) => pipe.strands[Math.floor((pipe.strands.length - 1) / 2)]!;

function reducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/** The folders a computer's lines stand for: one each, or one empty line when there are none. */
function strandsOf(computer: BandComputer | undefined): BandFolder[] {
  const folders = computer?.folders ?? [];
  return folders.length ? folders.slice(0, MAX_STRANDS) : [{ id: "", name: "" }];
}

/*
 * The bridge (PLAN.md, Overview). What Spectra is doing, said in a sentence,
 * over a drawing of it: each computer on the left, Spectra's prism on the
 * right, and between them one line per synced folder in that folder's
 * colour, gathered at each end like a loosened cable. A file crosses on its
 * own folder's line the way it goes, the line lights while it does, and the
 * prism turns as it lands. A line says what stops it by its shape: dotted
 * when paused, broken when offline, strained when something is stuck. With
 * nothing synced, a single dashed line invites the first folder.
 */
export function BridgeBand({
  computers,
  summary,
  needs,
  facts,
  arrivals,
  onReview,
  onComputer,
  onPipe,
  onFolder,
  onAdd,
  setupStep,
  children,
}: {
  computers: BandComputer[];
  summary: HubSummary;
  needs: number;
  /** A quiet line of facts under the sentence. */
  facts?: string;
  arrivals: BandArrival[];
  onReview: () => void;
  onComputer: (key: string) => void;
  onPipe: (key: string) => void;
  onFolder: (id: string) => void;
  onAdd: () => void;
  /** Not set up yet: how many of the three steps are done. */
  setupStep?: number;
  /** Below the drawing: the setup steps. */
  children?: ReactNode;
}) {
  const diagram = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLDivElement>(null);
  const [turns, setTurns] = useState(0);
  const slips = useRef<HTMLDivElement>(null);
  const [pipes, setPipes] = useState<Pipe[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const pipesRef = useRef(pipes);
  pipesRef.current = pipes;
  const computersRef = useRef(computers);
  computersRef.current = computers;
  const stacked = size.width > 0 && size.width < STACK_BELOW;
  const shape = computers.map((computer) => `${computer.key}:${strandsOf(computer).map((folder) => folder.id).join(",")}`).join("|");

  /* Lay each computer's lines to the prism, again whenever anything moves. */
  const measure = useCallback(() => {
    const root = diagram.current;
    const target = lens.current;
    if (!root || !target) return;
    const box = root.getBoundingClientRect();
    const end = target.getBoundingClientRect();
    const vertical = box.width < STACK_BELOW;
    const nodes = [...root.querySelectorAll<HTMLElement>("[data-band-node]")];
    const next = nodes.map((node, index): Pipe => {
      const key = node.dataset.bandNode!;
      const folders = strandsOf(computersRef.current.find((computer) => computer.key === key));
      const rect = node.getBoundingClientRect();
      // Several computers meet the prism side by side, not on one point.
      const meet = (index - (nodes.length - 1) / 2) * 10;
      const strands = folders.map((folder, at): Strand => {
        // Gathered tight at each end, loose in the middle.
        const o = (at - (folders.length - 1) / 2) * 3.2;
        if (vertical) {
          const from: Point = [rect.left + rect.width / 2 - box.left + o, rect.bottom - box.top + 6];
          const to: Point = [end.left + end.width / 2 - box.left + meet + o * 0.5, end.top - box.top + 8];
          const dy = (to[1] - from[1]) * 0.5;
          return { ...folder, from, to, c1: [from[0] + o * 4, from[1] + dy], c2: [to[0] + o * 3, to[1] - dy] };
        }
        const from: Point = [rect.right - box.left + 8, rect.top + rect.height / 2 - box.top + o];
        const to: Point = [end.left - box.left + 10, end.top + end.height / 2 - box.top + meet + o * 0.5];
        const dx = (to[0] - from[0]) * 0.42;
        return { ...folder, from, to, c1: [from[0] + dx, from[1] + o * 4.5], c2: [to[0] - dx, to[1] + o * 3.5] };
      });
      return { key, strands };
    });
    setSize({ width: box.width, height: box.height });
    setPipes(next);
  }, []);

  useLayoutEffect(() => {
    measure();
    const root = diagram.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(root);
    return () => observer.disconnect();
  }, [measure, shape]);

  /* One file along its folder's line; the line lights while it travels, and the far end answers. */
  const launch = useCallback((key: string, way: "up" | "down", ink: string | undefined) => {
    const layer = slips.current;
    const pipe = pipesRef.current.find((candidate) => candidate.key === key);
    if (!layer || !pipe || reducedMotion()) return;
    if (layer.querySelectorAll(`[data-slip="${CSS.escape(key)}"]`).length >= MAX_SLIPS) return;
    const strand = pipe.strands.find((candidate) => ink && candidate.ink === ink) ?? middleOf(pipe);
    const slip = document.createElement("span");
    slip.className = "hub-slip";
    slip.dataset.slip = key;
    slip.dataset.way = way;
    const color = ink ?? strand.ink;
    if (color) slip.style.setProperty("--slip-ink", `var(${color})`);
    layer.appendChild(slip);
    const line = diagram.current?.querySelector<SVGPathElement>(`[data-strand="${CSS.escape(`${key}:${strand.id}`)}"]`);
    line?.setAttribute("data-lit", "");
    const steps = 30;
    const frames: Keyframe[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = way === "up" ? i / steps : 1 - i / steps;
      const [x, y] = bezier(strand, t);
      const edge = Math.min(i, steps - i) / 3;
      frames.push({ transform: `translate(${x}px, ${y}px) scale(${Math.min(1, 0.4 + edge * 0.6)})`, opacity: Math.min(1, edge) });
    }
    const animation = slip.animate(frames, { duration: SLIP_MS, easing: "cubic-bezier(0.5, 0, 0.3, 1)" });
    const done = () => {
      slip.remove();
      if (!layer.querySelector(`[data-slip="${CSS.escape(key)}"]`)) line?.removeAttribute("data-lit");
    };
    animation.onfinish = () => {
      done();
      land(key, way, color);
    };
    animation.oncancel = done;
  }, []);

  function land(key: string, way: "up" | "down", ink: string | undefined) {
    const root = diagram.current;
    if (!root) return;
    const target = way === "up" ? lens.current : root.querySelector<HTMLElement>(`[data-band-node="${CSS.escape(key)}"] [data-band-light]`);
    if (!target) return;
    if (way === "up") setTurns((count) => count + 1);
    const ripple = document.createElement("span");
    ripple.className = "hub-ripple";
    if (ink) ripple.style.setProperty("--slip-ink", `var(${ink})`);
    target.appendChild(ripple);
    ripple.addEventListener("animationend", () => ripple.remove(), { once: true });
  }

  /* While a computer's lines carry files, files keep crossing, more often the more there are. */
  const moving = computers.filter((computer) => computer.pipe === "flow").map((computer) => `${computer.key}:${computer.flow.up}:${computer.flow.down}`).join("|");
  useEffect(() => {
    if (!moving || reducedMotion()) return;
    const timers: number[] = [];
    for (const computer of computersRef.current) {
      if (computer.pipe !== "flow") continue;
      const ways: Array<"up" | "down"> = [];
      if (computer.flow.up) ways.push("up");
      if (computer.flow.down) ways.push("down");
      if (!ways.length) ways.push("up");
      const inks = computer.folders.map((folder) => folder.ink).filter((ink): ink is string => Boolean(ink));
      const count = Math.max(1, computer.flow.up + computer.flow.down);
      const every = Math.round(Math.min(2200, Math.max(560, 2400 / Math.sqrt(count))));
      let turn = 0;
      const send = () => {
        const way = ways[turn % ways.length]!;
        const ink = inks.length ? inks[turn % inks.length] : undefined;
        turn += 1;
        launch(computer.key, way, ink);
      };
      timers.push(window.setTimeout(send, 120));
      timers.push(window.setInterval(send, every));
    }
    return () => timers.forEach((timer) => window.clearInterval(timer));
  }, [moving, launch, pipes]);

  /* Each thing that just happened crosses once. */
  const seen = useRef(new Set<string>());
  const primed = useRef(false);
  useEffect(() => {
    // What happened before the page opened is history, not news.
    if (!primed.current) {
      arrivals.forEach((arrival) => seen.current.add(arrival.id));
      primed.current = pipes.length > 0 || arrivals.length > 0;
      return;
    }
    let delay = 0;
    for (const arrival of arrivals) {
      if (seen.current.has(arrival.id)) continue;
      seen.current.add(arrival.id);
      window.setTimeout(() => launch(arrival.key, arrival.way, arrival.ink), delay);
      delay += 260;
    }
  }, [arrivals, launch, pipes.length]);

  // The landing page's prism: it works while files move, asks when something needs a person, and can be spun.
  const mode: PrismMode = summary.tone === "attention" ? "needs" : summary.tone === "busy" ? "working" : "rest";

  return (
    <section className="hub-band" data-tone={summary.tone} aria-label="Your computers and Spectra">
      <header className="hub-band-head">
        <div className="hub-band-status">
          <p className="hub-band-sentence" role="status" aria-live="polite">
            {summary.sentence}
          </p>
          {facts ? <p className="hub-band-facts">{facts}</p> : null}
        </div>
        {needs ? (
          <Button variant="primary" size="sm" onClick={onReview}>
            {needs === 1 ? "Review it" : `Review ${needs} things`}
          </Button>
        ) : null}
      </header>

      <div ref={diagram} className="hub-band-diagram" data-stacked={stacked || undefined}>
        <svg className="hub-pipes" width={size.width} height={size.height} aria-hidden>
          {pipes.map((pipe) => {
            const computer = computers.find((candidate) => candidate.key === pipe.key);
            const state = computer?.pipe ?? "idle";
            const flow = computer?.flow;
            const ways = state === "flow" ? (flow?.up || flow?.down ? [flow.up ? "up" : null, flow.down ? "down" : null].filter(Boolean) : ["up"]) : [];
            return (
              <g key={pipe.key} className="hub-pipe" data-state={state}>
                {pipe.strands.map((strand) => {
                  const d = pathOf(strand);
                  const style = strand.ink ? ({ "--strand-ink": `var(${strand.ink})` } as CSSProperties) : undefined;
                  return (
                    <g key={strand.id || "empty"} style={style} data-empty={strand.id ? undefined : ""}>
                      <path d={d} className="hub-strand" data-strand={`${pipe.key}:${strand.id}`} pathLength={100} />
                      {ways.map((way) => (
                        <path key={way} d={d} className="hub-strand-flow" data-way={way!} pathLength={100} />
                      ))}
                      {state === "setup" ? (
                        <path d={d} className="hub-strand-built" pathLength={100} style={{ "--laid": Math.min(3, setupStep ?? 0) } as CSSProperties} />
                      ) : null}
                      {strand.id ? (
                        <path d={d} className="hub-strand-hit" onClick={() => onFolder(strand.id)}>
                          <title>{strand.name}</title>
                        </path>
                      ) : null}
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>

        <div className="hub-band-computers">
          {computers.map((computer) => (
            <button
              key={computer.key}
              type="button"
              data-band-node={computer.key}
              data-tone={computer.tone}
              className="hub-node"
              onClick={() => onComputer(computer.key)}
            >
              <span aria-hidden data-band-light className="hub-node-light" />
              <span className="hub-node-text">
                <span className="hub-node-name">{computer.name}</span>
                <span className="hub-node-sub">{computer.sub}</span>
              </span>
            </button>
          ))}
        </div>

        {/* What sits on each computer's lines: counts, the pause, the gap, the problem, the first folder. */}
        {pipes.map((pipe) => {
          const computer = computers.find((candidate) => candidate.key === pipe.key);
          if (!computer) return null;
          const centre = middleOf(pipe);
          const [mx, my] = bezier(centre, 0.5);
          const [cx, cy] = bezier(centre, stacked ? 0.4 : 0.32);
          const { up, down, waiting } = computer.flow;
          const empty = !computer.folders.length;
          return (
            <div key={pipe.key} className="hub-pipe-marks">
              {up || down || waiting ? (
                <button type="button" className="hub-pipe-count" style={{ left: cx, top: cy }} onClick={() => onPipe(computer.key)} aria-label={`What's on its way for ${computer.name}`}>
                  {up ? (
                    <span data-way="up">
                      <Icon name="arrowUp" size={12} />
                      {up}
                    </span>
                  ) : null}
                  {down ? (
                    <span data-way="down">
                      <Icon name="arrowDown" size={12} />
                      {down}
                    </span>
                  ) : null}
                  {waiting ? (
                    <span data-way="wait">
                      <Icon name="clock" size={12} />
                      {waiting}
                    </span>
                  ) : null}
                </button>
              ) : null}
              {computer.pipe === "paused" ? (
                <span className="hub-pipe-badge" data-kind="paused" style={{ left: mx, top: my }} title="Paused">
                  <Icon name="pause" size={12} />
                </span>
              ) : computer.pipe === "offline" ? (
                <span className="hub-pipe-badge" data-kind="offline" style={{ left: mx, top: my }} title="Not connected">
                  <Icon name="offline" size={13} />
                </span>
              ) : computer.pipe === "problem" ? (
                <button type="button" className="hub-pipe-badge" data-kind="problem" style={{ left: mx, top: my }} onClick={onReview} aria-label={`Something on ${computer.name} needs you`}>
                  <Icon name="problem" size={13} />
                </button>
              ) : empty && computer.canAdd ? (
                <button type="button" className="hub-pipe-add" style={{ left: mx, top: my }} onClick={onAdd}>
                  <Icon name="add" size={13} />
                  Add a folder
                </button>
              ) : null}
            </div>
          );
        })}

        <div ref={slips} className="hub-slips" aria-hidden />

        <div className="hub-band-spectra">
          <div ref={lens} className="hub-lens" data-mood={summary.tone}>
            <LivePrism width="104px" mode={mode} turns={turns} interactive label="Spectra. Drag to spin it." />
          </div>
          <span className="hub-lens-name">Spectra</span>
        </div>
      </div>

      {children ? <div className="hub-band-below">{children}</div> : null}
    </section>
  );
}
