"use client";

import { demoHand, stopped } from "./demo-hand";

/*
 * Adding something, shown in the real Add sheet (08): Spectra's cursor ticks
 * two things, points at where they go and presses Sync. The sheet knows it is
 * being shown and adds nothing (add-sheet.tsx). Whoever starts using it has it
 * to themselves at once.
 */
export async function tourAdd(signal: AbortSignal) {
  const { wait, until, seen, point, lift, press } = demoHand(signal);
  const rows = () => [...document.querySelectorAll<HTMLElement>(".add-sheet .add-sheet-row:not(:disabled)")];
  try {
    const first = await until(() => rows()[0], 10_000);
    if (!first) return;
    await wait(700);
    await point(first);
    if (first.getAttribute("aria-checked") !== "true") press(first);
    await wait(650);
    const second = rows()[2] ?? rows()[1] ?? null;
    if (second) {
      await point(second);
      if (second.getAttribute("aria-checked") !== "true") press(second);
      await wait(900);
    }
    await point(seen(".add-sheet-place"));
    await wait(1_300);
    const sync = await until(() => seen('.add-sheet-action[data-mode="sync"] button:not(:disabled)') ?? seen(".add-sheet-actions button:not(:disabled)"), 2_000);
    await point(sync);
    if (sync) press(sync);
    await wait(1_800);
  } catch (error) {
    if (!stopped(error)) throw error;
  } finally {
    lift();
  }
}
