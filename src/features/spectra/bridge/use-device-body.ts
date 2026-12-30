"use client";

import { useEffect, useMemo, useState } from "react";
import { getSpectraArtifact, type SpectraArtifact } from "../data/api";

const AGAIN_MS = [0, 700, 1_500, 3_000];

/**
 * A work kept on this computer, with what it holds. A page that opened it
 * before the computer answered has an empty page of its type in its place:
 * that is never shown as the work, and the work itself is asked for again.
 * Null until it is here.
 */
export function useDeviceBody(artifact: SpectraArtifact, reachable: boolean): SpectraArtifact | null {
  const [read, setRead] = useState<SpectraArtifact | null>(null);
  const [given, setGiven] = useState<string | null>(null);
  const known = read?._id === artifact._id ? read : null;
  const missing = artifact.bodyUnread === true && !known;
  useEffect(() => {
    if (!missing || !reachable) return;
    let over = false;
    void (async () => {
      for (const pause of AGAIN_MS) {
        if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
        if (over) return;
        const found = await getSpectraArtifact(artifact._id).then((result) => result.artifact, () => null);
        if (over) return;
        if (found && !found.bodyUnread) return setRead(found);
      }
      // Its room still has the words, whatever this read could not say.
      setGiven(artifact._id);
    })();
    return () => {
      over = true;
    };
  }, [artifact._id, missing, reachable]);
  return useMemo(() => {
    if (artifact.bodyUnread !== true) return artifact;
    if (known) return { ...artifact, title: known.title, summary: known.summary, tags: known.tags, content: known.content, ...("schemaVersion" in known ? { schemaVersion: known.schemaVersion } : {}), bodyUnread: undefined };
    return given === artifact._id ? artifact : null;
  }, [artifact, given, known]);
}
