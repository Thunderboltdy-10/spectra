"use client";

import { useEffect, useState } from "react";
import { readConvexError } from "../../../../shared/convex-error.mjs";
import { useAccountName } from "../administration/use-account-name";
import { fetchCalendarOverview } from "../calendar/data/overview-client";
import { addLocalDays, startOfLocalDay } from "../calendar/domain/local-days";
import { getSpectraOverview, getSpectraThreads, type SpectraArtifact, type SpectraThread } from "../data/api";
import { spectraBus } from "../events";
import { useShowcaseTime } from "../showcase/showcase-time";
import { AGENDA_DAYS, splitAgenda, type TodayAgenda } from "./today-model";

/*
 * Everything Home reads, each part on its own: a slow calendar never holds
 * back the threads, and a part that fails is left out rather than failing the
 * page. `null` means still loading.
 */

const AGENDA_AGAIN_MS = 3_000;
/** Enough to show more without asking again. */
const RECENT_WORKS = 24;
const RECENT_THREADS = 12;

export type TodayData = {
  now: number | null;
  name: string | null;
  threads: SpectraThread[] | null;
  works: SpectraArtifact[] | null;
  agenda: TodayAgenda | null;
  agendaFailed: boolean;
  /** Signed in but in no school yet: Home points to the invitation, not to pages that cannot load. */
  needsSchool: boolean;
};

export function useToday(): TodayData {
  const [clock, setClock] = useState<number | null>(null);
  const name = useAccountName();
  const [threads, setThreads] = useState<SpectraThread[] | null>(null);
  const [works, setWorks] = useState<SpectraArtifact[] | null>(null);
  const [agenda, setAgenda] = useState<TodayAgenda | null>(null);
  const [agendaFailed, setAgendaFailed] = useState(false);
  const [needsSchool, setNeedsSchool] = useState(false);
  const story = useShowcaseTime();
  const now = clock === null ? null : story ?? clock;
  const day = now === null ? null : startOfLocalDay(now);

  useEffect(() => {
    if (story !== null) {
      setClock(story);
      return;
    }
    const tick = () => {
      if (document.visibilityState === "visible") setClock(Date.now());
    };
    // The first reading never waits: a page that opens unseen is drawn whole, and only its clock rests.
    setClock(Date.now());
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [story]);

  useEffect(() => {
    if (day === null) return;
    const controller = new AbortController();
    const live = () => !controller.signal.aborted;
    const at = story ?? day;

    const loadThreads = () =>
      void getSpectraThreads({ limit: RECENT_THREADS })
        .then(({ threads: rows }) => live() && setThreads(rows.filter((thread) => thread.status === "active")))
        .catch(() => live() && setThreads((current) => current ?? []));
    loadThreads();
    const offThreads = spectraBus.on("threads.changed", loadThreads);

    void getSpectraOverview(undefined, false, false)
      .then((overview) => {
        if (!live()) return;
        if (overview.needsSchool) {
          setNeedsSchool(true);
          setWorks([]);
          return;
        }
        const recent = overview.artifacts
          /* What the student made or opened; tasks that came in from ManageBac
             are on the week above, not work to pick up. */
          .filter(
            (artifact) =>
              artifact.status === "active" && artifact.blueprintKey !== "thread_reference" && !artifact.tags.includes("managebac"),
          )
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, RECENT_WORKS);
        setWorks(recent);
      })
      .catch(() => live() && setWorks([]));

    const from = startOfLocalDay(at);
    let again: number | undefined;
    // One that failed in passing is asked once more before the week says so.
    const loadAgenda = (tries = 2) =>
      void fetchCalendarOverview(from, addLocalDays(from, AGENDA_DAYS), { signal: controller.signal, maxPages: 2 })
        .then(({ overview }) => {
          if (!live()) return;
          setAgenda(splitAgenda(overview.items, overview.unscheduledTasks, at));
          setAgendaFailed(false);
        })
        .catch((error) => {
          if (!live()) return;
          const noSchool = readConvexError(error).code === "AUTH_NO_SCHOOL";
          if (noSchool) setNeedsSchool(true);
          else if (tries > 1) return void (again = window.setTimeout(() => loadAgenda(tries - 1), AGENDA_AGAIN_MS));
          setAgendaFailed(true);
        });
    loadAgenda();
    // Added or moved here, by Spectra, or on another page: the week follows.
    const offCalendar = spectraBus.on("calendar.changed", () => loadAgenda());

    return () => {
      controller.abort();
      window.clearTimeout(again);
      offThreads();
      offCalendar();
    };
  }, [day, story]);

  return { now, name, threads, works, agenda, agendaFailed, needsSchool };
}
