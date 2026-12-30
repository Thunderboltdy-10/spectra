"use client";

/**
 * Who else is at work here. Everyone has the same cursor, a person or an AI:
 * the hand (hand/), which goes to what they work on, presses it and writes at
 * the letter they write at. This layer only draws what they hold on the page
 * itself: the words they have selected and the menu they have open.
 *
 * The layer is a sticky zero-height node pinned to the top of the editor's
 * scroll viewport. Every position is worked out here from what a control is,
 * so nothing depends on a peer's window size, scroll or zoom.
 */

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { layerRoot } from "@/components/ui/layer-root";
import { stateIsVisible, TERMINAL_LIFECYCLES, type InteractionState } from "../../collaboration/interaction-model";
import { resolvePlacement, resolveSurfaceFrame, SURFACE_ATTRIBUTE, type SurfaceBox } from "../../collaboration/interaction-geometry";
import { handLook, useHands } from "./hands";
import { placementRequest } from "./placement-request";

/** Presence for an actor whose last frame is older than this is dropped. */
const STALE_AFTER_MS = 20_000;

/** The colour of their own AI, as its cursor has it. */
const OWN_AI = "var(--ai-ink)";

type Held = {
  key: string;
  color: string;
  kind: InteractionState["actor"]["kind"];
  selection: readonly SurfaceBox[];
  menu: { of: NonNullable<InteractionState["menu"]>; box: SurfaceBox } | null;
};

const MENU_ACTS: ReadonlySet<string> = new Set(["menuOpen", "menuNavigate", "menuSelect"]);
/** Only words that are held: once they are deleted, others stand where they were. */
const SPAN_ACTS: ReadonlySet<string> = new Set(["select"]);

/** What someone holds on this page now, if anything. */
function heldBy(state: InteractionState, frame: Parameters<typeof resolvePlacement>[0], ownAccountId?: string): Held | null {
  if (!state.target || TERMINAL_LIFECYCLES.has(state.lifecycle) || Date.now() - state.at > STALE_AFTER_MS) return null;
  const menu = MENU_ACTS.has(state.act.kind) ? state.menu : undefined;
  if (!menu && !SPAN_ACTS.has(state.act.kind)) return null;
  const placement = resolvePlacement(frame, { target: state.target, ...placementRequest(state) });
  if (!placement || placement.offSurface) return null;
  return {
    key: state.actor.clientId,
    color: handLook(state, ownAccountId).color ?? OWN_AI,
    kind: state.actor.kind,
    selection: [
      ...(placement.selection ?? []),
      ...(state.alsoSelected ?? []).flatMap(({ path, span }) => resolvePlacement(frame, { target: { ...state.target!, path }, span })?.selection ?? []),
    ],
    menu: menu ? { of: menu, box: placement.box } : null,
  };
}

export const InteractionLayer = memo(function InteractionLayer({
  states,
  localClientId,
  anchor = "sticky",
  ownAccountId,
}: {
  states: readonly InteractionState[];
  localClientId?: string;
  /**
   * How the layer anchors to its surface.
   *
   * `sticky` (the default) pins it to the top of the scrollport, which is what
   * an editor scrolling inside a pane needs. `static` leaves it at its natural
   * position in the surface, for surfaces that do not scroll under the layer:
   * a transformed canvas, a fixed panel, a pinned stage.
   */
  anchor?: "sticky" | "static";
  /** Whose page this is: their own AI has Spectra's colours, anyone else's wears its owner's. */
  ownAccountId?: string;
}) {
  const anchorRef = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<Held[]>([]);
  // Checked for freshness too, so someone who lost their connection leaves nothing behind.
  const actors = useMemo(() => states.filter((state) => state.actor.clientId !== localClientId && stateIsVisible(state)), [states, localClientId]);
  useHands(anchorRef, actors, ownAccountId);

  const actorsRef = useRef(actors);
  const ownRef = useRef(ownAccountId);
  const measureRef = useRef<() => void>(() => undefined);
  const anyone = actors.length > 0;

  useEffect(() => {
    const layer = anchorRef.current;
    const surface = layer?.closest<HTMLElement>(`[${SURFACE_ATTRIBUTE}]`) ?? layer?.parentElement;
    if (!layer || !surface || !anyone) return;
    let frame = 0;
    let stale: ReturnType<typeof setTimeout> | undefined;
    const measure = () => {
      frame = 0;
      if (document.visibilityState !== "visible") return;
      const at = resolveSurfaceFrame(surface, layer);
      const next = actorsRef.current.map((state) => heldBy(state, at, ownRef.current)).filter((entry): entry is Held => entry !== null);
      setHeld((before) => (same(before, next) ? before : next));
      clearTimeout(stale);
      if (next.length) stale = setTimeout(schedule, STALE_AFTER_MS);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measureRef.current = schedule;
    const resize = new ResizeObserver(schedule);
    resize.observe(surface);
    surface.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    document.addEventListener("visibilitychange", schedule);
    const overlays = new MutationObserver(schedule);
    overlays.observe(layerRoot(), { childList: true });
    schedule();
    return () => {
      measureRef.current = () => undefined;
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(stale);
      resize.disconnect();
      overlays.disconnect();
      surface.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("visibilitychange", schedule);
      setHeld([]);
    };
  }, [anyone]);

  useEffect(() => {
    actorsRef.current = actors;
    ownRef.current = ownAccountId;
    measureRef.current();
  }, [actors, ownAccountId]);

  return (
    <div ref={anchorRef} className="spectra-presence-layer" data-anchor={anchor} aria-hidden="true">
      {held.map((entry) => (
        <div key={entry.key} className="spectra-presence-actor" data-actor-kind={entry.kind} style={{ "--presence-color": entry.color } as React.CSSProperties}>
          {entry.selection.map((box, index) => (
            <div key={index} className="spectra-presence-selection" style={{ left: box.left, top: box.top, width: box.width, height: box.height }} />
          ))}
          {entry.menu ? <MenuMirror menu={entry.menu.of} box={entry.menu.box} /> : null}
        </div>
      ))}
    </div>
  );
});

const near = (left: number, right: number) => Math.abs(left - right) < 0.5;
const sameBox = (left: SurfaceBox, right: SurfaceBox) => near(left.left, right.left) && near(left.top, right.top) && near(left.width, right.width) && near(left.height, right.height);

/** Sub-pixel jitter must not draw again. */
function same(left: readonly Held[], right: readonly Held[]) {
  return (
    left.length === right.length &&
    left.every((entry, index) => {
      const other = right[index]!;
      if (entry.key !== other.key || entry.color !== other.color || entry.selection.length !== other.selection.length) return false;
      if (!entry.selection.every((box, at) => sameBox(box, other.selection[at]!))) return false;
      if (!entry.menu || !other.menu) return entry.menu === other.menu;
      return entry.menu.of.highlighted === other.menu.of.highlighted && entry.menu.of.label === other.menu.of.label && entry.menu.of.options.length === other.menu.of.options.length && sameBox(entry.menu.box, other.menu.box);
    })
  );
}

/** A menu someone else has open, as they see it. It never takes focus or opens the control here. */
function MenuMirror({ menu, box }: { menu: NonNullable<InteractionState["menu"]>; box: SurfaceBox }) {
  return (
    <div className="spectra-presence-menu" style={{ left: box.left, top: box.top + box.height + 6 }}>
      <div className="spectra-presence-menu-head">{menu.label}</div>
      {menu.options.map((option) => (
        <div key={option.value} className="spectra-presence-menu-option" data-highlighted={option.value === menu.highlighted ? "true" : undefined}>
          {option.label}
        </div>
      ))}
    </div>
  );
}
