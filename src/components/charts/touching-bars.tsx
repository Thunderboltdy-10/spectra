"use client";

import { useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { mostOf, stackOf, stopsOf } from "./bar-stack";

/*
 * Use over time, as low bars that touch and run into each other: one colour
 * for each project, or for whatever is told apart, and one quiet colour for
 * the rest. The home of Code and the activity in the profile draw with it.
 */

export type BarSeries = {
  key: string;
  name: string;
  /** Any CSS colour. The eight made for this stand in `projectColor(0…)`. */
  color: string;
  /** All that has no colour of its own. It lies on top of the others. */
  quiet?: boolean;
};

export type Bar = {
  key: string | number;
  /** What it stands for, in the note over it: "Tue 29 Dec". */
  name: string;
  /** The same in short, for the words under the first, the middle and the last one. */
  mark: string;
  /** One amount for each series, in their order. */
  values: readonly number[];
};

const COLORS = 8;
/** Colours that stay apart beside each other, for anyone, on paper and in the dark. */
export const projectColor = (index: number) => `var(--project-${(index % COLORS) + 1})`;

const TALL = 1000;
const IN_NOTE = 6;

export function TouchingBars({ label, series, bars, write, height = 104, keys = true }: {
  /** What is counted, for whoever hears it: "Tokens by project". */
  label: string;
  series: readonly BarSeries[];
  bars: readonly Bar[];
  /** An amount as it is read: "1.2M", "$3.40". */
  write: (amount: number) => string;
  height?: number;
  /** The names and amounts under it. Off where the page has its own. */
  keys?: boolean;
}) {
  const id = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  // From the floor up: what has a colour first, the rest over it.
  const order = useMemo(() => series.map((_, index) => index).sort((a, b) => Number(series[a]!.quiet ?? false) - Number(series[b]!.quiet ?? false)), [series]);
  const most = useMemo(() => mostOf(bars), [bars]);
  const stacks = useMemo(() => bars.map((bar) => stackOf(order.map((index) => bar.values[index] ?? 0), most)), [bars, most, order]);
  const totals = useMemo(() => series.map((_, index) => bars.reduce((sum, bar) => sum + (bar.values[index] ?? 0), 0)), [bars, series]);
  const present = order.filter((index) => totals[index]! > 0);
  const point = at === null ? undefined : bars[at];
  const whole = (bar: Bar) => bar.values.reduce((sum, value) => sum + value, 0);
  const near = (event: PointerEvent) => {
    const box = frame.current!.getBoundingClientRect();
    setAt(Math.min(bars.length - 1, Math.max(0, Math.floor(((event.clientX - box.left) / Math.max(1, box.width)) * bars.length))));
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") setAt(null);
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || !bars.length) return;
    event.preventDefault();
    setAt((now) => Math.min(bars.length - 1, Math.max(0, (now ?? (step > 0 ? -1 : bars.length)) + step)));
  };
  const inside = (bar: Bar) => present.filter((index) => bar.values[index]! > 0).sort((a, b) => bar.values[b]! - bar.values[a]!);
  const said = (bar: Bar) => `${bar.name}: ${inside(bar).map((index) => `${series[index]!.name} ${write(bar.values[index]!)}`).join(", ") || "nothing"}`;
  const middle = Math.floor((bars.length - 1) / 2);
  const color = (index: number) => (only && series[index]!.key !== only ? `color-mix(in oklab, ${series[index]!.color} 16%, var(--bg-primary))` : series[index]!.color);
  const place = at === null ? 0 : (at + 0.5) / Math.max(1, bars.length);
  return (
    <div className="touching-bars">
      <div
        ref={frame}
        className="touching-bars-frame"
        style={{ height }}
        tabIndex={0}
        role="group"
        aria-label={`${label} over time. Left and right move along it.`}
        onPointerMove={near}
        onPointerDown={near}
        onPointerLeave={() => setAt(null)}
        onKeyDown={onKey}
        onBlur={() => setAt(null)}
      >
        <svg viewBox={`0 0 ${Math.max(1, bars.length)} ${TALL}`} preserveAspectRatio="none" aria-hidden data-pointed={point ? "" : undefined}>
          <defs>
            {stacks.map((stack, index) =>
              stack.height ? (
                <linearGradient key={bars[index]!.key} id={`${id}-${index}`} x1="0" y1="1" x2="0" y2="0">
                  {stopsOf(stack).map((stop, step) => <stop key={step} offset={stop.at} style={{ stopColor: color(order[stop.part]!) }} />)}
                </linearGradient>
              ) : null,
            )}
          </defs>
          <g className="touching-bars-all">
            {stacks.map((stack, index) =>
              stack.height ? (
                <rect
                  key={bars[index]!.key}
                  data-at={index === at ? "" : undefined}
                  x={index}
                  y={TALL * (1 - stack.height)}
                  // A hair over the next one, so no light comes through between them.
                  width={index === bars.length - 1 ? 1 : 1.03}
                  height={TALL * stack.height}
                  fill={`url(#${id}-${index})`}
                />
              ) : null,
            )}
          </g>
        </svg>
        {most > 0 ? <span className="touching-bars-most" aria-hidden>{write(most)}</span> : null}
        {point ? (
          <div className="touching-bars-note" data-side={place > 0.6 ? "left" : "right"} style={{ left: `${place * 100}%` }} aria-hidden>
            <strong>{point.name}<b>{write(whole(point))}</b></strong>
            {inside(point).slice(0, IN_NOTE).map((index) => (
              <span key={series[index]!.key} style={{ "--series": series[index]!.color } as CSSProperties}>
                <i />
                <em>{series[index]!.name}</em>
                <b>{write(point.values[index]!)}</b>
              </span>
            ))}
            {inside(point).length > IN_NOTE ? <span className="touching-bars-further">and {inside(point).length - IN_NOTE} more</span> : null}
          </div>
        ) : null}
        <span className="sr-only" role="status">{point ? said(point) : ""}</span>
      </div>
      {bars.length ? (
        <p className="touching-bars-marks" aria-hidden>
          <span>{bars[0]!.mark}</span>
          {bars.length > 2 ? <span>{bars[middle]!.mark}</span> : null}
          {bars.length > 1 ? <span>{bars.at(-1)!.mark}</span> : null}
        </p>
      ) : null}
      {keys && present.length ? (
        <ul className="touching-bars-keys" onPointerLeave={() => setOnly(null)}>
          {present.map((index) => (
            <li key={series[index]!.key} style={{ "--series": series[index]!.color } as CSSProperties} onPointerEnter={() => setOnly(series[index]!.key)}>
              <i aria-hidden />
              <span>{series[index]!.name}</span>
              <b>{write(totals[index]!)}</b>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
