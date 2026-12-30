"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery as useConvexQuery, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";

/*
 * Leaving a page drops its subscriptions, and coming back reads everything again.
 * This holds each subscription for a while after its page closes, so going back
 * shows the answer at once and the server isn't asked for it twice.
 */
const KEEP_MS = 90_000;
const MAX_IDLE = 40;

type Kept = { refs: number; stop: () => void; timer: ReturnType<typeof setTimeout> | null };
const kept = new Map<string, Kept>();
let client: ConvexReactClient | null = null;

export function setKeptQueryClient(next: ConvexReactClient | null) {
  client = next;
}

/** Asked once, from outside a component. Null while nobody is signed in or nothing answers. */
export async function askOnce<Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query>): Promise<FunctionReturnType<Query> | null> {
  return client ? await client.query(query, args).catch(() => null) : null;
}

function hold(key: string, query: FunctionReference<"query">, args: Record<string, unknown>) {
  let entry = kept.get(key);
  if (!entry) {
    if (!client) return null;
    entry = { refs: 0, stop: client.watchQuery(query, args).onUpdate(() => undefined), timer: null };
    kept.set(key, entry);
  }
  if (entry.timer) clearTimeout(entry.timer);
  entry.timer = null;
  entry.refs += 1;
  return entry;
}

function release(key: string, entry: Kept) {
  entry.refs -= 1;
  if (entry.refs > 0) return;
  entry.timer = setTimeout(() => {
    kept.delete(key);
    entry.stop();
  }, KEEP_MS);
  const idle = [...kept].filter(([, other]) => other.refs === 0);
  for (const [oldestKey, oldest] of idle.slice(0, Math.max(0, idle.length - MAX_IDLE))) {
    if (oldest.timer) clearTimeout(oldest.timer);
    kept.delete(oldestKey);
    oldest.stop();
  }
}

function keyOf(query: unknown, args: unknown) {
  if (!client || args === "skip") return null;
  try {
    return JSON.stringify([getFunctionName(query as FunctionReference<"query">), args ?? {}]);
  } catch {
    return null;
  }
}

/** convex/react's useQuery, with the answer kept after the page closes. */
export const useQuery = ((query: FunctionReference<"query">, ...rest: unknown[]) => {
  const value = (useConvexQuery as (...args: unknown[]) => unknown)(query, ...rest);
  const args = rest[0];
  const key = keyOf(query, args);
  useEffect(() => {
    if (!key) return;
    const entry = hold(key, query, (args ?? {}) as Record<string, unknown>);
    return () => {
      if (entry) release(key, entry);
    };
    // The key is the query and its arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return value;
}) as typeof useConvexQuery;

/**
 * An answer the work on screen can do without. useQuery throws when the server
 * fails or is slow, which takes the open page down with it. This keeps the last
 * answer it had, or stays undefined as while loading, and the page stays.
 */
export function useSideQuery<Query extends FunctionReference<"query">>(query: Query, args: FunctionArgs<Query> | "skip"): FunctionReturnType<Query> | undefined {
  const key = args === "skip" ? null : JSON.stringify([getFunctionName(query), args]);
  const asked = useMemo((): Parameters<typeof useQueries>[0] => {
    if (key === null) return {};
    return { answer: { query, args: args as Record<string, never> } };
    // The key is the query and its arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const answer = useQueries(asked).answer as FunctionReturnType<Query> | Error | undefined;
  const [last, setLast] = useState<{ key: string | null; answer: FunctionReturnType<Query> | undefined }>({ key, answer: undefined });
  if (answer !== undefined && !(answer instanceof Error) && (last.key !== key || last.answer !== answer)) setLast({ key, answer });
  if (answer instanceof Error) return last.key === key ? last.answer : undefined;
  return answer;
}
