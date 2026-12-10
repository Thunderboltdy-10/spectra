"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { aiWorking } from "../artifacts/ai-working";
import { useWorkPreviews } from "../artifacts/use-work-previews";
import { meaningfulSummary } from "../artifacts/work-preview";
import { openWorkInSide } from "../components/side-open";
import { WorkCard } from "../components/work-card";
import { formatRelativeTime } from "../components/spectra-view-model";
import type { SpectraArtifact } from "../data/api";
import { useSpectraRouter } from "../hooks/use-spectra-router";
import { useClassBook } from "../school/use-class-book";
import { editedWorks, subscribeEditedWorks } from "./recent-edits";
import { useGoneWorks, WorkDeskMenu, type WorkDeskMenuAt } from "./work-desk-menu";

/** One row of cards, then another row each time. */
const WORKS_SHOWN = 3;
const WORKS_MORE = 6;

const placeOf = (work: SpectraArtifact) => work.placements?.[0]?.workspaceTitle ?? (work.placementStatus === "shared" ? "Shared with you" : "Inbox");

/** Pick up where you left off: the work opened last, as index cards on the desk. */
export function TodayWorks({ works }: { works: SpectraArtifact[] | null }) {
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

  return (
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
  );
}
