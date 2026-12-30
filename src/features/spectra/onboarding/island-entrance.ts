"use client";

import { getSpectraMotionSnapshot } from "../motion/motion-level";
import { setSetupScene } from "./setup-scene";

/*
 * The island's first entrance (ISLAND.md, "The first time"). Spectra's prism
 * comes down to the middle of the screen's foot and is the island's icon from
 * then on. The icon opens the way it always does when a hand comes near: a
 * pointer is told to it, and everything seen is the island's own. Then it
 * folds again. Nothing is drawn on top. Reduced motion: the icon is simply there.
 */

const DOWN_MS = 900;
/** Landed, before it opens, and open, before it folds. */
const LANDED_MS = 260;
const OPEN_MS = 2_200;

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** The island's icon where it rests, or null when it doesn't come. */
async function sealStands(signal: AbortSignal) {
  const until = Date.now() + 8_000;
  while (!signal.aborted && Date.now() < until) {
    const box = document.querySelector(".island-seal")?.getBoundingClientRect();
    if (box?.width && box.bottom <= window.innerHeight) return box;
    await wait(60);
  }
  return null;
}

const pointerAt = (x: number, y: number) => window.dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, pointerType: "mouse", bubbles: true }));

/** Opens the island as a pointer that came near does, and folds it again as one that left. A real hand that moves meanwhile has it from there. */
export async function openAsOnHover(signal: AbortSignal) {
  const box = await sealStands(signal);
  if (!box || signal.aborted) return;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  let theirs = false;
  const moved = (event: PointerEvent) => void (theirs ||= event.isTrusted);
  window.addEventListener("pointermove", moved);
  try {
    // It has to be seen leaving first, or the icon thinks the pointer never went away.
    pointerAt(at.x, 0);
    pointerAt(at.x, at.y);
    await wait(OPEN_MS);
    if (!theirs) pointerAt(at.x, 0);
  } finally {
    window.removeEventListener("pointermove", moved);
  }
}

/** Brings the island out and leaves it folded into its icon. `prism` is the one on the screen: it is what comes down. */
export async function islandEnters(prism: HTMLElement | null, signal: AbortSignal) {
  const motion = getSpectraMotionSnapshot();
  if (motion.reduced || motion.disabled || typeof prism?.animate !== "function") {
    setSetupScene({ island: true, wake: "icon", held: false });
    return;
  }
  const mark = document.documentElement;
  mark.dataset.islandEntrance = "wait";
  setSetupScene({ island: true, wake: "icon", held: true });
  try {
    const seal = await sealStands(signal);
    if (!seal || signal.aborted) return;
    const from = prism.getBoundingClientRect();
    // The stage's prism has room round its body (live-prism.tsx); the icon's drawing fills its box more.
    const scale = (seal.width * 1.25) / from.width;
    const to = { x: seal.x + seal.width / 2 - (from.x + from.width / 2), y: seal.y + seal.height / 2 - (from.y + from.height / 2) };
    await prism.animate([{ transform: "none" }, { transform: `translate(${to.x}px, ${to.y}px) scale(${scale})` }], { duration: DOWN_MS, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "forwards" }).finished.catch(() => undefined);
  } finally {
    delete mark.dataset.islandEntrance;
    prism.style.opacity = "0";
    if (!signal.aborted) setSetupScene({ held: false });
  }
  await wait(LANDED_MS);
  if (!signal.aborted) await openAsOnHover(signal);
}
