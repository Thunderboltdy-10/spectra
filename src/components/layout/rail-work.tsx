"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { PrismLoader } from "@/components/spectra-prism-optic";
import { WorkingMark } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { HOME_PATH, threadHref } from "@/features/spectra/chat/home-routes";
import { openThreadInSide, threadClick } from "@/features/spectra/components/side-open";
import { formatRelativeTime } from "@/features/spectra/components/spectra-view-model";
import { getSpectraThreads, keptSpectraThreads, type SpectraRunTab, type SpectraThread } from "@/features/spectra/data/api";
import { cancelPrefetchOnRest, prefetchOnRest } from "@/features/spectra/data/thread-cache";
import { useWorkspaceCatalog } from "@/features/spectra/data/use-catalog-pages";
import { spectraBus } from "@/features/spectra/events";
import { isAskingRunStatus, isWorkingRunStatus, useRunTabs } from "@/features/spectra/island/run-tabs";
import { useSeenRuns } from "@/features/spectra/island/seen";
import { useIslandExchange } from "@/features/spectra/island/engine";
import { doingNow, workingLine } from "@/features/spectra/island/working-line";
import { useSideThread } from "@/features/spectra/island/side-thread";
import { useClassBook } from "@/features/spectra/school/use-class-book";
import { useLayoutProfile } from "@/features/spectra/shell/layout-profile";
import { plainTextFromStored } from "@/features/spectra/rich-content/adapters";
import { groupByWork, threadName, type WorkRow } from "@/features/spectra/threads/threads-model";
import { OrderMenu } from "@/features/spectra/threads/order-menu";
import { useListedWorks, useThreadOrder } from "@/features/spectra/threads/work-list";
import { continueWork, startWork, useOpenWork } from "@/features/spectra/work-units/open-work";
import { useWorkChat } from "@/features/spectra/work-units/use-work-chat";

/*
 * Under the destinations (SHELL.md, "Work and threads"): every work once,
 * last worked on first, then the threads that belong to none. A work opens
 * with its chat beside it. Under it, unfolded until someone folds it, stands
 * its main chat, under Spectra's own prism and never a thread's title: pressing
 * that opens the chat alone, right where the student is. It says a second line
 * only while something happens in it, and helpers hang from it only while they
 * are at it.
 * By date, works and threads run together.
 */

const WORKS_SHOWN = 5;
const FOLDED_KEY = "spectra.rail.folded-works";
const THREADS_SHOWN = 8;

type State = "working" | "waiting" | "new" | null;

export function RailWork() {
  const { island } = useLayoutProfile();
  const threads = useThreads();
  const works = useListedWorks();
  const [order, setOrder] = useThreadOrder();
  const [all, setAll] = useState(false);
  const tabs = useRunTabs();
  const [seen] = useSeenRuns();
  const byThread = useMemo(() => new Map(tabs.map((tab) => [tab.threadId, tab])), [tabs]);
  const stateOf = useCallback(
    (threadId: string | undefined): State => {
      const tab = threadId ? byThread.get(threadId) : undefined;
      if (!tab) return null;
      if (isAskingRunStatus(tab.run.status)) return "waiting";
      if (isWorkingRunStatus(tab.run.status) || tab.helpers?.length) return "working";
      return seen.has(tab.runId) || tab.seenRunId === tab.runId || tab.run.status === "cancelled" ? null : "new";
    },
    [byThread, seen],
  );
  const grouped = useMemo(() => (threads && works ? groupByWork(threads, works) : null), [threads, works]);
  const going = useMemo(() => grouped?.works.filter((work) => !work.done) ?? [], [grouped]);
  const inFront = useOpenWork((state) => state.front?.id);
  const side = useSideThread().thread?.threadId;
  const pathname = usePathname();
  const params = useSearchParams();
  // The chat that has the page, or the one beside it.
  const beside = (pathname === HOME_PATH ? params.get("threadId") : null) ?? side;

  const [folded, fold] = useFoldedWorks();
  const workRow = (work: WorkRow) => (
    <RailWorkRow
      key={work.id}
      work={work}
      state={stateOf(work.threadId)}
      tab={work.threadId ? byThread.get(work.threadId) : undefined}
      current={inFront === work.id}
      onPage={beside ?? undefined}
      open={!folded.includes(work.id)}
      onFold={() => fold(work.id)}
    />
  );
  const threadRow = (thread: SpectraThread) => <RailThreadRow key={thread._id} thread={thread} state={stateOf(thread._id)} current={beside === thread._id} />;

  const newThread = island ? (
    <HeadButton
      label="New thread"
      shortcut="Ctrl Shift N"
      icon="add"
      onClick={() => spectraBus.emit("island.compose", { fresh: true })}
    />
  ) : null;
  const search = <HeadButton label="Search threads" icon="search" onClick={() => spectraBus.emit("threads.open", {})} />;
  const sort = <OrderMenu order={order} onOrder={setOrder} />;

  if (!grouped) return <RailGhost />;

  if (order === "date") {
    const rows = [
      ...going.map((work) => ({ at: work.at, row: () => workRow(work) })),
      ...grouped.loose.map((thread) => ({ at: thread.lastMessageAt ?? thread.updatedAt, row: () => threadRow(thread) })),
    ]
      .sort((a, b) => b.at - a.at)
      .slice(0, WORKS_SHOWN + THREADS_SHOWN);
    return (
      <section aria-label="Work and threads">
        <RailHead title="Latest" href={HOME_PATH}>
          {sort}
          {search}
          {newThread}
        </RailHead>
        {rows.length ? <ul className="rail-chats">{rows.map(({ row }) => row())}</ul> : <Nothing />}
      </section>
    );
  }

  const shown = all ? going : going.slice(0, WORKS_SHOWN);
  return (
    <>
      <section aria-label="Work">
        <RailHead title="Work" href="/library">
          {sort}
          <HeadButton label="Start a work" icon="add" onClick={() => startWork()} />
        </RailHead>
        {shown.length ? (
          <ul className="rail-chats">{shown.map(workRow)}</ul>
        ) : (
          <p className="rail-chats-none">What you are working on stands here, each with its own chat.</p>
        )}
        {going.length > WORKS_SHOWN ? (
          <button type="button" className="rail-chats-more" onClick={() => setAll((now) => !now)}>
            {all ? "Show fewer" : `Show all ${going.length}`}
          </button>
        ) : null}
      </section>
      <section aria-label="Threads" className="mt-4">
        <RailHead title="Threads" href={HOME_PATH}>
          {search}
          {newThread}
        </RailHead>
        {grouped.loose.length ? <ul className="rail-chats">{grouped.loose.slice(0, THREADS_SHOWN).map(threadRow)}</ul> : <Nothing />}
      </section>
    </>
  );
}

const Nothing = () => <p className="rail-chats-none">Threads you start appear here.</p>;

function RailHead({ title, href, children }: { title: string; href: string; children: ReactNode }) {
  return (
    <div className="rail-chats-head">
      <Link href={href} prefetch={false} className="rail-chats-title">
        {title}
      </Link>
      {children}
    </div>
  );
}

function HeadButton({ label, shortcut, icon, onClick }: { label: string; shortcut?: string; icon: "add" | "search"; onClick: (event: MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <Tooltip label={label} shortcut={shortcut} side="right">
      <button type="button" aria-label={label} onClick={onClick} className="rail-chats-button touch-target">
        <Icon name={icon} size={14} />
      </button>
    </Tooltip>
  );
}

/** What stands at a row's end: that it waits for the student, else when it was last touched. */
function RowEnd({ state, at }: { state: State; at: number }) {
  if (state === "waiting") return <span className="rail-chat-end" data-waiting>Waiting</span>;
  return <span className="rail-chat-end">{state === "working" ? null : formatRelativeTime(at)}</span>;
}

/** What a work's main chat has to say right now: what it is on, that it waits, or its new words. Nothing while it rests. */
function happening(state: State, tab: SpectraRunTab | undefined, thread: SpectraThread | undefined, live: string | undefined) {
  if (state === "waiting") return "Waiting for your answer";
  if (state === "new") return plainTextFromStored(thread?.previewText || "").replace(/\s+/g, " ").trim() || "New reply";
  if (state !== "working") return null;
  if (tab && isWorkingRunStatus(tab.run.status)) return workingLine(live ?? tab.checkpointSummary ?? tab.recentSteps?.at(-1) ?? "");
  return tab?.helpers?.length === 1 ? "A helper is on it" : "Helpers are on it";
}

function RailWorkRow({ work, state, tab, current, onPage, open, onFold }: { work: WorkRow; state: State; tab?: SpectraRunTab; current: boolean; /** The conversation in sight. */ onPage?: string; open: boolean; onFold: () => void }) {
  const chat = useWorkChat();
  const helpers = tab?.helpers;
  const chatOpen = Boolean(onPage) && onPage === work.threadId;
  const live = doingNow(useIslandExchange((exchange) => Boolean(tab) && exchange.runId === tab?.runId)?.steps.at(-1));
  const now = happening(state, tab, work.thread, live);
  // A chat nothing was said in yet has nothing to stand here for: the work opens with it.
  const has = Boolean(work.thread || state || helpers?.length);
  const shown = has && open;
  // Unfolded, what is happening is said on the row it happens in.
  const own = shown ? null : state;
  const threadId = work.threadId;
  return (
    <li>
      <div className="rail-chat" data-work data-state={own ?? undefined} data-current={current || (chatOpen && !shown) || undefined}>
        <button
          type="button"
          data-rail-work={work.id}
          aria-current={current ? "true" : undefined}
          title={`${work.title}, ${formatRelativeTime(work.at)}`}
          className="rail-chat-open"
          onPointerEnter={() => threadId && prefetchOnRest(threadId)}
          onPointerLeave={cancelPrefetchOnRest}
          onClick={() => continueWork(work.id, "chat")}
        >
          <span className="rail-chat-mark">{own === "working" ? <WorkingMark /> : <Icon name="work" size={16} />}</span>
          <span className="rail-chat-title">{work.title}</span>
          <RowEnd state={own} at={work.at} />
        </button>
        {has ? (
          <button type="button" className="rail-chat-fold touch-target" aria-expanded={open} aria-label={open ? `Hide the chat of ${work.title}` : `Show the chat of ${work.title}`} onClick={onFold}>
            <Icon name="chevronRight" size={13} />
          </button>
        ) : null}
      </div>
      {shown ? (
        <ul className="rail-chat-under">
          <li>
            <button type="button" className="rail-main-chat" data-rail-chat={work.id} data-state={state ?? undefined} aria-current={chatOpen ? "true" : undefined} title={`The main chat of ${work.title}`} onClick={() => void chat.open(work.id)}>
              <PrismLoader size={17} optics={state === "working" ? "working" : state === "waiting" ? "waiting" : "dormant"} />
              <span className="min-w-0 flex-1">
                <b>Main chat</b>
                {now ? <span>{now}</span> : null}
              </span>
            </button>
          </li>
          {helpers?.map((helper) => (
            <li key={helper.threadId}>
              <button type="button" className="rail-chat-child" data-helper aria-current={onPage === helper.threadId ? "true" : undefined} title={`${helper.name} is helping Spectra with ${work.title}`} onClick={() => openThreadInSide({ _id: helper.threadId })}>
                <WorkingMark />
                <span className="min-w-0 truncate">{helper.name}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** The works folded in the sidebar, kept on this device: every other one stands open. */
function useFoldedWorks(): [readonly string[], (id: string) => void] {
  const [folded, setFolded] = useState<readonly string[]>([]);
  useEffect(() => {
    try {
      const kept: unknown = JSON.parse(window.localStorage.getItem(FOLDED_KEY) ?? "[]");
      if (Array.isArray(kept)) setFolded(kept.filter((id) => typeof id === "string"));
    } catch {
      // Storage can be off; the choice holds for this visit.
    }
  }, []);
  const fold = useCallback((id: string) => {
    setFolded((now) => {
      const next = now.includes(id) ? now.filter((each) => each !== id) : [...now, id].slice(-60);
      try {
        window.localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
      } catch {
        // As above.
      }
      return next;
    });
  }, []);
  return [folded, fold];
}

function RailThreadRow({ thread, state, current }: { thread: SpectraThread; state: State; current: boolean }) {
  const placeOf = useThreadPlaces();
  const place = placeOf(thread);
  const name = threadName(thread);
  const at = thread.lastMessageAt ?? thread.updatedAt;
  return (
    <li>
      <div className="rail-chat" data-state={state ?? undefined} data-current={current || undefined}>
        <Link
          href={threadHref(thread._id)}
          prefetch={false}
          aria-current={current ? "true" : undefined}
          onPointerEnter={() => prefetchOnRest(thread._id)}
          onPointerLeave={cancelPrefetchOnRest}
          onFocus={() => prefetchOnRest(thread._id)}
          onClick={threadClick(thread)}
          title={`${name}${place ? `, in ${place.title}` : ""}, ${formatRelativeTime(at)}`}
          className="rail-chat-open"
        >
          <span className="rail-chat-mark">
            {state === "working" ? <WorkingMark /> : <span aria-hidden className="spectra-rail-thread-mark" style={place ? ({ "--thread-ink": place.ink } as CSSProperties) : undefined} />}
          </span>
          <span className="rail-chat-title">{name}</span>
          <RowEnd state={state} at={at} />
        </Link>
      </div>
    </li>
  );
}

function RailGhost() {
  return (
    <ul aria-hidden className="rail-chats pt-7">
      {Array.from({ length: 5 }, (_, index) => (
        <li key={index} className="flex h-[34px] items-center gap-2.5 px-2.5">
          <span className="size-4 rounded-chip bg-[var(--bg-tertiary)]" />
          <span className="h-2.5 animate-pulse rounded-full bg-[var(--bg-tertiary)]" style={{ width: `${55 + ((index * 19) % 35)}%` }} />
        </li>
      ))}
    </ul>
  );
}

/** The person's conversations by title, kept fresh; null until the first read. */
function useThreads() {
  const [threads, setThreads] = useState<SpectraThread[] | null>(null);
  useEffect(() => {
    let live = true;
    const active = (rows: SpectraThread[]) => rows.filter((thread) => thread.status === "active");
    // The list as last read shows at once; the fresh one replaces it.
    const kept = keptSpectraThreads({ brief: true });
    if (kept) setThreads(active(kept.threads));
    const load = () =>
      void getSpectraThreads({ brief: true })
        .then(({ threads: rows }) => live && setThreads(active(rows)))
        .catch(() => live && setThreads((current) => current ?? []));
    load();
    const offs = [
      spectraBus.on("threads.changed", load),
      spectraBus.on("thread.named", ({ threadId, title }) => setThreads((current) => current?.map((thread) => (thread._id === threadId ? { ...thread, title } : thread)) ?? null)),
    ];
    return () => {
      live = false;
      offs.forEach((off) => off());
    };
  }, []);
  return threads;
}

/**
 * The workspace a thread was started in, by its title and ink: a class's in the
 * colour School gives it, any other in its own. A thread from no workspace has
 * none, and keeps the thread colour.
 */
function useThreadPlaces() {
  const workspaces = useWorkspaceCatalog().items;
  const book = useClassBook();
  return useCallback(
    (thread: SpectraThread) => {
      const workspace = thread.workspaceId ? workspaces.find((item) => item._id === thread.workspaceId) : undefined;
      if (!workspace) return null;
      const ink = book.named(workspace.title)?.ink ?? workspace.color?.trim();
      return ink ? { title: workspace.title, ink } : null;
    },
    [book, workspaces],
  );
}
