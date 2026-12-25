"use client";

import { useMemo, type CSSProperties } from "react";
import { Icon } from "@/components/icons";
import { objectAttrs } from "@/components/ui/spectra-targets";
import { cn } from "@/lib/utils";
import { formatTime, isDeadline, layerFor } from "../domain/item-format";
import { addLocalDays, startOfLocalDay } from "../domain/local-days";
import type { CalendarItem } from "../domain/model";
import { isPhone } from "../../shell/phone";

/*
 * Calendar's other two views (04, "Views"): the month, a page of days to see
 * what is coming; and the timetable, the school week with a row per period,
 * lessons and anything else snapped to the period it falls in.
 */

type Shared = {
  timezone: string;
  /** The colour an item is drawn in: its class, its calendar, or its layer. */
  inkOf: (item: CalendarItem) => string;
  onOpen: (item: CalendarItem, from: HTMLElement) => void;
  onDetails: (item: CalendarItem, from: HTMLElement) => void;
  /** Add something on that day (and, in the timetable, at that time in minutes). */
  onCreateAt: (day: Date, minutes: number | null) => void;
};

const dayKeyOf = (at: number) => startOfLocalDay(at);

/** The local days an item covers: one for a timed item, each day of a multi-day one. */
function daysOf(item: CalendarItem) {
  if (item.startAt === undefined) return [];
  const first = dayKeyOf(item.startAt);
  if (!item.allDay || item.endAt === undefined || item.endAt - item.startAt <= 86_400_000) return [first];
  const out: number[] = [];
  // A term-long event still reaches the weeks at its end.
  for (let day = first; day < item.endAt && out.length < 400; day = addLocalDays(day, 1)) out.push(day);
  return out;
}

function byDay(items: readonly CalendarItem[]) {
  const map = new Map<number, CalendarItem[]>();
  for (const item of items)
    for (const day of daysOf(item)) {
      const list = map.get(day);
      if (list) list.push(item);
      else map.set(day, [item]);
    }
  for (const list of map.values()) list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || (a.startAt ?? 0) - (b.startAt ?? 0));
  return map;
}

// ------------------------------------------------------------------ month

/** Rows a day of the month has room for; lessons share one. */
const MONTH_ROWS_SHOWN = 3;

export function MonthGrid({
  days,
  month,
  items,
  onOpenDay,
  ...shared
}: Shared & {
  /** The 35 or 42 days on the page, Monday first. */
  days: readonly number[];
  /** Which month the page is (0–11): days of others are quieter. */
  month: number;
  items: readonly CalendarItem[];
  onOpenDay: (day: number) => void;
}) {
  const grouped = useMemo(() => byDay(items), [items]);
  const today = startOfLocalDay(Date.now());
  const weekdays = days.slice(0, 7).map((day) => new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(day));
  return (
    <div className="cal-month" data-spectra-section="grid" style={{ "--month-rows": days.length / 7 } as CSSProperties}>
      <div className="cal-month-weekdays" aria-hidden>
        {weekdays.map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <div className="cal-month-days" role="grid" aria-label="Month">
        {days.map((day, index) => {
          const date = new Date(day);
          const all = grouped.get(day) ?? [];
          // A month is for what is coming: lessons repeat every day, so they fold into one quiet line.
          const lessons = all.filter((item) => item.periodKey);
          const list = all.filter((item) => !item.periodKey);
          const room = MONTH_ROWS_SHOWN - (lessons.length ? 1 : 0);
          const shown = list.length > room ? list.slice(0, Math.max(room - 1, 0)) : list;
          const more = list.length - shown.length;
          const weekend = date.getDay() === 0 || date.getDay() === 6;
          return (
            <div
              key={day}
              role="gridcell"
              className="cal-month-day"
              data-out={date.getMonth() !== month || undefined}
              data-today={day === today || undefined}
              data-past={day < today || undefined}
              data-weekend={weekend || undefined}
              style={{ "--cell-index": index } as CSSProperties}
              // Under a finger the whole day is one thing to press: it opens.
              onClick={() => isPhone() && onOpenDay(day)}
              onDoubleClick={(event) => {
                if (isPhone() || (event.target as HTMLElement).closest("button")) return;
                shared.onCreateAt(date, null);
              }}
              onContextMenu={(event) => {
                if (event.defaultPrevented) return;
                event.preventDefault();
                shared.onCreateAt(date, null);
              }}
            >
              <div className="cal-month-day-head">
                <button type="button" className="cal-month-date" onClick={() => onOpenDay(day)} aria-label={`Open ${new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(date)}`}>
                  {date.getDate() === 1 ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(date) : date.getDate()}
                </button>
                <button type="button" className="cal-month-add" aria-label="Add on this day" onClick={() => shared.onCreateAt(date, null)}>
                  <Icon name="add" size={13} />
                </button>
              </div>
              <ul className="cal-month-items">
                {shown.map((item) => (
                  <li key={`${item.id}:${day}`}>
                    <MonthEntry item={item} day={day} {...shared} />
                  </li>
                ))}
                {more > 0 ? (
                  <li>
                    <button type="button" className="cal-month-more" onClick={() => onOpenDay(day)}>
                      {more} more
                    </button>
                  </li>
                ) : null}
                {lessons.length ? (
                  <li>
                    <button
                      type="button"
                      className="cal-month-lessons"
                      data-layer="classes"
                      title={lessons.map((lesson) => lesson.title).join(", ")}
                      onClick={() => onOpenDay(day)}
                    >
                      <span className="cal-month-lesson-dots" aria-hidden>
                        {lessons.slice(0, 8).map((lesson) => (
                          <i key={lesson.id} style={{ "--entry-ink": shared.inkOf(lesson) } as CSSProperties} />
                        ))}
                      </span>
                      {lessons.length === 1 ? "1 lesson" : `${lessons.length} lessons`}
                    </button>
                  </li>
                ) : null}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function MonthEntry({ item, day, timezone, inkOf, onOpen, onDetails }: Shared & { item: CalendarItem; day: number }) {
  const ink = inkOf(item);
  const continues = item.allDay && item.startAt !== undefined && dayKeyOf(item.startAt) < day;
  const done = item.status === "completed";
  return (
    <button
      type="button"
      className={cn("cal-month-entry", item.allDay ? "is-all-day" : isDeadline(item) ? "is-due" : "is-timed")}
      data-done={done || undefined}
      data-layer={item.outside?.layerId ?? layerFor(item)}
      data-continues={continues || undefined}
      style={{ "--entry-ink": ink } as CSSProperties}
      {...objectAttrs("event", item.id)}
      title={item.title}
      onClick={(event) => onOpen(item, event.currentTarget)}
      onContextMenu={(event) => {
        event.preventDefault();
        onDetails(item, event.currentTarget);
      }}
    >
      {item.allDay ? null : <span className="cal-month-entry-time">{formatTime(item.startAt!, timezone)}</span>}
      <span className="cal-month-entry-title">{item.title}</span>
      {item.outside?.also.length ? <span className="cal-stack-mark">{item.outside.also.length + 1}</span> : null}
    </button>
  );
}

// ------------------------------------------------------------------ timetable

type Period = { key: string; label: string; start: number; end: number };

const minutesOf = (at: number) => {
  const date = new Date(at);
  return date.getHours() * 60 + date.getMinutes();
};
const clock = (minutes: number) => {
  const date = new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60);
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
};

/** The periods of a week, from its lessons: each period at the time it most often runs. */
export function periodsOf(lessons: readonly CalendarItem[]): Period[] {
  const seen = new Map<string, { label: string; times: Map<string, number> }>();
  for (const lesson of lessons) {
    if (!lesson.periodKey || lesson.startAt === undefined) continue;
    const entry = seen.get(lesson.periodKey) ?? { label: lesson.periodLabel ?? lesson.periodKey, times: new Map() };
    const time = `${minutesOf(lesson.startAt)}-${minutesOf(lesson.endAt ?? lesson.startAt)}`;
    entry.times.set(time, (entry.times.get(time) ?? 0) + 1);
    seen.set(lesson.periodKey, entry);
  }
  return [...seen]
    .map(([key, { label, times }]) => {
      const [start, end] = [...times].sort((a, b) => b[1] - a[1])[0]![0].split("-").map(Number) as [number, number];
      return { key, label, start, end };
    })
    .sort((a, b) => a.start - b.start || a.key.localeCompare(b.key, undefined, { numeric: true }));
}

export function TimetableGrid({
  days,
  items,
  lessonInkOf,
  ...shared
}: Shared & {
  /** Monday to Sunday of the week. */
  days: readonly number[];
  items: readonly CalendarItem[];
  lessonInkOf: (item: CalendarItem) => string | undefined;
}) {
  const lessons = items.filter((item) => item.periodKey);
  const periods = useMemo(() => periodsOf(lessons), [lessons]);
  const today = startOfLocalDay(Date.now());
  // Weekends show only when something is taught on them.
  const columns = days.filter((day, index) => index < 5 || lessons.some((lesson) => dayKeyOf(lesson.startAt!) === day));
  const cells = useMemo(() => {
    const map = new Map<string, { lessons: CalendarItem[]; others: CalendarItem[] }>();
    const loose = new Map<number, CalendarItem[]>();
    const cell = (day: number, period: string) => {
      const key = `${day}:${period}`;
      const found = map.get(key) ?? { lessons: [], others: [] };
      map.set(key, found);
      return found;
    };
    for (const item of items) {
      if (item.startAt === undefined || item.status === "removed") continue;
      const day = dayKeyOf(item.startAt);
      if (item.periodKey) {
        cell(day, item.periodKey).lessons.push(item);
        continue;
      }
      const at = minutesOf(item.startAt);
      const period = item.allDay ? undefined : periods.find((entry) => at >= entry.start && at < entry.end);
      if (period) cell(day, period.key).others.push(item);
      else for (const covered of daysOf(item)) loose.set(covered, [...(loose.get(covered) ?? []), item]);
    }
    return { map, loose };
  }, [items, periods]);
  const cycleDayOf = (day: number) => lessons.find((lesson) => dayKeyOf(lesson.startAt!) === day)?.cycleDay;

  if (!periods.length)
    return (
      <div className="cal-timetable-empty">
        <Icon name="timetable" size={28} />
        <p>No lessons this week</p>
        <span>A holiday, or the timetable isn&apos;t in yet. Try the week before or after.</span>
      </div>
    );

  return (
    <div className="cal-timetable" data-spectra-section="grid" style={{ "--tt-days": columns.length } as CSSProperties}>
      <div className="cal-tt-corner" />
      {columns.map((day) => {
        const date = new Date(day);
        const cycleDay = cycleDayOf(day);
        return (
          <div key={day} className="cal-tt-day" data-today={day === today || undefined}>
            <span className="cal-tt-weekday">{new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date)}</span>
            <strong>{date.getDate()}</strong>
            {cycleDay ? <span className="cal-tt-cycle">Day {cycleDay}</span> : <span className="cal-tt-cycle is-off">No school</span>}
          </div>
        );
      })}
      {columns.some((day) => cells.loose.get(day)?.length) ? (
        <>
          <div className="cal-tt-period is-loose">
            <span>All day</span>
          </div>
          {columns.map((day) => (
            <div key={`loose:${day}`} className="cal-tt-cell is-loose">
              {(cells.loose.get(day) ?? []).map((item) => (
                <TimetableChip key={item.id} item={item} {...shared} />
              ))}
            </div>
          ))}
        </>
      ) : null}
      {periods.map((period, row) => (
        <PeriodRow key={period.key} period={period} row={row} columns={columns} cells={cells.map} lessonInkOf={lessonInkOf} today={today} {...shared} />
      ))}
    </div>
  );
}

function PeriodRow({
  period,
  row,
  columns,
  cells,
  lessonInkOf,
  today,
  ...shared
}: Shared & {
  period: Period;
  row: number;
  columns: readonly number[];
  cells: Map<string, { lessons: CalendarItem[]; others: CalendarItem[] }>;
  lessonInkOf: (item: CalendarItem) => string | undefined;
  today: number;
}) {
  const now = Date.now();
  return (
    <>
      <div className="cal-tt-period">
        <span>{/^\d+$/.test(period.label) ? `Period ${period.label}` : period.label}</span>
        <small>
          {clock(period.start)} – {clock(period.end)}
        </small>
      </div>
      {columns.map((day, column) => {
        const cell = cells.get(`${day}:${period.key}`);
        const startsAt = addLocalDays(day, 0) + period.start * 60_000;
        const live = day === today && now >= new Date(day).setHours(0, period.start, 0, 0) && now < new Date(day).setHours(0, period.end, 0, 0);
        return (
          <div
            key={`${day}:${period.key}`}
            className="cal-tt-cell"
            data-live={live || undefined}
            data-past={day < today || undefined}
            style={{ "--tt-delay": `${(row * columns.length + column) * 14}ms` } as CSSProperties}
            onContextMenu={(event) => {
              if (event.defaultPrevented) return;
              event.preventDefault();
              shared.onCreateAt(new Date(day), period.start);
            }}
            data-starts={startsAt}
          >
            {cell?.lessons.map((lesson) => {
              const ink = lessonInkOf(lesson) ?? shared.inkOf(lesson);
              return (
                <button
                  key={lesson.id}
                  type="button"
                  className="cal-tt-lesson"
                  data-layer="classes"
                  style={{ "--lesson-ink": ink } as CSSProperties}
                  {...objectAttrs("event", lesson.id)}
                  onClick={(event) => shared.onOpen(lesson, event.currentTarget)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    shared.onDetails(lesson, event.currentTarget);
                  }}
                >
                  <span className="cal-tt-lesson-title">{lesson.title}</span>
                  {lesson.location ? (
                    <span className="cal-tt-lesson-room">
                      <Icon name="location" size={11} />
                      {lesson.location}
                    </span>
                  ) : null}
                  {lesson.linkedWorkIds.length ? <span className="cal-tt-lesson-kept" aria-label={`${lesson.linkedWorkIds.length} attached`}>{lesson.linkedWorkIds.length}</span> : null}
                </button>
              );
            })}
            {cell?.others.map((item) => <TimetableChip key={item.id} item={item} {...shared} />)}
            {!cell?.lessons.length && !cell?.others.length ? (
              <button type="button" className="cal-tt-free" aria-label="Add something in this period" onClick={() => shared.onCreateAt(new Date(day), period.start)}>
                <Icon name="add" size={13} />
              </button>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

function TimetableChip({ item, timezone, inkOf, onOpen, onDetails }: Shared & { item: CalendarItem }) {
  return (
    <button
      type="button"
      className={cn("cal-tt-chip", isDeadline(item) && "is-due")}
      data-layer={item.outside?.layerId ?? layerFor(item)}
      style={{ "--entry-ink": inkOf(item) } as CSSProperties}
      data-done={item.status === "completed" || undefined}
      {...objectAttrs("event", item.id)}
      title={item.title}
      onClick={(event) => onOpen(item, event.currentTarget)}
      onContextMenu={(event) => {
        event.preventDefault();
        onDetails(item, event.currentTarget);
      }}
    >
      {!item.allDay && item.startAt !== undefined ? <span className="cal-month-entry-time">{formatTime(item.startAt, timezone)}</span> : null}
      <span className="cal-month-entry-title">{item.title}</span>
    </button>
  );
}
