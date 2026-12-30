"use client";

import { useEffect } from "react";
import { create } from "zustand";

/*
 * Something open over the page that a message goes on from, before there is a
 * thread to reply in: a schedule's result (docs/product/SCHEDULES.md). The
 * thread is made when the message is sent, and the message is its next words.
 */

export type IslandBeginning = {
  /** What is written meanwhile is kept under this. */
  key: string;
  title: string;
  /** Makes the thread, or null when it couldn't (which it has said). */
  begin: () => Promise<{ threadId: string; title: string } | null>;
};

const useBeginnings = create<{ now: IslandBeginning | null }>()(() => ({ now: null }));

export const useIslandBeginning = () => useBeginnings((state) => state.now);

export function useProvideIslandBeginning(beginning: IslandBeginning | null) {
  useEffect(() => {
    useBeginnings.setState({ now: beginning });
    return () => useBeginnings.setState((state) => (state.now === beginning ? { now: null } : state));
  }, [beginning]);
}
