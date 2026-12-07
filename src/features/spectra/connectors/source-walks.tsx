"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import { ConnectorRequestError, folderRound, importNotionTree, notionTreeRound } from "./cloud-links";
import {
  FRESH, NOTION_GRACE_MS, afterRound, importJobs, nextDue, useImportJobs, type Backoff, type ImportJob, type RoundEnd,
} from "./background-imports";

/*
 * What comes in after the Add sheet closed, one round at a time, in whichever
 * Spectra is open:
 * - a synced OneDrive or Drive folder's walk, kept on its row (sourceMounts.walk);
 * - a folder brought in as a copy, or a Notion tree's next rounds (background-imports.ts);
 * - new subpages under a synced Notion page (Notion marks the folder; 10-sequence.md).
 * One thing runs at a time. Nothing runs on a clock: one timer waits for the
 * next thing due. A round that fails waits longer each time (1m, 5m, 15m, 1h,
 * 3h) and the sixth failure in a row stops it; the server keeps the same
 * count for synced folders, so another page or a reload doesn't start over.
 */

const BACKOFF_KEY = "spectra.imports.backoff";

type Waiting = NonNullable<ReturnType<typeof useWaiting>>[number];
const useWaiting = () => useQuery(api.sourceMounts.waiting, {});

function readBackoff(): Record<string, Backoff & { seenAt?: number }> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(BACKOFF_KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, Backoff & { seenAt?: number }>) : {};
  } catch {
    return {};
  }
}

function writeBackoff(entries: Record<string, Backoff & { seenAt?: number }>) {
  try {
    const kept = Object.fromEntries(Object.entries(entries).filter(([, entry]) => entry.failures > 0 || entry.stopped));
    if (Object.keys(kept).length) window.localStorage.setItem(BACKOFF_KEY, JSON.stringify(kept));
    else window.localStorage.removeItem(BACKOFF_KEY);
  } catch {
    // Storage blocked: the waits still hold in this page.
  }
}

const reasonOf = (error: unknown) => (error instanceof Error && error.message ? error.message : "It didn't answer.");
/** Failures no wait will fix: the job stops at once. */
const PERMANENT = /^(CONNECTION_NOT_FOUND|CONNECTION_REVOKED|SOURCE_MOUNT_NOT_FOUND|REMOTE_GONE|REMOTE_INVALID|CONNECTOR_REQUEST_INVALID|WALK_TOO_LARGE)/;
const permanent = (error: unknown) => error instanceof ConnectorRequestError && PERMANENT.test(error.code);

type Due = { key: string; at: number; stopped?: boolean; run: () => Promise<void> };

export function SourceWalksMount() {
  const waiting = useWaiting();
  const jobs = useImportJobs();
  const backoff = useRef<Record<string, Backoff & { seenAt?: number }> | null>(null);
  const busy = useRef(false);
  const [tick, setTick] = useState(0);

  const due = useMemo(() => {
    if (typeof window === "undefined") return [] as Due[];
    backoff.current ??= readBackoff();
    const entries = backoff.current;
    const set = (key: string, end: RoundEnd, seenAt?: number) => {
      entries[key] = { ...afterRound(entries[key] ?? FRESH, end, Date.now()), ...(seenAt !== undefined ? { seenAt } : {}) };
      writeBackoff(entries);
    };
    const covered = new Set(jobs.flatMap((job) => (job.kind === "notion" ? [job.pageId, job.next.sourceMountId ?? ""] : [])));
    const list: Due[] = [];

    for (const job of jobs) {
      list.push({ key: `job:${job.id}`, at: job.backoff.nextAt, stopped: job.backoff.stopped, run: () => runJob(job) });
    }

    for (const mount of (waiting ?? []) as Waiting[]) {
      if (mount.walking && (mount.provider === "microsoft" || mount.provider === "google")) {
        const key = `walk:${mount.sourceMountId}`;
        const local = entries[key] ?? FRESH;
        const provider = mount.provider;
        list.push({
          key, at: Math.max(mount.retryAt ?? 0, local.nextAt), stopped: local.stopped,
          run: async () => {
            try {
              const round = await folderRound(provider, { connectionId: mount.connectionId, sourceMountId: mount.sourceMountId });
              set(key, round.busy ? "busy" : round.stuck ? "stuck" : round.more ? "more" : "done");
              if (!round.busy && !round.more && !round.stuck) {
                toast.success(`${mount.title} is in your Library`, { description: round.note || undefined });
              }
            } catch (error) {
              set(key, "failed");
              if (entries[key]?.stopped) toast.error(`${mount.title} stopped coming in`, { description: reasonOf(error) });
            }
          },
        });
        continue;
      }
      if (mount.provider === "notion" && !mount.walking && !covered.has(mount.rootExternalId) && !covered.has(mount.sourceMountId)) {
        const key = `scan:${mount.sourceMountId}`;
        // A new mark after a stop is something new to try.
        const previous = entries[key];
        const local = previous && previous.seenAt === mount.seenAt ? previous : FRESH;
        list.push({
          key, at: Math.max(mount.seenAt + NOTION_GRACE_MS, local.nextAt), stopped: local.stopped,
          run: async () => {
            try {
              await importNotionTree({ connectionId: mount.connectionId, pageId: mount.rootExternalId, scan: true });
              set(key, "done", mount.seenAt);
            } catch {
              set(key, "failed", mount.seenAt);
            }
          },
        });
      }
    }
    return list;
    // `tick` re-reads the waits after each round.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, jobs, tick]);

  useEffect(() => {
    if (busy.current || !due.length) return;
    const now = Date.now();
    const { run, wakeAt } = nextDue(due, now);
    const item = run ? due.find((entry) => entry.key === run) : null;
    if (item) {
      busy.current = true;
      void item.run().finally(() => {
        busy.current = false;
        setTick((value) => value + 1);
      });
      return;
    }
    if (wakeAt === null) return;
    const timer = window.setTimeout(() => setTick((value) => value + 1), Math.max(1_000, wakeAt - now));
    return () => window.clearTimeout(timer);
  }, [due]);

  return null;
}

/** One round of a job kept in this browser. */
async function runJob(job: ImportJob) {
  try {
    if (job.kind === "folder") {
      const round = await folderRound(job.provider, { connectionId: job.connectionId, walk: job.walk });
      const added = job.added + round.added;
      if (round.more && round.walk) {
        importJobs.update(job.id, { walk: round.walk, added, backoff: afterRound(job.backoff, round.stuck ? "stuck" : "more", Date.now()) });
        return;
      }
      importJobs.remove(job.id);
      toast.success(`${job.title} is in your Library`, { description: [`${added} ${added === 1 ? "file" : "files"} came in.`, round.note].filter(Boolean).join(" ") });
      return;
    }
    const step = await notionTreeRound({ connectionId: job.connectionId, pageId: job.pageId, copy: job.copy, next: job.next });
    const added = job.added + step.added;
    if (step.next) {
      importJobs.update(job.id, {
        next: { queue: step.next, sourceMountId: step.sourceMountId ?? job.next.sourceMountId, rootNodeId: step.rootNodeId ?? job.next.rootNodeId },
        added, backoff: FRESH,
      } as Partial<ImportJob>);
      return;
    }
    importJobs.remove(job.id);
    toast.success(`${job.title} is in your Library`, { description: `${added} ${added === 1 ? "page" : "pages"} came in.` });
  } catch (error) {
    const reason = reasonOf(error);
    const backoff = permanent(error) ? { ...job.backoff, stopped: true } : afterRound(job.backoff, "failed", Date.now());
    if (!backoff.stopped) {
      importJobs.update(job.id, { backoff });
      return;
    }
    importJobs.remove(job.id);
    toast.error(`${job.title} stopped coming in`, { description: `${job.added ? `${job.added} came in before it stopped. ` : ""}${reason}` });
  }
}
