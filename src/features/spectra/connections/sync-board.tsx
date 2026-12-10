"use client";

import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import { useMutation, useQuery } from "convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import type { IconName } from "@/components/icons/glyphs";
import { KIND_NAME, type CloudBinding, type CloudKind, type CloudProvider } from "../connectors/cloud-links";
import { sourceTint, useConnectedSources, type ConnectedSource } from "../organization/connected-section";
import { useHub } from "../devices/hub-context";
import { visibleDone, type QueueItem } from "../devices/hub-model";
import { QueueButtons, QueueGlyph, shortWhen } from "../devices/sections/queue-ui";
import { SyncStateMark } from "../sync/sync-state-mark";
import { cueFromBinding } from "../sync/states";
import { plural, type AccountOverview } from "./model";
import { syncNowFailure } from "../sync/manual-sync";
import { moveProgress } from "../devices/work-home-choice";
import { importJobs, useImportJobs } from "../connectors/background-imports";

/*
 * Connections › Activity (03): not a log of everything, but what is still on
 * its way and what arrived last, from every computer and account. What waits
 * for a person comes first, with the button that settles it. Then a narrow
 * live margin (what is moving, and when each connection last brought
 * something in) beside the history, a day at a time. Each line opens its file.
 */

type CloudRow = {
  _id: string;
  workId: string;
  title: string;
  connectionId: string;
  provider: CloudProvider;
  kind: CloudKind;
  state: CloudBinding["state"];
  pull: boolean;
  push: boolean;
  lastError?: string;
  syncedAt?: number;
  at: number;
};

type Line = {
  id: string;
  title: string;
  reason: string;
  sourceKey: string;
  at?: number;
  href?: string;
  progress?: { synced: number; total: number };
  queue?: QueueItem;
  cloud?: { row: CloudRow; account?: AccountOverview };
  /** What settles it, said back when done. */
  actions?: Array<{ label: string; primary?: boolean; run: () => Promise<unknown> | void; done: string }>;
};

const RECENT_SHOWN = 30;
const WAY_SHOWN = 12;

export function SyncBoard() {
  const hub = useHub();
  const sources = useConnectedSources();
  const feed = useQuery(api.cloudConnections.activity, {}) as { rows: CloudRow[]; more: boolean } | undefined;
  const overview = useQuery(api.cloudConnections.overview, {}) as { connections: AccountOverview[] } | undefined;
  const move = useQuery(api.deviceMoves.current, {});
  const walks = useQuery(api.sourceMounts.waiting, {});
  const stoppedWalks = useQuery(api.sourceMounts.stoppedWalks, {});
  const retryWalk = useMutation(api.connectionDetails.retryWalk);
  const jobs = useImportJobs();
  const [only, setOnly] = useState<string | null>(null);

  const known = useMemo(() => {
    const map = new Map<string, ConnectedSource>();
    for (const source of (sources?.sources ?? []) as ConnectedSource[]) map.set(source.key, source);
    return map;
  }, [sources]);
  const accounts = useMemo(() => new Map((overview?.connections ?? []).map((account) => [account._id, account])), [overview]);

  // A computer's queue names it; its connection key is its cloud id.
  const computerKey = useMemo(() => {
    const byName = new Map<string, string>();
    for (const device of [...(hub.here ? [hub.here] : []), ...hub.model.others]) if (device.id) byName.set(device.name, `computer:${device.id}`);
    return (name?: string) => (name ? byName.get(name) : undefined) ?? (hub.here?.id ? `computer:${hub.here.id}` : "computer:this");
  }, [hub.here, hub.model.others]);

  const fromQueue = (item: QueueItem): Line => ({
    id: `q:${item.id}`,
    title: item.title,
    // A computer that can't be reached says why and what to do.
    reason: item.way === "offline" && item.detail ? item.detail : item.reason,
    sourceKey: computerKey(item.computer),
    at: item.at,
    progress: item.progress,
    queue: item,
  });
  const fromCloud = (row: CloudRow): Line => ({
    id: `c:${row._id}`,
    title: row.title,
    reason: row.state === "settled" ? `${KIND_NAME[row.kind]} synced` : row.state === "parked" ? "Stopped" : row.state === "sending" ? "Sending" : "Waiting its turn",
    sourceKey: `cloud:${row.connectionId}`,
    at: row.at,
    href: `/library/${encodeURIComponent(row.workId)}`,
    cloud: { row, account: accounts.get(row.connectionId) },
  });

  // A switch of where artifacts are kept moves the whole library: it shows here while it goes, and once it's done.
  const moveLine: Line | null = (() => {
    if (!move || (move.state === "done" && !move.moved)) return null;
    const told = moveProgress(move);
    const toCloud = move.to === "cloud";
    return {
      id: `move:${move.key}`,
      title: told.done
        ? toCloud
          ? "Your artifacts moved online"
          : "Your artifacts moved to this computer"
        : toCloud
          ? "Moving your artifacts online"
          : "Moving your artifacts to this computer",
      reason: told.words,
      sourceKey: hub.here?.id ? `computer:${hub.here.id}` : "computer:this",
      at: move.updatedAt,
      href: "/connections/settings",
      ...(told.done || told.share === null ? {} : { progress: { synced: move.moved + move.stayed + move.left, total: move.total ?? 0 } }),
    };
  })();
  // A folder still coming in after the Add sheet closed (connectors/source-walks.tsx).
  const filling = (title: string, count: number, retryAt: number | null | undefined) =>
    retryAt && retryAt > Date.now()
      ? `Didn't answer; tries again at ${new Date(retryAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
      : count > 0 ? `Adding files, ${count.toLocaleString()} so far` : `Adding files from ${title}`;
  const importLines: Line[] = [
    ...(walks ?? []).filter((walk) => walk.walking && !walk.rescan).map((walk) => ({
      id: `walk:${walk.sourceMountId}`,
      title: walk.title,
      reason: filling(walk.title, walk.fileCount, walk.retryAt),
      sourceKey: `cloud:${walk.connectionId}`,
      at: walk.seenAt,
      ...(walk.rootNodeId ? { href: `/library?nodeId=${encodeURIComponent(walk.rootNodeId)}` } : {}),
    })),
    ...jobs.filter((job) => !job.backoff.stopped).map((job) => ({
      id: `job:${job.id}`,
      title: job.title,
      reason: filling(job.title, job.added, job.backoff.nextAt),
      sourceKey: `cloud:${job.connectionId}`,
      ...(job.folderNodeId ? { href: `/library?nodeId=${encodeURIComponent(job.folderNodeId)}` } : {}),
    })),
  ];
  // Adding that stopped after its tries: here with Try again, as well as on the account's row.
  const stoppedLines: Line[] = [
    ...(stoppedWalks ?? []).map((walk) => ({
      id: `stopped:${walk.sourceMountId}`,
      title: walk.title,
      reason: `Adding stopped after six tries${walk.fileCount ? `, with ${walk.fileCount.toLocaleString()} ${walk.fileCount === 1 ? "file" : "files"} in` : ""}. What came in stays.`,
      sourceKey: `cloud:${walk.connectionId}`,
      at: walk.at,
      href: `/library?nodeId=${encodeURIComponent(walk.rootNodeId)}`,
      actions: [{ label: "Try again", primary: true, run: () => retryWalk({ sourceMountId: walk.sourceMountId }), done: `Adding “${walk.title}” again. Files already in stay as they are.` }],
    })),
    ...jobs.filter((job) => job.backoff.stopped).map((job) => ({
      id: `stopped-job:${job.id}`,
      title: job.title,
      reason: `Stopped coming in${job.added ? ` after ${job.added.toLocaleString()}` : ""}. ${job.stoppedBecause ?? ""}`.trim(),
      sourceKey: `cloud:${job.connectionId}`,
      at: job.stoppedAt,
      ...(job.folderNodeId ? { href: `/library?nodeId=${encodeURIComponent(job.folderNodeId)}` } : {}),
      actions: [
        { label: "Try again", primary: true, run: () => importJobs.again(job.id), done: `Bringing in “${job.title}” again.` },
        { label: "Leave it", run: () => importJobs.remove(job.id), done: `Left “${job.title}” as it is. What came in stays.` },
      ],
    })),
  ];
  const cloudRows = feed?.rows ?? [];
  const waiting = [...stoppedLines, ...hub.queue.needs.map(fromQueue)];
  const onTheWay = [
    ...(moveLine && move?.state !== "done" ? [moveLine] : []),
    ...importLines,
    ...hub.queue.now.map(fromQueue),
    ...hub.queue.next.map(fromQueue),
    ...cloudRows.filter((row) => row.state !== "settled").map(fromCloud),
  ];
  const recent = [
    ...(moveLine && move?.state === "done" ? [moveLine] : []),
    ...visibleDone(hub.queue, hub.here?.syncLog ?? [], false).map(fromQueue),
    ...cloudRows.filter((row) => row.state === "settled").map(fromCloud),
  ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));

  // Filter chips only for sources that have something here.
  const present = new Set([...waiting, ...onTheWay, ...recent].map((line) => line.sourceKey));
  const chips = [...known.values()].filter((source) => present.has(source.key));
  // A chosen source that has nothing left here (or no chip to undo it) stops filtering.
  const active = only && chips.length > 1 && chips.some((source) => source.key === only) ? only : null;
  const keep = (line: Line) => !active || line.sourceKey === active;
  const shownWaiting = waiting.filter(keep);
  const shownWay = onTheWay.filter(keep);
  const shownRecent = recent.filter(keep);
  const today = hub.queue.today.up + hub.queue.today.down + cloudRows.filter((row) => row.state === "settled" && row.syncedAt && isToday(row.syncedAt)).length;
  const loading = feed === undefined || sources === undefined;

  // The history, a day at a time: Today, Yesterday, then the date.
  const days = byDay(shownRecent.slice(0, RECENT_SHOWN));
  // When each connection last brought something in, from what is listed here.
  const lastBySource = (() => {
    const seen = new Map<string, { source: ConnectedSource; at: number; today: number }>();
    for (const line of recent) {
      const source = known.get(line.sourceKey);
      if (!source || !line.at) continue;
      const entry = seen.get(source.key) ?? { source, at: line.at, today: 0 };
      entry.at = Math.max(entry.at, line.at);
      if (isToday(line.at)) entry.today += 1;
      seen.set(source.key, entry);
    }
    return [...seen.values()].sort((a, b) => b.at - a.at);
  })();

  return (
    <div className="cx-board" data-spectra-section="activity" aria-busy={loading || undefined}>
      <p className="cx-sentence" role="status" data-line={waiting.length ? "needs-you" : onTheWay.length ? "syncing" : "synced"}>
        {loading
          ? " "
          : [
              waiting.length ? `${plural(waiting.length, "thing")} wait${waiting.length === 1 ? "s" : ""} for you.` : "",
              onTheWay.length ? `${plural(onTheWay.length, "file")} on ${onTheWay.length === 1 ? "its" : "their"} way.` : waiting.length ? "" : "Everything is sent.",
              today ? `${today} synced today.` : "",
            ]
              .filter(Boolean)
              .join(" ")}
      </p>

      {chips.length > 1 ? (
        <div className="cx-filter" role="group" aria-label="Show activity from">
          <button type="button" className="cx-filter-chip" aria-pressed={!active} onClick={() => setOnly(null)}>
            Everything
          </button>
          {chips.map((source) => (
            <button
              key={source.key}
              type="button"
              className="cx-filter-chip"
              aria-pressed={active === source.key}
              style={{ "--cx-tint": sourceTint(source) } as CSSProperties}
              onClick={() => setOnly(active === source.key ? null : source.key)}
            >
              <Icon name={source.glyph} size={12} />
              {source.name}
            </button>
          ))}
        </div>
      ) : null}

      {shownWaiting.length ? (
        <section className="cx-lane cx-lane--needs" aria-labelledby="cx-lane-needs">
          <h2 id="cx-lane-needs" className="cx-heading">
            <Icon name="needsYou" size={14} accent="var(--warning)" />
            Waiting for you
            <span className="cx-lane-count">{shownWaiting.length}</span>
          </h2>
          <ul className="cx-lane-list">
            {shownWaiting.map((line) => (
              <BoardRow key={line.id} line={line} source={known.get(line.sourceKey)} now={hub.now} withActions />
            ))}
          </ul>
        </section>
      ) : null}

      <div className="cx-lanes">
        <aside className="cx-now" aria-label="Now">
          <section className="cx-lane" aria-labelledby="cx-lane-way" data-lane="way">
            <h2 id="cx-lane-way" className="cx-heading">
              <Icon name="syncing" size={14} animate={hub.queue.now.length > 0} />
              On its way
              {shownWay.length ? <span className="cx-lane-count">{shownWay.length}</span> : null}
            </h2>
            {loading ? (
              <div className="cx-lane-ghost" data-life-ghost aria-hidden />
            ) : shownWay.length ? (
              <ul className="cx-lane-list">
                {shownWay.slice(0, WAY_SHOWN).map((line) => (
                  <BoardRow key={line.id} line={line} source={known.get(line.sourceKey)} now={hub.now} />
                ))}
              </ul>
            ) : (
              <p className="cx-lane-empty">
                <Icon name="done" size={16} />
                Everything is sent.
              </p>
            )}
            {shownWay.length > WAY_SHOWN ? <p className="cx-quiet">And {shownWay.length - WAY_SHOWN} more after these.</p> : null}
          </section>
          {!loading && lastBySource.length ? (
            <section className="cx-lane" aria-labelledby="cx-lane-last">
              <h2 id="cx-lane-last" className="cx-heading">
                Last synced
              </h2>
              <ul className="cx-last">
                {lastBySource.map(({ source, at, today: count }) => (
                  <li key={source.key} className="cx-last-row" data-dim={(active && active !== source.key) || undefined}>
                    <span className="cx-last-glyph" aria-hidden style={{ "--cx-tint": sourceTint(source) } as CSSProperties}>
                      <Icon name={source.glyph} size={13} />
                    </span>
                    <span className="cx-last-name">{source.name}</span>
                    <span className="cx-last-when">
                      {count ? <span className="cx-last-count">{count} today</span> : null}
                      <time dateTime={new Date(at).toISOString()}>{shortWhen(at, hub.now)}</time>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>

        <section className="cx-lane cx-ledger" aria-labelledby="cx-lane-recent" data-lane="recent">
          <h2 id="cx-lane-recent" className="sr-only">
            Synced lately
          </h2>
          {loading ? (
            <div className="cx-lane-ghost" data-life-ghost aria-hidden />
          ) : days.length ? (
            days.map((day) => (
              <section key={day.key} className="cx-day" aria-labelledby={`cx-day-${day.key}`}>
                <h3 id={`cx-day-${day.key}`} className="cx-day-head">
                  {day.label}
                  <span className="cx-day-count">{day.lines.length.toLocaleString()} synced</span>
                </h3>
                <ol className="cx-day-list">
                  {day.lines.map((line) => (
                    <BoardRow key={line.id} line={line} source={known.get(line.sourceKey)} now={hub.now} clock={!day.today} />
                  ))}
                </ol>
              </section>
            ))
          ) : (
            <p className="cx-lane-empty">
              Nothing has synced yet.{" "}
              <Link href="/connections?add=1" className="cx-link">
                Add a connection
              </Link>
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function BoardRow({
  line,
  source,
  now,
  withActions,
  clock,
}: {
  line: Line;
  source?: ConnectedSource;
  now: number;
  withActions?: boolean;
  /** Under a past day's heading the time of day says more than "28 Nov" again. */
  clock?: boolean;
}) {
  const tint = source ? sourceTint(source) : "var(--text-tertiary)";
  const glyph: IconName = source?.glyph ?? (line.sourceKey.startsWith("computer:") ? "computer" : "link");
  const share = line.progress && line.progress.total > 0 ? Math.min(1, line.progress.synced / line.progress.total) : null;
  const body = (
    <>
      <span className="cx-board-tile" aria-hidden style={{ "--cx-tint": tint } as CSSProperties}>
        <Icon name={glyph} size={12} />
      </span>
      <span className="cx-board-text">
        <span className="cx-board-title">{line.title}</span>
        <span className="cx-board-reason">
          {line.reason}
          {source && source.name !== line.title ? <span className="cx-board-from">{source.name}</span> : null}
        </span>
        {share !== null ? (
          <span className="cx-board-progress" aria-label={`${line.progress!.synced} of ${line.progress!.total}`}>
            <span style={{ width: `${Math.round(share * 100)}%` }} />
          </span>
        ) : null}
      </span>
      {line.queue ? (
        <QueueGlyph item={line.queue} />
      ) : line.cloud && line.cloud.row.state !== "settled" ? (
        <SyncStateMark
          cue={cueFromBinding({
            state: line.cloud.row.state,
            pull: line.cloud.row.pull,
            push: line.cloud.row.push,
            lastError: line.cloud.row.lastError,
            syncedAt: line.cloud.row.syncedAt,
            connectionState: line.cloud.account?.state ?? "active",
          } as CloudBinding)}
        />
      ) : null}
      <time className="cx-board-when" dateTime={line.at ? new Date(line.at).toISOString() : undefined}>
        {line.at ? (clock ? new Date(line.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : shortWhen(line.at, now)) : ""}
      </time>
    </>
  );
  return (
    <li
      className="cx-board-row"
      data-moving={line.queue?.column === "now" || line.cloud?.row.state === "sending" || Boolean(line.progress) || undefined}
    >
      {line.href ? (
        <Link href={line.href} className="cx-board-main">
          {body}
        </Link>
      ) : (
        <span className="cx-board-main">{body}</span>
      )}
      {withActions && line.queue ? <QueueButtons item={line.queue} size="xs" /> : null}
      {withActions && line.actions ? <LineActions actions={line.actions} /> : null}
      {!withActions && line.queue && tryNow(line.queue) ? <QueueButtons item={tryNow(line.queue)!} size="xs" /> : null}
      {line.cloud && cloudRetrying(line.cloud) ? <CloudTryNow workId={line.cloud.row.workId} /> : null}
    </li>
  );
}

/** A line's own buttons: each says what it did, or why it couldn't. */
function LineActions({ actions }: { actions: NonNullable<Line["actions"]> }) {
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <span className="hub-actions">
      {actions.map((action) => (
        <Button
          key={action.label}
          variant={action.primary ? "primary" : "secondary"}
          size="sm"
          className="hub-action-xs"
          disabled={busy !== null}
          onClick={() => {
            setBusy(action.label);
            void Promise.resolve()
              .then(action.run)
              .then(() => toast.success(action.done))
              .catch((error) => toast.error(syncNowFailure(error, "That didn't work. Try again.")))
              .finally(() => setBusy(null));
          }}
        >
          {busy === action.label ? <Icon name="syncing" size={14} animate /> : null}
          {action.label}
        </Button>
      ))}
    </span>
  );
}

/** A row waiting for its next try keeps only its Try now here: the rest of its buttons live on the Devices page. */
function tryNow(item: QueueItem): QueueItem | null {
  const actions = item.actions.filter((action) => action.label === "Try now");
  return actions.length ? { ...item, actions } : null;
}

/** A link waiting after a failed send, or given up, while its account still works. */
function cloudRetrying(cloud: NonNullable<Line["cloud"]>) {
  const { row, account } = cloud;
  if ((account?.state ?? "active") !== "active") return false;
  if (row.state === "parked") return !row.lastError?.startsWith("REMOTE_TRASHED") && row.lastError !== "CONNECTION_REVOKED";
  return row.state === "waiting" && Boolean(row.lastError) && row.lastError !== "SYNC_BUDGET";
}

/** Sync now for one link: goes at once, counted on its own and never as one of the automatic tries. */
function CloudTryNow({ workId }: { workId: string }) {
  const syncNow = useMutation(api.cloudConnections.syncNow);
  const [busy, setBusy] = useState(false);
  return (
    <span className="hub-actions">
      <Button
        variant="primary"
        size="sm"
        className="hub-action-xs"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void syncNow({ workId: workId as Id<"spectraArtifacts"> })
            .then(() => toast.success("Syncing it now."))
            .catch((error) => toast.error(syncNowFailure(error, "Syncing didn't start. Try again.")))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? <Icon name="syncing" size={14} animate /> : null}
        Try now
      </Button>
    </span>
  );
}

type Day = { key: string; label: string; today: boolean; lines: Line[] };

/** Lines already newest first, cut into days. */
function byDay(lines: Line[]): Day[] {
  const days: Day[] = [];
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString();
  for (const line of lines) {
    const date = new Date(line.at ?? 0);
    const key = date.toDateString();
    let day = days[days.length - 1];
    if (!day || day.key !== key) {
      const today = key === now.toDateString();
      const label = today
        ? "Today"
        : key === yesterday
          ? "Yesterday"
          : date.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
      day = { key, label, today, lines: [] };
      days.push(day);
    }
    day.lines.push(line);
  }
  return days;
}

function isToday(at: number) {
  return new Date(at).toDateString() === new Date().toDateString();
}
