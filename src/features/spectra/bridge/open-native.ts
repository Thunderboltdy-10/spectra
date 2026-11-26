import { isOneNoteFormat, isSyncableNativeFormat, lensRouteFor } from "../../../../shared/native-formats";
import { spectraBus } from "../events";

/*
 * A synced Office file or OneNote page becomes a Spectra work the first time it
 * is opened, which takes a moment. The shelf gets ahead of it: works near the
 * screen are translated quietly, one at a time, while nothing else is going on,
 * so opening one finds it ready. Each is translated once ever, so this reads
 * nothing that opening it would not have read.
 */

export type NativeOpened = { message?: string; error?: string; deferredNative?: boolean };

const running = new Map<string, Promise<NativeOpened>>();

/** Opens (and the first time translates) a file; a translation already under way is joined, never repeated. */
export function openNativeWork(artifactId: string, format: string, { quiet = false } = {}): Promise<NativeOpened> {
  // A quiet open never asks a computer for a page; an opening person must.
  const key = `${artifactId}:${quiet && isOneNoteFormat(format) ? "quiet" : "open"}`;
  const current = running.get(key);
  if (current) return current;
  const run = (async () => {
    const response = await fetch(lensRouteFor(format) ?? "/api/spectra/lenses/office", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "open", artifactId, ...(quiet && isOneNoteFormat(format) ? { quiet: true } : {}) }),
    });
    const result = (await response.json().catch(() => ({}))) as NativeOpened;
    if (!response.ok) throw new Error(result.message ?? (isOneNoteFormat(format) ? "This OneNote page could not be opened safely." : `This ${format.toUpperCase()} file could not be opened safely.`));
    // Whatever shows this work keeps its own copy of it: tell it the type changed.
    if (!result.deferredNative) spectraBus.emit("artifact.lensActivated", { artifactId });
    return result;
  })().finally(() => running.delete(key));
  running.set(key, run);
  return run;
}

/** One visit translates this many at most: a shelf is not worth reading a whole disk for. */
const WARM_LIMIT = 16;
const WARM_GAP_MS = 1_500;
const tried = new Set<string>();
const queue: Array<{ artifactId: string; format: string }> = [];
let warmed = 0;
let pumping = false;

const idle = () =>
  new Promise<void>((resolve) => {
    window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(() => resolve(), { timeout: 4_000 });
      else resolve();
    }, WARM_GAP_MS);
  });

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length && warmed < WARM_LIMIT) {
      await idle();
      if (document.hidden) continue;
      const next = queue.shift();
      if (!next) break;
      warmed += 1;
      await openNativeWork(next.artifactId, next.format, { quiet: true }).catch(() => undefined);
    }
  } finally {
    pumping = false;
  }
}

/** Translates a file that has not been opened yet, when there is time. `soon` puts it first (a pointer rests on it). */
export function warmNativeWork(artifactId: string, format: string | undefined, soon = false) {
  if (typeof window === "undefined" || !format || !isSyncableNativeFormat(format)) return;
  if ((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData) return;
  if (tried.has(artifactId)) {
    const waiting = soon ? queue.findIndex((entry) => entry.artifactId === artifactId) : -1;
    if (waiting > 0) queue.unshift(...queue.splice(waiting, 1));
    return;
  }
  tried.add(artifactId);
  queue[soon ? "unshift" : "push"]({ artifactId, format });
  void pump();
}
