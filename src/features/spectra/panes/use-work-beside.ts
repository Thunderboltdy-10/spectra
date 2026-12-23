"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SpectraArtifact } from "../data/api";
import { presentArtifact } from "../artifacts/presentation";
import { carriedSplitWorkId } from "../components/carried-work";
import { artifactSeed } from "./pane-drop";
import { frontBeside } from "./pane-model";
import { usePanes } from "./pane-store";

/**
 * Keeps the second row of tabs and what a page has open beside it as one: an
 * artifact opened beside gets its tab and comes forward, and one whose tab
 * left (closed, or taken to the main row) closes.
 *
 * `page` names whose tabs these are; `work` is the artifact open beside it.
 */
export function useWorkBeside(page: string, work: SpectraArtifact | null, close: () => void) {
  const hydrated = usePanes((state) => state.hydrated);
  // What was already open here as the page came up returns as it was left, put away or behind a thread.
  const [returning] = useState(carriedSplitWorkId);
  const arrived = useRef(false);
  useLayoutEffect(() => {
    usePanes.getState().hydrate();
    usePanes.getState().setPage(page);
    return () => usePanes.getState().setPage(undefined);
  }, [page]);

  const id = work?._id ?? null;
  const latest = useRef({ work, close });
  latest.current = { work, close };
  useEffect(() => {
    const open = latest.current.work;
    if (!hydrated || !id || !open) return;
    const panes = usePanes.getState();
    const before = frontBeside(panes, page);
    const asLeft = !arrived.current && returning === id;
    arrived.current = true;
    panes.open("side", { ...artifactSeed(id, open.title, presentArtifact(open).glyph), page });
    if (!asLeft) return;
    if (before?.kind === "thread") panes.activate("side", before.id);
    if (panes.sideTucked) panes.tuckSide(true);
  }, [hydrated, id, page, returning]);

  const title = work?.title;
  useEffect(() => {
    if (id && title) usePanes.getState().retitle("artifact", id, title);
  }, [id, title]);

  const held = usePanes((state) => state.side.some((tab) => tab.kind === "artifact" && tab.ref === id && tab.page === page));
  const front = usePanes((state) => frontBeside(state, page)?.kind);
  const wasHeld = useRef<string | null>(null);
  useEffect(() => {
    // Closed or gone full size: opening it again starts over.
    if (held || !id) wasHeld.current = id;
    // Another artifact on its way takes its place; with none, the panel closes.
    else if (id && wasHeld.current === id && front !== "artifact") {
      wasHeld.current = null;
      latest.current.close();
    }
  }, [front, held, id]);
  useEffect(() => {
    if (hydrated && !id && front === "artifact") usePanes.getState().restSide();
  }, [front, hydrated, id]);
}
