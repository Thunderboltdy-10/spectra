"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { useSpectraPreferences } from "../settings/preference-store";
import { SYNC_STATES } from "../sync/states";
import type { Ability } from "../connectors/cloud-links";
import { openConnectSheet } from "./connect-sheet-store";
import { prismOptics, type LineState, type MapNode } from "./model";
import { AbilityChip, GlyphTile } from "./parts";

/*
 * The map (03, "The map"): the prism in the middle, computers on the left,
 * accounts on the right and the School below, each joined to the prism by a
 * line whose look is its state. Lines are measured from the laid-out nodes,
 * so they follow the page at any width; they draw in once, from the prism
 * out, and a hovered node lifts its own line while the rest dim.
 *
 * Any node can be picked up and put somewhere else on the map; its line
 * follows it live, from whichever side faces the prism. Where it was put is
 * kept with the account, so the map looks the same on every computer.
 */

type Place = { x: number; y: number };
const ORIGIN: Place = { x: 0, y: 0 };
/** How far the pointer goes before a press becomes a drag, so a click still opens the node. */
const PICK_UP = 5;

type Line = { id: string; d: string; mid: { x: number; y: number }; line: LineState; tint: string };

const STROKE: Record<LineState, { dash?: string; width: number; opacity: number }> = {
  synced: { width: 2, opacity: 0.75 },
  syncing: { width: 2, opacity: 0.9 },
  waiting: { dash: "2 7", width: 2, opacity: 0.55 },
  "needs-you": { width: 2, opacity: 0.85 },
  paused: { dash: "0.1 7", width: 2.6, opacity: 0.6 },
  // Broken: two halves with a gap where the unlinked mark sits.
  "no-access": { dash: "42 16 42", width: 2, opacity: 0.6 },
  unused: { dash: "6 6", width: 1.5, opacity: 0.4 },
};

type Point = readonly [number, number];

/** The curve's point at t = ½, where a waiting clock or a broken line's gap sits. */
function halfway(a: Point, b: Point, c: Point, d: Point) {
  return { x: (a[0] + 3 * b[0] + 3 * c[0] + d[0]) / 8, y: (a[1] + 3 * b[1] + 3 * c[1] + d[1]) / 8 };
}

export function ConnectionsMap({
  nodes,
  onSwitchOn,
}: {
  nodes: MapNode[];
  onSwitchOn: (node: MapNode, ability: Ability) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const prism = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [focus, setFocus] = useState<string | null>(null);
  const { preferences, update } = useSpectraPreferences();
  const kept = preferences.integrations.mapPlaces;
  // The node in hand moves locally every frame; it is kept with the account when it is put down.
  const [held, setHeld] = useState<{ id: string; place: Place } | null>(null);
  // How far an unmoved node steps down so it never sits under one that was put somewhere (a new account, "Add a connection").
  const [avoid, setAvoid] = useState<Record<string, number>>({});
  const avoidRef = useRef(avoid);
  avoidRef.current = avoid;
  const placeOf = (id: string): Place => (held?.id === id ? held.place : kept[id] ?? ORIGIN);
  const moved = nodes.some((node) => {
    const place = kept[node.id];
    return place && (place.x || place.y);
  });
  const putDown = (id: string, place: Place) => {
    setHeld(null);
    update("integrations", { mapPlaces: { ...kept, [id]: { x: Math.round(place.x), y: Math.round(place.y) } } });
  };
  const left = nodes.filter((node) => node.side === "left");
  const right = nodes.filter((node) => node.side === "right");
  const bottom = nodes.filter((node) => node.side === "bottom");
  const places = nodes.map((node) => `${node.id}:${placeOf(node.id).x},${placeOf(node.id).y}`).join("|");
  const shape = `${nodes.map((node) => `${node.id}:${node.line}:${node.tint}`).join("|")}#${places}#${Object.entries(avoid).join("|")}`;

  useLayoutEffect(() => {
    const root = stage.current;
    const centre = prism.current;
    if (!root || !centre) return;
    const measure = () => {
      const box = root.getBoundingClientRect();
      const p = centre.getBoundingClientRect();
      const cx = p.left + p.width / 2 - box.left;
      const cy = p.top + p.height / 2 - box.top;
      const reach = p.width / 2 - 4;
      const next: Line[] = [];
      for (const node of nodes) {
        const element = root.querySelector<HTMLElement>(`[data-cx-node="${CSS.escape(node.id)}"] .cx-node-anchor`);
        if (!element) continue;
        const r = element.getBoundingClientRect();
        let d: string;
        let mid: Line["mid"];
        // The line leaves from whichever side of the node faces the prism, wherever it was put.
        const nx = r.left + r.width / 2 - box.left;
        const ny = r.top + r.height / 2 - box.top;
        const below = ny - cy > p.height / 2 && Math.abs(ny - cy) > Math.abs(nx - cx) * 0.7;
        const above = cy - ny > p.height / 2 && Math.abs(ny - cy) > Math.abs(nx - cx) * 0.7;
        if (below || above) {
          const x = nx;
          const y = below ? r.top - box.top : r.bottom - box.top;
          const edge = below ? cy + reach : cy - reach;
          const m = (y + edge) / 2;
          d = `M ${x} ${y} C ${x} ${m}, ${cx} ${m}, ${cx} ${edge}`;
          mid = halfway([x, y], [x, m], [cx, m], [cx, edge]);
        } else {
          const fromLeft = nx < cx;
          const x = fromLeft ? r.right - box.left : r.left - box.left;
          const y = r.top + r.height / 2 - box.top;
          const end = fromLeft ? cx - reach : cx + reach;
          const bend = (end - x) * 0.55;
          d = `M ${x} ${y} C ${x + bend} ${y}, ${end - bend * 0.6} ${cy}, ${end} ${cy}`;
          mid = halfway([x, y], [x + bend, y], [end - bend * 0.6, cy], [end, cy]);
        }
        next.push({ id: node.id, d, mid, line: node.line, tint: node.tint });
      }
      setSize({ w: box.width, h: box.height });
      setLines(next);
      if (!held) clearOverlaps(root);
    };
    // Unmoved nodes, in reading order, step down below any moved node they would sit under.
    const clearOverlaps = (root: HTMLElement) => {
      const all = [...root.querySelectorAll<HTMLElement>(".cx-node")].map((element) => {
        const key = element.dataset.cxNode ?? `empty:${element.dataset.side}`;
        const r = element.getBoundingClientRect();
        // Where the node sits untranslated, then where its translate is headed: a node mid-glide
        // must not be read at its in-between place, or the step-down chases itself forever.
        const [nowX = 0, nowY = nowX] = getComputedStyle(element).translate.split(" ").map((part) => parseFloat(part) || 0);
        const toX = parseFloat(element.style.getPropertyValue("--cx-dx")) || 0;
        const moved = element.dataset.moved !== undefined;
        const toY = moved ? parseFloat(element.style.getPropertyValue("--cx-dy")) || 0 : 0;
        const dx = toX - nowX;
        const dy = toY - nowY;
        return { key, moved, left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy };
      });
      const placed = all.filter((entry) => entry.moved).map((entry) => ({ ...entry }));
      const nextAvoid: Record<string, number> = {};
      for (const entry of all.filter((item) => !item.moved)) {
        let shift = 0;
        for (let round = 0; round < 6; round += 1) {
          const hit = placed.find((other) => other.left < entry.right && entry.left < other.right && other.top < entry.bottom + shift && entry.top + shift < other.bottom);
          if (!hit) break;
          shift = hit.bottom + 12 - entry.top;
        }
        if (shift > 0) nextAvoid[entry.key] = Math.round(shift);
        placed.push({ ...entry, top: entry.top + shift, bottom: entry.bottom + shift });
      }
      const same = Object.keys(nextAvoid).length === Object.keys(avoidRef.current).length && Object.entries(nextAvoid).every(([key, value]) => avoidRef.current[key] === value);
      if (!same) setAvoid(nextAvoid);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    // A node gliding to a new place (put back, moved by keys) is measured again once it lands.
    const landed = (event: TransitionEvent) => {
      if (event.propertyName === "translate") measure();
    };
    root.addEventListener("transitionend", landed);
    return () => {
      observer.disconnect();
      root.removeEventListener("transitionend", landed);
    };
    // `shape` stands for the nodes: measured again only when one is added, removed or changes state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);

  return (
    <div ref={stage} className="cx-map" data-holding={held ? "" : undefined} data-focus={(held?.id ?? focus) ?? undefined} data-has-bottom={bottom.length ? "" : undefined} data-spectra-section="map">
      <svg className="cx-lines" width={size.w} height={size.h} viewBox={`0 0 ${size.w || 1} ${size.h || 1}`} aria-hidden>
        <defs>
          {lines.map((line, index) => (
            <mask key={line.id} id={`cx-reveal-${index}`} maskUnits="userSpaceOnUse" x="0" y="0" width={size.w} height={size.h}>
              {/* Drawn from the prism out: the reveal runs along the path backwards. */}
              <path d={line.d} className="cx-reveal" pathLength={100} style={{ "--cx-delay": `${index * 90}ms` } as CSSProperties} />
            </mask>
          ))}
        </defs>
        {lines.map((line, index) => {
          const look = STROKE[line.line];
          return (
            <g key={line.id} className="cx-line" data-line={line.line} data-id={line.id} data-lit={focus === line.id || undefined} mask={`url(#cx-reveal-${index})`} style={{ "--cx-tint": line.tint } as CSSProperties}>
              <path d={line.d} className="cx-line-glow" />
              <path
                d={line.d}
                className="cx-line-path"
                pathLength={100}
                strokeDasharray={look.dash}
                strokeWidth={look.width}
                strokeOpacity={look.opacity}
              />
              {line.line === "syncing" ? (
                <circle r="3.5" className="cx-line-dot">
                  <animateMotion dur="2.2s" repeatCount="indefinite" path={line.d} keyPoints="1;0" keyTimes="0;1" calcMode="linear" />
                </circle>
              ) : null}
            </g>
          );
        })}
      </svg>

      {lines
        .filter((line) => line.line === "waiting" || line.line === "no-access" || line.line === "paused")
        .map((line) => (
          <span
            key={`mark:${line.id}`}
            className="cx-line-mark"
            data-line={line.line}
            data-id={line.id}
            data-lit={focus === line.id || undefined}
            style={{ left: line.mid.x, top: line.mid.y, "--cx-tint": line.tint } as CSSProperties}
            aria-hidden
          >
            <Icon name={SYNC_STATES[line.line as keyof typeof SYNC_STATES].glyph ?? "clock"} size={11} />
          </span>
        ))}

      <div className="cx-column" data-side="left">
        {left.map((node) => (
          <Node key={node.id} node={node} held={held?.id === node.id} place={placeOf(node.id)} avoid={avoid[node.id] ?? 0} stage={stage} onHold={(place) => setHeld({ id: node.id, place })} onPutDown={(place) => putDown(node.id, place)} onFocus={setFocus} onSwitchOn={onSwitchOn} />
        ))}
        {!left.length ? (
          <EmptyNode label="Connect a computer" detail="Sync folders with Spectra for desktop" href="/connections/computers?connect=1" side="left" avoid={avoid["empty:left"] ?? 0} />
        ) : null}
      </div>

      <div className="cx-centre">
        <div ref={prism} className="cx-prism" data-optics={prismOptics(nodes)} data-prism-host>
          <PrismLoader size={84} optics={prismOptics(nodes)} label="Spectra" interactive />
        </div>
      </div>

      <div className="cx-column" data-side="right">
        {right.map((node) => (
          <Node key={node.id} node={node} held={held?.id === node.id} place={placeOf(node.id)} avoid={avoid[node.id] ?? 0} stage={stage} onHold={(place) => setHeld({ id: node.id, place })} onPutDown={(place) => putDown(node.id, place)} onFocus={setFocus} onSwitchOn={onSwitchOn} />
        ))}
        <EmptyNode label="Add a connection" detail="Google, Microsoft or Notion" onClick={() => openConnectSheet({})} side="right" avoid={avoid["empty:right"] ?? 0} />
      </div>

      {moved && !held ? (
        <div className="cx-map-reset">
          <Button variant="ghost" size="sm" onClick={() => update("integrations", { mapPlaces: {} })}>
            <Icon name="undo" size={14} />
            Put everything back
          </Button>
        </div>
      ) : null}

      {bottom.length ? (
        <div className="cx-column" data-side="bottom">
          {bottom.map((node) => (
            <Node key={node.id} node={node} held={held?.id === node.id} place={placeOf(node.id)} avoid={avoid[node.id] ?? 0} stage={stage} onHold={(place) => setHeld({ id: node.id, place })} onPutDown={(place) => putDown(node.id, place)} onFocus={setFocus} onSwitchOn={onSwitchOn} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Node({
  node,
  held,
  place,
  avoid,
  stage,
  onHold,
  onPutDown,
  onFocus,
  onSwitchOn,
}: {
  node: MapNode;
  held: boolean;
  place: Place;
  avoid: number;
  stage: React.RefObject<HTMLDivElement | null>;
  onHold: (place: Place) => void;
  onPutDown: (place: Place) => void;
  onFocus: (id: string | null) => void;
  onSwitchOn: (node: MapNode, ability: Ability) => void;
}) {
  const self = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; from: Place; bounds: { minX: number; maxX: number; minY: number; maxY: number }; lifted: boolean; last: Place } | null>(null);
  const swallowClick = useRef(false);
  // Nudges by key move at once and are kept once they stop, not on every press.
  const settle = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(settle.current), []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest(".cx-node-chips")) return;
    const root = stage.current?.getBoundingClientRect();
    const me = self.current?.getBoundingClientRect();
    if (!root || !me) return;
    // The node stays on the map: it can go as far as the map's edges, no further.
    press.current = {
      x: event.clientX,
      y: event.clientY,
      from: place,
      bounds: { minX: place.x - (me.left - root.left), maxX: place.x + (root.right - me.right), minY: place.y - (me.top - root.top), maxY: place.y + (root.bottom - me.bottom) },
      lifted: false,
      last: place,
    };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p) return;
    const dx = event.clientX - p.x;
    const dy = event.clientY - p.y;
    if (!p.lifted) {
      if (Math.hypot(dx, dy) < PICK_UP) return;
      p.lifted = true;
      self.current?.setPointerCapture(event.pointerId);
    }
    const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
    p.last = { x: clamp(p.from.x + dx, p.bounds.minX, p.bounds.maxX), y: clamp(p.from.y + dy, p.bounds.minY, p.bounds.maxY) };
    onHold(p.last);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    if (!p?.lifted) return;
    self.current?.releasePointerCapture(event.pointerId);
    // The click that ends a drag is not a click on the node.
    swallowClick.current = true;
    onPutDown(p.last);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!event.altKey) return;
    const step = event.shiftKey ? 48 : 16;
    const by: Record<string, Place> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const move = by[event.key];
    if (!move) return;
    event.preventDefault();
    const next = { x: place.x + move.x, y: place.y + move.y };
    onHold(next);
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => onPutDown(next), 600);
  };

  return (
    <div
      ref={self}
      className="cx-node"
      data-cx-node={node.id}
      data-side={node.side}
      data-line={node.line}
      data-held={held || undefined}
      data-moved={place.x || place.y ? "" : undefined}
      style={{ "--cx-tint": node.tint, "--cx-dx": `${place.x}px`, "--cx-dy": `${place.y + avoid}px` } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        if (press.current?.lifted) onPutDown(press.current.last);
        press.current = null;
      }}
      onClickCapture={(event) => {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      onDragStart={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
      onPointerEnter={() => onFocus(node.id)}
      onPointerLeave={() => onFocus(null)}
      onFocus={() => onFocus(node.id)}
      onBlur={() => onFocus(null)}
    >
      <Tooltip label={node.sentence} className="cx-node-hover">
        <Link href={node.href} className="cx-node-card">
          <span className="cx-node-anchor">
            <GlyphTile glyph={node.glyph} tint={node.tint} size={40} />
            {node.line === "needs-you" || node.line === "no-access" ? <span className="cx-node-dot" data-line={node.line} aria-hidden /> : null}
          </span>
          <span className="cx-node-text">
            <span className="cx-node-name">{node.name}</span>
            {node.detail ? <span className="cx-node-detail">{node.detail}</span> : null}
          </span>
          <span className="sr-only">{node.sentence}</span>
        </Link>
      </Tooltip>
      {node.chips.length ? (
        <div className="cx-node-chips">
          {node.chips.map((chip) => (
            <AbilityChip
              key={chip.ability}
              ability={chip.ability}
              state={chip.state}
              provider={node.provider}
              onSwitchOn={() => onSwitchOn(node, chip.ability)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function EmptyNode({ label, detail, href, onClick, side, avoid }: { label: string; detail: string; href?: string; onClick?: () => void; side: "left" | "right"; avoid: number }) {
  const inner = (
    <>
      <span className="cx-node-anchor">
        <span className="cx-tile cx-tile--empty" aria-hidden>
          <Icon name="add" size={18} />
        </span>
      </span>
      <span className="cx-node-text">
        <span className="cx-node-name">{label}</span>
        <span className="cx-node-detail">{detail}</span>
      </span>
    </>
  );
  return (
    <div className="cx-node cx-node--empty" data-side={side} style={avoid ? ({ "--cx-dy": `${avoid}px` } as CSSProperties) : undefined}>
      {href ? (
        <Link href={href} className="cx-node-card">
          {inner}
        </Link>
      ) : (
        <button type="button" className="cx-node-card" onClick={onClick} data-spectra-target="connections.connect">
          {inner}
        </button>
      )}
    </div>
  );
}
