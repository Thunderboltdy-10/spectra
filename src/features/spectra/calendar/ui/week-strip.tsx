"use client";

import { addLocalDays, startOfLocalDay, startOfLocalWeek } from "../domain/local-days";
import { usePhone } from "../../shell/phone";

/*
 * The week over a day on a phone (docs/workspace/04-calendar-tasks.md): seven days to press, the one
 * on screen filled in, a dot under each that holds something. Swiping the day
 * below moves it along.
 */

const LETTER = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const NAME = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });

export function WeekStrip({ day, busyDays, onPick }: { day: number; busyDays: ReadonlySet<number>; onPick: (day: number) => void }) {
  if (!usePhone()) return null;
  const monday = startOfLocalWeek(day);
  const today = startOfLocalDay(Date.now());
  return (
    <div className="cal-strip" role="group" aria-label="Days of the week">
      {Array.from({ length: 7 }, (_, index) => addLocalDays(monday, index)).map((date) => (
        <button
          key={date}
          type="button"
          aria-label={NAME.format(date)}
          aria-current={date === day ? "date" : undefined}
          data-today={date === today || undefined}
          data-busy={busyDays.has(date) || undefined}
          onClick={() => onPick(date)}
        >
          <span>{LETTER.format(date)}</span>
          <strong>{new Date(date).getDate()}</strong>
        </button>
      ))}
    </div>
  );
}
