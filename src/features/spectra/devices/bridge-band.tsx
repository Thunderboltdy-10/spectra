"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { AddMenu } from "./add-menu";
import type { DeviceTone } from "./devices-model";
import type { DeviceFlow, DeviceItems, HubSummary, QueueItem } from "./hub-model";
import { QueueGlyph } from "./sections/queue-ui";
import { LivePrism } from "@/app/landing/spectra/prism/live-prism";
import type { PrismMode } from "@/features/spectra/life/prism";

/** What a computer's line shows: still, carrying files, paused, broken by being offline, strained by a problem, or being built. */
export type PipeState = "idle" | "flow" | "paused" | "offline" | "problem" | "setup";

export type BandComputer = {
  key: string;
  name: string;
  /** One short line under the name: "This computer, syncing", "Off since 14:10". */
  sub: string;
  tone: DeviceTone;
  pipe: PipeState;
  flow: DeviceFlow;
  /** The rows behind the counts, shown when someone asks about them. */
  items?: DeviceItems;
  /** Something syncs from it. */
  linked: boolean;
  /** Nothing syncs from it yet and folders can be added here. */
  canAdd?: boolean;
};

/** Something that just arrived, marked where it landed. */
export type BandArrival = { id: string; key: string; way: "up" | "down" };

type Point = [number, number];
type Pipe = { key: string; from: Point; to: Point; c1: Point; c2: Point };

/** One dot each way per stretch of syncing: more within this long say nothing new. */
const QUIET_MS = 20_000;
const SLIP_MS = 1700;
/** Below this width the diagram stands up: computers above, the prism below. */
const STACK_BELOW = 620;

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

/*
 * The bridge (PLAN.md, Overview). What Spectra is doing, said in a sentence,
 * over a drawing of it: each computer on the left, Spectra's prism on the
 * right, and one line between them that everything it syncs shares. When a
 * stretch of syncing begins, one dot crosses each way it goes, and the prism
 * turns as it lands; while it lasts the line stays lit and nothing repeats.
 * What is on its way is counted in one pill on the line, and opens under the
 * pointer. A line says what stops it by its shape: dotted when paused, broken
 * when offline. With nothing synced, a dashed line invites the first folder.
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
  const stacked = size.width > 0 && size.width < STACK_BELOW;
  const shape = computers.map((computer) => computer.key).join("|");

  /* Lay each computer's line to the prism, again whenever anything moves. */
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
      const rect = node.getBoundingClientRect();
      // Several computers meet the prism side by side, not on one point.
      const meet = (index - (nodes.length - 1) / 2) * 12;
      if (vertical) {
        const from: Point = [rect.left + rect.width / 2 - box.left, rect.bottom - box.top + 6];
        const to: Point = [end.left + end.width / 2 - box.left + meet, end.top - box.top + 8];
        const dy = (to[1] - from[1]) * 0.5;
        return { key, from, to, c1: [from[0], from[1] + dy], c2: [to[0], to[1] - dy] };
      }
      const from: Point = [rect.right - box.left + 8, rect.top + rect.height / 2 - box.top];
      const to: Point = [end.left - box.left + 10, end.top + end.height / 2 - box.top + meet];
      const dx = (to[0] - from[0]) * 0.42;
      return { key, from, to, c1: [from[0] + dx, from[1]], c2: [to[0] - dx, to[1]] };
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

  const ripple = useCallback((key: string, way: "up" | "down") => {
    const target = way === "up" ? lens.current : diagram.current?.querySelector<HTMLElement>(`[data-band-node="${CSS.escape(key)}"] [data-band-light]`);
    if (!target || reducedMotion()) return;
    const ring = document.createElement("span");
    ring.className = "hub-ripple";
    target.appendChild(ring);
    ring.addEventListener("animationend", () => ring.remove(), { once: true });
  }, []);

  /* One dot along a computer's line; whatever else moves that way soon after rides with it. */
  const sent = useRef(new Map<string, number>());
  const launch = useCallback((key: string, way: "up" | "down", delay = 0) => {
    const lane = `${key}:${way}`;
    const last = sent.current.get(lane);
    const at = performance.now();
    if (last !== undefined && at - last < QUIET_MS) return;
    sent.current.set(lane, at);
    if (reducedMotion()) return;
    window.setTimeout(() => {
      const layer = slips.current;
      const pipe = pipesRef.current.find((candidate) => candidate.key === key);
      if (!layer || !pipe) return;
      const slip = document.createElement("span");
      slip.className = "hub-slip";
      slip.dataset.way = way;
      layer.appendChild(slip);
      const steps = 30;
      const frames: Keyframe[] = [];
      for (let i = 0; i <= steps; i += 1) {
        const t = way === "up" ? i / steps : 1 - i / steps;
        const [x, y] = bezier(pipe, t);
        const edge = Math.min(i, steps - i) / 3;
        frames.push({ transform: `translate(${x}px, ${y}px) scale(${Math.min(1, 0.4 + edge * 0.6)})`, opacity: Math.min(1, edge) });
      }
      const animation = slip.animate(frames, { duration: SLIP_MS, easing: "cubic-bezier(0.5, 0, 0.3, 1)" });
      animation.onfinish = () => {
        slip.remove();
        if (way === "up") setTurns((count) => count + 1);
        ripple(key, way);
      };
      animation.oncancel = () => slip.remove();
    }, delay);
  }, [ripple]);

  /* A stretch of syncing begins: one dot goes out, and one comes back when something is coming back. */
  const before = useRef(new Map<string, { up: boolean; down: boolean }>());
  useEffect(() => {
    if (!pipes.length) return;
    for (const computer of computers) {
      const was = before.current.get(computer.key) ?? { up: false, down: false };
      const is = { up: computer.flow.up > 0, down: computer.flow.down > 0 };
      before.current.set(computer.key, is);
      if (is.up && !was.up) launch(computer.key, "up");
      if (is.down && !was.down) launch(computer.key, "down", is.up && !was.up ? SLIP_MS + 200 : 0);
    }
  }, [computers, launch, pipes.length]);

  /* What finished without being seen moving has already crossed: only where it landed shows it. */
  const seen = useRef(new Set<string>());
  const primed = useRef(false);
  useEffect(() => {
    // What happened before the page opened is history, not news.
    if (!primed.current) {
      arrivals.forEach((arrival) => seen.current.add(arrival.id));
      primed.current = pipes.length > 0 || arrivals.length > 0;
      return;
    }
    const landed = new Map<string, BandArrival>();
    for (const arrival of arrivals) {
      if (seen.current.has(arrival.id)) continue;
      seen.current.add(arrival.id);
      const sentAt = sent.current.get(`${arrival.key}:${arrival.way}`);
      if (sentAt !== undefined && performance.now() - sentAt < QUIET_MS) continue;
      landed.set(`${arrival.key}:${arrival.way}`, arrival);
    }
    for (const arrival of landed.values()) ripple(arrival.key, arrival.way);
  }, [arrivals, pipes.length, ripple]);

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
            const d = pathOf(pipe);
            return (
              <g key={pipe.key} className="hub-pipe" data-state={computer?.pipe ?? "idle"} data-empty={computer?.linked ? undefined : ""}>
                <path d={d} className="hub-strand" pathLength={100} />
                {computer?.pipe === "setup" ? (
                  <path d={d} className="hub-strand-built" pathLength={100} style={{ "--laid": Math.min(3, setupStep ?? 0) } as CSSProperties} />
                ) : null}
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

        {/* On each computer's line: one pill for everything on its way, or the invitation to add the first thing. */}
        {pipes.map((pipe) => {
          const computer = computers.find((candidate) => candidate.key === pipe.key);
          if (!computer) return null;
          const [left, top] = bezier(pipe, stacked ? 0.42 : 0.5);
          if (!computer.linked && computer.canAdd)
            return (
              <AddMenu key={pipe.key}>
                <button type="button" className="hub-pipe-add" style={{ left, top }}>
                  <Icon name="add" size={13} />
                  Add something to sync
                </button>
              </AddMenu>
            );
          return <PipePill key={pipe.key} computer={computer} style={{ left, top }} onOpen={() => onPipe(computer.key)} />;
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

/** Long enough that a pointer passing over opens nothing. */
const OPEN_MS = 90;
const CLOSE_MS = 160;
const SHOWN = 4;

/*
 * Everything on a computer's line in one pill, its counts in one row. Under
 * the pointer, on focus or on a press it opens into what they stand for: what
 * goes each way, and what waits and why.
 */
function PipePill({ computer, style, onOpen }: { computer: BandComputer; style: CSSProperties; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  const pressed = useRef(false);
  const later = (next: boolean) => {
    window.clearTimeout(timer.current);
    if (!next && pressed.current) return;
    timer.current = window.setTimeout(() => setOpen(next), next ? OPEN_MS : CLOSE_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const { up, down, waiting, stuck, moving } = computer.flow;
  const stopped = computer.pipe === "paused" ? "pause" : computer.pipe === "offline" ? "offline" : null;
  const checking = computer.pipe === "flow" && moving && !up && !down;
  if (!up && !down && !waiting && !stuck && !stopped && !checking) return null;
  const items = computer.items ?? { needs: [], now: [], next: [] };
  const needs = items.needs.filter((item) => item.way === "stuck" || item.way === "both");
  const groups: Array<{ title: string; rows: QueueItem[] }> = [
    { title: "Needs you", rows: needs },
    { title: "Going to Spectra", rows: items.now.filter((item) => item.way === "up") },
    { title: `Coming to ${computer.key === "this" ? "this computer" : computer.name}`, rows: items.now.filter((item) => item.way === "down") },
    { title: "Looking through", rows: items.now.filter((item) => item.way !== "up" && item.way !== "down") },
    { title: "Waiting", rows: items.next },
  ].filter((group) => group.rows.length);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        pressed.current = false;
        setOpen(false);
      }}
    >
      <PopoverAnchor asChild>
        <button
          type="button"
          className="hub-pipe-pill"
          data-stuck={stuck ? "" : undefined}
          style={style}
          aria-label={`What's on its way for ${computer.name}`}
          aria-expanded={open}
          onPointerEnter={(event) => (event.pointerType === "touch" ? undefined : later(true))}
          onPointerLeave={(event) => (event.pointerType === "touch" ? undefined : later(false))}
          onClick={() => {
            window.clearTimeout(timer.current);
            // A press keeps it open; another lets it go.
            pressed.current = !(open && pressed.current);
            setOpen(pressed.current);
          }}
        >
          {stopped ? <Icon name={stopped} size={13} /> : null}
          {stuck ? (
            <span data-way="stuck">
              <Icon name="problem" size={13} />
              {stuck}
            </span>
          ) : null}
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
          {checking ? (
            <span data-way="check">
              <Icon name="syncing" size={13} animate />
            </span>
          ) : null}
          {waiting ? (
            <span data-way="wait">
              <Icon name="clock" size={12} />
              {waiting}
            </span>
          ) : null}
        </button>
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        sideOffset={8}
        className="hub-pipe-card"
        aria-label={`What's on its way for ${computer.name}`}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onPointerEnter={() => later(true)}
        onPointerLeave={() => later(false)}
      >
        {stopped ? (
          <p className="hub-pipe-card-lede">
            {stopped === "pause" ? "Paused. Nothing moves until you resume." : "Not connected. Changes wait here and go when it's back."}
          </p>
        ) : null}
        {groups.map((group) => (
          <section key={group.title}>
            <h4>{group.title}</h4>
            <ul>
              {group.rows.slice(0, SHOWN).map((item) => (
                <li key={item.id}>
                  <QueueGlyph item={item} size={14} />
                  <span className="hub-pipe-card-name">{item.title}</span>
                  <span className="hub-pipe-card-why">
                    {item.progress ? `${item.progress.synced.toLocaleString()} of ${item.progress.total.toLocaleString()}` : item.reason}
                  </span>
                </li>
              ))}
              {group.rows.length > SHOWN ? <li className="hub-pipe-card-more">and {group.rows.length - SHOWN} more</li> : null}
            </ul>
          </section>
        ))}
        <button type="button" className="hub-link" onClick={onOpen}>
          See in Activity
        </button>
      </PopoverContent>
    </Popover>
  );
}
