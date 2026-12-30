"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { ScheduleLine } from "../../../../convex/schedules";
import { momentWords } from "../../../../shared/schedules";
import { changeSchedule, clockHere, openSchedule } from "./open-schedule";

export type { ScheduleLine };

/** What went wrong, in the words the server gave it. */
export function scheduleFailure(error: unknown, fallback: string) {
  const said = /SCHEDULES?_[A-Z_]+: ([^\n]+?)(?:\s+at |\n|$)/.exec(error instanceof Error ? error.message : String(error));
  return said?.[1] ?? fallback;
}

/** Every schedule, the ones still to run first; undefined until read. */
export function useSchedules() {
  const rows = useQuery(api.schedules.mine, {});
  return useMemo(() => rows && [...rows].sort((a, b) => Number(a.state === "done") - Number(b.state === "done")), [rows]);
}

/** Now, once a minute: what "today" and "yesterday" are read against. */
export function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const capital = (words: string) => words[0]!.toUpperCase() + words.slice(1);

/** One line about it: when it last ran and what came of it, or when it will. */
export function stateWords(row: ScheduleLine, now: number): string {
  const moment = (at: number) => momentWords(at, now, clockHere());
  if (row.running) return "Running now";
  if (row.againAt) return `Trying again ${moment(row.againAt)}`;
  if (row.lastAt && row.lastEnd === "nothing") return `Nothing new, ${moment(row.lastAt)}`;
  if (row.lastAt && row.lastEnd === "failed") return `Couldn't finish, ${moment(row.lastAt)}`;
  if (row.lastAt) return capital(moment(row.lastAt));
  return row.nextAt ? `First ${moment(row.nextAt)}` : row.state === "paused" ? "Paused" : "";
}

/** Pressing one opens its result, or what it does when there is nothing to open. */
export const pressSchedule = (row: ScheduleLine) => (row.hasResults && row.lastEnd !== "nothing" ? openSchedule(row.id) : changeSchedule(row));

export function useScheduleActions() {
  const change = useMutation(api.schedules.change);
  const run = useMutation(api.schedules.runNow);
  const remove = useMutation(api.schedules.remove);
  return useMemo(() => {
    const doing = (work: Promise<unknown>, fallback: string) => work.then(() => true, (error) => (toast.error(scheduleFailure(error, fallback)), false));
    return {
      runNow: (row: ScheduleLine) => doing(run({ scheduleId: row.id }).then(({ started }) => (started ? undefined : toast.info(`${row.name} is already running.`))), "It couldn't start. Try again."),
      setPaused: (row: ScheduleLine, paused: boolean) => doing(change({ scheduleId: row.id, paused, timeZone: clockHere() }), paused ? "It couldn't be paused. Try again." : "It couldn't be resumed. Try again."),
      remove: (row: { id: Id<"schedules"> }) => doing(remove({ scheduleId: row.id }), "It couldn't be deleted. Try again."),
    };
  }, [change, remove, run]);
}
