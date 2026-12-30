"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { PrismLoader, type PrismOptics } from "@/components/spectra-prism-optic";
import type { PrismStatus } from "../life/prism";

/*
 * The island folded into Spectra's mark (the "icon" rest). It stands alone at
 * the bottom of the screen, says with its own body what Spectra is doing, and
 * feels the pointer coming: inside NEAR, or on the bottom strip it stands on
 * out to SIDE either way, the bar unrolls out of it and the mark
 * rolls to the left, to the place it has on the bar. Nothing invisible covers
 * the page for that; the distance is measured as the pointer moves.
 */

/** How close the pointer comes before the island opens, from the mark's middle. */
const NEAR = 92;
/** The pointer has to mean it: passing by on the way elsewhere opens nothing. */
const DWELL_MS = 110;
/** Beside the mark it opens too: a band along the bottom of the screen, as wide as the bar. */
const SIDE = 280;
/** Opened this way, how far from the bar the pointer goes before it folds again. */
const KEEP = 64;

// Finished work is told by the unread count and the notice, not by a dot that
// lingers on the folded mark until the island is opened and then vanishes.
const OPTICS: Partial<Record<PrismStatus, PrismOptics>> = { working: "working", needs: "waiting", problem: "failed" };

const apart = (event: PointerEvent, box: DOMRect) =>
  Math.hypot(Math.max(box.left - event.clientX, 0, event.clientX - box.right), Math.max(box.top - event.clientY, 0, event.clientY - box.bottom));

function within(seat: Element | null | undefined, at: { clientX: number; clientY: number } | null) {
  const box = seat?.getBoundingClientRect();
  if (!box || !at) return false;
  const dx = at.clientX - (box.x + box.width / 2);
  // Near the mark, or anywhere on the strip it stands on, out to either side.
  return Math.hypot(dx, at.clientY - (box.y + box.height / 2)) <= NEAR || (Math.abs(dx) <= SIDE && at.clientY >= box.top - 8);
}

/** The pointer is still over what the island was a moment ago. */
const overIsland = (event: PointerEvent) =>
  Boolean((document.elementFromPoint(event.clientX, event.clientY) as Element | null)?.closest("[data-island]"));

/** How many threads have something new, on Spectra's mark. */
export function IslandUnread({ count }: { count: number }) {
  return count ? (
    <span className="island-unread" aria-label={`${count} unread`} role="status">
      {count > 9 ? "9+" : count}
    </span>
  ) : null;
}

export function IslandSeal({
  sealRef,
  open,
  status,
  unread,
  waiting = 0,
  givesBack = false,
  busy,
  barOf,
  onOpen,
  onAway,
  heldAtStart = false,
}: {
  sealRef: RefObject<HTMLButtonElement | null>;
  open: boolean;
  status: PrismStatus | null;
  /** Threads with something new to read. */
  unread: number;
  /** Questions put aside: the mark says so. */
  waiting?: number;
  /** One of them has no tab to wait on, so a press gives it back rather than opening the field. */
  givesBack?: boolean;
  /** Something stands over the page (a dialog, a menu): the mark waits. */
  busy: () => boolean;
  /** The bar it unrolls into. */
  barOf: () => HTMLElement | null | undefined;
  onOpen: (how: "near" | "press") => void;
  /** The pointer that opened it left again without touching the bar. */
  onAway: () => void;
  /** Folded under the pointer (the rest was just chosen there): it waits for that pointer to go first. */
  heldAtStart?: boolean;
}) {
  const [turns, setTurns] = useState(0);
  const before = useRef(open);
  // Closed under a pointer that is still there (Escape), it waits for that pointer to leave first.
  const armed = useRef(!heldAtStart);
  const pointer = useRef<{ clientX: number; clientY: number } | null>(null);
  const heldRef = useRef(heldAtStart);
  const latest = useRef({ busy, barOf, onOpen, onAway });
  latest.current = { busy, barOf, onOpen, onAway };

  useEffect(() => {
    if (before.current === open) return;
    before.current = open;
    if (open) return; // Opening, the mark only shrinks into the bar: a turn on the way reads as a blink.
    armed.current = !within(sealRef.current?.parentElement, pointer.current);
    setTurns((count) => count + 1);
  }, [open, sealRef]);

  // Where the mark sits on the bar, so it rolls there rather than fading where it stood.
  const [travel, setTravel] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (!open) return;
    const seal = sealRef.current?.parentElement?.getBoundingClientRect();
    const mark = latest.current.barOf()?.querySelector("[data-agent-switch]")?.getBoundingClientRect();
    if (seal && mark?.width) setTravel({ x: mark.x + mark.width / 2 - (seal.x + seal.width / 2), y: mark.y + mark.height / 2 - (seal.y + seal.height / 2) });
  }, [open, sealRef]);

  useEffect(() => {
    let dwell = 0;
    let leaving = false;
    const stop = () => {
      window.clearTimeout(dwell);
      dwell = 0;
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      pointer.current = { clientX: event.clientX, clientY: event.clientY };
      if (open) {
        const bar = latest.current.barOf()?.getBoundingClientRect();
        const away = Boolean(bar && apart(event, bar) > KEEP);
        if (away && !leaving) latest.current.onAway();
        leaving = away;
        return;
      }
      // Waiting for a pointer to go means going past where it would open, or anywhere off the island.
      if (!within(sealRef.current?.parentElement, event) && !(heldRef.current && overIsland(event))) {
        armed.current = true;
        heldRef.current = false;
        stop();
      } else if (armed.current && !dwell && !event.buttons && !latest.current.busy()) {
        dwell = window.setTimeout(() => {
          dwell = 0;
          latest.current.onOpen("near");
        }, DWELL_MS);
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", stop, { passive: true });
    return () => {
      stop();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", stop);
    };
  }, [open, sealRef]);

  return (
    <div className="island-seal-seat" style={{ "--seal-x": `${travel.x}px`, "--seal-y": `${travel.y}px` } as React.CSSProperties}>
      <button
        ref={sealRef}
        type="button"
        className="island-seal"
        data-open={open || undefined}
        data-state={status ?? undefined}
        data-island-home={open ? undefined : ""}
        aria-label={waiting ? `${waiting} question${waiting === 1 ? "" : "s"} waiting. ${givesBack ? `Show ${waiting === 1 ? "it" : "them"}` : "Open the island"}` : status === "needs" ? "Open the island. Spectra has a question" : status === "working" ? "Open the island. Spectra is working" : "Open the island"}
        aria-keyshortcuts="Control+J"
        inert={open}
        onClick={() => onOpen("press")}
      >
        <PrismLoader size={46} optics={(status && OPTICS[status]) || "dormant"} interactive turnOnHover={false} turns={turns} />
        {waiting ? (
          <span aria-hidden data-seal-waiting className="island-unread">
            ?
          </span>
        ) : (
          <IslandUnread count={unread} />
        )}
      </button>
    </div>
  );
}
