"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type CSSProperties, type DragEvent } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { todayKey } from "@/components/ui/when";
import { toast } from "@/components/ui/toast";
import { calendarPost } from "../calendar/data/calendar-post";
import { isReschedulable } from "../calendar/domain/item-format";
import { useCalendarLayers, useOutsideItems } from "../calendar/data/use-calendar-layers";
import { CalendarComposer, createIn } from "../calendar/ui/calendar-composer";
import { spectraBus } from "../events";
import type { ClassIdentity } from "../../../../shared/class-identity";
import { CALENDAR_LAYERS, type CalendarItem } from "../calendar/domain/model";
import { deadlinesInLessons } from "../calendar/domain/in-lesson";
import { addLocalDays, startOfLocalDay } from "../calendar/domain/local-days";
import { planWorkId, usePlanGroups } from "../calendar/ui/calendar-plans";
import { openWorkInSide, sideClick } from "../components/side-open";
import { schoolTaskHref, useOpenSchoolTask } from "../school/open-school-task";
import { useDueByClass } from "../school/school-classes";
import type { SchoolTask } from "../school/school-model";
import { inkStyle, useClassBook } from "../school/use-class-book";
import { useDeadlineClasses } from "../school/use-deadline-classes";
import { leadDay, onDay, type TodayAgenda } from "./today-model";
import { useWorkspaceCatalog } from "../data/use-catalog-pages";
import { ConnectCalendar } from "./connect-calendar";
import { workspaceHref } from "../pages/shell-location";

/*
 * The week on Home, as a desk calendar laid open: one day large, with
 * everything in it by the hour, and the others small. The large one is today
 * while anything is left in it, then the next day with something on, named for
 * what it is ("Tomorrow"). Beside the day's suggestions (`beside`) the others
 * are lines, one under the other; with the page to itself, leaves next to each
 * other, wider the more they hold. A press on a day opens the Calendar there;
 * what they added themselves is dragged from one day to another. A deadline from ManageBac wears its class's
 * ink and opens beside Home as the planner work Spectra made for it; a plan
 * opens as its work there too. A class opens its workspace when one exists;
 * anything else opens the Calendar. Above it, the two things a student checks before anything else: what is late,
 * and how much has no date yet.
 */

const WEEK_DAYS = 7;
const KIND_LABEL: Partial<Record<CalendarItem["kind"], string>> = {
  official_event: "Class",
  official_deadline: "Deadline",
  task: "Plan",
  milestone: "Milestone",
  reminder: "Reminder",
  scheduled_work_block: "Work block",
  personal_event: "Event",
};
/** How many items a day shows before the rest wait in the Calendar. */
const PER_DAY = 4;
const PER_TODAY = 6;
/** Beside the day's suggestions each day after today is one line. */
const PER_LINE = 2;

type Entry = {
  item: CalendarItem;
  identity: ClassIdentity | null;
  task: SchoolTask | null;
  /** What is due during it, for a class. */
  due: Entry[];
};

/** How much room a day asks for next to the others, by how much is on it. */
const leafWidth = (count: number, lead: boolean) => (lead ? 1.7 + Math.min(count, 4) * 0.2 : count === 0 ? 0.62 : 0.9 + Math.min(count, 4) * 0.12);
const calendarAt = (day: number) => `/calendar?at=${day}`;

const NO_PLANS: CalendarItem[] = [];
const dayKey = (at: number) => startOfLocalDay(at);
const layerColour = (item: CalendarItem) =>
  item.outside?.ink ?? CALENDAR_LAYERS.find((layer) => layer.itemKinds.includes(item.kind))?.color ?? "var(--text-tertiary)";
const time = (at: number) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
/** A deadline at the very end of the day is "by the end of the day", not a time. */
const endOfDay = (at: number) => {
  const date = new Date(at);
  return date.getHours() === 23 && date.getMinutes() >= 59;
};

export function TodayWeek({ agenda, failed, now, roomy = false, beside = false, still = false }: { agenda: TodayAgenda | null; failed: boolean; now: number; roomy?: boolean; beside?: boolean; /** A picture of it: nothing is added or moved. */ still?: boolean }) {
  const { tasks } = useDueByClass();
  const classOf = useDeadlineClasses();
  const book = useClassBook();
  const workspaces = useWorkspaceCatalog().items;
  const start = startOfLocalDay(now);

  // Let go on another day and not saved yet: shown there at once, back where it was if the Calendar says no.
  const [moved, setMoved] = useState<ReadonlyMap<string, { startAt: number; endAt: number; revision: number }>>(() => new Map());
  const dragged = useRef<CalendarItem | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);

  // Google, Outlook and link calendars, on the same days as everything else.
  const { state: layers } = useCalendarLayers();
  const elsewhere = useOutsideItems(startOfLocalDay(now), addLocalDays(startOfLocalDay(now), WEEK_DAYS), still ? undefined : layers?.layers);

  const days = useMemo(() => {
    const entries = new Map<number, Entry[]>();
    const all = [...(agenda?.today ?? []), ...(agenda?.week ?? agenda?.upcoming ?? [])].map((item) => {
      const place = moved.get(item.id);
      return place && place.revision === item.revision ? { ...item, startAt: place.startAt, endAt: place.endAt } : item;
    });
    all.push(...elsewhere);
    for (const item of moved.size || elsewhere.length ? all.sort((a, b) => (a.startAt ?? 0) - (b.startAt ?? 0)) : all) {
      if (item.startAt === undefined) continue;
      const day = dayKey(item.startAt);
      const lesson = item.kind === "official_event";
      const match = lesson ? null : classOf(item.title, item.startAt);
      const identity = lesson ? (item.classId ? book.of(item.classId, item.title) : null) : match?.identity;
      entries.set(day, [...(entries.get(day) ?? []), { item, identity: identity ?? null, task: match?.task ?? null, due: [] }]);
    }
    return Array.from({ length: WEEK_DAYS }, (_, index) => {
      const at = addLocalDays(start, index);
      const all = entries.get(dayKey(at)) ?? [];
      const byId = new Map(all.map((entry) => [entry.item.id, entry]));
      const held = deadlinesInLessons(
        all.map((entry) => entry.item),
        (deadline, lesson) => {
          // Inside the lesson only when the deadline is that class's; otherwise it sits beside it.
          const due = byId.get(deadline.id)?.identity;
          const taught = byId.get(lesson.id)?.identity;
          return Boolean(due && taught) && (due!.name === taught!.name || (due!.code !== null && due!.code === taught!.code));
        },
      );
      const inside = new Set([...held.values()].flat().map((item) => item.id));
      return {
        at,
        entries: all
          .filter((entry) => !inside.has(entry.item.id))
          .map((entry) => ({ ...entry, due: (held.get(entry.item.id) ?? []).map((item) => byId.get(item.id)!) })),
      };
    });
  }, [agenda, book, classOf, elsewhere, moved, start]);
  const lead = agenda ? leadDay(days, now) : 0;
  const leadLoad = days[lead]!.entries.length;
  const restLoad = Math.max(0, ...days.map(({ entries }, index) => (index === lead ? 0 : entries.length)));

  async function moveTo(day: number) {
    const item = dragged.current;
    dragged.current = null;
    setOver(null);
    if (!item?.startAt || startOfLocalDay(item.startAt) === day) return;
    const place = onDay(item, day);
    setMoved((current) => new Map(current).set(item.id, { ...place, revision: item.revision }));
    try {
      await calendarPost({ action: "moveWorkBlock", itemId: item.id, ...place, expectedRevision: item.revision });
    } catch (error) {
      setMoved((current) => {
        const next = new Map(current);
        next.delete(item.id);
        return next;
      });
      toast.error(error instanceof Error ? error.message.replace(/^[A-Z_]+: /, "") : "That didn't move. Try again.");
    }
    spectraBus.emit("calendar.changed", {});
  }

  const drag: DragHandlers | undefined = still
    ? undefined
    : {
        onStart: (item) => (event) => {
          dragged.current = item;
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", item.title);
        },
        onEnd: () => {
          dragged.current = null;
          setOver(null);
        },
      };

  // The large day takes less of the page when the others hold more, and the other way round.
  const layout = (beside
    ? { "--lead": leadLoad <= 1 && restLoad > 1 ? 0.62 : leadLoad > 3 && restLoad <= 1 ? 1.1 : 0.82 }
    : {
        "--leaves": days
          .map(({ entries }, index) => `minmax(${index === lead ? 184 : entries.length ? 96 : 72}px, ${leafWidth(entries.length, index === lead)}fr)`)
          .join(" "),
      }) as Record<string, string | number> as CSSProperties;
  const leadPlace = useMemo(() => ({ day: todayKey(days[lead]!.at) }), [days, lead]);

  const late = (tasks ?? []).filter((task) => !task.past && task.dueAt !== null && task.dueAt < start).length;
  // School tasks already past are not waiting for a date; only what is still to do is.
  const plans = usePlanGroups(agenda?.open ?? NO_PLANS);
  const undated = plans.toDo.length + plans.own.length;

  return (
    <section aria-labelledby="today-week" className="today-week-section" data-beside={beside || undefined}>
      <div className="today-section-head">
        <h2 id="today-week">This week</h2>
        <span className="ml-auto flex items-baseline gap-5">
          {late ? (
            <Link href="/school" prefetch={false} className="today-link today-link--late">
              {late} late
            </Link>
          ) : null}
          {undated ? (
            <Link href="/calendar" prefetch={false} className="today-link">
              {undated} to plan
            </Link>
          ) : null}
          <Link href="/calendar" prefetch={false} className="today-link">
            Calendar
          </Link>
          {still ? null : <IconButton icon="add" size="compact" label="Add to your calendar" className="today-week-add" onClick={() => setAdding(true)} />}
        </span>
      </div>

      {failed && !agenda ? (
        <p className="today-week today-week--quiet">Your calendar couldn&apos;t load. Open Calendar to see your week.</p>
      ) : (
        <ol
          className="today-week"
          style={layout}
        >
          {days.map(({ at, entries }, index) => {
            const today = index === 0;
            const big = index === lead;
            const date = new Date(at);
            const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(date);
            const spent = today && entries.length > 0 && !big;
            const weekend = date.getDay() === 0 || date.getDay() === 6;
            // Alone on Home, the week has the room to show each day whole.
            const limit = roomy ? Infinity : big ? PER_TODAY : beside ? PER_LINE : PER_DAY;
            return (
              <li
                key={at}
                className="today-day"
                data-lead={big || undefined}
                data-empty={(agenda && !entries.length) || undefined}
                data-weekend={weekend || undefined}
                data-over={over === at || undefined}
                onDragOver={(event) => {
                  if (!dragged.current) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setOver(at);
                }}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver((current) => (current === at ? null : current));
                }}
                onDrop={(event) => {
                  if (!dragged.current) return;
                  event.preventDefault();
                  void moveTo(at);
                }}
              >
                {/* The day itself is the link: anywhere on it that isn't something of its own opens the Calendar there. */}
                <Link href={calendarAt(at)} prefetch={false} draggable={false} className="today-day-head" aria-label={`${today ? "Today, " : index === 1 ? "Tomorrow, " : ""}${weekday} ${date.getDate()}. Open the Calendar`}>
                  <span className="today-day-date">{date.getDate()}</span>
                  <span className="today-day-name">
                    {big ? (today ? "Today" : index === 1 ? "Tomorrow" : weekday) : today ? "Today" : new Intl.DateTimeFormat(undefined, { weekday: beside ? "short" : "long" }).format(date)}
                    {big ? <span className="block font-normal text-[var(--text-tertiary)]">{index < 2 ? weekday : `In ${index} days`}</span> : null}
                  </span>
                </Link>
                {!agenda ? (
                  <span data-life-ghost-bar className="mt-2 block h-2.5 w-3/4 animate-pulse rounded-full bg-[var(--bg-tertiary)]" />
                ) : spent ? (
                  <p className="today-day-free">Done for today</p>
                ) : entries.length ? (
                  <ul className="today-day-items">
                    {entries.slice(0, limit).map((entry) => (
                      <DayItem key={entry.item.id} entry={entry} now={now} showTime={big} drag={drag}
                        classWorkspaceId={entry.item.kind === "official_event" ? workspaces.find((workspace) => workspace.title === entry.item.title)?._id : undefined} />
                    ))}
                    {entries.length > limit ? (
                      <li>
                        <Link href={calendarAt(at)} prefetch={false} className="today-day-more">
                          {entries.length - limit} more
                        </Link>
                      </li>
                    ) : null}
                  </ul>
                ) : (
                  <p className="today-day-free">{today ? (big ? "Nothing on this week." : "Nothing on") : "Free"}</p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {still || !agenda || days.some(({ entries }) => entries.length) ? null : <ConnectCalendar />}
      {still ? null : (
        <CalendarComposer
          open={adding}
          at={lead > 0 ? leadPlace : null}
          onClose={() => setAdding(false)}
          places={layers?.layers}
          onCreate={async ({ layerId, ...draft }) => {
            await createIn(layerId, draft, Intl.DateTimeFormat().resolvedOptions().timeZone);
            setAdding(false);
            spectraBus.emit("calendar.changed", {});
          }}
        />
      )}
    </section>
  );
}

type DragHandlers = { onStart: (item: CalendarItem) => (event: DragEvent) => void; onEnd: () => void };

function DayItem({ entry, now, showTime, classWorkspaceId, drag }: { entry: Entry; now: number; showTime: boolean; classWorkspaceId?: string; drag?: DragHandlers }) {
  const { item, identity, task, due } = entry;
  const at = item.startAt!;
  const over = (item.endAt ?? at) < now;
  const style = identity ? inkStyle(identity) : ({ "--class-ink": layerColour(item) } as CSSProperties);
  const when = item.allDay || endOfDay(at) ? null : time(at);
  const { onTaskClick } = useOpenSchoolTask();
  const work = planWorkId(item);
  // Their own things move; a lesson or a deadline from school stays where school put it.
  const moves = drag && !task && !item.outside && isReschedulable(item) ? drag : undefined;
  const slip = (
      <Link
        draggable={Boolean(moves)}
        onDragStart={moves?.onStart(item)}
        onDragEnd={moves?.onEnd}
        href={classWorkspaceId ? workspaceHref(classWorkspaceId) : task ? schoolTaskHref(task.recordId) : work ? `/library/${encodeURIComponent(work)}` : calendarAt(at)}
        onClick={task ? onTaskClick(task.recordId) : work ? sideClick(() => openWorkInSide(work)) : undefined}
        prefetch={false}
        style={style}
        data-past={(showTime && over) || undefined}
        data-moves={moves ? "" : undefined}
        data-class={item.kind === "official_event" || undefined}
        className="today-day-item"
      >
        <span className="today-day-item-title">{item.title}</span>
        <span className="today-day-item-meta">
          <span className="truncate">{item.kind === "official_event" ? KIND_LABEL[item.kind] : (item.outside?.layerName ?? identity?.name ?? KIND_LABEL[item.kind])}</span>
          {showTime && when ? <span className="ml-auto shrink-0 tabular-nums">{when}</span> : null}
        </span>
      </Link>
  );
  if (!due.length) return <li>{slip}</li>;
  return (
    <li className="today-day-lesson" style={style} data-past={(showTime && over) || undefined}>
      {slip}
      <ul>
        {due.map((held) => (
          <DayItem key={held.item.id} entry={held} now={now} showTime={false} />
        ))}
      </ul>
    </li>
  );
}
