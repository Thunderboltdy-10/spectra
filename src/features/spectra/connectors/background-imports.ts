"use client";

import { useSyncExternalStore } from "react";
import { WALK_RETRY_MS } from "../../../../convex/sourceMountsShared";

/*
 * Imports that go on after the Add sheet closed (connectors/source-walks.tsx
 * runs them). A synced OneDrive or Drive folder keeps its walk on the server
 * and needs nothing here; what is kept here is what has no row to keep it:
 * a folder brought in as a copy (its walk is carried from round to round) and
 * a Notion tree's next rounds. Kept in this browser's storage, so a reload
 * goes on where it stopped.
 */

/** When a round may run again, after how it ended. */
export type Backoff = { failures: number; nextAt: number; stopped: boolean };
export const FRESH: Backoff = { failures: 0, nextAt: 0, stopped: false };

/** How a round ended: more to do, all done, another page on it, nothing came in, or it failed. */
export type RoundEnd = "more" | "done" | "busy" | "stuck" | "failed";

/** Another page holds the walk for at most this long (sourceMounts WALK_LEASE_MS). */
export const BUSY_WAIT_MS = 3 * 60_000;
/** A Notion tree marked new this recently is still being walked by the page that marked it. */
export const NOTION_GRACE_MS = 3 * 60_000;

/** The wait after the nth failure in a row (1m, 5m, 15m, 1h, 3h); null after the sixth: it stops. */
export function retryAfter(failures: number) {
  return failures >= 1 && failures <= WALK_RETRY_MS.length ? WALK_RETRY_MS[failures - 1]! : null;
}

export function afterRound(entry: Backoff, end: RoundEnd, now: number): Backoff {
  if (end === "more" || end === "done") return FRESH;
  if (end === "busy") return { ...entry, nextAt: now + BUSY_WAIT_MS };
  const failures = entry.failures + 1;
  const delay = retryAfter(failures);
  return delay === null ? { failures, nextAt: 0, stopped: true } : { failures, nextAt: now + delay, stopped: false };
}

/** The earliest thing due now, else when the next one is due (one timer, no polling). */
export function nextDue(items: ReadonlyArray<{ key: string; at: number; stopped?: boolean }>, now: number) {
  let run: { key: string; at: number } | null = null;
  let wakeAt: number | null = null;
  for (const item of items) {
    if (item.stopped) continue;
    if (item.at <= now) {
      if (!run || item.at < run.at) run = item;
    } else if (wakeAt === null || item.at < wakeAt) wakeAt = item.at;
  }
  return { run: run?.key ?? null, wakeAt };
}

type JobBase = {
  id: string;
  connectionId: string;
  title: string;
  folderNodeId: string | null;
  added: number;
  backoff: Backoff;
  /** Why it stopped, once it has: Activity keeps it there with Try again for a week. */
  stoppedBecause?: string;
  stoppedAt?: number;
};

export type ImportJob =
  | (JobBase & { kind: "folder"; provider: "microsoft" | "google"; walk: string })
  | (JobBase & {
      kind: "notion";
      pageId: string;
      copy: boolean;
      next: { queue: unknown[]; sourceMountId: string | null; rootNodeId?: string };
    });

/** A job as it starts: no rounds run yet. */
export type NewImportJob = ImportJob extends infer Job ? (Job extends ImportJob ? Omit<Job, "backoff" | "added"> : never) : never;

const STORE_KEY = "spectra.imports.jobs";
const STOPPED_KEPT_MS = 7 * 24 * 60 * 60_000;
const EMPTY: ImportJob[] = [];
let jobs: ImportJob[] | null = null;
const listeners = new Set<() => void>();

function loaded() {
  if (jobs) return jobs;
  jobs = [];
  if (typeof window === "undefined") return jobs;
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const parsed = raw ? (JSON.parse(raw) as ImportJob[]) : [];
    // A stopped job stays a week, where Activity offers Try again; then it goes.
    const since = Date.now() - STOPPED_KEPT_MS;
    jobs = Array.isArray(parsed) ? parsed.filter((job) => job && typeof job.id === "string" && (!job.backoff?.stopped || (job.stoppedAt ?? 0) > since)) : [];
  } catch {
    jobs = [];
  }
  return jobs;
}

function changed(next: ImportJob[]) {
  jobs = next;
  try {
    if (next.length) window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(STORE_KEY);
  } catch {
    // Full or blocked storage: the job still runs in this page.
  }
  for (const listener of listeners) listener();
}

export const importJobs = {
  list: () => loaded(),
  add(job: NewImportJob) {
    changed([...loaded().filter((entry) => entry.id !== job.id), { ...job, added: 0, backoff: FRESH } as ImportJob]);
  },
  update(id: string, patch: Partial<ImportJob>) {
    changed(loaded().map((job) => (job.id === id ? ({ ...job, ...patch } as ImportJob) : job)));
  },
  remove(id: string) {
    changed(loaded().filter((job) => job.id !== id));
  },
  /** Gave up after its tries, or on a failure no wait fixes: kept, said, and offered again. */
  stop(id: string, reason: string) {
    changed(loaded().map((job) => (job.id === id ? ({ ...job, backoff: { ...job.backoff, stopped: true }, stoppedBecause: reason, stoppedAt: Date.now() } as ImportJob) : job)));
  },
  /** Try again: from where it stopped, with fresh tries. */
  again(id: string) {
    changed(loaded().map((job) => (job.id === id ? ({ ...job, backoff: FRESH, stoppedBecause: undefined, stoppedAt: undefined } as ImportJob) : job)));
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

export function useImportJobs() {
  return useSyncExternalStore(importJobs.subscribe, importJobs.list, () => EMPTY);
}

export const newJobId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The one toast that follows what is coming in (source-walks.tsx; the Add sheet starts it). */
export const COMING_TOAST = "spectra-coming-in";

/** Something coming in after the Add sheet closed, as the toast says it. */
export type Coming = { key: string; title: string; count: number; noun: "file" | "page"; nodeId: string | null };

const counted = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

/** The one word that follows everything coming in: what, and how far it got. */
export function comingWords(list: readonly Coming[]) {
  if (!list.length) return null;
  if (list.length === 1) {
    const [one] = list as [Coming];
    return {
      title: `Bringing in “${one.title}”`,
      description: one.count ? `${counted(one.count, one.noun)} so far.` : one.noun === "page" ? "Reading its pages." : "Looking through the folder.",
    };
  }
  const total = list.reduce((sum, entry) => sum + entry.count, 0);
  const nouns = new Set(list.map((entry) => entry.noun));
  return {
    title: `Bringing in ${list.length} ${nouns.size === 1 && nouns.has("page") ? "page trees" : "folders"}`,
    description: total
      ? `${list.map((entry) => `${entry.title}: ${counted(entry.count, entry.noun)}`).join(", ")} so far.`
      : list.map((entry) => entry.title).join(", "),
  };
}
