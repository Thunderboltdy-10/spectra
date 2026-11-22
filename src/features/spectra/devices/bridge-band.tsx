"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { centreOf, life, rectOf, type GlowHandle } from "../life/life";
import type { DeviceTone } from "./devices-model";
import type { DeviceFlow, HubSummary } from "./hub-model";
import { LivePrism, type LivePrismHandle, type PrismMood } from "./live-prism";

/** What a pipe shows: still, carrying slips, paused, broken by being offline, knotted by a problem, or being built. */
export type PipeState = "idle" | "flow" | "paused" | "offline" | "problem" | "setup";

export type BandComputer = {
  key: string;
  name: string;
  /** One short line under the name: "This computer, syncing", "Off since 14:10". */
  sub: string;
  tone: DeviceTone;
  pipe: PipeState;
  flow: DeviceFlow;
  /** The inks of its folders, so its slips are the colours of what they carry. */
  inks: string[];
};

/** Something that just happened, sent along its pipe once. */
export type BandArrival = { id: string; key: string; way: "up" | "down"; ink?: string };

type Point = [number, number];
type Pipe = { key: string; from: Point; to: Point; c1: Point; c2: Point };

/** Slips on one pipe at once; more are said by the count. */
const MAX_SLIPS = 6;
const SLIP_MS = 1700;
/** Below this width the band stands up: computers above, the prism below. */
const STACK_BELOW = 680;

function bezier(pipe: Pipe, t: number): Point {
  const u = 1 - t;
  const [a, b, c, d] = [pipe.from, pipe.c1, pipe.c2, pipe.to];
  return [
    u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0],
    u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1],
  ];
}

const pathOf = (pipe: Pipe) => `M${pipe.from.join(" ")} C${pipe.c1.join(" ")} ${pipe.c2.join(" ")} ${pipe.to.join(" ")}`;

function reducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/** "#236eb4" as light for the field; anything else lets the field choose. */
function inkLight(element: Element, ink: string | undefined): [number, number, number] | "spectrum" {
  if (!ink) return "spectrum";
  const value = getComputedStyle(element).getPropertyValue(ink).trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (!hex) return "spectrum";
  return [Number.parseInt(hex.slice(0, 2), 16), Number.parseInt(hex.slice(2, 4), 16), Number.parseInt(hex.slice(4, 6), 16)];
}

/*
 * The bridge band (PLAN.md, Overview): each computer on the left, Spectra's
 * prism on the right, a pipe between them. Slips of paper in their folder's
 * ink travel the pipe the way the files go, the prism turns as each one
 * lands, and a pipe that cannot carry anything says why by its shape:
 * dashed when paused, broken when offline, knotted when something is stuck.
 * Idle, nothing moves.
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
  /** Not set up yet: how many of the three planks are laid. */
  setupStep?: number;
  /** Below the band's picture: the setup steps. */
  children?: ReactNode;
}) {
  const band = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLDivElement>(null);
  const prism = useRef<LivePrismHandle>(null);
  const slips = useRef<HTMLDivElement>(null);
  const [pipes, setPipes] = useState<Pipe[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const pipesRef = useRef(pipes);
  pipesRef.current = pipes;
  const computersRef = useRef(computers);
  computersRef.current = computers;
  const stacked = size.width > 0 && size.width < STACK_BELOW;

  /* Lay the pipes from each computer to the prism, again whenever anything moves. */
  const measure = useCallback(() => {
    const root = band.current;
    const target = lens.current;
    if (!root || !target) return;
    const box = root.getBoundingClientRect();
    const end = target.getBoundingClientRect();
    const vertical = box.width < STACK_BELOW;
    const nodes = [...root.querySelectorAll<HTMLElement>("[data-band-node]")];
    const next = nodes.map((node, index): Pipe => {
      const rect = node.getBoundingClientRect();
      const spread = (index - (nodes.length - 1) / 2) * (vertical ? 12 : 9);
      if (vertical) {
        const from: Point = [rect.left + rect.width / 2 - box.left, rect.bottom - box.top + 2];
        const to: Point = [end.left + end.width / 2 - box.left + spread, end.top - box.top + 10];
        const dy = (to[1] - from[1]) * 0.5;
        return { key: node.dataset.bandNode!, from, to, c1: [from[0], from[1] + dy], c2: [to[0], to[1] - dy] };
      }
      const from: Point = [rect.right - box.left + 2, rect.top + rect.height / 2 - box.top];
      const to: Point = [end.left - box.left + 12, end.top + end.height / 2 - box.top + spread];
      const dx = (to[0] - from[0]) * 0.55;
      return { key: node.dataset.bandNode!, from, to, c1: [from[0] + dx, from[1]], c2: [to[0] - dx, to[1]] };
    });
    setSize({ width: box.width, height: box.height });
    setPipes(next);
  }, []);

  useLayoutEffect(() => {
    measure();
    const root = band.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(root);
    return () => observer.disconnect();
  }, [measure, computers.length]);

  /* One slip along a pipe; when it lands, the far end answers. */
  const launch = useCallback((key: string, way: "up" | "down", ink: string | undefined) => {
    const layer = slips.current;
    const pipe = pipesRef.current.find((candidate) => candidate.key === key);
    if (!layer || !pipe || reducedMotion()) return;
    if (layer.querySelectorAll(`[data-slip="${CSS.escape(key)}"]`).length >= MAX_SLIPS) return;
    const slip = document.createElement("span");
    slip.className = "hub-slip";
    slip.dataset.slip = key;
    slip.dataset.way = way;
    if (ink) slip.style.setProperty("--slip-ink", `var(${ink})`);
    layer.appendChild(slip);
    const steps = 28;
    const frames: Keyframe[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const t = way === "up" ? i / steps : 1 - i / steps;
      const [x, y] = bezier(pipe, t);
      const [ax, ay] = bezier(pipe, Math.min(1, t + 0.02));
      const [bx, by] = bezier(pipe, Math.max(0, t - 0.02));
      const angle = (Math.atan2(ay - by, ax - bx) * 180) / Math.PI;
      // A slip lifts off its end, rides the pipe, and settles into the other.
      const edge = Math.min(i, steps - i) / 4;
      frames.push({
        transform: `translate(${x}px, ${y}px) rotate(${angle}deg) scale(${Math.min(1, 0.55 + edge * 0.45)})`,
        opacity: Math.min(1, edge),
      });
    }
    const animation = slip.animate(frames, { duration: SLIP_MS, easing: "cubic-bezier(0.45, 0.05, 0.35, 1)" });
    animation.onfinish = () => {
      slip.remove();
      land(key, way, ink);
    };
    animation.oncancel = () => slip.remove();
  }, []);

  function land(key: string, way: "up" | "down", ink: string | undefined) {
    const root = band.current;
    if (!root) return;
    const target = way === "up" ? lens.current : root.querySelector<HTMLElement>(`[data-band-node="${CSS.escape(key)}"]`);
    if (!target) return;
    if (way === "up") prism.current?.turn();
    const ripple = document.createElement("span");
    ripple.className = "hub-ripple";
    if (ink) ripple.style.setProperty("--slip-ink", `var(${ink})`);
    target.appendChild(ripple);
    ripple.addEventListener("animationend", () => ripple.remove(), { once: true });
    const [x, y] = centreOf(rectOf(way === "up" ? target : (target.querySelector("[data-band-light]") ?? target)));
    life.pulse(x, y, way === "up" ? 0.6 : 0.4, inkLight(target, ink));
  }

  /* While a pipe carries files, slips keep coming, faster the more there are. */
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
      const count = Math.max(1, computer.flow.up + computer.flow.down);
      const every = Math.round(Math.min(2200, Math.max(520, 2400 / Math.sqrt(count))));
      let turn = 0;
      const send = () => {
        const way = ways[turn % ways.length]!;
        const ink = computer.inks.length ? computer.inks[turn % computer.inks.length] : undefined;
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

  /* The field glows softly around the prism while anything moves. */
  const busy = summary.tone === "busy";
  useEffect(() => {
    const target = lens.current;
    if (!busy || !target || reducedMotion()) return;
    let handle: GlowHandle | null = life.glow(rectOf(target), "spectrum", 0.35);
    return () => {
      handle?.stop();
      handle = null;
    };
  }, [busy]);

  const mood: PrismMood =
    summary.tone === "attention" ? "warm" : summary.tone === "busy" ? "busy" : summary.tone === "offline" || summary.tone === "paused" || summary.tone === "setup" ? "muted" : "calm";

  return (
    <section ref={band} className="hub-band" data-tone={summary.tone} data-stacked={stacked || undefined} aria-label="Your computers and Spectra">
      <svg className="hub-pipes" width={size.width} height={size.height} aria-hidden>
        {pipes.map((pipe) => {
          const computer = computers.find((candidate) => candidate.key === pipe.key);
          const state = computer?.pipe ?? "idle";
          const d = pathOf(pipe);
          const flow = computer?.flow;
          return (
            <g key={pipe.key} className="hub-pipe" data-state={state}>
              <path d={d} className="hub-pipe-track" />
              <path d={d} className="hub-pipe-core" pathLength={100} />
              {state === "flow" && flow?.up ? <path d={d} className="hub-pipe-flow" data-way="up" pathLength={100} /> : null}
              {state === "flow" && flow?.down ? <path d={d} className="hub-pipe-flow" data-way="down" pathLength={100} /> : null}
              {state === "flow" && !flow?.up && !flow?.down ? <path d={d} className="hub-pipe-flow" data-way="up" pathLength={100} /> : null}
              {state === "setup" ? <path d={d} className="hub-pipe-planks" pathLength={100} style={{ "--laid": Math.min(3, setupStep ?? 0) } as CSSProperties} /> : null}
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
            {computer.inks.length ? (
              <span aria-hidden className="hub-node-inks">
                {computer.inks.slice(0, 8).map((ink, index) => (
                  <span key={index} style={{ "--folder-ink": `var(${ink})` } as CSSProperties} />
                ))}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {/* What sits on each pipe: counts, the pause, the gap, the knot. */}
      {pipes.map((pipe) => {
        const computer = computers.find((candidate) => candidate.key === pipe.key);
        if (!computer) return null;
        const [mx, my] = bezier(pipe, 0.5);
        const [cx, cy] = bezier(pipe, stacked ? 0.42 : 0.3);
        const { up, down, waiting } = computer.flow;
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
            ) : null}
          </div>
        );
      })}

      <div ref={slips} className="hub-slips" aria-hidden />

      <div className="hub-band-spectra">
        <div ref={lens} className="hub-lens" data-mood={mood}>
          <span aria-hidden className="hub-lens-ring" />
          <LivePrism ref={prism} size={68} mood={mood} />
        </div>
        <div className="hub-band-status">
          <p className="hub-band-sentence" role="status" aria-live="polite">
            {summary.sentence}
          </p>
          {facts ? <p className="hub-band-facts">{facts}</p> : null}
          {needs ? (
            <Button variant="primary" size="sm" className="mt-3" onClick={onReview}>
              {needs === 1 ? "Review it" : `Review ${needs} things`}
            </Button>
          ) : null}
        </div>
      </div>

      {children ? <div className="hub-band-below">{children}</div> : null}
    </section>
  );
}
