"use client";

import * as React from "react";

/** Pulled this far, or flicked this fast (px per ms), the sheet goes. */
const AWAY_PX = 120;
const FLICK = 0.45;
const LEAVE_MS = 200;

/** What scrolls between where the finger landed and the sheet, if anything does. */
function scrollerAt(from: EventTarget | null, sheet: HTMLElement) {
  for (let node = from as HTMLElement | null; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
    if (node === sheet) return null;
  }
  return null;
}

/**
 * A sheet that follows the finger. It is pulled from anywhere: a list inside
 * scrolls first, and once it is at its top the sheet itself comes down. A
 * mouse takes it by its grip.
 */
export function useSheetDrag(onAway: () => void) {
  const away = React.useRef(onAway);
  away.current = onAway;
  return React.useCallback((sheet: HTMLElement | null) => {
    if (!sheet) return;
    let start: { x: number; y: number; scroller: HTMLElement | null } | null = null;
    let pulling = false;
    let last = { y: 0, at: 0, speed: 0 };

    const follow = (y: number, now: number) => {
      const by = Math.max(0, y);
      if (now > last.at) last = { y: by, at: now, speed: (by - last.y) / (now - last.at) };
      sheet.style.translate = `0 ${by}px`;
    };
    const take = (x: number, y: number, target: EventTarget | null, now: number) => {
      start = { x, y, scroller: scrollerAt(target, sheet) };
      pulling = false;
      last = { y: 0, at: now, speed: 0 };
    };
    const letGo = () => {
      if (!start) return;
      start = null;
      if (!pulling) return;
      pulling = false;
      delete sheet.dataset.pulled;
      const gone = last.speed > FLICK || last.y > Math.min(AWAY_PX, sheet.offsetHeight / 3);
      if (!gone) return void (sheet.style.translate = "");
      sheet.dataset.pulledAway = "";
      sheet.style.translate = "0 100%";
      const wait = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : LEAVE_MS;
      window.setTimeout(() => away.current(), wait);
      // One that has a reason to stay, such as words not saved yet, comes back up.
      window.setTimeout(() => {
        if (!sheet.isConnected || sheet.dataset.state === "closed") return;
        delete sheet.dataset.pulledAway;
        sheet.style.translate = "";
      }, wait + 120);
    };
    /** Whether the sheet moves with this; before it does, what is under the finger has first call. */
    const pull = (x: number, y: number, now: number) => {
      if (!start) return false;
      const dx = x - start.x;
      const dy = y - start.y;
      if (!pulling) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return false;
        if (dy <= 0 || Math.abs(dx) > dy || (start.scroller && start.scroller.scrollTop > 0)) {
          start = null;
          return false;
        }
        pulling = true;
        sheet.dataset.pulled = "";
      }
      follow(dy, now);
      return true;
    };

    const onTouchStart = (event: TouchEvent) => {
      const at = event.touches[0];
      // Writing, sliding and dragging inside keep their own gestures.
      if (event.touches.length > 1 || (event.target as Element).closest("input, textarea, select, [contenteditable='true'], [draggable='true'], [data-sheet-hold], [role='slider']")) return void (start = null);
      take(at.clientX, at.clientY, event.target, event.timeStamp);
    };
    const onTouchMove = (event: TouchEvent) => {
      const at = event.touches[0];
      if (pull(at.clientX, at.clientY, event.timeStamp) && event.cancelable) event.preventDefault();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" || !(event.target as Element).closest("[data-sheet-grip]")) return;
      take(event.clientX, event.clientY, null, event.timeStamp);
      const move = (next: PointerEvent) => void pull(next.clientX, next.clientY, next.timeStamp);
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        letGo();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    };

    sheet.addEventListener("touchstart", onTouchStart, { passive: true });
    sheet.addEventListener("touchmove", onTouchMove, { passive: false });
    sheet.addEventListener("touchend", letGo);
    sheet.addEventListener("touchcancel", letGo);
    sheet.addEventListener("pointerdown", onPointerDown);
    return () => {
      sheet.removeEventListener("touchstart", onTouchStart);
      sheet.removeEventListener("touchmove", onTouchMove);
      sheet.removeEventListener("touchend", letGo);
      sheet.removeEventListener("touchcancel", letGo);
      sheet.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);
}
