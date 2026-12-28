"use client";

import { useEffect } from "react";
import { useFocusGuards } from "@radix-ui/react-focus-guards";

/*
 * Menus, popovers and dialogs put a focus guard at the very start of the page
 * while they are open. Something new before everything else makes the browser
 * work out the style of the whole app again, so each one opened and closed
 * slowly. The guards are put there once and stay. With nothing open they are
 * out of the Tab order, so the first Tab still reaches the page.
 */
const LAYER = "[data-radix-focus-guard], [data-radix-popper-content-wrapper], [role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']";

export function KeptFocusGuards() {
  useFocusGuards();
  useEffect(() => {
    const guards = Array.from(document.querySelectorAll<HTMLElement>("body > [data-radix-focus-guard]"));
    let inLayer: boolean | null = null;
    const set = (next: boolean) => {
      if (inLayer === next) return;
      inLayer = next;
      for (const guard of guards) guard.tabIndex = next ? 0 : -1;
    };
    const onFocusIn = (event: FocusEvent) => set(event.target instanceof Element && Boolean(event.target.closest(LAYER)));
    set(false);
    document.addEventListener("focusin", onFocusIn, true);
    return () => document.removeEventListener("focusin", onFocusIn, true);
  }, []);
  return null;
}
