"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "../../../../convex/_generated/api";
import { useAuthedArgs } from "../data/use-authed-args";
import { useSideQuery } from "../data/use-kept-query";
import { noticeFinished, useFinishes } from "./finish/finish-store";
import { shelved, type WorkUnitRead } from "./work-unit-model";

const HOUR = 3_600_000;

const NONE = {};

/**
 * The works in the order every list of them has: in progress, just finished,
 * and apart the completed. Only a page of `cards` can play a finish, so only
 * there does one keep its place until it has been seen.
 */
export function useShelvedWorks(units: WorkUnitRead[] | undefined, cards = true) {
  const waiting = useFinishes((state) => (cards ? state.pending : NONE));
  const seen = useFinishes((state) => state.kept);
  const told = useSideQuery(api.finishedWorks.list, useAuthedArgs({}));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), HOUR);
    return () => clearInterval(clock);
  }, []);
  useEffect(() => {
    if (units && cards) noticeFinished(units);
  }, [cards, units]);
  return useMemo(() => {
    const finishedAt = Object.fromEntries((told?.works ?? []).map((work) => [String(work.workUnitId), work.finishedAt]));
    return shelved(units ?? [], { finishedAt, now, waiting, seen });
  }, [now, seen, told, units, waiting]);
}
