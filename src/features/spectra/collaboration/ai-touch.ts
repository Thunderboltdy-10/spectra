"use client";

import { getSpectraMotionSnapshot } from "../motion/motion-level";

/*
 * When a run changes something outside an editor (a Library item, a calendar
 * event, a setting) and that thing is on screen, it gets the same single band
 * pass a work's region gets when Spectra writes it. Nothing off screen moves
 * and the viewport never scrolls: following the run is what moves the page.
 * The band is an overlay laid over the element's box, so the element's own
 * layout is never touched.
 */

const TARGET_SELECTOR = "[data-spectra-ai-target], [data-ai-region], [data-node-row], [data-calendar-item-id]";
const PASS_MS = 1_500;

/** The element on the page that stands for a target id, if there is one. */
export function aiTargetElement(targetId: string) {
  if (typeof document === "undefined" || !targetId) return null;
  return (
    Array.from(document.querySelectorAll<HTMLElement>(TARGET_SELECTOR)).find((element) =>
      [element.dataset.spectraAiTarget, element.dataset.aiRegion, element.dataset.nodeRow, element.dataset.calendarItemId].includes(
        targetId,
      ),
    ) ?? null
  );
}

type Box = { left: number; top: number; right: number; bottom: number };

/**
 * The part of an element a person can actually see: its box cut by every
 * ancestor that clips (a board's canvas, a scrolling pane) and by the window.
 * A board object half off the canvas must not be painted over the workbar or
 * the sidebar beside it.
 */
export function visibleBox(element: HTMLElement): Box | null {
  const rect = element.getBoundingClientRect();
  let box: Box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  const clip = (other: Box) => {
    box = {
      left: Math.max(box.left, other.left),
      top: Math.max(box.top, other.top),
      right: Math.min(box.right, other.right),
      bottom: Math.min(box.bottom, other.bottom),
    };
  };
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.overflowX !== "visible" || style.overflowY !== "visible" || style.contain.includes("paint")) {
      const bounds = parent.getBoundingClientRect();
      clip({ left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom });
    }
    if (style.position === "fixed") break;
  }
  clip({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
  return box.right - box.left > 1 && box.bottom - box.top > 1 ? box : null;
}

/** One band pass over the target when it is on screen; nothing otherwise. */
export function touchOnScreen(targetId: string) {
  const element = aiTargetElement(targetId);
  const box = element ? visibleBox(element) : null;
  if (!box || getSpectraMotionSnapshot().disabled) return;
  const rect = { left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top };
  const band = document.createElement("div");
  band.className = "spectra-ai-touch";
  band.setAttribute("aria-hidden", "true");
  Object.assign(band.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });
  band.appendChild(document.createElement("i"));
  document.body.appendChild(band);
  window.setTimeout(() => band.remove(), PASS_MS);
}
