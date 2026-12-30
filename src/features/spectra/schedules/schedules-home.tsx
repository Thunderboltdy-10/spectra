"use client";

import { useConvex } from "convex/react";
import { IconButton } from "@/components/ui/icon-button";
import { WorkingMark } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import { api } from "../../../../convex/_generated/api";
import { MAX_SCHEDULES, whenWords } from "../../../../shared/schedules";
import { newSchedule } from "./open-schedule";
import { ScheduleMenu } from "./schedule-menu";
import { pressSchedule, stateWords, useMinute, useSchedules } from "./use-schedules";

/** Schedules on Home: one line each, with a small + to make one. */
export function SchedulesHome() {
  const rows = useSchedules();
  const now = useMinute();
  const convex = useConvex();
  const full = (rows ?? []).filter((row) => row.state !== "done").length >= MAX_SCHEDULES;
  const add = () => (full ? toast.info(`You have ${MAX_SCHEDULES} schedules, which is the most there can be. Delete one to make room.`) : newSchedule());
  // What they have connected decides which ready-made ones are offered: asked for before the press, so the form opens whole.
  const ahead = () => convex.prewarmQuery({ query: api.schedules.has, args: {}, extendSubscriptionFor: 30_000 });
  return (
    <section aria-labelledby="today-schedules" className="schedules-home">
      <div className="schedules-home-head">
        <h2 id="today-schedules">Schedules</h2>
        <IconButton icon="add" label="New schedule" size="compact" onClick={add} onPointerEnter={ahead} onFocus={ahead} />
      </div>
      {rows?.length ? (
        <ul>
          {rows.map((row) => (
            <li key={row.id} data-fresh={row.fresh || undefined} data-quiet={row.state !== "on" || undefined}>
              <button type="button" onClick={() => pressSchedule(row)}>
                <span className="schedules-home-name">{row.name}</span>
                <span className="schedules-home-when">{row.state === "paused" ? "Paused" : row.state === "done" ? "Ran once" : whenWords(row.when)}</span>
                <span className="schedules-home-state">
                  {row.running ? <WorkingMark /> : null}
                  {stateWords(row, now)}
                  {row.fresh ? <span className="schedule-dot"><span className="sr-only">New</span></span> : null}
                </span>
              </button>
              <ScheduleMenu row={row} results={row.lastEnd !== "done"} className="schedules-home-more" />
            </li>
          ))}
        </ul>
      ) : rows ? (
        <p>Spectra can do something for you at a set time, like planning your week every Sunday.</p>
      ) : null}
    </section>
  );
}
