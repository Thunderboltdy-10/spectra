import { useSyncExternalStore } from "react";
import type { PassportApp } from "../../../../shared/passport/prompts";

/*
 * How the app stands while Setup has it (08): over the whole window with the
 * app's page away, or beside the page it is about, and whether the island is
 * out yet. The shell and the island read it; only Setup writes it.
 */

export type SetupScene = {
  /** Setup has the app: what is sent is practice, and no thread leaves the island. */
  on: boolean;
  /** It speaks over the whole window, on Spectra's own background. */
  stage: boolean;
  /** The page is there, behind the stage or beside the thread. */
  page: boolean;
  /** The island has come out. */
  island: boolean;
  /** How the island rests while the stage is up, before the person has said. */
  wake: "prism" | "icon" | "edge" | null;
  /** The island is shown, not used: a pointer near it opens nothing. */
  held: boolean;
  /** Home shows what a morning looks like: when it is ready, or null for its own. */
  morning: string | null;
  /** What of the Library is on screen, whatever they had open in it: its top, or the works. */
  library: "top" | "works" | null;
  /** The Add sheet is being shown: nothing it picks is really added. */
  rehearsal: boolean;
  /** Their Passport shows how to bring in what this AI knows, or how to open Spectra from it. */
  passport: { app: PassportApp; part: "bring" | "open" } | null;
};

const AWAY: SetupScene = { on: false, stage: false, page: true, island: true, wake: null, held: false, morning: null, library: null, rehearsal: false, passport: null };
/** Until Setup itself is read, nothing of the app shows through. */
export const SETUP_OPENS: SetupScene = { on: true, stage: true, page: false, island: false, wake: null, held: false, morning: null, library: null, rehearsal: false, passport: null };

let scene = AWAY;
const listeners = new Set<() => void>();

export const setupScene = () => scene;

export function onSetupScene(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function setSetupScene(next: Partial<SetupScene> | null) {
  const made = next ? { ...scene, ...next } : AWAY;
  if ((Object.keys(made) as (keyof SetupScene)[]).every((key) => made[key] === scene[key])) return;
  scene = made;
  for (const listener of [...listeners]) listener();
}

export function useSetupScene() {
  return useSyncExternalStore(onSetupScene, setupScene, () => AWAY);
}
