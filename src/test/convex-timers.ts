import { vi } from "vitest";

const pause = new Int32Array(new SharedArrayBuffer(4));
/** FAST_PUMPS pumps run back to back; each later one also waits this long, in real time. */
const FAST_PUMPS = 500;
const SLOW_PUMP_MS = 1;

/**
 * The timer pump for `t.finishAllScheduledFunctions(pumpTimers())`.
 *
 * convex-test gives a running scheduled function a fixed number of pumps
 * (10 000), yielding one macrotask between each. A function's module is loaded
 * with import() the first time it runs; cold, in a busy full run, that load can
 * outlast 10 000 quick turns and the test fails with "did not complete after
 * 10000 timer pumps". After the first FAST_PUMPS turns this pump also waits a
 * millisecond of real time (Atomics.wait, which fake timers do not touch), so
 * the pumps become a budget of about ten seconds instead of a race.
 */
export function pumpTimers() {
  let pumps = 0;
  return () => {
    vi.runAllTimers();
    pumps += 1;
    if (pumps > FAST_PUMPS) Atomics.wait(pause, 0, 0, SLOW_PUMP_MS);
  };
}
