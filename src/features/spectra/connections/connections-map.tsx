"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { useSpectraPreferences } from "../settings/preference-store";
import { SYNC_STATES } from "../sync/states";
import type { Ability } from "../connectors/cloud-links";
import { openConnectSheet } from "./connect-sheet-store";
import { curveTo, freePlace, mapSides, pathOf, pointOn, prismOptics, settlePlaces, tuckOf, type Curve, type Face, type LineState, type MapNode, type Place, type Spot } from "./model";
import { AbilityChip, GlyphTile } from "./parts";

/*
 * The map (03, "The map"): the prism in the middle and a column on either
 * side of it, computers on the left and accounts on the right, each joined to
 * the prism by a line whose look is its state. The page lays the columns out,
 * so nodes never sit on each other; lines are drawn from where they landed.
 *
 * Any node can be picked up and put somewhere else on the map; its line
 * follows it live. Where it was put is kept with the account, so the map looks
 * the same on every computer. One that would now cover another goes home.
 *
 * At rest nothing here is drawn again: the dot of a syncing line moves by
 * transform alone, and a drag writes to the one node and its one line.
 */

const ORIGIN: Place = { x: 0, y: 0 };
/** How far the pointer goes before a press becomes a drag, so a click still opens the node. */
const PICK_UP = 5;

type Slot = { key: string; node?: MapNode; empty?: Face };
type Laid = { w: number; h: number; centre: { x: number; y: number; reach: number }; spots: Record<string, Spot> };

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

/** Where an element sits in the map as laid out, whatever is moving it for show. */
function boxIn(root: HTMLElement, element: HTMLElement) {
  let left = 0;
  let top = 0;
  for (let at: HTMLElement | null = element; at && at !== root; at = at.offsetParent as HTMLElement | null) {
    left += at.offsetLeft;
    top += at.offsetTop;
  }
  return { left, top, width: element.offsetWidth, height: element.offsetHeight };
}

function readLayout(root: HTMLElement, prism: HTMLElement): Laid {
  const middle = boxIn(root, prism);
  const spots: Laid["spots"] = {};
  for (const element of root.querySelectorAll<HTMLElement>(".cx-node")) {
    const mark = element.querySelector<HTMLElement>(".cx-node-anchor");
    if (!mark) continue;
    const at = boxIn(root, mark);
    spots[element.dataset.cxNode ?? `empty:${element.dataset.cxEmpty}`] = { ...boxIn(root, element), markX: at.left + at.width / 2, markY: at.top + at.height / 2, reach: at.width / 2 };
  }
  return { w: root.clientWidth, h: root.clientHeight, centre: { x: middle.left + middle.width / 2, y: middle.top + middle.height / 2, reach: middle.width / 2 - 8 }, spots };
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
  const [laid, setLaid] = useState<Laid | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [holding, setHolding] = useState<string | null>(null);
  const { preferences, update } = useSpectraPreferences();
  // Only places kept since the map became two columns: an offset from an older layout means nothing now.
  const kept = useMemo(
    () => Object.fromEntries(Object.entries(preferences.integrations.mapPlaces).filter(([, place]) => place.beside)),
    [preferences.integrations.mapPlaces],
  );
  const places = useMemo(() => (laid ? settlePlaces(laid.spots, kept, { w: laid.w, h: laid.h }) : {}), [laid, kept]);
  const moved = nodes.some((node) => places[node.id]);

  const sides = useMemo(() => {
    const { left, right } = mapSides(nodes);
    const column = (face: Face, list: MapNode[]): Slot[] => (list.length ? list.map((node) => ({ key: node.id, node })) : [{ key: `empty:${face}`, empty: face }]);
    return { left: column("left", left), right: column("right", right) };
  }, [nodes]);
  const standing = [...sides.left, ...sides.right].map((slot) => slot.key).join("|");

  useLayoutEffect(() => {
    const root = stage.current;
    const centre = prism.current;
    if (!root || !centre) return;
    let last = "";
    const measure = () => {
      const next = readLayout(root, centre);
      const now = JSON.stringify(next);
      if (now === last) return;
      last = now;
      setLaid(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const element of root.querySelectorAll(".cx-node")) observer.observe(element);
    return () => observer.disconnect();
  }, [standing]);

  const curves = useMemo(
    () =>
      laid
        ? nodes.flatMap((node) => {
            const spot = laid.spots[node.id];
            return spot ? [{ id: node.id, line: node.line, tint: node.tint, curve: curveTo(spot, places[node.id] ?? ORIGIN, laid.centre) }] : [];
          })
        : [],
    [laid, nodes, places],
  );

  /** Moves a node in the hand: the element and its line, nothing else. */
  const hold = (id: string, place: Place) => {
    const root = stage.current;
    const spot = laid?.spots[id];
    if (!root || !spot || !laid) return;
    if (holding !== id) setHolding(id);
    const element = root.querySelector<HTMLElement>(`[data-cx-node="${CSS.escape(id)}"]`);
    element?.style.setProperty("--cx-dx", `${place.x}px`);
    element?.style.setProperty("--cx-dy", `${place.y}px`);
    const d = pathOf(curveTo(spot, place, laid.centre));
    for (const path of root.querySelectorAll(`.cx-line[data-id="${CSS.escape(id)}"] path`)) path.setAttribute("d", d);
  };
  const putDown = (id: string, at: Place) => {
    setHolding(null);
    if (!laid) return;
    const place = freePlace(id, at, laid.spots, places, { w: laid.w, h: laid.h }) ?? places[id] ?? ORIGIN;
    hold(id, place);
    setHolding(null);
    // What went home stays home: only the places in use are kept.
    update("integrations", { mapPlaces: Object.fromEntries(Object.entries({ ...places, [id]: place }).filter(([, each]) => each.x || each.y).map(([key, each]) => [key, { x: Math.round(each.x), y: Math.round(each.y), beside: true as const }])) });
  };

  const column = (face: Face) => (
    <div className="cx-side" data-face={face}>
      {sides[face].map((slot, index) => {
        const tuck = tuckOf(index, sides[face].length);
        return slot.node ? (
          <Node
            key={slot.key}
            node={slot.node}
            face={face}
            order={index}
            tuck={tuck}
            held={holding === slot.node.id}
            place={places[slot.node.id] ?? ORIGIN}
            stage={stage}
            onHold={(place) => hold(slot.node!.id, place)}
            onPutDown={(place) => putDown(slot.node!.id, place)}
            onFocus={setFocus}
            onSwitchOn={onSwitchOn}
          />
        ) : slot.empty === "left" ? (
          <EmptyNode key={slot.key} empty="left" order={index} label="Connect a computer" detail="Sync folders with Spectra for desktop" href="/connections/computers?connect=1" />
        ) : (
          <EmptyNode key={slot.key} empty="right" order={index} label="Add a connection" detail="Google, Microsoft or Notion" onClick={() => openConnectSheet({})} />
        );
      })}
    </div>
  );

  return (
    <div ref={stage} className="cx-map" data-holding={holding ? "" : undefined} data-focus={(holding ?? focus) ?? undefined} data-spectra-section="map">
      {laid ? (
        <svg className="cx-lines" width={laid.w} height={laid.h} viewBox={`0 0 ${laid.w || 1} ${laid.h || 1}`} aria-hidden>
          {curves.map(({ id, line, tint, curve }, index) => {
            const look = STROKE[line];
            const d = pathOf(curve);
            return (
              <g key={id} className="cx-line" data-line={line} data-id={id} data-lit={focus === id || undefined} style={{ "--cx-tint": tint, "--cx-delay": `${index * 60}ms` } as CSSProperties}>
                <path d={d} className="cx-line-glow" />
                <path d={d} className="cx-line-path" data-dashed={look.dash ? "" : undefined} pathLength={100} strokeDasharray={look.dash} strokeWidth={look.width} strokeOpacity={look.opacity} />
              </g>
            );
          })}
        </svg>
      ) : null}

      {holding
        ? null
        : curves.map(({ id, line, tint, curve }) =>
            line === "syncing" ? (
              <Rider key={`dot:${id}`} curve={curve} tint={tint} />
            ) : line === "waiting" || line === "no-access" || line === "paused" ? (
              <LineMark key={`mark:${id}`} id={id} line={line} tint={tint} at={pointOn(curve, 0.5)} lit={focus === id} />
            ) : null,
          )}

      {column("left")}
      <div className="cx-centre">
        <div ref={prism} className="cx-prism" data-optics={prismOptics(nodes)} data-prism-host>
          <PrismLoader size={84} optics={prismOptics(nodes)} label="Spectra" interactive />
        </div>
      </div>
      {column("right")}

      {moved && !holding ? (
        <div className="cx-map-reset">
          <Button variant="ghost" size="sm" onClick={() => update("integrations", { mapPlaces: {} })}>
            <Icon name="undo" size={14} />
            Put everything back
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function LineMark({ id, line, tint, at, lit }: { id: string; line: "waiting" | "no-access" | "paused"; tint: string; at: Place; lit: boolean }) {
  return (
    <span className="cx-line-mark" data-line={line} data-id={id} data-lit={lit || undefined} style={{ left: at.x, top: at.y, "--cx-tint": tint } as CSSProperties} aria-hidden>
      <Icon name={SYNC_STATES[line].glyph ?? "clock"} size={11} />
    </span>
  );
}

/** The dot on a line that is syncing. Its way is worked out once and then moved by the compositor, so it costs the page nothing. */
function Rider({ curve, tint }: { curve: Curve; tint: string }) {
  const dot = useRef<HTMLSpanElement>(null);
  const way = pathOf(curve);
  useEffect(() => {
    const element = dot.current;
    if (!element?.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // From the node into the prism.
    const steps = Array.from({ length: 25 }, (_, index) => {
      const { x, y } = pointOn(curve, 1 - index / 24);
      return { transform: `translate(${x}px, ${y}px)`, opacity: index === 0 || index === 24 ? 0 : 1 };
    });
    const ride = element.animate(steps, { duration: 2200, iterations: Infinity });
    return () => ride.cancel();
    // `way` stands for the curve.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [way]);
  return <span ref={dot} className="cx-line-dot" style={{ "--cx-tint": tint } as CSSProperties} aria-hidden />;
}

function Node({
  node,
  face,
  order,
  tuck,
  held,
  place,
  stage,
  onHold,
  onPutDown,
  onFocus,
  onSwitchOn,
}: {
  node: MapNode;
  face: Face;
  order: number;
  tuck: number;
  held: boolean;
  place: Place;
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
  const nudged = useRef<Place | null>(null);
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
    // Put down: nothing stays lit or focused once the pointer goes.
    if (self.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    if (!self.current?.matches(":hover")) onFocus(null);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!event.altKey) return;
    const step = event.shiftKey ? 48 : 16;
    const by: Record<string, Place> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const move = by[event.key];
    if (!move) return;
    event.preventDefault();
    const from = nudged.current ?? place;
    const next = { x: from.x + move.x, y: from.y + move.y };
    nudged.current = next;
    onHold(next);
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      nudged.current = null;
      onPutDown(next);
    }, 600);
  };

  return (
    <div
      ref={self}
      className="cx-node"
      data-cx-node={node.id}
      data-face={face}
      data-line={node.line}
      data-held={held || undefined}
      data-moved={place.x || place.y ? "" : undefined}
      style={{ "--cx-tuck": `${tuck}px`, animationDelay: `${Math.min(order, 6) * 60}ms`, "--cx-tint": node.tint, "--cx-dx": `${place.x}px`, "--cx-dy": `${place.y}px` } as CSSProperties}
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
      // Only a keyboard's focus lights it: a press focuses the card too, and a
      // node put down by the pointer must not keep the others dimmed.
      onFocus={(event) => {
        if ((event.target as Element).matches(":focus-visible")) onFocus(node.id);
      }}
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

function EmptyNode({
  label,
  detail,
  href,
  onClick,
  empty,
  order,
}: {
  label: string;
  detail: string;
  href?: string;
  onClick?: () => void;
  empty: Face;
  order: number;
}) {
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
    <div className="cx-node cx-node--empty" data-cx-empty={empty} data-face={empty} style={{ animationDelay: `${Math.min(order, 6) * 60}ms` }}>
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
