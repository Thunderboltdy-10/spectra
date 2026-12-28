"use client";

import { useLayoutEffect } from "react";

/*
 * Something true of the page as a whole, said on `<html>` for the styles that
 * need it. An `html:has(…)` rule asks the same question, but the browser then
 * asks it again after every change anywhere on the page.
 */

const marks = new Map<string, number>();

/** `html[data-<name>]` for as long as anyone who asked is on screen. */
export function useRootMark(name: string, on = true) {
  useLayoutEffect(() => {
    if (!on) return;
    const attribute = `data-${name}`;
    marks.set(name, (marks.get(name) ?? 0) + 1);
    document.documentElement.toggleAttribute(attribute, true);
    return () => {
      const left = (marks.get(name) ?? 1) - 1;
      marks.set(name, left);
      if (!left) document.documentElement.removeAttribute(attribute);
    };
  }, [name, on]);
}

/** Sets only what differs: a write to `<html>` has every rule that reads it looked at again. */
export function markRoot(values: Record<string, string>) {
  const { dataset } = document.documentElement;
  for (const [name, value] of Object.entries(values)) if (dataset[name] !== value) dataset[name] = value;
}
