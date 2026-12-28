"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import { toast, type ToastAction } from "@/components/ui/toast";
import { somethingNew } from "../proposals/look-ahead";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ConnectorRequestError, folderRound, importNotionTree, notionTreeRound } from "./cloud-links";
import {
  COMING_TOAST, FRESH, NOTION_GRACE_MS, afterRound, comingWords, importJobs, nextDue, useImportJobs,
  type Backoff, type Coming, type ImportJob, type RoundEnd,
} from "./background-imports";

/*
 * What comes in after the Add sheet closed:
 * - a synced OneDrive or Drive folder's walk, kept on its row (sourceMounts.walk).
 *   The server goes on with it by itself (src/lib/connectors/walk-job.ts); this
 *   takes a round only where the server hasn't for a while (`handedTo`);
 * - a folder brought in as a copy, or a Notion tree's next rounds (background-imports.ts);
 * - new subpages under a synced Notion page (Notion marks the folder; 10-sequence.md).
 * Opening Spectra, or coming back to it after a while, also asks each drive
 * once what changed (cloudConnections.catchUp), in case a push never came.
 * One thing runs at a time. Nothing runs on a clock: one timer waits for the
 * next thing due. A round that fails waits longer each time (1m, 5m, 15m, 1h,
 * 3h) and the sixth failure in a row stops it; the server keeps the same
 * count for synced folders, so another page or a reload doesn't start over.
 *
 * Every step is said: one word follows everything coming in ("Bringing in
 * “IBDP1”, 34 files so far"), each one that finishes says so with Show, a
 * wait after a failure says when it tries again, and one that stops says why
 * with Try again (Activity keeps it too).
 */

/** A failure is said once it has happened this many times in a row (the first waits only a minute). */
const SAY_FAILURE_FROM = 2;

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
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const libraryHref = (nodeId: string) => `/library?nodeId=${encodeURIComponent(nodeId)}`;
/** Coming back to Spectra after this long away asks the drives again; the server skips one it asked lately. */
const CATCH_UP_AFTER_MS = 5 * 60_000;
/** Failures no wait will fix: the job stops at once. */
const PERMANENT = /^(CONNECTION_NOT_FOUND|CONNECTION_REVOKED|SOURCE_MOUNT_NOT_FOUND|REMOTE_GONE|REMOTE_INVALID|CONNECTOR_REQUEST_INVALID|WALK_TOO_LARGE)/;
const permanent = (error: unknown) => error instanceof ConnectorRequestError && PERMANENT.test(error.code);

type Due = { key: string; at: number; stopped?: boolean; run: () => Promise<void> };

export function SourceWalksMount() {
  const waiting = useWaiting();
  const stopped = useQuery(api.sourceMounts.stoppedWalks, {});
  const jobs = useImportJobs();
  const router = useRouter();
  const retryWalk = useMutation(api.connectionDetails.retryWalk);
  const startLook = useMutation(api.sourceMounts.startLook);
  const catchUp = useMutation(api.cloudConnections.catchUp);
  const backoff = useRef<Record<string, Backoff & { seenAt?: number }> | null>(null);
  const busy = useRef(false);
  const [tick, setTick] = useState(0);

  const show = (nodeId: string | null | undefined): ToastAction | undefined =>
    nodeId ? { label: "Show", onClick: () => router.push(libraryHref(nodeId)) } : undefined;

  const due = useMemo(() => {
    if (typeof window === "undefined") return [] as Due[];
    backoff.current ??= readBackoff();
    const entries = backoff.current;
    const set = (key: string, end: RoundEnd, seenAt?: number) => {
      entries[key] = { ...afterRound(entries[key] ?? FRESH, end, Date.now()), ...(seenAt !== undefined ? { seenAt } : {}) };
      writeBackoff(entries);
    };
    const covered = new Set(jobs.flatMap((job) => (job.kind === "notion" && !job.backoff.stopped ? [job.pageId, job.next.sourceMountId ?? ""] : [])));
    const list: Due[] = [];

    for (const job of jobs) {
      list.push({ key: `job:${job.id}`, at: job.backoff.nextAt, stopped: job.backoff.stopped, run: () => runJob(job, show) });
    }

    for (const mount of (waiting ?? []) as Waiting[]) {
      if (mount.walking && (mount.provider === "microsoft" || mount.provider === "google")) {
        const key = `walk:${mount.sourceMountId}`;
        const local = entries[key] ?? FRESH;
        const provider = mount.provider;
        list.push({
          key, at: Math.max(mount.retryAt ?? 0, mount.handedTo ?? 0, local.nextAt), stopped: local.stopped,
          run: async () => {
            try {
              const round = await folderRound(provider, { connectionId: mount.connectionId, sourceMountId: mount.sourceMountId });
              set(key, round.busy ? "busy" : round.stuck ? "stuck" : round.more ? "more" : "done");
              if (round.stuck && !mount.rescan) sayWaiting(key, mount.title, entries[key]);
            } catch {
              set(key, "failed");
              const entry = entries[key];
              if (!entry?.stopped && !mount.rescan) sayWaiting(key, mount.title, entry);
            }
          },
        });
        continue;
      }
      // A OneDrive or Drive folder that follows new files, due for its next look (sourceMountsShared.ts, "New files").
      if (!mount.walking && mount.followAt !== null && (mount.provider === "microsoft" || mount.provider === "google")) {
        const key = `look:${mount.sourceMountId}`;
        const local = entries[key] ?? FRESH;
        list.push({
          key, at: Math.max(mount.followAt, local.nextAt), stopped: local.stopped,
          run: async () => {
            try {
              await startLook({ sourceMountId: mount.sourceMountId as Id<"sourceMounts"> });
              set(key, "done");
            } catch {
              set(key, "failed");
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
              const made = await importNotionTree({ connectionId: mount.connectionId, pageId: mount.rootExternalId, scan: true });
              set(key, "done", mount.seenAt);
              const added = made.added;
              if (added) toast.success(`${added} new ${added === 1 ? "page" : "pages"} in “${mount.title}”`, { id: `done:${key}`, action: show(mount.rootNodeId) });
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

  useEffect(() => {
    let left = 0;
    const ask = () => void catchUp({}).catch(() => undefined);
    const seen = () => {
      if (document.visibilityState === "hidden") left = Date.now();
      else if (left && Date.now() - left > CATCH_UP_AFTER_MS) ask();
    };
    ask();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [catchUp]);

  /* A walk seen going and now over says how it ended, whoever ran it: this
     page, another, or the server. A look for new files says so only when it
     brought something. */
  const walking = useRef(new Map<string, { title: string; rescan: boolean; from: number; nodeId: string | null }>());
  useEffect(() => {
    if (!waiting || !stopped) return;
    const before = walking.current;
    const now = new Map<string, { title: string; rescan: boolean; from: number; nodeId: string | null }>();
    for (const mount of waiting as Waiting[]) {
      if (!mount.walking) continue;
      const known = before.get(mount.sourceMountId);
      now.set(mount.sourceMountId, { title: mount.title, rescan: mount.rescan && known?.rescan !== false, from: known?.from ?? mount.fileCount, nodeId: mount.rootNodeId ?? null });
    }
    walking.current = now;
    for (const [id, walk] of before) {
      if (now.has(id)) continue;
      const key = `walk:${id}`;
      const entries = backoff.current ?? {};
      if (entries[key]) {
        delete entries[key];
        writeBackoff(entries);
      }
      const failed = stopped.find((mount) => mount.sourceMountId === id);
      if (failed) {
        toast.error(walk.rescan ? `Spectra can't look in “${walk.title}” for new files` : `“${walk.title}” stopped coming in`, {
          id: `done:${key}`,
          description: "What came in stays. Activity says why.",
          action: {
            label: "Try again",
            onClick: () => void retryWalk({ sourceMountId: id as Id<"sourceMounts"> })
              .then(() => toast.loading(`Adding “${walk.title}” again`, { id: COMING_TOAST, description: "Files already in stay as they are." }))
              .catch((again) => toast.error(reasonOf(again))),
          },
        });
        continue;
      }
      const mount = (waiting as Waiting[]).find((entry) => entry.sourceMountId === id);
      // Deleted or let go of meanwhile: nothing to say.
      if (!mount) continue;
      const found = Math.max(0, mount.fileCount - walk.from);
      if (walk.rescan) {
        if (found) {
          somethingNew("connection");
          toast.success(`${found.toLocaleString()} new ${found === 1 ? "file" : "files"} in “${walk.title}”`, { id: `done:${key}`, action: show(walk.nodeId) });
        }
        continue;
      }
      somethingNew("connection");
      toast.success(`“${walk.title}” is in your Library`, {
        id: `done:${key}`,
        description: [mount.fileCount ? `${mount.fileCount.toLocaleString()} ${mount.fileCount === 1 ? "file" : "files"} synced.` : "", mount.note ?? ""].filter(Boolean).join(" ") || undefined,
        action: show(walk.nodeId),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, stopped]);

  /* What is coming in, followed by one toast until it is all in. Closed by
     hand, it stays closed until something else starts coming in. */
  const coming = useMemo<Coming[]>(() => {
    const now = Date.now();
    const entries = backoff.current ?? {};
    const list: Coming[] = [];
    for (const mount of (waiting ?? []) as Waiting[]) {
      if (!mount.walking || mount.rescan) continue;
      const key = `walk:${mount.sourceMountId}`;
      // Waiting a while after a failure is said once, not followed.
      if (entries[key]?.stopped || Math.max(mount.retryAt ?? 0, entries[key]?.nextAt ?? 0) > now + 60_000) continue;
      list.push({ key, title: mount.title, count: mount.fileCount, noun: "file", nodeId: mount.rootNodeId ?? null });
    }
    for (const job of jobs) {
      if (job.backoff.stopped || job.backoff.nextAt > now + 60_000) continue;
      list.push({ key: `job:${job.id}`, title: job.title, count: job.added, noun: job.kind === "notion" ? "page" : "file", nodeId: job.folderNodeId });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, jobs, tick]);
  const closedFor = useRef<string | null>(null);
  const showing = useRef(false);
  const words = comingWords(coming);
  const set = coming.map((entry) => entry.key).sort().join("|");
  const first = coming.find((entry) => entry.nodeId)?.nodeId ?? null;
  useEffect(() => {
    if (!words) {
      if (showing.current) toast.dismiss(COMING_TOAST);
      showing.current = false;
      closedFor.current = null;
      return;
    }
    if (closedFor.current === set) return;
    showing.current = true;
    toast.loading(words.title, {
      id: COMING_TOAST,
      description: words.description,
      duration: Infinity,
      closeButton: true,
      onDismiss: () => {
        if (showing.current) closedFor.current = set;
      },
      ...(first ? { action: { label: "Show", onClick: (event) => { event.preventDefault(); router.push(libraryHref(first)); } } } : {}),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [words?.title, words?.description, set, first]);

  return null;
}

/** After the second failure in a row: when it tries again (the first waits only a minute). */
function sayWaiting(key: string, title: string, entry: Backoff | undefined) {
  if (!entry || entry.stopped || entry.failures < SAY_FAILURE_FROM || entry.nextAt <= Date.now()) return;
  toast.warning(`“${title}” didn't answer`, {
    id: `wait:${key}`,
    description: `Spectra tries again at ${clock(entry.nextAt)}. What came in stays; Activity shows it.`,
  });
}

/** One round of a job kept in this browser. */
async function runJob(job: ImportJob, show: (nodeId: string | null | undefined) => ToastAction | undefined) {
  const key = `job:${job.id}`;
  try {
    if (job.kind === "folder") {
      const round = await folderRound(job.provider, { connectionId: job.connectionId, walk: job.walk });
      const added = job.added + round.added;
      if (round.more && round.walk) {
        const backoff = afterRound(job.backoff, round.stuck ? "stuck" : "more", Date.now());
        importJobs.update(job.id, { walk: round.walk, added, backoff });
        if (round.stuck) sayWaiting(key, job.title, backoff);
        return;
      }
      importJobs.remove(job.id);
      if (added) somethingNew("import");
      toast.success(`“${job.title}” is in your Library`, {
        id: `done:${key}`,
        description: [`${added.toLocaleString()} ${added === 1 ? "file" : "files"} came in.`, round.note].filter(Boolean).join(" "),
        action: show(job.folderNodeId),
      });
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
    if (added) somethingNew("import");
    toast.success(`“${job.title}” is in your Library`, {
      id: `done:${key}`,
      description: `${added.toLocaleString()} ${added === 1 ? "page" : "pages"} came in.`,
      action: show(job.folderNodeId ?? job.next.rootNodeId),
    });
  } catch (error) {
    const reason = reasonOf(error);
    const backoff = permanent(error) ? { ...job.backoff, stopped: true } : afterRound(job.backoff, "failed", Date.now());
    if (!backoff.stopped) {
      importJobs.update(job.id, { backoff });
      sayWaiting(key, job.title, backoff);
      return;
    }
    // Kept, so Activity can offer it again; said now with the same Try again.
    importJobs.stop(job.id, reason);
    toast.error(`“${job.title}” stopped coming in`, {
      id: `done:${key}`,
      description: `${job.added ? `${job.added.toLocaleString()} came in before it stopped. ` : ""}${reason}`,
      action: { label: "Try again", onClick: () => importJobs.again(job.id) },
    });
  }
}
