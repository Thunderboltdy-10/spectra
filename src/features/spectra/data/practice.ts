/*
 * Practice (docs/workspace/08-first-run.md): while Setup shows the island,
 * what is sent from it is answered by a story on this page (onboarding/
 * practice-world.ts), so a run looks and behaves as one does and nothing is
 * kept, sent to a model or counted. Every id of the story begins the same
 * way, so what asks the account by id leaves those alone.
 */

import { useSyncExternalStore } from "react";

export type PracticeAnswer = (url: URL, method: string, body: Record<string, unknown> | null, signal: AbortSignal | null) => Response | Promise<Response> | null;

const PREFIX = "practice-";
let answer: PracticeAnswer | null = null;

/** Starts practising with this story, or ends it. */
export function setPractice(next: PracticeAnswer | null) {
  answer = next;
}

/** A story answers for the account: nothing read meanwhile is the person's own, so none of it is kept. */
export const practising = () => answer !== null;

export const practiceId = (rest: string) => `${PREFIX}${rest}`;
export const isPracticeId = (id: string | null | undefined) => Boolean(id?.startsWith(PREFIX));

/** The story's answer to a request, or null for one it leaves to the account. */
export function practised(input: RequestInfo | URL, init?: RequestInit) {
  if (!answer || typeof input !== "string" || !input.startsWith("/api/spectra")) return null;
  let body: Record<string, unknown> | null = null;
  if (typeof init?.body === "string") {
    try {
      body = JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      body = null;
    }
  }
  return answer(new URL(input, window.location.origin), (init?.method ?? "GET").toUpperCase(), body, init?.signal ?? null);
}

/* Who helps in a practised work's chat now: the account would say so live, so the story does too. */
export type PracticeHelper = { threadId: string; name: string; about?: string; doing?: string };
const NOBODY: readonly PracticeHelper[] = [];
let helping: { threadId: string; helpers: readonly PracticeHelper[] } | null = null;
const listeners = new Set<() => void>();

export function setPracticeHelping(threadId: string, helpers: readonly PracticeHelper[]) {
  helping = helpers.length ? { threadId, helpers } : null;
  for (const listener of listeners) listener();
}

export const practiceHelping = (threadId: string) => (helping?.threadId === threadId ? helping.helpers : NOBODY);

export function usePracticeHelping(threadId: string) {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, () => practiceHelping(threadId), () => NOBODY);
}
