"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";

/*
 * What this person's computer offers: Codex and Claude Code, installed, logged
 * in, which models. Asked once per page and again when they come back to the
 * window, since logging in happens in a terminal.
 */

export type SubscriptionWindow = { usedPercent: number; resetsAt?: number };
export type SubscriptionUsage = Partial<Record<"fiveHour" | "weekly", SubscriptionWindow>>;

export type AgentProviderStatus = {
  state: "ready" | "signed-out" | "not-installed" | "no-bridge" | "error";
  account?: string;
  plan?: string;
  /** The CLI's version, as the newest copy on this computer reports it. */
  version?: string;
  usage?: SubscriptionUsage;
  models: Array<{ id: string; label: string }>;
};

export type AgentRuntimeStatus = { codex: AgentProviderStatus; claude: AgentProviderStatus };

const STALE_MS = 60_000;

let status: AgentRuntimeStatus | null = null;
let fetchedAt = 0;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

/** After a computer wakes, Bridge and the CLIs take a few seconds to answer again: ask a few more times. */
const RETRY_MS = [3_000, 8_000, 20_000];
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retries = 0;

const looksAsleep = (next: AgentRuntimeStatus) =>
  (["codex", "claude"] as const).some((runtime) => next[runtime]?.state === "no-bridge" || next[runtime]?.state === "error");

function scheduleRetry() {
  if (retryTimer || retries >= RETRY_MS.length) return;
  const wait = RETRY_MS[retries];
  retries += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    void refresh(true);
  }, wait);
}

function refresh(force = false) {
  if (pending) return pending;
  if (!force && status && Date.now() - fetchedAt < STALE_MS) return Promise.resolve();
  pending = fetch("/api/spectra/agent-runtime", { cache: "no-store" })
    .then((response) => (response.ok ? (response.json() as Promise<AgentRuntimeStatus>) : null))
    .catch(() => null)
    .then((next) => {
      pending = null;
      if (next) {
        // A provider that was ready and now can't be reached is more likely waking than gone: keep it until a retry agrees.
        const wasReady = status;
        status = next;
        fetchedAt = Date.now();
        if (looksAsleep(next)) {
          if (wasReady && retries < RETRY_MS.length)
            for (const runtime of ["codex", "claude"] as const)
              if (wasReady[runtime]?.state === "ready" && (next[runtime]?.state === "no-bridge" || next[runtime]?.state === "error"))
                status = { ...status, [runtime]: wasReady[runtime] };
          scheduleRetry();
        } else retries = 0;
      } else {
        // Nothing came back (asleep, offline): not an answer, so the next look asks again.
        fetchedAt = 0;
        scheduleRetry();
      }
      notify();
    });
  // Whoever shows a check in progress hears that it started.
  notify();
  return pending;
}

/** The computer slept, the tab was hidden, or the network came back: what it offers may have changed. */
function wake() {
  retries = 0;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  void refresh(true);
}

let watching = 0;
function watchWake() {
  watching += 1;
  if (watching > 1) return () => void (watching -= 1);
  let last = Date.now();
  // Timers stop while the lid is closed: a long gap between ticks is a wake. In a
  // hidden tab it is only the browser running them once a minute, which asked the
  // server all day long; coming back to the tab asks by itself (onVisible).
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - last > 45_000 && document.visibilityState === "visible") wake();
    last = now;
  }, 15_000);
  const onVisible = () => {
    if (document.visibilityState === "visible") void refresh();
  };
  const onShow = (event: PageTransitionEvent) => {
    if (event.persisted) wake();
  };
  const onFocus = () => void refresh();
  window.addEventListener("focus", onFocus);
  window.addEventListener("online", wake);
  window.addEventListener("pageshow", onShow);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    watching -= 1;
    if (watching > 0) return;
    clearInterval(tick);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("online", wake);
    window.removeEventListener("pageshow", onShow);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** What this computer said last, outside React. */
export const agentRuntimeNow = () => status;

/** Bridge came or went: what this computer offers may have changed with it. */
export function recheckAgentRuntime() {
  retries = 0;
  return refresh(true);
}

export function useAgentRuntime() {
  const current = useSyncExternalStore(subscribe, () => status, () => null);
  const checking = useSyncExternalStore(subscribe, () => pending !== null, () => false);
  useEffect(() => {
    void refresh();
    return watchWake();
  }, []);
  return { status: current, checking, recheck: useCallback(() => refresh(true), []) };
}

/** The last answer, without asking again: for what only listens. */
export function useAgentRuntimeStatus() {
  return useSyncExternalStore(subscribe, () => status, () => null);
}

/** Re-asks when the last answer is older than a minute: the composer calls this as it takes focus. */
export function recheckAgentRuntimeIfStale() {
  return refresh();
}

let warmedAt = 0;

/**
 * Start Codex as the composer takes focus, when this computer said it is
 * ready: the first turn then finds it connected. At most once a minute.
 */
export function warmAgentRuntime(runtime: string) {
  if (runtime !== "codex" || status?.codex.state !== "ready" || Date.now() - warmedAt < STALE_MS) return;
  warmedAt = Date.now();
  void fetch("/api/spectra/agent-runtime", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ runtime }),
  }).catch(() => undefined);
}

/**
 * The runtimes this computer last said it can't reach, for a send to start at
 * the next in the person's order. Only a fresh answer counts; an unknown or
 * stale one says nothing and the run finds out itself.
 */
export function knownUnreachableRuntimes(): Array<{ runtime: "codex" | "claude"; state: Exclude<AgentProviderStatus["state"], "ready"> }> {
  if (!status || Date.now() - fetchedAt > STALE_MS) return [];
  return (["codex", "claude"] as const).flatMap((runtime) => {
    const state = status?.[runtime]?.state;
    return state && state !== "ready" ? [{ runtime, state }] : [];
  });
}

export const PROVIDER_LABEL = { codex: "Codex", claude: "Claude Code" } as const;

/** What to tell someone about a provider that isn't ready, in the words they need. */
export function providerProblem(provider: keyof typeof PROVIDER_LABEL, state: AgentProviderStatus["state"]) {
  const name = PROVIDER_LABEL[provider];
  const login = provider === "codex" ? "codex login" : "claude auth login";
  switch (state) {
    case "signed-out":
      return `Not logged in on this computer. Log in here, or run ${login} in a terminal.`;
    case "not-installed":
      return `${name} isn't installed on this computer.`;
    case "no-bridge":
      return "Spectra for desktop isn't running on this computer.";
    case "error":
      return `${name} didn't answer. Try again in a moment.`;
    default:
      return null;
  }
}
