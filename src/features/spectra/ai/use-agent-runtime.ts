"use client";

import type { UsedWindow } from "../../../../shared/models";
import { useCallback, useEffect, useSyncExternalStore } from "react";

/*
 * What this person's computer offers: Codex and Claude Code, installed, logged
 * in, which models. Asked once per page and again when they come back to the
 * window, since logging in happens in a terminal.
 */

export type SubscriptionWindow = { usedPercent: number; resetsAt?: number };
export type SubscriptionUsage = Partial<Record<"fiveHour" | "weekly", SubscriptionWindow>> & { /** Every window, also those that count one family only. */ windows?: UsedWindow[] };

export type AgentModel = { id: string; label: string; /** The thinking levels it has, lowest first. */ levels?: string[]; /** The one its maker suggests. */ recommended?: boolean };

/** The copy of a program on that computer, and how an update of it goes. */
export type ProgramUpdate = {
  is: "current" | "behind" | "waiting" | "updating" | "failed";
  version?: string;
  newest?: string;
  /** How it came to be there: its maker's installer, npm, Homebrew, its app, Spectra itself. */
  came?: string;
  /** What went wrong the last time. */
  why?: string;
  /** Pressing Update does something. */
  can: boolean;
};

export type AgentProviderStatus = {
  state: "ready" | "signed-out" | "not-installed" | "no-bridge" | "error";
  plan?: string;
  /** It runs on an API key, billed apart from any plan. */
  apiKey?: boolean;
  /** The CLI's version, as the newest copy on this computer reports it. */
  version?: string;
  usage?: SubscriptionUsage;
  /** When its maker last said what is left, in milliseconds. */
  usageAt?: number;
  models: AgentModel[];
  /** Absent with an older Spectra for desktop. */
  update?: ProgramUpdate;
};

export type AgentRuntimeStatus = { codex: AgentProviderStatus; claude: AgentProviderStatus; /** Which answer this is. */ at?: number; /** Another is on its way: something is being read again, or updated. */ more?: true };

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

/** The question of the page, or with `seen` for the answer after that one, which that computer sends when there is one. */
export const askRuntime = (query: { usage?: boolean; runtime?: string; seen?: number } = {}) => {
  const asked = new URLSearchParams({ ...(query.usage ? { usage: "1" } : {}), ...(query.runtime ? { runtime: query.runtime } : {}), ...(query.seen ? { seen: String(query.seen) } : {}) }).toString();
  return fetch(`/api/spectra/agent-runtime${asked ? `?${asked}` : ""}`, { cache: "no-store" })
    .then((response) => (response.ok ? (response.json() as Promise<AgentRuntimeStatus>) : null))
    .catch(() => null);
};

function take(next: AgentRuntimeStatus) {
  // A provider that was ready and now can't be reached is more likely waking than gone: keep it until a retry agrees.
  const wasReady = status;
  status = next;
  fetchedAt = Date.now();
  keepModels(next);
  if (looksAsleep(next)) {
    if (wasReady && retries < RETRY_MS.length)
      for (const runtime of ["codex", "claude"] as const)
        if (wasReady[runtime]?.state === "ready" && (next[runtime]?.state === "no-bridge" || next[runtime]?.state === "error"))
          status = { ...status, [runtime]: wasReady[runtime] };
    scheduleRetry();
  } else retries = 0;
  notify();
  void follow(next);
}

/** How often in a row the answer after an answer is waited for: an update takes minutes, a list seconds. */
const MOST_FOLLOWED = 45;
let following = false;

/** That computer answers at once with what it keeps and says when more is coming. Waited for while somebody looks. */
async function follow(answer: AgentRuntimeStatus) {
  if (following) return;
  following = true;
  let last: AgentRuntimeStatus | null = answer;
  for (let count = 0; last?.more && last.at && count < MOST_FOLLOWED && document.visibilityState === "visible"; count += 1) {
    last = await askRuntime({ seen: last.at });
    if (last) take(last);
  }
  following = false;
}

function refresh(force = false) {
  if (pending) return pending;
  if (!force && status && Date.now() - fetchedAt < STALE_MS) return Promise.resolve();
  pending = askRuntime().then((next) => {
    pending = null;
    if (next) return take(next);
    // Nothing came back (asleep, offline): not an answer, so the next look asks again.
    fetchedAt = 0;
    scheduleRetry();
    notify();
  });
  // Whoever shows a check in progress hears that it started.
  notify();
  return pending;
}

/** The person pressed Update: it goes on by itself on that computer, and shows here as it goes. */
export async function updateProgram(provider: "codex" | "claude"): Promise<boolean> {
  const next = await fetch("/api/spectra/agent-runtime", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ update: provider }) })
    .then((response) => (response.ok ? (response.json() as Promise<AgentRuntimeStatus | null>) : null))
    .catch(() => null);
  if (!next?.[provider]?.update) return false;
  take(next);
  return true;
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

/*
 * The models each program last offered here, so choosing one never waits for
 * the computer to be asked again. Names only.
 */
const MODELS_KEY = "spectra:agent-models";
let lastModels: Partial<Record<"codex" | "claude", AgentModel[]>> | null = null;

function keepModels(next: AgentRuntimeStatus) {
  const kept = { ...modelsBefore() };
  for (const runtime of ["codex", "claude"] as const) {
    const entry = next[runtime];
    if (entry?.state === "ready" && entry.models.length) kept[runtime] = entry.models;
    else if (entry?.state === "signed-out" || entry?.state === "not-installed") delete kept[runtime];
  }
  lastModels = kept;
  try {
    localStorage.setItem(MODELS_KEY, JSON.stringify(kept));
  } catch {
    // A browser that keeps nothing only asks again.
  }
}

/** The models offered last time, for while the computer is being asked. */
export function modelsBefore(): Partial<Record<"codex" | "claude", AgentModel[]>> {
  if (lastModels) return lastModels;
  try {
    const kept = JSON.parse(localStorage.getItem(MODELS_KEY) ?? "{}") as Record<string, unknown>;
    lastModels = Object.fromEntries(
      (["codex", "claude"] as const).flatMap((runtime) => {
        const models = Array.isArray(kept[runtime]) ? (kept[runtime] as AgentModel[]).filter((model) => typeof model?.id === "string" && typeof model.label === "string") : [];
        return models.length ? [[runtime, models]] : [];
      }),
    );
  } catch {
    lastModels = {};
  }
  return lastModels ?? {};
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
  switch (state) {
    case "signed-out":
      return "Not signed in on this computer.";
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
