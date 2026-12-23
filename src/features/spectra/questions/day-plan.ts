import { useEffect, useState } from "react";
import { fetchCalendarWeek } from "../calendar/data/overview-client";
import type { CalendarItem } from "../calendar/domain/model";

/** What a day already holds, for choosing a time in it. */
export type Planned = { id: string; title: string; from: string; to: string; clashes: boolean };

const HOUR = 60;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const timeOf = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The timed things of a day in order, and which of them a time runs into. */
export function plannedOn(items: readonly CalendarItem[], day: string, time?: string, minutes = HOUR): Planned[] {
  const start = new Date(`${day}T00:00:00`).getTime();
  const within = (at: number) => Math.max(0, Math.min(1439, Math.round((at - start) / 60_000)));
  return items
    .filter((item) => item.startAt !== undefined && !item.allDay && item.status === "active")
    .map((item) => {
      const from = within(item.startAt!);
      const to = Math.max(from, within(item.endAt ?? item.startAt!));
      const at = time ? minutesOf(time) : null;
      return { id: item.id, title: item.title, from: timeOf(from), to: timeOf(to), clashes: at !== null && at < Math.max(to, from + 1) && at + minutes > from, order: from };
    })
    .sort((a, b) => a.order - b.order)
    .map(({ id, title, from, to, clashes }) => ({ id, title, from, to, clashes }));
}

export function useDayPlan(day: string | undefined, time?: string, minutes?: number) {
  const [held, setHeld] = useState<{ day: string; items: CalendarItem[] } | null>(null);
  useEffect(() => {
    if (!day) return;
    const controller = new AbortController();
    const from = new Date(`${day}T00:00:00`);
    const to = new Date(from);
    to.setDate(to.getDate() + 1);
    fetchCalendarWeek(from.getTime(), to.getTime(), { signal: controller.signal })
      .then(({ overview }) => {
        const starts = overview.items.filter((item) => item.startAt !== undefined && item.startAt < to.getTime() && (item.endAt ?? item.startAt) >= from.getTime());
        setHeld({ day, items: starts });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [day]);
  return day && held?.day === day ? plannedOn(held.items, day, time, minutes) : null;
}
