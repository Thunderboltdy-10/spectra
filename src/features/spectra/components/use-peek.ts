"use client";

import { useEffect, useRef, useState, type FocusEvent, type PointerEvent } from "react";

/*
 * What a card holds, beside it while the pointer rests there: a folder's
 * contents, a work's artifacts and ways on. The pointer can cross onto the
 * list; leaving both, Escape, a scroll or a press elsewhere puts it away.
 */

const REST_MS = 380;
/** Long enough to cross the gap from the card onto its list. */
const LEAVE_MS = 300;
const GAP = 10;

export type PeekPlace = { top: number; maxWidth: number } & ({ left: number } | { right: number });

export function usePeek<Card extends HTMLElement>({ off = false, room, height }: { /** Nothing to show, or the card is busy with something else. */ off?: boolean; /** The width the list wants, taken from the roomier side. */ room: number; height: number }) {
  const card = useRef<Card>(null);
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<PeekPlace | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const close = () => {
    window.clearTimeout(timer.current);
    setAt(null);
  };

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!at) return;
    const outside = (event: Event) => {
      if (list.current?.contains(event.target as Node)) return;
      window.clearTimeout(timer.current);
      setAt(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setAt(null);
      if (list.current?.contains(document.activeElement)) (card.current?.matches("button, a") ? card.current : card.current?.querySelector("button"))?.focus();
    };
    window.addEventListener("scroll", outside, true);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape);
    };
  }, [at]);

  const stay = () => window.clearTimeout(timer.current);
  const leave = () => {
    stay();
    timer.current = window.setTimeout(() => {
      // Keyboard focus inside the list keeps it open until it leaves.
      if (!list.current?.contains(document.activeElement)) setAt(null);
    }, LEAVE_MS);
  };
  const show = () => {
    const box = card.current?.getBoundingClientRect();
    if (!box) return;
    const after = window.innerWidth - box.right - 2 * GAP;
    const before = box.left - 2 * GAP;
    setAt({
      ...(after >= room || after >= before ? { left: box.right + GAP, maxWidth: after } : { right: window.innerWidth - box.left + GAP, maxWidth: before }),
      top: Math.max(GAP, Math.min(box.top, window.innerHeight - height - 2 * GAP)),
    });
  };
  // The page moved under a pointer that didn't: it rests on nothing until it moves.
  const still = useRef(false);
  const rest = (event: PointerEvent) => {
    if (off || event.pointerType !== "mouse" || event.buttons) return;
    still.current = event.type === "pointerenter" && event.movementX === 0 && event.movementY === 0;
    if (still.current) return;
    stay();
    timer.current = window.setTimeout(show, REST_MS);
  };
  /** Asked for with a press: at once, and the keyboard goes onto it. */
  const open = () => {
    stay();
    show();
    window.requestAnimationFrame(() => list.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }));
  };

  return {
    card,
    at: off ? null : at,
    close,
    open,
    /** On what the pointer rests on. */
    restProps: {
      onPointerEnter: rest,
      onPointerMove: (event: PointerEvent) => {
        if (still.current && (event.movementX || event.movementY)) rest(event);
      },
      onPointerLeave: leave,
      // Pressed before it opened: they are on their way, so it stays shut until they come back.
      onPointerDown: () => window.clearTimeout(timer.current),
    },
    /** On the list itself, drawn into the page's body. */
    listProps: {
      ref: list,
      style: at ?? undefined,
      onPointerEnter: stay,
      onPointerLeave: leave,
      // Drawn elsewhere but still the card's child to React: a press here must not pick the card up to drag it.
      onPointerDown: (event: PointerEvent) => event.stopPropagation(),
      onContextMenu: (event: React.MouseEvent) => event.stopPropagation(),
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) leave();
      },
    },
  };
}
