"use client";

import type { AgentProviderStatus, SubscriptionUsage, SubscriptionWindow } from "./use-agent-runtime";

/*
 * How much of each subscription is used. Measuring starts the person's own CLI
 * and asks its maker, which takes seconds, so the last numbers are kept on this
 * device and shown at once while new ones are read behind them. Each
 * subscription is asked by itself: a slow one never holds up the other.
 */

type Provider = "codex" | "claude";
type Kept = { account?: string; plan?: string; usage: SubscriptionUsage; at: number };

/** Goes with the account's other kept things ("spectra.agent.", account-storage.ts). */
const KEY = "spectra.agent.usage.v1";
const FRESH_MS = 60_000;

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
const current = (window: SubscriptionWindow | undefined, now: number) => (window && (!window.resetsAt || window.resetsAt > now) ? window : undefined);

/** The last numbers for this login, or nothing when they were someone else's. */
export function keptUsage(provider: Provider, entry: Pick<AgentProviderStatus, "account" | "plan"> | undefined, now = Date.now()): SubscriptionUsage | undefined {
  const last = load()[provider];
  if (!last || (entry && (entry.account !== last.account || entry.plan !== last.plan))) return undefined;
  return { fiveHour: current(last.usage.fiveHour, now), weekly: current(last.usage.weekly, now) };
}

export const hasKeptUsage = (provider: Provider) => Boolean(load()[provider]);
export const measuringUsage = (provider: Provider) => reading.has(provider);

/** Reads one subscription's use, at most once a minute however many places show it. */
export function measureUsage(provider: Provider): Promise<void> {
  const under = reading.get(provider);
  if (under) return under;
  if (Date.now() - (askedAt.get(provider) ?? 0) < FRESH_MS) return Promise.resolve();
  askedAt.set(provider, Date.now());
  const read = fetch(`/api/spectra/agent-runtime?usage=1&runtime=${provider}`, { cache: "no-store" })
    .then((response) => (response.ok ? (response.json() as Promise<Partial<Record<Provider, AgentProviderStatus>>>) : null))
    .catch(() => null)
    .then((answer) => {
      const entry = answer?.[provider];
      if (entry?.state === "ready" && entry.usage) {
        const next = { ...load(), [provider]: { account: entry.account, plan: entry.plan, usage: entry.usage, at: Date.now() } };
        kept = next;
        try {
          window.localStorage.setItem(KEY, JSON.stringify(next));
        } catch {
          // Not kept on this device; shown all the same.
        }
      }
      reading.delete(provider);
      changed();
    });
  reading.set(provider, read);
  changed();
  return read;
}

/** For tests, and when another account signs in on the page. */
export function forgetUsage() {
  kept = null;
  reading.clear();
  askedAt.clear();
  changed();
}
