"use client";

import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Icon } from "@/components/icons";
import { TimeField } from "@/components/ui/when-fields";
import { toast } from "@/components/ui/toast";
import { describeFailure } from "@/components/ui/truthful-state";
import { removeSpectraCalendarPeriodMap, upsertSpectraCalendarPeriodMap } from "../data/api";
import { AdminSectionHeader } from "./shared";

/*
 * Lesson times (docs/workspace/09-admin.md, ManageBac tab). Classes, days,
 * holidays and weeks are copied from ManageBac. It says which period a class is
 * in but never when a period starts, so the school gives each one its times
 * here, once. The periods are already listed; a time saves as it is chosen.
 */

export type PeriodRow = {
  periodKey: string;
  /** The timetable has lessons in it. */
  used: boolean;
  id?: string;
  label?: string;
  startMinutes?: number;
  endMinutes?: number;
  timezone?: string;
  weekdays?: number[];
};
type Times = Parameters<typeof upsertSpectraCalendarPeriodMap>[0];

const minutesOf = (value: string) => {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
};
const clock = (value?: number) => (value === undefined ? "" : `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`);
const nameOf = (row: PeriodRow) => row.label ?? `Period ${row.periodKey}`;

function Period({ row, timezone, onSave, onRemove }: { row: PeriodRow; timezone: string; onSave: (times: Times) => Promise<boolean>; onRemove: (id: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<{ start: string; end: string } | null>(null);
  const start = draft?.start ?? clock(row.startMinutes);
  const end = draft?.end ?? clock(row.endMinutes);
  const backwards = Boolean(start && end && minutesOf(end) <= minutesOf(start));
  const name = nameOf(row);

  async function choose(next: { start: string; end: string }) {
    setDraft(next);
    if (!next.start || !next.end || minutesOf(next.end) <= minutesOf(next.start)) return;
    const saved = await onSave({
      periodKey: row.periodKey,
      label: name,
      startMinutes: minutesOf(next.start),
      endMinutes: minutesOf(next.end),
      timezone: row.timezone ?? timezone,
      weekdays: row.weekdays ?? [1, 2, 3, 4, 5],
    });
    // Saved, the row itself says the time; a newer choice made meanwhile stays.
    if (saved) setDraft((current) => (current === next ? null : current));
  }

  return (
    <li className="days-row" data-still>
      <span className="days-row-name">{name}</span>
      <TimeField label={`${name} starts`} placeholder="Starts" value={start} onChange={(time) => void choose({ start: time, end })} />
      <span aria-hidden>to</span>
      <TimeField label={`${name} ends`} placeholder="Ends" from={start || undefined} value={end} onChange={(time) => void choose({ start, end: time })} />
      {backwards ? <span className="days-row-tag" role="status">Ends before it starts</span> : !row.used ? <span className="days-row-tag">Not in the timetable</span> : null}
      {row.id && !row.used ? (
        <button type="button" className="days-row-remove" aria-label={`Remove ${name}`} onClick={() => void onRemove(row.id!)}>
          <Icon name="close" size={13} />
        </button>
      ) : null}
    </li>
  );
}

export function LessonTimesList({ timezone, periods, onSave, onRemove }: { timezone: string; periods: PeriodRow[]; onSave: (times: Times) => Promise<boolean>; onRemove: (id: string) => Promise<boolean> }) {
  return (
    <section className="days-card">
      <AdminSectionHeader
        title="Lesson times"
        detail="Classes, school days, holidays and weeks come from ManageBac. The one thing it doesn’t share is when each period starts, so set that here once."
      />
      {periods.length ? (
        <ul className="days-rows">
          {periods.map((row) => (
            <Period key={row.periodKey} row={row} timezone={timezone} onSave={onSave} onRemove={onRemove} />
          ))}
        </ul>
      ) : (
        <p className="admin-ledger-empty">No timetable from ManageBac yet. Its periods appear here after the first sync.</p>
      )}
    </section>
  );
}

export function LessonTimes() {
  const data = useQuery(api.lessons.schoolPeriods, {});
  // Not an admin of this school (an operator inspecting): nothing to set here.
  if (!data) return null;
  const run = async (work: () => Promise<unknown>) => {
    try {
      await work();
      return true;
    } catch (error) {
      toast.error(describeFailure(error, { fallback: "That didn’t save. Try again." }).message);
      return false;
    }
  };
  return (
    <LessonTimesList
      timezone={data.timezone}
      periods={data.periods}
      onSave={(times) => run(() => upsertSpectraCalendarPeriodMap(times))}
      onRemove={(id) => run(() => removeSpectraCalendarPeriodMap(id))}
    />
  );
}
