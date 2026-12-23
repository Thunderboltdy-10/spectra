"use client";

import { useRef } from "react";

/*
 * A box drawn over the empty part of a shelf or a list, the way a desktop
 * does it: everything it touches goes in the tray when the hand lets go.
 */

const START = 6;
const EDGE = 44;
const HELD = "button, a, input, textarea, select, [contenteditable='true'], [role='row'], [role='toolbar'], [data-shelf-select], [data-shelf-drag], [data-peek]";

type Box = { left: number; top: number; right: number; bottom: number };

/** `within`: the ids a box touches, in client pixels, and how to find each on the page. */
export function usePickBox({ scroller, within, find, onPick }: { scroller: (event: React.PointerEvent<HTMLElement>) => HTMLElement | null; within: (box: Box) => string[]; find: (id: string) => Element | null; onPick: (ids: string[]) => void }) {
  const live = useRef({ within, find, onPick });
  live.current = { within, find, onPick };
  return (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || event.pointerType === "touch" || (event.target as HTMLElement).closest(HELD)) return;
    const area = scroller(event);
    if (!area) return;
    const bounds = area.getBoundingClientRect();
    // A press on the scroll bar is not on the page.
    if (event.clientX > bounds.left + area.clientWidth || event.clientY > bounds.top + area.clientHeight) return;
    const start = { x: event.clientX + area.scrollLeft, y: event.clientY + area.scrollTop };
    let hand = { x: event.clientX, y: event.clientY };
    let drawn: HTMLElement | null = null;
    let touched: string[] = [];
    let frame = 0;

    const draw = () => {
      if (!drawn) return;
      const from = { x: start.x - area.scrollLeft, y: start.y - area.scrollTop };
      const box = { left: Math.min(from.x, hand.x), top: Math.min(from.y, hand.y), right: Math.max(from.x, hand.x), bottom: Math.max(from.y, hand.y) };
      const top = Math.max(box.top, bounds.top);
      const bottom = Math.min(box.bottom, bounds.bottom);
      Object.assign(drawn.style, { left: `${box.left}px`, top: `${top}px`, width: `${box.right - box.left}px`, height: `${Math.max(0, bottom - top)}px` });
      const next = live.current.within(box);
      const kept = new Set(next);
      for (const id of touched) if (!kept.has(id)) live.current.find(id)?.removeAttribute("data-in-box");
      for (const id of next) live.current.find(id)?.setAttribute("data-in-box", "");
      touched = next;
    };
    const roll = () => {
      const past = hand.y > bounds.bottom - EDGE ? hand.y - (bounds.bottom - EDGE) : hand.y < bounds.top + EDGE ? hand.y - (bounds.top + EDGE) : 0;
      if (past) {
        area.scrollTop += Math.sign(past) * Math.min(18, Math.ceil(Math.abs(past) / 3));
        draw();
      }
      frame = drawn ? requestAnimationFrame(roll) : 0;
    };
    const move = (moved: PointerEvent) => {
      hand = { x: moved.clientX, y: moved.clientY };
      if (!drawn) {
        if (Math.hypot(hand.x - (start.x - area.scrollLeft), hand.y - (start.y - area.scrollTop)) < START) return;
        drawn = document.createElement("div");
        drawn.className = "pick-box";
        drawn.setAttribute("aria-hidden", "true");
        document.body.append(drawn);
        window.getSelection()?.removeAllRanges();
        document.documentElement.style.userSelect = "none";
        frame = requestAnimationFrame(roll);
      }
      moved.preventDefault();
      draw();
    };
    const end = (keep: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
      cancelAnimationFrame(frame);
      if (!drawn) return;
      drawn.remove();
      drawn = null;
      document.documentElement.style.userSelect = "";
      for (const id of touched) live.current.find(id)?.removeAttribute("data-in-box");
      if (keep && touched.length) live.current.onPick(touched);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const escape = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || !drawn) return;
      key.preventDefault();
      key.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
  };
}

export const boxTouches = (box: Box, element: Element) => {
  const at = element.getBoundingClientRect();
  return at.width > 0 && at.left < box.right && at.right > box.left && at.top < box.bottom && at.bottom > box.top;
};
