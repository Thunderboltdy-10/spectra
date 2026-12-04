"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { aiWorking } from "../artifacts/ai-working";
import { useWorkPreviews } from "../artifacts/use-work-previews";
import { meaningfulSummary } from "../artifacts/work-preview";
import { openWorkInSide } from "../components/side-open";
import { WorkCard } from "../components/work-card";
import { formatRelativeTime } from "../components/spectra-view-model";
import { useClassBook } from "../school/use-class-book";
import type { SpectraArtifact } from "../data/api";
import { isActiveRunStatus, useRunTabs } from "../island/run-tabs";
import { daySentence, firstAhead, firstQuestions, greeting, withoutSettled } from "./today-model";
import { TodayBrief } from "./today-brief";
import { useDailyBrief } from "./use-daily-brief";
import { TodayThreads } from "./today-threads";
import { TodayWeek } from "./today-week";
import { useToday } from "./use-today";
import { editedWorks, subscribeEditedWorks } from "./recent-edits";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { useGoneWorks, WorkDeskMenu, type WorkDeskMenuAt } from "./work-desk-menu";
import { HelpButton, PageIntro } from "../onboarding/page-guide";
import { FinishSetupCard, NewForYou } from "../onboarding/first-run-cards";

/** One row of cards, then another row each time. */
const WORKS_SHOWN = 3;
const WORKS_MORE = 6;

/*
 * Home's day (docs/product/HOME.md): the week at a glance, then the work to
 * pick up beside the threads still going. It has no search box and no
 * composer of its own: everything new starts from the island, and a thread
 * started or opened here takes the page in its place (chat/home-lead).
 */

const placeOf = (work: SpectraArtifact) => work.placements?.[0]?.workspaceTitle ?? (work.placementStatus === "shared" ? "Shared with you" : "Inbox");

/**
 * `mockup` is Home drawn as a picture (the landing page): the brief and the
 * week only, the brief's moves in a column beside its story.
 */
export function HomeDay({ onAllThreads, mockup = false }: { onAllThreads: () => void; mockup?: boolean }) {
  const today = useToday();
  const { now, name, threads, works, agendaFailed, needsSchool } = today;
  const brief = useDailyBrief(today.now);
  // What they told Spectra is done or not theirs stops counting here as well.
  const settled = brief.status === "ready" ? brief.settled : undefined;
  const agenda = useMemo(() => withoutSettled(today.agenda, settled), [settled, today.agenda]);
  const tabs = useRunTabs();
  const moving = useMemo(() => new Set(tabs.filter((tab) => isActiveRunStatus(tab.run.status)).map((tab) => tab.threadId)), [tabs]);
  const edited = useSyncExternalStore(subscribeEditedWorks, editedWorks, editedWorks);
  const [worksShown, setWorksShown] = useState(WORKS_SHOWN);
  // The server hears of an edit at its next checkpoint; what this device touched last leads now.
  const touched = (work: SpectraArtifact) => Math.max(work.updatedAt, edited[work._id] ?? 0);
  // A work sent to the Trash, here or anywhere else, leaves the list at once.
  const [trashed, setTrashed] = useState<ReadonlySet<string>>(() => new Set());
  const gone = useGoneWorks(works);
  const recent = useMemo(
    () => (works ? [...works].filter((work) => !trashed.has(work._id) && !gone.has(work._id)).sort((a, b) => touched(b) - touched(a)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [edited, gone, trashed, works],
  );
  const [menu, setMenu] = useState<WorkDeskMenuAt | null>(null);
  const router = useSpectraRouter();
  const shownWorks = recent?.slice(0, worksShown) ?? null;
  const previewOf = useWorkPreviews(shownWorks);
  const book = useClassBook();

  // A new account with no thread yet and no brief to show gets three first questions in the brief's rows (F9).
  const firstBrief = useMemo(() => {
    if (!now || threads === undefined || threads === null || threads.length > 0) return null;
    if (brief.status === "ready" || brief.status === "writing") return null;
    const named = book.classes.find((entry) => entry.selected && !entry.archived) ?? book.classes.find((entry) => !entry.archived);
    const suggestions = firstQuestions({ agenda, recentWork: recent?.[0] ?? null, className: named?.title ?? null, now });
    const ahead = firstAhead({ agenda, className: named?.title ?? null, now });
    return { status: "ready" as const, day: "first", wakeTime: "", recap: "", ahead, suggestions };
  }, [agenda, book.classes, brief.status, now, recent, threads]);

  // Moving threads lead, then the most recent.
  const shownThreads = useMemo(
    () => (threads ? [...threads].sort((a, b) => Number(moving.has(b._id)) - Number(moving.has(a._id))).slice(0, 3) : null),
    [moving, threads],
  );

  // Beside the day: what is new, then setup, folded. What needs them lives in
  // the bell and on Connections, not on Home.
  return (
    <div className="today-frame mx-auto max-w-[1480px] px-4 pb-40 pt-4 sm:px-6">
    <div className="today-page" data-side={mockup ? undefined : true}>
      <div data-mockup={mockup || undefined} className="today flex flex-wrap gap-x-12 gap-y-14">
        <header className="-mb-4 max-w-[760px]">
          <div className="flex items-center gap-3">
            <h1 className="page-greeting">{now ? greeting(new Date(now).getHours(), name) : " "}</h1>
            {mockup ? null : <HelpButton />}
          </div>
          <p className="page-greeting-line mt-3 min-h-[1.6em]">{now ? daySentence({ moving: moving.size, agenda, now }) : ""}</p>
          {mockup ? null : <PageIntro pageId="home" />}
        </header>

        {needsSchool ? (
          <section aria-labelledby="today-join" className="today-join w-full max-w-[760px]">
            <h2 id="today-join">Join your school to see your week</h2>
            <p className="mt-2 text-ui leading-6 text-[var(--text-secondary)]">
              You are signed in, but not part of a school in Spectra yet. Open the invitation your school sent you. If you do not have one,
              ask a teacher or your school&apos;s Spectra administrator to invite you.
            </p>
            <Link href="/join" prefetch={false} className="today-link mt-4 inline-block">
              Open my invitation
            </Link>
          </section>
        ) : null}

        {needsSchool ? null : <TodayBrief brief={firstBrief ?? brief} agenda={agenda} />}

        {needsSchool ? null : now ? <TodayWeek agenda={agenda} failed={agendaFailed} now={now} /> : <div className="h-[260px]" />}

        {mockup ? null : (
        <section aria-labelledby="today-works" className="today-works">
          <div className="today-section-head">
            <h2 id="today-works">Pick up where you left off</h2>
            <Link href="/library" prefetch={false} className="today-link">
              Library
            </Link>
          </div>
          {recent && !recent.length ? (
            <p className="text-caption text-[var(--text-secondary)]">Documents, decks and quizzes you make or open appear here.</p>
          ) : (
            <div className="work-desk grid grid-cols-[repeat(auto-fill,minmax(min(100%,232px),1fr))] gap-x-4 gap-y-6">
              {(shownWorks ?? Array.from({ length: WORKS_SHOWN }, () => null)).map((work, index) =>
                work ? (
                  <WorkCard
                    key={work._id}
                    workId={work._id}
                    type={work.blueprintKey}
                    title={work.title}
                    nativeFormat={work.nativeFormat}
                    preview={previewOf(work)}
                    summary={meaningfulSummary(work.blueprintKey, work.summary)}
                    place={placeOf(work)}
                    ink={book.named(placeOf(work))?.ink}
                    when={formatRelativeTime(touched(work))}
                    href={`/library/${encodeURIComponent(work._id)}`}
                    onOpen={() => openWorkInSide(work._id)}
                    onMenu={(event) => setMenu({ work, x: event.clientX, y: event.clientY })}
                    live={aiWorking(work)}
                  />
                ) : (
                  <div key={index} data-life-ghost className="h-[236px] animate-pulse rounded-surface bg-[var(--bg-secondary)]" />
                ),
              )}
            </div>
          )}
          {recent && recent.length > WORKS_SHOWN ? (
            <button
              type="button"
              className="today-more"
              onClick={() => setWorksShown((count) => (count >= recent.length ? WORKS_SHOWN : count + WORKS_MORE))}
            >
              {worksShown >= recent.length ? "Show less" : "Show more"}
            </button>
          ) : null}
          <WorkDeskMenu
            menu={menu}
            onClose={() => setMenu(null)}
            onOpenBeside={(work) => openWorkInSide(work._id)}
            onOpenPage={(work) => router.push(`/library/${encodeURIComponent(work._id)}`)}
            onTrashed={(workId, restored) =>
              setTrashed((current) => {
                const next = new Set(current);
                if (restored) next.delete(workId);
                else next.add(workId);
                return next;
              })
            }
          />
        </section>
        )}

        {mockup ? null : (
        <section aria-labelledby="today-threads" className="today-threads">
          <div className="today-section-head">
            <h2 id="today-threads">Threads</h2>
            <button type="button" onClick={onAllThreads} className="today-link">
              All threads
            </button>
          </div>
          <TodayThreads threads={shownThreads} moving={moving} />
        </section>
        )}
      </div>
      {/* First run (08) and sync: one column beside the day, never above it. */}
      {mockup ? null : (
        <aside className="today-side" aria-label="New and setup">
          <NewForYou />
          <FinishSetupCard />
        </aside>
      )}
    </div>
    </div>
  );
}

