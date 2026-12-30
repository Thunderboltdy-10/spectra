"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { WorkingMark } from "@/components/ui/skeleton";
import { HOME_PATH, threadHref } from "@/features/spectra/chat/home-routes";
import { openThreadInSide, threadClick } from "@/features/spectra/components/side-open";
import { formatRelativeTime } from "@/features/spectra/components/spectra-view-model";
import { getSpectraThreads, keptSpectraThreads, type SpectraThread } from "@/features/spectra/data/api";
import { cancelPrefetchOnRest, prefetchOnRest } from "@/features/spectra/data/thread-cache";
import { useWorkspaceCatalog } from "@/features/spectra/data/use-catalog-pages";
import { spectraBus } from "@/features/spectra/events";
import { useSideThread } from "@/features/spectra/island/side-thread";
import { useClassBook } from "@/features/spectra/school/use-class-book";
import { useLayoutProfile } from "@/features/spectra/shell/layout-profile";
import { groupByWork, threadName, type WorkRow } from "@/features/spectra/threads/threads-model";
import { OrderMenu } from "@/features/spectra/threads/order-menu";
import { useListedWorks, useThreadOrder } from "@/features/spectra/threads/work-list";
import { continueWork, startWork, useOpenWork } from "@/features/spectra/work-units/open-work";
import { useWorkChat } from "@/features/spectra/work-units/use-work-chat";
import { HeadButton, RailChatRow, RowEnd, useChatStates, useFolded, type RailState } from "./rail-chats";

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

export function RailWork() {
  const { island } = useLayoutProfile();
  const threads = useThreads();
  const works = useListedWorks();
  const [order, setOrder] = useThreadOrder();
  const [all, setAll] = useState(false);
  const { byThread, stateOf } = useChatStates();
  const chat = useWorkChat();
  const grouped = useMemo(() => (threads && works ? groupByWork(threads, works) : null), [threads, works]);
  const going = useMemo(() => grouped?.works.filter((work) => !work.done) ?? [], [grouped]);
  const inFront = useOpenWork((state) => state.front?.id);
  const side = useSideThread().thread?.threadId;
  const pathname = usePathname();
  const params = useSearchParams();
  // The chat that has the page, or the one beside it.
  const beside = (pathname === HOME_PATH ? params.get("threadId") : null) ?? side;

  const [folded, fold] = useFolded(FOLDED_KEY);
  const workRow = (work: WorkRow) => (
    <RailChatRow
      key={work.id}
      id={work.id}
      title={work.title}
      at={work.at}
      icon="work"
      threadId={work.threadId}
      preview={work.thread?.previewText}
      said={Boolean(work.thread)}
      state={stateOf(work.threadId)}
      tab={work.threadId ? byThread.get(work.threadId) : undefined}
      current={inFront === work.id}
      onPage={beside ?? undefined}
      open={!folded.includes(work.id)}
      onFold={() => fold(work.id)}
      onOpen={() => continueWork(work.id, "chat")}
      onChat={() => void chat.open(work.id)}
      onHelper={(threadId) => openThreadInSide({ _id: threadId })}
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

function RailThreadRow({ thread, state, current }: { thread: SpectraThread; state: RailState; current: boolean }) {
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
