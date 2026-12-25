"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { PHONE_QUERY } from "./phone-query";

/*
 * Whether Spectra is in someone's hand (SHELL.md, "On a phone"). One answer
 * for the whole app: `html[data-spectra-phone]` for the styles (the `phone:`
 * variant in Tailwind) and `usePhone()` for what is drawn.
 */
const media = () => (typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(PHONE_QUERY) : null);

export const isPhone = () => media()?.matches ?? false;

const listeners = new Set<() => void>();
let query: MediaQueryList | null = null;

function mark() {
  document.documentElement.toggleAttribute("data-spectra-phone", isPhone());
}

function changed() {
  mark();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  if (!query) {
    query = media();
    query?.addEventListener("change", changed);
    mark();
  }
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function usePhone() {
  return useSyncExternalStore(subscribe, isPhone, () => false);
}

/*
 * What fills the screen: a page the bar at the foot leads to, a piece of work
 * or a thread. The last two put the bar away and carry their own way back.
 */
export type PhoneScene = "work" | "thread";

const scenes: PhoneScene[] = [];
const sceneListeners = new Set<() => void>();
const sceneNow = () => scenes.at(-1) ?? null;

function sceneChanged() {
  const root = document.documentElement;
  const scene = sceneNow();
  if (scene) root.dataset.spectraScene = scene;
  else delete root.dataset.spectraScene;
  for (const listener of sceneListeners) listener();
}

/** While `active`, the calling component is what fills the screen. */
export function usePhoneScene(scene: PhoneScene, active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;
    scenes.push(scene);
    sceneChanged();
    return () => {
      scenes.splice(scenes.lastIndexOf(scene), 1);
      sceneChanged();
    };
  }, [active, scene]);
}

export function useScene() {
  return useSyncExternalStore(
    (listener) => {
      sceneListeners.add(listener);
      return () => void sceneListeners.delete(listener);
    },
    sceneNow,
    () => null,
  );
}

const WRITES = "input:not([type=button], [type=checkbox], [type=color], [type=file], [type=radio], [type=range], [type=submit]), textarea, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']";
/** Shorter than any on-screen keyboard, taller than a browser's own bars coming and going. */
const KEYBOARD_MIN = 140;

/**
 * Says when the on-screen keyboard is up, and how much of the page it covers:
 * `html[data-spectra-keyboard]` and `--keyboard-inset`. Some browsers shrink
 * the page for it and some lay it on top; what stands at the foot reads both.
 */
export function useKeyboardInset(active: boolean) {
  useEffect(() => {
    const view = window.visualViewport;
    if (!active || !view) return;
    const root = document.documentElement;
    let frame = 0;
    let tallest = window.innerHeight;
    let width = window.innerWidth;
    const measure = () => {
      frame = 0;
      // Turned on its side, the screen has a new full height.
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = window.innerHeight;
      }
      tallest = Math.max(tallest, window.innerHeight);
      const writing = Boolean(document.activeElement?.matches(WRITES));
      // Zoomed in by hand, the view is smaller without a keyboard.
      const covered = view.scale > 1.05 ? 0 : Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop));
      const up = writing && (covered > KEYBOARD_MIN || tallest - window.innerHeight > KEYBOARD_MIN);
      root.toggleAttribute("data-spectra-keyboard", up);
      if (up && covered) root.style.setProperty("--keyboard-inset", `${covered}px`);
      else root.style.removeProperty("--keyboard-inset");
    };
    const soon = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    measure();
    view.addEventListener("resize", soon);
    view.addEventListener("scroll", soon);
    window.addEventListener("resize", soon);
    document.addEventListener("focusin", soon);
    document.addEventListener("focusout", soon);
    return () => {
      window.cancelAnimationFrame(frame);
      view.removeEventListener("resize", soon);
      view.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
      document.removeEventListener("focusin", soon);
      document.removeEventListener("focusout", soon);
      root.removeAttribute("data-spectra-keyboard");
      root.style.removeProperty("--keyboard-inset");
    };
  }, [active]);
}

/**
 * Safari on an iPhone zooms the whole page in when a small field is pressed
 * and leaves it there. Told not to, it still zooms when pinched.
 */
export function useSteadyZoom(active: boolean) {
  useEffect(() => {
    if (!active || !/iP(hone|ad|od)/.test(navigator.userAgent)) return;
    const viewport = document.querySelector<HTMLMetaElement>("meta[name=viewport]");
    if (viewport && !viewport.content.includes("maximum-scale")) viewport.content += ", maximum-scale=1";
  }, [active]);
}

/*
 * A page's panel has no column to fold into on a phone: its name stands as a
 * tab on the bar instead, in the row the bar keeps for that.
 */
let tabRow: HTMLElement | null = null;
const tabRowListeners = new Set<() => void>();
export function phoneTabRow(node: HTMLElement | null) {
  tabRow = node;
  for (const listener of tabRowListeners) listener();
}
export function usePhoneTabRow() {
  return useSyncExternalStore(
    (listener) => {
      tabRowListeners.add(listener);
      return () => void tabRowListeners.delete(listener);
    },
    () => tabRow,
    () => null,
  );
}

let went = 0;
/** Counts the places the person has been to in this window, for a browser that cannot say. */
export function noteWent() {
  went += 1;
}

/**
 * The way back drawn on the page is the phone's own Back while there is
 * somewhere in Spectra to go back to; opened straight from a link, it is
 * wherever the page says.
 */
export function goBack(otherwise: () => void) {
  const { navigation } = window as { navigation?: { canGoBack?: boolean } };
  if (navigation?.canGoBack ?? went > 1) window.history.back();
  else otherwise();
}

type Watcher = EventTarget & { destroy: () => void };

/**
 * The phone's own Back puts away what is open over the page, as it does in any
 * app. Browsers that cannot say so go back a page instead.
 */
export function useBackCloses(open: boolean, close: () => void) {
  useEffect(() => {
    const CloseWatcher = (window as { CloseWatcher?: new () => Watcher }).CloseWatcher;
    if (!open || !CloseWatcher || !isPhone()) return;
    let watcher: Watcher;
    try {
      watcher = new CloseWatcher();
    } catch {
      return;
    }
    watcher.addEventListener("close", close);
    return () => {
      watcher.removeEventListener("close", close);
      watcher.destroy();
    };
  }, [close, open]);
}

const HOLD_MS = 550;
/** Text being written keeps the phone's own way of choosing words. */
const KEEPS_HOLD = `${WRITES}, .tiptap`;

/**
 * Holding a finger on something opens the menu a right click opens. Android
 * does this by itself; Safari on an iPhone or iPad does not, so it is done
 * for it, wherever something answers.
 */
export function useHoldForMenu() {
  useEffect(() => {
    if (!window.matchMedia?.("(pointer: coarse)").matches) return;
    let timer = 0;
    let from = { x: 0, y: 0 };
    let opened = false;
    const stop = () => window.clearTimeout(timer);
    const down = (event: PointerEvent) => {
      stop();
      opened = false;
      const target = event.target as Element | null;
      if (event.pointerType !== "touch" || !event.isPrimary || !target || target.closest(KEEPS_HOLD)) return;
      from = { x: event.clientX, y: event.clientY };
      timer = window.setTimeout(() => {
        opened = !target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, button: 2, clientX: from.x, clientY: from.y }));
      }, HOLD_MS);
    };
    const move = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) stop();
    };
    const native = (event: MouseEvent) => event.isTrusted && stop();
    // Letting go is not a press on what was held.
    const click = (event: MouseEvent) => {
      if (!opened) return;
      opened = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const listen = { capture: true, passive: true };
    document.addEventListener("pointerdown", down, listen);
    document.addEventListener("pointermove", move, listen);
    document.addEventListener("pointerup", stop, listen);
    document.addEventListener("pointercancel", stop, listen);
    document.addEventListener("contextmenu", native, true);
    document.addEventListener("click", click, true);
    return () => {
      stop();
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", stop, true);
      document.removeEventListener("pointercancel", stop, true);
      document.removeEventListener("contextmenu", native, true);
      document.removeEventListener("click", click, true);
    };
  }, []);
}
