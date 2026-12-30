"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useWorkUnits } from "../work-units/use-work-units";
import { useIndexedSpaces } from "./library-index";
import { boxWords, EMPTY_BOX, labelsOf, pauseBox, readBox, removeLabel, takeBack, typeInBox } from "./search-box";
import type { SearchNames } from "./understand";

/** This long without a key, and what stands at the end of the box is finished. */
const PAUSE_MS = 900;

/** The spaces and works a search can name. */
export function useSearchNames(on = true): SearchNames {
  const spaces = useIndexedSpaces();
  const units = useWorkUnits(on);
  return useMemo(
    () => ({
      spaces,
      works: (units ?? []).map((unit) => ({ id: unit.workUnitId, name: unit.title, artifactIds: unit.links.map((link) => link.artifactId as string) })),
    }),
    [spaces, units],
  );
}

/** A search box that understands what is typed in it (search-box.ts). */
export function useSearchBox(now: number) {
  const [box, setBox] = useState(EMPTY_BOX);
  const names = useSearchNames();
  // "Yesterday" moves at midnight, not with every tick of the page's clock.
  const today = new Date(now).setHours(0, 0, 0, 0);
  const reading = useMemo(() => ({ now: today, names }), [names, today]);
  const understood = useMemo(() => readBox(box, reading), [box, reading]);
  const labels = useMemo(() => labelsOf(box, understood.parts), [box, understood.parts]);
  const rest = useCallback(() => setBox((current) => pauseBox(current, reading)), [reading]);
  useEffect(() => {
    if (!box.text) return;
    const timer = window.setTimeout(rest, PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [box.text, rest]);
  return {
    /** Everything in the box, as it was typed. */
    all: boxWords(box),
    text: box.text,
    labels,
    understood,
    type: useCallback((next: string) => setBox((current) => typeInBox(current, next, reading)), [reading]),
    rest,
    remove: useCallback((index: number) => setBox((current) => removeLabel(current, index)), []),
    takeBack: useCallback(() => setBox(takeBack), []),
    clear: useCallback(() => setBox(EMPTY_BOX), []),
  };
}
