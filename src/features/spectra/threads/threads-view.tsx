"use client";

import { objectAttrs } from "@/components/ui/spectra-targets";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { SearchField } from "@/components/ui/search-field";
import { formatRelativeTime } from "../components/spectra-view-model";
import { getSpectraThreads, keptSpectraThreads, type SpectraThread } from "../data/api";
import { spectraBus } from "../events";
import { isAskingRunStatus, isWorkingRunStatus, useRunTabs } from "../island/run-tabs";
import { useLifeArrival, useLifeDeparture } from "../life/use-life";
import { plainTextFromStored } from "../rich-content/adapters";
import { useThreadSearch } from "../semantic/use-semantic";
import type { ClassIdentity } from "../../../../shared/class-identity";
import { inkStyle, useClassBook } from "../school/use-class-book";
import { useWorkChat } from "../work-units/use-work-chat";
import { groupByWork, groupThreads, matchThreads, threadClass, threadHeading, type ThreadGroup, type WorkRow } from "./threads-model";
import { OrderMenu } from "./order-menu";
import { useListedWorks, useThreadOrder } from "./work-list";
import { WorkingMark } from "@/components/ui/skeleton";

/*
 * Every conversation, findable (SHELL.md, "The threads view"). One browser
 * serves the places a thread is looked for: the chat page's column and the
 * island's thread switcher. Search reads meaning first (the semantic layer)
 * and falls back to the words, so "that chat about cell energy" finds the
 * photosynthesis thread. Without a query they stand by work: each work once,
 * with the conversations from before it folded under it, then the threads
 * that belong to none by when they were last touched; or all of them by date.
 */

export const THREAD_ROW_BARS = "[data-row-title], [data-row-summary]";
const ROW_FIGURE = { bars: THREAD_ROW_BARS };

/** `focusSearch` can hand over a query, e.g. from a "search threads" command. */
export type ThreadsBrowserHandle = { focusSearch: (query?: string) => void };

export const ThreadsBrowser = forwardRef<
  ThreadsBrowserHandle,
  {
    /** The thread open beside the browser, drawn as chosen. */
    selectedId?: string | null;
    onChoose: (thread: SpectraThread, row: HTMLElement) => void;
    /** The thread the pointer or the keyboard is on, for a preview beside the list. */
    onPoint?: (thread: SpectraThread) => void;
    /** Takes a thread off the island (its tab), keeping the thread: offered on the rows that have a tab. */
    onRemoveFromIsland?: (thread: SpectraThread) => void;
    /** What the search starts with (a query handed over from elsewhere). */
    initialQuery?: string;
    /** Only the threads of this class or workspace. */
    workspaceId?: string;
    autoFocus?: boolean;
    /** Room under the list, e.g. to scroll clear of the island. */
    listClassName?: string;
    className?: string;
  }
>(function ThreadsBrowser({ selectedId, onChoose, onPoint, onRemoveFromIsland, initialQuery = "", workspaceId, autoFocus, listClassName, className }, ref) {
  const fieldRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [threads, setThreads] = useState<SpectraThread[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const tabs = useRunTabs();
  const book = useClassBook();
  const search = useThreadSearch(query, { limit: 30 });

  useImperativeHandle(
    ref,
    () => ({
      focusSearch: (next) => {
        if (next !== undefined) setQuery(next);
        fieldRef.current?.focus({ preventScroll: true });
      },
    }),
    [],
  );

  // The newest page first; older ones as the list is scrolled to its end. A change reads the newest page again
  // and keeps the older rows it does not reach, so a long history is read once, not on every change.
  const [cursor, setCursor] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    void getSpectraThreads()
      .then(({ threads: rows, nextCursor }) => {
        setThreads((current) => mergeNewest(current, rows));
        setCursor((known) => (known && rows.length ? known : nextCursor ?? null));
        setLoaded(true);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    // The list as last read shows at once; the fresh page replaces it.
    const kept = keptSpectraThreads();
    if (kept) {
      setThreads((current) => (current.length ? current : kept.threads));
      setLoaded(true);
    }
    load();
    return spectraBus.on("threads.changed", load);
  }, [load]);
  const loadOlder = useCallback(() => {
    if (!cursor || more) return;
    setMore(true);
    void getSpectraThreads({ cursor })
      .then(({ threads: rows, nextCursor }) => {
        setThreads((current) => [...current, ...rows.filter((row) => !current.some((known) => known._id === row._id))]);
        setCursor(nextCursor ?? null);
      })
      .catch(() => undefined)
      .finally(() => setMore(false));
  }, [cursor, more]);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const end = endRef.current;
    if (!end || !cursor) return;
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && loadOlder(), { rootMargin: "320px" });
    observer.observe(end);
    return () => observer.disconnect();
  }, [cursor, loadOlder, loaded]);

  useEffect(() => {
    if (autoFocus) fieldRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  const activeIds = useMemo(() => new Set(tabs.filter((tab) => isWorkingRunStatus(tab.run.status) || tab.helpers?.length).map((tab) => tab.threadId)), [tabs]);
  const askingIds = useMemo(() => new Set(tabs.filter((tab) => isAskingRunStatus(tab.run.status)).map((tab) => tab.threadId)), [tabs]);
  const islandIds = useMemo(() => new Set(tabs.map((tab) => tab.threadId)), [tabs]);
  // A place's threads are read from the same pages; scrolling on reads older ones in.
  const listed = useMemo(
    () => (workspaceId ? threads.filter((thread) => threadInWorkspace(thread, workspaceId)) : threads),
    [threads, workspaceId],
  );
  const works = useListedWorks();
  const chat = useWorkChat();
  const [chosenOrder, setOrder] = useThreadOrder();
  // In one place, what was said there is what is looked for, whatever work it belongs to.
  const order = workspaceId ? "date" : chosenOrder;
  const byWork = useMemo(() => (order === "work" ? groupByWork(listed, works ?? []) : null), [listed, order, works]);
  // One waiting for the person stands with those moving: both are not over yet.
  const goingIds = useMemo(() => new Set([...activeIds, ...askingIds]), [activeIds, askingIds]);
  const groups = useMemo(() => groupThreads(byWork?.loose ?? listed, { activeIds: goingIds, artifacts: !byWork }), [byWork, goingIds, listed]);
  const byId = useMemo(() => new Map(listed.map((thread) => [thread._id, thread])), [listed]);

  const searching = query.trim().length > 0;
  const found: ThreadGroup | null = useMemo(() => {
    if (!searching) return null;
    const semantic = search.results
      .map((result) =>
        result.anchor.kind === "thread" ? { thread: byId.get(result.anchor.threadId) ?? (workspaceId ? undefined : foundThread(result.anchor.threadId, result.title, result.updatedAt)), snippet: result.snippet } : null,
      )
      // In one place, a match whose thread is not known to be there is left out.
      .filter((hit): hit is { thread: SpectraThread; snippet: string } => Boolean(hit?.thread));
    const rows = semantic.length ? semantic.map((hit) => ({ ...hit.thread, previewText: hit.snippet || hit.thread.previewText })) : matchThreads(listed, query);
    return { key: "found", title: search.status === "loading" && !rows.length ? "Searching" : "Best matches", threads: rows };
  }, [byId, listed, query, search.results, search.status, searching, workspaceId]);

  const shown = found ? [found] : groups;
  const workRows = found ? [] : (byWork?.works ?? []);
  const row = (thread: SpectraThread) => (
    <ThreadRow
      thread={thread}
      active={activeIds.has(thread._id)}
      asking={askingIds.has(thread._id)}
      selected={thread._id === selectedId}
      identity={threadClass(thread, book.named)}
      onChoose={onChoose}
      onPoint={onPoint}
      onIsland={islandIds.has(thread._id)}
      onRemove={onRemoveFromIsland && islandIds.has(thread._id) && !goingIds.has(thread._id) ? onRemoveFromIsland : undefined}
      departs={!searching}
    />
  );

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <SearchField
        ref={fieldRef}
        value={query}
        onChange={setQuery}
        clearable={false}
        onKeyDown={(event) => {
          if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }
        }}
        label="Search threads"
        placeholder="Search threads by topic or words"
        className="mx-3 shrink-0"
        trailing={
          search.degraded && searching ? (
            <Tooltip label="Matching words only right now">
              <span className="size-1.5 rounded-full bg-[var(--warning)]" />
            </Tooltip>
          ) : workspaceId || searching ? null : (
            <OrderMenu order={order} onOrder={setOrder} />
          )
        }
      />
      <div className={cn("spectra-thin-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pt-2", listClassName)}>
        {failed ? (
          <div className="px-3 py-8 text-center text-caption text-[var(--text-secondary)]">
            Couldn&apos;t load your threads.{" "}
            <button type="button" onClick={load} className="font-medium text-[var(--text-primary)] underline underline-offset-2">
              Try again
            </button>
          </div>
        ) : !loaded ||
          (order === "work" && !works && !searching) ||
          (searching && search.status === "loading" && !found?.threads.length) ||
          // A place whose threads are further back than the pages read so far.
          (workspaceId && cursor && !listed.length) ? (
          // A ghost of what is coming, never "nothing matches" before the answer is in.
          <div data-life-ghost className="space-y-1 px-1 py-1" role="status" aria-label={loaded ? "Searching threads" : "Loading threads"}>
            {Array.from({ length: loaded ? 3 : 7 }, (_, index) => (
              <ThreadRowGhost key={index} index={index} />
            ))}
          </div>
        ) : !workRows.length && shown.every((group) => !group.threads.length) ? (
          <p className="px-3 py-10 text-center text-caption text-[var(--text-tertiary)]">
            {searching
              ? `No thread matches “${query.trim()}”.`
              : workspaceId
                ? "No threads here yet. Ask from this place and the thread stays with it."
                : "Your threads will appear here."}
          </p>
        ) : (
          <>
          {workRows.length ? (
            <section className="mb-2" aria-label="Work">
              <h3 className="px-2 pb-1 pt-2 text-micro font-medium text-[var(--text-tertiary)]">Work</h3>
              <ul>
                {workRows.map((work) => (
                  <WorkThreads
                    key={work.id}
                    work={work}
                    active={Boolean(work.threadId && activeIds.has(work.threadId))}
                    asking={Boolean(work.threadId && askingIds.has(work.threadId))}
                    selected={Boolean(work.threadId) && work.threadId === selectedId}
                    onIsland={Boolean(work.threadId && islandIds.has(work.threadId))}
                    // Every work shows something, also one whose chat isn't among the threads read so far, or is still empty.
                    onPoint={onPoint ? () => onPoint(work.thread ?? foundThread(work.threadId ?? "", work.title, work.at)) : undefined}
                    onChoose={async (element) => {
                      if (work.thread) return onChoose(work.thread, element);
                      // Nothing was said in it yet: its chat is made now.
                      const made = await chat.find(work.id);
                      if (made) onChoose(foundThread(made.threadId, made.title, Date.now()), element);
                    }}
                    row={row}
                  />
                ))}
              </ul>
            </section>
          ) : null}
          {shown.map((group) =>
            group.threads.length ? (
              <section key={group.key} className="mb-2">
                <h3 className="flex items-center gap-1.5 px-2 pb-1 pt-2 text-micro font-medium text-[var(--text-tertiary)]">
                  {group.key.startsWith("artifact:") ? <Icon name="document" size={12} /> : null}
                  <span className="truncate">{group.title}</span>
                </h3>
                <ul>
                  {group.threads.map((thread) => (
                    <li key={`${group.key}:${thread._id}`}>
                      {row(thread)}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}
          </>
        )}
        {cursor && !searching ? <div ref={endRef} aria-hidden className="h-px" /> : null}
      </div>
    </div>
  );
});

/** The newest page over the rows already known: rows it covers are replaced (or gone), older ones stay. */
function mergeNewest(current: SpectraThread[], newest: SpectraThread[]) {
  if (!current.length || !newest.length) return newest.length ? newest : current;
  const oldest = newest.reduce((low, row) => Math.min(low, row.updatedAt), Infinity);
  const fresh = new Set(newest.map((row) => row._id));
  return [...newest, ...current.filter((row) => !fresh.has(row._id) && row.updatedAt < oldest)];
}

/** A thread search found beyond the pages read so far: enough of it to show and open. */
function foundThread(threadId: string, title: string, updatedAt = 0): SpectraThread {
  return { _id: threadId, title, origin: "chat", status: "active", createdAt: updatedAt, updatedAt };
}

/** A work among the threads: its one chat, with the conversations from before folded under it. */
function WorkThreads({ work, active, asking, selected, onIsland, onChoose, onPoint, row }: { work: WorkRow; active: boolean; asking: boolean; selected: boolean; onIsland: boolean; onChoose: (row: HTMLElement) => void; onPoint?: () => void; row: (thread: SpectraThread) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const summary = plainTextFromStored(work.thread?.summaryShort || work.thread?.previewText || "");
  return (
    <li>
      <button type="button" data-thread-row data-work-row className="thread-row group" aria-current={selected ? "page" : undefined} title={work.title} onClick={(event) => onChoose(event.currentTarget)} onPointerEnter={onPoint} onFocus={onPoint} data-on-island={onIsland || undefined}>
        <span className="thread-row-work">{active ? <WorkingMark /> : <Icon name="work" size={16} />}</span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span data-row-title className="thread-row-title">{work.title}</span>
            {onIsland ? <OnIsland /> : null}
            <RowTime asking={asking} at={work.at} />
          </span>
          <span data-row-summary className="thread-row-summary">{work.done ? "Completed" : summary || "Nothing said here yet."}</span>
        </span>
      </button>
      {work.earlier.length ? (
        <div className="thread-earlier">
          <button type="button" className="thread-earlier-fold" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
            <Icon name="chevronRight" size={12} />
            {work.earlier.length === 1 ? "1 earlier chat" : `${work.earlier.length} earlier chats`}
          </button>
          {open ? <ul>{work.earlier.map((thread) => <li key={thread._id}>{row(thread)}</li>)}</ul> : null}
        </div>
      ) : null}
    </li>
  );
}

const OnIsland = () => (
  <span className="thread-row-island" title="On your island">
    <span aria-hidden className="thread-row-island-tab" />
    <span className="sr-only">On your island</span>
  </span>
);

/** When it was last touched, or that it waits for the person. */
const RowTime = ({ asking, at }: { asking: boolean; at: number }) => (
  <span data-row-time data-waiting={asking || undefined} className="thread-row-time">
    {asking ? "Waiting" : formatRelativeTime(at)}
  </span>
);

/** The shape a row will have, so the list never jumps when it arrives. */
function ThreadRowGhost({ index }: { index: number }) {
  return (
    <div className="flex items-start gap-2.5 rounded-control px-2 py-2" style={{ animationDelay: `${index * 60}ms` }}>
      <span data-life-ghost-bar className="mt-0.5 size-4 shrink-0 animate-pulse rounded-full bg-[var(--bg-tertiary)]" />
      <span className="min-w-0 flex-1 space-y-1.5">
        <span data-life-ghost-bar className="block h-3 animate-pulse rounded-full bg-[var(--bg-tertiary)]" style={{ width: `${62 + ((index * 17) % 30)}%` }} />
        <span data-life-ghost-bar className="block h-2.5 animate-pulse rounded-full bg-[var(--bg-secondary)]" style={{ width: `${48 + ((index * 23) % 40)}%` }} />
      </span>
    </div>
  );
}

/**
 * A conversation that moves to another group (a new message brings it to
 * Today) travels there (LIFE.md, Move); one removed while the list is plain
 * parts where it was. Narrowing a search is a filter, not a removal: it stays
 * quiet.
 */
function ThreadRow({
  thread,
  active,
  asking,
  selected,
  identity,
  onChoose,
  onPoint,
  onIsland,
  onRemove,
  departs,
}: {
  thread: SpectraThread;
  active: boolean;
  /** Stopped at a question for the person. */
  asking: boolean;
  selected: boolean;
  /** The class it worked in, drawn as the row's mark. */
  identity: ClassIdentity | null;
  onChoose: (thread: SpectraThread, row: HTMLElement) => void;
  onPoint?: (thread: SpectraThread) => void;
  /** It has a tab on the island: marked, so the island is easy to tidy from here. */
  onIsland: boolean;
  onRemove?: (thread: SpectraThread) => void;
  departs: boolean;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const lifeKey = `thread:${thread._id}`;
  useLifeArrival(ref, lifeKey, undefined, ROW_FIGURE);
  useLifeDeparture(ref, departs, ROW_FIGURE, lifeKey);
  const artifacts = thread.contexts?.artifacts ?? [];
  const heading = threadHeading(thread.title, plainTextFromStored(thread.summaryShort || thread.previewText || ""));
  return (
    <button
      ref={ref}
      type="button"
      data-thread-row
      {...objectAttrs("thread", thread._id)}
      aria-current={selected ? "page" : undefined}
      title={thread.title}
      onClick={(event) => onChoose(thread, event.currentTarget)}
      onPointerEnter={onPoint ? () => onPoint(thread) : undefined}
      onFocus={onPoint ? () => onPoint(thread) : undefined}
      onKeyDown={
        onRemove
          ? (event) => {
              if (event.key !== "Delete") return;
              event.preventDefault();
              onRemove(thread);
            }
          : undefined
      }
      style={identity ? inkStyle(identity) : undefined}
      data-on-island={onIsland || undefined}
      className="thread-row group"
    >
      <span className="mt-[3px] grid size-4 shrink-0 place-items-center">
        {active ? (
          <WorkingMark />
        ) : thread.pinned ? (
          <Icon name="pin" size={13} className="text-[var(--text-tertiary)]" />
        ) : (
          <span aria-hidden className="thread-row-mark" data-class={identity ? "" : undefined} />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span data-row-title className="thread-row-title">
            {heading.title}
          </span>
          {onIsland ? <OnIsland /> : null}
          <RowTime asking={asking} at={thread.lastMessageAt ?? thread.updatedAt} />
        </span>
        {heading.summary ? (
          <span data-row-summary className="thread-row-summary">
            {heading.summary}
          </span>
        ) : null}
        {identity ? <span className="thread-row-class">{identity.name}</span> : null}
        {artifacts.length ? (
          <span className="mt-1.5 flex min-w-0 items-center gap-1">
            {artifacts.slice(0, 2).map((artifact) => (
              <span key={artifact.id} className="inline-flex min-w-0 max-w-[60%] items-center gap-1 rounded-chip bg-[var(--bg-secondary)] px-1.5 py-0.5 text-micro text-[var(--text-secondary)]">
                <Icon name="document" size={11} className="shrink-0 text-[var(--type-document)]" />
                <span className="truncate">{artifact.title}</span>
              </span>
            ))}
            {artifacts.length > 2 ? <span className="shrink-0 text-micro text-[var(--text-tertiary)]">+{artifacts.length - 2}</span> : null}
          </span>
        ) : null}
      </span>
      {onRemove ? (
        <span
          role="button"
          tabIndex={-1}
          aria-label={`Remove ${heading.title} from the island`}
          title="Remove from island (the thread stays in Threads)"
          className="thread-row-remove"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onRemove(thread);
          }}
        >
          <Icon name="close" size={13} />
        </span>
      ) : null}
    </button>
  );
}

/** A thread belongs to a place when it was started there or reads from it. */
function threadInWorkspace(thread: SpectraThread, workspaceId: string) {
  return thread.workspaceId === workspaceId || Boolean(thread.contextWorkspaceIds?.includes(workspaceId));
}
