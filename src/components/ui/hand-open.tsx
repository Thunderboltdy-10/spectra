"use client";

import * as React from "react";
import { flushSync } from "react-dom";

/*
 * Menus, lists and windows opened by Spectra's cursor while someone is at work
 * (docs/design/LIFE.md, "Spectra's cursor"). They are the real ones, in their
 * real place, but the page stays the person's: what the cursor opened takes no
 * focus, catches no press, wheel or key, holds nothing still and dims nothing.
 * It goes see-through under their pointer and where they type, and closes for
 * good the moment they open anything themselves.
 */

/** A window that is loaded as it opens still counts as the cursor's this long after the press. */
const COMES_WITHIN_MS = 1_600;
const UNDER_TYPING_MS = 1_500;

let expected = 0;
let opener: Element | null = null;

type Opened = { close: () => void; opener: Element | null };
const opened = new Set<Opened>();

/** Runs a press of the cursor's: what opens from it is opened by the cursor. */
export function openAsHand(run: () => void, from: Element | null = null): void {
  expected = performance.now() + COMES_WITHIN_MS;
  opener = from;
  run();
}

/** Nothing (more) is to open from the cursor's press. */
export function stopOpeningAsHand(): void {
  expected = 0;
  opener = null;
}

const isExpected = () => expected > 0 && performance.now() < expected;

/** Closes what the cursor has opened. */
export function closeHandOpened(): void {
  for (const entry of [...opened]) entry.close();
}

const OPENED = "[data-hand-open]";
export const HAND_OPENED = OPENED;

/** One of the cursor's windows that is over this point now lets the person see what is under it. */
function seeThrough(x: number, y: number) {
  for (const element of document.querySelectorAll<HTMLElement>(OPENED)) {
    const box = element.getBoundingClientRect();
    const under = x >= box.left - 12 && x <= box.right + 12 && y >= box.top - 12 && y <= box.bottom + 12;
    if (under !== element.hasAttribute("data-hand-under")) element.toggleAttribute("data-hand-under", under);
  }
}

let typingTimer: ReturnType<typeof setTimeout> | undefined;
function onKey(event: KeyboardEvent) {
  if (!event.isTrusted) return;
  const at = document.activeElement;
  const writes = at instanceof HTMLElement && (at.isContentEditable || at.matches("input, textarea"));
  // A key that isn't typing is a shortcut: it may open the very same window.
  if (!writes || event.ctrlKey || event.metaKey) {
    if (!["Shift", "Control", "Alt", "Meta", "Tab"].includes(event.key) && !event.key.startsWith("Arrow") && !event.key.startsWith("Page")) flushSync(closeHandOpened);
    return;
  }
  const range = at.isContentEditable ? window.getSelection() : null;
  const box = range?.rangeCount ? range.getRangeAt(0).getBoundingClientRect() : at.getBoundingClientRect();
  seeThrough(box.left, box.top + box.height / 2);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => {
    for (const element of document.querySelectorAll(OPENED)) element.removeAttribute("data-hand-under");
  }, UNDER_TYPING_MS);
}

function onDown(event: PointerEvent) {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const own = event.button !== 0 || event.target.closest("[aria-haspopup]") || [...opened].some((entry) => entry.opener?.contains(event.target as Element));
  // Closed first, so their own press finds it closed and opens it for them.
  if (own) {
    stopOpeningAsHand();
    flushSync(closeHandOpened);
  }
}
const onMove = (event: PointerEvent) => {
  if (event.isTrusted) seeThrough(event.clientX, event.clientY);
};

function watch(on: boolean) {
  const how = on ? "addEventListener" : "removeEventListener";
  window[how]("pointerdown", onDown as EventListener, true);
  window[how]("pointermove", onMove as EventListener, { capture: true, passive: true } as AddEventListenerOptions);
  window[how]("keydown", onKey as EventListener, true);
}

type RootProps = { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void };

/**
 * The open state of a menu, list or window, and whether the cursor opened it.
 * That is settled as it opens and holds until it has closed.
 */
export function useHandOpen({ open: given, defaultOpen, onOpenChange }: RootProps) {
  const [inner, setInner] = React.useState(defaultOpen ?? false);
  const open = given ?? inner;
  const change = React.useCallback(
    (next: boolean) => {
      if (given === undefined) setInner(next);
      onOpenChange?.(next);
    },
    [given, onOpenChange],
  );
  const [was, setWas] = React.useState({ open: false, byHand: false });
  if (was.open !== open) setWas({ open, byHand: open ? isExpected() : was.byHand });
  const byHand = was.open === open ? was.byHand : open && isExpected();

  const latest = React.useRef(change);
  React.useLayoutEffect(() => {
    latest.current = change;
  });
  React.useLayoutEffect(() => {
    if (!open || !byHand) return;
    const entry: Opened = { close: () => latest.current(false), opener };
    if (!opened.size) watch(true);
    opened.add(entry);
    stopOpeningAsHand();
    return () => {
      opened.delete(entry);
      if (!opened.size) watch(false);
    };
  }, [open, byHand]);

  return { open, onOpenChange: change, byHand };
}

const HandOpenContext = React.createContext(false);
export const HandOpenProvider = HandOpenContext.Provider;
/** Whether the menu, list or window this is part of was opened by the cursor. */
export const useOpenedByHand = () => React.useContext(HandOpenContext);

const hold = (event: Event) => event.preventDefault();

/** What its content is given then, over everything else: seen, and out of the person's way. */
const FOCUS = { onOpenAutoFocus: hold, onCloseAutoFocus: hold };
export const HAND_CONTENT = {
  inert: true,
  "data-hand-open": "",
  ...FOCUS,
  onPointerDownOutside: hold,
  onFocusOutside: hold,
  onInteractOutside: hold,
  onEscapeKeyDown: hold,
};
