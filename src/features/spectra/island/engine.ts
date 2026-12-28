"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import type { useSpectraRun } from "../ai/use-spectra-run";
import { onSetupScene, setupScene } from "../onboarding/setup-scene";

/*
 * The island is one composer for the whole app, but runs belong to the page
 * that shows them: the chat page streams its own conversation, a workspace
 * its own work. So the page that owns a run engine lends it to the island,
 * and the island host lends a general one as the fallback. The latest page
 * lender wins over the fallback whatever order they mounted in (on a fresh
 * load the host mounts after the page), and the island never needs to know
 * which page it is on.
 */

export type SpectraRunEngine = ReturnType<typeof useSpectraRun>;

export type IslandEngine = {
  engine: SpectraRunEngine;
  /** The thread the page has in focus: the composer replies to it by default. */
  focus?: { threadId: string; title: string } | null;
  /** With no thread open, what is typed goes here: the chat of the work on the page. */
  writesIn?: { threadId: string; title: string } | null;
  /** The page's engine is already bound to the focused thread (the chat page). */
  bindsThread?: boolean;
  /** "New thread": the page lets go of its focused thread. */
  startNewThread?: () => void;
  /** Opens a thread on this page instead of in the Side. */
  openThread?: (runId: string, threadId: string, title: string) => void;
};

type Slot = { id: number; value: IslandEngine; fallback: boolean };

let slots: Slot[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  const leave = onSetupScene(listener);
  return () => {
    listeners.delete(listener);
    leave();
  };
}

/** In Setup a page never lends its own: what is sent stays on the island, wherever it stands. */
const current = () => (setupScene().on ? slots.find((slot) => slot.fallback) : slots.findLast((slot) => !slot.fallback) ?? slots.at(-1))?.value ?? null;

/**
 * Lend this page's run engine to the island while the page is mounted.
 * `fallback` marks the island host's general engine, used only when no page lends one.
 */
export function useProvideIslandEngine(value: IslandEngine | null, { fallback = false }: { fallback?: boolean } = {}) {
  const id = useRef(0);
  useEffect(() => {
    if (!value) {
      // Lent before and taken back (Setup over Home): the island goes back to the next engine.
      if (id.current && slots.some((slot) => slot.id === id.current)) {
        slots = slots.filter((slot) => slot.id !== id.current);
        notify();
      }
      return;
    }
    if (!id.current) id.current = nextId++;
    const slotId = id.current;
    const slot = { id: slotId, value, fallback };
    const index = slots.findIndex((candidate) => candidate.id === slotId);
    if (index >= 0) slots = slots.map((candidate) => (candidate.id === slotId ? slot : candidate));
    else slots = [...slots, slot];
    notify();
  }, [fallback, value]);
  useEffect(
    () => () => {
      const slotId = id.current;
      if (!slotId) return;
      slots = slots.filter((slot) => slot.id !== slotId);
      notify();
    },
    [],
  );
}

/**
 * An answer's words arrive many times a second, and the island shows none of
 * them itself. Two readings that differ only in those words are the same one
 * here; what the engine does is always asked of the engine as it is now.
 */
let quiet: { from: IslandEngine; view: IslandEngine } | null = null;

const sameExcept = (a: object, b: object, skip: (key: string, value: unknown) => boolean) => {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)]))
    if (left[key] !== right[key] && !skip(key, right[key])) return false;
  return true;
};

function sameButWords(a: IslandEngine, b: IslandEngine) {
  if (!sameExcept(a, b, (key) => key === "engine")) return false;
  const before = a.engine.liveExchange;
  const after = b.engine.liveExchange;
  if (before !== after && !(before && after && sameExcept(before, after, (key) => key === "content"))) return false;
  return sameExcept(a.engine, b.engine, (key, value) => key === "liveExchange" || typeof value === "function");
}

function quietView() {
  const value = current();
  if (!value) return (quiet = null);
  if (quiet?.from === value) return quiet.view;
  if (quiet && sameButWords(quiet.from, value)) {
    quiet = { from: value, view: quiet.view };
    return quiet.view;
  }
  const engine = Object.fromEntries(
    Object.entries(value.engine).map(([key, member]) => [
      key,
      typeof member === "function"
        ? (...args: unknown[]) => ((current() ?? value).engine as unknown as Record<string, (...args: unknown[]) => unknown>)[key]?.(...args)
        : member,
    ]),
  ) as unknown as SpectraRunEngine;
  quiet = { from: value, view: { ...value, engine } };
  return quiet.view;
}

/** The run engine without the words of the answer being written: for what acts on runs rather than shows one. */
export function useQuietIslandEngine() {
  return useSyncExternalStore(subscribe, quietView, () => null);
}

/** The answer being written now, when it is one the caller shows; nothing is redrawn for any other. */
export function useIslandExchange(shows: (exchange: NonNullable<SpectraRunEngine["liveExchange"]>) => boolean) {
  const read = () => {
    const exchange = current()?.engine.liveExchange;
    return exchange && shows(exchange) ? exchange : null;
  };
  return useSyncExternalStore(subscribe, read, () => null);
}

/** The run engine the island talks through: the page's, else the host's. */
export function useIslandEngine() {
  return useSyncExternalStore(subscribe, current, () => null);
}
