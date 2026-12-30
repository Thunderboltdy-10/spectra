"use client";

import { Icon } from "@/components/icons";
import { WorkingMark } from "@/components/ui/skeleton";
import { formatRelativeTime } from "../components/spectra-view-model";
import { pressSchedule, stateWords, useMinute, useSchedules } from "./use-schedules";

/** Schedules at the sidebar's foot, one line each. Nothing stands there until there is one. */
export function SchedulesRail() {
  // One that has run its only time leaves once it was read; Home keeps it a while.
  const rows = useSchedules()?.filter((row) => row.state !== "done" || row.fresh);
  const now = useMinute();
  if (!rows?.length) return null;
  return (
    <section aria-label="Schedules" className="shrink-0 px-2 pb-1" data-sidebar-schedules="">
      <div className="rail-chats-head">
        <span className="rail-chats-title">Schedules</span>
      </div>
      <ul className="rail-chats">
        {rows.map((row) => (
          <li key={row.id}>
            <div className="rail-chat" data-state={row.fresh ? "new" : undefined}>
              <button type="button" className="rail-chat-open" title={[row.name, stateWords(row, now)].filter(Boolean).join(", ")} onClick={() => pressSchedule(row)}>
                <span className="rail-chat-mark">{row.running ? <WorkingMark /> : <Icon name="clock" size={15} />}</span>
                <span className="rail-chat-title">{row.name}</span>
                <span className="rail-chat-end">{row.state === "paused" ? "Paused" : row.lastAt ? formatRelativeTime(row.lastAt) : null}</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
