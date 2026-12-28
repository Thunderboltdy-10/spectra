"use client";

import { useCallback, useEffect, useRef } from "react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { artifactSeed, threadSeed } from "../panes/pane-drop";
import { usePanes } from "../panes/pane-store";
import { readSharedWorkbenchSession, writeSharedWorkbenchSession, type WorkbenchNode } from "../workbench";
import { useWorkUnitActions } from "./use-work-units";
import type { WorkUnitRead } from "./work-unit-model";

/** Long enough that arranging something is one save, short enough to survive closing the window soon after. */
const SETTLES_MS = 1_500;

/** How the tiles stand, as one line of text to put back later. */
export const layoutOnScreen = () => {
  const { openPanes } = readSharedWorkbenchSession(window.localStorage);
  return openPanes ? JSON.stringify(openPanes) : "";
};

/** The next tiles are laid out like this, when they are the same ones. */
export function layTilesOut(layout: WorkbenchNode | string | null) {
  if (!layout) return;
  try {
    const openPanes = typeof layout === "string" ? (JSON.parse(layout) as WorkbenchNode) : layout;
    writeSharedWorkbenchSession(window.localStorage, { ...readSharedWorkbenchSession(window.localStorage), openPanes });
  } catch {
    // Without it the tiles lay themselves out.
  }
}

/** Remembers how a work was left: what is open and where, the thread and the tabs beside it. Returns what to call when tiles move. */
export function useKeepArrangement(unitId: string | undefined, open: readonly string[], thread: { id: string; title: string } | null | undefined) {
  const { keepArrangement } = useWorkUnitActions();
  const side = usePanes((state) => state.side);
  const latest = useRef({ open, thread, side });
  useEffect(() => void (latest.current = { open, thread, side }));
  const front = useRef<string | undefined>(undefined);
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void } | null>(null);
  /** Saves what is waiting now: the person is going somewhere else. */
  const flush = useCallback(() => {
    if (!pending.current) return;
    clearTimeout(pending.current.timer);
    pending.current.save();
    pending.current = null;
  }, []);
  const touch = useCallback(() => {
    const id = front.current;
    if (!id) return;
    const now = latest.current;
    const layout = now.open.length > 1 ? layoutOnScreen() : "";
    const save = () =>
      keepArrangement(id, {
        open: now.open.map((each) => each as Id<"spectraArtifacts">),
        ...(layout ? { layout } : {}),
        ...(now.thread ? { thread: { id: now.thread.id, title: now.thread.title } } : {}),
        side: now.side.flatMap((tab) => (tab.kind === "thread" || tab.kind === "artifact" ? [{ kind: tab.kind, ref: tab.ref, title: tab.title }] : [])),
      });
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { save, timer: setTimeout(flush, SETTLES_MS) };
  }, [flush, keepArrangement]);
  const signature = JSON.stringify([open, thread?.id, side.map((tab) => tab.id)]);
  const seen = useRef("");
  useEffect(() => {
    // Opening one is not arranging it: only what changes while it is in front is kept.
    const arrived = front.current !== unitId;
    if (arrived) flush();
    front.current = unitId;
    if (!arrived && seen.current !== signature) touch();
    seen.current = signature;
  }, [flush, signature, touch, unitId]);
  useEffect(() => flush, [flush]);
  return touch;
}

/** The tabs that stood beside it, each back once. Of threads, only its own chat: that is where it is talked about. */
export function restoreSide(side: NonNullable<NonNullable<WorkUnitRead["arrangement"]>["side"]>, chatId?: string) {
  const panes = usePanes.getState();
  for (const { kind, ref, title } of side) {
    if (kind === "thread" && ref !== chatId) continue;
    if (panes.side.some((tab) => tab.kind === kind && tab.ref === ref)) continue;
    if (kind === "thread") panes.open("side", threadSeed(ref, title));
    else if (kind === "artifact") panes.open("side", artifactSeed(ref, title));
  }
}
