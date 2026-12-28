"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "@/features/spectra/data/use-kept-query";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { useSpectraPreferences } from "../settings/preference-store";
import { useShowcaseTime } from "../showcase/showcase-time";
import { nextDay, zonedDay, zonedInstant, type BriefSettled, type BriefSuggestion, type WeekGoal, type WeekReview } from "./daily-brief";

/*
 * The morning brief for Home. The reader's wake-up time is kept as a schedule,
 * so the scheduler writes the brief a little before they wake; when Home opens
 * after that time and there is none (they were signed out, or the scheduler
 * is not set up), Home asks for it once. It arrives through the live query,
 * so every open tab shows it together. There is no writing it again. On a
 * new day the last brief stays until the new one is ready, so Home never
 * opens on an empty morning.
 */

const RETRY_AFTER_MS = 15 * 60_000;
/** How long Home says it is writing before it stops promising a brief and offers to plan instead. */
const WRITING_AT_MOST_MS = 45_000;

/** The Sunday review as Home shows it, with the goals taken on so far. */
export type ShownReview = Omit<WeekReview, "goals"> & { goals: (WeekGoal & { taken?: boolean })[] };

type DayBrief =
  | { status: "off" | "waiting" | "failed" | "quiet" }
  | { status: "writing"; wakeTime: string }
  | {
      status: "ready";
      day: string;
      wakeTime: string;
      recap: string;
      ahead?: string;
      suggestions: BriefSuggestion[];
      /** Deadlines memory says are done or not theirs: Home stops counting them. */
      settled?: BriefSettled[];
      /** The last day's brief, shown while today's is written. */
      earlier?: boolean;
    };

/** The day's brief and, from Sunday through Monday, the review of the week, whatever state the brief is in. */
export type BriefState = DayBrief & { review?: ShownReview };

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The next time the reader wakes, after `now`. */
function nextWake(now: number, wakeTime: string, timeZone: string) {
  const today = zonedDay(now, timeZone);
  const at = zonedInstant(today, wakeTime, timeZone);
  return at > now ? at : zonedInstant(nextDay(today), wakeTime, timeZone);
}

export function useDailyBrief(now: number | null): BriefState {
  const { preferences, hydrated } = useSpectraPreferences();
  const setup = useQuery(api.managebac.onboardingStatus, useAuthedArgs({}, "account"));
  const { dailyBriefTime: wakeTime } = preferences.notifications;
  // Until the reader's own preferences are in, the default must not ask for a brief they turned off.
  // Setup is over once the account says so, not only this page: asked for before that, the brief is refused.
  // A showcase (the landing page) has the brief its story holds, and asks for nothing.
  const showcase = useShowcaseTime() !== null;
  const on = showcase || (hydrated && preferences.notifications.dailyBrief && (Boolean(now && setup?.establishedAt != null && now > setup.establishedAt) || (Boolean(setup?.setupComplete) && (setup?.phase === "ready" || setup?.phase === "awaiting_connection"))));
  const timeZone = useMemo(() => localZone(), []);
  const day = now ? zonedDay(now, timeZone) : null;
  const awake = Boolean(now && day && now >= zonedInstant(day, wakeTime, timeZone));
  const row = useQuery(api.dailyBriefs.today, useAuthedArgs(on && day ? { day } : "skip", "account"));
  const setSchedule = useMutation(api.dailyBriefs.setSchedule);
  const asked = useRef<string | null>(null);
  const [gaveUp, setGaveUp] = useState<string | null>(null);

  // The schedule follows the reader's setting and their zone as Home last saw it.
  useEffect(() => {
    if (!hydrated || showcase) return;
    void setSchedule({ enabled: on, wakeTime, timeZone, wakeAt: nextWake(Date.now(), wakeTime, timeZone) }).catch(
      () => undefined,
    );
  }, [hydrated, on, setSchedule, showcase, timeZone, wakeTime]);

  const missing = row === null || row?.state === "absent" || (row?.state === "failed" && Date.now() - row.claimedAt > RETRY_AFTER_MS);
  const firstSyncToday = Boolean(day && setup?.completedAt && zonedDay(setup.completedAt, timeZone) === day);
  // Someone with nothing on the page yet shouldn't wait for their alarm to see it.
  const due = awake || firstSyncToday || (row !== undefined && !row?.previous);
  useEffect(() => {
    if (!on || showcase || !due || !missing || !day || asked.current === day) return;
    asked.current = day;
    void fetch("/api/spectra/brief", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timeZone }),
    })
      .then((response) => {
        if (!response.ok) setGaveUp(day);
      })
      .catch(() => setGaveUp(day));
  }, [due, day, missing, on, showcase, timeZone]);

  const writing = Boolean(on && !showcase && due && day && row !== undefined && row?.state !== "ready" && !row?.previous && row?.state !== "failed");
  useEffect(() => {
    if (!writing || !day) return;
    const timer = window.setTimeout(() => setGaveUp(day), WRITING_AT_MOST_MS);
    return () => window.clearTimeout(timer);
  }, [day, writing]);

  const brief = useMemo((): DayBrief => {
    if (!on) return { status: "off" };
    if (row === undefined || !day) return { status: "waiting" };
    if (showcase && row?.state !== "ready") return { status: "off" };
    // Written before they wake, it is there as soon as they look.
    if (row?.state === "ready")
      return {
        status: "ready",
        day,
        wakeTime,
        recap: row.recap ?? "",
        ...(row.ahead ? { ahead: row.ahead } : {}),
        suggestions: row.suggestions as BriefSuggestion[],
        ...(row.settled?.length ? { settled: row.settled } : {}),
      };
    // Until today's is ready, the last one stays.
    if (row?.previous)
      return {
        status: "ready",
        day: row.previous.day,
        wakeTime,
        recap: row.previous.recap,
        ...(row.previous.ahead ? { ahead: row.previous.ahead } : {}),
        suggestions: row.previous.suggestions as BriefSuggestion[],
        ...(row.previous.settled?.length ? { settled: row.previous.settled } : {}),
        earlier: true,
      };
    if (!due) return { status: "waiting" };
    if (row?.state === "failed" || gaveUp === day) return { status: "quiet" };
    return { status: "writing", wakeTime };
  }, [due, day, gaveUp, on, row, showcase, wakeTime]);
  const review = on ? row?.review : undefined;
  return useMemo(() => (review ? { ...brief, review } : brief), [brief, review]);
}
