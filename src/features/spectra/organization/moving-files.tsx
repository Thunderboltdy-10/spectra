"use client";

import { createContext, useContext, useMemo, useRef, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useBridgeHealth } from "../bridge/use-bridge";
import { useImportJobs } from "../connectors/background-imports";
import type { BridgeActivity } from "../bridge/client";
import { useAuthedArgs } from "../data/use-authed-args";
import { ShelfSection } from "./shelf-fold";

/*
 * What Bridge is moving right now, shown where it lives in the Library: a file
 * still arriving stands as a named skeleton in the folder it is going to, and
 * one already here says it is being brought up to date.
 */

/** As many as are followed at once; the rest are counted. */
const FOLLOWED = 24;
const SHOWN = 6;

type Answer = { nodeId: string | null; placeIds: readonly string[] } | null;
type Arriving = { key: string; name: string; placeIds: readonly string[] };
type Moving = {
  labels: ReadonlyMap<string, string>;
  /** Folders whose adding stopped: the row asks for the person (Activity has Try again). */
  stopped?: ReadonlyMap<string, string>;
  /** Files with no row yet, with the folders they are going under, outermost first. */
  arriving: readonly Arriving[];
  waiting: number;
};
const NONE: Moving = { labels: new Map(), arriving: [], waiting: 0 };
const MovingContext = createContext<Moving>(NONE);

const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

const adding = (count: number) => (count > 0 ? `Adding files, ${count.toLocaleString()} so far` : "Adding files");

/**
 * Folders still filling after the Add sheet closed: a cloud folder's walk
 * (kept on the server) or a copy or Notion tree this browser carries on
 * (connectors/source-walks.tsx). Each says so on its row until it is done.
 */
export function importLabels(
  jobs: ReadonlyArray<{ folderNodeId: string | null; added: number; backoff: { stopped: boolean } }>,
  walks: ReadonlyArray<{ walking: boolean; rescan?: boolean; rootNodeId?: string | null; fileCount: number }>,
) {
  const labels = new Map<string, string>();
  // A quiet look for new files isn't "adding": what it finds shows as it lands.
  for (const walk of walks) if (walk.walking && !walk.rescan && walk.rootNodeId) labels.set(walk.rootNodeId, adding(walk.fileCount));
  for (const job of jobs) if (job.folderNodeId && !job.backoff.stopped) labels.set(job.folderNodeId, adding(job.added));
  return labels;
}

/** Folders whose adding stopped, with what the row says. */
export function stoppedLabels(
  jobs: ReadonlyArray<{ folderNodeId: string | null; backoff: { stopped: boolean } }>,
  walks: ReadonlyArray<{ rootNodeId: string }>,
) {
  const labels = new Map<string, string>();
  const said = "Adding stopped. Try again from Connections, Activity.";
  for (const walk of walks) labels.set(walk.rootNodeId, said);
  for (const job of jobs) if (job.folderNodeId && job.backoff.stopped) labels.set(job.folderNodeId, said);
  return labels;
}

/** What is moving, from what Bridge says and where the Library has it. */
export function movingFrom(items: readonly BridgeActivity[], answers: readonly Answer[], more = 0): Moving {
  const labels = new Map<string, string>();
  const arriving: Arriving[] = [];
  items.forEach((item, index) => {
    const answer = answers[index];
    if (!answer) return;
    if (answer.nodeId) {
      labels.set(answer.nodeId, item.direction === "fromSpectra" ? "Saving to this computer" : "Updating from the file");
    } else if (item.direction === "toSpectra") {
      arriving.push({ key: `${item.grantId}:${item.path}`, name: fileName(item.path), placeIds: answer.placeIds });
      for (const id of answer.placeIds) labels.set(id, "Bringing files in");
    }
  });
  return { labels, arriving, waiting: arriving.length ? more : 0 };
}

/** The files followed, from their key, and the question asked about them. */
function followedQuestion(key: string) {
  const items = (JSON.parse(key) as Array<[string, string, BridgeActivity["direction"]]>).map(
    ([grantId, path, direction]) => ({ grantId, path, direction }) as BridgeActivity,
  );
  return { items, args: { items: items.map((item) => ({ grantId: item.grantId!, relativePath: item.path })) } };
}

export function MovingFilesProvider({ children }: { children: ReactNode }) {
  const { status, reachability } = useBridgeHealth();
  const live = status?.paired && !status.paused && reachability === "connected" ? (status.activity ?? []) : [];
  const files = live.filter((item) => item.grantId && item.path && item.direction !== "scan");
  // What is running leads; the same files keep one question however often Bridge is asked.
  const followed = [...files].sort((a, b) => Number(b.phase === "running") - Number(a.phase === "running")).slice(0, FOLLOWED);
  const key = `${JSON.stringify(followed.map((item) => [item.grantId, item.path, item.direction]))}`;
  const { items, args } = useMemo(() => followedQuestion(key), [key]);
  const answers = useQuery(api.bridge.movingFiles, useAuthedArgs(items.length ? args : "skip", "account"));
  const inbound = (list: readonly BridgeActivity[]) => list.filter((item) => item.direction === "toSpectra").length;
  const more = inbound(files) - inbound(followed);
  // The next files' answer is on its way: what was shown stays until it is here.
  const last = useRef(NONE);
  const value = useMemo(() => (items.length ? (answers ? movingFrom(items, answers, more) : null) : NONE), [items, answers, more]);
  const shown = value ?? last.current;
  last.current = shown;
  const jobs = useImportJobs();
  const walks = useQuery(api.sourceMounts.waiting, useAuthedArgs({}, "account"));
  const stoppedWalks = useQuery(api.sourceMounts.stoppedWalks, useAuthedArgs({}, "account"));
  const withImports = useMemo(() => {
    const filling = importLabels(jobs, walks ?? []);
    const stopped = stoppedLabels(jobs, stoppedWalks ?? []);
    if (!filling.size && !stopped.size) return shown;
    // What Bridge is moving says more about a folder than that it is still filling.
    return { ...shown, labels: new Map([...filling, ...shown.labels]), stopped };
  }, [shown, jobs, walks, stoppedWalks]);
  return <MovingContext.Provider value={withImports}>{children}</MovingContext.Provider>;
}

export function useMovingFiles() {
  const moving = useContext(MovingContext);
  return useMemo(() => ({ labelOf: (nodeId: string) => moving.labels.get(nodeId), stoppedOf: (nodeId: string) => moving.stopped?.get(nodeId) }), [moving]);
}

/** The names arriving straight into a folder (null: the top of the Library); undefined answers none. */
export function useMovingFilesHere(folderId: string | null | undefined) {
  const { arriving } = useContext(MovingContext);
  return useMemo(
    () =>
      folderId === undefined
        ? []
        : arriving.filter((file) => (file.placeIds[file.placeIds.length - 1] ?? null) === folderId).map((file) => file.name),
    [arriving, folderId],
  );
}

/** Everything arriving at or under a folder, as the cards it will be. */
export function ArrivingShelf({ folderId }: { folderId: string | null }) {
  const { arriving, waiting } = useContext(MovingContext);
  const here = folderId === null ? arriving : arriving.filter((file) => file.placeIds.includes(folderId));
  if (!here.length) return null;
  const count = here.length + (folderId === null ? waiting : 0);
  return (
    <div className="library-arriving" role="status" aria-label={`${count} arriving from this computer`}>
      <ShelfSection foldKey="library:arriving" label="Arriving" title="Arriving" count={count}>
        <ul className="library-notes">
          {here.slice(0, SHOWN).map((file) => (
            <li key={file.key} className="library-note-ghost library-note-ghost--named">
              <strong>{file.name}</strong>
              {[92, 78, 60].map((width) => (
                <span key={width} aria-hidden className="block h-2.5 animate-pulse rounded-full bg-[var(--bg-tertiary)]" style={{ width: `${width}%` }} />
              ))}
              <small>From this computer</small>
            </li>
          ))}
        </ul>
        {count > SHOWN ? (
          <p className="mt-3 text-ui text-[var(--text-tertiary)]">And {(count - SHOWN).toLocaleString()} more on the way</p>
        ) : null}
      </ShelfSection>
    </div>
  );
}

export function ArrivingRows({ names }: { names: readonly string[] }) {
  if (!names.length) return null;
  return (
    <ul aria-label="Arriving from this computer">
      {names.map((name, index) => (
        <li key={`${index}:${name}`} className="library-arriving-row text-body">
          <span aria-hidden className="size-[22px] shrink-0 animate-pulse rounded-chip bg-[var(--bg-tertiary)]" />
          <span className="min-w-0 truncate">{name}</span>
          <span className="flex shrink-0 items-center gap-1 text-micro">
            <Icon name="syncing" size={12} />
            Arriving
          </span>
        </li>
      ))}
    </ul>
  );
}
