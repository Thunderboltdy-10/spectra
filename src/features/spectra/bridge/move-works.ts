import type { useConvex } from "convex/react";
import { accountStorageMatches, accountStorageRevision } from "@/lib/account-storage-scope";
import { api } from "../../../../convex/_generated/api";
import { getSpectraArtifact } from "../data/api";
import { moveWorkToCloud, moveWorkToDevice } from "./device-works";

export type MoveTally = { moved: number; failed: number; open: number };

let moveInFlight: Promise<MoveTally | null> | null = null;

const openHere = (artifactId: string) =>
  Boolean(document.querySelector(`.spectra-artifact-studio[data-artifact-id="${CSS.escape(artifactId)}"]`));

/**
 * Moves every work on the other side from this page, one at a time, so it can
 * stop anywhere safely: a work only leaves one side once the other holds it. A
 * work that won't move (usually shared) is skipped, never retried in a loop,
 * and one open here is left for later. One move runs at a time in this tab.
 */
export function moveEveryWork(
  convex: ReturnType<typeof useConvex>,
  storeId: string,
  toCloud: boolean,
  /** Told after each work; false stops, because something else was chosen. */
  onProgress?: (tally: MoveTally) => Promise<boolean> | boolean,
): Promise<MoveTally | null> {
  if (moveInFlight) return moveInFlight;
  const revision = accountStorageRevision();
  const run = async () => {
    const skipped = new Set<string>();
    const tally: MoveTally = { moved: 0, failed: 0, open: 0 };
    for (;;) {
      const limit = Math.min(50, 20 + skipped.size);
      const ids = toCloud
        ? await convex.query(api.deviceWorks.onThisComputer, { storeId, limit })
        : await convex.query(api.deviceWorks.movable, { limit });
      if (!accountStorageMatches(revision)) return null;
      const left = ids.filter((id) => !skipped.has(id));
      if (!left.length) break;
      for (const id of left) {
        if (openHere(id)) {
          skipped.add(id);
          tally.open += 1;
          continue;
        }
        try {
          if (toCloud) await moveWorkToCloud(id);
          else {
            const work = await getSpectraArtifact(id);
            if (!accountStorageMatches(revision)) return null;
            await moveWorkToDevice(work.artifact, storeId);
          }
          tally.moved += 1;
        } catch {
          skipped.add(id);
          tally.failed += 1;
        }
        if (!accountStorageMatches(revision)) return null;
        if (onProgress && !(await onProgress({ ...tally }))) return null;
      }
      // A full page of works that won't move: stop rather than ask for the same page again.
      if (skipped.size >= 50) break;
    }
    return tally;
  };
  moveInFlight = run().finally(() => {
    moveInFlight = null;
  });
  return moveInFlight;
}
