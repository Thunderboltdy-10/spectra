"use client";

import { workClick } from "@/features/spectra/components/side-open";
import { useConvex, useConvexAuth } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api } from "../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { presentWork, workTypeMeta, type PresentedWorkType } from "@/features/spectra/artifacts/presentation";
import { formatRelativeTime } from "@/features/spectra/components/spectra-view-model";
import { spectraBus } from "@/features/spectra/events";
import { editedWorks, subscribeEditedWorks } from "@/features/spectra/today/recent-edits";

/*
 * The works touched last, above the threads. This is read once and again when
 * something says it moved, not subscribed to: every checkpoint of every work
 * would otherwise run it again. An edit on this device shows straight away,
 * before the server has heard of it. Its search is the command bar, on
 * artifacts alone.
 */

const SHOWN = 5;
const FETCHED = 12;
const REFRESH_MS = 20_000;
/** Coming back to the window reads again unless it just did: another tab may have removed a work. */
const RETURN_MS = 2_000;

type RecentWork = { workId: string; title: string; typeKey: string | null; nativeFormat?: string; activityAt: number; place?: string };

const presented = (work: RecentWork) => presentWork((work.typeKey && work.typeKey in workTypeMeta ? work.typeKey : "document") as PresentedWorkType, work.title, work.nativeFormat);

export function RailRecentWorks() {
  const convex = useConvex();
  const { isAuthenticated } = useConvexAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [works, setWorks] = useState<RecentWork[] | null>(null);
  const lastRead = useRef(0);
  const edited = useSyncExternalStore(subscribeEditedWorks, editedWorks, editedWorks);
  const editedSeen = useRef(edited);

  const read = useCallback(
    (force: boolean, floor = REFRESH_MS) => {
      if (!isAuthenticated) return;
      const now = Date.now();
      if (!force && now - lastRead.current < floor) return;
      lastRead.current = now;
      void convex
        .query(api.orgTree.recentWorks, { limit: FETCHED })
        .then((rows) => setWorks(rows))
        .catch(() => setWorks((current) => current ?? []));
    },
    [convex, isAuthenticated],
  );

  useEffect(() => {
    // Leaving a work is when its last edits have reached the server.
    const moved = editedSeen.current !== edited;
    editedSeen.current = edited;
    read(moved);
  }, [edited, pathname, read]);

  useEffect(() => {
    const again = () => read(true);
    const back = () => {
      if (document.visibilityState === "visible") read(false, RETURN_MS);
    };
    const offs = [
      spectraBus.on("threads.changed", again),
      spectraBus.on("workspaces.changed", again),
      // A work that turned out to be gone leaves the list at once.
      spectraBus.on("work.unavailable", ({ workId }) => setWorks((current) => current?.filter((work) => work.workId !== workId) ?? current)),
    ];
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [read]);

  const shown = useMemo(
    () =>
      (works ?? [])
        .map((work) => ({ ...work, activityAt: Math.max(work.activityAt, edited[work.workId] ?? 0) }))
        .sort((a, b) => b.activityAt - a.activityAt)
        .slice(0, SHOWN),
    [edited, works],
  );

  if (works !== null && !shown.length) return null;
  return (
    <section aria-label="Recent artifacts" className="mb-3">
      <div className="flex h-7 items-center gap-1 pl-2.5 pr-1 phone:h-9">
        <h2 className="min-w-0 flex-1 truncate text-micro font-medium text-[var(--text-tertiary)]">Recent</h2>
        <Tooltip label="Search your artifacts" side="right">
          <button
            type="button"
            aria-label="Search your artifacts"
            onClick={() => spectraBus.emit("shell.openCommandBar", { only: "works" })}
            className="touch-target grid size-6 phone:size-9 place-items-center rounded-chip text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
          >
            <Icon name="search" size={13} />
          </button>
        </Tooltip>
        <Tooltip label="New artifact" side="right">
          <button
            type="button"
            aria-label="New artifact"
            onClick={() => router.push("/library?new=document")}
            className="touch-target grid size-6 phone:size-9 place-items-center rounded-chip text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
          >
            <Icon name="add" size={14} />
          </button>
        </Tooltip>
      </div>
      {works === null ? (
        <ul aria-hidden className="space-y-px">
          {Array.from({ length: 3 }, (_, index) => (
            <li key={index} className="flex h-8 items-center gap-2.5 px-2.5">
              <span className="size-4 rounded-chip bg-[var(--bg-tertiary)]" />
              <span className="h-2.5 animate-pulse rounded-full bg-[var(--bg-tertiary)]" style={{ width: `${60 + ((index * 23) % 30)}%` }} />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="space-y-px">
          {shown.map((work) => (
            <li key={work.workId}>
              <Link
                href={`/library/${encodeURIComponent(work.workId)}`}
                prefetch={false}
                data-rail-recent-work={work.workId}
                onClick={workClick(work.workId)}
                title={work.activityAt ? `${work.title}, ${formatRelativeTime(work.activityAt)}` : work.title}
                className="flex h-8 phone:h-11 w-full items-center gap-2.5 rounded-control px-2.5 text-caption text-[var(--text-secondary)] outline-none transition-colors hover:bg-[var(--bg-desk-hover)] hover:text-[var(--text-primary)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring-color)]"
              >
                <Icon name={presented(work).glyph} size={15} className="shrink-0" style={{ color: presented(work).color }} />
                <span className="min-w-0 flex-1 truncate">
                  {work.title}
                  {work.place ? <span className="text-[var(--text-tertiary)]"> in {work.place}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
