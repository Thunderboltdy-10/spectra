"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { moveWorkToCloud } from "./device-works";

/** A work still being written (by a person or the AI) waits this long after its last change. */
const QUIET_MS = 60_000;

/** How often a refused file is asked for again in one visit: the reason (still being written, a moment offline) is usually gone by then. */
const RETRIES = 3;

const asked = new Set<string>();
const refused = new Map<string, number>();

/*
 * With new files syncing both ways, a work made in Spectra inside a synced
 * folder gets its file on this computer too: the browser asks for it once,
 * after the work has been quiet for a minute, and the usual write to the
 * computer follows. A document made in Spectra goes as a Word file and is
 * Word-backed from then on. One kept on this computer goes online first, once:
 * a work with a file stays online so the file keeps up (OneDrive and the
 * like then carry the file to the person's other computers).
 */
export function NewWorksToDisk({ deviceId }: { deviceId: string }) {
  const waiting = useQuery(api.bridgeSync.waitingForDisk, { deviceId });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!waiting?.length) return;
    const now = Date.now();
    let soonest = Infinity;
    for (const work of waiting) {
      const key = `${deviceId}:${work.artifactId}`;
      if (asked.has(key)) continue;
      const quietFor = now - work.updatedAt;
      if (quietFor < QUIET_MS) {
        soonest = Math.min(soonest, QUIET_MS - quietFor);
        continue;
      }
      // Open here, it moves once it is closed.
      if (work.kept && document.querySelector(`.spectra-artifact-studio[data-artifact-id="${CSS.escape(String(work.artifactId))}"]`)) {
        soonest = Math.min(soonest, QUIET_MS);
        continue;
      }
      asked.add(key);
      const write = async () => {
        const answer = await fetch("/api/spectra/native", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ artifactId: work.artifactId, deviceId, mountId: work.mountId, folderPath: work.folderPath }),
        });
        const tries = (refused.get(key) ?? 0) + 1;
        if (answer.ok || tries >= RETRIES) return;
        refused.set(key, tries);
        window.setTimeout(() => {
          asked.delete(key);
          setTick((value) => value + 1);
        }, QUIET_MS);
      };
      // A move online that can't happen now waits for the next visit.
      void (work.kept ? moveWorkToCloud(work.artifactId).then(write) : write()).catch(() => undefined);
    }
    if (soonest === Infinity) return;
    const timer = window.setTimeout(() => setTick((value) => value + 1), soonest + 1_000);
    return () => window.clearTimeout(timer);
  }, [deviceId, tick, waiting]);
  return null;
}
