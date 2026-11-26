"use client";

import { useCallback, useState } from "react";
import type { PendingQuestion } from "./questions";

/*
 * Questions the user put aside ("Later"). They wait on their thread's tab until
 * answered or brought back, reloads included, so the choice is kept in this
 * browser. A question is known by its run and its words: the same one has a
 * different key while its run is live and once it is a saved one.
 */

const KEY = "spectra.island.later.v1";
const LIMIT = 120;

export function putAsideKey(question: Pick<PendingQuestion, "runId" | "prompt">) {
  let hash = 5381;
  for (let index = 0; index < question.prompt.length; index += 1) hash = (Math.imul(hash, 33) ^ question.prompt.charCodeAt(index)) >>> 0;
  return `${question.runId}:${hash.toString(36)}`;
}

function read(): ReadonlySet<string> {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

export function usePutAside() {
  const [later, setLater] = useState(read);
  const change = useCallback((next: (current: ReadonlySet<string>) => ReadonlySet<string>) => {
    setLater((current) => {
      const changed = next(current);
      try {
        window.localStorage.setItem(KEY, JSON.stringify([...changed].slice(-LIMIT)));
      } catch {
        // Kept for this visit only.
      }
      return changed;
    });
  }, []);
  return [later, change] as const;
}
