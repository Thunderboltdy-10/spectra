"use client";

import { useEffect, useRef } from "react";

/*
 * How long a card over the island stays by itself, and where it goes
 * (ISLAND.md, "Cards that leave by themselves"). It is only put away: what it
 * says or asks waits on its tab, past the edge the tab is past, or on Spectra's
 * icon while the island is folded. How it is seen going: card-light.ts.
 */

export const CARD_STAYS = ["5", "10", "15", "30", "60", "stay", "never"] as const;
export type CardStay = (typeof CARD_STAYS)[number];

/** How long a card stays, or null when nothing but the person puts it away. */
export const stayMs = (stay: CardStay) => (stay === "stay" ? null : stay === "never" ? 0 : Number(stay) * 1_000);

const LOOK_MS = 250;
/** Once let go of, it stays at least this long. */
const LEAST_MS = 3_000;

/** Someone is with it: the keyboard is in it, or something is written or picked in it. */
export function cardInUse(card: HTMLElement | null) {
  if (!card) return false;
  if (card.contains(document.activeElement) || card.querySelector("[aria-checked='true'], [aria-pressed='true']")) return true;
  return [...card.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("textarea, input:not([type]), input[type=text], [contenteditable='true']")].some((field) => Boolean((field.value ?? field.textContent ?? "").trim()));
}

/**
 * Counts while the card is up and nobody is with it, and calls `onOver` at the
 * end. The count stands still under the pointer, with the keyboard in the card
 * or words in it, and while the window is not looked at.
 */
export function useCardLife(key: string | null, ms: number | null, held: () => boolean, onOver: () => void) {
  const latest = useRef({ held, onOver });
  latest.current = { held, onOver };
  useEffect(() => {
    if (!key || ms === null) return;
    let left = ms;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const passed = now - last;
      last = now;
      if (latest.current.held()) left = Math.max(left, Math.min(ms, LEAST_MS));
      else if (document.visibilityState !== "hidden") left -= Math.min(passed, LOOK_MS * 4);
      if (left > 0) return;
      window.clearInterval(timer);
      latest.current.onOver();
    }, LOOK_MS);
    return () => window.clearInterval(timer);
  }, [key, ms]);
}

export type Home = { kind: "tab" | "edge" | "icon"; element: HTMLElement; box: { x: number; y: number; width: number; height: number } };

/** Where a thread's card goes back to: its tab when it can be seen, the side of the rail it is past, or the icon. */
export function homeOf(dock: HTMLElement | null, tab: HTMLElement | null | undefined): Home | null {
  const icon = dock?.querySelector<HTMLElement>(".island-seal:not([data-open])");
  const iconBox = icon?.getBoundingClientRect();
  if (icon && iconBox?.width) return { kind: "icon", element: icon, box: iconBox };
  const rail = dock?.querySelector<HTMLElement>(".island-rail[data-raised] .island-rail-scroller");
  const row = rail?.getBoundingClientRect();
  if (rail && row?.width) {
    const box = tab?.getBoundingClientRect();
    const middle = box ? box.x + box.width / 2 : 0;
    if (box?.width && middle > row.left && middle < row.right - (rail.hasAttribute("data-overflow-end") ? 24 : 0)) return { kind: "tab", element: tab!, box };
    const before = Boolean(box?.width && middle <= row.left);
    return { kind: "edge", element: rail, box: { x: before ? row.left : row.right - 26, y: row.top, width: 26, height: row.height } };
  }
  const bar = dock?.querySelector<HTMLElement>("[data-island-bar]");
  const own = bar?.getBoundingClientRect();
  // Put down below the screen's edge: that is where it goes.
  return bar && own ? { kind: "edge", element: bar, box: { x: own.x + own.width / 2 - 30, y: Math.min(own.y, window.innerHeight), width: 60, height: 20 } } : null;
}

/** The place a card went to lights once. */
export function receive({ element, kind, box }: Home, after: number) {
  window.setTimeout(() => {
    if (!element.isConnected) return;
    if (kind === "edge") element.style.setProperty("--received-at", box.x > element.getBoundingClientRect().x + 40 ? "calc(100% - 26px)" : "0%");
    element.dataset.received = kind;
    window.setTimeout(() => {
      if (element.dataset.received === kind) delete element.dataset.received;
    }, 620);
  }, after);
}
