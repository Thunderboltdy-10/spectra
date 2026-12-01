"use client";

import { useEffect, useRef } from "react";
import { useUser } from "@clerk/nextjs";
import { useMutation } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { useQuery } from "../data/use-kept-query";
import { useAuthedArgs } from "../data/use-authed-args";
import { spectraBus } from "../events";
import { useSpectraPreferences } from "../settings/preference-store";
import { gainsOf, isMilestone, reach, type FirstRunStatus, type Milestone } from "./first-run";

/*
 * First run's bookkeeping (08): when it began for this account, each
 * milestone counted once (kept in preferences so another computer doesn't
 * count it again), and active on day 7 and day 28. Accounts from before
 * first run start with what they already have as seen, so nobody gets a New
 * for you card for something they have used for months.
 */

/** Accounts created before this saw the old onboarding: no cards for what they already had. */
export const FIRST_RUN_FROM = Date.parse("2026-12-01T00:00:00Z");
const DAY = 86_400_000;

/** What the person has gained, read once and shared by Home's cards and this mount. */
export function useFirstRunStatus(): FirstRunStatus | null | undefined {
  return useQuery(api.firstRun.status, useAuthedArgs({}, "account")) as FirstRunStatus | null | undefined;
}

/** The active-day milestone due on this day of the account, if any. */
export function activeDayDue(since: number, now: number): Milestone | null {
  if (since <= 1) return null;
  const day = Math.floor((now - since) / DAY);
  if (day >= 7 && day < 14) return "active_day_7";
  if (day >= 28 && day < 35) return "active_day_28";
  return null;
}

export function FirstRunMount() {
  const { user } = useUser();
  const { preferences, hydrated, accountReady, update } = useSpectraPreferences();
  const integrations = preferences.integrations;
  const status = useFirstRunStatus();
  const count = useMutation(api.firstRun.reach);
  const latest = useRef({ integrations, update, count, ready: false });
  latest.current = { integrations, update, count, ready: hydrated && accountReady };
  const sent = useRef(new Set<string>());

  // Each milestone once: kept in preferences, sent once.
  useEffect(
    () =>
      spectraBus.on("firstRun.reached", ({ milestone }) => {
        const { integrations: current, update: save, count: send, ready } = latest.current;
        if (!ready || !isMilestone(milestone) || current.reached.includes(milestone) || sent.current.has(milestone)) return;
        sent.current.add(milestone);
        save("integrations", { reached: [...current.reached, milestone].slice(-32) });
        void send({ milestone }).catch(() => sent.current.delete(milestone));
      }),
    [],
  );

  // When first run began for this account; older accounts start with what they have.
  const createdAt = user?.createdAt?.getTime();
  const ready = hydrated && accountReady;
  useEffect(() => {
    if (!ready || createdAt === undefined || integrations.firstRunSince !== 0) return;
    if (createdAt >= FIRST_RUN_FROM) {
      update("integrations", { firstRunSince: createdAt });
      return;
    }
    if (status === undefined) return;
    update("integrations", {
      firstRunSince: 1,
      newForYouSeen: status ? gainsOf(status) : [],
      finishSetup: "hidden",
    });
  }, [createdAt, integrations.firstRunSince, ready, status, update]);

  // Active on day 7 and day 28.
  useEffect(() => {
    if (!ready) return;
    const due = activeDayDue(integrations.firstRunSince, Date.now());
    if (due) reach(due);
  }, [integrations.firstRunSince, ready]);

  return null;
}
