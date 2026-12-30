"use client";

import { askRuntime, type AgentProviderStatus, type AgentRuntimeStatus, type SubscriptionUsage, type SubscriptionWindow } from "./use-agent-runtime";

/*
 * How much of each subscription is used. The computer answers at once with the
 * numbers it keeps and reads new ones behind; an older Spectra for desktop
 * starts the program first, which takes seconds. Either way the last numbers
 * are kept on this device too, and shown until newer ones come. Each
 * subscription is asked by itself: a slow one never holds up the other.
 */

type Provider = "codex" | "claude";
type Kept = { plan?: string; usage: SubscriptionUsage; at: number };

/** Goes with the account's other kept things ("spectra.agent.", account-storage.ts). */
const KEY = "spectra.agent.usage.v1";
const FRESH_MS = 60_000;
/** Numbers older than this are shown with their age. */
const OLD_MS = 10 * 60_000;

let kept: Partial<Record<Provider, Kept>> | null = null;
const reading = new Map<Provider, Promise<void>>();
const askedAt = new Map<Provider, number>();
const listeners = new Set<() => void>();
let version = 0;

const changed = () => {
  version += 1;
  for (const listener of listeners) listener();
};

function load() {
  if (kept) return kept;
  try {
    kept = (JSON.parse(window.localStorage.getItem(KEY) ?? "null") as typeof kept) ?? {};
  } catch {
    kept = {};
  }
  return kept;
}

export const subscribeUsage = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const usageVersion = () => version;

/** A window that has started over since says nothing about now. */
const current = <T extends SubscriptionWindow>(window: T | undefined, now: number) => (window && (!window.resetsAt || window.resetsAt > now) ? window : undefined);

/** The last numbers for this login, or nothing when they were someone else's. */
export function keptUsage(provider: Provider, entry: Pick<AgentProviderStatus, "plan"> | undefined, now = Date.now()): SubscriptionUsage | undefined {
  const last = load()[provider];
  if (!last || (entry && entry.plan !== last.plan)) return undefined;
  return { fiveHour: current(last.usage.fiveHour, now), weekly: current(last.usage.weekly, now), windows: last.usage.windows?.filter((window) => current(window, now)) };
}

/** When the numbers shown were said, once that is long enough ago to matter. */
export function usageSaidAt(provider: Provider, now = Date.now()): number | undefined {
  const at = load()[provider]?.at;
  return at && now - at > OLD_MS ? at : undefined;
}

export const hasKeptUsage = (provider: Provider) => Boolean(load()[provider]);
export const measuringUsage = (provider: Provider) => reading.has(provider);

/** Reads one subscription's use, at most once a minute however many places show it. */
export function measureUsage(provider: Provider): Promise<void> {
  const under = reading.get(provider);
  if (under) return under;
  if (Date.now() - (askedAt.get(provider) ?? 0) < FRESH_MS) return Promise.resolve();
  askedAt.set(provider, Date.now());
  const take = (answer: AgentRuntimeStatus | null) => {
    const entry = answer?.[provider];
    if (entry?.state !== "ready" || !entry.usage) return;
    kept = { ...load(), [provider]: { plan: entry.plan, usage: entry.usage, at: entry.usageAt ?? Date.now() } };
    try {
      window.localStorage.setItem(KEY, JSON.stringify(kept));
    } catch {
      // Not kept on this device; shown all the same.
    }
    changed();
  };
  const read = (async () => {
    const answer = await askRuntime({ usage: true, runtime: provider });
    take(answer);
    // What it kept was old: the new numbers are a moment behind.
    if (answer?.more && answer.at) take(await askRuntime({ usage: true, runtime: provider, seen: answer.at }));
    reading.delete(provider);
    changed();
  })();
  reading.set(provider, read);
  changed();
  return read;
}

/** Someone signed in or out of one of the programs: what was kept may be another account's. */
export function dropUsage() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
  forgetUsage();
}

/** For tests, and when another account signs in on the page. */
export function forgetUsage() {
  kept = null;
  reading.clear();
  askedAt.clear();
  changed();
}
