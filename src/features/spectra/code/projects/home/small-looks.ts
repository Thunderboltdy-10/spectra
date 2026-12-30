"use client";

import { useEffect, useState } from "react";
import { getSpectraArtifact } from "../../../data/api";
import type { CodeLook } from "../protocol";
import { keepLooks, keptLooks, lookOfContent } from "./look";

/** As many as the home shows at first. */
const READ_MOST = 9;

/*
 * The Library's list doesn't carry the files of small projects. Each of the
 * latest is read once, one after another, and again only when it has changed.
 */
export function useSmallLooks(small: ReadonlyArray<{ id: string; updatedAt: number }> | null, /** This computer answers, where some of them may be kept. */ here: boolean): Record<string, CodeLook> {
  const [looks, setLooks] = useState<Record<string, CodeLook>>({});
  const wanted = (small ?? []).slice(0, READ_MOST).map((one) => `${one.id} ${one.updatedAt}`).join("\n");
  useEffect(() => {
    if (!wanted) return;
    const request = new AbortController();
    void (async () => {
      const kept = keptLooks();
      const all = wanted.split("\n").map((line) => line.split(" ") as [string, string]);
      setLooks(Object.fromEntries(all.flatMap(([id]) => (kept[id] ? [[id, kept[id]] as const] : []))));
      for (const [id, at] of all) {
        if (kept[id]?.at === Number(at)) continue;
        const read = await getSpectraArtifact(id, { signal: request.signal }).catch(() => null);
        if (request.signal.aborted) return;
        // On a computer that isn't there: asked again when it is.
        if (!read?.artifact || read.artifact.bodyUnread) continue;
        // Empty ones are remembered too, so they aren't read each time.
        const look = lookOfContent(read.artifact.content) ?? { lines: [], language: "", ground: null, colors: [], title: null };
        keepLooks({ [id]: { ...look, at: Number(at) } });
        setLooks((now) => ({ ...now, [id]: look }));
      }
    })();
    return () => request.abort();
  }, [here, wanted]);
  return looks;
}
