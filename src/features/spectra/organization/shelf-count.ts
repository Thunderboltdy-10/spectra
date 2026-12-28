"use client";

import { useEffect } from "react";
import { create } from "zustand";

/*
 * How many things a shelf shows, said by the shelf that shows them and read by
 * the bar at the page's foot. A place's own count won't do there: it also
 * counts the threads and tasks the shelf leaves to other pages.
 */

type Shown = { placeId: string; count: number; more: boolean };
const useShown = create<{ shown: Shown | null }>()(() => ({ shown: null }));

/** `count` undefined while the shelf is still reading. */
export function useSayShelfCount(placeId: string, count: number | undefined, more: boolean) {
  useEffect(() => {
    if (count !== undefined) useShown.setState({ shown: { placeId, count, more } });
  }, [count, more, placeId]);
  useEffect(() => () => useShown.setState(({ shown }) => (shown?.placeId === placeId ? { shown: null } : { shown })), [placeId]);
}

export const useShelfCount = (placeId: string | null | undefined) => useShown(({ shown }) => (shown && shown.placeId === placeId ? shown : null));
